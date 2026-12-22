import { readFileSync } from 'node:fs';
import path from 'node:path';
import { app, ipcMain, nativeTheme, type BrowserWindow, type WebPreferences } from 'electron';
import { IPC_CHANNELS, type IpcChannel } from '@qatlas/shared';
import { createIpcHandler, type HandlerOptions, type IpcImplementation } from './create-handler';
import { elegirCopiaARestaurar, elegirDestinoDeCopia } from '../boveda/dialogos';
import type { ServicioBoveda } from '../boveda/servicio';
import type { ServicioEjecuciones } from '../ejecuciones/servicio';
import type { ServicioEvidencias } from '../evidencias/servicio';
import type { ServicioHallazgos } from '../hallazgos/servicio';
import type { ServicioReportes } from '../reportes/servicio';
import type { ServicioInformes } from '../reportes/informes';
import type { ServicioPaquetes } from '../paquetes/servicio';
import type { ServicioProyectos } from '../proyectos/servicio';
import { REQUIRED_PREFERENCE_VALUES } from '../security/web-preferences';
import { leerFirewall } from '../security/firewall';
import type { ConnectionLog } from '../security/network-policy';

export interface IpcDependencies {
  /** Preferencias con las que se creó la ventana principal. */
  getWindowPreferences: () => WebPreferences | undefined;
  getWindow: () => BrowserWindow | null;
  connectionLog: ConnectionLog;
  cspActive: boolean;
  dataDirectorySynced: boolean;
  boveda: ServicioBoveda;
  proyectos: ServicioProyectos;
  ejecuciones: ServicioEjecuciones;
  evidencias: ServicioEvidencias;
  hallazgos: ServicioHallazgos;
  reportes: ServicioReportes;
  informes: ServicioInformes;
  paquetes: ServicioPaquetes;
  /** Copia redactado; lo sensible se limpia a los 30 segundos (3.9). */
  copiar: (texto: string, sensible: boolean) => Promise<{ limpiaEnMs: number | null }>;
  alCambiarBloqueoMinutos: (minutos: number) => void;
}

type Implementations = { [C in IpcChannel]: IpcImplementation<C> };

function buildImplementations(deps: IpcDependencies): Implementations {
  const { boveda, proyectos, ejecuciones, evidencias, hallazgos, reportes, informes, paquetes } =
    deps;
  return {
    'app:getInfo': () => ({
      name: app.getName(),
      version: app.getVersion(),
      platform: process.platform as 'win32' | 'darwin' | 'linux',
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      isPackaged: app.isPackaged,
    }),

    // Los avisos de terceros del build, dentro del asar (D11). Sin BOM: es para mostrar.
    'app:avisosDeTerceros': () => {
      try {
        const texto = readFileSync(
          path.join(app.getAppPath(), 'out/avisos/THIRD_PARTY_NOTICES.txt'),
          'utf8',
        );
        return { disponible: true as const, texto: texto.replace(/^\ufeff/, '') };
      } catch {
        return { disponible: false as const };
      }
    },

    // D7 a: el firewall de Windows, con argumentos constantes y SystemRoot validado (firewall.ts).
    'security:firewall': () =>
      leerFirewall({ plataforma: process.platform, systemRoot: process.env.SystemRoot }),

    // Reporta las preferencias con las que se creó la ventana. La interfaz
    // además verifica en vivo que no tiene acceso a Node (App.tsx).
    'security:getStatus': () => {
      const actual = (deps.getWindowPreferences() ?? {}) as Record<string, unknown>;
      return {
        contextIsolation: actual.contextIsolation === REQUIRED_PREFERENCE_VALUES.contextIsolation,
        sandbox: actual.sandbox === REQUIRED_PREFERENCE_VALUES.sandbox,
        nodeIntegration: actual.nodeIntegration === true,
        webSecurity: actual.webSecurity !== false,
        cspActive: deps.cspActive,
        networkPolicy: 'deny-by-default' as const,
        telemetry: 'none' as const,
        dataDirectorySynced: deps.dataDirectorySynced,
      };
    },

    // Las de la interfaz, en memoria, y las de las ejecuciones, en la base cifrada.
    'privacy:listConnections': ({ limit }) => {
      const todas = [...deps.connectionLog.list(limit), ...ejecuciones.conexionesRecientes(limit)];
      return todas
        .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
        .slice(0, limit)
        .map((conexion, id) => ({ ...conexion, id }));
    },

    // El tema lo decide nativeTheme: cambia la barra de título de la ventana y
    // la media query prefers-color-scheme de la interfaz al mismo tiempo.
    // La preferencia se guarda en la configuración cifrada: con la bóveda
    // bloqueada no se conoce, y las pantallas siguen al sistema.
    'appearance:get': () => currentAppearance(boveda),
    'appearance:setTheme': ({ preference }) => {
      boveda.cambiarConfiguracion({ tema: preference });
      nativeTheme.themeSource = preference;
      return currentAppearance(boveda);
    },
    // Como el tema: va en la configuración cifrada, y con la bóveda bloqueada se usa «expandida».
    'appearance:setBarraLateral': ({ estado }) => {
      boveda.cambiarConfiguracion({ barraLateral: estado });
      return currentAppearance(boveda);
    },

    'vault:getStatus': () => ({
      estado: boveda.estado(),
      esperaSegundos: boveda.esperaSegundos(),
    }),
    'vault:create': async ({ contrasena, confirmacion }) => {
      if (contrasena !== confirmacion) return { resultado: 'rechazada', motivo: 'no-coincide' };
      // Sin consulta de actualizaciones en la fase 1 (ADR 051, D16): la decide el asistente cuando exista.
      return boveda.crear(contrasena, false);
    },
    'vault:unlock': ({ contrasena }) => boveda.desbloquear(contrasena),
    'vault:lock': () => {
      boveda.bloquear();
      return { estado: 'bloqueada' };
    },
    'vault:getSettings': () => {
      const { bloqueoMinutos, retencionDias } = boveda.configuracion();
      return { bloqueoMinutos, retencionDias };
    },
    'vault:setSettings': ({ bloqueoMinutos, retencionDias }) => {
      const anterior = boveda.configuracion().retencionDias;
      const guardada = boveda.cambiarConfiguracion({ bloqueoMinutos, retencionDias });
      deps.alCambiarBloqueoMinutos(guardada.bloqueoMinutos);
      // EVI-06: cambiar la retención queda en la auditoría, sin el valor.
      if (guardada.retencionDias !== anterior) evidencias.registrarCambioDeRetencion();
      return { bloqueoMinutos: guardada.bloqueoMinutos, retencionDias: guardada.retencionDias };
    },
    'vault:createBackup': async () => {
      const destino = await elegirDestinoDeCopia(deps.getWindow());
      if (!destino) return { resultado: 'cancelada' };
      boveda.crearCopia(destino);
      return { resultado: 'creada' };
    },
    'vault:restoreBackup': async ({ contrasena }) => {
      const estado = boveda.estado();
      if (estado === 'bloqueada') return { resultado: 'rechazada' };
      const origen = await elegirCopiaARestaurar(deps.getWindow(), estado === 'danada');
      if (!origen) return { resultado: 'cancelada' };
      return boveda.restaurar(origen, contrasena);
    },

    'proyectos:listar': () => proyectos.listar(),
    'proyectos:obtener': ({ id }) => proyectos.obtener(id),
    'proyectos:validar': ({ proyecto, id }) => proyectos.validar(proyecto, id),
    'proyectos:crear': ({ proyecto, aceptacion }) => proyectos.crear(proyecto, aceptacion),
    'proyectos:actualizar': ({ id, proyecto }) => {
      const respuesta = proyectos.actualizar(id, proyecto);
      if (respuesta.resultado === 'actualizado' && !respuesta.autorizacion.vigente) {
        ejecuciones.cortarDeProyecto(id);
      }
      return respuesta;
    },
    'proyectos:eliminar': ({ id, nombreConfirmacion }) => {
      ejecuciones.cortarDeProyecto(id);
      const respuesta = proyectos.eliminar(id, nombreConfirmacion);
      // Sus filas (y semillas) ya no están: los archivos se borran también (TS-10).
      if (respuesta.resultado === 'eliminado') evidencias.despuesDeEliminarProyecto();
      return respuesta;
    },
    'proyectos:aceptarAutorizacion': ({ id, aceptacion }) =>
      proyectos.aceptarAutorizacion(id, aceptacion),
    'credenciales:guardar': (solicitud) => proyectos.guardarCredencial(solicitud),
    'credenciales:reemplazarSecreto': ({ proyectoId, credencialId, secreto }) =>
      proyectos.reemplazarSecreto(proyectoId, credencialId, secreto),
    'credenciales:eliminar': ({ proyectoId, credencialId }) =>
      proyectos.eliminarCredencial(proyectoId, credencialId),
    'credenciales:probarLogin': ({ proyectoId, credencialId }) =>
      ejecuciones.probarLogin(proyectoId, credencialId),
    'ejecuciones:lanzarEscaneo': ({ proyectoId, credencialId }) =>
      ejecuciones.lanzarEscaneo(proyectoId, credencialId),
    'ejecuciones:reanudar': ({ ejecucionId }) => ejecuciones.reanudar(ejecucionId),
    'ejecuciones:cancelar': ({ ejecucionId }) => ejecuciones.cancelar(ejecucionId),
    'ejecuciones:listar': ({ proyectoId }) => ejecuciones.listar(proyectoId),
    'ejecuciones:detalle': ({ ejecucionId }) => ejecuciones.detalle(ejecucionId),
    'ejecuciones:listarTodas': ({ proyectoId }) => hallazgos.listarEjecuciones(proyectoId),
    'ejecuciones:comparar': ({ anteriorId, posteriorId }) =>
      hallazgos.comparar(anteriorId, posteriorId),
    'hallazgos:listar': (filtros) => hallazgos.listar(filtros),
    'hallazgos:detalle': ({ hallazgoId }) => hallazgos.detalle(hallazgoId),
    'hallazgos:decidir': (solicitud) => hallazgos.decidir(solicitud),
    'hallazgos:cambiarSeveridad': (solicitud) => hallazgos.cambiarSeveridad(solicitud),
    'hallazgos:resolverEnLote': ({ hallazgoIds }) => hallazgos.resolverEnLote(hallazgoIds),
    'reportes:crear': ({ hallazgoIds }) => reportes.crear(hallazgoIds),
    'reportes:obtener': ({ reporteId }) => reportes.obtener(reporteId),
    'reportes:listar': ({ proyectoId }) => reportes.listar(proyectoId),
    'reportes:guardar': ({ reporteId, severidad, contenido }) =>
      reportes.guardar(reporteId, { severidad, contenido }),
    'reportes:vistaPrevia': ({ reporteId, formato, evidenciaIds }) =>
      reportes.vistaPrevia(reporteId, formato, evidenciaIds),
    'reportes:exportar': ({ reporteId, formato, evidenciaIds, confirmaAlertas }) =>
      reportes.exportar(reporteId, formato, evidenciaIds, confirmaAlertas),
    'reportes:exportarCaptura': ({ reporteId, evidenciaId, imagen, tapados }) =>
      reportes.exportarCaptura(reporteId, evidenciaId, imagen, tapados),
    'paquetes:vistaPrevia': ({ reporteId, evidenciaIds }) =>
      reportes.vistaPreviaPaquete(reporteId, evidenciaIds),
    'paquetes:exportar': ({ reporteId, evidenciaIds, confirmaAlertas }) =>
      reportes.exportarPaquete(reporteId, evidenciaIds, confirmaAlertas),
    'paquetes:importar': ({ contrasena }) => paquetes.importar(contrasena),
    'informes:vistaPrevia': ({ ejecucionId }) => informes.vistaPrevia(ejecucionId),
    'informes:exportar': ({ ejecucionId, formato, confirmaAlertas }) =>
      informes.exportar(ejecucionId, formato, confirmaAlertas),
    'portapapeles:copiar': ({ texto, sensible }) => deps.copiar(texto, sensible),
    'evidencias:listar': ({ ejecucionId }) => evidencias.listar(ejecucionId),
    'evidencias:obtenerVista': ({ evidenciaId }) => evidencias.vista(evidenciaId),
    'evidencias:obtenerFotograma': ({ evidenciaId, indice }) =>
      evidencias.fotograma(evidenciaId, indice),
    'evidencias:noCumplenModoSensible': ({ proyectoId }) =>
      evidencias.noCumplenModoSensible(proyectoId),
    'evidencias:resolverModoSensible': ({ proyectoId, accion }) =>
      evidencias.resolverModoSensible(proyectoId, accion),
  };
}

export function registerIpc(deps: IpcDependencies, options: HandlerOptions): void {
  const implementations = buildImplementations(deps);
  for (const channel of IPC_CHANNELS) {
    registerChannel(channel, implementations[channel], options);
  }
}

function registerChannel<C extends IpcChannel>(
  channel: C,
  implementation: IpcImplementation<C>,
  options: HandlerOptions,
): void {
  ipcMain.handle(channel, createIpcHandler(channel, implementation, options));
}

function currentAppearance(boveda: ServicioBoveda) {
  return {
    preference: nativeTheme.themeSource,
    effective: nativeTheme.shouldUseDarkColors ? ('dark' as const) : ('light' as const),
    // Con la bóveda bloqueada no se conoce (va cifrada): se usa el valor por defecto.
    barraLateral:
      boveda.estado() === 'desbloqueada'
        ? boveda.configuracion().barraLateral
        : ('expandida' as const),
  };
}

import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  Menu,
  nativeTheme,
  powerMonitor,
  protocol,
  utilityProcess,
} from 'electron';
import { conectarActividad, DetectorInactividad } from './boveda/inactividad';
import type { ServicioBoveda } from './boveda/servicio';
import type { ServicioEjecuciones } from './ejecuciones/servicio';
import type { ServicioEvidencias } from './evidencias/servicio';
import type { ServicioHallazgos } from './hallazgos/servicio';
import type { ServicioReportes } from './reportes/servicio';
import type { ServicioInformes } from './reportes/informes';
import type { ServicioPaquetes } from './paquetes/servicio';
import type { CopiaSegura } from './reportes/portapapeles';
import { limpiarPerfilesHuerfanos } from './ejecuciones/perfiles';
import { crearLanzador } from './ejecuciones/procesos';
import type { ServicioProyectos } from './proyectos/servicio';
import { ipcEventos } from '@qatlas/shared';
import { applyHardening } from './hardening';
import { registerIpc } from './ipc/register';
import { makeSenderCheck } from './ipc/create-handler';
import { APP_HOST, APP_ORIGIN, APP_SCHEME, resolveAppRequest } from './security/app-protocol';
import { buildCsp } from './security/csp';
import { menuDeLaAplicacion } from './security/menu';
import iconoIco from '../../resources/icon.ico?asset';
import iconoPng from '../../resources/icon.png?asset';
import { isLikelySyncedPath, resolveDataDirectory } from './security/data-dir';
import { rechazarDepuracionRemota } from './security/depuracion-remota';
import {
  ControlInstalacion,
  verificarInstalacion,
  type NavegadorRegistrado,
} from './security/instalacion';
import { verificarNativos, type ModuloNativo } from './security/nativos';
import { ConnectionLog } from './security/network-policy';
import { SECURE_WEB_PREFERENCES } from './security/web-preferences';
import { iniciarRegistro, registrar } from './registro';
import { marcarArranque } from './arranque';

/** Lo define electron.vite.config.ts en el build. */
declare const __QATLAS_NATIVOS__: readonly ModuloNativo[];
/** El navegador registrado para esta plataforma (scripts/navegador-hashes.json), en el bundle (D5). */
declare const __QATLAS_NAVEGADOR__: NavegadorRegistrado | null;

/**
 * Punto de entrada del proceso principal de QAtlas.
 * Todo lo que va antes de `app.whenReady()` debe ejecutarse al cargar el módulo.
 */

// --- Antes de que la app esté lista -------------------------------------------

// Lo primero: sin depuración remota si la fuse de inspección del ejecutable está apagada (D10).
if (rechazarDepuracionRemota(process.argv, process.execPath)) {
  app.exit(1);
  process.exit(1);
}

// Sandbox de Chromium obligatorio para todos los renderers, aunque alguien
// olvide la opción al crear una ventana.
app.enableSandbox();

// Una sola instancia: evita dos procesos escribiendo la misma bóveda.
if (!app.requestSingleInstanceLock()) {
  app.quit();
}

// Bóveda en almacenamiento local, nunca en una carpeta sincronizada por defecto.
const dataDirectory = resolveDataDirectory(process.platform, process.env, app.getPath('userData'));
app.setPath('userData', dataDirectory);
app.setPath('sessionData', path.join(dataDirectory, 'session'));
const dataDirectorySynced = isLikelySyncedPath(dataDirectory);
// Logs técnicos dentro de la carpeta de datos, con rotación (3.13, ADR 034). También a la consola.
iniciarRegistro({ carpeta: path.join(dataDirectory, 'logs'), consola: true });
marcarArranque('registro');

// Esquema propio para la interfaz empaquetada.
protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
  },
]);

const devServerUrl = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL;
const devServerOrigin = devServerUrl ? new URL(devServerUrl).origin : undefined;
const rendererDir = path.join(import.meta.dirname, '../renderer');
const connectionLog = new ConnectionLog();

let mainWindow: BrowserWindow | null = null;
let saliendo = false;

const requerir = createRequire(import.meta.url);
const MS_POR_MINUTO = 60_000;
const INTERVALO_INACTIVIDAD_MS = 5_000;
// El límite real lo fija la configuración cifrada al desbloquear.
const inactividad = new DetectorInactividad(15 * MS_POR_MINUTO, performance.now());

const allowedOrigins = devServerOrigin ? [APP_ORIGIN, devServerOrigin] : [APP_ORIGIN];
const isAllowedOrigin = makeSenderCheck(allowedOrigins);

// --- Interfaz empaquetada vía app:// ------------------------------------------

function registerAppProtocol(): void {
  const csp = buildCsp({ dev: false });
  protocol.handle(APP_SCHEME, async (request) => {
    const resolved = resolveAppRequest(request.url, rendererDir);
    if (!resolved.ok) return new Response(null, { status: resolved.status });
    try {
      const body = await readFile(resolved.filePath);
      return new Response(body, {
        status: 200,
        headers: {
          'Content-Type': resolved.mimeType,
          'Content-Security-Policy': csp,
          'X-Content-Type-Options': 'nosniff',
          'Cross-Origin-Opener-Policy': 'same-origin',
          'Cross-Origin-Resource-Policy': 'same-origin',
          'Referrer-Policy': 'no-referrer',
        },
      });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
}

// --- Ventana principal ----------------------------------------------------------

let mainWindowPreferences: Electron.WebPreferences | undefined;

function createMainWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'QAtlas',
    // Ventana y barra de tareas. En Windows, el ICO trae cada tamaño dibujado para que se lea.
    icon: process.platform === 'win32' ? iconoIco : iconoPng,
    // Mismo fondo que la interfaz, para que no haya un destello al abrir.
    backgroundColor: windowBackground(),
    webPreferences: {
      ...SECURE_WEB_PREFERENCES,
      // Repetidos de forma explícita para que el análisis estático
      // (Electronegativity) y las revisiones de código los vean acá mismo.
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      disableBlinkFeatures: 'Auxclick',
      preload: path.join(import.meta.dirname, '../preload/index.cjs'),
      // Solo con electron-vite dev; nunca en un build, empaquetado o no (especificación 3.6).
      devTools: __QATLAS_DESARROLLO__,
    },
  });
  mainWindowPreferences = { ...SECURE_WEB_PREFERENCES, devTools: __QATLAS_DESARROLLO__ };
  if (!__QATLAS_DESARROLLO__) {
    // Defensa en profundidad: con devTools en false no se abren, y si algo las abriera, se cierran.
    window.webContents.on('devtools-opened', () => {
      window.webContents.closeDevTools();
    });
  }

  const onThemeChange = (): void => {
    window.setBackgroundColor(windowBackground());
  };
  nativeTheme.on('updated', onThemeChange);
  window.on('closed', () => {
    nativeTheme.off('updated', onThemeChange);
  });

  conectarActividad(window.webContents, inactividad, () => performance.now());

  window.once('ready-to-show', () => {
    window.show();
  });
  window.on('closed', () => {
    mainWindow = null;
  });

  if (devServerUrl) {
    void window.loadURL(devServerUrl);
  } else {
    void window.loadURL(`${APP_SCHEME}://${APP_HOST}/index.html`);
  }
  return window;
}

function windowBackground(): string {
  // Debe coincidir con --qa-bg en styles.css.
  return nativeTheme.shouldUseDarkColors ? '#0b0d12' : '#f6f7f9';
}

// --- Arranque --------------------------------------------------------------------

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

/**
 * Verifica los módulos nativos ANTES de cargarlos. Por eso el servicio de la bóveda, que los
 * importa, se carga de forma dinámica recién acá (ADR 007, TS-07).
 */
async function cargarServicios(): Promise<{
  boveda: ServicioBoveda;
  proyectos: ServicioProyectos;
  ejecuciones: ServicioEjecuciones;
  evidencias: ServicioEvidencias;
  hallazgos: ServicioHallazgos;
  reportes: ServicioReportes;
  informes: ServicioInformes;
  paquetes: ServicioPaquetes;
  copia: CopiaSegura;
  copiar: (texto: string, sensible: boolean) => Promise<{ limpiaEnMs: number | null }>;
} | null> {
  const carpetaDelPaquete = (paquete: string): string =>
    path.dirname(requerir.resolve(`${paquete}/package.json`));
  if (!verificarNativos(__QATLAS_NATIVOS__, { carpetaDelPaquete })) return null;

  const { ServicioBoveda: Servicio, leerInstalacionDe } = await import('./boveda/servicio');
  const { ServicioProyectos: Proyectos } = await import('./proyectos/servicio');
  const { ServicioEjecuciones: Ejecuciones } = await import('./ejecuciones/servicio');
  const { redactarLoGuardado } = await import('./ejecuciones/redaccion-guardada');
  const { fusionarLoGuardado } = await import('./hallazgos/huellas-guardadas');
  const { ServicioEvidencias: Evidencias } = await import('./evidencias/servicio');
  const { ServicioHallazgos: Hallazgos } = await import('./hallazgos/servicio');
  const { ServicioReportes: Reportes } = await import('./reportes/servicio');
  const { ServicioInformes: Informes } = await import('./reportes/informes');
  const { CopiaSegura: Copia } = await import('./reportes/portapapeles');
  const { destinosNativos } = await import('./reportes/destino');
  const { fuentesEmpaquetadas, renderizarPdf } = await import('./reportes/pdf');
  const { REDACTOR } = await import('./ejecuciones/redaccion');
  const copia = new Copia({
    escribir: (texto) => clipboard.writeText(texto),
    leer: () => clipboard.readText(),
    limpiar: () => {
      clipboard.clear();
    },
  });
  // Se completa enseguida: ejecuciones depende de los otros dos servicios, y la bóveda la avisa.
  const dependientes: {
    ejecuciones?: ServicioEjecuciones;
    evidencias?: ServicioEvidencias;
    instalacion?: ControlInstalacion;
  } = {};
  const boveda = new Servicio({
    carpeta: dataDirectory,
    // Lo guardado antes de la redacción (semana 7) se redacta al abrir la base (ADR 033).
    alAbrir: (base, maestra) => {
      redactarLoGuardado(base, maestra);
      // Después de redactar: la huella de lo guardado antes de la semana 8, y la fusión (ADR 047).
      fusionarLoGuardado(base, maestra);
      // EVI-06: la retención, y los restos ilegibles de una ejecución cortada (ADR 038).
      dependientes.evidencias?.alAbrir(base);
    },
    antesDeBloquear: (base) => {
      dependientes.ejecuciones?.alBloquearse(base);
    },
    alBloquear: () => {
      dependientes.evidencias?.alBloquear();
      dependientes.instalacion?.alBloquear();
      // Lo sensible que quedó en el portapapeles no sobrevive al bloqueo (3.9).
      void copia.limpiarPendiente();
      // Las pantallas previas al desbloqueo siguen al sistema: la preferencia está cifrada.
      nativeTheme.themeSource = 'system';
      // Recargar descarta todo el estado de la interfaz: vuelve al desbloqueo sin datos.
      if (!saliendo) mainWindow?.webContents.reload();
    },
    alDesbloquear: ({ tema, bloqueoMinutos }, base) => {
      dependientes.ejecuciones?.recuperar(base);
      // El navegador instalado: completo una vez por versión, chrome.exe en cada desbloqueo (D5).
      void dependientes.instalacion?.alDesbloquear(leerInstalacionDe(base));
      nativeTheme.themeSource = tema;
      inactividad.cambiarLimite(bloqueoMinutos * MS_POR_MINUTO);
      inactividad.registrarActividad(performance.now());
    },
  });
  const carpetaNavegadores = path.join(process.resourcesPath, 'navegadores');
  const instalacion = new ControlInstalacion({
    // En desarrollo, el navegador lo verifican los scripts (ADR 020).
    aplica: app.isPackaged,
    verificar: (guardada) =>
      verificarInstalacion({
        registrado: __QATLAS_NAVEGADOR__,
        carpetaNavegadores,
        version: app.getVersion(),
        guardada,
        plataforma: process.platform,
      }),
    guardar: (verificacion) => {
      boveda.guardarInstalacionVerificada(verificacion);
    },
    registrarEvento: registrar,
  });
  dependientes.instalacion = instalacion;
  // Un cambio de credencial o de alcance deja sin valor la sesión guardada de ese proyecto (ADR 026).
  const proyectos = new Proyectos(boveda, (proyectoId) => {
    dependientes.ejecuciones?.descartarSesiones(proyectoId);
  });
  const evidencias = new Evidencias(boveda, proyectos, dataDirectory);
  dependientes.evidencias = evidencias;
  const ejecuciones = new Ejecuciones(
    boveda,
    proyectos,
    crearLanzador({
      carpetaDatos: dataDirectory,
      carpetaCompilada: import.meta.dirname,
      // Empaquetado, el navegador viaja en el instalador (semana 10). Nunca se descarga solo.
      rutaNavegadores: app.isPackaged ? carpetaNavegadores : process.env.PLAYWRIGHT_BROWSERS_PATH,
    }),
    Date.now,
    (progreso) => {
      // Validado antes de salir, como la respuesta de un canal: nada no declarado llega a la interfaz.
      const valido = ipcEventos['ejecuciones:progreso'].safeParse(progreso);
      if (valido.success) mainWindow?.webContents.send('ejecuciones:progreso', valido.data);
    },
    undefined,
    evidencias,
    () => instalacion.motivo(),
  );
  dependientes.ejecuciones = ejecuciones;
  const hallazgos = new Hallazgos(boveda, proyectos);
  const { mostrarContrasenaNativa } = await import('./paquetes/dialogos');
  const reportes = new Reportes({
    boveda,
    proyectos,
    evidencias,
    // La contraseña del paquete se copia tal cual: pasarla por la redacción la taparía.
    mostrarContrasena: mostrarContrasenaNativa(
      () => mainWindow,
      (texto) => copia.copiar(texto, true),
    ),
    destinos: destinosNativos(() => mainWindow),
    renderizarPdf,
    fuentes: fuentesEmpaquetadas,
  });
  // Se redacta otra vez antes de copiar: un secreto nunca se copia en claro. Si el detector encontró algo,
  // es sensible y se limpia a los 30 segundos (3.9).
  const copiar = (texto: string, sensible: boolean) => {
    const { texto: redactado, registros } = REDACTOR.texto(texto);
    return copia.copiar(redactado, sensible || registros.length > 0);
  };
  const informes = new Informes({
    boveda,
    detalle: (id) => ejecuciones.detalle(id),
    comparar: (anterior, posterior) => hallazgos.comparar(anterior, posterior),
    destinos: destinosNativos(() => mainWindow),
    renderizarPdf,
    fuentes: fuentesEmpaquetadas,
  });
  const { ServicioPaquetes: Paquetes } = await import('./paquetes/servicio');
  const { elegirPaqueteNativo } = await import('./paquetes/dialogos');
  const { LIMITES_IMPORTADOR, supervisar } = await import('./paquetes/aislado');
  const { carpetaDeTrabajo, entornoMinimo } = await import('./ejecuciones/perfiles');
  const paquetes = new Paquetes({
    boveda,
    proyectos,
    evidencias,
    elegirPaquete: elegirPaqueteNativo(() => mainWindow),
    // ENT-01: un proceso aparte, con el entorno vacío y un tope de memoria de V8; el principal lo corta si
    // se pasa del tiempo o de la memoria (ADR 050).
    abrirAislado: (paquete, clave) =>
      supervisar(
        utilityProcess.fork(path.join(import.meta.dirname, 'proceso-importador.js'), [], {
          serviceName: 'qatlas-importador',
          stdio: 'ignore',
          // La carpeta de la instalación, no la de donde se abrió la app (perfiles.ts).
          cwd: carpetaDeTrabajo(process.execPath),
          env: entornoMinimo(process.env, {}),
          execArgv: ['--max-old-space-size=512'],
        }),
        { paquete, clave },
        LIMITES_IMPORTADOR,
        (pid) => app.getAppMetrics().find((m) => m.pid === pid)?.memory.workingSetSize ?? null,
      ),
  });
  return {
    boveda,
    proyectos,
    ejecuciones,
    evidencias,
    hallazgos,
    reportes,
    informes,
    paquetes,
    copia,
    copiar,
  };
}

function vigilarBloqueo(boveda: ServicioBoveda): void {
  const bloquear = (): void => {
    boveda.bloquear();
  };
  powerMonitor.on('suspend', bloquear);
  powerMonitor.on('lock-screen', bloquear);
  app.on('before-quit', () => {
    saliendo = true;
    bloquear();
  });
  setInterval(() => {
    if (boveda.estado() === 'desbloqueada' && inactividad.venció(performance.now())) bloquear();
  }, INTERVALO_INACTIVIDAD_MS).unref();
}

void app.whenReady().then(async () => {
  marcarArranque('listo');
  const menu = menuDeLaAplicacion({
    desarrollo: __QATLAS_DESARROLLO__,
    plataforma: process.platform,
  });
  if (menu.tipo === 'ninguno') Menu.setApplicationMenu(null);
  if (menu.tipo === 'plantilla') Menu.setApplicationMenu(Menu.buildFromTemplate(menu.plantilla));

  const servicios = await cargarServicios();
  marcarArranque('servicios');
  if (!servicios) {
    dialog.showErrorBox(
      'QAtlas no puede iniciar',
      'Un componente de la aplicación fue modificado o no se encuentra. Por seguridad no se ejecuta nada. Volvé a instalar QAtlas.',
    );
    app.exit(1);
    return;
  }
  const {
    boveda,
    proyectos,
    ejecuciones,
    evidencias,
    hallazgos,
    reportes,
    informes,
    paquetes,
    copiar,
  } = servicios;
  vigilarBloqueo(boveda);
  limpiarPerfilesHuerfanos(dataDirectory);

  applyHardening({
    devServerOrigin,
    connectionLog,
    isAllowedNavigation: isAllowedOrigin,
  });
  registerAppProtocol();
  registerIpc(
    {
      getWindowPreferences: () => mainWindowPreferences,
      getWindow: () => mainWindow,
      connectionLog,
      cspActive: true,
      dataDirectorySynced,
      boveda,
      proyectos,
      ejecuciones,
      evidencias,
      hallazgos,
      reportes,
      informes,
      paquetes,
      copiar,
      alCambiarBloqueoMinutos: (minutos) => {
        inactividad.cambiarLimite(minutos * MS_POR_MINUTO);
      },
    },
    {
      isAllowedSender: isAllowedOrigin,
      isVaultLocked: () => boveda.estado() !== 'desbloqueada',
      onRejected: (channel, code) => {
        // Sin datos de la solicitud: solo canal y motivo. Un canal que no existe se rechaza del log.
        registrar('ipc.rechazado', { canal: channel, codigo: code });
      },
    },
  );

  mainWindow = createMainWindow();
  marcarArranque('ventana');
  mainWindow.webContents.once('did-finish-load', () => marcarArranque('ventana-cargada'));

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) mainWindow = createMainWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

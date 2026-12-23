import { mkdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { utilityProcess } from 'electron';
import { MensajeDelRunner } from '@qatlas/runner';
import { carpetaDeTrabajo, carpetaPerfil, entornoMinimo, opcionesDelRunner } from './perfiles';
import { conectarProxy } from './proxy-proceso';
import type { LanzadorDeProcesos, ProcesoRunner } from './servicio';

const TIEMPO_INICIO_PROXY_MS = 10_000;

export interface OpcionesLanzador {
  carpetaDatos: string;
  carpetaCompilada: string;
  /** Dónde están los navegadores. `undefined`: el lugar por defecto de Playwright, en desarrollo. */
  rutaNavegadores: string | undefined;
}

export function crearLanzador({
  carpetaDatos,
  carpetaCompilada,
  rutaNavegadores,
}: OpcionesLanzador): LanzadorDeProcesos {
  return {
    iniciarProxy: (datos, alRegistrar) =>
      conectarProxy(
        utilityProcess.fork(path.join(carpetaCompilada, 'proceso-proxy.js'), [], {
          serviceName: 'qatlas-proxy',
          stdio: 'ignore',
          // La carpeta de la instalación, no la de donde se abrió la app (perfiles.ts).
          cwd: carpetaDeTrabajo(process.execPath),
          env: entornoMinimo(process.env, {}),
        }),
        datos,
        alRegistrar,
        TIEMPO_INICIO_PROXY_MS,
      ),

    iniciarRunner: (ejecucionId) => {
      const perfil = carpetaPerfil(carpetaDatos, ejecucionId);
      mkdirSync(perfil, { recursive: true, mode: 0o700 });
      // Carpeta de trabajo en la instalación, el perfil como argumento, y en Windows ComSpec, PATH fijo y
      // NoDefaultCurrentDirectoryInExePath: ningún ejecutable se busca en una carpeta escribible (perfiles.ts).
      // Si SystemRoot no valida, opcionesDelRunner falla y el runner no arranca.
      const opciones = opcionesDelRunner({
        perfil,
        ejecutable: process.execPath,
        origen: process.env,
        plataforma: process.platform,
        rutaNavegadores,
      });
      const hijo = utilityProcess.fork(
        path.join(carpetaCompilada, 'proceso-runner.js'),
        opciones.argumentos,
        {
          serviceName: 'qatlas-runner',
          stdio: 'ignore',
          cwd: opciones.cwd,
          env: opciones.env,
        },
      );
      const oyentesDeSalida: (() => void)[] = [];
      let salio = false;
      hijo.once('exit', () => {
        salio = true;
        for (const oyente of oyentesDeSalida) oyente();
      });
      const proceso: ProcesoRunner = {
        enviar: (mensaje) => {
          hijo.postMessage(mensaje);
        },
        alMensaje: (oyente) => {
          hijo.on('message', (crudo: unknown) => {
            const mensaje = MensajeDelRunner.safeParse(crudo);
            if (mensaje.success) oyente(mensaje.data);
          });
        },
        alSalir: (oyente) => {
          if (salio) oyente();
          else oyentesDeSalida.push(oyente);
        },
        detener: () => {
          if (!salio) hijo.kill();
        },
      };
      return proceso;
    },

    // Sin bloquear el proceso principal. En Windows, mientras un Chromium tiene archivos del perfil
    // abiertos, borrar falla: los reintentos esperan a que termine (si el runner se cortó por tiempo, su
    // navegador cierra al perder el pipe de control). Lo que no se borre, lo borra el próximo inicio.
    limpiarPerfil: (ejecucionId) =>
      rm(carpetaPerfil(carpetaDatos, ejecucionId), {
        recursive: true,
        force: true,
        maxRetries: 20,
        retryDelay: 250,
      }),
  };
}

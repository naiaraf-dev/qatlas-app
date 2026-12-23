import { mkdirSync } from 'node:fs';
import path from 'node:path';
import type { _electron, ElectronApplication, Page } from '@playwright/test';
import { chromium } from 'playwright-core';
import { rutaElectron } from '../scripts/ruta-electron.mjs';
import { CARPETA_DE_LA_APP } from './carpeta-de-prueba';
import { registroDeLanzamiento } from './registro-lanzamiento';

const APP_DIR = path.resolve(import.meta.dirname, '../apps/desktop');

/**
 * Dónde están los navegadores de este equipo. Hay que decirlo: `carpeta` reemplaza %LOCALAPPDATA%,
 * que es donde Playwright los busca por defecto. Es una variable estándar de Playwright.
 */
function rutaNavegadores(): string {
  const partes = chromium.executablePath().split(path.sep);
  const indice = partes.findIndex((parte) => /^chromium-\d+$/.test(parte));
  return partes.slice(0, indice).join(path.sep);
}

/**
 * `QATLAS_E2E_EJECUTABLE`: en el job de Windows del CI, la copia de QAtlas instalado con la fuse de
 * inspección encendida (D9). Sin ella, el Electron de desarrollo con la app compilada, con la ruta de
 * `rutaElectron()`: si no se la pasamos, Playwright carga el `index.js` de electron, que lo baja si falta.
 */
const EJECUTABLE = process.env.QATLAS_E2E_EJECUTABLE;

/**
 * Límite propio del lanzamiento, menor que los 30 s del hook: si la app no arranca, falla `electron.launch`
 * con su registro (que el log imprime sin rutas) en vez de cortar el hook sin decir dónde se trabó. Lanzar
 * tarda 2 a 3 s en el CI.
 */
export const LIMITE_LANZAMIENTO_MS = 20_000;

/**
 * Abre la app compilada con su carpeta de datos dentro de `carpeta`: en Windows, %LOCALAPPDATA%; en
 * Linux y macOS, `--user-data-dir`. Nunca toca la bóveda real del equipo.
 */
export async function lanzarApp(
  electron: typeof _electron,
  carpeta: string,
  entorno: Record<string, string> = {},
): Promise<{ app: ElectronApplication; page: Page; diagnostico: string[] }> {
  mkdirSync(carpeta, { recursive: true });
  let app: ElectronApplication;
  const inicio = performance.now();
  try {
    app = await electron.launch({
      timeout: LIMITE_LANZAMIENTO_MS,
      executablePath: EJECUTABLE ?? rutaElectron(),
      args: [
        ...(EJECUTABLE ? [] : [APP_DIR]),
        `--user-data-dir=${path.join(carpeta, CARPETA_DE_LA_APP)}`,
      ],
      // En CI Linux sin entorno gráfico se corre con xvfb-run.
      env: {
        ...process.env,
        ELECTRON_RENDERER_URL: '',
        LOCALAPPDATA: carpeta,
        // La app instalada usa siempre el suyo, de resources/navegadores.
        ...(EJECUTABLE ? {} : { PLAYWRIGHT_BROWSERS_PATH: rutaNavegadores() }),
        ...entorno,
      },
    });
  } catch (error) {
    // El mensaje original lleva la ruta del ejecutable y la línea de comandos: no se muestra.
    console.log(`[lanzamiento] falló a los ${String(Math.round(performance.now() - inicio))} ms`);
    for (const linea of registroDeLanzamiento(
      error instanceof Error ? error.message : String(error),
    )) {
      console.log(`[lanzamiento] ${linea}`);
    }
    // Sin `cause`: el error original lleva rutas y la línea de comandos, y el log del CI es público.
    // eslint-disable-next-line preserve-caught-error -- ya se imprimió su registro, sin rutas
    throw new Error('No se pudo lanzar la app: ver las líneas [lanzamiento] del log');
  }
  // El diagnóstico interno de la app, también en el log del CI. La interfaz no lo muestra.
  const diagnostico: string[] = [];
  app.process().stderr?.on('data', (datos: Buffer) => {
    for (const linea of datos.toString().split(/\r?\n/)) {
      // Los logs técnicos de registrar() (ADR 034).
      if (!linea.includes('[qatlas]')) continue;
      diagnostico.push(linea);
      console.log(linea);
    }
  });
  const lanzada = performance.now();
  const page = await app.firstWindow();
  // Cuánto tarda cada lanzamiento, sin rutas: para ver si el primero de cada parte es más lento (ADR 044).
  console.log(
    `[lanzamiento] lista en ${String(Math.round(lanzada - inicio))} ms, primera ventana en ${String(Math.round(performance.now() - inicio))} ms`,
  );
  return { app, page, diagnostico };
}

import { mkdirSync } from 'node:fs';
import path from 'node:path';
import type { _electron, ElectronApplication, Page } from '@playwright/test';
import { chromium } from 'playwright-core';
import { CARPETA_DE_LA_APP } from './carpeta-de-prueba';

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
 * inspección encendida (D9). Sin ella, el Electron de desarrollo con la app compilada.
 */
const EJECUTABLE = process.env.QATLAS_E2E_EJECUTABLE;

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
  const app = await electron.launch({
    ...(EJECUTABLE ? { executablePath: EJECUTABLE } : {}),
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
  return { app, page: await app.firstWindow(), diagnostico };
}

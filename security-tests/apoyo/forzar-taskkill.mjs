/**
 * Apoyo de `runner-busqueda-de-ejecutables.test.ts`: hace de runner. Se lanza con el Node de Electron
 * (ELECTRON_RUN_AS_NODE) y recibe un JSON con { cwd, env }.
 *
 * Como el runner, toma ese entorno como el suyo y esa carpeta de trabajo, lanza Chromium con playwright-core
 * (con `opcionesChromium`, como todo navegador; el Node de Electron quita los tipos del .ts) y sale con el
 * navegador abierto: al salir, playwright-core lo cierra a la fuerza con
 * `taskkill /pid N /T /F` y `shell: true` (killProcessTree), el camino que se quiere probar.
 */
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { opcionesChromium } from '../../packages/runner/src/motor/opciones-chromium.ts';

const { cwd, env } = JSON.parse(readFileSync(process.argv[2] ?? '', 'utf8'));
for (const nombre of Object.keys(process.env)) Reflect.deleteProperty(process.env, nombre);
Object.assign(process.env, env);
process.chdir(cwd);

try {
  // El navegador verificado, del lugar de siempre (como el runner en desarrollo).
  await chromium.launch(opcionesChromium({ headless: true }));
} catch (error) {
  // Sin el mensaje: trae rutas, y el log del CI es público.
  process.stderr.write(
    `no se pudo lanzar el navegador (${error instanceof Error ? error.name : 'error'})\n`,
  );
  process.exit(2);
}
process.stdout.write('navegador abierto\n');
process.exit(0);

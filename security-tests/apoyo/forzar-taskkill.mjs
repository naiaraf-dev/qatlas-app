/**
 * Apoyo de `runner-busqueda-de-ejecutables.test.ts`: hace de runner. Se lanza con el Node de Electron
 * (ELECTRON_RUN_AS_NODE) y recibe un JSON con { cwd, env, navegadores }.
 *
 * `navegadores` es la carpeta con la copia del navegador: un Chromium cerrado a la fuerza puede dejar un
 * `debug.log` junto a su ejecutable (ADR 018), y la instalación verificada no se toca. Playwright lee
 * `PLAYWRIGHT_BROWSERS_PATH` al importarse, así que tiene que venir en el entorno con el que se lanza este
 * proceso. Si Chromium no sale de la copia, sale con 3 sin lanzar nada.
 *
 * Como el runner, toma ese entorno como el suyo y esa carpeta de trabajo, lanza Chromium con playwright-core
 * (con `opcionesChromium`, como todo navegador; el Node de Electron quita los tipos del .ts) y sale con el
 * navegador abierto: al salir, playwright-core lo cierra a la fuerza con
 * `taskkill /pid N /T /F` y `shell: true` (killProcessTree), el camino que se quiere probar.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { opcionesChromium } from '../../packages/runner/src/motor/opciones-chromium.ts';

const { cwd, env, navegadores } = JSON.parse(readFileSync(process.argv[2] ?? '', 'utf8'));
const relativa = path.relative(navegadores, chromium.executablePath());
if (relativa.startsWith('..') || path.isAbsolute(relativa)) {
  process.stderr.write('el navegador no sale de la copia\n');
  process.exit(3);
}
for (const nombre of Object.keys(process.env)) Reflect.deleteProperty(process.env, nombre);
Object.assign(process.env, env);
process.chdir(cwd);

try {
  // La copia del navegador verificado (el test compara su hash con el registrado).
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

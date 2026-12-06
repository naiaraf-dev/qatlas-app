/**
 * Lanzador de los scripts de medición que corren dentro de Electron (skill semana-qatlas, paso 2):
 *
 *   node_modules/.bin/electron scripts/medir-en-electron.mjs .artefactos/<carpeta>/<script>.cjs
 *
 * Registra los manejadores **antes** de cargar el script: así también un error de sintaxis, que ocurre al
 * cargarlo, va a la terminal y el proceso sale con código 1, sin el cartel «A JavaScript error occurred in
 * the main process», que queda abierto esperando un clic. Si todas las ventanas se cierran, la app no sale
 * sola: sale cuando el script llama a `app.quit()` o falla.
 *
 * Solo acepta scripts dentro de `.artefactos/`: es para mediciones, nunca para la app.
 */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { app } from 'electron';

function salirConError(error) {
  console.error('[medición] error:', error instanceof Error ? error.stack : error);
  app.exit(1);
}

process.on('uncaughtException', salirConError);
process.on('unhandledRejection', salirConError);
app.on('window-all-closed', () => {
  // La medición decide cuándo terminar.
});

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const artefactos = path.join(raiz, '.artefactos') + path.sep;
const script = process.argv.find((arg, i) => i > 1 && arg.endsWith('.cjs'));
const ruta = script ? path.resolve(raiz, script) : '';
if (!ruta.startsWith(artefactos)) {
  salirConError(
    new Error('Uso: electron scripts/medir-en-electron.mjs .artefactos/<carpeta>/<script>.cjs'),
  );
} else {
  // Un import dinámico: si el script no compila, el error llega acá, con los manejadores ya puestos.
  import(pathToFileURL(ruta).href).catch(salirConError);
}

/**
 * Inventario de una carpeta (nombre relativo → SHA-256 del contenido) y su hash. Lo usan
 * `verificar-navegador.mjs` (ADR 020) y los tests que comprueban que la carpeta del navegador queda igual
 * después de usarlo: un archivo que Chromium escribe ahí (un `debug.log`, por ejemplo) cambia el hash y rompe la
 * verificación, y puede traer datos de una ejecución fuera del perfil (ADR 018).
 */
import { createHash } from 'node:crypto';
import { createReadStream, lstatSync, readdirSync } from 'node:fs';
import path from 'node:path';

/** Los escribe Playwright al instalar: cambian en cada equipo. */
export const SIN_CONTENIDO_PROPIO = new Set(['INSTALLATION_COMPLETE', 'DEPENDENCIES_VALIDATED']);

/** Los nombres de log que escribe Chromium: `debug.log` por defecto, `chrome_debug.log` en el perfil. */
export const LOG_DE_CHROMIUM = /^(chrome_)?debug\.log$/i;

/** La carpeta `chromium-<revisión>` del ejecutable. */
export function carpetaDelNavegador(ejecutable) {
  const partes = ejecutable.split(path.sep);
  const indice = partes.findIndex((parte) => /^chromium-\d+$/.test(parte));
  if (indice === -1) throw new Error('No se reconoce la carpeta del navegador.');
  return { carpeta: partes.slice(0, indice + 1).join(path.sep), revision: partes[indice] };
}

function hashDeArchivo(ruta) {
  return new Promise((resolver, rechazar) => {
    const hash = createHash('sha256');
    createReadStream(ruta)
      .on('data', (trozo) => hash.update(trozo))
      .on('end', () => {
        resolver(hash.digest('hex'));
      })
      .on('error', rechazar);
  });
}

/** Nombre relativo (con `/`) → hash del contenido, en orden fijo. No depende de rutas ni de fechas. */
export async function inventarioDeCarpeta(carpeta) {
  const archivos = readdirSync(carpeta, { recursive: true })
    .map((nombre) => nombre.replaceAll('\\', '/'))
    .filter((nombre) => {
      const ruta = path.join(carpeta, nombre);
      return lstatSync(ruta).isFile() && !SIN_CONTENIDO_PROPIO.has(path.basename(nombre));
    })
    .sort();
  const inventario = new Map();
  for (const nombre of archivos)
    inventario.set(nombre, await hashDeArchivo(path.join(carpeta, nombre)));
  return inventario;
}

/** El hash registrado en `navegador-hashes.json`: nombres y contenidos, en el orden del inventario. */
export function hashDeInventario(inventario) {
  const total = createHash('sha256');
  for (const [nombre, hash] of inventario) total.update(`${nombre}\0${hash}\n`);
  return total.digest('hex');
}

export async function hashDeCarpeta(carpeta) {
  return hashDeInventario(await inventarioDeCarpeta(carpeta));
}

/** Qué cambió entre dos inventarios, por nombre relativo (nunca rutas). */
export function diferencias(antes, despues) {
  const nuevos = [...despues.keys()].filter((n) => !antes.has(n));
  const faltan = [...antes.keys()].filter((n) => !despues.has(n));
  const cambiados = [...despues.keys()].filter(
    (n) => antes.has(n) && antes.get(n) !== despues.get(n),
  );
  return { nuevos, faltan, cambiados };
}

/** Los logs de Chromium debajo de una carpeta, por nombre relativo. */
export function logsDeChromium(carpeta) {
  return readdirSync(carpeta, { recursive: true })
    .map((nombre) => nombre.replaceAll('\\', '/'))
    .filter((nombre) => LOG_DE_CHROMIUM.test(path.basename(nombre)))
    .sort();
}

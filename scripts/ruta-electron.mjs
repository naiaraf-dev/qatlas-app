/**
 * La ruta del binario de Electron de desarrollo, sin pasar por `node_modules/electron/index.js`.
 *
 * Ese `index.js` baja Electron si falta el binario, con su `install.js`: por fuera de `setup:native`, que
 * verifica el binario de `extract-zip` contra `nativos-hashes.json` antes de extraer. Acá se lee `path.txt` y
 * se comprueba que el binario exista; si falta, falla con el comando que lo instala bien. Nunca descarga.
 * `ELECTRON_OVERRIDE_DIST_PATH` se ignora a propósito: la ruta sale solo de la instalación verificada.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const RAIZ = path.resolve(import.meta.dirname, '..');
export const MENSAJE_FALTA_ELECTRON = 'falta el binario de Electron: corré npm run setup:native';

/** @param {string} [carpetaElectron] la carpeta del paquete `electron` (para los tests) */
export function rutaElectron(carpetaElectron = path.join(RAIZ, 'node_modules', 'electron')) {
  const archivo = path.join(carpetaElectron, 'path.txt');
  if (!existsSync(archivo)) throw new Error(MENSAJE_FALTA_ELECTRON);
  const relativa = readFileSync(archivo, 'utf8').trim();
  // path.txt lo escribe install.js: un nombre dentro de dist (electron.exe, electron o Electron.app/...).
  const partes = relativa.split(/[\\/]/);
  if (
    relativa === '' ||
    path.isAbsolute(relativa) ||
    /^[A-Za-z]:/.test(relativa) ||
    partes.some((parte) => parte === '' || parte === '.' || parte === '..')
  ) {
    throw new Error('path.txt de Electron no tiene la forma esperada');
  }
  const dist = path.join(carpetaElectron, 'dist');
  const ejecutable = path.join(dist, ...partes);
  if (!existsSync(ejecutable)) throw new Error(MENSAJE_FALTA_ELECTRON);
  return ejecutable;
}

/**
 * Formas de pedir la ruta de Electron que pasan por su `index.js` (y lo pueden bajar). Fuera de Electron,
 * el paquete `electron` exporta la ruta; adentro, la API.
 */
const PATRONES_RUTA = [
  /\b(?:require|requerir)\s*\(\s*['"]electron(?:\/index(?:\.js)?)?['"]\s*\)/,
  /\bimport\s+[A-Za-z_$][\w$]*\s+from\s+['"]electron(?:\/index(?:\.js)?)?['"]/,
  /\bimport\s*\*\s*as\s+[A-Za-z_$][\w$]*\s+from\s+['"]electron(?:\/index(?:\.js)?)?['"]/,
  /\bimport\s*\(\s*['"]electron(?:\/index(?:\.js)?)?['"]\s*\)/,
];

/** @param {string} texto */
export function pideLaRutaDeElectron(texto) {
  return PATRONES_RUTA.some((patron) => patron.test(texto));
}

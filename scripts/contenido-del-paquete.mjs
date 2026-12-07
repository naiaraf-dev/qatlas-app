/**
 * Qué va dentro de la app empaquetada (ADR 051). Lo verifican el build del instalador, el job de Windows
 * del CI sobre lo instalado y el test de seguridad (con listas armadas).
 *
 * - En el asar: `out/`, `package.json` y, de `node_modules`, exactamente los módulos que la app carga.
 *   Nunca cross-spawn ni cross-env (los declara argon2 para compilar), ni mapas de código ni fuentes.
 * - Fuera del asar (`app.asar.unpacked`): solo los dos `.node` de win32-x64, con el hash registrado
 *   (ADR 007).
 *
 * El índice del asar se lee con un lector propio (el encabezado JSON), sin @electron/asar.
 *
 *   node scripts/contenido-del-paquete.mjs <carpeta de resources>
 */
import { createHash } from 'node:crypto';
import { closeSync, openSync, readdirSync, readFileSync, readSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Los módulos de node_modules que van en el asar: los que la app carga y sus dependencias de ejecución. */
export const MODULOS_PERMITIDOS = [
  '@fontsource-variable/inter',
  '@fontsource-variable/jetbrains-mono',
  '@phc/format',
  'argon2',
  'axe-core',
  'better-sqlite3-multiple-ciphers',
  'node-gyp-build',
  'playwright-core',
];

/** Nunca en la app, aunque cambien las dependencias. */
export const PROHIBIDOS = ['cross-spawn', 'cross-env', 'node-addon-api'];

/** Los únicos archivos fuera del asar, relativos a `app.asar.unpacked`. */
export const DESEMPAQUETADOS = [
  'node_modules/argon2/prebuilds/win32-x64/argon2.glibc.node',
  'node_modules/better-sqlite3-multiple-ciphers/prebuilds/win32-x64.node',
];

const EXTENSIONES_PROHIBIDAS = /\.(map|c|cc|cpp|h|hpp|gyp|gypi)$/i;

/** Las rutas de archivos del índice de un asar (con `/`, sin barra inicial). */
export function listarAsar(ruta) {
  const descriptor = openSync(ruta, 'r');
  try {
    const cabecera = Buffer.alloc(16);
    if (readSync(descriptor, cabecera, 0, 16, 0) !== 16) throw new Error('asar truncado');
    const largo = cabecera.readUInt32LE(12);
    if (largo <= 0 || largo > 64 * 1024 * 1024) throw new Error('encabezado del asar inválido');
    const json = Buffer.alloc(largo);
    if (readSync(descriptor, json, 0, largo, 16) !== largo) throw new Error('asar truncado');
    const indice = JSON.parse(json.toString('utf8'));
    const archivos = [];
    const recorrer = (nodo, prefijo) => {
      for (const [nombre, hijo] of Object.entries(nodo.files ?? {})) {
        const relativa = prefijo ? `${prefijo}/${nombre}` : nombre;
        if (hijo.files) recorrer(hijo, relativa);
        else archivos.push(relativa);
      }
    };
    recorrer(indice, '');
    return archivos;
  } finally {
    closeSync(descriptor);
  }
}

/** El módulo de una ruta `node_modules/...` (con su scope), o null. */
const moduloDe = (ruta) => {
  const partes = ruta.split('/');
  const i = partes.lastIndexOf('node_modules');
  if (i === -1) return null;
  const nombre = partes[i + 1] ?? '';
  return nombre.startsWith('@') ? `${nombre}/${partes[i + 2] ?? ''}` : nombre;
};

/**
 * Lo que no cumple, sin rutas absolutas. `asar`: rutas del índice; `desempaquetados`: rutas relativas a
 * `app.asar.unpacked` con su SHA-256; `registrados`: los hashes de nativos-hashes.json de esos archivos.
 */
export function problemasDelContenido(asar, desempaquetados, registrados) {
  const problemas = [];
  const modulos = new Set(asar.map(moduloDe).filter((m) => m !== null));
  for (const modulo of modulos) {
    if (PROHIBIDOS.includes(modulo)) problemas.push(`${modulo} está en el asar y no puede ir`);
    else if (!MODULOS_PERMITIDOS.includes(modulo)) problemas.push(`${modulo} no está permitido`);
  }
  for (const modulo of MODULOS_PERMITIDOS) {
    if (!modulos.has(modulo)) problemas.push(`falta ${modulo} en el asar`);
  }
  for (const archivo of asar) {
    if (EXTENSIONES_PROHIBIDAS.test(archivo)) problemas.push(`${archivo} no debería ir en el asar`);
    if (
      !archivo.startsWith('out/') &&
      !archivo.startsWith('node_modules/') &&
      archivo !== 'package.json'
    ) {
      problemas.push(`${archivo} está fuera de out/ y node_modules/`);
    }
  }
  const fuera = new Map(desempaquetados);
  for (const archivo of fuera.keys()) {
    if (!DESEMPAQUETADOS.includes(archivo))
      problemas.push(`${archivo} no debería estar fuera del asar`);
  }
  for (const archivo of DESEMPAQUETADOS) {
    if (!fuera.has(archivo)) problemas.push(`falta ${archivo} fuera del asar`);
    else if (fuera.get(archivo) !== registrados[archivo]) {
      problemas.push(`${archivo} no coincide con el registro de nativos (ADR 007)`);
    }
  }
  return problemas;
}

/** Los hashes registrados de los `.node` desempaquetados, según la versión instalada de cada paquete. */
export function hashesRegistrados(raiz) {
  const registro = JSON.parse(readFileSync(path.join(raiz, 'scripts/nativos-hashes.json'), 'utf8'));
  const lock = JSON.parse(readFileSync(path.join(raiz, 'package-lock.json'), 'utf8'));
  const resultado = {};
  for (const archivo of DESEMPAQUETADOS) {
    const [, paquete, ...resto] = archivo.split('/');
    const version = lock.packages[`node_modules/${paquete}`]?.version;
    const hash = registro[paquete]?.[version]?.[resto.join('/')];
    if (hash) resultado[archivo] = hash;
  }
  return resultado;
}

/** Revisa la carpeta `resources` de una app empaquetada o instalada. */
export function verificarCarpeta(raiz, resources) {
  const asar = listarAsar(path.join(resources, 'app.asar'));
  const carpetaFuera = path.join(resources, 'app.asar.unpacked');
  const desempaquetados = readdirSync(carpetaFuera, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => {
      const ruta = path.join(e.parentPath, e.name);
      return [
        path.relative(carpetaFuera, ruta).split(path.sep).join('/'),
        createHash('sha256').update(readFileSync(ruta)).digest('hex'),
      ];
    });
  return problemasDelContenido(asar, desempaquetados, hashesRegistrados(raiz));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [resources] = process.argv.slice(2);
  const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  let problemas;
  try {
    problemas = resources ? verificarCarpeta(raiz, resources) : ['falta la carpeta de resources'];
  } catch (error) {
    problemas = [
      `no se pudo leer el paquete: ${error instanceof Error ? error.message : String(error)}`,
    ];
  }
  if (problemas.length > 0) {
    console.error('[contenido] El paquete no tiene lo esperado:');
    for (const problema of problemas) console.error(`[contenido] - ${problema}`);
    process.exit(1);
  }
  console.log('[contenido] El asar y lo desempaquetado tienen exactamente lo esperado.');
}

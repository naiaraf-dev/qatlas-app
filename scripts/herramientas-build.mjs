/**
 * Herramientas que electron-builder ejecuta al armar el instalador de Windows: NSIS 3.12 y 7-Zip 24.09 (`scripts/herramientas-build.json`, revisado a mano). electron-builder no descarga ninguna:
 * las baja este script, las verifica y se las pasa por sus variables de entorno.
 *
 * 1. Cada descarga se guarda en `node_modules/.cache/qatlas-herramientas/descargas/<sha256>` y se verifica
 *    por SHA-256 completa, en memoria, ANTES de extraer nada. Una copia guardada que no coincide falla
 *    (no se vuelve a bajar en silencio).
 * 2. Los `.tar.gz` se extraen con `zlib` de Node y un lector de tar propio, en memoria: solo archivos y
 *    carpetas comunes (nada de enlaces, dispositivos ni rutas absolutas o con `..`), y solo lo que el
 *    registro pide (`extraer`). No se usa el paquete `tar` ni el `tar` del sistema.
 * 3. Se extrae de cero en cada build y se verifican los ejecutables y lo que va dentro de la app.
 *
 * Solo para win32-x64: el instalador se arma en Windows. En otro destino falla cerrado.
 * Los mensajes no llevan rutas absolutas: el log del CI es público.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';

export const CARPETA_CACHE = 'node_modules/.cache/qatlas-herramientas';
/** Un archivo de una herramienta no debería pasar de esto (NSIS completo pesa unos 4 MB comprimido). */
const MAXIMO_DESCARGA = 64 * 1024 * 1024;

const sha256 = (datos) => createHash('sha256').update(datos).digest('hex');

export const leerHerramientas = (raiz) =>
  JSON.parse(readFileSync(path.join(raiz, 'scripts/herramientas-build.json'), 'utf8'));

/** Una ruta relativa segura: sin absolutas, sin letra de unidad, sin `\`, sin `..`, sin vacíos. */
export function rutaSegura(nombre) {
  if (typeof nombre !== 'string' || nombre.length === 0) return false;
  if (nombre.startsWith('/') || nombre.includes('\\') || /^[a-zA-Z]:/.test(nombre)) return false;
  if (nombre.includes('\0')) return false;
  const partes = nombre.replace(/\/$/, '').split('/');
  return partes.every((parte) => parte !== '' && parte !== '.' && parte !== '..');
}

const texto = (bloque, desde, largo) => {
  const crudo = bloque.subarray(desde, desde + largo);
  const fin = crudo.indexOf(0);
  return crudo.subarray(0, fin === -1 ? crudo.length : fin).toString('utf8');
};

const octal = (bloque, desde, largo) => {
  const valor = texto(bloque, desde, largo).trim();
  if (!/^[0-7]+$/.test(valor)) throw new Error('tar: tamaño inválido en un encabezado');
  return Number.parseInt(valor, 8);
};

/** Los campos `path` y `linkpath` de un encabezado PAX (`largo clave=valor\n`). */
function leerPax(datos) {
  const campos = {};
  let i = 0;
  while (i < datos.length) {
    const espacio = datos.indexOf(0x20, i);
    if (espacio === -1) break;
    const largo = Number.parseInt(datos.subarray(i, espacio).toString('utf8'), 10);
    if (!Number.isInteger(largo) || largo <= 0 || i + largo > datos.length) {
      throw new Error('tar: encabezado PAX inválido');
    }
    const registro = datos.subarray(espacio + 1, i + largo - 1).toString('utf8');
    const igual = registro.indexOf('=');
    if (igual > 0) campos[registro.slice(0, igual)] = registro.slice(igual + 1);
    i += largo;
  }
  return campos;
}

/**
 * Lee un tar (ya descomprimido) en memoria. Devuelve los archivos comunes por nombre. Falla ante cualquier
 * otro tipo de entrada (enlaces, dispositivos, el enlace largo de GNU), una ruta insegura, un nombre
 * repetido o un archivo truncado. Acepta el nombre largo de GNU (`L`, que usan los headers de Node) y el
 * formato GNU, cuyo campo 345 no es un prefijo: el prefijo se lee solo en POSIX ustar (`ustar\0`).
 */
export function leerTar(tar) {
  const archivos = new Map();
  let i = 0;
  let pax = {};
  /** @type {string | null} */
  let nombreLargo = null;
  while (i + 512 <= tar.length) {
    const bloque = tar.subarray(i, i + 512);
    if (bloque.every((b) => b === 0)) {
      if (nombreLargo !== null) throw new Error('tar: nombre largo sin entrada');
      return archivos;
    }
    const tamano = octal(bloque, 124, 12);
    const tipo = String.fromCharCode(bloque[156] || 0x30);
    // POSIX ustar: «ustar\0»; GNU: «ustar  \0», sin prefijo en 345.
    const ustar = bloque.subarray(257, 263).toString('latin1') === 'ustar\0';
    const prefijo = ustar ? texto(bloque, 345, 155) : '';
    const inicio = i + 512;
    const fin = inicio + tamano;
    if (fin > tar.length) throw new Error('tar: archivo truncado');
    const contenido = tar.subarray(inicio, fin);
    i = inicio + Math.ceil(tamano / 512) * 512;
    if (tipo === 'x') {
      pax = leerPax(contenido);
      continue;
    }
    if (tipo === 'L') {
      // El nombre de la entrada siguiente, terminado en \0. Dos seguidos, o uno sin entrada, falla.
      if (nombreLargo !== null) throw new Error('tar: dos nombres largos seguidos');
      nombreLargo = texto(contenido, 0, contenido.length);
      continue;
    }
    if (tipo === 'g') {
      // Un encabezado global solo puede traer comentarios: una ruta o un enlace global se rechaza.
      const global = leerPax(contenido);
      if (Object.keys(global).some((clave) => clave !== 'comment')) {
        throw new Error('tar: encabezado PAX global no admitido');
      }
      continue;
    }
    const nombre =
      pax.path ??
      nombreLargo ??
      (prefijo ? `${prefijo}/${texto(bloque, 0, 100)}` : texto(bloque, 0, 100));
    nombreLargo = null;
    const limpio = nombre.replace(/^\.\//, '');
    if (pax.linkpath !== undefined) throw new Error('tar: entrada con enlace');
    pax = {};
    if (!rutaSegura(limpio)) throw new Error('tar: ruta insegura en el archivo');
    if (tipo === '5') continue;
    if (tipo !== '0') throw new Error(`tar: tipo de entrada no admitido (${tipo})`);
    if (archivos.has(limpio)) throw new Error('tar: nombre repetido en el archivo');
    archivos.set(limpio, contenido);
  }
  throw new Error('tar: falta el final del archivo');
}

/** Aplica el mapa `extraer` (prefijo con `/` final, o nombre exacto). Falla si una clave no encontró nada. */
export function elegirArchivos(archivos, extraer) {
  const elegidos = new Map();
  for (const [origen, destino] of Object.entries(extraer)) {
    if (!rutaSegura(origen) || !rutaSegura(destino)) throw new Error('mapa de extracción inseguro');
    let encontrados = 0;
    for (const [nombre, datos] of archivos) {
      const relativo = origen.endsWith('/')
        ? nombre.startsWith(origen)
          ? destino + nombre.slice(origen.length)
          : null
        : nombre === origen
          ? destino
          : null;
      if (relativo === null) continue;
      if (elegidos.has(relativo)) throw new Error('dos archivos van al mismo destino');
      elegidos.set(relativo, datos);
      encontrados++;
    }
    if (encontrados === 0)
      throw new Error(`el archivo no trae lo que pide el registro (${origen})`);
  }
  return elegidos;
}

/** Baja (o lee de la caché) una descarga y verifica su SHA-256 antes de devolverla. */
export async function obtenerDescarga(raiz, descarga, consultar = fetch) {
  if (!/^https:\/\/github\.com\//.test(descarga.url))
    throw new Error('descarga fuera de github.com');
  const cache = path.join(raiz, CARPETA_CACHE, 'descargas', descarga.sha256);
  if (existsSync(cache)) {
    const guardada = readFileSync(cache);
    if (sha256(guardada) !== descarga.sha256) {
      throw new Error(
        `la copia guardada de ${path.basename(new URL(descarga.url).pathname)} no coincide con el registro`,
      );
    }
    return guardada;
  }
  const respuesta = await consultar(descarga.url);
  if (!respuesta.ok)
    throw new Error(`no se pudo bajar ${path.basename(new URL(descarga.url).pathname)}`);
  const datos = Buffer.from(await respuesta.arrayBuffer());
  if (datos.length > MAXIMO_DESCARGA) throw new Error('descarga demasiado grande');
  if (sha256(datos) !== descarga.sha256) {
    throw new Error(
      `${path.basename(new URL(descarga.url).pathname)}: el SHA-256 no coincide con el registro`,
    );
  }
  mkdirSync(path.dirname(cache), { recursive: true });
  writeFileSync(cache, datos);
  return datos;
}

/** Los archivos de una descarga ya verificada, con su ruta relativa dentro de la carpeta de herramientas. */
export function archivosDeDescarga(descarga, datos) {
  if (sha256(datos) !== descarga.sha256) throw new Error('se intentó extraer algo sin verificar');
  if (descarga.formato === 'archivo') {
    if (!rutaSegura(descarga.destino)) throw new Error('destino inseguro');
    return new Map([[descarga.destino, datos]]);
  }
  if (descarga.formato === 'tar.gz') {
    return elegirArchivos(
      leerTar(gunzipSync(datos, { maxOutputLength: 4 * MAXIMO_DESCARGA })),
      descarga.extraer,
    );
  }
  throw new Error(`formato desconocido: ${String(descarga.formato)}`);
}

/**
 * Prepara las herramientas en `<cache>/extraidas` (borrada y armada de cero) y devuelve las variables de
 * entorno para electron-builder y los ejecutables permitidos (ruta absoluta → SHA-256).
 */
export async function prepararHerramientas(
  raiz,
  { consultar = fetch, destino = `${process.platform}-${process.arch}` } = {},
) {
  if (destino !== 'win32-x64') {
    throw new Error(`el instalador se arma solo en win32-x64 (este destino: ${destino})`);
  }
  const herramientas = leerHerramientas(raiz);
  const carpeta = path.join(raiz, CARPETA_CACHE, 'extraidas');
  rmSync(carpeta, { recursive: true, force: true });
  // electron-builder 26 edita el .exe sin rcedit. Una carpeta vacía: si algún día lo pide, no lo descarga
  // y la guardia rechaza lanzarlo.
  mkdirSync(path.join(carpeta, 'sin-rcedit'), { recursive: true });
  // Los plugins de NSIS salen solo de su propia carpeta (NSISDIR). Si la de recursos apunta a la misma,
  // makensis la ve dos veces (plugins y Plugins) y falla por plugins repetidos.
  for (const arquitectura of ['x86-unicode', 'x86-ansi', 'x64-unicode']) {
    mkdirSync(path.join(carpeta, 'nsis-recursos', 'plugins', arquitectura), { recursive: true });
  }
  for (const herramienta of Object.values(herramientas)) {
    for (const descarga of herramienta.descargas) {
      const datos = await obtenerDescarga(raiz, descarga, consultar);
      for (const [relativo, contenido] of archivosDeDescarga(descarga, datos)) {
        const ruta = path.join(carpeta, ...relativo.split('/'));
        mkdirSync(path.dirname(ruta), { recursive: true });
        writeFileSync(ruta, contenido, { flag: 'wx' });
      }
    }
  }
  const problemas = verificarExtraidas(carpeta, herramientas);
  if (problemas.length > 0) throw new Error(problemas.join('; '));
  const ejecutables = new Map();
  for (const herramienta of Object.values(herramientas)) {
    for (const [relativo, hash] of Object.entries(herramienta.ejecutables)) {
      ejecutables.set(path.join(carpeta, ...relativo.split('/')), hash);
    }
  }
  return {
    carpeta,
    ejecutables,
    env: {
      ELECTRON_BUILDER_NSIS_DIR: path.join(carpeta, 'nsis'),
      ELECTRON_BUILDER_NSIS_RESOURCES_DIR: path.join(carpeta, 'nsis-recursos'),
      ELECTRON_BUILDER_RCEDIT_PATH: path.join(carpeta, 'sin-rcedit'),
      ELECTRON_BUILDER_7ZIP_PATH: path.join(carpeta, '7zip', '7za.exe'),
    },
  };
}

/** Los ejecutables y lo que va en la app, tal como están en el registro. */
export function verificarExtraidas(carpeta, herramientas) {
  const problemas = [];
  for (const [nombre, herramienta] of Object.entries(herramientas)) {
    for (const [relativo, esperado] of Object.entries({
      ...herramienta.ejecutables,
      ...herramienta.enLaApp,
    })) {
      const ruta = path.join(carpeta, ...relativo.split('/'));
      if (!existsSync(ruta)) problemas.push(`${nombre}: falta ${relativo}`);
      else if (sha256(readFileSync(ruta)) !== esperado) {
        problemas.push(`${nombre}: ${relativo} no coincide con el registro`);
      }
    }
  }
  return problemas;
}

/**
 * Regla de los 30 días para paquetes nativos (docs/seguridad/dependencias.md), controlada en el CI.
 *
 * Un paquete con binarios nativos (`.node`, ejecutables o bibliotecas compiladas) entra solo si:
 *
 * 1. está en `scripts/nativos-revisados.json`, revisado a mano, y
 * 2. el paquete se creó en el registro de npm hace al menos 30 días (`time.created`), salvo una excepción
 *    por urgencia de seguridad anotada en su entrada y documentada en dependencias.md.
 *
 * Qué cuenta como nativo, de tres fuentes, porque ninguna alcanza sola:
 *
 * - El lockfile, igual en todas las plataformas: `os`, `cpu` o `hasInstallScript`. Un binario solo de
 *   Windows (como `napi-windows-process-start-time`, que trae Vite 8.4) no se instala en el CI de Linux, y
 *   solo aparece acá.
 * - Lo instalado: un paquete que trae `.node`, `.exe`, `.dll`, `.so`, `.dylib` o `binding.gyp` sin marcarlo
 *   en el lockfile (por ejemplo, `@electron-internal/extract-zip`, con binarios de todas las plataformas).
 * - La fecha sale del registro público de npm (https://registry.npmjs.org/<paquete>, campo `time.created`),
 *   por HTTPS. Si no se puede consultar, la respuesta no es válida o el paquete viene de otro registro, el
 *   control falla: no se puede comprobar la regla, así que no se acepta (falla cerrado).
 *
 *   node scripts/nativos-nuevos.mjs              registro y fechas (CI)
 *   node scripts/nativos-nuevos.mjs --sin-red    solo el registro (lo usa la suite de seguridad)
 *
 * Los mensajes no llevan rutas: el log del CI es público.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DIAS_MINIMOS = 30;
export const REGISTRO_NPM = 'https://registry.npmjs.org/';
const DIA_MS = 86_400_000;
const LIMITE_CONSULTA_MS = 60_000;
const BINARIO = /\.(node|exe|dll|so|dylib)$/i;

/** El nombre del paquete a partir de su clave en el lockfile (`node_modules/@a/b` → `@a/b`). */
export const nombreDe = (clave) => clave.slice(clave.lastIndexOf('node_modules/') + 13);

/** Los nativos que delata el lockfile: nombre → { claves, motivo }. */
export function nativosDelLock(lock) {
  const nativos = new Map();
  for (const [clave, entrada] of Object.entries(lock.packages ?? {})) {
    if (!clave.includes('node_modules/') || entrada.link) continue;
    const motivo = entrada.hasInstallScript
      ? 'script de instalación'
      : entrada.os || entrada.cpu
        ? 'binario por plataforma (os/cpu)'
        : null;
    if (motivo) agregar(nativos, nombreDe(clave), clave, motivo);
  }
  return nativos;
}

/** ¿Trae binarios la carpeta de un paquete instalado? Sin entrar en sus `node_modules`. */
export function traeBinarios(carpeta) {
  const pendientes = [carpeta];
  while (pendientes.length > 0) {
    const actual = pendientes.pop();
    for (const entrada of readdirSync(actual, { withFileTypes: true })) {
      if (entrada.isDirectory()) {
        if (entrada.name !== 'node_modules') pendientes.push(path.join(actual, entrada.name));
      } else if (BINARIO.test(entrada.name) || entrada.name === 'binding.gyp') {
        return true;
      }
    }
  }
  return false;
}

/** Los nativos que aparecen en lo instalado y el lockfile no marca. */
export function nativosEnDisco(raiz, lock) {
  const nativos = new Map();
  for (const [clave, entrada] of Object.entries(lock.packages ?? {})) {
    if (!clave.includes('node_modules/') || entrada.link) continue;
    const carpeta = path.join(raiz, clave);
    if (existsSync(carpeta) && traeBinarios(carpeta)) {
      agregar(nativos, nombreDe(clave), clave, 'trae binarios');
    }
  }
  return nativos;
}

function agregar(nativos, nombre, clave, motivo) {
  const actual = nativos.get(nombre) ?? { claves: [], motivo };
  actual.claves.push(clave);
  nativos.set(nombre, actual);
}

/** Une los nativos de varias fuentes. */
export function unir(...fuentes) {
  const todos = new Map();
  for (const fuente of fuentes) {
    for (const [nombre, dato] of fuente) {
      const actual = todos.get(nombre);
      if (actual) actual.claves = [...new Set([...actual.claves, ...dato.claves])];
      else todos.set(nombre, { ...dato, claves: [...dato.claves] });
    }
  }
  return todos;
}

/** Los nativos que no están en el registro revisado. */
export function sinRegistrar(nativos, registro) {
  return [...nativos]
    .filter(([nombre]) => !Object.hasOwn(registro.paquetes ?? {}, nombre))
    .map(
      ([nombre, dato]) => `${nombre} (${dato.motivo}): no está en scripts/nativos-revisados.json`,
    );
}

/**
 * Lo que falla de la fecha de creación de cada nativo. `fechas` es nombre → texto ISO, o un Error si no se
 * pudo consultar. Falla cerrado: sin fecha válida, es un problema.
 */
export function problemasDeFecha(nativos, fechas, registro, ahoraMs) {
  const problemas = [];
  for (const [nombre] of nativos) {
    const fecha = fechas.get(nombre);
    if (fecha === undefined || fecha instanceof Error) {
      problemas.push(
        `${nombre}: no se pudo consultar su fecha de publicación (${fecha?.message ?? 'sin respuesta'}); no se puede comprobar la regla de los ${String(DIAS_MINIMOS)} días`,
      );
      continue;
    }
    const creado = Date.parse(fecha);
    if (!/^\d{4}-\d{2}-\d{2}T/.test(fecha) || Number.isNaN(creado) || creado > ahoraMs) {
      problemas.push(`${nombre}: la fecha de publicación del registro no es válida`);
      continue;
    }
    const dias = Math.floor((ahoraMs - creado) / DIA_MS);
    if (dias >= DIAS_MINIMOS) continue;
    const excepcion = registro.paquetes?.[nombre]?.excepcion;
    if (typeof excepcion === 'string' && excepcion.trim().length > 0) continue;
    problemas.push(
      `${nombre}: se publicó hace ${String(dias)} días (${fecha.slice(0, 10)}); los paquetes nativos nuevos esperan ${String(DIAS_MINIMOS)}`,
    );
  }
  return problemas;
}

/** Cada nativo tiene que venir del registro público de npm: si no, su fecha no sale de ahí. */
export function deOtroRegistro(nativos, lock) {
  const problemas = [];
  for (const [nombre, dato] of nativos) {
    for (const clave of dato.claves) {
      const resuelto = lock.packages?.[clave]?.resolved;
      if (resuelto !== undefined && !resuelto.startsWith(REGISTRO_NPM)) {
        problemas.push(`${nombre}: no viene del registro público de npm`);
      }
    }
  }
  return [...new Set(problemas)];
}

/** La fecha de creación de un paquete en el registro de npm. Lanza si no se puede obtener. */
export async function fechaDeCreacion(nombre, consultar = fetch) {
  const url = `${REGISTRO_NPM}${nombre.replace('/', '%2f')}`;
  const respuesta = await consultar(url, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(LIMITE_CONSULTA_MS),
  });
  if (!respuesta.ok) throw new Error(`el registro respondió ${String(respuesta.status)}`);
  const documento = await respuesta.json();
  const creado = documento?.time?.created;
  if (typeof creado !== 'string') throw new Error('la respuesta no trae time.created');
  return creado;
}

/** Las fechas de todos, de a pocos a la vez. Un error queda como Error en el mapa, nunca se omite. */
export async function fechasDe(nombres, consultar = fetch) {
  const fechas = new Map();
  const cola = [...nombres];
  const trabajar = async () => {
    for (let nombre = cola.shift(); nombre !== undefined; nombre = cola.shift()) {
      try {
        fechas.set(nombre, await fechaDeCreacion(nombre, consultar));
      } catch (error) {
        fechas.set(nombre, error instanceof Error ? error : new Error(String(error)));
      }
    }
  };
  await Promise.all(Array.from({ length: 6 }, trabajar));
  return fechas;
}

async function principal() {
  const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const lock = JSON.parse(readFileSync(path.join(raiz, 'package-lock.json'), 'utf8'));
  const registro = JSON.parse(
    readFileSync(path.join(raiz, 'scripts/nativos-revisados.json'), 'utf8'),
  );
  const nativos = unir(nativosDelLock(lock), nativosEnDisco(raiz, lock));
  const problemas = [...sinRegistrar(nativos, registro), ...deOtroRegistro(nativos, lock)];
  const sinRed = process.argv.includes('--sin-red');
  if (!sinRed) {
    const fechas = await fechasDe([...nativos.keys()]);
    problemas.push(...problemasDeFecha(nativos, fechas, registro, Date.now()));
  }
  if (problemas.length > 0) {
    console.error('[nativos-nuevos] La regla de los paquetes nativos no se cumple:');
    for (const problema of problemas) console.error(`  - ${problema}`);
    process.exit(1);
  }
  console.log(
    sinRed
      ? `[nativos-nuevos] ${String(nativos.size)} paquetes nativos, todos revisados (sin consultar las fechas).`
      : `[nativos-nuevos] ${String(nativos.size)} paquetes nativos, todos revisados y con más de ${String(DIAS_MINIMOS)} días.`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  principal().catch((error) => {
    console.error(
      `[nativos-nuevos] No se pudo comprobar la regla: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  });
}

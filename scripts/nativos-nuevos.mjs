/**
 * Regla de los 30 días para paquetes nativos (docs/seguridad/dependencias.md), controlada en el CI.
 *
 * Un paquete con binarios nativos (`.node`, ejecutables o bibliotecas compiladas) entra solo si:
 *
 * 1. está en `scripts/nativos-revisados.json`, revisado a mano por la autora, con todos los campos
 *    (`CAMPOS_REQUERIDOS`) y coherentes con el lockfile, y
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
 * Además, cada uno marcado `con-atestacion` tiene que tenerla en npm (`dist.attestations`, procedencia
 * SLSA) en la versión del lockfile. La firma de la atestación la verifica `npm audit signatures` en el CI.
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

/** Lo que tiene que decir cada entrada del registro, y los valores que admite cada campo. */
export const CAMPOS_REQUERIDOS = {
  porQueNativo: ['os-cpu', 'script-de-instalacion', 'binario-incluido', 'binario-descargado'],
  traidoPor: null,
  alcance: ['app', 'build', 'desarrollo'],
  scriptDeInstalacion: ['corre', 'no-corre', 'no-tiene'],
  repositorio: null,
  procedencia: ['con-atestacion', 'sin-atestacion'],
  revisado: null,
  motivo: null,
};
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const REPOSITORIO = /^https:\/\/[a-z0-9.-]+\/[\w.-]+\/[\w.-]+$/i;

/** El paquete de una clave del lockfile: `node_modules/a` → a; un workspace → su `name`. */
function nombreDeClave(lock, clave) {
  return clave.includes('node_modules/') ? nombreDe(clave) : lock.packages[clave].name;
}

/** ¿Algún `padre` del lockfile declara a `hijo` como dependencia? */
function declara(lock, padre, hijo) {
  return Object.entries(lock.packages ?? {}).some(([clave, entrada]) => {
    if (nombreDeClave(lock, clave) !== padre) return false;
    // npm (7 o más nuevo) instala las peer obligatorias, y `npm ls` las muestra en la cadena; una peer
    // marcada como opcional (peerDependenciesMeta) no se instala por esta vía.
    const peerObligatorias = Object.fromEntries(
      Object.entries(entrada.peerDependencies ?? {}).filter(
        ([peer]) => entrada.peerDependenciesMeta?.[peer]?.optional !== true,
      ),
    );
    const deps = {
      ...entrada.dependencies,
      ...entrada.optionalDependencies,
      ...peerObligatorias,
      // Las de desarrollo solo cuentan en la raíz y los workspaces: las de un paquete no se instalan.
      ...(clave.includes('node_modules/') ? {} : entrada.devDependencies),
    };
    return Object.hasOwn(deps, hijo);
  });
}

/**
 * Lo que falta o no cuadra en cada entrada del registro. `permitidos` son los paquetes cuyo script de
 * instalación corre (scripts/allowed-install-scripts.mjs). Falla cerrado: un campo que falta, un valor que no
 * está en la lista, o algo que contradice al lockfile es un problema.
 */
export function problemasDelRegistro(registro, lock, permitidos) {
  const problemas = [];
  const workspaces = new Set(
    Object.keys(lock.packages ?? {})
      .filter((clave) => !clave.includes('node_modules/'))
      .map((clave) => nombreDeClave(lock, clave)),
  );
  for (const [nombre, entrada] of Object.entries(registro.paquetes ?? {})) {
    const mal = (texto) => problemas.push(`${nombre}: ${texto}`);
    for (const [campo, valores] of Object.entries(CAMPOS_REQUERIDOS)) {
      const valor = entrada[campo];
      const vacio =
        valor === undefined ||
        valor === null ||
        (typeof valor === 'string' && valor.trim() === '') ||
        (Array.isArray(valor) && valor.length === 0);
      if (vacio) {
        mal(`falta «${campo}»`);
        continue;
      }
      const lista = Array.isArray(valor) ? valor : [valor];
      if (valores && !lista.every((v) => valores.includes(v))) {
        mal(`«${campo}» admite ${valores.join(', ')}`);
      }
    }
    if (typeof entrada.revisado === 'string' && !FECHA.test(entrada.revisado)) {
      mal('«revisado» tiene que ser una fecha AAAA-MM-DD');
    }
    if (typeof entrada.repositorio === 'string' && !REPOSITORIO.test(entrada.repositorio)) {
      mal('«repositorio» tiene que ser la URL https del repositorio');
    }
    const claves = Object.keys(lock.packages ?? {}).filter((clave) => nombreDe(clave) === nombre);
    if (claves.length === 0) {
      mal('no está en el lockfile: sacar la entrada (con el consentimiento de la autora)');
      continue;
    }
    const enLock = claves.map((clave) => lock.packages[clave]);
    const por = Array.isArray(entrada.porQueNativo) ? entrada.porQueNativo : [];
    const conOsCpu = enLock.some((e) => e.os || e.cpu);
    const conScript = enLock.some((e) => e.hasInstallScript);
    if (por.includes('os-cpu') !== conOsCpu) {
      mal(
        `«porQueNativo» ${conOsCpu ? 'no dice' : 'dice'} os-cpu, y el lockfile ${conOsCpu ? 'sí' : 'no'} lo marca`,
      );
    }
    if (por.includes('script-de-instalacion') !== conScript) {
      mal(
        `«porQueNativo» ${conScript ? 'no dice' : 'dice'} script-de-instalacion, y el lockfile ${conScript ? 'sí' : 'no'} lo marca`,
      );
    }
    const corre = permitidos.includes(nombre);
    if ((entrada.scriptDeInstalacion === 'corre') !== corre) {
      mal('«scriptDeInstalacion» es «corre» solo para los de scripts/allowed-install-scripts.mjs');
    } else if (!corre && entrada.scriptDeInstalacion === 'no-tiene' && conScript) {
      mal('«scriptDeInstalacion» dice no-tiene, y el lockfile marca hasInstallScript');
    } else if (!corre && entrada.scriptDeInstalacion === 'no-corre' && !conScript) {
      mal('«scriptDeInstalacion» dice no-corre, y el lockfile no marca hasInstallScript');
    }
    if (enLock.some((e) => !e.dev && !e.devOptional) && entrada.alcance !== 'app') {
      mal('es una dependencia de producción en el lockfile: «alcance» tiene que ser app');
    }
    for (const cadena of Array.isArray(entrada.traidoPor) ? entrada.traidoPor : []) {
      const eslabones = String(cadena).split(' > ');
      const valida =
        eslabones.length >= 2 &&
        workspaces.has(eslabones[0]) &&
        eslabones.at(-1) === nombre &&
        eslabones.slice(1).every((hijo, i) => declara(lock, eslabones[i], hijo));
      if (!valida) mal(`«traidoPor» «${String(cadena)}» no es una cadena del lockfile (npm ls)`);
    }
  }
  return problemas;
}

/** Los paquetes cuyo script de instalación corre: los de `ALLOWED` en allowed-install-scripts.mjs. */
export function scriptsPermitidos(fuente) {
  const bloque = /const ALLOWED = \[([\s\S]*?)\n\];/.exec(fuente)?.[1];
  if (bloque === undefined)
    throw new Error('no se encontró ALLOWED en allowed-install-scripts.mjs');
  return [...bloque.matchAll(/^\s*pkg:\s*'([^']+)'/gm)].map((m) => m[1]);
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
  return (await datosDeNpm(nombre, consultar)).creado;
}

/** Una atestación de procedencia SLSA, como la publica npm en `dist.attestations` de cada versión. */
const PROCEDENCIA_SLSA = /^https:\/\/slsa\.dev\/provenance\//;

/**
 * Lo que se consulta de un paquete en el registro público de npm: su fecha de creación, sus versiones y las
 * que tienen atestación de procedencia. Falla si la respuesta no es válida.
 */
export async function datosDeNpm(nombre, consultar = fetch) {
  const url = `${REGISTRO_NPM}${nombre.replace('/', '%2f')}`;
  const respuesta = await consultar(url, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(LIMITE_CONSULTA_MS),
  });
  if (!respuesta.ok) throw new Error(`el registro respondió ${String(respuesta.status)}`);
  const documento = await respuesta.json();
  const creado = documento?.time?.created;
  if (typeof creado !== 'string') throw new Error('la respuesta no trae time.created');
  // Sin versions, la fecha sirve igual; para la atestación, ninguna versión existe y falla cerrado.
  const versiones =
    typeof documento?.versions === 'object' && documento.versions !== null
      ? documento.versions
      : {};
  const atestadas = Object.entries(versiones)
    .filter(([, datos]) => {
      const tipo = datos?.dist?.attestations?.provenance?.predicateType;
      return typeof tipo === 'string' && PROCEDENCIA_SLSA.test(tipo);
    })
    .map(([version]) => version);
  return { creado, versiones: Object.keys(versiones), atestadas };
}

/** Los datos de npm de todos, de a pocos a la vez. Un error queda como Error en el mapa, nunca se omite. */
export async function datosDe(nombres, consultar = fetch) {
  const datos = new Map();
  const cola = [...nombres];
  const trabajar = async () => {
    for (let nombre = cola.shift(); nombre !== undefined; nombre = cola.shift()) {
      try {
        datos.set(nombre, await datosDeNpm(nombre, consultar));
      } catch (error) {
        datos.set(nombre, error instanceof Error ? error : new Error(String(error)));
      }
    }
  };
  await Promise.all(Array.from({ length: 6 }, trabajar));
  return datos;
}

/** Las fechas de creación, desde los datos de npm (o el Error de la consulta). */
export const fechasDesde = (datos) =>
  new Map([...datos].map(([nombre, d]) => [nombre, d instanceof Error ? d : d.creado]));

/** Las fechas de todos, de a pocos a la vez. Un error queda como Error en el mapa, nunca se omite. */
export async function fechasDe(nombres, consultar = fetch) {
  return fechasDesde(await datosDe(nombres, consultar));
}

/**
 * Los marcados `con-atestacion` en el registro tienen que tenerla en cada versión del lockfile: una versión
 * publicada sin atestación (por ejemplo, desde fuera del CI del proyecto) falla. Falla cerrado: sin datos de
 * npm, o una versión que npm no conoce, es un problema. Los `sin-atestacion` no se consultan acá.
 */
export function problemasDeAtestacion(nativos, datos, registro, lock) {
  const problemas = [];
  for (const [nombre] of nativos) {
    if (registro.paquetes?.[nombre]?.procedencia !== 'con-atestacion') continue;
    const deNpm = datos.get(nombre);
    if (deNpm === undefined || deNpm instanceof Error) {
      problemas.push(
        `${nombre}: no se pudo consultar su atestación en npm (${deNpm?.message ?? 'sin respuesta'}); no se puede comprobar`,
      );
      continue;
    }
    const versiones = new Set(
      Object.entries(lock.packages ?? {})
        .filter(([clave]) => nombreDe(clave) === nombre)
        .map(([, entrada]) => entrada.version),
    );
    for (const version of versiones) {
      if (typeof version !== 'string' || !deNpm.versiones.includes(version)) {
        problemas.push(`${nombre} ${String(version)}: npm no tiene esa versión`);
      } else if (!deNpm.atestadas.includes(version)) {
        problemas.push(
          `${nombre} ${version}: no tiene atestación de procedencia en npm, y nativos-revisados.json dice con-atestacion`,
        );
      }
    }
  }
  return problemas;
}

async function principal() {
  const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const lock = JSON.parse(readFileSync(path.join(raiz, 'package-lock.json'), 'utf8'));
  const registro = JSON.parse(
    readFileSync(path.join(raiz, 'scripts/nativos-revisados.json'), 'utf8'),
  );
  const nativos = unir(nativosDelLock(lock), nativosEnDisco(raiz, lock));
  const permitidos = scriptsPermitidos(
    readFileSync(path.join(raiz, 'scripts/allowed-install-scripts.mjs'), 'utf8'),
  );
  const problemas = [
    ...sinRegistrar(nativos, registro),
    ...deOtroRegistro(nativos, lock),
    ...problemasDelRegistro(registro, lock, permitidos),
  ];
  const sinRed = process.argv.includes('--sin-red');
  if (!sinRed) {
    const datos = await datosDe([...nativos.keys()]);
    problemas.push(...problemasDeFecha(nativos, fechasDesde(datos), registro, Date.now()));
    problemas.push(...problemasDeAtestacion(nativos, datos, registro, lock));
  }
  if (problemas.length > 0) {
    console.error('[nativos-nuevos] La regla de los paquetes nativos no se cumple:');
    for (const problema of problemas) console.error(`  - ${problema}`);
    process.exit(1);
  }
  console.log(
    sinRed
      ? `[nativos-nuevos] ${String(nativos.size)} paquetes nativos, todos revisados (sin consultar las fechas).`
      : `[nativos-nuevos] ${String(nativos.size)} paquetes nativos, todos revisados, con más de ${String(DIAS_MINIMOS)} días y con la atestación que dice el registro.`,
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

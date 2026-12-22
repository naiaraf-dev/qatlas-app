/**
 * Arma los avisos de terceros de la app (ADR 051, D11), desde lo que realmente va en el paquete:
 *
 * - los paquetes de node_modules que quedaron dentro de cada bundle (los anota el build en
 *   `apps/desktop/out/avisos/paquetes-<destino>.json`);
 * - los módulos que viajan en el asar (`MODULOS_PERMITIDOS`, que el contenido del paquete verifica);
 * - las notas curadas de `THIRD_PARTY_NOTICES.md` (lo adaptado, los datos y los textos completos de
 *   Apache 2.0 y MPL 2.0), sin la parte que es solo de desarrollo;
 * - Electron y Chromium: sus licencias van junto al ejecutable (LICENSE.electron.txt y
 *   LICENSES.chromium.html), las copia electron-builder.
 *
 * Falla (sin escribir nada) si un paquete tiene una licencia fuera de `LICENCIAS_PERMITIDAS`, o si la
 * licencia pide el aviso y el paquete no trae su texto. Escribe `apps/desktop/out/avisos/
 * THIRD_PARTY_NOTICES.txt` en UTF-8 con BOM (el instalador lo muestra y NSIS lo necesita así).
 *
 *   node scripts/avisos-de-terceros.mjs
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MODULOS_PERMITIDOS } from './contenido-del-paquete.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Las licencias que se aceptan en lo que se distribuye. Todas permisivas, MPL 2.0 (por archivo, se
 * cumple publicando el código sin modificar: axe-core y la Public Suffix List) u OFL 1.1 (las fuentes
 * empaquetadas, que se pueden distribuir con el programa con su licencia al lado). Una nueva se consulta.
 */
export const LICENCIAS_PERMITIDAS = new Set([
  'MIT',
  'ISC',
  'BSD-2-Clause',
  'BSD-3-Clause',
  '0BSD',
  'Apache-2.0',
  'MPL-2.0',
  'BlueOak-1.0.0',
  'CC0-1.0',
  'OFL-1.1',
]);

/** Las que traen su texto completo en THIRD_PARTY_NOTICES.md: alcanza con nombrarlas. */
const CON_TEXTO_COMPLETO = new Set(['Apache-2.0', 'MPL-2.0']);

/**
 * Paquetes que no traen el texto de su licencia: está en la sección de THIRD_PARTY_NOTICES.md que se
 * nombra, copiado del repositorio del proyecto. Un paquete nuevo acá se revisa a mano.
 */
export const TEXTO_EN_LAS_NOTAS = {
  '@zxcvbn-ts/core': 'zxcvbn-ts',
  '@zxcvbn-ts/language-common': 'zxcvbn-ts',
  '@zxcvbn-ts/language-es-es': 'zxcvbn-ts',
};

/** La carpeta de un paquete a partir de la ruta de un archivo suyo, o null si no está en node_modules. */
export function carpetaDelPaquete(archivo) {
  const normalizado = archivo.split('\\').join('/');
  const indice = normalizado.lastIndexOf('/node_modules/');
  if (indice === -1) return null;
  const resto = normalizado.slice(indice + '/node_modules/'.length).split('/');
  const largo = resto[0]?.startsWith('@') ? 2 : 1;
  if (resto.length <= largo || !resto[0]) return null;
  return path.normalize(
    `${normalizado.slice(0, indice)}/node_modules/${resto.slice(0, largo).join('/')}`,
  );
}

/**
 * Las licencias de una expresión SPDX simple: `MIT`, `(MIT OR Apache-2.0)`. Se acepta si alguna de
 * las alternativas de un OR está permitida; un AND exige todas.
 */
export function licenciaAceptada(expresion) {
  if (typeof expresion !== 'string' || !expresion.trim()) return null;
  const limpia = expresion.replace(/[()]/g, '').trim();
  if (/\bAND\b/.test(limpia)) {
    const partes = limpia.split(/\s+AND\s+/);
    return partes.every((p) => LICENCIAS_PERMITIDAS.has(p.trim())) ? limpia : null;
  }
  return (
    limpia
      .split(/\s+OR\s+/)
      .find((p) => LICENCIAS_PERMITIDAS.has(p.trim()))
      ?.trim() ?? null
  );
}

/**
 * Lo que trae el paquete: el texto de su licencia (LICENSE, LICENCE, COPYING) y sus avisos (NOTICE,
 * THIRD_PARTY_LICENSES, LICENSE-3RD-PARTY), que también hay que conservar. `licencia` es null si no
 * trae el archivo de la licencia, aunque traiga avisos.
 */
export function textoDeLicencia(carpeta, listar = readdirSync, leer = readFileSync) {
  const nombres = listar(carpeta).map(String).sort();
  const licencia = nombres.find((n) => /^(licen[cs]e|copying)(\.[a-z]+)?$/i.test(n));
  const avisos = nombres.filter((n) =>
    /^(notice|third[-_]party[-_]licen[cs]es?|licen[cs]e-3rd-party)(\.[a-z]+)?$/i.test(n),
  );
  /** @param {string} n */
  const bloque = (n) => `[${n}]\n${String(leer(path.join(carpeta, n), 'utf8')).trim()}`;
  return {
    licencia: licencia ? [licencia, ...avisos].map(bloque).join('\n\n') : null,
    avisos: avisos.length > 0 ? avisos.map(bloque).join('\n\n') : null,
  };
}

/**
 * Un aviso por paquete, o los problemas. `paquetes`: `{ nombre, version, licencia, repositorio, texto, avisos }`
 * ya leídos.
 */
export function armarAvisosDePaquetes(paquetes) {
  const problemas = [];
  const avisos = [];
  for (const p of [...paquetes].sort((a, b) => a.nombre.localeCompare(b.nombre))) {
    const elegida = licenciaAceptada(p.licencia);
    if (!elegida) {
      problemas.push(
        `${p.nombre}@${p.version}: licencia no permitida o ausente (${String(p.licencia)})`,
      );
      continue;
    }
    /** @type {string | undefined} */
    const enLasNotas = TEXTO_EN_LAS_NOTAS[p.nombre];
    let texto = p.texto;
    if (!texto && enLasNotas) {
      texto = [`El texto de la licencia está en la sección «${enLasNotas}» de las notas.`, p.avisos]
        .filter(Boolean)
        .join('\n\n');
    } else if (!texto && CON_TEXTO_COMPLETO.has(elegida)) {
      texto = [
        `El texto completo de ${elegida} está en la sección «${elegida}» de este archivo.`,
        p.avisos,
      ]
        .filter(Boolean)
        .join('\n\n');
    }
    if (!texto) {
      problemas.push(`${p.nombre}@${p.version}: no trae el texto de su licencia (${elegida})`);
      continue;
    }
    avisos.push(
      [
        `--- ${p.nombre} ${p.version} (${elegida})`,
        ...(p.repositorio ? [p.repositorio] : []),
        '',
        texto,
        '',
      ].join('\n'),
    );
  }
  return { avisos, problemas };
}

/** Las notas curadas, sin la sección que es solo de desarrollo (hasta el próximo título de nivel 2). */
export function notasCuradas(markdown) {
  return markdown.replace(/\n## Solo en desarrollo[\s\S]*?(?=\n## )/, '\n').trim();
}

/**
 * Plugin del build: anota qué paquetes de node_modules quedaron dentro de cada bundle, en
 * `apps/desktop/out/avisos/paquetes-<destino>.json`, con la carpeta de cada uno relativa a la raíz.
 *
 * @param {string} raiz
 * @param {string} destino
 */
export function paquetesIncluidos(raiz, destino) {
  return {
    name: 'qatlas-paquetes-incluidos',
    /** @param {unknown} _opciones @param {Record<string, { type: string, moduleIds?: string[], modules?: Record<string, unknown> }>} bundle */
    generateBundle(_opciones, bundle) {
      const carpetas = new Set();
      for (const salida of Object.values(bundle)) {
        if (salida.type !== 'chunk') continue;
        for (const id of salida.moduleIds ?? Object.keys(salida.modules ?? {})) {
          const carpeta = carpetaDelPaquete(id.replace(/^\0/, '').split('?')[0] ?? '');
          if (carpeta) carpetas.add(path.relative(raiz, carpeta).split(path.sep).join('/'));
        }
      }
      const salida = path.join(raiz, 'apps/desktop/out/avisos');
      mkdirSync(salida, { recursive: true });
      writeFileSync(
        path.join(salida, `paquetes-${destino}.json`),
        `${JSON.stringify([...carpetas].sort(), null, 2)}\n`,
      );
    },
  };
}

/** Lee lo que hace falta de un paquete instalado. */
function leerPaquete(carpeta) {
  const datos = JSON.parse(readFileSync(path.join(carpeta, 'package.json'), 'utf8'));
  const repositorio =
    typeof datos.repository === 'string' ? datos.repository : datos.repository?.url;
  return {
    nombre: datos.name,
    version: datos.version,
    licencia: typeof datos.license === 'string' ? datos.license : datos.license?.type,
    repositorio: repositorio ?? datos.homepage ?? null,
    ...(({ licencia, avisos }) => ({ texto: licencia, avisos }))(textoDeLicencia(carpeta)),
  };
}

/** Las carpetas de los paquetes que van en la app: los de los bundles y los del asar. */
function carpetasIncluidas(salidaAvisos) {
  const carpetas = new Set();
  for (const destino of ['main', 'preload', 'renderer']) {
    const archivo = path.join(salidaAvisos, `paquetes-${destino}.json`);
    if (!existsSync(archivo))
      throw new Error(`falta ${path.basename(archivo)}: correr el build antes`);
    for (const relativa of JSON.parse(readFileSync(archivo, 'utf8'))) {
      carpetas.add(path.join(RAIZ, relativa));
    }
  }
  for (const modulo of MODULOS_PERMITIDOS) carpetas.add(path.join(RAIZ, 'node_modules', modulo));
  return [...carpetas];
}

export function generar(raiz = RAIZ) {
  const notas = notasCuradas(readFileSync(path.join(raiz, 'THIRD_PARTY_NOTICES.md'), 'utf8'));
  const faltan = [...new Set(Object.values(TEXTO_EN_LAS_NOTAS))].filter(
    (seccion) => !notas.includes(`\n## ${seccion}\n`),
  );
  if (faltan.length > 0) {
    return { problemas: faltan.map((seccion) => `falta la sección «${seccion}» en las notas`) };
  }
  const salida = path.join(raiz, 'apps/desktop/out/avisos');
  const paquetes = carpetasIncluidas(salida).map(leerPaquete);
  const { avisos, problemas } = armarAvisosDePaquetes(paquetes);
  if (problemas.length > 0) return { problemas };
  const texto = [
    'QAtlas · Avisos de terceros',
    '',
    'Generado en el build desde lo que va dentro de la aplicación. Las licencias de Electron y de',
    'Chromium están junto al ejecutable: LICENSE.electron.txt y LICENSES.chromium.html. El navegador de',
    'pruebas es Chromium, con las mismas licencias.',
    '',
    '==================== Notas ====================',
    '',
    notas,
    '',
    `==================== Paquetes incluidos (${String(avisos.length)}) ====================`,
    '',
    ...avisos,
  ].join('\n');
  mkdirSync(salida, { recursive: true });
  writeFileSync(
    path.join(salida, 'THIRD_PARTY_NOTICES.txt'),
    `\ufeff${texto.replace(/\r\n/g, '\n')}`,
  );
  return { problemas: [], cantidad: avisos.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let resultado;
  try {
    resultado = generar();
  } catch (error) {
    resultado = { problemas: [error instanceof Error ? error.message : String(error)] };
  }
  if (resultado.problemas.length > 0) {
    for (const problema of resultado.problemas) console.error(`[avisos] - ${problema}`);
    process.exit(1);
  }
  console.log(`[avisos] Avisos de terceros: ${String(resultado.cantidad)} paquetes.`);
}

/**
 * El hash del navegador de pruebas, calculado en el CI en dos runners por sistema (ADR 020), como los
 * nativos compilados (ADR 007): cada runner baja el Chromium de Playwright de cero, sin caché, y calcula el
 * hash de su carpeta con `verificar-navegador.mjs --calcular`. Las dos copias de cada sistema tienen que
 * coincidir entre sí y con `scripts/navegador-hashes.json`.
 *
 *   node scripts/navegador-ci.mjs calcular <salida.json> --so <imagen> --copia <a|b> --log <instalación>
 *   node scripts/navegador-ci.mjs comparar <carpeta>
 *
 * Playwright no publica checksums de sus navegadores (solo compara el tamaño de la descarga): por eso la
 * comparación es entre runners distintos. Una revisión nueva sin registrar falla, y el resumen muestra el
 * hash de cada copia y de dónde bajó, para que la autora lo apruebe antes de registrarlo.
 *
 * Lo que imprime no lleva rutas: el log del CI es público.
 */
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Las plataformas registradas: el CI calcula las dos. */
export const PLATAFORMAS = ['win32-x64', 'linux-x64'];

/**
 * La URL de la descarga de Chromium en el log de `playwright install` («… (playwright chromium v1260)
 * from https://…zip»), sin nada más. Playwright también baja ffmpeg y winldd: esas no cuentan.
 * @param {string} log
 */
export function origenDelLog(log) {
  // Sin los colores de la terminal, que Playwright mete entre el paréntesis y «from».
  const limpio = stripVTControlCharacters(log);
  return /playwright chromium v\d+\) from (https:\/\/\S+?\.zip)(?=\s|$)/m.exec(limpio)?.[1] ?? null;
}

/**
 * Lo que falta para que el hash calculado en el CI valga: las dos copias de cada plataforma, iguales entre
 * sí, de la misma revisión y registradas con ese mismo hash. Vacío si todo coincide.
 * @param {{ so: string, copia: string, revision: string, plataforma: string, hash: string, origen: string | null }[]} resultados
 * @param {Record<string, Record<string, string> | undefined>} registro
 */
export function problemasDelNavegador(resultados, registro) {
  /** @type {string[]} */
  const problemas = [];
  const revisiones = [...new Set(resultados.map((r) => r.revision))];
  if (revisiones.length !== 1) {
    problemas.push(`las copias no son de la misma revisión: ${revisiones.join(', ') || 'ninguna'}`);
  }
  for (const plataforma of PLATAFORMAS) {
    const copias = resultados.filter((r) => r.plataforma === plataforma);
    const letras = copias.map((r) => r.copia).sort();
    if (letras.join() !== 'a,b') {
      problemas.push(
        `${plataforma}: hacen falta las copias a y b (hay: ${letras.join(', ') || 'ninguna'})`,
      );
      continue;
    }
    const hashes = [...new Set(copias.map((r) => r.hash))];
    if (hashes.some((h) => !/^[0-9a-f]{64}$/.test(h))) {
      problemas.push(`${plataforma}: un hash no tiene la forma de un SHA-256`);
      continue;
    }
    if (hashes.length !== 1) {
      problemas.push(`${plataforma}: las dos copias dan hashes distintos`);
      continue;
    }
    const revision = copias[0]?.revision ?? '';
    const registrado = registro[revision]?.[plataforma];
    if (!registrado) problemas.push(`${plataforma}: ${revision} no está registrado`);
    else if (registrado !== hashes[0]) problemas.push(`${plataforma}: no coincide con el registro`);
  }
  for (const otra of resultados.filter((r) => !PLATAFORMAS.includes(r.plataforma))) {
    problemas.push(`plataforma inesperada: ${otra.plataforma}`);
  }
  return problemas;
}

/**
 * El informe para el resumen del run y el log: cada copia con su hash y su origen, y el resultado.
 * @param {Parameters<typeof problemasDelNavegador>[0]} resultados
 * @param {Parameters<typeof problemasDelNavegador>[1]} registro
 */
export function informeDelNavegador(resultados, registro) {
  const lineas = ['## Navegador de pruebas: hash en dos runners por sistema', ''];
  const ordenados = [...resultados].sort((x, y) =>
    `${x.plataforma}${x.copia}`.localeCompare(`${y.plataforma}${y.copia}`),
  );
  for (const r of ordenados) {
    const registrado = registro[r.revision]?.[r.plataforma];
    const estado = !registrado
      ? 'sin registrar'
      : registrado === r.hash
        ? 'igual al registro'
        : 'distinto del registro';
    lineas.push(
      `- ${r.revision} · ${r.plataforma} · copia ${r.copia} (${r.so}): \`${r.hash}\` · ${estado} · origen: ${r.origen ?? 'no figura en el log'}`,
    );
  }
  const problemas = problemasDelNavegador(resultados, registro);
  lineas.push(
    '',
    problemas.length === 0
      ? 'Resultado: las copias coinciden entre sí y con el registro.'
      : 'Resultado: no vale.',
  );
  for (const p of problemas) lineas.push(`- ${p}`);
  return { texto: lineas.join('\n'), problemas };
}

/** @param {string[]} argumentos @param {string} nombre */
function opcion(argumentos, nombre) {
  const i = argumentos.indexOf(nombre);
  const valor = i >= 0 ? argumentos[i + 1] : undefined;
  if (!valor) throw new Error(`falta ${nombre}`);
  return valor;
}

function calcular(/** @type {string[]} */ argumentos) {
  const salida = argumentos[0];
  if (!salida) throw new Error('falta la salida');
  const linea = execFileSync(
    process.execPath,
    [path.join(RAIZ, 'scripts/verificar-navegador.mjs'), '--calcular'],
    {
      encoding: 'utf8',
    },
  ).trim();
  const [revision = '', plataforma = '', hash = ''] = linea.split(' ');
  const resultado = {
    so: opcion(argumentos, '--so'),
    copia: opcion(argumentos, '--copia'),
    revision,
    plataforma,
    hash,
    origen: origenDelLog(readFileSync(opcion(argumentos, '--log'), 'utf8')),
  };
  writeFileSync(salida, `${JSON.stringify(resultado, null, 2)}\n`);
  console.log(
    `${resultado.revision} · ${resultado.plataforma} · copia ${resultado.copia}: ${resultado.hash}`,
  );
}

function comparar(/** @type {string} */ carpeta) {
  const resultados = readdirSync(carpeta, { recursive: true })
    .map(String)
    .filter((nombre) => nombre.endsWith('.json'))
    .map((nombre) => JSON.parse(readFileSync(path.join(carpeta, nombre), 'utf8')));
  const registro = JSON.parse(
    readFileSync(path.join(RAIZ, 'scripts/navegador-hashes.json'), 'utf8'),
  );
  const { texto, problemas } = informeDelNavegador(resultados, registro);
  console.log(texto);
  if (problemas.length > 0) process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [orden, ...resto] = process.argv.slice(2);
  if (orden === 'calcular') calcular(resto);
  else if (orden === 'comparar' && resto[0]) comparar(resto[0]);
  else {
    console.error(
      'Uso: navegador-ci.mjs calcular <salida.json> --so <imagen> --copia <a|b> --log <archivo> | comparar <carpeta>',
    );
    process.exit(1);
  }
}

/**
 * Qué entradas de `scripts/nativos-revisados.json` cambió un PR, para el resumen del job del CI
 * (`$GITHUB_STEP_SUMMARY`) y como avisos (`::warning::`) bien visibles. Solo informa: la autora revisa cada
 * entrada nueva (casilla de la plantilla del PR). Que el registro cumpla la regla lo controla
 * `nativos-nuevos.mjs`.
 *
 *   node scripts/nativos-resumen.mjs <registro-de-la-base.json> <registro-del-pr.json>
 *   node scripts/nativos-resumen.mjs --sin-base <registro-del-pr.json>   (el archivo no existía en la base)
 *
 * Los avisos van por la salida estándar (el CI los muestra como anotaciones). El Markdown se agrega al
 * archivo de `GITHUB_STEP_SUMMARY`, o va por la salida estándar si no está definido. Si no puede leer un archivo, falla: nunca dice «sin cambios»
 * sin haber comparado.
 */
import { appendFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Las entradas agregadas, sacadas y modificadas (con los campos que cambiaron) entre dos registros. */
export function cambiosDelRegistro(anterior, actual) {
  const antes = anterior?.paquetes ?? {};
  const ahora = actual?.paquetes ?? {};
  const agregadas = Object.keys(ahora)
    .filter((n) => !Object.hasOwn(antes, n))
    .sort();
  const sacadas = Object.keys(antes)
    .filter((n) => !Object.hasOwn(ahora, n))
    .sort();
  const modificadas = Object.keys(ahora)
    .filter((n) => Object.hasOwn(antes, n))
    .sort()
    .map((nombre) => {
      const campos = [...new Set([...Object.keys(antes[nombre]), ...Object.keys(ahora[nombre])])]
        .filter((c) => JSON.stringify(antes[nombre][c]) !== JSON.stringify(ahora[nombre][c]))
        .sort();
      return { nombre, campos };
    })
    .filter((m) => m.campos.length > 0);
  return { agregadas, sacadas, modificadas };
}

/** Un texto en un comando del CI: sin saltos de línea que abran otro comando (escapado de GitHub). */
const comando = (texto) => texto.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');

/** Un texto de una entrada, sin que rompa la tabla ni el Markdown. */
const celda = (valor) =>
  (Array.isArray(valor) ? valor.join('; ') : String(valor ?? '—'))
    .replace(/[|<>`]/g, (c) => `&#${String(c.charCodeAt(0))};`)
    .replace(/\s+/g, ' ');

/** El resumen en Markdown, y las líneas de aviso del CI. */
export function resumen(cambios, actual, { sinBase = false } = {}) {
  const { agregadas, sacadas, modificadas } = cambios;
  const total = agregadas.length + sacadas.length + modificadas.length;
  const lineas = ['## Paquetes nativos revisados (`scripts/nativos-revisados.json`)', ''];
  const avisos = [];
  if (sinBase)
    lineas.push('> El archivo no existía en la rama base: todas sus entradas son nuevas.', '');
  if (total === 0) {
    lineas.push('Sin cambios en el registro.');
    return { markdown: `${lineas.join('\n')}\n`, avisos };
  }
  lineas.push(
    `> [!WARNING]`,
    `> Este PR cambia el registro de paquetes nativos: ${String(agregadas.length)} agregadas, ${String(sacadas.length)} sacadas, ${String(modificadas.length)} modificadas. Revisar cada entrada nueva antes de mergear.`,
    '',
  );
  if (agregadas.length > 0) {
    lineas.push(
      '### Agregadas',
      '',
      '| Paquete | Por qué es nativo | Traído por | Alcance | Script | Procedencia | Repositorio |',
      '| --- | --- | --- | --- | --- | --- | --- |',
    );
    for (const n of agregadas) {
      const e = actual.paquetes[n];
      lineas.push(
        `| ${celda(n)} | ${celda(e.porQueNativo)} | ${celda(e.traidoPor)} | ${celda(e.alcance)} | ${celda(e.scriptDeInstalacion)} | ${celda(e.procedencia)} | ${celda(e.repositorio)} |`,
      );
      avisos.push(
        `::warning title=Nativo agregado::${comando(`${n} (${String(e.alcance)}): revisar la entrada nueva de nativos-revisados.json`)}`,
      );
    }
    lineas.push('');
  }
  if (sacadas.length > 0) {
    lineas.push('### Sacadas', '', ...sacadas.map((n) => `- ${celda(n)}`), '');
    for (const n of sacadas)
      avisos.push(
        `::warning title=Nativo sacado::${comando(`${n}: se sacó de nativos-revisados.json`)}`,
      );
  }
  if (modificadas.length > 0) {
    lineas.push(
      '### Modificadas',
      '',
      ...modificadas.map((m) => `- ${celda(m.nombre)}: ${m.campos.join(', ')}`),
      '',
    );
    for (const m of modificadas) {
      avisos.push(
        `::warning title=Nativo modificado::${comando(`${m.nombre}: cambió ${m.campos.join(', ')} en nativos-revisados.json`)}`,
      );
    }
  }
  return { markdown: `${lineas.join('\n')}\n`, avisos };
}

function principal() {
  const args = process.argv.slice(2);
  const sinBase = args[0] === '--sin-base';
  const leer = (archivo) => JSON.parse(readFileSync(archivo, 'utf8'));
  if (args.length !== 2)
    throw new Error('uso: nativos-resumen.mjs <base.json>|--sin-base <pr.json>');
  const anterior = sinBase ? { paquetes: {} } : leer(args[0]);
  const actual = leer(args[1]);
  const { markdown, avisos } = resumen(cambiosDelRegistro(anterior, actual), actual, { sinBase });
  for (const aviso of avisos) console.log(aviso);
  const archivo = process.env.GITHUB_STEP_SUMMARY;
  if (archivo) appendFileSync(archivo, markdown);
  else process.stdout.write(markdown);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    principal();
  } catch (error) {
    console.error(
      `[nativos-resumen] No se pudo comparar el registro: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  }
}

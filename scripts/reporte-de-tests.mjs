/**
 * Reporte de Vitest con cada test fallado: nombre, archivo, proyecto y error. Sirve para identificar después
 * una falla aislada, que en la salida de la terminal se pierde.
 *
 * - En cada corrida escribe `.artefactos/tests/ultimo-<tipo>.json` (el último de ese tipo: unit, security,
 *   todos, cobertura…), aunque no falle nada.
 * - Si algo falló, además `.artefactos/tests/fallas-<fecha>-<tipo>.json`, que no se pisa: una falla que no
 *   se repite queda guardada.
 * - Sin rutas de la máquina: los archivos van relativos al repo, y en los mensajes la raíz del repo y la
 *   carpeta del usuario se reemplazan.
 *
 *   node scripts/reporte-de-tests.mjs --mostrar   muestra las fallas guardadas (lo usa el CI si fallan tests)
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CARPETA = path.join(RAIZ, '.artefactos', 'tests');
const LINEAS_DE_STACK = 8;

/** Saca de un texto la raíz del repo y la carpeta del usuario (con las dos barras, en Windows). */
export function sinRutas(texto, raiz = RAIZ, casa = os.homedir()) {
  let salida = String(texto ?? '');
  for (const [ruta, marca] of [
    [raiz, '<repo>'],
    [casa, '<usuario>'],
  ]) {
    if (!ruta) continue;
    for (const variante of new Set([ruta, ruta.replaceAll('\\', '/'), ruta.replaceAll('/', '\\')]))
      salida = salida.split(variante).join(marca);
  }
  return salida;
}

/** Qué corrida es, por sus argumentos: para no pisar el reporte de otra. */
export function tipoDeCorrida(argumentos) {
  const partes = [];
  for (let i = 0; i < argumentos.length; i++) {
    const a = argumentos[i] ?? '';
    if (a === '--project') partes.push(argumentos[i + 1] ?? '');
    else if (a.startsWith('--project=')) partes.push(a.slice('--project='.length));
    else if (a === '--coverage') partes.push('cobertura');
  }
  const tipo = partes
    .filter(Boolean)
    .join('-')
    .replace(/[^\w-]/g, '_');
  return tipo || 'todos';
}

const error = (e, raiz, casa) => ({
  nombre: e?.name ?? 'Error',
  mensaje: sinRutas(e?.message ?? String(e), raiz, casa),
  stack: sinRutas(e?.stack ?? '', raiz, casa)
    .split('\n')
    .slice(0, LINEAS_DE_STACK)
    .join('\n'),
});

/** Lo fallado de una corrida: tests, archivos que no cargaron y errores fuera de los tests. */
export function fallasDeLaCorrida(modulos, erroresSueltos, raiz = RAIZ, casa = os.homedir()) {
  const fallas = [];
  for (const modulo of modulos) {
    const archivo = path.relative(raiz, modulo.moduleId).replaceAll('\\', '/');
    const proyecto = modulo.project?.name ?? '';
    let testsFallados = 0;
    for (const test of modulo.children.allTests()) {
      const resultado = test.result();
      if (resultado.state !== 'failed') continue;
      testsFallados++;
      fallas.push({
        tipo: 'test',
        proyecto,
        archivo,
        nombre: test.fullName,
        errores: (resultado.errors ?? []).map((e) => error(e, raiz, casa)),
      });
    }
    const errores = modulo.errors?.() ?? [];
    if (testsFallados === 0 && (modulo.state?.() === 'failed' || errores.length > 0))
      fallas.push({
        tipo: 'archivo',
        proyecto,
        archivo,
        nombre: '(el archivo)',
        errores: errores.map((e) => error(e, raiz, casa)),
      });
  }
  for (const e of erroresSueltos)
    fallas.push({
      tipo: 'suelto',
      proyecto: '',
      archivo: '',
      nombre: '(fuera de los tests)',
      errores: [error(e, raiz, casa)],
    });
  return fallas;
}

/** Escribe el reporte de la corrida; devuelve los archivos escritos (relativos a la carpeta). */
export function escribirReporte({ fallas, tipo, motivo, carpeta = CARPETA, ahora = new Date() }) {
  mkdirSync(carpeta, { recursive: true });
  const reporte = { fecha: ahora.toISOString(), tipo, motivo, fallados: fallas.length, fallas };
  const texto = `${JSON.stringify(reporte, null, 2)}\n`;
  const escritos = [`ultimo-${tipo}.json`];
  writeFileSync(path.join(carpeta, escritos[0]), texto);
  if (fallas.length > 0) {
    const nombre = `fallas-${ahora.toISOString().replace(/[:.]/g, '-')}-${tipo}.json`;
    writeFileSync(path.join(carpeta, nombre), texto);
    escritos.push(nombre);
  }
  return escritos;
}

/** Texto para la terminal o el log con las fallas guardadas en la carpeta. */
export function resumenDeFallas(carpeta = CARPETA) {
  let archivos;
  try {
    archivos = readdirSync(carpeta)
      .filter((f) => f.startsWith('fallas-') && f.endsWith('.json'))
      .sort();
  } catch {
    return 'No hay reportes de tests.';
  }
  if (archivos.length === 0) return 'No hay fallas guardadas.';
  const lineas = [];
  for (const archivo of archivos) {
    const r = JSON.parse(readFileSync(path.join(carpeta, archivo), 'utf8'));
    lineas.push(`${archivo}: ${r.fallados} fallado(s) (${r.tipo}, ${r.motivo})`);
    for (const f of r.fallas) {
      lineas.push(`  ✗ [${f.proyecto}] ${f.archivo} > ${f.nombre}`);
      for (const e of f.errores)
        lineas.push(`      ${e.nombre}: ${e.mensaje.split('\n').slice(0, 6).join('\n      ')}`);
    }
  }
  return lineas.join('\n');
}

/** El reporter de Vitest (vitest.config.ts). */
export default class ReporteDeTests {
  /** @param {{ carpeta?: string }} [opciones] la carpeta, solo para su test (por defecto, .artefactos/tests). */
  constructor(opciones = {}) {
    this.carpeta = opciones.carpeta ?? CARPETA;
  }

  onTestRunEnd(modulos, erroresSueltos, motivo) {
    const fallas = fallasDeLaCorrida(modulos, erroresSueltos);
    // Dentro de Electron (test:crypto:electron) es otra corrida.
    const tipo = `${process.versions.electron ? 'electron-' : ''}${tipoDeCorrida(process.argv.slice(2))}`;
    const escritos = escribirReporte({ fallas, tipo, motivo, carpeta: this.carpeta });
    if (fallas.length > 0)
      process.stderr.write(
        `\n[reporte-de-tests] ${fallas.length} fallado(s): .artefactos/tests/${escritos[1]}\n`,
      );
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] !== '--mostrar') {
    console.error('Uso: node scripts/reporte-de-tests.mjs --mostrar');
    process.exit(2);
  }
  console.log(resumenDeFallas());
}

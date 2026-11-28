/**
 * Los E2E de una o varias áreas más el smoke, para trabajar localmente (CLAUDE.md): la suite completa la
 * confirma el CI.
 *
 *   npm run test:e2e:area -- <áreas> [argumentos de Playwright]
 *
 * Las áreas van separadas por coma: `boveda`, `regresiones,smoke`, `componentes,barra-lateral`. Cada una
 * elige archivos por su nombre, como el filtro de Playwright (`escaneo` son todos los de escaneo).
 *
 * Coma y no `|`: en Windows, npm le pasa los argumentos a cmd, que toma la `|` como una tubería aunque
 * esté entre comillas, y corría solo una parte. La coma no significa nada para cmd ni para sh.
 */
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { playwright } from './e2e-partes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Los archivos E2E de las áreas, más el smoke, sin repetir. Un área que no coincide con ningún archivo es un
 * error: un nombre mal escrito no puede pasar en silencio corriendo solo el smoke.
 *
 * @param {string} areas
 * @param {readonly string[]} nombres los archivos de `e2e/`
 * @returns {{ archivos: string[]; sinCoincidencia: string[] }}
 */
export function archivosDeLasAreas(areas, nombres) {
  const lista = areas
    .split(',')
    .map((area) => area.trim())
    .filter((area) => area.length > 0);
  const e2e = nombres.filter((nombre) => nombre.endsWith('.e2e.ts'));
  const archivos = new Set();
  const sinCoincidencia = [];
  for (const area of lista) {
    const expresion = new RegExp(area);
    const coinciden = e2e.filter((nombre) => expresion.test(nombre.replace(/\.e2e\.ts$/, '')));
    if (coinciden.length === 0) sinCoincidencia.push(area);
    for (const nombre of coinciden) archivos.add(`e2e/${nombre}$`);
  }
  if (lista.length === 0) sinCoincidencia.push('(vacío)');
  archivos.add('e2e/smoke.e2e.ts$');
  return { archivos: [...archivos], sinCoincidencia };
}

const esPrincipal = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (esPrincipal) {
  const [areas = '', ...resto] = process.argv.slice(2);
  const { archivos, sinCoincidencia } = archivosDeLasAreas(
    areas,
    readdirSync(path.join(RAIZ, 'e2e')),
  );
  if (sinCoincidencia.length > 0) {
    console.error(
      `Ningún E2E coincide con: ${sinCoincidencia.join(', ')}.\nUso: npm run test:e2e:area -- <área>[,<área>…] [argumentos de Playwright]`,
    );
    process.exit(1);
  }
  console.log(`[e2e:area] ${String(archivos.length)} archivos, con el smoke.`);
  process.exit(playwright([...archivos, ...resto]));
}

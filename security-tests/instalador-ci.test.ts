/**
 * El job de Windows del CI que instala QAtlas (ADR 051, D9):
 * - no sube artefactos: la copia con la fuse de inspección encendida existe solo dentro del runner;
 * - la copia va a la carpeta temporal del runner, nunca dentro del repo (donde un paso podría subirla);
 * - el instalado rechaza la depuración remota y la copia la acepta (el control);
 * - el smoke corre sobre la copia, y la regla se mira antes y después de desinstalar;
 * - arma con los nativos compilados de nativos.yml (D3): espera ese job, baja sus compilados de Windows,
 *   arma el bundle con su manifiesto y se los pasa a construir-instalador.mjs.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const RAIZ = path.resolve(import.meta.dirname, '..');
const CI = readFileSync(path.join(RAIZ, '.github/workflows/ci.yml'), 'utf8');

/** El bloque de un job (desde `  nombre:` hasta el próximo job de dos espacios). */
function job(texto: string, nombre: string): string {
  const lineas = texto.split('\n');
  const inicio = lineas.findIndex((l) => l === `  ${nombre}:`);
  if (inicio === -1) return '';
  const fin = lineas.findIndex((l, i) => i > inicio && /^ {2}[\w-]+:\s*$/.test(l));
  return lineas.slice(inicio, fin === -1 ? undefined : fin).join('\n');
}

/** Lo que no cumple el job. Vacío: está bien. */
function problemasDelJob(bloque: string): string[] {
  if (!bloque) return ['no existe el job instalador-windows'];
  const sinComentarios = bloque
    .split('\n')
    .filter((l) => !/^\s*#/.test(l))
    .join('\n');
  const problemas: string[] = [];
  if (/upload-artifact|actions\/cache\/save|actions\/cache@/.test(sinComentarios)) {
    problemas.push('el job sube o guarda algo');
  }
  if (!/^ {4}runs-on: windows-2022$/m.test(sinComentarios))
    problemas.push('no corre en la imagen fija windows-2022');
  const copia = /probar-instalado\.mjs copia-smoke "\$INSTALADO" "([^"]+)"/.exec(
    sinComentarios,
  )?.[1];
  if (copia?.startsWith('$RUNNER_TEMP/') !== true) problemas.push('la copia no va a $RUNNER_TEMP');
  if (!/^ {4}needs: \[[^\]]*\bnativos\b[^\]]*\]$/m.test(sinComentarios))
    problemas.push('no espera a los nativos compilados (needs: nativos)');
  const pasos = [
    'name: nativos-windows-2022-a',
    'QATLAS_NATIVOS: compilados',
    'construir-instalador.mjs --nativos "$RUNNER_TEMP/nativos"',
    "-ArgumentList '/S'",
    'probar-instalado.mjs instalado "$INSTALADO"',
    'probar-instalado.mjs depuracion "$INSTALADO/QAtlas.exe" rechaza',
    'probar-instalado.mjs depuracion node_modules/electron/dist/electron.exe acepta',
    'probar-instalado.mjs copia-smoke',
    'probar-instalado.mjs depuracion "$RUNNER_TEMP/qatlas-smoke/QAtlas.exe" acepta',
    'QATLAS_E2E_EJECUTABLE="$RUNNER_TEMP/qatlas-smoke/QAtlas.exe"',
    'npm run test:e2e:smoke',
    'Uninstall QAtlas.exe',
    'probar-instalado.mjs sin-regla',
  ];
  let desde = 0;
  for (const paso of pasos) {
    const indice = sinComentarios.indexOf(paso, desde);
    if (indice === -1) problemas.push(`falta, o está fuera de orden: ${paso}`);
    else desde = indice;
  }
  return problemas;
}

describe('Job de Windows que instala QAtlas', () => {
  const bloque = job(CI, 'instalador-windows');

  it('control positivo: el job del CI cumple todo', () => {
    expect(problemasDelJob(bloque)).toEqual([]);
  });

  it.each([
    [
      'sube un artefacto',
      [
        '      - run: node scripts/probar-instalado.mjs sin-regla',
        '      - uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2\n        with:\n          path: x\n      - run: node scripts/probar-instalado.mjs sin-regla',
      ],
      /sube/,
    ],
    [
      'copia dentro del repo',
      ['"$INSTALADO" "$RUNNER_TEMP/qatlas-smoke"', '"$INSTALADO" "apps/desktop/release/smoke"'],
      /RUNNER_TEMP/,
    ],
    ['sin probar el rechazo', ['QAtlas.exe" rechaza', 'QAtlas.exe" acepta'], /rechaza/],
    ['sin el smoke', ['npm run test:e2e:smoke', 'echo nada'], /smoke/],
    [
      'corre en una imagen que se mueve',
      ['runs-on: windows-2022', 'runs-on: windows-latest'],
      /imagen fija/,
    ],
    ['sin mirar la regla al final', ['probar-instalado.mjs sin-regla', 'echo nada'], /sin-regla/],
    [
      'no espera a los nativos',
      ['needs: [calidad, nativos]', 'needs: [calidad]'],
      /needs: nativos/,
    ],
    [
      'arma sin los compilados',
      ['construir-instalador.mjs --nativos "$RUNNER_TEMP/nativos"', 'construir-instalador.mjs'],
      /--nativos/,
    ],
    [
      'arma el bundle con los precompilados',
      ['QATLAS_NATIVOS: compilados', 'OTRA: cosa'],
      /QATLAS_NATIVOS/,
    ],
  ] as const)('detecta un job que %s', (_, [original, cambiado], esperado) => {
    expect(bloque.includes(original), `el job tiene que contener: ${original}`).toBe(true);
    expect(problemasDelJob(bloque.replace(original, cambiado)).join(' | ')).toMatch(esperado);
  });

  it('el job nativos del CI llama a nativos.yml', () => {
    expect(job(CI, 'nativos')).toMatch(/^ {4}uses: \.\/\.github\/workflows\/nativos\.yml$/m);
  });

  it('detecta que falte el job', () => {
    expect(problemasDelJob(job(CI, 'no-existe'))).toEqual(['no existe el job instalador-windows']);
  });
});

describe('Imágenes fijas donde se compila (ADR 051)', () => {
  const NATIVOS = readFileSync(path.join(RAIZ, '.github/workflows/nativos.yml'), 'utf8');

  /** Las imágenes que se mueven (-latest) en un workflow, sin contar comentarios. */
  function imagenesQueSeMueven(texto: string): string[] {
    return texto
      .split('\n')
      .filter((l) => !/^\s*#/.test(l))
      .flatMap((l) => l.match(/\b[\w-]+-latest\b/g) ?? []);
  }

  it('la compilación de los nativos (D3) no usa imágenes -latest', () => {
    expect(imagenesQueSeMueven(NATIVOS)).toEqual([]);
    expect(NATIVOS).toContain('so: [windows-2022, ubuntu-26.04]');
  });

  it('control: detecta una imagen -latest', () => {
    expect(
      imagenesQueSeMueven('    runs-on: ubuntu-latest\n    # windows-latest en un comentario'),
    ).toEqual(['ubuntu-latest']);
  });
});

/**
 * Comandos de Linux en jobs de Windows (ADR 044 y 051). El job del instalador falló en `preparar-e2e` porque
 * corría `sudo sysctl` (el sandbox de Chromium en Ubuntu) en `windows-2022`, donde no hay `sudo`.
 *
 * Para cada job de Windows (`runs-on` con `windows`, directo o por la matriz) de cada workflow: sus pasos y
 * los de cada acción compuesta local que usa no pueden correr `sudo`, `apt`, `sysctl` ni otro comando de
 * Linux sin `if: runner.os == 'Linux'`. Se lee el texto, sin parser de YAML (sin dependencias nuevas), y sin
 * comentarios.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const RAIZ = path.resolve(import.meta.dirname, '..');

/** Comandos que solo existen (o solo tienen sentido) en Linux. */
const LINUX =
  /(^|[\s;&|(`$])(sudo|apt-get|apt|dpkg|sysctl|systemctl|snap|update-alternatives|modprobe|ldconfig|useradd)(?=\s|$)/m;
const SOLO_LINUX = /\n\s*if:[^\n]*runner\.os\s*==\s*'Linux'/;

const sinComentarios = (texto: string) =>
  texto
    .split('\n')
    .filter((l) => !/^\s*#/.test(l))
    .join('\n');

/** Los pasos de un bloque `steps:`, cada uno con su texto, según la sangría del primer `- `. */
export function pasos(texto: string): string[] {
  const limpio = sinComentarios(texto);
  const inicio = limpio.indexOf('steps:\n');
  if (inicio < 0) return [];
  const resto = limpio.slice(inicio + 'steps:\n'.length);
  const sangria = /^( *)- /m.exec(resto)?.[1];
  if (sangria === undefined) return [];
  return `\n${resto}`
    .split(new RegExp(`\\n(?=${sangria}- )`))
    .slice(1)
    .map((p) => `\n${p}`);
}

/** Los jobs de un workflow: nombre y texto. */
export function jobs(texto: string): { nombre: string; texto: string }[] {
  const limpio = sinComentarios(texto);
  const inicio = limpio.indexOf('\njobs:\n');
  if (inicio < 0) return [];
  return limpio
    .slice(inicio + '\njobs:\n'.length)
    .split(/\n(?= {2}[\w-]+:\s*$)/m)
    .map((bloque) => ({ nombre: /^ {2}([\w-]+):/m.exec(bloque)?.[1] ?? '', texto: bloque }))
    .filter((j) => j.nombre !== '');
}

/** Corre en Windows: `runs-on` con windows, o `runs-on` de la matriz y la matriz nombra una imagen de Windows. */
export function esDeWindows(job: string): boolean {
  const corre = /\n\s*runs-on:\s*([^\n]+)/.exec(job)?.[1] ?? '';
  if (/windows/i.test(corre)) return true;
  return /matrix\./.test(corre) && /\n\s*matrix:[\s\S]*windows/i.test(job);
}

/** El nombre de un paso, para el mensaje. */
const nombreDelPaso = (paso: string) =>
  /- name:\s*([^\n]+)/.exec(paso)?.[1]?.trim() ??
  /(?:- |\n\s*)(?:run|uses):\s*\|?\s*([^\n]+)/.exec(paso)?.[1]?.trim().slice(0, 60) ??
  '?';

/** Los pasos con un comando de Linux sin la condición `runner.os == 'Linux'`. */
export function pasosDeLinuxSinCondicion(texto: string): string[] {
  return pasos(texto)
    .filter((p) => LINUX.test(p.replace(/\n\s*(name|uses|id|if|with|shell|env):[^\n]*/g, '')))
    .filter((p) => !SOLO_LINUX.test(p))
    .map((p) => `${nombreDelPaso(p)} (${LINUX.exec(p)?.[2] ?? '?'})`);
}

/** Lo que falla: cada paso de Linux sin condición en un job de Windows o en una acción que usa. */
export function problemasDeWindows(
  workflows: Record<string, string>,
  acciones: Record<string, string>,
): { problemas: string[]; revisados: string[] } {
  const problemas: string[] = [];
  const revisados: string[] = [];
  for (const [archivo, texto] of Object.entries(workflows)) {
    for (const job of jobs(texto).filter((j) => esDeWindows(j.texto))) {
      revisados.push(`${archivo} · ${job.nombre}`);
      for (const p of pasosDeLinuxSinCondicion(job.texto))
        problemas.push(`${archivo} · ${job.nombre}: ${p}`);
      for (const m of job.texto.matchAll(/uses:\s*\.\/\.github\/actions\/([\w-]+)/g)) {
        const accion = m[1] ?? '';
        const textoAccion = acciones[accion];
        if (textoAccion === undefined) {
          problemas.push(`${archivo} · ${job.nombre}: no se encontró la acción ${accion}`);
          continue;
        }
        revisados.push(`${accion} (por ${archivo} · ${job.nombre})`);
        for (const p of pasosDeLinuxSinCondicion(textoAccion))
          problemas.push(`${accion} (usada por ${archivo} · ${job.nombre}): ${p}`);
      }
    }
  }
  return { problemas, revisados };
}

const leer = (relativo: string) => readFileSync(path.join(RAIZ, relativo), 'utf8');
const WORKFLOWS = Object.fromEntries(
  readdirSync(path.join(RAIZ, '.github/workflows'))
    .filter((n) => /\.ya?ml$/.test(n))
    .map((n) => [n, leer(`.github/workflows/${n}`)]),
);
const ACCIONES = Object.fromEntries(
  readdirSync(path.join(RAIZ, '.github/actions')).map((n) => [
    n,
    leer(`.github/actions/${n}/action.yml`),
  ]),
);

describe('Comandos de Linux en jobs de Windows', () => {
  it('ningún job de Windows, ni una acción que use, corre un comando de Linux sin la condición', () => {
    const { problemas, revisados } = problemasDeWindows(WORKFLOWS, ACCIONES);
    expect(problemas).toEqual([]);
    // Que revisó lo que tenía que revisar: los dos instaladores y su acción, y la compilación de nativos.
    expect(revisados).toEqual(
      expect.arrayContaining([
        'ci.yml · instalador-windows',
        'preparar-e2e (por ci.yml · instalador-windows)',
        'version.yml · instalador',
        'preparar-e2e (por version.yml · instalador)',
        'nativos.yml · compilar',
        'navegador.yml · calcular',
      ]),
    );
    // Los jobs de Linux no cuentan.
    expect(revisados.some((r) => r.startsWith('ci.yml · calidad'))).toBe(false);
  });

  it('el sandbox de Chromium de preparar-e2e sigue en Linux', () => {
    const sandbox = pasos(ACCIONES['preparar-e2e'] ?? '').find((p) =>
      p.includes('name: Sandbox de Chromium'),
    );
    expect(sandbox).toContain('sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0');
    expect(sandbox).toMatch(SOLO_LINUX);
  });

  it('control: sin la condición en preparar-e2e, lo ve en los dos instaladores', () => {
    const sinCondicion = {
      ...ACCIONES,
      'preparar-e2e': (ACCIONES['preparar-e2e'] ?? '').replace(
        "      if: runner.os == 'Linux'\n      run: sudo sysctl",
        '      run: sudo sysctl',
      ),
    };
    expect(sinCondicion['preparar-e2e']).not.toBe(ACCIONES['preparar-e2e']);
    const { problemas } = problemasDeWindows(WORKFLOWS, sinCondicion);
    expect(problemas).toEqual(
      expect.arrayContaining([
        'preparar-e2e (usada por ci.yml · instalador-windows): Sandbox de Chromium (sudo)',
        'preparar-e2e (usada por version.yml · instalador): Sandbox de Chromium (sudo)',
      ]),
    );
  });

  it('control: apt en una acción y sysctl en un paso propio, en Windows por matriz o directo', () => {
    const accion = [
      'runs:',
      '  using: composite',
      '  steps:',
      '    - name: Paquetes',
      '      run: sudo apt-get install -y algo',
      '      shell: bash',
      '    - name: Paquetes en Linux',
      "      if: runner.os == 'Linux'",
      '      run: apt-get install -y algo',
      '      shell: bash',
      '    - name: Nada de Linux',
      '      run: node -v',
      '      shell: bash',
    ].join('\n');
    const workflow = [
      'on: push',
      'jobs:',
      '  matriz:',
      '    runs-on: ${{ matrix.so }}',
      '    strategy:',
      '      matrix:',
      '        so: [windows-2022, ubuntu-26.04]',
      '    steps:',
      '      - uses: ./.github/actions/inventada',
      '  directo:',
      '    runs-on: windows-2022',
      '    steps:',
      '      - run: |',
      '          echo hola',
      '          sysctl -w algo=1',
      '  linux:',
      '    runs-on: ubuntu-26.04',
      '    steps:',
      '      - run: sudo sysctl -w algo=1',
      '      - uses: ./.github/actions/inventada',
    ].join('\n');
    const { problemas, revisados } = problemasDeWindows(
      { 'inventado.yml': workflow },
      { inventada: accion },
    );
    expect(problemas).toEqual([
      'inventada (usada por inventado.yml · matriz): Paquetes (sudo)',
      'inventado.yml · directo: echo hola (sysctl)',
    ]);
    expect(revisados).not.toContain('inventado.yml · linux');
    // Una acción que no existe no pasa en silencio.
    expect(
      problemasDeWindows({ 'inventado.yml': workflow }, {}).problemas.some((p) =>
        p.includes('no se encontró la acción inventada'),
      ),
    ).toBe(true);
  });
});

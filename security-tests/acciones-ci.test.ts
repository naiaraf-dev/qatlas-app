/**
 * Las acciones del CI (ADR 044):
 * - Toda acción de terceros está fijada por SHA completo, con la versión en un comentario. Un tag se puede
 *   mover; un SHA, no.
 * - La caché de Electron y del navegador: clave exacta (sin `restore-keys`, que restauraría otra versión),
 *   se verifica antes de usarse, y se guarda después de verificar, nunca al final del job.
 * - El job `calidad` instala Electron y el navegador verificados antes de la suite de seguridad, que los lee
 *   (fuses, depuración remota, hash del navegador). Si faltan, esos tests fallan: nunca se saltean.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const RAIZ = path.resolve(import.meta.dirname, '..');

function archivosDeAcciones(): string[] {
  const workflows = readdirSync(path.join(RAIZ, '.github/workflows'))
    .filter((n) => /\.ya?ml$/.test(n))
    .map((n) => path.join('.github/workflows', n));
  const acciones = readdirSync(path.join(RAIZ, '.github/actions')).map((n) =>
    path.join('.github/actions', n, 'action.yml'),
  );
  return [...workflows, ...acciones];
}

/** Cada `uses:` que no es una acción local, con su línea. */
export function usosDeTerceros(texto: string): { linea: number; uso: string }[] {
  return texto
    .split('\n')
    .map((l, i) => ({ linea: i + 1, m: /^\s*-?\s*uses:\s*(\S+)(.*)$/.exec(l) }))
    .filter((x) => x.m && !x.m[1]?.startsWith('./'))
    .map((x) => ({ linea: x.linea, uso: `${x.m?.[1] ?? ''}${x.m?.[2] ?? ''}` }));
}

const FIJADA = /^[\w.-]+\/[\w./-]+@[0-9a-f]{40} # v\d+(\.\d+){0,2}$/;

/** Lo que le falta al job `calidad` para que la suite de seguridad encuentre Electron y el navegador. */
export function problemasDeCalidad(ci: string): string[] {
  const inicio = ci.indexOf('\n  calidad:');
  const fin = ci.indexOf('\n  electron:', inicio);
  if (inicio < 0) return ['no hay job calidad'];
  const job = ci.slice(inicio, fin < 0 ? undefined : fin);
  const pasos: [string, string][] = [
    ['run: npm ci', 'npm ci'],
    ['run: node scripts/verificar-cache-electron.mjs', 'verifica la caché de Electron'],
    ['run: npm run setup:native', 'instala Electron (setup:native)'],
    ['run: npx playwright install --no-shell chromium', 'instala el navegador'],
    ['run: npm run navegador:verificar', 'verifica el hash del navegador'],
    ['run: npm run test:security', 'corre la suite de seguridad'],
  ];
  const problemas: string[] = [];
  let anterior = -1;
  for (const [texto, nombre] of pasos) {
    const i = job.indexOf(texto);
    if (i < 0) problemas.push(`falta: ${nombre}`);
    else if (i < anterior) problemas.push(`fuera de orden: ${nombre}`);
    else anterior = i;
  }
  if (/restore-keys/.test(job)) problemas.push('restore-keys en la caché');
  if (/actions\/cache\/save|actions\/cache@/.test(job)) problemas.push('guarda una caché');
  return problemas;
}

describe('Acciones del CI', () => {
  it('toda acción de terceros, fijada por SHA con su versión', () => {
    const malas: string[] = [];
    let total = 0;
    for (const archivo of archivosDeAcciones()) {
      for (const { linea, uso } of usosDeTerceros(readFileSync(path.join(RAIZ, archivo), 'utf8'))) {
        total += 1;
        if (!FIJADA.test(uso.trim())) malas.push(`${archivo}:${String(linea)}`);
      }
    }
    expect(total).toBeGreaterThan(5);
    expect(malas).toEqual([]);
  });

  it('control: reconoce una acción por tag y deja pasar una fijada', () => {
    const texto = [
      '      - uses: actions/cache@v6',
      '      - uses: actions/cache/restore@55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6.1.0',
      '      - uses: ./.github/actions/preparar-e2e',
    ].join('\n');
    const usos = usosDeTerceros(texto);
    expect(usos).toHaveLength(2);
    expect(usos.map((u) => FIJADA.test(u.uso.trim()))).toEqual([false, true]);
  });

  describe('la caché de los E2E', () => {
    const accion = readFileSync(path.join(RAIZ, '.github/actions/preparar-e2e/action.yml'), 'utf8');
    const posicion = (texto: string) => {
      const i = accion.indexOf(texto);
      expect(i, texto).toBeGreaterThanOrEqual(0);
      return i;
    };

    it('clave exacta: nunca restore-keys', () => {
      expect(accion).not.toMatch(/restore-keys/);
      expect(accion).toContain('steps.versiones.outputs.electron');
      expect(accion).toContain('steps.versiones.outputs.chromium');
    });

    it('Electron: restaura, verifica, instala y recién ahí guarda', () => {
      const restaura = posicion('name: Caché de Electron');
      const verifica = posicion('run: node scripts/verificar-cache-electron.mjs');
      const instala = posicion('run: npm run setup:native');
      const guarda = posicion('name: Guardar la caché de Electron');
      expect(restaura < verifica && verifica < instala && instala < guarda).toBe(true);
    });

    it('Chromium: restaura, instala, verifica el hash y recién ahí guarda; los tests vienen después', () => {
      const restaura = posicion('name: Caché del navegador de pruebas');
      const instala = posicion('npx playwright install');
      const verifica = posicion('run: npm run navegador:verificar');
      const guarda = posicion('name: Guardar la caché del navegador de pruebas');
      expect(restaura < instala && instala < verifica && verifica < guarda).toBe(true);
      // Nada de la acción corre tests: lo que se guarda no lo tocó ningún E2E.
      expect(accion).not.toMatch(/test:e2e|playwright test/);
    });
  });

  describe('el job calidad, antes de la suite de seguridad', () => {
    const ci = readFileSync(path.join(RAIZ, '.github/workflows/ci.yml'), 'utf8');

    it('instala Electron y el navegador, verificados, y recién ahí corre la suite', () => {
      expect(problemasDeCalidad(ci)).toEqual([]);
    });

    it('control: sin setup:native, con el navegador después de la suite o con restore-keys, lo ve', () => {
      expect(problemasDeCalidad(ci.replace('run: npm run setup:native', 'run: true'))).toContain(
        'falta: instala Electron (setup:native)',
      );
      const suite =
        '      - name: Suite de seguridad (TS-xx)\n        run: npm run test:security\n';
      expect(ci).toContain(suite);
      const despues = ci
        .replace(suite, '')
        .replace(
          '      - name: Verificar el navegador de pruebas',
          `${suite}      - name: Verificar el navegador de pruebas`,
        );
      expect(problemasDeCalidad(despues)).toContain('fuera de orden: corre la suite de seguridad');
      expect(
        problemasDeCalidad(
          ci.replace(
            'run: node scripts/verificar-cache-electron.mjs',
            'run: node scripts/verificar-cache-electron.mjs\n        restore-keys: x',
          ),
        ),
      ).toContain('restore-keys en la caché');
    });
  });
});

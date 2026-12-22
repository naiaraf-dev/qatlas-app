/**
 * El reporte de Vitest (`scripts/reporte-de-tests.mjs`): cada test fallado queda guardado con su nombre, su
 * archivo y su error, sin rutas de la máquina, para identificar después una falla aislada. Una corrida sin
 * fallas solo deja el último reporte; una con fallas deja además uno que no se pisa.
 *
 * Además de los casos armados, corre Vitest de verdad sobre un archivo con un test que falla y otro que
 * pasa (el control), en una carpeta temporal.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  escribirReporte,
  fallasDeLaCorrida,
  resumenDeFallas,
  sinRutas,
  tipoDeCorrida,
} from '../scripts/reporte-de-tests.mjs';

const RAIZ = path.resolve(import.meta.dirname, '..');
const RAIZ_INVENTADA = 'C:\\Users\\ana\\repos\\qatlas';
const CASA_INVENTADA = 'C:\\Users\\ana';
// Para los módulos, rutas de este sistema (path.relative depende de él), inventadas.
const RAIZ_MODULOS = path.resolve('/repos/qatlas');
const CASA_MODULOS = path.resolve('/home/ana');

let temporales: string[] = [];
const temporal = () => {
  const carpeta = mkdtempSync(path.join(os.tmpdir(), 'qatlas-reporte-'));
  temporales.push(carpeta);
  return carpeta;
};
afterEach(() => {
  for (const carpeta of temporales) rmSync(carpeta, { recursive: true, force: true });
  temporales = [];
});

/** Un módulo de prueba con la forma que le pasa Vitest al reporter. */
const modulo = (
  archivo: string,
  tests: {
    nombre: string;
    estado: string;
    errores?: { name: string; message: string; stack: string }[];
  }[],
  erroresDelArchivo: unknown[] = [],
) => ({
  moduleId: path.join(RAIZ_MODULOS, archivo),
  project: { name: 'security' },
  state: () => (erroresDelArchivo.length > 0 ? 'failed' : 'passed'),
  errors: () => erroresDelArchivo,
  children: {
    *allTests() {
      for (const t of tests)
        yield { fullName: t.nombre, result: () => ({ state: t.estado, errors: t.errores ?? [] }) };
    },
  },
});

describe('Reporte de tests', () => {
  it('guarda solo los fallados, con nombre, archivo y error, sin rutas', () => {
    const fallas = fallasDeLaCorrida(
      [
        modulo('security-tests/a.test.ts', [
          { nombre: 'pasa', estado: 'passed' },
          {
            nombre: 'grupo > falla',
            estado: 'failed',
            errores: [
              {
                name: 'AssertionError',
                message: `esperaba 1 en ${path.join(RAIZ_MODULOS, 'x.ts')}`,
                stack: `at ${path.join(RAIZ_MODULOS, 'x.ts')}:1\nat ${path.join(CASA_MODULOS, 'otra.ts')}:2`,
              },
            ],
          },
        ]),
        modulo('security-tests/b.test.ts', [], [{ name: 'Error', message: 'no cargó', stack: '' }]),
      ],
      [{ name: 'Error', message: 'suelto', stack: '' }],
      RAIZ_MODULOS,
      CASA_MODULOS,
    );
    expect(fallas.map((f) => [f.tipo, f.archivo, f.nombre])).toEqual([
      ['test', 'security-tests/a.test.ts', 'grupo > falla'],
      ['archivo', 'security-tests/b.test.ts', '(el archivo)'],
      ['suelto', '', '(fuera de los tests)'],
    ]);
    const error = fallas[0]?.errores[0];
    expect(error?.mensaje).toBe(`esperaba 1 en <repo>${path.sep}x.ts`);
    expect(error?.stack).toBe(`at <repo>${path.sep}x.ts:1\nat <usuario>${path.sep}otra.ts:2`);
    expect(JSON.stringify(fallas)).not.toContain(JSON.stringify(CASA_MODULOS).slice(1, -1));
  });

  it('sin fallas: solo el último; con fallas: además uno con fecha que no se pisa', () => {
    const carpeta = temporal();
    const ahora = new Date('2026-12-22T10:00:00.000Z');
    expect(
      escribirReporte({ fallas: [], tipo: 'security', motivo: 'passed', carpeta, ahora }),
    ).toEqual(['ultimo-security.json']);
    expect(resumenDeFallas(carpeta)).toBe('No hay fallas guardadas.');

    const falla = {
      tipo: 'test' as const,
      proyecto: 'security',
      archivo: 'security-tests/a.test.ts',
      nombre: 'falla',
      errores: [{ nombre: 'AssertionError', mensaje: 'esperaba 1', stack: '' }],
    };
    escribirReporte({ fallas: [falla], tipo: 'security', motivo: 'failed', carpeta, ahora });
    // Otra corrida sin fallas pisa el último, pero no el de la falla.
    escribirReporte({ fallas: [], tipo: 'security', motivo: 'passed', carpeta, ahora: new Date() });
    expect(readdirSync(carpeta).sort()).toEqual([
      'fallas-2026-12-22T10-00-00-000Z-security.json',
      'ultimo-security.json',
    ]);
    expect(resumenDeFallas(carpeta)).toContain('✗ [security] security-tests/a.test.ts > falla');
    expect(resumenDeFallas(carpeta)).toContain('AssertionError: esperaba 1');
  });

  it('el tipo de corrida sale de los argumentos', () => {
    expect(tipoDeCorrida(['run'])).toBe('todos');
    expect(tipoDeCorrida(['run', '--project', 'security'])).toBe('security');
    expect(tipoDeCorrida(['run', '--project=unit', '--coverage', 'packages/crypto'])).toBe(
      'unit-cobertura',
    );
  });

  it('sinRutas cambia la raíz y la carpeta del usuario con las dos barras', () => {
    expect(
      sinRutas('C:/Users/ana/repos/qatlas/x y C:\\Users\\ana\\z', RAIZ_INVENTADA, CASA_INVENTADA),
    ).toBe('<repo>/x y <usuario>\\z');
  });

  it('con Vitest de verdad: el test que falla queda en el reporte, y el que pasa no (control)', () => {
    const carpeta = temporal();
    const salida = path.join(carpeta, 'reportes');
    writeFileSync(
      path.join(carpeta, 'ejemplo.prueba.mjs'),
      [
        "test('este pasa', () => { expect(1).toBe(1); });",
        "test('este falla a propósito', () => { expect('rojo').toBe('verde'); });",
      ].join('\n'),
    );
    const reporter = path.join(RAIZ, 'scripts/reporte-de-tests.mjs').replaceAll('\\', '/');
    writeFileSync(
      path.join(carpeta, 'vitest.config.mjs'),
      `export default { test: { globals: true, include: ['*.prueba.mjs'], reporters: [[${JSON.stringify(reporter)}, { carpeta: ${JSON.stringify(salida.replaceAll('\\', '/'))} }]] } };\n`,
    );
    const resultado = spawnSync(
      process.execPath,
      [
        path.join(RAIZ, 'node_modules/vitest/vitest.mjs'),
        'run',
        '--root',
        carpeta,
        '--config',
        path.join(carpeta, 'vitest.config.mjs'),
      ],
      { cwd: RAIZ, encoding: 'utf8', env: { ...process.env, CI: '' } },
    );
    expect(resultado.status, resultado.stderr).toBe(1);
    expect(existsSync(path.join(salida, 'ultimo-todos.json'))).toBe(true);
    const fallas = readdirSync(salida).filter((f) => f.startsWith('fallas-'));
    expect(fallas).toHaveLength(1);
    const reporte = JSON.parse(readFileSync(path.join(salida, fallas[0] ?? ''), 'utf8')) as {
      fallados: number;
      fallas: { nombre: string; errores: { mensaje: string }[] }[];
    };
    expect(reporte.fallados).toBe(1);
    expect(reporte.fallas[0]?.nombre).toBe('este falla a propósito');
    expect(reporte.fallas[0]?.errores[0]?.mensaje).toContain("expected 'rojo' to be 'verde'");
    expect(JSON.stringify(reporte)).not.toContain('este pasa');
    expect(JSON.stringify(reporte)).not.toContain(os.homedir());
  }, 60_000);
});

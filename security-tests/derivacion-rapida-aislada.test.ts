/**
 * La derivación rápida de los tests de la bóveda (`derivacion-rapida.solo-tests.ts`) no es Argon2id: nunca
 * puede llegar a la app.
 *
 * - Solo un archivo de test (`*.test.ts` o `*.test.tsx`) puede importarla, y solo un archivo de test puede
 *   usar `vi.mock`. Se revisa todo el código del repo, sin `node_modules` ni salidas del build.
 * - El módulo se niega a cargarse fuera de Vitest.
 * - `e2e/bundle.e2e.ts` comprueba que la salida del build no contiene su marca.
 *
 * El control positivo escribe un import de prueba en un archivo que no es un test, en una carpeta temporal,
 * y comprueba que el mismo recorrido lo encuentra.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

const RAIZ = path.resolve(import.meta.dirname, '..');
const HELPER = 'apps/desktop/src/main/boveda/derivacion-rapida.solo-tests.ts';
const MARCA = 'qatlas:derivacion-rapida:solo-tests';

const CARPETAS = ['apps', 'packages', 'scripts', 'e2e', 'security-tests'];
const IGNORADAS = new Set(['node_modules', 'out', 'dist', 'coverage', 'fixtures']);
const CODIGO = /\.(ts|tsx|mts|cts|js|mjs|cjs)$/;
const ES_TEST = /\.test\.tsx?$/;

/** Un import, export, import() o require() del helper, por cualquier ruta relativa o alias. */
const IMPORTA_HELPER =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)['"`][^'"`]*derivacion-rapida(?:\.solo-tests)?(?:\.[a-z]+)?['"`]/;
/** Un mock de módulos de Vitest. */
const USA_VI_MOCK = /\bvi\s*\.\s*(?:mock|doMock)\s*\(/;

/** Los archivos de código de una raíz, relativos y con barras normales. */
function archivosDeCodigo(raiz: string): string[] {
  const encontrados: string[] = [];
  const recorrer = (carpeta: string) => {
    for (const entrada of readdirSync(carpeta, { withFileTypes: true })) {
      if (IGNORADAS.has(entrada.name)) continue;
      const ruta = path.join(carpeta, entrada.name);
      if (entrada.isDirectory()) recorrer(ruta);
      else if (CODIGO.test(entrada.name)) {
        encontrados.push(path.relative(raiz, ruta).split(path.sep).join('/'));
      }
    }
  };
  for (const carpeta of CARPETAS) {
    try {
      recorrer(path.join(raiz, carpeta));
    } catch {
      // La carpeta no existe en esta raíz.
    }
  }
  return encontrados;
}

/** Los archivos que no son tests e importan el helper o usan vi.mock. */
function infractores(raiz: string): string[] {
  return archivosDeCodigo(raiz).flatMap((relativo) => {
    if (ES_TEST.test(relativo) || relativo === HELPER) return [];
    const texto = readFileSync(path.join(raiz, relativo), 'utf8');
    const motivos = [
      ...(IMPORTA_HELPER.test(texto) ? ['importa la derivación rápida'] : []),
      ...(USA_VI_MOCK.test(texto) ? ['usa vi.mock'] : []),
    ];
    return motivos.map((motivo) => `${relativo}: ${motivo}`);
  });
}

describe('La derivación rápida no llega a la app', () => {
  it('ningún archivo que no sea un test la importa ni usa vi.mock', () => {
    const todos = archivosDeCodigo(RAIZ);
    // El recorrido ve el código de la app y los tests que sí la usan.
    expect(todos).toContain('apps/desktop/src/main/boveda/servicio.ts');
    expect(todos).toContain('apps/desktop/src/main/boveda/boveda.test.ts');
    expect(infractores(RAIZ)).toEqual([]);
  });

  it('la usan los tests de lógica de la bóveda, y no el de Argon2id real', () => {
    const lee = (relativo: string) => readFileSync(path.join(RAIZ, relativo), 'utf8');
    for (const archivo of ['boveda.test.ts', 'freno.test.ts']) {
      expect(IMPORTA_HELPER.test(lee(`apps/desktop/src/main/boveda/${archivo}`)), archivo).toBe(
        true,
      );
    }
    for (const archivo of ['boveda-argon2.test.ts', 'formatos-anteriores.test.ts']) {
      const texto = lee(`apps/desktop/src/main/boveda/${archivo}`);
      expect(IMPORTA_HELPER.test(texto), archivo).toBe(false);
      expect(USA_VI_MOCK.test(texto), archivo).toBe(false);
    }
  });

  it('control: un import de prueba en un archivo que no es un test se detecta', () => {
    const raiz = mkdtempSync(path.join(os.tmpdir(), 'qatlas-derivacion-'));
    try {
      const carpeta = path.join(raiz, 'apps/desktop/src/main/boveda');
      mkdirSync(carpeta, { recursive: true });
      writeFileSync(
        path.join(carpeta, 'servicio.ts'),
        "import { derivacionRapida } from './derivacion-rapida.solo-tests';\nexport const x = derivacionRapida;\n",
      );
      writeFileSync(
        path.join(carpeta, 'otro.ts'),
        "import { vi } from 'vitest';\nvi.mock('@qatlas/crypto');\n",
      );
      // El mismo import en un test está permitido.
      writeFileSync(
        path.join(carpeta, 'servicio.test.ts'),
        "import { derivaciones } from './derivacion-rapida.solo-tests';\n",
      );
      expect(infractores(raiz).sort()).toEqual([
        'apps/desktop/src/main/boveda/otro.ts: usa vi.mock',
        'apps/desktop/src/main/boveda/servicio.ts: importa la derivación rápida',
      ]);
      // Otras formas de importarlo también.
      for (const forma of [
        "const m = await import('../boveda/derivacion-rapida.solo-tests.js');",
        "const m = require('./derivacion-rapida');",
        "export * from './derivacion-rapida.solo-tests';",
      ]) {
        expect(IMPORTA_HELPER.test(forma), forma).toBe(true);
      }
    } finally {
      rmSync(raiz, { recursive: true, force: true });
    }
  });

  it('el módulo se niega a cargarse fuera de Vitest, y lleva la marca que busca el test del build', () => {
    const fuente = readFileSync(path.join(RAIZ, HELPER), 'utf8');
    expect(fuente).toContain(`'${MARCA}'`);
    const entorno = { ...process.env };
    delete entorno.VITEST;
    const resultado = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `await import(${JSON.stringify(pathToFileURL(path.join(RAIZ, HELPER)).href)});`,
      ],
      { env: entorno, encoding: 'utf8' },
    );
    expect(resultado.status).not.toBe(0);
    expect(resultado.stderr).toContain(`${MARCA}: este módulo es solo para los tests`);
  });

  it('e2e/bundle.e2e.ts busca la marca en la salida del build', () => {
    const e2e = readFileSync(path.join(RAIZ, 'e2e/bundle.e2e.ts'), 'utf8');
    expect(e2e).toContain(MARCA);
  });
});

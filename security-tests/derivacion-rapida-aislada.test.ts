/**
 * La derivación rápida de los tests de la bóveda (`derivacion-rapida.solo-tests.ts`) no es Argon2id: nunca
 * puede llegar a la app.
 *
 * - Solo un archivo de test (`*.test.ts` o `*.test.tsx`) puede importarla, y solo un archivo de test puede
 *   usar `vi.mock`. Se revisa todo el código del repo (también `packages/crypto`), sin `node_modules` ni
 *   salidas del build.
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

  /**
   * Los tests que prueban lógica usan la derivación rápida. Los que prueban la derivación o la criptografía
   * siguen con Argon2id real y un límite propio de 30 s por derivación (2026-12-22): en este paquete, la
   * bóveda (ida y vuelta, contraseña incorrecta, la implementación de referencia) y la clave de un paquete;
   * en la app, boveda-argon2 y los formatos anteriores (sus fixtures se crearon con Argon2id); y TS-01 y TS-02.
   */
  const CON_DERIVACION_RAPIDA = [
    'apps/desktop/src/main/boveda/boveda.test.ts',
    'apps/desktop/src/main/boveda/freno.test.ts',
    'apps/desktop/src/main/ejecuciones/ejecuciones.test.ts',
    'apps/desktop/src/main/ejecuciones/redaccion.test.ts',
    'apps/desktop/src/main/evidencias/servicio.test.ts',
    'apps/desktop/src/main/hallazgos/huellas-guardadas.test.ts',
    'apps/desktop/src/main/proyectos/migracion-credenciales.test.ts',
    'apps/desktop/src/main/proyectos/proyectos.test.ts',
    'apps/desktop/src/main/reportes/informes.test.ts',
    'apps/desktop/src/main/reportes/servicio.test.ts',
    'security-tests/secreto-credenciales.test.ts',
    'security-tests/ts-09-bloqueo.test.ts',
    'security-tests/ts-10-borrado-cripto.test.ts',
    'security-tests/ts-10-evidencias.test.ts',
    'security-tests/ts-10-reportes.test.ts',
    // Mezcla: los de lógica la reciben como parámetro; los de criptografía, no.
    'packages/crypto/src/boveda.test.ts',
  ];
  const CON_ARGON2_REAL = [
    'apps/desktop/src/main/boveda/boveda-argon2.test.ts',
    'apps/desktop/src/main/boveda/formatos-anteriores.test.ts',
    'packages/crypto/src/paquetes.test.ts',
    'security-tests/ts-01-canario-crypto.test.ts',
    'security-tests/ts-02-base-cifrada.test.ts',
  ];

  it('la usan los tests de lógica, y no los de Argon2id real', () => {
    const lee = (relativo: string) => readFileSync(path.join(RAIZ, relativo), 'utf8');
    for (const archivo of CON_DERIVACION_RAPIDA)
      expect(IMPORTA_HELPER.test(lee(archivo)), archivo).toBe(true);
    for (const archivo of CON_ARGON2_REAL) {
      const texto = lee(archivo);
      expect(IMPORTA_HELPER.test(texto), archivo).toBe(false);
      expect(USA_VI_MOCK.test(texto), archivo).toBe(false);
    }
  });

  it('en la bóveda del paquete, los tests de criptografía no la reciben', () => {
    const texto = readFileSync(path.join(RAIZ, 'packages/crypto/src/boveda.test.ts'), 'utf8');
    /** El cuerpo de un test del archivo: desde su nombre hasta el test siguiente o el final del bloque. */
    const cuerpo = (nombre: string) => {
      const inicio = texto.indexOf(`'${nombre}'`);
      expect(inicio, nombre).toBeGreaterThan(-1);
      const fin = [texto.indexOf('\n  it(', inicio), texto.indexOf('\n});', inicio)].filter(
        (i) => i > -1,
      );
      return texto.slice(inicio, Math.min(...fin));
    };
    for (const nombre of [
      'ida y vuelta con la clave maestra de 256 bits',
      'rechaza una contraseña incorrecta sin detalles',
      'acepta otra implementación detrás de la interfaz, con el mismo resultado',
    ])
      expect(cuerpo(nombre), nombre).not.toMatch(/derivacionRapida|RAPIDA/);
    // Control: un test de lógica del mismo archivo sí la recibe, y el mismo recorrido lo ve.
    expect(cuerpo('guarda los parámetros y un salt de 16 bytes junto al resultado')).toMatch(
      /RAPIDA/,
    );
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

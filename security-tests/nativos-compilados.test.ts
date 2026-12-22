/**
 * D3 y D4 (ADR 007 y 051): argon2 y SQLCipher compilados desde el tarball, en dos runners, contra el registro.
 * - Las dos copias tienen que coincidir entre sí y con el hash registrado; si no, falla.
 * - Si el compilador cambió, el problema lo dice («cambió el compilador: X → Y»).
 * - El registro trae los headers de Node y node.lib con URL fija y SHA-256; el workflow, dos runners por SO.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  CARPETA_FIJA,
  compiladosVerificados,
  leerRegistro,
  manifiestoCompilado,
  PAQUETES,
  problemasDeCompilados,
  problemasDelManifiesto,
} from '../scripts/compilar-nativos.mjs';
import { compiladosSueltos } from '../scripts/nativos.mjs';

const RAIZ = path.resolve(import.meta.dirname, '..');
const HASH = (n: number) => n.toString(16).padStart(64, '0');
const WIN = { cl: 'cl 19.44.35230', link: 'link 14.44.35230.0' };
const LINUX = { gcc: 'gcc 15.2.0', gxx: 'g++ 15.2.0', ld: 'ld 2.46' };
const REGISTRO = {
  herramientas: { 'win32-x64': WIN, 'linux-x64': LINUX },
  compilados: {
    argon2: { '0.45.2': { 'win32-x64': HASH(1), 'linux-x64': HASH(2) } },
    'better-sqlite3-multiple-ciphers': { '13.2.0': { 'win32-x64': HASH(3), 'linux-x64': HASH(4) } },
  },
};

/** Las 8 compilaciones (2 SO × 2 paquetes × 2 copias) que coinciden con REGISTRO. */
function resultados() {
  return (['a', 'b'] as const).flatMap((copia) =>
    (
      [
        ['win32-x64', 'argon2', '0.45.2', HASH(1), WIN],
        ['linux-x64', 'argon2', '0.45.2', HASH(2), LINUX],
        ['win32-x64', 'better-sqlite3-multiple-ciphers', '13.2.0', HASH(3), WIN],
        ['linux-x64', 'better-sqlite3-multiple-ciphers', '13.2.0', HASH(4), LINUX],
      ] as const
    ).map(([plataforma, paquete, version, sha256, herramientas]) => ({
      copia,
      plataforma,
      paquete,
      version,
      sha256,
      herramientas: { ...herramientas },
    })),
  );
}

describe('Nativos compilados desde el tarball (D3)', () => {
  it('control positivo: dos copias iguales al registro no tienen problemas', () => {
    expect(problemasDeCompilados(resultados(), REGISTRO)).toEqual([]);
  });

  it('las dos copias distintas fallan', () => {
    const r = resultados().map((x, i) => (i === 0 ? { ...x, sha256: HASH(9) } : x));
    expect(problemasDeCompilados(r, REGISTRO).join()).toMatch(
      /win32-x64 · argon2@0\.45\.2: las dos copias difieren/,
    );
  });

  it('una sola copia falla: hacen falta dos runners', () => {
    const r = resultados().filter(
      (x) => !(x.copia === 'b' && x.plataforma === 'linux-x64' && x.paquete === 'argon2'),
    );
    expect(problemasDeCompilados(r, REGISTRO).join()).toMatch(
      /linux-x64 · argon2@0\.45\.2: hacen falta las copias a y b/,
    );
  });

  it('falta una plataforma entera: falla', () => {
    const r = resultados().filter((x) => x.plataforma !== 'linux-x64');
    expect(problemasDeCompilados(r, REGISTRO).join()).toMatch(
      /linux-x64 · argon2: falta la compilación/,
    );
  });

  it('sin hash registrado falla y muestra el compilado para revisarlo', () => {
    const registro = { ...REGISTRO, compilados: {} };
    expect(problemasDeCompilados(resultados(), registro).join()).toMatch(
      new RegExp(`sin hash registrado \\(compilado: ${HASH(1)}\\)`),
    );
  });

  it('con otro compilador, dice «cambió el compilador: X → Y»', () => {
    const r = resultados().map((x) =>
      x.plataforma === 'win32-x64' && x.paquete === 'argon2'
        ? { ...x, sha256: HASH(7), herramientas: { ...WIN, cl: 'cl 19.44.35231' } }
        : x,
    );
    expect(problemasDeCompilados(r, REGISTRO).join()).toContain(
      'win32-x64 · argon2@0.45.2: cambió el compilador: cl cl 19.44.35230 → cl 19.44.35231',
    );
  });

  it('con el mismo compilador y otro hash, dice que no coincide (no que cambió el compilador)', () => {
    const r = resultados().map((x) =>
      x.plataforma === 'linux-x64' && x.paquete === 'better-sqlite3-multiple-ciphers'
        ? { ...x, sha256: HASH(8) }
        : x,
    );
    const problemas = problemasDeCompilados(r, REGISTRO).join();
    expect(problemas).toMatch(/no coincide con el hash registrado/);
    expect(problemas).not.toMatch(/cambió el compilador/);
  });

  it('el registro: headers de Node y node.lib de nodejs.org con SHA-256, y las herramientas de cada SO', () => {
    const registro = leerRegistro(RAIZ);
    expect(registro.cabecerasNode.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(Object.keys(registro.cabecerasNode.descargas).sort()).toEqual([
      'headers.tar.gz',
      'win-x64/node.lib',
    ]);
    for (const { url, sha256 } of Object.values(registro.cabecerasNode.descargas)) {
      expect(url.startsWith(`https://nodejs.org/dist/v${registro.cabecerasNode.version}/`)).toBe(
        true,
      );
      expect(sha256).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(Object.keys(registro.herramientas).sort()).toEqual(['linux-x64', 'win32-x64']);
    for (const [paquete, versiones] of Object.entries(registro.compilados)) {
      expect(Object.keys(PAQUETES)).toContain(paquete);
      for (const porPlataforma of Object.values(versiones)) {
        for (const hash of Object.values(porPlataforma)) expect(hash).toMatch(/^[0-9a-f]{64}$/);
      }
    }
  });

  it('la carpeta fija: corta y fuera del checkout, la misma de la ADR 007', () => {
    expect(CARPETA_FIJA).toEqual({ win32: 'C:\\qb', linux: '/tmp/qb' });
  });

  it('solo el .node que carga la app: test_extension.node no va', () => {
    expect(Object.values(PAQUETES)).toEqual(['argon2.node', 'better_sqlite3.node']);
    const receta = readFileSync(path.join(RAIZ, 'scripts/compilar-nativos.mjs'), 'utf8');
    expect(receta).toContain("saltear: (r) => r.startsWith('prebuilds/')");
    expect(receta).toContain('NODEJS_ORG_MIRROR: SIN_DESCARGAS');
  });

  it('el workflow: dos runners por SO, la comparación con pipefail, y el CI lo llama', () => {
    const flujo = readFileSync(path.join(RAIZ, '.github/workflows/nativos.yml'), 'utf8');
    expect(flujo).toContain('so: [windows-2022, ubuntu-26.04]');
    expect(flujo).toContain('copia: [a, b]');
    expect(flujo).toMatch(
      /shell: bash\n\s+run: node scripts\/compilar-nativos\.mjs comparar "\$RUNNER_TEMP\/resultados" \| tee -a "\$GITHUB_STEP_SUMMARY"/,
    );
    expect(flujo).not.toMatch(/contents:\s*write|id-token/);
    const ci = readFileSync(path.join(RAIZ, '.github/workflows/ci.yml'), 'utf8');
    expect(ci).toContain('uses: ./.github/workflows/nativos.yml');
  });
});

describe('El instalador usa los compilados (D3)', () => {
  const temporal = mkdtempSync(path.join(os.tmpdir(), 'qatlas-compilados-'));
  afterAll(() => {
    rmSync(temporal, { recursive: true, force: true });
  });
  const sha = (datos: Buffer) => createHash('sha256').update(datos).digest('hex');
  const A = Buffer.from('compilado de argon2');
  const S = Buffer.from('compilado de sqlcipher');
  const registro = {
    compilados: {
      argon2: { '0.45.2': { 'win32-x64': sha(A) } },
      'better-sqlite3-multiple-ciphers': { '13.2.0': { 'win32-x64': sha(S) } },
    },
  };
  let n = 0;
  /** Una carpeta como la que baja el job: los binarios y sus .json. */
  function carpeta(archivos: Record<string, Buffer>) {
    const ruta = path.join(temporal, String(n++));
    mkdirSync(ruta);
    for (const [nombre, datos] of Object.entries(archivos)) {
      writeFileSync(path.join(ruta, nombre), datos);
      writeFileSync(path.join(ruta, `${nombre}.json`), '{}');
    }
    return ruta;
  }
  const ARGON2 = 'win32-x64__argon2__argon2.node';
  const SQLCIPHER = 'win32-x64__better-sqlite3-multiple-ciphers__better_sqlite3.node';

  it('el manifiesto: los dos compilados en build/Release, con el hash registrado de la versión del lockfile', () => {
    expect(manifiestoCompilado(RAIZ, 'win32-x64', registro)).toEqual([
      { paquete: 'argon2', archivo: 'build/Release/argon2.node', sha256: sha(A) },
      {
        paquete: 'better-sqlite3-multiple-ciphers',
        archivo: 'build/Release/better_sqlite3.node',
        sha256: sha(S),
      },
    ]);
    // Con el registro real, también: los cuatro aprobados.
    expect(manifiestoCompilado(RAIZ, 'win32-x64').map((m) => m.sha256)).toEqual([
      leerRegistro(RAIZ).compilados.argon2?.['0.45.2']?.['win32-x64'],
      leerRegistro(RAIZ).compilados['better-sqlite3-multiple-ciphers']?.['13.2.0']?.['win32-x64'],
    ]);
  });

  it('sin hash registrado para la plataforma, el manifiesto falla (nunca un nativo sin aprobar)', () => {
    expect(() => manifiestoCompilado(RAIZ, 'darwin-arm64', registro)).toThrow(
      /sin compilado registrado/,
    );
    expect(() =>
      manifiestoCompilado(RAIZ, 'win32-x64', {
        compilados: { argon2: registro.compilados.argon2 },
      }),
    ).toThrow(/better-sqlite3-multiple-ciphers 13\.2\.0: sin compilado registrado/);
  });

  it('control positivo: los compilados con su hash se aceptan, con su destino', () => {
    const ruta = carpeta({ [ARGON2]: A, [SQLCIPHER]: S });
    expect(
      compiladosVerificados(RAIZ, ruta, 'win32-x64', registro).map((c) => [c.archivo, c.origen]),
    ).toEqual([
      ['build/Release/argon2.node', path.join(ruta, ARGON2)],
      ['build/Release/better_sqlite3.node', path.join(ruta, SQLCIPHER)],
    ]);
  });

  it.each([
    [
      'otro hash',
      { [ARGON2]: Buffer.from('otro'), [SQLCIPHER]: S },
      /argon2\.node no coincide con el hash registrado/,
    ],
    [
      'el precompilado en su lugar',
      { [ARGON2]: A, [SQLCIPHER]: Buffer.from('precompilado') },
      /better_sqlite3\.node no coincide/,
    ],
    ['falta uno', { [ARGON2]: A }, /falta el compilado win32-x64__better-sqlite3/],
    [
      'uno de más',
      {
        [ARGON2]: A,
        [SQLCIPHER]: S,
        'win32-x64__better-sqlite3-multiple-ciphers__test_extension.node': A,
      },
      /que no se esperaban: .*test_extension/,
    ],
    [
      'los de otra plataforma',
      { 'linux-x64__argon2__argon2.node': A, [SQLCIPHER]: S },
      /que no se esperaban: linux-x64__argon2/,
    ],
  ] as const)('falla con %s', (_, archivos, esperado) => {
    expect(() => compiladosVerificados(RAIZ, carpeta(archivos), 'win32-x64', registro)).toThrow(
      esperado,
    );
  });

  it('el bundle: trae cada hash compilado y ningún precompilado', () => {
    const compilados = [
      { paquete: 'argon2', sha256: sha(A) },
      { paquete: 'better-sqlite3-multiple-ciphers', sha256: sha(S) },
    ];
    const precompilado = sha(Buffer.from('precompilado'));
    // Control positivo.
    expect(problemasDelManifiesto(`x=[${sha(A)},${sha(S)}]`, compilados, [precompilado])).toEqual(
      [],
    );
    expect(
      problemasDelManifiesto(`x=[${precompilado},${sha(S)}]`, compilados, [precompilado]),
    ).toEqual([
      'el bundle no trae el hash compilado de argon2: falta QATLAS_NATIVOS=compilados',
      'el bundle trae el hash de un precompilado',
    ]);
  });

  it('un .node en build/ de un paquete se detecta (los cargadores lo prefieren a prebuilds/)', () => {
    const paquete = path.join(temporal, 'paquete');
    mkdirSync(path.join(paquete, 'prebuilds/win32-x64'), { recursive: true });
    writeFileSync(path.join(paquete, 'prebuilds/win32-x64/x.node'), 'x');
    // Control: sin build/, nada.
    expect(compiladosSueltos(paquete)).toEqual([]);
    mkdirSync(path.join(paquete, 'build/Release'), { recursive: true });
    mkdirSync(path.join(paquete, 'build/Debug'), { recursive: true });
    writeFileSync(path.join(paquete, 'build/Release/better_sqlite3.node'), 'x');
    writeFileSync(path.join(paquete, 'build/Debug/better_sqlite3.node'), 'x');
    writeFileSync(path.join(paquete, 'build/config.gypi'), 'x');
    expect(compiladosSueltos(paquete)).toEqual([
      'build/Debug/better_sqlite3.node',
      'build/Release/better_sqlite3.node',
    ]);
    const nativos = readFileSync(path.join(RAIZ, 'scripts/nativos.mjs'), 'utf8');
    expect(nativos).toContain('for (const archivo of compiladosSueltos(carpeta))');
  });

  it('el build: QATLAS_NATIVOS solo admite «compilados», y el instalador exige --nativos', () => {
    const config = readFileSync(path.join(RAIZ, 'apps/desktop/electron.vite.config.ts'), 'utf8');
    expect(config).toContain(
      "if (modo === 'compilados') return manifiestoCompilado(raiz, destino);",
    );
    expect(config).toContain(
      "if (modo !== undefined) throw new Error('QATLAS_NATIVOS solo admite «compilados»');",
    );
    const instalador = readFileSync(path.join(RAIZ, 'scripts/construir-instalador.mjs'), 'utf8');
    expect(instalador).toContain(
      'compiladosVerificados(\n    RAIZ,\n    carpetaDeNativos(process.argv.slice(2)),',
    );
    expect(instalador).toContain('sacarCompilados();');
  });
});

/**
 * D3 y D4 (ADR 007 y 051): argon2 y SQLCipher compilados desde el tarball, en dos runners, contra el registro.
 * - Las dos copias tienen que coincidir entre sí y con el hash registrado; si no, falla.
 * - Si el compilador cambió, el problema lo dice («cambió el compilador: X → Y»).
 * - El registro trae los headers de Node y node.lib con URL fija y SHA-256; el workflow, dos runners por SO.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CARPETA_FIJA,
  leerRegistro,
  PAQUETES,
  problemasDeCompilados,
} from '../scripts/compilar-nativos.mjs';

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

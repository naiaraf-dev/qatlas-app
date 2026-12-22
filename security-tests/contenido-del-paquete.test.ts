/**
 * Contenido de la app empaquetada (ADR 051): en el asar, solo los módulos que la app carga; nunca
 * cross-spawn ni cross-env; fuera del asar, solo los dos `.node` compilados desde el tarball (D3), en
 * `build/Release`, con su hash de nativos-compilados.json, y ningún precompilado de `prebuilds/`. El
 * build del instalador y el job de Windows del CI corren el mismo verificador sobre el paquete real.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { EXCLUIDOS } from '../apps/desktop/instalador/configuracion.mjs';
import {
  DESEMPAQUETADOS,
  hashesRegistrados,
  listarAsar,
  MODULOS_PERMITIDOS,
  problemasDelContenido,
} from '../scripts/contenido-del-paquete.mjs';

const RAIZ = path.resolve(import.meta.dirname, '..');
const REGISTRADOS = hashesRegistrados(RAIZ);

/** Un asar correcto: out/, package.json y un archivo de cada módulo permitido. */
const ASAR_CORRECTO = [
  'package.json',
  'out/main/index.js',
  'out/renderer/index.html',
  ...MODULOS_PERMITIDOS.map((m) => `node_modules/${m}/package.json`),
];
const FUERA_CORRECTO: [string, string][] = DESEMPAQUETADOS.map((a) => [a, REGISTRADOS[a] ?? '']);

describe('Contenido del paquete', () => {
  it('los .node registrados existen para la versión del lockfile', () => {
    expect(Object.keys(REGISTRADOS).sort()).toEqual([...DESEMPAQUETADOS].sort());
  });

  it('control positivo: el paquete correcto no tiene problemas', () => {
    expect(problemasDelContenido(ASAR_CORRECTO, FUERA_CORRECTO, REGISTRADOS)).toEqual([]);
  });

  it('detecta lo que traía el primer build: cross-spawn, cross-env, fuentes y otras plataformas', () => {
    const asar = [
      ...ASAR_CORRECTO,
      'node_modules/cross-spawn/index.js',
      'node_modules/cross-env/package.json',
      'node_modules/@qatlas/runner/src/index.ts',
      'node_modules/react/index.js',
      'out/main/index.js.map',
    ];
    const fuera: [string, string][] = [
      ...FUERA_CORRECTO,
      ['node_modules/argon2/argon2/src/core.c', 'x'],
      ['node_modules/argon2/prebuilds/linux-x64/argon2.glibc.node', 'x'],
    ];
    const problemas = problemasDelContenido(asar, fuera, REGISTRADOS).join(' | ');
    expect(problemas).toMatch(/cross-spawn está en el asar y no puede ir/);
    expect(problemas).toMatch(/cross-env está en el asar y no puede ir/);
    expect(problemas).toMatch(/@qatlas\/runner no está permitido/);
    expect(problemas).toMatch(/react no está permitido/);
    expect(problemas).toMatch(/index\.js\.map no debería ir/);
    expect(problemas).toMatch(/core\.c no debería estar fuera del asar/);
    expect(problemas).toMatch(/linux-x64\/argon2\.glibc\.node no debería estar fuera del asar/);
  });

  it('un cross-spawn anidado dentro de otro módulo también se detecta', () => {
    const asar = [...ASAR_CORRECTO, 'node_modules/argon2/node_modules/cross-spawn/index.js'];
    expect(problemasDelContenido(asar, FUERA_CORRECTO, REGISTRADOS)).toEqual([
      'cross-spawn está en el asar y no puede ir',
    ]);
  });

  it('un .node con otro hash, uno que falta o un módulo que falta', () => {
    const [primero, segundo] = DESEMPAQUETADOS;
    if (!primero || !segundo) throw new Error('faltan los .node');
    const problemas = problemasDelContenido(
      ASAR_CORRECTO.filter((a) => !a.startsWith('node_modules/axe-core/')),
      [[primero, '0'.repeat(64)]],
      REGISTRADOS,
    );
    expect(problemas).toEqual([
      'falta axe-core en el asar',
      `${primero} no coincide con el registro de nativos (ADR 007)`,
      `falta ${segundo} fuera del asar`,
    ]);
  });

  it('los compilados de build/Release, con el hash de nativos-compilados.json (D3)', () => {
    const compilados = JSON.parse(
      readFileSync(path.join(RAIZ, 'scripts/nativos-compilados.json'), 'utf8'),
    ) as { compilados: Record<string, Record<string, Record<string, string>>> };
    expect(DESEMPAQUETADOS).toEqual([
      'node_modules/argon2/build/Release/argon2.node',
      'node_modules/better-sqlite3-multiple-ciphers/build/Release/better_sqlite3.node',
    ]);
    expect(REGISTRADOS['node_modules/argon2/build/Release/argon2.node']).toBe(
      compilados.compilados.argon2?.['0.45.2']?.['win32-x64'],
    );
  });

  it('el precompilado de win32-x64 (prebuilds/) ya no puede ir, aunque tenga su hash registrado', () => {
    const registro = JSON.parse(
      readFileSync(path.join(RAIZ, 'scripts/nativos-hashes.json'), 'utf8'),
    ) as Record<string, Record<string, Record<string, string>>>;
    const precompilado = registro.argon2?.['0.45.2']?.['prebuilds/win32-x64/argon2.glibc.node'];
    expect(precompilado).toMatch(/^[0-9a-f]{64}$/);
    const fuera: [string, string][] = [
      ...FUERA_CORRECTO,
      ['node_modules/argon2/prebuilds/win32-x64/argon2.glibc.node', precompilado ?? ''],
    ];
    expect(problemasDelContenido(ASAR_CORRECTO, fuera, REGISTRADOS)).toEqual([
      'node_modules/argon2/prebuilds/win32-x64/argon2.glibc.node no debería estar fuera del asar',
    ]);
    // Y en el lugar del compilado, el precompilado tampoco pasa.
    const cambiado = FUERA_CORRECTO.map(([a, h]): [string, string] =>
      a.includes('/argon2/') ? [a, precompilado ?? ''] : [a, h],
    );
    expect(problemasDelContenido(ASAR_CORRECTO, cambiado, REGISTRADOS)).toEqual([
      'node_modules/argon2/build/Release/argon2.node no coincide con el registro de nativos (ADR 007)',
    ]);
  });

  it('la configuración excluye todos los precompilados', () => {
    expect(EXCLUIDOS).toContain('node_modules/argon2/prebuilds{,/**}');
    expect(EXCLUIDOS).toContain('node_modules/better-sqlite3-multiple-ciphers/prebuilds{,/**}');
  });

  it('archivos sueltos fuera de out/ y node_modules/', () => {
    expect(problemasDelContenido([...ASAR_CORRECTO, '.env'], FUERA_CORRECTO, REGISTRADOS)).toEqual([
      '.env está fuera de out/ y node_modules/',
    ]);
  });

  it('la configuración excluye cross-spawn y cross-env', () => {
    expect(EXCLUIDOS).toContain('node_modules/cross-spawn{,/**}');
    expect(EXCLUIDOS).toContain('node_modules/cross-env{,/**}');
  });

  it('cada dependencia de la app es un módulo permitido', () => {
    const app = JSON.parse(readFileSync(path.join(RAIZ, 'apps/desktop/package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
    };
    for (const nombre of Object.keys(app.dependencies))
      expect(MODULOS_PERMITIDOS).toContain(nombre);
  });
});

describe('Lector del índice del asar', () => {
  const carpeta = mkdtempSync(path.join(os.tmpdir(), 'qatlas-asar-'));
  afterAll(() => {
    rmSync(carpeta, { recursive: true, force: true });
  });

  /** Un asar con el formato de @electron/asar: pickle con el largo y el JSON del índice. */
  function asar(indice: unknown): string {
    const json = Buffer.from(JSON.stringify(indice), 'utf8');
    const relleno = (4 - (json.length % 4)) % 4;
    const cabecera = Buffer.alloc(16);
    cabecera.writeUInt32LE(4, 0);
    cabecera.writeUInt32LE(json.length + relleno + 8, 4);
    cabecera.writeUInt32LE(json.length + relleno + 4, 8);
    cabecera.writeUInt32LE(json.length, 12);
    const ruta = path.join(carpeta, `${String(Math.random()).slice(2)}.asar`);
    writeFileSync(ruta, Buffer.concat([cabecera, json, Buffer.alloc(relleno)]));
    return ruta;
  }

  it('lista los archivos, también anidados', () => {
    const ruta = asar({
      files: {
        'package.json': { size: 2, offset: '0' },
        node_modules: { files: { 'cross-spawn': { files: { 'index.js': { size: 1 } } } } },
      },
    });
    expect(listarAsar(ruta)).toEqual(['package.json', 'node_modules/cross-spawn/index.js']);
  });

  it('un asar truncado falla', () => {
    const ruta = path.join(carpeta, 'truncado.asar');
    writeFileSync(ruta, Buffer.from([4, 0, 0]));
    expect(() => listarAsar(ruta)).toThrow(/truncado/);
  });
});

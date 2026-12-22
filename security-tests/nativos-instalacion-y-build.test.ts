/**
 * Binarios que no van en la app pero se ejecutan en el equipo de desarrollo o en el CI (ADR 007,
 * docs/seguridad/dependencias.md):
 *
 * - Al instalar: el `.node` de `@electron-internal/extract-zip`, que usa el install.js de Electron. Se
 *   verifica en `setup:native` antes de correr cualquier script permitido.
 * - Al construir: rolldown, Tailwind oxide y Lightning CSS. Se verifican en el CI y en `npm run check`
 *   (`nativos:verificar`) y antes de cada build (apps/desktop), antes de cargar Vite.
 *
 * Se registran solo para win32-x64 y linux-x64 (glibc). En otro destino fallan cerrado. Cada control altera
 * una copia en una carpeta temporal, nunca lo instalado.
 */
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  BINARIOS_DE_BUILD,
  BINARIOS_DE_INSTALACION,
  destinoActual,
  DESTINOS_REGISTRADOS,
  leerRegistro,
  verificarBinariosDeBuild,
  verificarBinariosDeInstalacion,
} from '../scripts/nativos.mjs';

const RAIZ = path.resolve(import.meta.dirname, '..');
const SETUP = path.join(RAIZ, 'scripts/allowed-install-scripts.mjs');
const DESTINO = destinoActual();
const EXTRACT_ZIP = '@electron-internal/extract-zip';

/** Los paquetes de build que se cargan en este destino. */
const PAQUETES_DE_BUILD = Object.values(BINARIOS_DE_BUILD).map((p) => p[DESTINO] ?? '');

let copia: string;
/** Archivos de la copia alterados por un test, con su contenido original, para restaurarlos. */
let alterados: { ruta: string; original: Buffer }[] = [];

const enCopia = (...partes: string[]) => path.join(copia, ...partes);

/** Cambia un byte de un archivo de la copia (se restaura después de cada test). */
function alterar(ruta: string) {
  const original = readFileSync(ruta);
  alterados.push({ ruta, original });
  const cambiado = Buffer.from(original);
  const medio = cambiado.length >> 1;
  cambiado.writeUInt8((cambiado.readUInt8(medio) ^ 0xff) & 0xff, medio);
  writeFileSync(ruta, cambiado);
}

/** Reemplaza un archivo de la copia (se restaura después de cada test). */
function reemplazar(ruta: string, contenido: string) {
  alterados.push({ ruta, original: readFileSync(ruta) });
  writeFileSync(ruta, contenido);
}

/** Un script sobre la copia: el código de salida y todo lo que escribió (stdout y stderr). */
function correr(script: string): { codigo: number | null; salida: string } {
  const resultado = spawnSync(process.execPath, [script, '--raiz', copia], { encoding: 'utf8' });
  return { codigo: resultado.status, salida: `${resultado.stdout}${resultado.stderr}` };
}

beforeAll(() => {
  copia = mkdtempSync(path.join(os.tmpdir(), 'qatlas-nativos-ib-'));
  mkdirSync(enCopia('scripts'));
  cpSync(path.join(RAIZ, 'scripts/nativos-hashes.json'), enCopia('scripts/nativos-hashes.json'));
  cpSync(path.join(RAIZ, 'package-lock.json'), enCopia('package-lock.json'));
  writeFileSync(enCopia('package.json'), '{"name":"copia","private":true}');
  cpSync(path.join(RAIZ, 'node_modules', EXTRACT_ZIP), enCopia('node_modules', EXTRACT_ZIP), {
    recursive: true,
  });
  for (const paquete of PAQUETES_DE_BUILD) {
    cpSync(path.join(RAIZ, 'node_modules', paquete), enCopia('node_modules', paquete), {
      recursive: true,
    });
  }
});

afterEach(() => {
  for (const { ruta, original } of alterados.reverse()) writeFileSync(ruta, original);
  alterados = [];
});

afterAll(() => {
  rmSync(copia, { recursive: true, force: true, maxRetries: 3 });
});

describe('Binarios de instalación: extract-zip antes del install.js de Electron', () => {
  it('el registro tiene solo los dos destinos, y lo instalado coincide', () => {
    expect(DESTINOS_REGISTRADOS).toEqual(['win32-x64', 'linux-x64-gnu']);
    expect(BINARIOS_DE_INSTALACION[EXTRACT_ZIP]).toEqual({
      'win32-x64': 'index.win32-x64-msvc.node',
      'linux-x64-gnu': 'index.linux-x64-gnu.node',
    });
    const registrados = leerRegistro(RAIZ)[EXTRACT_ZIP] as Record<string, Record<string, string>>;
    expect(Object.keys(registrados)).toHaveLength(1);
    expect(Object.keys(Object.values(registrados)[0] ?? {})).toEqual([
      'index.linux-x64-gnu.node',
      'index.win32-x64-msvc.node',
    ]);
    expect(verificarBinariosDeInstalacion(RAIZ, DESTINO)).toEqual([]);
  });

  it('control: con la copia intacta, setup:native verifica y sigue', () => {
    const { codigo, salida } = correr(SETUP);
    expect(salida).toContain('Binarios de instalación verificados');
    // En la copia no hay Electron: se omite, sin correr nada.
    expect(salida).toContain('electron no está instalado; se omite');
    expect(codigo).toBe(0);
  });

  it.each(DESTINOS_REGISTRADOS)(
    'un byte cambiado en el binario de %s frena setup:native antes de correr nada',
    (destino) => {
      const archivo = BINARIOS_DE_INSTALACION[EXTRACT_ZIP]?.[destino] ?? '';
      alterar(enCopia('node_modules', EXTRACT_ZIP, archivo));
      const { codigo, salida } = correr(SETUP);
      expect(codigo).toBe(1);
      expect(salida).toMatch(new RegExp(`${archivo.replace(/\./g, '\\.')} no coincide`));
      expect(salida).toContain('No se corrió ningún script de instalación');
      expect(salida).not.toContain('se omite');
      expect(salida).not.toContain('[setup] electron:');
    },
  );

  it('una versión sin registrar falla, aunque el binario sea el mismo', () => {
    const paquete = enCopia('node_modules', EXTRACT_ZIP, 'package.json');
    const datos = JSON.parse(readFileSync(paquete, 'utf8')) as { version: string };
    reemplazar(paquete, JSON.stringify({ ...datos, version: '9.9.9' }));
    const { codigo, salida } = correr(SETUP);
    expect(codigo).toBe(1);
    expect(salida).toContain(`${EXTRACT_ZIP} 9.9.9: versión no registrada`);
  });

  it('falla cerrado: otro destino, el paquete que falta, o sin lockfile', () => {
    for (const destino of ['linux-x64-musl', 'darwin-arm64', 'win32-arm64']) {
      expect(verificarBinariosDeInstalacion(copia, destino)).toEqual([
        `${EXTRACT_ZIP}: no hay binario registrado para ${destino}`,
      ]);
    }
    const vacia = mkdtempSync(path.join(os.tmpdir(), 'qatlas-nativos-vacia-'));
    try {
      cpSync(path.join(RAIZ, 'package-lock.json'), path.join(vacia, 'package-lock.json'));
      expect(verificarBinariosDeInstalacion(vacia, DESTINO, leerRegistro(RAIZ))).toEqual([
        `${EXTRACT_ZIP}: no está instalado`,
      ]);
      rmSync(path.join(vacia, 'package-lock.json'));
      expect(() => verificarBinariosDeInstalacion(vacia, DESTINO, leerRegistro(RAIZ))).toThrow();
    } finally {
      rmSync(vacia, { recursive: true, force: true });
    }
  });

  it('el destino distingue glibc de musl en Linux', () => {
    expect(destinoActual({ plataforma: 'linux', arquitectura: 'x64', glibc: true })).toBe(
      'linux-x64-gnu',
    );
    expect(destinoActual({ plataforma: 'linux', arquitectura: 'x64', glibc: false })).toBe(
      'linux-x64-musl',
    );
    expect(destinoActual({ plataforma: 'win32', arquitectura: 'x64' })).toBe('win32-x64');
  });

  it('setup:native verifica antes del primer script, y no tiene forma de saltearlo', () => {
    const fuente = readFileSync(SETUP, 'utf8');
    const verifica = fuente.indexOf('verificarBinariosDeInstalacion(raiz, destinoActual())');
    expect(verifica).toBeGreaterThan(0);
    expect(verifica).toBeLessThan(fuente.indexOf('execFileSync(process.execPath'));
    expect(fuente).toContain('process.exit(1)');
    expect(fuente).not.toMatch(/--sin-verificar|SKIP|saltear/i);
  });
});

describe('Binarios de build: rolldown, Tailwind oxide y Lightning CSS', () => {
  const registro = leerRegistro(RAIZ) as Record<string, Record<string, Record<string, string>>>;

  it('están registrados solo para win32-x64 y linux-x64 (glibc), y lo instalado coincide', () => {
    const registrados = Object.values(BINARIOS_DE_BUILD).flatMap((porDestino) => {
      expect(Object.keys(porDestino)).toEqual(DESTINOS_REGISTRADOS);
      return Object.values(porDestino);
    });
    expect(registrados).toHaveLength(6);
    for (const paquete of registrados) {
      const versiones = Object.values(registro[paquete] ?? {});
      expect(versiones, paquete).toHaveLength(1);
      expect(Object.keys(versiones[0] ?? {}), paquete).toHaveLength(1);
    }
    expect(PAQUETES_DE_BUILD.every((p) => p !== '')).toBe(true);
    expect(verificarBinariosDeBuild(RAIZ, DESTINO)).toEqual([]);
    expect(verificarBinariosDeBuild(copia, DESTINO)).toEqual([]);
  });

  it.each(Object.keys(BINARIOS_DE_BUILD))('%s: un byte cambiado en su binario falla', (familia) => {
    const paquete = BINARIOS_DE_BUILD[familia]?.[DESTINO] ?? '';
    const [archivo] = Object.keys(Object.values(registro[paquete] ?? {})[0] ?? {});
    alterar(enCopia('node_modules', paquete, archivo ?? ''));
    expect(verificarBinariosDeBuild(copia, DESTINO)).toEqual([
      expect.stringMatching(
        new RegExp(`^${paquete} .*: ${archivo ?? ''} no coincide con el hash registrado$`),
      ),
    ]);
  });

  it('una actualización sin hash registrado falla, aunque el binario sea el mismo', () => {
    const paquete = PAQUETES_DE_BUILD[0] ?? '';
    const archivo = enCopia('node_modules', paquete, 'package.json');
    const datos = JSON.parse(readFileSync(archivo, 'utf8')) as { version: string };
    reemplazar(archivo, JSON.stringify({ ...datos, version: '99.0.0' }));
    expect(verificarBinariosDeBuild(copia, DESTINO)).toEqual([
      `${paquete} 99.0.0: versión no registrada en scripts/nativos-hashes.json`,
    ]);
  });

  it('un binario de más en el paquete falla', () => {
    const paquete = PAQUETES_DE_BUILD[1] ?? '';
    const extra = enCopia('node_modules', paquete, 'extra.node');
    writeFileSync(extra, 'x');
    try {
      expect(verificarBinariosDeBuild(copia, DESTINO)).toEqual([
        expect.stringContaining(`${paquete} `) as string,
      ]);
      expect(verificarBinariosDeBuild(copia, DESTINO)[0]).toContain(
        'extra.node no está en el registro',
      );
    } finally {
      rmSync(extra);
    }
  });

  it('falla cerrado en otro destino: sin hash registrado, nada se acepta', () => {
    for (const destino of ['linux-x64-musl', 'darwin-arm64', 'win32-arm64']) {
      expect(verificarBinariosDeBuild(copia, destino)).toEqual(
        Object.keys(BINARIOS_DE_BUILD).map(
          (familia) => `${familia}: no hay binario registrado para ${destino}`,
        ),
      );
    }
  });

  it('el build verifica antes de cargar Vite, y el CI y check corren la verificación', () => {
    const escritorio = JSON.parse(
      readFileSync(path.join(RAIZ, 'apps/desktop/package.json'), 'utf8'),
    ) as { scripts: Record<string, string> };
    // Los avisos de terceros (D11) se arman después del build, con lo que quedó en los bundles.
    expect(escritorio.scripts['build']).toBe(
      'node ../../scripts/verificar-nativos.mjs && electron-vite build && node ../../scripts/avisos-de-terceros.mjs',
    );
    const raiz = JSON.parse(readFileSync(path.join(RAIZ, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(raiz.scripts['build']).toBe('npm run build -w @qatlas/desktop');
    expect(raiz.scripts['check']).toMatch(/^npm run format:check && npm run nativos:verificar && /);
    const verificar = readFileSync(path.join(RAIZ, 'scripts/verificar-nativos.mjs'), 'utf8');
    expect(verificar).toContain('verificarBinariosDeBuild(raiz, destino)');
    expect(verificar).toContain('verificarBinariosDeInstalacion(raiz, destino)');
    const ci = readFileSync(path.join(RAIZ, '.github/workflows/ci.yml'), 'utf8');
    // En el job de calidad, antes de lint y tests (que cargan Vite).
    expect(ci.indexOf('run: npm run nativos:verificar')).toBeGreaterThan(0);
    expect(ci.indexOf('run: npm run nativos:verificar')).toBeLessThan(
      ci.indexOf('run: npm run lint'),
    );
    const e2e = readFileSync(path.join(RAIZ, '.github/actions/preparar-e2e/action.yml'), 'utf8');
    expect(e2e).toContain('- run: npm run build');
  });
});

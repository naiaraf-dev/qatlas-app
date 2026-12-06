/**
 * Binarios que no van en la app pero se ejecutan en el equipo de desarrollo o en el CI (ADR 007,
 * docs/seguridad/dependencias.md):
 *
 * - Al instalar: el `.node` de `@electron-internal/extract-zip`, que usa el install.js de Electron. Se
 *   verifica en `setup:native` antes de correr cualquier script permitido.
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
  BINARIOS_DE_INSTALACION,
  destinoActual,
  DESTINOS_REGISTRADOS,
  leerRegistro,
  verificarBinariosDeInstalacion,
} from '../scripts/nativos.mjs';

const RAIZ = path.resolve(import.meta.dirname, '..');
const SETUP = path.join(RAIZ, 'scripts/allowed-install-scripts.mjs');
const DESTINO = destinoActual();
const EXTRACT_ZIP = '@electron-internal/extract-zip';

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

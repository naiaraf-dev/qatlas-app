/**
 * La ruta de Electron de desarrollo sale solo de `rutaElectron` (scripts/ruta-electron.mjs): lee `path.txt` sin
 * pasar por `node_modules/electron/index.js`, que baja Electron si falta, salteando la verificación de
 * `setup:native`. Si falta el binario, falla con «corré npm run setup:native» y no descarga nada.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  MENSAJE_FALTA_ELECTRON,
  pideLaRutaDeElectron,
  rutaElectron,
} from '../scripts/ruta-electron.mjs';

const RAIZ = path.resolve(import.meta.dirname, '..');

/**
 * Archivos que corren dentro de Electron, donde `require('electron')` devuelve la API y no la ruta: no
 * pueden bajar nada.
 */
const CORREN_EN_ELECTRON: ReadonlyArray<{ patron: RegExp; motivo: string }> = [
  {
    patron: /^apps\/desktop\/src\//,
    motivo: 'la app: proceso principal, preload y procesos de utilidad',
  },
  { patron: /^e2e\/fixtures\/sonda-utility\.cjs$/, motivo: 'corre en un utilityProcess de la app' },
  { patron: /^scripts\/medir-en-electron\.mjs$/, motivo: 'se lanza con el binario de Electron' },
];

function archivosDeCodigo(): string[] {
  const resultado = spawnSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
    {
      cwd: RAIZ,
      encoding: 'utf8',
    },
  );
  if (resultado.status !== 0) throw new Error('no se pudo listar los archivos del repositorio');
  return resultado.stdout
    .split('\0')
    .filter((archivo) => /\.(?:[cm]?[jt]sx?|mts|cts)$/.test(archivo));
}

let temporales: string[] = [];
afterEach(() => {
  for (const carpeta of temporales) rmSync(carpeta, { recursive: true, force: true });
  temporales = [];
});

function paqueteFalso(pathTxt: string | null, binario: string | null): string {
  const carpeta = mkdtempSync(path.join(os.tmpdir(), 'qatlas-ruta-electron-'));
  temporales.push(carpeta);
  // Un index.js que dejaría una marca si alguien lo cargara: rutaElectron no lo carga.
  writeFileSync(
    path.join(carpeta, 'index.js'),
    "require('fs').writeFileSync(require('path').join(__dirname, 'descargado'), '');",
  );
  if (pathTxt !== null) writeFileSync(path.join(carpeta, 'path.txt'), pathTxt);
  if (binario !== null) {
    mkdirSync(path.join(carpeta, 'dist'), { recursive: true });
    writeFileSync(path.join(carpeta, 'dist', binario), '');
  }
  return carpeta;
}

describe('rutaElectron', () => {
  it('devuelve el binario instalado por setup:native', () => {
    const ruta = rutaElectron();
    expect(path.basename(ruta)).toBe(process.platform === 'win32' ? 'electron.exe' : 'electron');
    const relativa = path.relative(path.join(RAIZ, 'node_modules', 'electron', 'dist'), ruta);
    expect(relativa.startsWith('..')).toBe(false);
  });

  it('con el binario presente, lo devuelve sin cargar index.js', () => {
    const carpeta = paqueteFalso('electron.exe', 'electron.exe');
    expect(rutaElectron(carpeta)).toBe(path.join(carpeta, 'dist', 'electron.exe'));
    expect(readdirSync(carpeta)).not.toContain('descargado');
  });

  it('sin el binario, falla con el comando de setup:native y no descarga nada', () => {
    const carpeta = paqueteFalso('electron.exe', null);
    const antes = readdirSync(carpeta).sort();
    expect(() => rutaElectron(carpeta)).toThrow(MENSAJE_FALTA_ELECTRON);
    expect(readdirSync(carpeta).sort()).toEqual(antes);
  });

  it('sin path.txt, falla igual', () => {
    expect(() => rutaElectron(paqueteFalso(null, 'electron.exe'))).toThrow(MENSAJE_FALTA_ELECTRON);
  });

  it('un path.txt que sale de dist o es absoluto falla', () => {
    for (const valor of [
      '../electron.exe',
      'dist/../../x.exe',
      '/usr/bin/electron',
      'C:\\x\\electron.exe',
      '',
    ]) {
      expect(() => rutaElectron(paqueteFalso(valor, 'electron.exe')), valor).toThrow();
    }
  });

  it('ignora ELECTRON_OVERRIDE_DIST_PATH', () => {
    const anterior = process.env.ELECTRON_OVERRIDE_DIST_PATH;
    const otra = paqueteFalso('electron.exe', 'electron.exe');
    try {
      process.env.ELECTRON_OVERRIDE_DIST_PATH = path.join(otra, 'dist');
      const carpeta = paqueteFalso('electron.exe', 'electron.exe');
      expect(rutaElectron(carpeta)).toBe(path.join(carpeta, 'dist', 'electron.exe'));
    } finally {
      if (anterior === undefined) delete process.env.ELECTRON_OVERRIDE_DIST_PATH;
      else process.env.ELECTRON_OVERRIDE_DIST_PATH = anterior;
    }
  });
});

describe('nadie pide la ruta de Electron por su index.js', () => {
  it('detecta cada forma (control)', () => {
    for (const texto of [
      "const e = require('electron');",
      'const e = require("electron");',
      "electron = requerir('electron') as string;",
      "const e = require('electron/index.js');",
      "import electron from 'electron';",
      "import * as electron from 'electron';",
      "const e = await import('electron');",
    ]) {
      expect(pideLaRutaDeElectron(texto), texto).toBe(true);
    }
    for (const texto of [
      "import { app } from 'electron';",
      "import type { BrowserWindow } from 'electron';",
      "const x = require('electron-builder');",
      "requerir('electron/package.json')",
    ]) {
      expect(pideLaRutaDeElectron(texto), texto).toBe(false);
    }
  });

  it('ningún archivo fuera de Electron usa require("electron") para la ruta', () => {
    const archivos = archivosDeCodigo();
    expect(archivos.length).toBeGreaterThan(100);
    const encontrados = archivos.filter(
      (archivo) =>
        !CORREN_EN_ELECTRON.some(({ patron }) => patron.test(archivo)) &&
        archivo !== 'security-tests/ruta-electron.test.ts' &&
        pideLaRutaDeElectron(readFileSync(path.join(RAIZ, archivo), 'utf8')),
    );
    expect(encontrados, 'usá rutaElectron() de scripts/ruta-electron.mjs').toEqual([]);
  });

  it('las excepciones existen y tienen su motivo', () => {
    const archivos = archivosDeCodigo();
    for (const { patron, motivo } of CORREN_EN_ELECTRON) {
      expect(
        archivos.some((archivo) => patron.test(archivo)),
        String(patron),
      ).toBe(true);
      expect(motivo.length).toBeGreaterThan(10);
    }
  });
});

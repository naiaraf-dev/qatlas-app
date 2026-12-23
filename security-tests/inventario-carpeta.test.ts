/**
 * Controles de lo que usan `runner-busqueda-de-ejecutables` y TS-01 para comprobar que la carpeta del navegador
 * queda igual después de usarlo (y que no queda un log de Chromium fuera del perfil): sobre una carpeta de
 * prueba, un archivo de más, uno de menos y uno cambiado se detectan, y cambian el hash que verifica
 * `navegador:verificar`.
 */
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  diferencias,
  hashDeCarpeta,
  inventarioDeCarpeta,
  logsDeChromium,
} from '../scripts/inventario-carpeta.mjs';

let carpeta = '';

beforeEach(() => {
  carpeta = mkdtempSync(path.join(os.tmpdir(), 'qatlas-inventario-'));
  mkdirSync(path.join(carpeta, 'chrome-win64', 'locales'), { recursive: true });
  writeFileSync(path.join(carpeta, 'chrome-win64', 'chrome.exe'), 'ejecutable de prueba');
  writeFileSync(path.join(carpeta, 'chrome-win64', 'locales', 'es.pak'), 'textos');
  writeFileSync(path.join(carpeta, 'INSTALLATION_COMPLETE'), '');
});

afterEach(() => {
  rmSync(carpeta, { recursive: true, force: true });
});

describe('La carpeta del navegador, antes y después', () => {
  it('sin cambios: ninguna diferencia y el mismo hash', async () => {
    const antes = await inventarioDeCarpeta(carpeta);
    expect(diferencias(antes, await inventarioDeCarpeta(carpeta))).toEqual({
      nuevos: [],
      faltan: [],
      cambiados: [],
    });
    expect(await hashDeCarpeta(carpeta)).toBe(await hashDeCarpeta(carpeta));
  });

  it('control: un debug.log de más se detecta, por su nombre relativo, y cambia el hash', async () => {
    const antes = await inventarioDeCarpeta(carpeta);
    const hashAntes = await hashDeCarpeta(carpeta);
    writeFileSync(path.join(carpeta, 'chrome-win64', 'debug.log'), 'registro de prueba');
    expect(diferencias(antes, await inventarioDeCarpeta(carpeta))).toEqual({
      nuevos: ['chrome-win64/debug.log'],
      faltan: [],
      cambiados: [],
    });
    expect(await hashDeCarpeta(carpeta)).not.toBe(hashAntes);
  });

  it('control: un archivo de menos y uno cambiado se detectan', async () => {
    const antes = await inventarioDeCarpeta(carpeta);
    unlinkSync(path.join(carpeta, 'chrome-win64', 'locales', 'es.pak'));
    writeFileSync(path.join(carpeta, 'chrome-win64', 'chrome.exe'), 'otro contenido');
    expect(diferencias(antes, await inventarioDeCarpeta(carpeta))).toEqual({
      nuevos: [],
      faltan: ['chrome-win64/locales/es.pak'],
      cambiados: ['chrome-win64/chrome.exe'],
    });
  });

  it('los marcadores de Playwright no cuentan (cambian en cada equipo)', async () => {
    const antes = await inventarioDeCarpeta(carpeta);
    writeFileSync(path.join(carpeta, 'INSTALLATION_COMPLETE'), 'otro');
    expect(diferencias(antes, await inventarioDeCarpeta(carpeta)).cambiados).toEqual([]);
  });
});

describe('Los logs de Chromium debajo de una carpeta', () => {
  it('control: encuentra debug.log y chrome_debug.log a cualquier profundidad', () => {
    writeFileSync(path.join(carpeta, 'chrome-win64', 'debug.log'), '');
    mkdirSync(path.join(carpeta, 'datos', 'perfiles', 'a'), { recursive: true });
    writeFileSync(path.join(carpeta, 'datos', 'perfiles', 'a', 'chrome_debug.log'), '');
    expect(logsDeChromium(carpeta)).toEqual([
      'chrome-win64/debug.log',
      'datos/perfiles/a/chrome_debug.log',
    ]);
  });

  it('no confunde otros logs (los técnicos de la app)', () => {
    mkdirSync(path.join(carpeta, 'datos', 'logs'), { recursive: true });
    writeFileSync(path.join(carpeta, 'datos', 'logs', 'qatlas.log'), '');
    writeFileSync(path.join(carpeta, 'mi-debug.log'), '');
    expect(logsDeChromium(carpeta)).toEqual([]);
  });
});

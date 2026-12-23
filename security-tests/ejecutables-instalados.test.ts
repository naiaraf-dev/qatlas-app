/**
 * La lista de `.exe`, `.dll` y `.node` de lo instalado (scripts/ejecutables-instalados.json): la prueba
 * «contenido» de probar-instalado.mjs la compara con la carpeta instalada en el CI de Windows. Un archivo de
 * más o de menos falla. La lista solo se cambia con el consentimiento de la autora (CLAUDE.md).
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  EJECUTABLES_ESPERADOS,
  listarEjecutables,
  problemasDeEjecutables,
  problemasDeNativosDeLaLista,
} from '../scripts/probar-instalado.mjs';

const RAIZ = path.resolve(import.meta.dirname, '..');
const esperados = (): string[] =>
  (JSON.parse(readFileSync(EJECUTABLES_ESPERADOS, 'utf8')) as { archivos: string[] }).archivos;

const carpetas: string[] = [];
afterEach(() => {
  for (const carpeta of carpetas.splice(0)) rmSync(carpeta, { recursive: true, force: true });
});

/** Una carpeta instalada de mentira con esos archivos (vacíos) y un par que no son ejecutables. */
function instalada(archivos: string[]): string {
  const carpeta = mkdtempSync(path.join(os.tmpdir(), 'qatlas-instalada-'));
  carpetas.push(carpeta);
  for (const archivo of [...archivos, 'resources/app.asar', 'LICENSES.chromium.html']) {
    const ruta = path.join(carpeta, ...archivo.split('/'));
    mkdirSync(path.dirname(ruta), { recursive: true });
    writeFileSync(ruta, '');
  }
  return carpeta;
}

describe('Lista de ejecutables de lo instalado', () => {
  it('la lista está ordenada, sin repetidos, con QAtlas_wer.dll y sin electron_wer.dll', () => {
    const lista = esperados();
    expect(lista).toEqual([...new Set(lista)].sort());
    expect(lista).toContain('QAtlas_wer.dll');
    expect(lista).not.toContain('electron_wer.dll');
    expect(lista).toContain('Uninstall QAtlas.exe');
  });

  it('el Chromium de la lista es el único registrado (ADR 020)', () => {
    const registradas = Object.keys(
      JSON.parse(readFileSync(path.join(RAIZ, 'scripts/navegador-hashes.json'), 'utf8')) as object,
    );
    const enLaLista = new Set(
      esperados()
        .map((a) => /^resources\/navegadores\/(chromium-\d+)\//.exec(a)?.[1])
        .filter(Boolean),
    );
    expect([...enLaLista]).toEqual(registradas);
  });

  it('los .node de la lista son los compilados de nativos-compilados.json, en build/Release (ADR 007)', () => {
    const registro = JSON.parse(
      readFileSync(path.join(RAIZ, 'scripts/nativos-compilados.json'), 'utf8'),
    ) as { compilados: Record<string, unknown> };
    expect(problemasDeNativosDeLaLista(esperados(), Object.keys(registro.compilados))).toEqual([]);
  });

  it('control: con los precompilados de prebuilds/ en vez de los compilados, falla', () => {
    const conPrecompilados = esperados()
      .filter((a) => !a.endsWith('.node'))
      .concat([
        'resources/app.asar.unpacked/node_modules/argon2/prebuilds/win32-x64/argon2.glibc.node',
        'resources/app.asar.unpacked/node_modules/better-sqlite3-multiple-ciphers/prebuilds/win32-x64.node',
      ]);
    const problemas = problemasDeNativosDeLaLista(conPrecompilados, [
      'argon2',
      'better-sqlite3-multiple-ciphers',
    ]);
    expect(problemas).toHaveLength(4);
    expect(problemas[0]).toBe(
      'falta en la lista: resources/app.asar.unpacked/node_modules/argon2/build/Release/argon2.node',
    );
    expect(problemasDeNativosDeLaLista(esperados(), [])).toHaveLength(1);
  });

  it('una carpeta con exactamente la lista pasa, y solo se cuentan .exe, .dll y .node', () => {
    const carpeta = instalada(esperados());
    expect(listarEjecutables(carpeta)).toEqual(esperados());
    expect(problemasDeEjecutables(listarEjecutables(carpeta), esperados())).toEqual([]);
  });

  it('control: un ejecutable de más falla', () => {
    const carpeta = instalada([...esperados(), 'resources/otro.dll']);
    expect(problemasDeEjecutables(listarEjecutables(carpeta), esperados())).toEqual([
      'ejecutable no esperado: resources/otro.dll',
    ]);
  });

  it('control: uno de menos falla', () => {
    const carpeta = instalada(esperados().filter((a) => a !== 'QAtlas_wer.dll'));
    expect(problemasDeEjecutables(listarEjecutables(carpeta), esperados())).toEqual([
      'falta un ejecutable: QAtlas_wer.dll',
    ]);
  });

  it('control: el nombre viejo del ayudante de errores falla por los dos lados', () => {
    const carpeta = instalada([
      ...esperados().filter((a) => a !== 'QAtlas_wer.dll'),
      'electron_wer.dll',
    ]);
    expect(problemasDeEjecutables(listarEjecutables(carpeta), esperados())).toEqual([
      'falta un ejecutable: QAtlas_wer.dll',
      'ejecutable no esperado: electron_wer.dll',
    ]);
  });

  it('una lista esperada vacía o mal formada nunca aprueba', () => {
    expect(problemasDeEjecutables([], [])).toHaveLength(1);
    expect(problemasDeEjecutables(['QAtlas.exe'], undefined)).toHaveLength(1);
    expect(problemasDeEjecutables(['QAtlas.exe'], [1])).toHaveLength(1);
  });

  it('la prueba «contenido» usa la lista', () => {
    const fuente = readFileSync(path.join(RAIZ, 'scripts/probar-instalado.mjs'), 'utf8');
    const contenido = fuente.slice(fuente.indexOf("prueba: 'contenido'"));
    expect(contenido.slice(0, 400)).toContain('problemasDeEjecutables(');
  });
});

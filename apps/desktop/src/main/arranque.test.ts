/**
 * La línea de tiempo del arranque (arranque.ts): cada fase deja una línea con su nombre y los milisegundos, y nada
 * más. Así no puede llevar una ruta ni un dato, aunque salga en el log público del CI.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FASES_DE_ARRANQUE, marcarArranque, type FaseDeArranque } from './arranque';
import { iniciarRegistro } from './registro';

let carpeta = '';

beforeEach(() => {
  carpeta = mkdtempSync(path.join(os.tmpdir(), 'qatlas-arranque-'));
  iniciarRegistro({ carpeta, consola: false });
});

afterEach(() => {
  rmSync(carpeta, { recursive: true, force: true });
});

const lineas = () =>
  readFileSync(path.join(carpeta, 'qatlas.log'), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as Record<string, unknown>);

describe('La línea de tiempo del arranque', () => {
  it('cada fase deja su evento con los milisegundos, redondeados, y ningún otro campo', () => {
    let ms = 100.4;
    for (const fase of FASES_DE_ARRANQUE) {
      expect(marcarArranque(fase, () => (ms += 1000))).toBe(true);
    }
    const escritas = lineas();
    expect(escritas.map((l) => l.evento)).toEqual(FASES_DE_ARRANQUE.map((f) => `arranque.${f}`));
    for (const linea of escritas) {
      expect(Object.keys(linea).sort()).toEqual(['evento', 'ms', 't']);
      expect(Number.isInteger(linea.ms)).toBe(true);
    }
  });

  it('control: una fase que no está en la lista no se registra', () => {
    expect(marcarArranque('C:\\Users\\ana' as FaseDeArranque, () => 1)).toBe(false);
    expect(() => readFileSync(path.join(carpeta, 'qatlas.log'), 'utf8')).toThrow();
  });

  it('el proceso principal marca cada fase, en orden', () => {
    const fuente = readFileSync(path.join(import.meta.dirname, 'index.ts'), 'utf8');
    const posiciones = FASES_DE_ARRANQUE.map((fase) => fuente.indexOf(`marcarArranque('${fase}')`));
    expect(posiciones.every((p) => p > 0)).toBe(true);
    expect([...posiciones].sort((a, b) => a - b)).toEqual(posiciones);
  });
});

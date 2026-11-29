/**
 * `npm run test:e2e:area`: las áreas van separadas por coma, igual en Windows y en Linux. Con `|`, en Windows
 * cmd la tomaba como tubería y corría solo el smoke sin avisar.
 */
import { describe, expect, it } from 'vitest';
import { archivosDeLasAreas } from '../scripts/e2e-area.mjs';

const NOMBRES = [
  'regresiones.e2e.ts',
  'smoke.e2e.ts',
  'escaneo.e2e.ts',
  'escaneo-oraculo.e2e.ts',
  'componentes.e2e.ts',
  'barra-lateral.e2e.ts',
  'controles.ts',
];

describe('test:e2e:area', () => {
  it('varias áreas por coma, sin repetir y siempre con el smoke', () => {
    expect(archivosDeLasAreas('regresiones,smoke', NOMBRES)).toEqual({
      archivos: ['e2e/regresiones.e2e.ts$', 'e2e/smoke.e2e.ts$'],
      sinCoincidencia: [],
    });
    expect(archivosDeLasAreas(' componentes , barra-lateral ', NOMBRES).archivos).toEqual([
      'e2e/componentes.e2e.ts$',
      'e2e/barra-lateral.e2e.ts$',
      'e2e/smoke.e2e.ts$',
    ]);
  });

  it('un área elige todos los archivos que coinciden; los que no son E2E no cuentan', () => {
    expect(archivosDeLasAreas('escaneo', NOMBRES).archivos).toEqual([
      'e2e/escaneo.e2e.ts$',
      'e2e/escaneo-oraculo.e2e.ts$',
      'e2e/smoke.e2e.ts$',
    ]);
    expect(archivosDeLasAreas('controles', NOMBRES).sinCoincidencia).toEqual(['controles']);
  });

  it('un área mal escrita o vacía es un error, no un smoke en silencio', () => {
    expect(archivosDeLasAreas('regresiones,regresionez', NOMBRES).sinCoincidencia).toEqual([
      'regresionez',
    ]);
    expect(archivosDeLasAreas('', NOMBRES).sinCoincidencia).toEqual(['(vacío)']);
  });
});

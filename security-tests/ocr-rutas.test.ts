/**
 * Rutas en lo que lee el OCR (e2e/ocr-texto.ts, ADR 052): el GIF del README no puede mostrar una ruta de la
 * máquina ni del runner. Una ruta corta, normalizada sin separadores y con tolerancia de 2, se parecía a
 * cualquier texto: «Tienda Demo» se marcaba como la carpeta temporal del runner. Ahora una ruta corta se
 * compara conservando sus separadores; una larga, como antes y además con ellos.
 *
 * Rutas inventadas, con la misma forma que la del falso positivo.
 */
import { describe, expect, it } from 'vitest';
import { contiene, esRutaCorta, LARGO_RUTA_CORTA, normalizar } from '../e2e/ocr-texto';

/** La comparación de antes: sin separadores, que `normalizar` descarta. */
const deAntes = (leido: string, ruta: string) => contiene(leido, ruta.replace(/[\\/|:;]/g, ' '));

const CORTA = 'E:\\x\\_demo';
const CORTA_CON_BARRAS = 'E:/x/_demo';
const LARGA = 'C:\\Users\\ana\\AppData\\Local\\QAtlas';

/** La ruta como la leería el OCR, con cada barra cambiada por `por`. */
const leidaCon = (ruta: string, por: string) => ruta.replace(/[\\/]/g, por);

describe('OCR: rutas cortas y largas', () => {
  it('el corte: la ruta corta queda debajo y la larga encima', () => {
    expect(normalizar(CORTA).length).toBeLessThan(LARGO_RUTA_CORTA);
    expect(esRutaCorta(CORTA)).toBe(true);
    expect(normalizar(LARGA).length).toBeGreaterThanOrEqual(LARGO_RUTA_CORTA);
    expect(esRutaCorta(LARGA)).toBe(false);
    // Un valor sin separadores nunca es una ruta corta: se compara como siempre.
    expect(esRutaCorta('ana')).toBe(false);
  });

  it('«Tienda Demo» ya no se marca como una ruta corta (control: con la comparación de antes, sí)', () => {
    for (const texto of ['Tienda Demo', 'Proyectos Tienda Demo Lanzar ejecución']) {
      expect(deAntes(texto, CORTA)).toBe(true);
      expect(contiene(texto, CORTA)).toBe(false);
    }
  });

  it('control: una ruta corta se sigue encontrando, con las barras mal leídas (\\ como |, l o 1; / como l)', () => {
    for (const por of ['\\', '|', 'l', '1', 'I']) {
      expect(contiene(`carpeta ${leidaCon(CORTA, por)}\\qatlas-smoke`, CORTA), por).toBe(true);
    }
    expect(contiene(`en ${leidaCon(CORTA_CON_BARRAS, 'l')}`, CORTA_CON_BARRAS)).toBe(true);
    // La misma carpeta con la otra barra (Windows acepta las dos).
    expect(contiene(`en ${CORTA_CON_BARRAS}`, CORTA)).toBe(true);
    // Y con dos letras mal leídas además (la m como rn, la o como 0).
    expect(contiene('E:\\x\\_dern0', CORTA)).toBe(true);
    // Sin un separador (el OCR lo saltea): un carácter de menos, dentro de la tolerancia.
    expect(contiene('E:x\\_demo', CORTA)).toBe(true);
  });

  it('control: una ruta larga se sigue encontrando, con las barras mal leídas (\\ como |, l o 1; / como l)', () => {
    for (const por of ['\\', '/', '|', 'l', '1', 'I']) {
      expect(contiene(`Datos en ${leidaCon(LARGA, por)}`, LARGA), por).toBe(true);
    }
    // Con dos letras mal leídas además.
    expect(contiene('C:\\Users\\ana\\AppData\\Lcal\\QAt1as', LARGA)).toBe(true);
    // La comparación de antes la encontraba con | o la barra (se descartan), pero no con l ni 1: un carácter de
    // más por barra. La nueva no encuentra menos que la de antes.
    expect(deAntes(leidaCon(LARGA, '|'), LARGA)).toBe(true);
    expect(deAntes(leidaCon(LARGA, 'l'), LARGA)).toBe(false);
  });

  it('lo que no es una ruta se compara como siempre', () => {
    expect(contiene('Bienvenida, ana', 'ana')).toBe(true);
    expect(contiene('CANAR10-TS01-482915', 'CANARIO-TS01-482915')).toBe(true);
    expect(contiene('nada que ver', LARGA)).toBe(false);
  });
});

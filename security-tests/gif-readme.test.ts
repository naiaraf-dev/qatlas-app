/**
 * El GIF del README (D13): la elección de cuadros, la conversión de colores y el armado sin metadatos
 * (`scripts/gif-readme.mjs`). El recorrido que lo usa corre en el CI (`readme-gif.yml`).
 */
import { describe, expect, it } from 'vitest';
import {
  armarGif,
  bgraARgba,
  elegirCuadros,
  RITMO_MS,
  unirIguales,
} from '../scripts/gif-readme.mjs';
import { bloquesGif, metadatosDe } from '../scripts/metadatos-imagenes.mjs';

const color = (r: number, g: number, b: number, pixeles = 4) => {
  const datos = Buffer.alloc(pixeles * 4);
  for (let p = 0; p < datos.length; p += 4) datos.set([r, g, b, 255], p);
  return datos;
};

describe('Cuadros del recorrido', () => {
  // Una fase de 1 s a velocidad real, una espera de 60 s y otra fase de 1 s.
  const capturas = [
    ...Array.from({ length: 4 }, (_, i) => ({ t: i * 250, fase: 'lanzar' })),
    ...Array.from({ length: 30 }, (_, i) => ({ t: 1000 + i * 2000, fase: 'espera' })),
    ...Array.from({ length: 4 }, (_, i) => ({ t: 61_000 + i * 250, fase: 'resultado' })),
  ];

  it('a velocidad real, salvo la fase comprimida, que dura lo pedido', () => {
    const elegidos = elegirCuadros(capturas, { espera: 3000 });
    const deFase = (fase: string) =>
      elegidos.filter((e) => capturas[e.indice]?.fase === fase).length * RITMO_MS;
    expect(deFase('lanzar')).toBe(1000);
    expect(deFase('espera')).toBe(3000);
    // La última fase va hasta su última captura, más un cuadro: 750 + 125 ms.
    expect(deFase('resultado')).toBe(875);
  });

  it('nunca muestra una captura antes de que existiera, y avanza en orden', () => {
    const elegidos = elegirCuadros(capturas, { espera: 3000 });
    for (let i = 1; i < elegidos.length; i++) {
      expect(elegidos[i]?.indice).toBeGreaterThanOrEqual(elegidos[i - 1]?.indice ?? 0);
    }
    // La espera recorre toda la fase: empieza en su primera captura y llega cerca de la última.
    const espera = elegidos.filter((e) => capturas[e.indice]?.fase === 'espera');
    expect(espera[0]?.indice).toBe(4);
    expect(espera.at(-1)?.indice).toBeGreaterThan(4 + 25);
  });

  it('una fase más corta que su objetivo no se estira', () => {
    const elegidos = elegirCuadros(capturas, { lanzar: 60_000 });
    expect(elegidos.filter((e) => capturas[e.indice]?.fase === 'lanzar')).toHaveLength(8);
  });
});

describe('Armado del GIF', () => {
  it('BGRA pasa a RGBA sin tocar el original', () => {
    const bgra = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]);
    expect([...bgraARgba(bgra)]).toEqual([3, 2, 1, 4, 7, 6, 5, 8]);
    expect([...bgra]).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('une los cuadros iguales seguidos, sumando la demora, y no los que vuelven después', () => {
    const rojo = color(255, 0, 0);
    const azul = color(0, 0, 255);
    const unidos = unirIguales([
      { rgba: rojo, demoraMs: 125 },
      { rgba: Buffer.from(rojo), demoraMs: 125 },
      { rgba: azul, demoraMs: 125 },
      { rgba: rojo, demoraMs: 125 },
    ]);
    expect(unidos.map((c) => c.demoraMs)).toEqual([250, 125, 125]);
  });

  it('el GIF tiene un cuadro por imagen distinta, el bucle y ningún metadato', () => {
    const gif = armarGif({
      ancho: 2,
      alto: 2,
      cuadros: [
        { rgba: color(255, 0, 0), demoraMs: 125 },
        { rgba: color(255, 0, 0), demoraMs: 125 },
        { rgba: color(0, 0, 255), demoraMs: 125 },
      ],
    });
    expect(gif.toString('latin1', 0, 6)).toBe('GIF89a');
    const { bloques, problemas } = bloquesGif(gif);
    expect(problemas).toEqual([]);
    expect(bloques.filter((b) => b.tipo === 'imagen')).toHaveLength(2);
    expect(metadatosDe(gif, '.gif')).toEqual([]);
  });

  it('falla con un cuadro de otro tamaño o sin cuadros', () => {
    expect(() =>
      armarGif({ ancho: 2, alto: 2, cuadros: [{ rgba: color(0, 0, 0, 3), demoraMs: 125 }] }),
    ).toThrow(/tamaño/);
    expect(() => armarGif({ ancho: 2, alto: 2, cuadros: [] })).toThrow(/sin cuadros/);
  });
});

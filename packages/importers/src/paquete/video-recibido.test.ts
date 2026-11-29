/**
 * Los videos de un paquete recibido (ADR 050): cada fotograma vuelto a codificar, como mucho 600 por paquete,
 * y un fotograma roto como hueco. Fotogramas chicos y armados acá: la medición del tiempo, con fotogramas
 * reales, está en `e2e/paquetes.e2e.ts`.
 */
import jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';
import { CABECERA_VIDEO, indexarVideo, registroFotograma } from '../formatos/video';
import {
  elegirFotogramas,
  MAXIMO_FOTOGRAMAS_PAQUETE,
  recodificarFotograma,
  recodificarVideo,
  repartirPresupuesto,
} from './video-recibido';

const COMENTARIO = Buffer.from(['QATLAS', 'COMENTARIO', 'ORIGINAL', '7731'].join('-'), 'latin1');

/** Un JPEG chico, con un comentario (marcador COM) que un fotograma vuelto a codificar ya no trae. */
function fotograma(semilla: number, ancho = 16, alto = 16): Buffer {
  const datos = Buffer.alloc(ancho * alto * 4);
  for (let i = 0; i < datos.length; i++) datos[i] = (i * 7 + semilla * 13) % 256;
  const codificado = Buffer.from(jpeg.encode({ width: ancho, height: alto, data: datos }, 70).data);
  const largo = Buffer.alloc(2);
  largo.writeUInt16BE(COMENTARIO.length + 2);
  // Después del SOI (2 bytes): FF FE, largo, comentario.
  return Buffer.concat([
    codificado.subarray(0, 2),
    Buffer.from([0xff, 0xfe]),
    largo,
    COMENTARIO,
    codificado.subarray(2),
  ]);
}

/** Firma JPEG correcta, contenido roto. */
const ROTO = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 0x5a)]);

const video = (fotogramas: Buffer[]) =>
  Buffer.concat([CABECERA_VIDEO, ...fotogramas.map((f, i) => registroFotograma(i * 100, f))]);

describe('Elegir los fotogramas, por el índice', () => {
  it('si entran, todos; si no, el primero, el último y el resto parejo', () => {
    expect(elegirFotogramas(10, 600)).toEqual(Array.from({ length: 10 }, (_, i) => i));
    const elegidos = elegirFotogramas(1000, 600);
    expect(elegidos).toHaveLength(600);
    expect(elegidos[0]).toBe(0);
    expect(elegidos.at(-1)).toBe(999);
    expect(new Set(elegidos).size).toBe(600);
    // Parejo: ningún salto es más grande que el doble del promedio.
    const saltos = elegidos.slice(1).map((v, i) => v - (elegidos[i] ?? 0));
    expect(Math.max(...saltos)).toBeLessThanOrEqual(Math.ceil((2 * 999) / 599));
  });

  it('el máximo se reparte entre los videos del paquete, en proporción', () => {
    expect(repartirPresupuesto([100, 200])).toEqual([100, 200]);
    const repartido = repartirPresupuesto([900, 300]);
    expect(repartido.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(MAXIMO_FOTOGRAMAS_PAQUETE);
    expect(repartido).toEqual([450, 150]);
  });
});

// jpeg-js inicializa sus tablas en cada codificación: con la carga de toda la suite, unos segundos.
describe('Volver a codificar', { timeout: 60_000 }, () => {
  it('un fotograma sale vuelto a codificar: sin lo que traía de más; uno roto, nada', () => {
    const original = fotograma(1);
    expect(original.includes(COMENTARIO)).toBe(true);
    const nuevo = recodificarFotograma(original);
    expect(nuevo?.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
    expect(nuevo?.includes(COMENTARIO)).toBe(false);
    expect(recodificarFotograma(ROTO)).toBeNull();
    expect(recodificarFotograma(Buffer.from('<svg/>'))).toBeNull();
  });

  it('un fotograma más grande que el tope de 2 megapíxeles no se decodifica; control: el mismo sin tocar, sí', () => {
    // Un JPEG chico con otras medidas en su cabecera (SOF0: FF C0, largo, precisión, alto, ancho):
    // jpeg-js lo rechaza al leerla, antes de decodificar nada. Sin codificar una imagen grande de verdad.
    const chico = fotograma(2);
    const sof = chico.indexOf(Buffer.from([0xff, 0xc0]));
    expect(sof, 'control: tiene SOF0').toBeGreaterThan(0);
    const grande = Buffer.from(chico);
    grande.writeUInt16BE(1100, sof + 5);
    grande.writeUInt16BE(2000, sof + 7);
    expect(recodificarFotograma(grande)).toBeNull();
    expect(recodificarFotograma(chico)).not.toBeNull();
    // El motivo es el tope de resolución, no el cambio: jpeg-js lo dice al leer la cabecera.
    expect(() => jpeg.decode(grande, { maxResolutionInMP: 2 })).toThrow(/maxResolutionInMP/);
  });

  // Con un máximo chico: la lógica es la misma, y 600 fotogramas reales (con su tiempo) van en el E2E.
  it('un video de más del máximo queda en el máximo, con el roto como hueco y la reducción informada', () => {
    const fotogramas = [...Array.from({ length: 20 }, (_, i) => fotograma(i)), ROTO];
    const resultado = recodificarVideo(video(fotogramas), 12);
    expect(resultado.original).toBe(21);
    expect(resultado.rotos).toBe(1);
    expect(resultado.conservados).toBe(11);
    expect(resultado.reducido).toEqual({ unoDeCada: 2 });
    const indice = indexarVideo(resultado.video);
    expect(indice.fotogramas).toHaveLength(11);
    // El último (el roto) siempre se conserva: queda como hueco de 1 en su momento.
    expect(indice.huecos).toEqual([{ t: 2000, cantidad: 1 }]);
    expect(resultado.video.includes(COMENTARIO)).toBe(false);
  });

  it('control: uno de menos de 600 no se reduce', () => {
    const resultado = recodificarVideo(
      video(Array.from({ length: 20 }, (_, i) => fotograma(i))),
      MAXIMO_FOTOGRAMAS_PAQUETE,
    );
    expect(resultado).toMatchObject({ original: 20, conservados: 20, rotos: 0, reducido: null });
    expect(indexarVideo(resultado.video).fotogramas).toHaveLength(20);
  });
});

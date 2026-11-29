/**
 * Los videos de un paquete recibido, vueltos a codificar fotograma por fotograma (ADR 050): vienen de otra
 * persona, así que ningún JPEG llega tal cual a la base ni a la interfaz.
 *
 * - **Reducción:** volver a codificar en JavaScript tarda ~70 ms por fotograma (medido), y un video del tope
 *   tiene ~4800. Se vuelven a codificar como mucho `MAXIMO_FOTOGRAMAS_PAQUETE` por paquete, sumando todos
 *   sus videos, cada uno en proporción a su largo. Se eligen por el índice del contenedor, **antes de
 *   decodificar nada**: siempre el primero y el último, y el resto repartido parejo en el tiempo. Cada uno
 *   conserva su tiempo: el video dura lo mismo, con saltos. Ni la traza ni el contenedor tienen marcas de
 *   los hallazgos, así que no hay más fotogramas «obligatorios».
 * - **Fotogramas rotos:** uno que no se puede decodificar (firma correcta, contenido roto) se reemplaza por
 *   un hueco de 1 fotograma, que el visor informa como fotograma perdido.
 * - **Topes de jpeg-js** por fotograma: 2 megapíxeles y 64 MB (los fotogramas propios son de 1280 × 720).
 */
import jpeg from 'jpeg-js';
import {
  CABECERA_VIDEO,
  esJpeg,
  indexarVideo,
  registroFotograma,
  registroHueco,
} from '../formatos/video';

export const MAXIMO_FOTOGRAMAS_PAQUETE = 600;
const CALIDAD = 70;
const TOPES_JPEG = { maxResolutionInMP: 2, maxMemoryUsageInMB: 64 } as const;

export interface VideoRecibido {
  video: Buffer;
  /** Fotogramas que traía el video. */
  original: number;
  /** Fotogramas que quedaron (los rotos cuentan como huecos, no como conservados). */
  conservados: number;
  /** Fotogramas que no se pudieron decodificar y quedaron como huecos. */
  rotos: number;
  /** Si se redujo: se conservó 1 de cada `unoDeCada`. */
  reducido: { unoDeCada: number } | null;
}

/** Cuántos fotogramas le tocan a cada video del paquete: en proporción, sumando como mucho el máximo. */
export function repartirPresupuesto(
  largos: readonly number[],
  maximo = MAXIMO_FOTOGRAMAS_PAQUETE,
): number[] {
  const total = largos.reduce((a, b) => a + b, 0);
  if (total <= maximo) return [...largos];
  return largos.map((largo) => Math.min(largo, Math.max(2, Math.floor((maximo * largo) / total))));
}

/**
 * Los índices que se conservan: todos si entran; si no, el primero, el último y el resto parejo. Ordenados y
 * sin repetir.
 */
export function elegirFotogramas(cantidad: number, presupuesto: number): number[] {
  if (cantidad <= presupuesto) return Array.from({ length: cantidad }, (_, i) => i);
  if (presupuesto <= 1) return [0];
  const elegidos = new Set<number>([0, cantidad - 1]);
  const intermedios = presupuesto - 2;
  for (let k = 1; k <= intermedios; k++) {
    elegidos.add(Math.round((k * (cantidad - 1)) / (intermedios + 1)));
  }
  return [...elegidos].sort((a, b) => a - b);
}

/** Un fotograma vuelto a codificar, o null si no se puede decodificar dentro de los topes. */
export function recodificarFotograma(datos: Uint8Array): Buffer | null {
  if (!esJpeg(datos)) return null;
  try {
    const imagen = jpeg.decode(datos, { ...TOPES_JPEG, formatAsRGBA: true, useTArray: true });
    if (imagen.width === 0 || imagen.height === 0) return null;
    // Solo los píxeles: `decode` también devuelve los comentarios y el EXIF del original, y `encode` los
    // volvería a escribir.
    return Buffer.from(
      jpeg.encode({ width: imagen.width, height: imagen.height, data: imagen.data }, CALIDAD).data,
    );
  } catch {
    return null;
  }
}

/** El video, con solo los fotogramas elegidos y vueltos a codificar. Los huecos que traía se conservan. */
export function recodificarVideo(video: Buffer, presupuesto: number): VideoRecibido {
  const { fotogramas, huecos } = indexarVideo(video);
  const elegidos = elegirFotogramas(fotogramas.length, presupuesto);
  const registros: { t: number; datos: Buffer }[] = huecos.map((h) => ({
    t: h.t,
    datos: registroHueco(h.t, h.cantidad),
  }));
  let rotos = 0;
  for (const i of elegidos) {
    const f = fotogramas[i];
    if (!f) continue;
    const nuevo = recodificarFotograma(video.subarray(f.inicio, f.fin));
    if (nuevo) {
      registros.push({ t: f.t, datos: registroFotograma(f.t, nuevo) });
    } else {
      rotos += 1;
      registros.push({ t: f.t, datos: registroHueco(f.t, 1) });
    }
  }
  registros.sort((a, b) => a.t - b.t);
  const reducido = elegidos.length < fotogramas.length;
  return {
    video: Buffer.concat([CABECERA_VIDEO, ...registros.map((r) => r.datos)]),
    original: fotogramas.length,
    conservados: elegidos.length - rotos,
    rotos,
    reducido: reducido
      ? { unoDeCada: Math.ceil(fotogramas.length / Math.max(1, elegidos.length)) }
      : null,
  };
}

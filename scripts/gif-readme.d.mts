/** Tipos de `gif-readme.mjs`, para el recorrido y los tests. */
export const RITMO_MS: number;
export interface Captura {
  t: number;
  fase: string;
}
export function elegirCuadros(
  capturas: readonly Captura[],
  objetivos?: Record<string, number>,
  ritmo?: number,
): { indice: number; demoraMs: number }[];
export function bgraARgba(bgra: Uint8Array): Buffer;
export interface Cuadro {
  rgba: Uint8Array;
  demoraMs: number;
}
export function unirIguales(cuadros: readonly Cuadro[]): Cuadro[];
export function armarGif(opciones: {
  ancho: number;
  alto: number;
  cuadros: readonly Cuadro[];
}): Buffer;

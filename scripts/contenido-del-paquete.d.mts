export const MODULOS_PERMITIDOS: readonly string[];
export const PROHIBIDOS: readonly string[];
export const DESEMPAQUETADOS: readonly string[];
export function listarAsar(ruta: string): string[];
export function problemasDelContenido(
  asar: string[],
  desempaquetados: [string, string][],
  registrados: Record<string, string>,
): string[];
export function hashesRegistrados(raiz: string): Record<string, string>;
export function verificarCarpeta(raiz: string, resources: string): string[];

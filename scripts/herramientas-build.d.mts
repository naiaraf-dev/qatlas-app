export const CARPETA_CACHE: string;

export interface Descarga {
  url: string;
  sha256: string;
  formato: 'tar.gz' | 'archivo';
  extraer?: Record<string, string>;
  destino?: string;
}
export interface Herramienta {
  version: string;
  descargas: Descarga[];
  procedencia: string;
  ejecutables: Record<string, string>;
  enLaApp: Record<string, string>;
}
export type Consultar = (
  url: string,
) => Promise<{ ok: boolean; arrayBuffer(): Promise<ArrayBuffer> }>;

export function leerHerramientas(raiz: string): Record<string, Herramienta>;
export function rutaSegura(nombre: string): boolean;
export function leerTar(tar: Buffer): Map<string, Buffer>;
export function elegirArchivos(
  archivos: Map<string, Buffer>,
  extraer: Record<string, string>,
): Map<string, Buffer>;
export function obtenerDescarga(
  raiz: string,
  descarga: Descarga,
  consultar?: Consultar,
): Promise<Buffer>;
export function archivosDeDescarga(descarga: Descarga, datos: Buffer): Map<string, Buffer>;
export function prepararHerramientas(
  raiz: string,
  opciones?: { consultar?: Consultar; destino?: string },
): Promise<{ carpeta: string; ejecutables: Map<string, string>; env: Record<string, string> }>;
export function verificarExtraidas(
  carpeta: string,
  herramientas: Record<string, Herramienta>,
): string[];

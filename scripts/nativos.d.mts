/** Tipos de `nativos.mjs`, para el build y los tests (ADR 007). */
export interface ModuloRegistrado {
  paquete: string;
  /** Relativo a la carpeta del paquete, con barras normales. */
  archivo: string;
  sha256: string;
}

/** Paquete → versión → archivo → SHA-256. */
export type RegistroNativos = Record<string, Record<string, Record<string, string>>>;

export const PAQUETES_NATIVOS: readonly string[];
export function leerRegistro(raiz: string): RegistroNativos;
export function sha256(datos: Uint8Array): string;
export function carpetasDe(raiz: string, paquete: string): string[];
export function binariosDe(carpeta: string): string[];
export function verificarInstalados(raiz: string, registro?: RegistroNativos): string[];
export function manifiestoRegistrado(
  raiz: string,
  plataforma: string,
  registro?: RegistroNativos,
): ModuloRegistrado[];
export function calcularRegistro(raiz: string): RegistroNativos;

export const DESTINOS_REGISTRADOS: readonly string[];
export const BINARIOS_DE_INSTALACION: Record<string, Record<string, string>>;
export function destinoActual(opciones?: {
  plataforma?: string;
  arquitectura?: string;
  glibc?: boolean;
}): string;
export function copiasInstaladas(raiz: string, paquete: string): string[];
export function verificarBinariosDeInstalacion(
  raiz: string,
  destino?: string,
  registro?: RegistroNativos,
): string[];
export const BINARIOS_DE_BUILD: Record<string, Record<string, string>>;
export function verificarBinariosDeBuild(
  raiz: string,
  destino?: string,
  registro?: RegistroNativos,
): string[];
export function compiladosSueltos(carpeta: string): string[];

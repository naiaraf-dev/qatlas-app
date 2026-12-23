export const NOMBRE_DE_LA_REGLA: string;
export interface ReglaLeida {
  Direction?: string;
  Action?: string;
  Enabled?: boolean;
  Profile?: string;
  Protocol?: string;
  Program?: string;
}
export function problemasDeLaRegla(reglas: ReglaLeida[], chromeInstalado: string): string[];
export function encenderInspeccion(original: Buffer): Buffer;
export interface DepuracionObservada {
  salioSola: boolean;
  salida: number | null | undefined;
  intentos: number;
  conexiones: number;
  respuesta: boolean;
}
export function problemasDeDepuracion(
  modo: 'puerto' | 'pipe',
  visto: DepuracionObservada,
  esperado: string | undefined,
): string[];
export function listaComoJson(expresion: string): string;
export function comandoDeReglas(nombre: string): string;
export const POWERSHELL: string;
export function listaDePowershell(salida: string): unknown[];
export const EJECUTABLES_ESPERADOS: string;
export function listarEjecutables(carpeta: string): string[];
export function problemasDeNativosDeLaLista(lista: string[], paquetes: string[]): string[];
export function problemasDeEjecutables(encontrados: string[], esperados: unknown): string[];
export const PRUEBAS: Record<string, string[]>;
export const CONJUNTOS: { ci: string[]; version: string[] };
export interface Resultado {
  prueba: string;
  estado: 'aprobada' | 'fallo' | 'no-probada';
  detalle: string[];
}
export interface Comprobacion {
  prueba: string;
  correr: () => string[] | Promise<string[]>;
}
export function motivoParaNoProbar(prueba: string, resultados: Resultado[]): string | null;
export function correrComprobaciones(
  comprobaciones: Comprobacion[],
  previos: Resultado[],
): Promise<Resultado[]>;
export function resumenDePruebas(
  resultados: Resultado[],
  conjunto: keyof typeof CONJUNTOS,
): { ok: boolean; lineas: string[] };
export const PUEDEN_ESCRIBIR: Record<string, string>;
export const USUARIOS_COMUNES: Record<string, string>;
export const DERECHOS_DE_ESCRITURA: number;
export function problemasDeEscritura(entradas: unknown): string[];
export const COMANDO_DE_PERMISOS: string;
export function leerPermisos(carpeta: string): unknown[];
export function controlCarpetaEscribible(): string[];

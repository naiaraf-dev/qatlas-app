export const CARPETA: string;
export function sinRutas(texto: unknown, raiz?: string, casa?: string): string;
export function tipoDeCorrida(argumentos: string[]): string;
export interface Falla {
  tipo: 'test' | 'archivo' | 'suelto';
  proyecto: string;
  archivo: string;
  nombre: string;
  errores: { nombre: string; mensaje: string; stack: string }[];
}
export function fallasDeLaCorrida(
  modulos: readonly unknown[],
  erroresSueltos: readonly unknown[],
  raiz?: string,
  casa?: string,
): Falla[];
export function escribirReporte(opciones: {
  fallas: Falla[];
  tipo: string;
  motivo: string;
  carpeta?: string;
  ahora?: Date;
}): string[];
export function resumenDeFallas(carpeta?: string): string;
export default class ReporteDeTests {
  constructor(opciones?: { carpeta?: string });
  carpeta: string;
  onTestRunEnd(
    modulos: readonly unknown[],
    erroresSueltos: readonly unknown[],
    motivo: string,
  ): void;
}

export const LICENCIAS_PERMITIDAS: ReadonlySet<string>;
export function carpetaDelPaquete(archivo: string): string | null;
export function licenciaAceptada(expresion: unknown): string | null;
export function textoDeLicencia(
  carpeta: string,
  listar?: (carpeta: string) => string[],
  leer?: (ruta: string, codificacion: 'utf8') => string,
): { licencia: string | null; avisos: string | null };
export const TEXTO_EN_LAS_NOTAS: Readonly<Record<string, string>>;
export interface PaqueteLeido {
  nombre: string;
  version: string;
  licencia: unknown;
  repositorio: string | null;
  texto: string | null;
  avisos?: string | null;
}
export function armarAvisosDePaquetes(paquetes: PaqueteLeido[]): {
  avisos: string[];
  problemas: string[];
};
export function notasCuradas(markdown: string): string;
export function generar(raiz?: string): { problemas: string[]; cantidad?: number };
export function paquetesIncluidos(
  raiz: string,
  destino: string,
): { name: string; generateBundle: (opciones: unknown, bundle: Record<string, unknown>) => void };

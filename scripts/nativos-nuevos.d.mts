export interface EntradaLock {
  version?: string;
  resolved?: string;
  link?: boolean;
  hasInstallScript?: boolean;
  os?: string[];
  cpu?: string[];
  dev?: boolean;
  optional?: boolean;
}
export interface Lock {
  packages?: Record<string, EntradaLock>;
}
export interface RegistroNativos {
  paquetes?: Record<
    string,
    { uso?: string; revisado?: string; motivo?: string; excepcion?: string }
  >;
}
export type Nativos = Map<string, { claves: string[]; motivo: string }>;
export type Consulta = (
  url: string,
  init: { headers: Record<string, string>; signal: AbortSignal },
) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

export const DIAS_MINIMOS: number;
export const REGISTRO_NPM: string;
export function nombreDe(clave: string): string;
export function nativosDelLock(lock: Lock): Nativos;
export function traeBinarios(carpeta: string): boolean;
export function nativosEnDisco(raiz: string, lock: Lock): Nativos;
export function unir(...fuentes: Nativos[]): Nativos;
export function sinRegistrar(nativos: Nativos, registro: RegistroNativos): string[];
export function problemasDeFecha(
  nativos: Nativos,
  fechas: Map<string, string | Error>,
  registro: RegistroNativos,
  ahoraMs: number,
): string[];
export function deOtroRegistro(nativos: Nativos, lock: Lock): string[];
export function fechaDeCreacion(nombre: string, consultar?: Consulta): Promise<string>;
export function fechasDe(
  nombres: string[],
  consultar?: Consulta,
): Promise<Map<string, string | Error>>;

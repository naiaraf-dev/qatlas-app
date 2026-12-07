export interface EntradaLock {
  name?: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  devOptional?: boolean;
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
export interface EntradaRegistro {
  porQueNativo?: string[];
  traidoPor?: string[];
  alcance?: string;
  scriptDeInstalacion?: string;
  repositorio?: string;
  procedencia?: string;
  revisado?: string;
  motivo?: string;
  excepcion?: string;
}
export interface RegistroNativos {
  paquetes?: Record<string, EntradaRegistro>;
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
export const CAMPOS_REQUERIDOS: Record<
  | 'porQueNativo'
  | 'traidoPor'
  | 'alcance'
  | 'scriptDeInstalacion'
  | 'repositorio'
  | 'procedencia'
  | 'revisado'
  | 'motivo',
  readonly string[] | null
>;
export function problemasDelRegistro(
  registro: RegistroNativos,
  lock: Lock,
  permitidos: readonly string[],
): string[];
export function scriptsPermitidos(fuente: string): string[];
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

export interface DatosNpm {
  creado: string;
  versiones: string[];
  atestadas: string[];
}
export function datosDeNpm(nombre: string, consultar?: Consulta): Promise<DatosNpm>;
export function datosDe(
  nombres: string[],
  consultar?: Consulta,
): Promise<Map<string, DatosNpm | Error>>;
export function fechasDesde(datos: Map<string, DatosNpm | Error>): Map<string, string | Error>;
export function problemasDeAtestacion(
  nativos: Nativos,
  datos: Map<string, DatosNpm | Error>,
  registro: RegistroNativos,
  lock: Lock,
): string[];

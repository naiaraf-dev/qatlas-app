export const PAQUETES: {
  readonly argon2: 'argon2.node';
  readonly 'better-sqlite3-multiple-ciphers': 'better_sqlite3.node';
};
export const CARPETA_FIJA: Record<string, string>;
export interface RegistroCompilados {
  cabecerasNode: { version: string; descargas: Record<string, { url: string; sha256: string }> };
  herramientas: Record<string, Record<string, string>>;
  compilados: Record<string, Record<string, Record<string, string>>>;
}
export function leerRegistro(raiz?: string): RegistroCompilados;
export function herramientas(): Record<string, string>;
export function problemasDeCompilados(
  resultados: {
    copia: string;
    plataforma: string;
    paquete: string;
    version: string;
    sha256: string;
    herramientas: Record<string, string>;
  }[],
  registro: Pick<RegistroCompilados, 'compilados' | 'herramientas'>,
): string[];
export function destinoCompilado(paquete: keyof typeof PAQUETES): string;
export interface ModuloCompilado {
  paquete: string;
  archivo: string;
  sha256: string;
}
export function manifiestoCompilado(
  raiz: string,
  plataformaDestino: string,
  registro?: Pick<RegistroCompilados, 'compilados'>,
): ModuloCompilado[];
export function compiladosVerificados(
  raiz: string,
  carpeta: string,
  plataformaDestino: string,
  registro?: Pick<RegistroCompilados, 'compilados'>,
): (ModuloCompilado & { origen: string })[];
export function problemasDelManifiesto(
  textoDelBundle: string,
  compilados: { paquete: string; sha256: string }[],
  precompilados: string[],
): string[];

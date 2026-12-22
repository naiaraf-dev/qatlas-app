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

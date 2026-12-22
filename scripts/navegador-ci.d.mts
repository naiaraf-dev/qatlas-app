export const PLATAFORMAS: string[];
export function origenDelLog(log: string): string | null;
export interface HashDelNavegador {
  so: string;
  copia: string;
  revision: string;
  plataforma: string;
  hash: string;
  origen: string | null;
}
export function problemasDelNavegador(
  resultados: HashDelNavegador[],
  registro: Record<string, Record<string, string> | undefined>,
): string[];
export function informeDelNavegador(
  resultados: HashDelNavegador[],
  registro: Record<string, Record<string, string> | undefined>,
): { texto: string; problemas: string[] };

import type { RegistroNativos } from './nativos-nuevos.mjs';

export interface CambiosDelRegistro {
  agregadas: string[];
  sacadas: string[];
  modificadas: { nombre: string; campos: string[] }[];
}
export function cambiosDelRegistro(
  anterior: RegistroNativos,
  actual: RegistroNativos,
): CambiosDelRegistro;
export function resumen(
  cambios: CambiosDelRegistro,
  actual: RegistroNativos,
  opciones?: { sinBase?: boolean },
): { markdown: string; avisos: string[] };

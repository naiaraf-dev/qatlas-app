export const CENTINELA: string;
export const FUSES: readonly { nombre: string; clave: string | null; valor: boolean }[];
export function fusesDeElectronBuilder(): Record<string, boolean>;
export function leerFuses(binario: Buffer): {
  version: number;
  valores: string;
  desplazamiento: number;
};
export function problemasDeFuses(binario: Buffer): string[];

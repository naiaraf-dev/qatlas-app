export const EXCLUIDOS: readonly string[];
export const AVISOS: string;
export function configuracion(opciones: {
  carpetaNavegador: string;
  revisionNavegador: string;
  include?: string;
}): {
  electronFuses: Record<string, boolean>;
  files: string[];
  asarUnpack: string[];
  extraResources: { from: string; to: string }[];
  nsis: Record<string, unknown>;
  publish: null;
  [clave: string]: unknown;
};

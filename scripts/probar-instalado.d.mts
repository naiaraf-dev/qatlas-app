export const NOMBRE_DE_LA_REGLA: string;
export interface ReglaLeida {
  Direction?: string;
  Action?: string;
  Enabled?: boolean;
  Profile?: string;
  Protocol?: string;
  Program?: string;
}
export function problemasDeLaRegla(reglas: ReglaLeida[], chromeInstalado: string): string[];
export function encenderInspeccion(original: Buffer): Buffer;

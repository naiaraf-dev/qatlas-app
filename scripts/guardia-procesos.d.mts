export interface ContextoGuardia {
  permitidos: Map<string, string>;
  salida: string;
  inicio: number;
}
export function decidir(
  comando: unknown,
  opciones: { shell?: unknown } | undefined,
  contexto: ContextoGuardia,
): { permitido: boolean; motivo: string };
export function instalarGuardia(contexto: ContextoGuardia): {
  lanzados: { ejecutable: string; permitido: boolean; motivo: string; opciones: string[] }[];
  sacar(): void;
};
export function opcionesVisibles(argumentos: unknown): string[];

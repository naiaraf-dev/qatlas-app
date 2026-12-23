export declare const SIN_CONTENIDO_PROPIO: Set<string>;
export declare const LOG_DE_CHROMIUM: RegExp;
export declare function carpetaDelNavegador(ejecutable: string): {
  carpeta: string;
  revision: string;
};
export declare function inventarioDeCarpeta(carpeta: string): Promise<Map<string, string>>;
export declare function hashDeInventario(inventario: Map<string, string>): string;
export declare function hashDeCarpeta(carpeta: string): Promise<string>;
export declare function diferencias(
  antes: Map<string, string>,
  despues: Map<string, string>,
): { nuevos: string[]; faltan: string[]; cambiados: string[] };
export declare function logsDeChromium(carpeta: string): string[];

/**
 * Depuración remota en producción (D10, ADR 051). Ninguna fuse cubre `--remote-debugging-port` ni
 * `--remote-debugging-pipe`: con ellos, cualquier proceso local podría manejar la interfaz por CDP, también
 * con la bóveda desbloqueada. El proceso principal se cierra al arrancar, antes de crear nada, si los recibe
 * y la fuse de inspección (EnableNodeCliInspectArguments) de su propio ejecutable está apagada.
 *
 * - El instalador la apaga: QAtlas instalado rechaza los argumentos.
 * - El Electron de desarrollo y la copia del smoke del CI (que difiere solo en ese byte) la tienen
 *   encendida: Playwright puede manejarlos.
 * - Si el cable no se puede leer, se trata como apagada: falla cerrado.
 *
 * El cable se lee solo si hay un argumento de depuración remota: el arranque normal no paga nada.
 * Lógica pura salvo por leer el ejecutable, sin importar `electron` (se prueba con Vitest).
 */
import { closeSync, openSync, readSync } from 'node:fs';

/** Switches de Chromium que abren o configuran la depuración remota. */
const SWITCHES = new Set([
  'remote-debugging-port',
  'remote-debugging-pipe',
  'remote-debugging-address',
  'remote-debugging-io-pipes',
  'remote-allow-origins',
]);

/** El centinela que precede al cable de fuses (el mismo de scripts/fuses.mjs). */
export const CENTINELA_FUSES = 'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX';
/** EnableNodeCliInspectArguments, en el orden del cable de Electron. */
export const INDICE_FUSE_INSPECCION = 3;

/**
 * Los switches de depuración remota de una línea de comandos. Chromium acepta `--`, `-` y, en Windows,
 * `/`, y en Windows no distingue mayúsculas: se aceptan todas las formas (rechazar de más es seguro).
 * Después de `--` no hay switches. `argv[0]` es el ejecutable.
 */
export function argumentosDeDepuracionRemota(argv: readonly string[]): string[] {
  const encontrados: string[] = [];
  for (const argumento of argv.slice(1)) {
    if (argumento === '--') break;
    const sinPrefijo = /^(?:--|-|\/)(.+)$/.exec(argumento)?.[1];
    if (!sinPrefijo) continue;
    const nombre = (sinPrefijo.split('=')[0] ?? '').toLowerCase();
    if (SWITCHES.has(nombre)) encontrados.push(nombre);
  }
  return encontrados;
}

/**
 * ¿Está encendida la fuse de inspección del ejecutable? Busca el centinela por partes, sin cargar el
 * archivo entero, y lee la versión, el largo y el byte de la fuse. Cualquier problema (no se puede abrir,
 * no hay centinela, versión desconocida, cable corto, truncado) devuelve false.
 */
export function fuseDeInspeccionEncendida(
  ejecutable: string,
  tamanoBloque = 4 * 1024 * 1024,
): boolean {
  const centinela = Buffer.from(CENTINELA_FUSES, 'latin1');
  let descriptor: number | undefined;
  try {
    descriptor = openSync(ejecutable, 'r');
    const bloque = Buffer.alloc(tamanoBloque + centinela.length);
    let posicion = 0;
    let arrastre = 0;
    for (;;) {
      const leidos = readSync(descriptor, bloque, arrastre, tamanoBloque, posicion);
      if (leidos === 0) return false;
      const disponibles = arrastre + leidos;
      const indice = bloque.subarray(0, disponibles).indexOf(centinela);
      if (indice !== -1) {
        const inicioCable = posicion - arrastre + indice + centinela.length;
        const cable = Buffer.alloc(2 + INDICE_FUSE_INSPECCION + 1);
        if (readSync(descriptor, cable, 0, cable.length, inicioCable) !== cable.length)
          return false;
        const [version, largo] = cable;
        if (version !== 1 || largo === undefined || largo <= INDICE_FUSE_INSPECCION) return false;
        return cable[2 + INDICE_FUSE_INSPECCION] === 0x31; // '1'
      }
      // El centinela puede quedar partido entre dos bloques: se arrastra el final.
      arrastre = Math.min(centinela.length - 1, disponibles);
      bloque.copy(bloque, 0, disponibles - arrastre, disponibles);
      posicion += leidos;
    }
  } catch {
    return false;
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}

/** ¿Hay que cerrar la app? Solo lee el ejecutable si hay un argumento de depuración remota. */
export function rechazarDepuracionRemota(
  argv: readonly string[],
  ejecutable: string,
  inspeccionEncendida: (ejecutable: string) => boolean = fuseDeInspeccionEncendida,
): boolean {
  if (argumentosDeDepuracionRemota(argv).length === 0) return false;
  return !inspeccionEncendida(ejecutable);
}

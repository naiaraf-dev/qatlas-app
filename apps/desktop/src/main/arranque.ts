/**
 * La línea de tiempo del arranque, en los logs técnicos (ADR 034): solo el nombre de la fase y los milisegundos
 * desde que arrancó el proceso. Sirve para diagnosticar un arranque lento: en el CI, un `electron.launch` se pasó
 * de 20 s sin que la app dijera nada, y no se podía saber dónde se trabó. Las líneas `[qatlas]` salen por la
 * salida de error, que el registro del lanzamiento de los E2E ya muestra sin rutas.
 *
 * Sin `electron`, para probarlo con Vitest.
 */
import { registrar } from './registro';

/** Las fases, en orden. Una fase que no está acá no se registra. */
export const FASES_DE_ARRANQUE = [
  'registro',
  'listo',
  'servicios',
  'ventana',
  'ventana-cargada',
] as const;
export type FaseDeArranque = (typeof FASES_DE_ARRANQUE)[number];

/** Registra la fase con los milisegundos desde el arranque del proceso. */
export function marcarArranque(
  fase: FaseDeArranque,
  ahora: () => number = () => performance.now(),
): boolean {
  if (!(FASES_DE_ARRANQUE as readonly string[]).includes(fase)) return false;
  return registrar(`arranque.${fase}`, { ms: Math.round(ahora()) });
}

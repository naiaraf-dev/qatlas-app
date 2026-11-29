/**
 * El importador aislado, visto desde el proceso principal (ENT-01, ADR 050): le manda los bytes del paquete
 * y la clave ya derivada, y lo vigila. Si tarda más que el tiempo máximo o usa más memoria que el tope, se
 * corta y la importación falla con ese motivo. Lo que devuelve se vuelve a validar con el esquema.
 *
 * `supervisar` no importa `electron`: recibe el proceso, cómo medir su memoria y un reloj, y se prueba con
 * Vitest. El `utilityProcess` real lo arma `index.ts`.
 */
import { MensajeDelImportador } from '@qatlas/importers/paquete';

export interface LimitesImportador {
  milisegundos: number;
  memoriaMiB: number;
  /** Cada cuánto se mide la memoria del proceso. */
  intervaloMs: number;
}

export const LIMITES_IMPORTADOR: LimitesImportador = {
  milisegundos: 120_000,
  memoriaMiB: 1024,
  intervaloMs: 100,
};

export type ResultadoAislado =
  MensajeDelImportador | { tipo: 'cortado'; motivo: 'tiempo' | 'memoria' | 'proceso' };

/** Lo que hace falta de un proceso hijo: el `utilityProcess` de Electron lo cumple. */
export interface ProcesoHijo {
  readonly pid: number | undefined;
  postMessage(mensaje: unknown): void;
  on(evento: 'message', oyente: (mensaje: unknown) => void): void;
  once(evento: 'exit', oyente: (codigo: number) => void): void;
  kill(): boolean;
}

export interface Reloj {
  programar(accion: () => void, ms: number): unknown;
  repetir(accion: () => void, ms: number): unknown;
  cancelar(id: unknown): void;
}

export const RELOJ_REAL: Reloj = {
  programar: (accion, ms) => setTimeout(accion, ms),
  repetir: (accion, ms) => setInterval(accion, ms),
  cancelar: (id) => {
    clearTimeout(id as ReturnType<typeof setTimeout>);
    clearInterval(id as ReturnType<typeof setInterval>);
  },
};

export function supervisar(
  hijo: ProcesoHijo,
  mensaje: { paquete: Uint8Array; clave: Uint8Array },
  limites: LimitesImportador,
  /** La memoria del proceso en KiB (el `workingSetSize` de `app.getAppMetrics`), o null si no se sabe. */
  memoriaKiB: (pid: number) => number | null,
  reloj: Reloj = RELOJ_REAL,
): Promise<ResultadoAislado> {
  return new Promise((resolver) => {
    let terminado = false;
    const tareas: unknown[] = [];
    const terminar = (resultado: ResultadoAislado) => {
      if (terminado) return;
      terminado = true;
      for (const tarea of tareas) reloj.cancelar(tarea);
      hijo.kill();
      resolver(resultado);
    };
    hijo.on('message', (crudo) => {
      const leido = MensajeDelImportador.safeParse(crudo);
      terminar(leido.success ? leido.data : { tipo: 'invalido', motivo: 'formato' });
    });
    hijo.once('exit', () => {
      terminar({ tipo: 'cortado', motivo: 'proceso' });
    });
    tareas.push(
      reloj.programar(() => {
        terminar({ tipo: 'cortado', motivo: 'tiempo' });
      }, limites.milisegundos),
      reloj.repetir(() => {
        if (hijo.pid === undefined) return;
        const kib = memoriaKiB(hijo.pid);
        if (kib !== null && kib > limites.memoriaMiB * 1024) {
          terminar({ tipo: 'cortado', motivo: 'memoria' });
        }
      }, limites.intervaloMs),
    );
    hijo.postMessage({ tipo: 'abrir', paquete: mensaje.paquete, clave: mensaje.clave });
  });
}

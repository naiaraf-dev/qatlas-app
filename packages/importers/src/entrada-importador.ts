/**
 * El proceso aislado que abre los paquetes recibidos (ENT-01, ADR 050). Corre como `utilityProcess`, con el
 * entorno vacío, un tope de memoria de V8 y un tiempo máximo que controla el proceso principal.
 *
 * No importa red, archivos, procesos, `electron` ni la base: un test estático lo verifica. Recibe por
 * `parentPort` los bytes del paquete y la clave ya derivada, y devuelve los datos validados. La clave se
 * pone en cero al terminar, salga bien o mal.
 */
import { abrirPaquete } from './paquete/abrir';
import { PaqueteInvalido } from './paquete/formato';
import { MensajeAlImportador, type MensajeDelImportador } from './paquete/mensajes';

interface PuertoPadre {
  on(evento: 'message', oyente: (mensaje: { data: unknown }) => void): void;
  postMessage(mensaje: MensajeDelImportador): void;
}

const puerto = (process as unknown as { parentPort?: PuertoPadre }).parentPort;

async function atender(crudo: unknown): Promise<MensajeDelImportador> {
  const mensaje = MensajeAlImportador.safeParse(crudo);
  if (!mensaje.success) return { tipo: 'invalido', motivo: 'formato' };
  const clave = Buffer.from(mensaje.data.clave);
  mensaje.data.clave.fill(0);
  try {
    const { manifiesto, archivos, videos } = await abrirPaquete(
      Buffer.from(mensaje.data.paquete),
      clave,
    );
    return {
      tipo: 'listo',
      manifiesto,
      archivos: [...archivos].map(([id, datos]) => ({ id, datos: new Uint8Array(datos) })),
      videos: [...videos].map(([id, datos]) => ({ id, ...datos })),
    };
  } catch (error) {
    return {
      tipo: 'invalido',
      motivo: error instanceof PaqueteInvalido ? error.motivo : 'formato',
    };
  } finally {
    clave.fill(0);
  }
}

puerto?.on('message', ({ data }) => {
  void atender(data).then((respuesta) => {
    puerto.postMessage(respuesta);
  });
});

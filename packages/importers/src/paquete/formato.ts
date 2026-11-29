/**
 * El formato `.qatlas-paquete`, versión 1 (ADR 050). Lo escribe el proceso principal al exportar y lo lee el
 * proceso aislado al importar (ENT-01): este módulo no importa red, archivos, procesos ni `electron`.
 *
 *   cabecera (78): "QATP" (4) | versión (1) | memoria KiB (4) | iteraciones (4) | paralelismo (1)
 *                  | salt (16) | semilla (32) | ID del paquete (16)
 *   cuerpo:        el formato de archivo de @qatlas/crypto (STREAM), sobre un ZIP con `manifest.json`
 *
 * La clave sale de la contraseña, los parámetros y el salt; la semilla y el ID entran en la clave del
 * archivo. Así, cambiar cualquier campo de la cabecera hace que el primer bloque no se autentique. La versión
 * se mira antes que nada (ENT-08).
 */
import { z } from 'zod';
import { ContenidoReporte, SeveridadHallazgo, TipoHallazgo } from '@qatlas/shared';

export const EXTENSION_PAQUETE = 'qatlas-paquete';
export const MAGIA_PAQUETE = Buffer.from('QATP', 'ascii');
export const VERSION_PAQUETE = 1;
export const LARGO_CABECERA = 78;
const LARGO_SALT = 16;
const LARGO_SEMILLA = 32;
const LARGO_ID = 16;

/** Los límites de la importación (decisión f de la 9b). Se aplican antes de usar cada dato. */
export const LIMITES_PAQUETE = {
  bytesPaquete: 200 * 1024 * 1024,
  bytesDescomprimidos: 300 * 1024 * 1024,
  entradas: 2000,
  /** Descomprimido sobre comprimido, por entrada: más que esto es una «bomba zip». */
  razonCompresion: 200,
  bytesManifiesto: 2 * 1024 * 1024,
  bytesImagen: 20 * 1024 * 1024,
  bytesJson: 10 * 1024 * 1024,
  bytesHar: 50 * 1024 * 1024,
  bytesTexto: 8 * 1024 * 1024,
  bytesVideo: 200 * 1024 * 1024,
} as const;

export type MotivoPaqueteInvalido =
  | 'tamano'
  | 'version'
  | 'formato'
  /** La contraseña es otra, o el paquete se alteró: AES-GCM no distingue, y está bien que no. */
  | 'contrasena-o-alterado'
  | 'limite'
  | 'manifiesto'
  | 'archivo-invalido';

export class PaqueteInvalido extends Error {
  constructor(readonly motivo: MotivoPaqueteInvalido) {
    super(`Paquete inválido: ${motivo}`);
    this.name = 'PaqueteInvalido';
  }
}

export interface CabeceraPaquete {
  version: number;
  parametros: {
    algoritmo: 'argon2id';
    version: 19;
    memoriaKiB: number;
    iteraciones: number;
    paralelismo: number;
  };
  salt: Buffer;
  semilla: Buffer;
  /** El ID del paquete, en hexadecimal. */
  paqueteId: string;
}

export function escribirCabecera(cabecera: Omit<CabeceraPaquete, 'version'>): Buffer {
  const salida = Buffer.alloc(LARGO_CABECERA);
  MAGIA_PAQUETE.copy(salida, 0);
  salida[4] = VERSION_PAQUETE;
  salida.writeUInt32BE(cabecera.parametros.memoriaKiB, 5);
  salida.writeUInt32BE(cabecera.parametros.iteraciones, 9);
  salida[13] = cabecera.parametros.paralelismo;
  if (cabecera.salt.length !== LARGO_SALT || cabecera.semilla.length !== LARGO_SEMILLA) {
    throw new PaqueteInvalido('formato');
  }
  cabecera.salt.copy(salida, 14);
  cabecera.semilla.copy(salida, 14 + LARGO_SALT);
  const id = Buffer.from(cabecera.paqueteId, 'hex');
  if (id.length !== LARGO_ID) throw new PaqueteInvalido('formato');
  id.copy(salida, 14 + LARGO_SALT + LARGO_SEMILLA);
  return salida;
}

/**
 * Lee la cabecera: el tamaño, la marca y la versión antes que nada. Los parámetros de la KDF se validan
 * contra el piso y el techo después, en `abrirClavePaquete`, antes de derivar.
 */
export function leerCabecera(paquete: Uint8Array): CabeceraPaquete {
  if (paquete.length > LIMITES_PAQUETE.bytesPaquete) throw new PaqueteInvalido('tamano');
  const datos = Buffer.from(paquete.buffer, paquete.byteOffset, paquete.byteLength);
  if (datos.length < LARGO_CABECERA + 1) throw new PaqueteInvalido('formato');
  if (!datos.subarray(0, 4).equals(MAGIA_PAQUETE)) throw new PaqueteInvalido('formato');
  const version = datos[4] ?? 0;
  if (version !== VERSION_PAQUETE) throw new PaqueteInvalido('version');
  return {
    version,
    parametros: {
      algoritmo: 'argon2id',
      version: 19,
      memoriaKiB: datos.readUInt32BE(5),
      iteraciones: datos.readUInt32BE(9),
      paralelismo: datos[13] ?? 0,
    },
    salt: Buffer.from(datos.subarray(14, 14 + LARGO_SALT)),
    semilla: Buffer.from(datos.subarray(14 + LARGO_SALT, 14 + LARGO_SALT + LARGO_SEMILLA)),
    paqueteId: datos.subarray(14 + LARGO_SALT + LARGO_SEMILLA, LARGO_CABECERA).toString('hex'),
  };
}

/** El ID con el que se deriva la clave del cuerpo: la versión y el ID del paquete quedan atados a ella. */
export const idDelCuerpo = (cabecera: Pick<CabeceraPaquete, 'paqueteId'>): string =>
  `qatlas-paquete/v${String(VERSION_PAQUETE)}/${cabecera.paqueteId}`;

// --- El manifiesto ----------------------------------------------------------------------------------

const Id = z.uuid();
const Cantidad = z.number().int().nonnegative().max(1_000_000);

export const ClaseEvidenciaPaquete = z.enum([
  'captura',
  'detalle',
  'video',
  'traza',
  'har',
  'snapshot-dom',
]);
export type ClaseEvidenciaPaquete = z.infer<typeof ClaseEvidenciaPaquete>;

/** El nombre de cada archivo dentro del paquete: por ID, nunca con datos (EXP-06). */
export function archivoDeEvidencia(clase: ClaseEvidenciaPaquete, id: string): string | null {
  switch (clase) {
    case 'captura':
      return `evidencias/${id}.png`;
    case 'traza':
      return `desarrollo/${id}-traza.json`;
    case 'har':
      return `desarrollo/${id}.har`;
    case 'video':
      return `evidencias/${id}.qvideo`;
    case 'snapshot-dom':
      return `evidencias/${id}-dom.txt`;
    case 'detalle':
      return null;
  }
}

const EvidenciaManifiesto = z
  .object({
    id: Id,
    clase: ClaseEvidenciaPaquete,
    // Solo el detalle va como texto en el manifiesto; el resto, en su archivo.
    texto: z.string().max(LIMITES_PAQUETE.bytesTexto).nullable(),
    secretosRedactados: Cantidad,
    revisionPendiente: z.boolean(),
    puedeTenerDatosSensibles: z.boolean(),
  })
  .strict()
  .refine((e) => (e.clase === 'detalle') === (e.texto !== null), {
    error: 'el texto es solo del detalle',
  });

export const ManifiestoPaquete = z
  .object({
    formato: z.literal('qatlas-paquete'),
    version: z.literal(VERSION_PAQUETE),
    reporte: z
      .object({
        severidad: SeveridadHallazgo,
        contenido: ContenidoReporte,
        hallazgos: z
          .array(
            z
              .object({
                tipo: TipoHallazgo,
                severidad: SeveridadHallazgo,
                titulo: z.string().max(300),
                url: z.string().max(2048),
              })
              .strict(),
          )
          .min(1)
          .max(50),
      })
      .strict(),
    evidencias: z.array(EvidenciaManifiesto).min(1).max(500),
  })
  .strict();
export type ManifiestoPaquete = z.infer<typeof ManifiestoPaquete>;

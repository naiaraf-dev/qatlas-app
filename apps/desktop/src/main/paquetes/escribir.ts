/**
 * Escribir un `.qatlas-paquete` (ADR 050): el manifiesto y los archivos en un ZIP propio, cifrado con el
 * formato de archivo de @qatlas/crypto y una clave que sale de una contraseña nueva. Todo en memoria: nada
 * en claro toca el disco.
 */
import { randomBytes } from 'node:crypto';
import { Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { borrar, crearClavePaquete, LONGITUD_SEMILLA } from '@qatlas/crypto';
import { crearCifradorArchivo } from '@qatlas/crypto/archivos';
import {
  escribirCabecera,
  idDelCuerpo,
  LIMITES_PAQUETE,
  ManifiestoPaquete,
} from '@qatlas/importers/paquete';
import { escribirZip } from '../reportes/zip';

export class PaqueteDemasiadoGrande extends Error {
  constructor() {
    super('El paquete supera el tamaño que QAtlas acepta al importar.');
    this.name = 'PaqueteDemasiadoGrande';
  }
}

export async function escribirPaquete(
  manifiesto: ManifiestoPaquete,
  archivos: readonly { nombre: string; datos: Buffer }[],
  contrasena: string,
): Promise<Buffer> {
  // Lo que se escribe se valida con el mismo esquema con el que se va a leer.
  const valido = ManifiestoPaquete.parse(manifiesto);
  const zip = escribirZip([
    { nombre: 'manifest.json', datos: Buffer.from(JSON.stringify(valido), 'utf8') },
    ...archivos,
  ]);
  if (zip.length > LIMITES_PAQUETE.bytesDescomprimidos) throw new PaqueteDemasiadoGrande();
  return cifrarPaquete(zip, contrasena);
}

/**
 * Cifra un ZIP ya armado como cuerpo de un paquete, con su cabecera. Lo usa `escribirPaquete`, y los tests
 * para armar paquetes con un contenido inválido a propósito. El ZIP se pone en cero al terminar.
 */
export async function cifrarPaquete(zip: Buffer, contrasena: string): Promise<Buffer> {
  const { clave, salt, parametros } = await crearClavePaquete(contrasena);
  const semilla = randomBytes(LONGITUD_SEMILLA);
  const paqueteId = randomBytes(16).toString('hex');
  const partes: Buffer[] = [escribirCabecera({ parametros, salt, semilla, paqueteId })];
  try {
    await pipeline(
      Readable.from([zip]),
      crearCifradorArchivo(clave, idDelCuerpo({ paqueteId }), semilla),
      new Writable({
        write(trozo: Buffer, _codificacion, listo) {
          partes.push(trozo);
          listo();
        },
      }),
    );
  } finally {
    borrar(clave);
    zip.fill(0);
  }
  const paquete = Buffer.concat(partes);
  if (paquete.length > LIMITES_PAQUETE.bytesPaquete) throw new PaqueteDemasiadoGrande();
  return paquete;
}

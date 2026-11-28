/**
 * Lector de ZIP para lo que llega de afuera (ENT-03): acepta solo lo que escribe QAtlas (`zip.ts`) y se
 * niega a todo lo demás antes de descomprimir nada.
 *
 * - Sin comentario, sin campos extra, sin ZIP64, sin cifrado, sin descriptores de datos, sin varios discos.
 * - Nombres con el formato cerrado de QAtlas (sin rutas absolutas, `..` ni barras invertidas) y sin repetir.
 * - Cada entrada: su cabecera local coincide con la central, sus bytes no se superponen con otra, su tamaño
 *   descomprimido respeta el límite de su tipo y la razón de compresión, y el total también.
 * - Se descomprime con `maxOutputLength` igual al tamaño declarado, y se verifica el tamaño y el CRC.
 */
import { crc32, inflateRawSync } from 'node:zlib';
import { LIMITES_PAQUETE, PaqueteInvalido } from './formato';

const FIRMA_LOCAL = 0x04034b50;
const FIRMA_CENTRAL = 0x02014b50;
const FIRMA_FIN = 0x06054b50;
const LARGO_FIN = 22;
const LARGO_LOCAL = 30;
const LARGO_CENTRAL = 46;
const UTF8 = 0x0800;
export const NOMBRE_VALIDO = /^[a-z0-9-]+(\/[a-z0-9-]+)*\.[a-z0-9]+$/;

export interface LimitesZip {
  entradas: number;
  bytesDescomprimidos: number;
  razonCompresion: number;
  /** El máximo descomprimido de una entrada, según su nombre. */
  maximoDe: (nombre: string) => number;
}

export function leerZipSeguro(zip: Buffer, limites: LimitesZip): Map<string, Buffer> {
  const falla = (): never => {
    throw new PaqueteInvalido('formato');
  };
  const pasa = (): never => {
    throw new PaqueteInvalido('limite');
  };
  if (zip.length < LARGO_FIN) falla();
  // Sin comentario: el fin del directorio central está exactamente al final.
  const fin = zip.length - LARGO_FIN;
  if (zip.readUInt32LE(fin) !== FIRMA_FIN) falla();
  const disco = zip.readUInt16LE(fin + 4);
  const discoCentral = zip.readUInt16LE(fin + 6);
  const enDisco = zip.readUInt16LE(fin + 8);
  const total = zip.readUInt16LE(fin + 10);
  const largoCentral = zip.readUInt32LE(fin + 12);
  const inicioCentral = zip.readUInt32LE(fin + 16);
  const comentario = zip.readUInt16LE(fin + 20);
  if (disco !== 0 || discoCentral !== 0 || enDisco !== total || comentario !== 0) falla();
  if (total === 0) falla();
  if (total > limites.entradas) pasa();
  if (inicioCentral + largoCentral !== fin) falla();

  const salida = new Map<string, Buffer>();
  const ocupados: [number, number][] = [];
  let descomprimidos = 0;
  let cursor = inicioCentral;
  for (let i = 0; i < total; i++) {
    if (cursor + LARGO_CENTRAL > fin || zip.readUInt32LE(cursor) !== FIRMA_CENTRAL) falla();
    const necesita = zip.readUInt16LE(cursor + 6);
    const banderas = zip.readUInt16LE(cursor + 8);
    const metodo = zip.readUInt16LE(cursor + 10);
    const crc = zip.readUInt32LE(cursor + 16);
    const comprimido = zip.readUInt32LE(cursor + 20);
    const tamano = zip.readUInt32LE(cursor + 24);
    const largoNombre = zip.readUInt16LE(cursor + 28);
    const largoExtra = zip.readUInt16LE(cursor + 30);
    const largoComentario = zip.readUInt16LE(cursor + 32);
    const discoInicio = zip.readUInt16LE(cursor + 34);
    const local = zip.readUInt32LE(cursor + 42);
    if (necesita > 20 || (banderas & ~UTF8) !== 0) falla();
    if (metodo !== 0 && metodo !== 8) falla();
    if (largoExtra !== 0 || largoComentario !== 0 || discoInicio !== 0) falla();
    if (comprimido === 0xffffffff || tamano === 0xffffffff) falla();
    const fin_nombre = cursor + LARGO_CENTRAL + largoNombre;
    if (fin_nombre > fin) falla();
    const nombre = zip.toString('utf8', cursor + LARGO_CENTRAL, fin_nombre);
    if (!NOMBRE_VALIDO.test(nombre) || salida.has(nombre)) falla();
    if (metodo === 0 && comprimido !== tamano) falla();
    if (tamano > limites.maximoDe(nombre)) pasa();
    if (comprimido > 0 && tamano / comprimido > limites.razonCompresion) pasa();
    descomprimidos += tamano;
    if (descomprimidos > limites.bytesDescomprimidos) pasa();

    // La cabecera local tiene que decir lo mismo que la central.
    if (local + LARGO_LOCAL > inicioCentral || zip.readUInt32LE(local) !== FIRMA_LOCAL) falla();
    const nombreLocal = zip.readUInt16LE(local + 26);
    const extraLocal = zip.readUInt16LE(local + 28);
    if (
      zip.readUInt16LE(local + 6) !== banderas ||
      zip.readUInt16LE(local + 8) !== metodo ||
      zip.readUInt32LE(local + 14) !== crc ||
      zip.readUInt32LE(local + 18) !== comprimido ||
      zip.readUInt32LE(local + 22) !== tamano ||
      nombreLocal !== largoNombre ||
      extraLocal !== 0 ||
      zip.toString('utf8', local + LARGO_LOCAL, local + LARGO_LOCAL + nombreLocal) !== nombre
    ) {
      falla();
    }
    const inicioDatos = local + LARGO_LOCAL + nombreLocal;
    const finDatos = inicioDatos + comprimido;
    if (finDatos > inicioCentral) falla();
    // Ninguna entrada comparte bytes con otra.
    if (ocupados.some(([a, b]) => local < b && finDatos > a)) falla();
    ocupados.push([local, finDatos]);

    const datos = zip.subarray(inicioDatos, finDatos);
    let contenido: Buffer;
    try {
      contenido =
        metodo === 0
          ? Buffer.from(datos)
          : inflateRawSync(datos, { maxOutputLength: Math.max(1, tamano) });
    } catch {
      return falla();
    }
    if (contenido.length !== tamano || crc32(contenido) !== crc) falla();
    salida.set(nombre, contenido);
    cursor = fin_nombre;
  }
  if (cursor !== fin) falla();
  return salida;
}

/** Los límites del paquete, por el nombre de cada entrada. */
export const LIMITES_ZIP_PAQUETE: LimitesZip = {
  entradas: LIMITES_PAQUETE.entradas,
  bytesDescomprimidos: LIMITES_PAQUETE.bytesDescomprimidos,
  razonCompresion: LIMITES_PAQUETE.razonCompresion,
  maximoDe: (nombre) => {
    if (nombre === 'manifest.json') return LIMITES_PAQUETE.bytesManifiesto;
    if (nombre.endsWith('.png')) return LIMITES_PAQUETE.bytesImagen;
    if (nombre.endsWith('.har')) return LIMITES_PAQUETE.bytesHar;
    if (nombre.endsWith('.json')) return LIMITES_PAQUETE.bytesJson;
    if (nombre.endsWith('.qvideo')) return LIMITES_PAQUETE.bytesVideo;
    if (nombre.endsWith('.txt')) return LIMITES_PAQUETE.bytesTexto;
    return 0;
  },
};

/**
 * La clave de un paquete `.qatlas-paquete` (semana 9b, ADR 050): sin criptografía nueva.
 *
 *   contraseña del paquete (128 bits al azar, una nueva por paquete)
 *        │  Argon2id con los parámetros de la bóveda y un salt propio
 *        ▼
 *       KEK ── HKDF-SHA-256, info "qatlas/v1/paquete" ──► clave del paquete
 *                                                             │ formato de archivo (STREAM)
 *                                                             ▼
 *                                                   el contenido del paquete
 *
 * El `info` propio separa esta clave de la KEK de la bóveda, aunque alguien usara la misma contraseña. Los
 * parámetros y el salt viajan en la cabecera del paquete: si se alteran, la clave cambia y el primer bloque
 * no se autentica. Se validan contra el piso y el techo antes de derivar (`validarParametros`).
 */
import { randomBytes } from 'node:crypto';
import { hkdf } from './claves';
import { ErrorCripto } from './errores';
import {
  derivarKek,
  LONGITUD_SALT,
  PARAMETROS_POR_DEFECTO,
  type ImplementacionArgon2id,
  type ParametrosKdf,
} from './kdf';
import { argon2idReferencia } from './kdf-argon2';
import { borrar } from './memoria';

const INFO_PAQUETE = 'qatlas/v1/paquete';

/** 128 bits: con una contraseña al azar de este largo, Argon2id es un margen, no la defensa principal. */
export const BYTES_CONTRASENA_PAQUETE = 16;

/** RFC 4648, sin relleno. Sin 0, 1, 8 ni 9: no se confunden con O, I, B y g al dictarla o copiarla. */
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const LARGO_CONTRASENA_PAQUETE = Math.ceil((BYTES_CONTRASENA_PAQUETE * 8) / 5);

function aBase32(bytes: Buffer): string {
  let bits = 0;
  let valor = 0;
  let salida = '';
  for (const byte of bytes) {
    valor = (valor << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      salida += BASE32[(valor >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) salida += BASE32[(valor << (5 - bits)) & 31];
  return salida;
}

/**
 * Una contraseña nueva para un paquete: 128 bits al azar en base32, en grupos de 4 separados por guiones
 * (26 caracteres). Se muestra una sola vez y nunca se guarda.
 */
export function generarContrasenaPaquete(): string {
  const bytes = randomBytes(BYTES_CONTRASENA_PAQUETE);
  try {
    return (aBase32(bytes).match(/.{1,4}/g) ?? []).join('-');
  } finally {
    borrar(bytes);
  }
}

/**
 * Lo que escribió la persona, normalizado: sin guiones ni espacios y en mayúsculas. Null si no puede ser una
 * contraseña de paquete (largo o caracteres): se rechaza antes de correr Argon2id.
 */
export function normalizarContrasenaPaquete(texto: string): string | null {
  const limpio = texto.replace(/[\s-]/g, '').toUpperCase();
  if (limpio.length !== LARGO_CONTRASENA_PAQUETE) return null;
  return [...limpio].every((letra) => BASE32.includes(letra)) ? limpio : null;
}

export interface ClavePaqueteNueva {
  /** En claro: quien la recibe debe borrarla. */
  clave: Buffer;
  salt: Buffer;
  parametros: ParametrosKdf;
}

/** La clave para cifrar un paquete nuevo, con un salt nuevo. */
export async function crearClavePaquete(
  contrasena: string,
  implementacion: ImplementacionArgon2id = argon2idReferencia,
): Promise<ClavePaqueteNueva> {
  const salt = randomBytes(LONGITUD_SALT);
  const parametros = { ...PARAMETROS_POR_DEFECTO };
  const clave = await abrirClavePaquete(contrasena, salt, parametros, implementacion);
  return { clave, salt, parametros };
}

/**
 * La clave de un paquete recibido, con el salt y los parámetros de su cabecera. Una contraseña equivocada
 * no falla acá: da otra clave, y el descifrado falla con `AUTENTICACION`.
 */
export async function abrirClavePaquete(
  contrasena: string,
  salt: Buffer,
  parametros: ParametrosKdf,
  implementacion: ImplementacionArgon2id = argon2idReferencia,
): Promise<Buffer> {
  const normalizada = normalizarContrasenaPaquete(contrasena);
  if (!normalizada) throw new ErrorCripto('PARAMETROS');
  const bytes = Buffer.from(normalizada, 'utf8');
  try {
    const kek = await derivarKek(bytes, salt, parametros, implementacion);
    try {
      return hkdf(kek, Buffer.alloc(0), INFO_PAQUETE);
    } finally {
      borrar(kek);
    }
  } finally {
    borrar(bytes);
  }
}

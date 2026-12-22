/**
 * SOLO PARA TESTS. Una derivación de clave rápida y determinista en lugar de Argon2id, para los tests que prueban
 * lógica (la bóveda, los servicios, los paquetes, el bloqueo, el borrado por proyecto), no la derivación ni la
 * criptografía. Argon2id real queda solo en los tests de criptografía, con su límite de tiempo
 * (security-tests/derivacion-rapida-aislada.test.ts tiene la lista).
 *
 * Con Argon2id real y los parámetros de producción, esos tests dependían de cuánto tardaba la máquina: con la
 * máquina cargada se pasaban del límite de Vitest. Acá `crearBoveda`, `abrirBoveda`, `cambiarContrasena`,
 * `crearClavePaquete` y `abrirClavePaquete` son las reales, con los parámetros de producción (se validan igual),
 * pero la derivación es un SHA-512, y se cuenta.
 *
 * Nunca puede llegar a la app:
 * - Se niega a cargarse fuera de Vitest.
 * - `security-tests/derivacion-rapida-aislada.test.ts` falla si un archivo que no es un test lo importa, o si
 *   un archivo que no es un test usa `vi.mock`.
 * - `e2e/bundle.e2e.ts` falla si la salida del build contiene `MARCA_DERIVACION_RAPIDA`.
 *
 * Uso, en un archivo `*.test.ts`:
 *
 *   vi.mock('@qatlas/crypto', async (importarOriginal) =>
 *     (await import('./derivacion-rapida.solo-tests')).conDerivacionRapida(importarOriginal),
 *   );
 */
import { createHash } from 'node:crypto';
import type * as Cripto from '@qatlas/crypto';
import type { EntradaArgon2id, ImplementacionArgon2id } from '@qatlas/crypto';

/** Lo que busca el test del build: si aparece en la salida, la derivación rápida llegó a la app. */
export const MARCA_DERIVACION_RAPIDA = 'qatlas:derivacion-rapida:solo-tests';

if (process.env.VITEST === undefined) {
  throw new Error(`${MARCA_DERIVACION_RAPIDA}: este módulo es solo para los tests (Vitest).`);
}

/** Cuántas veces se derivó una clave desde una contraseña. Cada test lo pone en 0. */
export const derivaciones = { cantidad: 0 };

/** Determinista y distinta por contraseña, salt y parámetros. No es Argon2id: no protege nada. */
export const derivacionRapida: ImplementacionArgon2id = (entrada: EntradaArgon2id) => {
  derivaciones.cantidad += 1;
  const resumen = createHash('sha512')
    .update(entrada.salt)
    .update(entrada.contrasena)
    .update(
      `${String(entrada.memoriaKiB)}/${String(entrada.iteraciones)}/${String(entrada.paralelismo)}`,
    )
    .digest();
  return Promise.resolve(resumen.subarray(0, entrada.longitud));
};

/** El módulo `@qatlas/crypto` real, con la derivación rápida en las funciones que derivan desde una contraseña. */
export async function conDerivacionRapida(
  importarOriginal: () => Promise<typeof Cripto>,
): Promise<typeof Cripto> {
  const original = await importarOriginal();
  return {
    ...original,
    crearBoveda: (contrasena, opciones) =>
      original.crearBoveda(contrasena, { ...opciones, implementacion: derivacionRapida }),
    abrirBoveda: (contrasena, sellada) =>
      original.abrirBoveda(contrasena, sellada, derivacionRapida),
    cambiarContrasena: (actual, nueva, sellada, opciones) =>
      original.cambiarContrasena(actual, nueva, sellada, {
        ...opciones,
        implementacion: derivacionRapida,
      }),
    crearClavePaquete: (contrasena) => original.crearClavePaquete(contrasena, derivacionRapida),
    abrirClavePaquete: (contrasena, salt, parametros) =>
      original.abrirClavePaquete(contrasena, salt, parametros, derivacionRapida),
  };
}

import { describe, expect, it } from 'vitest';
import { PARAMETROS_POR_DEFECTO, type ImplementacionArgon2id } from './kdf';
import {
  abrirClavePaquete,
  crearClavePaquete,
  generarContrasenaPaquete,
  LARGO_CONTRASENA_PAQUETE,
  normalizarContrasenaPaquete,
} from './paquetes';

/**
 * Argon2id real con los parámetros de producción (solo en «con Argon2id de verdad»): el límite es el de boveda-argon2.test.ts, 30 s por
 * derivación. Con la máquina cargada (8 hilos al 100 % y 2 GiB ocupados, 2026-12-22) el más lento de estos tardó
 * 5,8 s con tres derivaciones.
 */
const limite = (derivaciones: number) => derivaciones * 30_000;

describe('Contraseña de un paquete', () => {
  it('128 bits en base32, en grupos de 4; una nueva cada vez', () => {
    const a = generarContrasenaPaquete();
    expect(LARGO_CONTRASENA_PAQUETE).toBe(26);
    expect(a).toMatch(/^([A-Z2-7]{4}-){6}[A-Z2-7]{2}$/);
    const vistas = new Set(Array.from({ length: 200 }, () => generarContrasenaPaquete()));
    expect(vistas.size).toBe(200);
  });

  it('se acepta con o sin guiones, en minúsculas o con espacios; lo demás, no', () => {
    const a = generarContrasenaPaquete();
    const limpia = a.replaceAll('-', '');
    expect(normalizarContrasenaPaquete(a)).toBe(limpia);
    expect(normalizarContrasenaPaquete(` ${limpia.toLowerCase()} `)).toBe(limpia);
    expect(normalizarContrasenaPaquete(limpia.slice(1))).toBeNull();
    expect(normalizarContrasenaPaquete(`${limpia.slice(1)}1`)).toBeNull();
    expect(normalizarContrasenaPaquete('')).toBeNull();
  });
});

describe('Clave de un paquete', () => {
  // Argon2id de prueba, determinístico y rápido: lo que se prueba acá es el armado, no Argon2id.
  const falso: ImplementacionArgon2id = (e) =>
    Promise.resolve(
      Buffer.from(
        Array.from(
          { length: 32 },
          (_, i) => (e.contrasena[i % e.contrasena.length] ?? 0) ^ (e.salt[i % 16] ?? 0) ^ i,
        ),
      ),
    );

  it('con la misma contraseña, el salt y los parámetros, la misma clave; con otra, otra', async () => {
    const contrasena = generarContrasenaPaquete();
    const nueva = await crearClavePaquete(contrasena, falso);
    const abierta = await abrirClavePaquete(contrasena, nueva.salt, nueva.parametros, falso);
    expect(abierta.equals(nueva.clave)).toBe(true);
    const otra = await abrirClavePaquete(
      generarContrasenaPaquete(),
      nueva.salt,
      nueva.parametros,
      falso,
    );
    expect(otra.equals(nueva.clave)).toBe(false);
  });

  it('no es la KEK: HKDF con su propio info separa la clave del paquete', async () => {
    const contrasena = generarContrasenaPaquete();
    const nueva = await crearClavePaquete(contrasena, falso);
    const kek = await falso({
      contrasena: Buffer.from(contrasena.replaceAll('-', '')),
      salt: nueva.salt,
      memoriaKiB: 0,
      iteraciones: 0,
      paralelismo: 0,
      longitud: 32,
    });
    expect(nueva.clave.equals(kek)).toBe(false);
  });

  it('parámetros por debajo del piso o una contraseña inválida fallan antes de derivar', async () => {
    let llamadas = 0;
    const contador: ImplementacionArgon2id = (e) => {
      llamadas += 1;
      return falso(e);
    };
    const salt = Buffer.alloc(16, 1);
    await expect(
      abrirClavePaquete(
        generarContrasenaPaquete(),
        salt,
        { ...PARAMETROS_POR_DEFECTO, memoriaKiB: 1024 },
        contador,
      ),
    ).rejects.toMatchObject({ codigo: 'PARAMETROS' });
    await expect(
      abrirClavePaquete('corta', salt, PARAMETROS_POR_DEFECTO, contador),
    ).rejects.toMatchObject({
      codigo: 'PARAMETROS',
    });
    expect(llamadas).toBe(0);
  });

  it(
    'con Argon2id de verdad (la implementación de referencia)',
    async () => {
      const contrasena = generarContrasenaPaquete();
      const nueva = await crearClavePaquete(contrasena);
      const abierta = await abrirClavePaquete(contrasena, nueva.salt, nueva.parametros);
      expect(abierta.equals(nueva.clave)).toBe(true);
      expect(nueva.clave).toHaveLength(32);
    },
    limite(2),
  );
});

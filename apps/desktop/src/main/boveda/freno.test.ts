/**
 * El freno de intentos de la bóveda (RN-BOV-02) con el servicio entero, sin depender de cuánto tarda la
 * máquina.
 *
 * Antes estaba en boveda.test.ts con Argon2id real: 7 derivaciones con los parámetros de producción dentro
 * del límite de 5 s de Vitest. Sin carga tardaba 0,5 s; con la máquina cargada pasó los 5 s y falló dos
 * veces. El freno no depende del costo de Argon2id: acá la derivación es rápida y determinista, y además
 * se cuenta. Así se comprueba lo que antes solo se suponía: con la espera vigente no se deriva nada.
 *
 * El mock vale solo para este archivo. Argon2id real lo prueban boveda.test.ts (abrir, rechazar, copias) y
 * el vector de RFC 9106, en Node y en Electron.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EntradaArgon2id } from '@qatlas/crypto';
import { ServicioBoveda } from './servicio';

/** Cuántas veces se derivó una clave desde una contraseña. */
const derivaciones = vi.hoisted(() => ({ cantidad: 0 }));

vi.mock('@qatlas/crypto', async (importarOriginal) => {
  const original = await importarOriginal<typeof import('@qatlas/crypto')>();
  /** Determinista y distinta por contraseña y salt; los parámetros siguen siendo los de producción. */
  const rapida = (entrada: EntradaArgon2id): Promise<Buffer> => {
    derivaciones.cantidad += 1;
    const resumen = createHash('sha512')
      .update(entrada.salt)
      .update(entrada.contrasena)
      .update(`${String(entrada.memoriaKiB)}/${String(entrada.iteraciones)}`)
      .digest();
    return Promise.resolve(resumen.subarray(0, entrada.longitud));
  };
  return {
    ...original,
    crearBoveda: (contrasena: Buffer, opciones = {}) =>
      original.crearBoveda(contrasena, { ...opciones, implementacion: rapida }),
    abrirBoveda: (contrasena: Buffer, sellada: Parameters<typeof original.abrirBoveda>[1]) =>
      original.abrirBoveda(contrasena, sellada, rapida),
  };
});

const CONTRASENA = 'tigre-morado-bajo-la-lluvia-73';
const OTRA = 'cometa-verde-sobre-el-rio-58';

let carpeta: string;
let servicios: ServicioBoveda[];

function servicio(ahora: () => number) {
  const creado = new ServicioBoveda({ carpeta, ahora });
  servicios.push(creado);
  return creado;
}

beforeEach(() => {
  carpeta = mkdtempSync(path.join(os.tmpdir(), 'qatlas-freno-'));
  servicios = [];
  derivaciones.cantidad = 0;
});

afterEach(() => {
  for (const s of servicios) s.bloquear();
  rmSync(carpeta, { recursive: true, force: true });
});

describe('Freno de intentos con el servicio (RN-BOV-02)', () => {
  it('aplica el freno, sobrevive a un reinicio y se reinicia al acertar', async () => {
    let ahora = 1_000_000;
    const reloj = () => ahora;
    const boveda = servicio(reloj);
    await boveda.crear(CONTRASENA, false);
    boveda.bloquear();
    expect(derivaciones.cantidad).toBe(1);

    for (let i = 0; i < 4; i++) {
      expect(await boveda.desbloquear(OTRA)).toEqual({ resultado: 'rechazada', esperaSegundos: 0 });
    }
    expect(await boveda.desbloquear(OTRA)).toEqual({ resultado: 'rechazada', esperaSegundos: 30 });
    // Cada intento fuera de la espera se evaluó.
    expect(derivaciones.cantidad).toBe(6);

    // Con la espera vigente se rechaza hasta la contraseña correcta, sin evaluarla.
    expect(await boveda.desbloquear(CONTRASENA)).toEqual({
      resultado: 'rechazada',
      esperaSegundos: 30,
    });
    expect(derivaciones.cantidad).toBe(6);

    const reiniciada = servicio(reloj);
    expect(reiniciada.esperaSegundos()).toBe(30);

    // Un segundo antes de que venza, sigue frenada y sin evaluar.
    ahora += 29_000;
    expect(await reiniciada.desbloquear(CONTRASENA)).toEqual({
      resultado: 'rechazada',
      esperaSegundos: 1,
    });
    expect(derivaciones.cantidad).toBe(6);

    ahora += 1_000;
    expect(await reiniciada.desbloquear(CONTRASENA)).toEqual({ resultado: 'desbloqueada' });
    expect(derivaciones.cantidad).toBe(7);
    expect(reiniciada.esperaSegundos()).toBe(0);
    expect(existsSync(path.join(carpeta, 'intentos.json'))).toBe(false);
  });

  it('control: la derivación rápida distingue contraseñas (una incorrecta no abre)', async () => {
    const boveda = servicio(() => 1_000_000);
    await boveda.crear(CONTRASENA, false);
    boveda.bloquear();
    expect((await boveda.desbloquear(OTRA)).resultado).toBe('rechazada');
    expect((await boveda.desbloquear(CONTRASENA)).resultado).toBe('desbloqueada');
    expect(derivaciones.cantidad).toBe(3);
  });
});

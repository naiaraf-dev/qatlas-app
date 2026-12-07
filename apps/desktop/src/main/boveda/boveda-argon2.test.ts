/**
 * La bóveda con Argon2id real y los parámetros de producción: lo que depende de la criptografía. El resto de
 * los tests de la bóveda (boveda.test.ts, freno.test.ts) usa la derivación rápida, porque prueba lógica.
 *
 * Cada test tiene un límite explícito, según cuántas derivaciones hace. Medido en un equipo de desarrollo:
 * unos 70 ms por derivación sin carga, y hasta unos 4 s con la máquina saturada (32 hilos de CPU ocupados,
 * el doble de los núcleos). El límite es de 30 s por derivación: holgado para una máquina lenta o un CI
 * cargado, y finito, para que un cuelgue de verdad no pase como lentitud.
 *
 * Los formatos anteriores (formatos-anteriores.test.ts) también usan Argon2id real: sus fixtures se crearon
 * con él.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ServicioBoveda } from './servicio';

const CONTRASENA = 'tigre-morado-bajo-la-lluvia-73';
const OTRA = 'cometa-verde-sobre-el-rio-58';

/** El límite de un test: 30 s por cada derivación real que hace (ver arriba). */
const limite = (derivaciones: number) => derivaciones * 30_000;

let carpeta: string;
let servicios: ServicioBoveda[];

function servicio() {
  const creado = new ServicioBoveda({ carpeta });
  servicios.push(creado);
  return creado;
}

async function creada() {
  const boveda = servicio();
  await boveda.crear(CONTRASENA, false);
  boveda.bloquear();
  return boveda;
}

beforeEach(() => {
  carpeta = mkdtempSync(path.join(os.tmpdir(), 'qatlas-boveda-argon2-'));
  servicios = [];
});

afterEach(() => {
  for (const s of servicios) s.bloquear();
  rmSync(carpeta, { recursive: true, force: true });
});

describe('Bóveda con Argon2id real', () => {
  // La clave que se deriva al crear es la que abre: crear, abrir y volver a abrir.
  it(
    'abre con la contraseña correcta y conserva los datos',
    async () => {
      const boveda = await creada();
      expect(boveda.estado()).toBe('bloqueada');
      expect(await boveda.desbloquear(CONTRASENA)).toEqual({ resultado: 'desbloqueada' });
      expect(boveda.configuracion().bloqueoMinutos).toBe(15);
      expect(await boveda.desbloquear(CONTRASENA)).toEqual({ resultado: 'desbloqueada' });
    },
    limite(3),
  );

  // Otra contraseña da otra clave, y el AEAD de la clave maestra la rechaza sin decir por qué.
  it(
    'rechaza una contraseña incorrecta sin detalles',
    async () => {
      const boveda = await creada();
      const resultado = await boveda.desbloquear(OTRA);
      expect(resultado).toEqual({ resultado: 'rechazada', esperaSegundos: 0 });
      expect(boveda.estado()).toBe('bloqueada');
    },
    limite(2),
  );

  // Los parámetros de Argon2id se validan contra el mínimo antes de derivar (ADR 005).
  it(
    'un archivo sellado con parámetros rebajados no abre, y no se pisa',
    async () => {
      const boveda = await creada();
      const ruta = path.join(carpeta, 'boveda.sellada');
      const sellada = JSON.parse(readFileSync(ruta, 'utf8')) as { kdf: { memoriaKiB: number } };
      sellada.kdf.memoriaKiB = 1024;
      const alterada = JSON.stringify(sellada);
      writeFileSync(ruta, alterada);

      expect(boveda.estado()).toBe('danada');
      expect((await boveda.desbloquear(CONTRASENA)).resultado).toBe('rechazada');
      expect(boveda.estado()).toBe('danada');
      expect(readFileSync(ruta, 'utf8')).toBe(alterada);
    },
    limite(2),
  );
});

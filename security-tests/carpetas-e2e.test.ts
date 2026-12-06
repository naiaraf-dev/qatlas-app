/**
 * Las carpetas de datos de los E2E salen solo de `e2e/carpeta-de-prueba.ts` (diagnóstico de la semana 9b):
 * en el CI de Linux, una carpeta con un prefijo largo dejaba la ruta del socket de Chromium en 111 bytes
 * (máximo 107), la app fallaba cerrado con `perfil-ruta-larga` y el E2E fallaba solo en Linux.
 *
 * Y el cierre de los `afterAll` (`e2e/cerrar.ts`), que no se cae si el `beforeAll` falló.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { baseDeCarpetas, PREFIJO, rutaDelSocket, socketEntra } from '../e2e/carpeta-de-prueba';
import { cerrarTodo } from '../e2e/cerrar';
import { LARGO_MAXIMO_SOCKET } from '../packages/runner/src/motor/diagnostico';

const RAIZ = path.resolve(import.meta.dirname, '..');
const E2E = path.join(RAIZ, 'e2e');
const HELPER = 'carpeta-de-prueba.ts';
const CREA_CARPETA = /\bmkdtemp(Sync)?\s*\(/;

/** El checkout y el temporal de un runner de GitHub Actions en Linux. */
const CHECKOUT_DEL_RUNNER = '/home/runner/work/qatlas-app/qatlas-app';
const TEMPORAL_DEL_RUNNER = '/home/runner/work/_temp';
/** Lo que agrega mkdtemp: seis caracteres al azar. */
const AL_AZAR = 'AbC123';

describe('Carpetas de datos de los E2E', () => {
  const archivos = (readdirSync(E2E, { recursive: true }) as string[]).filter((n) =>
    n.endsWith('.ts'),
  );

  it('ningún E2E crea su carpeta con mkdtemp fuera del helper', () => {
    expect(archivos.length, 'control: se leyeron los E2E').toBeGreaterThan(20);
    const fuera = archivos.filter(
      (n) =>
        path.basename(n) !== HELPER && CREA_CARPETA.test(readFileSync(path.join(E2E, n), 'utf8')),
    );
    expect(fuera).toEqual([]);
    // Control: el patrón encuentra el mkdtemp del helper.
    expect(readFileSync(path.join(E2E, HELPER), 'utf8')).toMatch(CREA_CARPETA);
  });

  it('con el runner de CI, la ruta del socket que sale del helper queda bajo el límite', () => {
    for (const temporal of ['/tmp', TEMPORAL_DEL_RUNNER, `${CHECKOUT_DEL_RUNNER}/tmp`]) {
      const base = baseDeCarpetas('linux', temporal);
      expect(base, temporal).toBe('/tmp');
      const carpeta = `${base}/${PREFIJO}${AL_AZAR}`;
      expect(Buffer.byteLength(rutaDelSocket(carpeta))).toBe(85);
      expect(socketEntra(carpeta, 'linux')).toBe(true);
    }
  });

  it('control: la forma de antes no entraba, y en el checkout tampoco entraría', () => {
    const antes = `/tmp/qatlas-e2e-reporte-ejecucion-${AL_AZAR}`;
    expect(Buffer.byteLength(rutaDelSocket(antes))).toBe(111);
    expect(socketEntra(antes, 'linux')).toBe(false);
    const enElCheckout = `${CHECKOUT_DEL_RUNNER}/${PREFIJO}${AL_AZAR}`;
    expect(Buffer.byteLength(rutaDelSocket(enElCheckout))).toBeGreaterThan(LARGO_MAXIMO_SOCKET);
    expect(socketEntra(enElCheckout, 'linux')).toBe(false);
  });

  it('en Windows no hay socket Unix: la base es el temporal del sistema', () => {
    const temporal = ['C:', 'Users', 'ana', 'AppData', 'Local', 'Temp'].join(
      String.fromCharCode(92),
    );
    expect(baseDeCarpetas('win32', temporal)).toBe(temporal);
    expect(socketEntra(`${temporal}${'x'.repeat(200)}`, 'win32')).toBe(true);
  });
});

describe('Cierre de un afterAll', () => {
  it('saltea lo que el beforeAll no creó y cierra lo demás', async () => {
    const cerrados: string[] = [];
    await cerrarTodo([
      [undefined, () => cerrados.push('navegador')],
      [{}, () => cerrados.push('app')],
      [null, () => cerrados.push('sitio')],
      ['carpeta', () => cerrados.push('carpeta')],
    ]);
    expect(cerrados).toEqual(['app', 'carpeta']);
  });

  it('si un paso falla, igual intenta los siguientes y después informa el error', async () => {
    const cerrados: string[] = [];
    const fallo = new Error('la app no cerró');
    await expect(
      cerrarTodo([
        [{}, () => Promise.reject(fallo)],
        [{}, () => cerrados.push('sitio')],
      ]),
    ).rejects.toBe(fallo);
    expect(cerrados).toEqual(['sitio']);
    await expect(
      cerrarTodo([
        [{}, () => Promise.reject(new Error('uno'))],
        [{}, () => Promise.reject(new Error('dos'))],
      ]),
    ).rejects.toBeInstanceOf(AggregateError);
  });
});

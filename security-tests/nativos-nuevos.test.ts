/**
 * Regla de los 30 días para paquetes nativos (docs/seguridad/dependencias.md), con
 * `scripts/nativos-nuevos.mjs`. Acá, sin red: el registro revisado contra el lockfile y lo instalado, y la
 * regla de las fechas con la consulta al registro de npm simulada. El CI corre además el script con red
 * (`npm run nativos:nuevos`), que consulta las fechas de verdad.
 *
 * El control positivo es el PR de Dependabot #45: Vite 8.4.1 trae `napi-windows-process-start-time` 0.1.0,
 * un binario solo de Windows creado el 2026-11-13. En el CI de Linux no se instala, así que
 * `nativos:verificar` no lo veía y el PR quedaba en verde.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  deOtroRegistro,
  fechaDeCreacion,
  fechasDe,
  nativosDelLock,
  nativosEnDisco,
  problemasDeFecha,
  sinRegistrar,
  unir,
  type Consulta,
  type Lock,
  type RegistroNativos,
} from '../scripts/nativos-nuevos.mjs';

const RAIZ = path.resolve(import.meta.dirname, '..');
const leer = (relativa: string): unknown =>
  JSON.parse(readFileSync(path.join(RAIZ, relativa), 'utf8'));
const LOCK = leer('package-lock.json') as Lock;
const REGISTRO = leer('scripts/nativos-revisados.json') as RegistroNativos;

/** El lockfile del PR #45, reducido a lo que importa. */
const LOCK_45: Lock = {
  packages: {
    '': {},
    'node_modules/vite': {
      version: '8.4.1',
      resolved: 'https://registry.npmjs.org/vite/-/vite-8.4.1.tgz',
      dev: true,
    },
    'node_modules/napi-windows-process-start-time': {
      version: '0.1.0',
      resolved:
        'https://registry.npmjs.org/napi-windows-process-start-time/-/napi-windows-process-start-time-0.1.0.tgz',
      os: ['win32'],
      cpu: ['x64', 'arm64'],
      dev: true,
      optional: true,
    },
  },
};
const CREADO_45 = '2026-11-13T09:02:07.442Z';
const DIA = 86_400_000;
const ahora = (iso: string) => Date.parse(iso);

/** Una consulta al registro simulada: responde lo que se le diga, o falla. */
function registroFalso(respuestas: Record<string, { status: number; cuerpo: unknown } | Error>) {
  const pedidas: string[] = [];
  const consultar: Consulta = (url) => {
    pedidas.push(url);
    const nombre = decodeURIComponent(url.slice('https://registry.npmjs.org/'.length));
    const respuesta = respuestas[nombre];
    if (respuesta === undefined || respuesta instanceof Error) {
      return Promise.reject(respuesta ?? new Error('sin red'));
    }
    return Promise.resolve({
      ok: respuesta.status >= 200 && respuesta.status < 300,
      status: respuesta.status,
      json: () => Promise.resolve(respuesta.cuerpo),
    });
  };
  return { consultar, pedidas };
}

describe('Paquetes nativos: el registro revisado (sin red)', () => {
  const nativos = unir(nativosDelLock(LOCK), nativosEnDisco(RAIZ, LOCK));

  it('cada nativo del lockfile y de lo instalado está en nativos-revisados.json', () => {
    expect(sinRegistrar(nativos, REGISTRO)).toEqual([]);
    expect(deOtroRegistro(nativos, LOCK)).toEqual([]);
    // Los de la app y los que solo se ven en el disco están.
    for (const nombre of [
      'argon2',
      'better-sqlite3-multiple-ciphers',
      '@electron-internal/extract-zip',
    ]) {
      expect(nativos.has(nombre), nombre).toBe(true);
    }
  });

  it('el registro no guarda paquetes que ya no están: cada entrada se revisó para algo que se usa', () => {
    const enElLock = new Set(
      Object.keys(LOCK.packages ?? {}).map((clave) =>
        clave.slice(clave.lastIndexOf('node_modules/') + 13),
      ),
    );
    const sobran = Object.keys(REGISTRO.paquetes ?? {}).filter((nombre) => !enElLock.has(nombre));
    expect(sobran).toEqual([]);
    for (const [nombre, entrada] of Object.entries(REGISTRO.paquetes ?? {})) {
      expect(entrada.motivo, nombre).toMatch(/\S/);
      expect(entrada.revisado, nombre).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(['app', 'desarrollo'], nombre).toContain(entrada.uso);
    }
  });

  it('control (#45): un binario solo de Windows se detecta por el lockfile, aunque no esté instalado', () => {
    const del45 = nativosDelLock(LOCK_45);
    expect([...del45.keys()]).toEqual(['napi-windows-process-start-time']);
    expect(sinRegistrar(del45, REGISTRO)).toEqual([
      'napi-windows-process-start-time (binario por plataforma (os/cpu)): no está en scripts/nativos-revisados.json',
    ]);
  });

  it('control: un paquete con un .node que el lockfile no marca se detecta en lo instalado', () => {
    const raiz = mkdtempSync(path.join(os.tmpdir(), 'qatlas-nativos-'));
    try {
      const conBinario = path.join(raiz, 'node_modules/universal-nativo/lib');
      mkdirSync(conBinario, { recursive: true });
      writeFileSync(path.join(conBinario, 'enlace.node'), 'x');
      mkdirSync(path.join(raiz, 'node_modules/solo-js'), { recursive: true });
      writeFileSync(path.join(raiz, 'node_modules/solo-js/index.js'), 'x');
      const lock: Lock = {
        packages: { 'node_modules/universal-nativo': {}, 'node_modules/solo-js': {} },
      };
      expect([...nativosEnDisco(raiz, lock).keys()]).toEqual(['universal-nativo']);
    } finally {
      rmSync(raiz, { recursive: true, force: true });
    }
  });

  it('un nativo de otro registro falla: su fecha no se puede comprobar en npm', () => {
    const lock: Lock = {
      packages: {
        'node_modules/otro': { os: ['linux'], resolved: 'https://npm.example.com/otro-1.0.0.tgz' },
      },
    };
    expect(deOtroRegistro(nativosDelLock(lock), lock)).toEqual([
      'otro: no viene del registro público de npm',
    ]);
  });
});

describe('Paquetes nativos: 30 días desde su creación en npm', () => {
  const del45 = nativosDelLock(LOCK_45);

  it('control (#45): con 23 días falla; a los 30 días pasa', () => {
    const fechas = new Map<string, string | Error>([
      ['napi-windows-process-start-time', CREADO_45],
    ]);
    expect(problemasDeFecha(del45, fechas, REGISTRO, ahora('2026-12-06T12:00:00Z'))).toEqual([
      'napi-windows-process-start-time: se publicó hace 23 días (2026-11-13); los paquetes nativos nuevos esperan 30',
    ]);
    expect(
      problemasDeFecha(del45, fechas, REGISTRO, Date.parse(CREADO_45) + 30 * DIA - 1),
    ).toHaveLength(1);
    expect(problemasDeFecha(del45, fechas, REGISTRO, Date.parse(CREADO_45) + 30 * DIA)).toEqual([]);
  });

  it('una excepción anotada en el registro deja pasar uno nuevo; una vacía no', () => {
    const fechas = new Map<string, string | Error>([
      ['napi-windows-process-start-time', CREADO_45],
    ]);
    const con = (excepcion: string): RegistroNativos => ({
      paquetes: { 'napi-windows-process-start-time': { excepcion } },
    });
    const hoy = ahora('2026-12-06T12:00:00Z');
    expect(
      problemasDeFecha(del45, fechas, con('Urgencia de seguridad: ver dependencias.md'), hoy),
    ).toEqual([]);
    expect(problemasDeFecha(del45, fechas, con('  '), hoy)).toHaveLength(1);
  });

  it('falla cerrado: sin fecha, con un error, una fecha inválida o en el futuro', () => {
    const hoy = ahora('2026-12-06T12:00:00Z');
    const casos: [string, string | Error | undefined][] = [
      ['sin respuesta', undefined],
      ['error de red', new Error('sin red')],
      ['texto', 'ayer'],
      ['futura', '2027-01-01T00:00:00.000Z'],
    ];
    for (const [caso, valor] of casos) {
      const fechas = new Map<string, string | Error>();
      if (valor !== undefined) fechas.set('napi-windows-process-start-time', valor);
      expect(problemasDeFecha(del45, fechas, REGISTRO, hoy), caso).toHaveLength(1);
    }
  });

  it('la fecha sale de time.created del registro público de npm, y cada falla de la consulta queda como error', async () => {
    const { consultar, pedidas } = registroFalso({
      'napi-windows-process-start-time': { status: 200, cuerpo: { time: { created: CREADO_45 } } },
      '@scope/caido': { status: 503, cuerpo: {} },
      'sin-fecha': { status: 200, cuerpo: { name: 'sin-fecha' } },
      'sin-red': new Error('getaddrinfo ENOTFOUND'),
    });
    expect(await fechaDeCreacion('napi-windows-process-start-time', consultar)).toBe(CREADO_45);
    expect(pedidas).toEqual(['https://registry.npmjs.org/napi-windows-process-start-time']);

    const fechas = await fechasDe(['@scope/caido', 'sin-fecha', 'sin-red'], consultar);
    expect(pedidas).toContain('https://registry.npmjs.org/@scope%2fcaido');
    for (const nombre of ['@scope/caido', 'sin-fecha', 'sin-red']) {
      expect(fechas.get(nombre), nombre).toBeInstanceOf(Error);
    }
    const nativos = new Map([
      ['@scope/caido', { claves: [], motivo: 'x' }],
      ['sin-fecha', { claves: [], motivo: 'x' }],
      ['sin-red', { claves: [], motivo: 'x' }],
    ]);
    const problemas = problemasDeFecha(nativos, fechas, REGISTRO, ahora('2026-12-06T12:00:00Z'));
    expect(problemas).toHaveLength(3);
    expect(problemas.every((p) => p.includes('no se pudo consultar su fecha de publicación'))).toBe(
      true,
    );
  });

  it('el CI corre el control con red, y sin seguir de largo si falla', () => {
    const paquete = leer('package.json') as { scripts: Record<string, string> };
    expect(paquete.scripts['nativos:nuevos']).toBe('node scripts/nativos-nuevos.mjs');
    const ci = readFileSync(path.join(RAIZ, '.github/workflows/ci.yml'), 'utf8');
    const paso =
      /\n( +)- name: Paquetes nativos nuevos[^\n]*\n((?:\1 {2}.*\n)+)/.exec(ci)?.[2] ?? '';
    expect(paso).toContain('run: npm run nativos:nuevos');
    expect(paso).not.toContain('continue-on-error');
  });
});

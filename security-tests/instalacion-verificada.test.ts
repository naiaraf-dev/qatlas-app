/**
 * D5 (ADR 020 y 051): la app instalada verifica su navegador. Completo una vez por versión contra el
 * hash registrado; en cada desbloqueo, solo chrome.exe contra lo guardado. Si no coincide, no se pueda
 * leer o todavía se está verificando, no se ejecuta nada.
 *
 * El hash de carpeta tiene que ser el mismo de `scripts/verificar-navegador.mjs`: se compara con él sobre
 * una carpeta armada, con su control (un byte cambiado cambia el hash).
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { afterAll, describe, expect, it } from 'vitest';
import {
  ControlInstalacion,
  hashDeArchivo,
  hashDeCarpeta,
  verificarInstalacion,
  type ResultadoVerificacion,
  type VerificacionGuardada,
} from '../apps/desktop/src/main/security/instalacion';

const RAIZ = path.resolve(import.meta.dirname, '..');
const carpeta = mkdtempSync(path.join(os.tmpdir(), 'qatlas-instalacion-'));
afterAll(() => {
  rmSync(carpeta, { recursive: true, force: true });
});

/** Una carpeta de navegadores de mentira: chromium-1234 con chrome-win64/chrome.exe y otros archivos. */
function navegadores(nombre: string, cambio = ''): string {
  const raiz = path.join(carpeta, nombre);
  const revision = path.join(raiz, 'chromium-1234');
  mkdirSync(path.join(revision, 'chrome-win64', 'locales'), { recursive: true });
  writeFileSync(path.join(revision, 'chrome-win64', 'chrome.exe'), `ejecutable${cambio}`);
  writeFileSync(path.join(revision, 'chrome-win64', 'chrome.dll'), 'biblioteca');
  writeFileSync(path.join(revision, 'chrome-win64', 'locales', 'es.pak'), 'textos');
  writeFileSync(path.join(revision, 'INSTALLATION_COMPLETE'), String(Math.random()));
  return raiz;
}

const BASE = navegadores('base');
const REVISION = path.join(BASE, 'chromium-1234');

describe('Hash de carpeta del navegador', () => {
  it('no cuenta los archivos que escribe Playwright al instalar', async () => {
    const antes = await hashDeCarpeta(REVISION);
    expect(antes).toMatch(/^[0-9a-f]{64}$/);
    writeFileSync(path.join(REVISION, 'INSTALLATION_COMPLETE'), 'otro');
    expect(await hashDeCarpeta(REVISION)).toBe(antes);
  });

  it('control: un byte distinto en cualquier archivo cambia el hash', async () => {
    const otra = path.join(navegadores('otra', 'X'), 'chromium-1234');
    expect(await hashDeCarpeta(otra)).not.toBe(await hashDeCarpeta(REVISION));
  });

  it(
    'sobre el navegador real da el hash registrado (el mismo algoritmo que verificar-navegador.mjs)',
    { timeout: 120_000 },
    async () => {
      const ejecutable = chromium.executablePath();
      const partes = ejecutable.split(path.sep);
      const indice = partes.findIndex((p) => /^chromium-\d+$/.test(p));
      expect(indice, 'falta el navegador de pruebas: npm run navegador:instalar').toBeGreaterThan(
        0,
      );
      const registro = JSON.parse(
        readFileSync(path.join(RAIZ, 'scripts/navegador-hashes.json'), 'utf8'),
      ) as Record<string, Record<string, string> | undefined>;
      const esperado = registro[partes[indice] ?? '']?.[`${process.platform}-${process.arch}`];
      expect(esperado).toMatch(/^[0-9a-f]{64}$/);
      expect(await hashDeCarpeta(partes.slice(0, indice + 1).join(path.sep))).toBe(esperado);
    },
  );
});

describe('Verificación al desbloquear', () => {
  const opciones = async () => ({
    registrado: { revision: 'chromium-1234', hashCarpeta: await hashDeCarpeta(REVISION) },
    carpetaNavegadores: BASE,
    version: '1.0.0',
    plataforma: 'win32' as const,
  });

  it('control positivo: sin nada guardado, verifica completo y guarda versión y chrome.exe', async () => {
    const resultado = await verificarInstalacion({ ...(await opciones()), guardada: null });
    expect(resultado).toEqual({
      estado: 'verificada',
      completa: true,
      guardar: {
        version: '1.0.0',
        chromeSha256: await hashDeArchivo(path.join(REVISION, 'chrome-win64', 'chrome.exe')),
      },
    });
  });

  it('con la misma versión guardada, solo mira chrome.exe (no recorre la carpeta)', async () => {
    const guardada = (await verificarInstalacion({ ...(await opciones()), guardada: null }))
      .guardar;
    let recorrio = false;
    const resultado = await verificarInstalacion({
      ...(await opciones()),
      guardada: guardada ?? null,
      hashCarpeta: () => {
        recorrio = true;
        return Promise.resolve('');
      },
    });
    expect(resultado).toEqual({ estado: 'verificada', completa: false });
    expect(recorrio).toBe(false);
  });

  it.each([
    [
      'otro hash registrado',
      { registrado: { revision: 'chromium-1234', hashCarpeta: '0'.repeat(64) } },
    ],
    ['sin navegador registrado', { registrado: null }],
    [
      'una revisión rara',
      { registrado: { revision: '../chromium-1234', hashCarpeta: '0'.repeat(64) } },
    ],
    ['la carpeta que no existe', { carpetaNavegadores: path.join(carpeta, 'no-existe') }],
    ['una plataforma sin ejecutable conocido', { plataforma: 'darwin' as const }],
  ])('la completa falla cerrado con %s', async (_, cambio) => {
    const resultado = await verificarInstalacion({
      ...(await opciones()),
      guardada: null,
      ...cambio,
    });
    expect(resultado.estado).toBe('alterada');
    expect(resultado.guardar).toBeUndefined();
  });

  it('la rápida detecta un chrome.exe cambiado después de verificar', async () => {
    const guardada: VerificacionGuardada = { version: '1.0.0', chromeSha256: '0'.repeat(64) };
    const resultado = await verificarInstalacion({ ...(await opciones()), guardada });
    expect(resultado).toEqual({ estado: 'alterada', completa: false });
  });

  it('otra versión guardada obliga a la completa', async () => {
    const guardada: VerificacionGuardada = { version: '0.9.0', chromeSha256: '0'.repeat(64) };
    const resultado = await verificarInstalacion({ ...(await opciones()), guardada });
    expect(resultado.completa).toBe(true);
    expect(resultado.estado).toBe('verificada');
  });
});

describe('Control de la instalación', () => {
  const crear = (resultado: Promise<ResultadoVerificacion>, aplica = true) => {
    const guardadas: VerificacionGuardada[] = [];
    const control = new ControlInstalacion({
      aplica,
      verificar: () => resultado,
      guardar: (v) => guardadas.push(v),
    });
    return { control, guardadas };
  };
  const VERIFICADA: ResultadoVerificacion = {
    estado: 'verificada',
    completa: true,
    guardar: { version: '1.0.0', chromeSha256: 'a'.repeat(64) },
  };

  it('en desarrollo no aplica: siempre se puede ejecutar', async () => {
    const { control } = crear(Promise.resolve({ estado: 'alterada', completa: true }), false);
    expect(control.motivo()).toBeNull();
    await control.alDesbloquear(null);
    expect(control.motivo()).toBeNull();
  });

  it('antes de desbloquear y mientras verifica, no se ejecuta; verificada, sí, y se guarda', async () => {
    let terminar: (r: ResultadoVerificacion) => void = () => undefined;
    const { control, guardadas } = crear(new Promise((r) => (terminar = r)));
    expect(control.motivo()).toBe('instalacion-verificando');
    const verificando = control.alDesbloquear(null);
    expect(control.motivo()).toBe('instalacion-verificando');
    terminar(VERIFICADA);
    await verificando;
    expect(control.motivo()).toBeNull();
    expect(guardadas).toEqual([VERIFICADA.guardar]);
  });

  it('le pasa a la verificación lo guardado que recibe al desbloquear', async () => {
    const recibidas: (VerificacionGuardada | null)[] = [];
    const control = new ControlInstalacion({
      aplica: true,
      verificar: (guardada) => {
        recibidas.push(guardada);
        return Promise.resolve(VERIFICADA);
      },
      guardar: () => undefined,
    });
    const guardada = { version: '1.0.0', chromeSha256: 'b'.repeat(64) };
    await control.alDesbloquear(guardada);
    expect(recibidas).toEqual([guardada]);
  });

  it('alterada: no se ejecuta y no se guarda nada', async () => {
    const { control, guardadas } = crear(Promise.resolve({ estado: 'alterada', completa: true }));
    await control.alDesbloquear(null);
    expect(control.motivo()).toBe('instalacion-alterada');
    expect(guardadas).toEqual([]);
  });

  it('si la verificación lanza un error, cuenta como alterada', async () => {
    const { control } = crear(Promise.reject(new Error('sin acceso')));
    await control.alDesbloquear(null);
    expect(control.motivo()).toBe('instalacion-alterada');
  });

  it('un resultado que llega después de bloquear se descarta', async () => {
    let terminar: (r: ResultadoVerificacion) => void = () => undefined;
    const { control, guardadas } = crear(new Promise((r) => (terminar = r)));
    const verificando = control.alDesbloquear(null);
    control.alBloquear();
    terminar(VERIFICADA);
    await verificando;
    expect(control.motivo()).toBe('instalacion-verificando');
    expect(guardadas).toEqual([]);
  });

  it('al bloquear vuelve a «sin verificar»', async () => {
    const { control } = crear(Promise.resolve(VERIFICADA));
    await control.alDesbloquear(null);
    control.alBloquear();
    expect(control.estado()).toBe('sin-verificar');
    expect(control.motivo()).toBe('instalacion-verificando');
  });
});

describe('El proceso principal', () => {
  const fuente = readFileSync(path.join(RAIZ, 'apps/desktop/src/main/index.ts'), 'utf8');

  it('verifica al desbloquear, resetea al bloquear y le pasa el motivo a las ejecuciones', () => {
    expect(fuente).toContain(
      'void dependientes.instalacion?.alDesbloquear(leerInstalacionDe(base));',
    );
    expect(fuente).toContain('dependientes.instalacion?.alBloquear();');
    expect(fuente).toContain('() => instalacion.motivo(),');
    expect(fuente).toContain('aplica: app.isPackaged,');
    expect(fuente).toContain('registrado: __QATLAS_NAVEGADOR__,');
  });
});

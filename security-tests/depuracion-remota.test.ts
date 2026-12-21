/**
 * D10 (ADR 051): QAtlas se cierra al arrancar si recibe un argumento de depuración remota y la fuse de
 * inspección de su propio ejecutable está apagada (el instalado). Si el cable no se puede leer, cuenta
 * como apagada. Sin esos argumentos, el ejecutable no se lee.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  argumentosDeDepuracionRemota,
  CENTINELA_FUSES,
  fuseDeInspeccionEncendida,
  INDICE_FUSE_INSPECCION,
  rechazarDepuracionRemota,
} from '../apps/desktop/src/main/security/depuracion-remota';
import { CENTINELA, FUSES } from '../scripts/fuses.mjs';

const RAIZ = path.resolve(import.meta.dirname, '..');
const EXE = 'C:\\Program Files\\QAtlas\\QAtlas.exe';
const carpeta = mkdtempSync(path.join(os.tmpdir(), 'qatlas-depuracion-'));
afterAll(() => {
  rmSync(carpeta, { recursive: true, force: true });
});

/** Un ejecutable de mentira con el cable de fuses después de `relleno` bytes. */
function ejecutable(valores: string, { relleno = 100, version = 1, sinCentinela = false } = {}) {
  const ruta = path.join(carpeta, `${String(Math.random()).slice(2)}.exe`);
  writeFileSync(
    ruta,
    Buffer.concat([
      Buffer.alloc(relleno, 0x41),
      sinCentinela ? Buffer.alloc(0) : Buffer.from(CENTINELA_FUSES, 'latin1'),
      Buffer.from([version, valores.length]),
      Buffer.from(valores, 'latin1'),
      Buffer.alloc(50, 0x42),
    ]),
  );
  return ruta;
}
const CABLE_INSTALADOR = FUSES.map((f) => (f.valor ? '1' : '0')).join('');
const CABLE_SMOKE = `${CABLE_INSTALADOR.slice(0, 3)}1${CABLE_INSTALADOR.slice(4)}`;

describe('Argumentos de depuración remota', () => {
  it('el centinela y el índice son los de scripts/fuses.mjs', () => {
    expect(CENTINELA_FUSES).toBe(CENTINELA);
    expect(FUSES[INDICE_FUSE_INSPECCION]?.nombre).toBe('EnableNodeCliInspectArguments');
  });

  it.each([
    ['--remote-debugging-port=9222', 'remote-debugging-port'],
    ['--remote-debugging-port=0', 'remote-debugging-port'],
    ['-remote-debugging-port=0', 'remote-debugging-port'],
    ['/remote-debugging-port=0', 'remote-debugging-port'],
    ['--REMOTE-Debugging-Port=1', 'remote-debugging-port'],
    ['--remote-debugging-pipe', 'remote-debugging-pipe'],
    ['--remote-debugging-address=0.0.0.0', 'remote-debugging-address'],
    ['--remote-allow-origins=*', 'remote-allow-origins'],
  ])('detecta %s', (argumento, nombre) => {
    expect(argumentosDeDepuracionRemota([EXE, argumento])).toEqual([nombre]);
  });

  it('no confunde otros argumentos, el ejecutable ni lo que va después de --', () => {
    expect(
      argumentosDeDepuracionRemota([
        'C:\\--remote-debugging-port\\QAtlas.exe',
        '--lang=es',
        'remote-debugging-port',
        '--',
        '--remote-debugging-port=1',
      ]),
    ).toEqual([]);
  });
});

describe('Fuse de inspección del propio ejecutable', () => {
  it('control positivo: el cable del smoke (inspección encendida) se lee como encendida', () => {
    expect(fuseDeInspeccionEncendida(ejecutable(CABLE_SMOKE))).toBe(true);
  });

  it('el cable del instalador se lee como apagada', () => {
    expect(fuseDeInspeccionEncendida(ejecutable(CABLE_INSTALADOR))).toBe(false);
  });

  it('encuentra el centinela partido entre dos bloques', () => {
    for (const relleno of [1, 7, 15, 16, 17, 31]) {
      expect(
        fuseDeInspeccionEncendida(ejecutable(CABLE_SMOKE, { relleno }), 16),
        String(relleno),
      ).toBe(true);
    }
  });

  it.each([
    ['sin centinela', () => ejecutable(CABLE_SMOKE, { sinCentinela: true })],
    ['otra versión del cable', () => ejecutable(CABLE_SMOKE, { version: 2 })],
    ['un cable demasiado corto', () => ejecutable('011')],
    ['la fuse quitada (r)', () => ejecutable(`${CABLE_SMOKE.slice(0, 3)}r${CABLE_SMOKE.slice(4)}`)],
    [
      'un cable truncado al final del archivo',
      () => {
        const ruta = path.join(carpeta, 'truncado.exe');
        writeFileSync(
          ruta,
          Buffer.concat([Buffer.from(CENTINELA_FUSES, 'latin1'), Buffer.from([1])]),
        );
        return ruta;
      },
    ],
    ['un archivo que no existe', () => path.join(carpeta, 'no-existe.exe')],
  ])('falla cerrado (apagada) con %s', (_, crear) => {
    expect(fuseDeInspeccionEncendida(crear())).toBe(false);
  });

  it('sobre el Electron sin empaquetar (inspección encendida) se lee como encendida', () => {
    const nombre = process.platform === 'win32' ? 'electron.exe' : 'electron';
    expect(fuseDeInspeccionEncendida(path.join(RAIZ, 'node_modules/electron/dist', nombre))).toBe(
      true,
    );
  });
});

describe('Rechazo al arrancar', () => {
  it('con argumentos y la fuse apagada, se cierra; encendida, sigue', () => {
    const argv = [EXE, '--remote-debugging-port=0'];
    expect(rechazarDepuracionRemota(argv, ejecutable(CABLE_INSTALADOR))).toBe(true);
    expect(rechazarDepuracionRemota(argv, ejecutable(CABLE_SMOKE))).toBe(false);
  });

  it('con argumentos y un ejecutable ilegible, se cierra (falla cerrado)', () => {
    expect(
      rechazarDepuracionRemota(
        [EXE, '--remote-debugging-pipe'],
        path.join(carpeta, 'no-existe.exe'),
      ),
    ).toBe(true);
  });

  it('sin argumentos de depuración, no lee el ejecutable', () => {
    let leido = false;
    const leer = () => {
      leido = true;
      return false;
    };
    expect(rechazarDepuracionRemota([EXE, '--lang=es'], EXE, leer)).toBe(false);
    expect(leido).toBe(false);
  });

  it('el proceso principal lo comprueba antes que cualquier otra cosa', () => {
    // Sin las líneas de comentario: solo cuenta el código.
    const fuente = readFileSync(path.join(RAIZ, 'apps/desktop/src/main/index.ts'), 'utf8')
      .split('\n')
      .filter((linea) => !/^\s*(\/\/|\/?\*)/.test(linea))
      .join('\n');
    const control = fuente.indexOf('if (rechazarDepuracionRemota(process.argv, process.execPath))');
    expect(control).toBeGreaterThan(-1);
    for (const despues of [
      'app.enableSandbox()',
      'app.requestSingleInstanceLock()',
      'app.whenReady()',
    ]) {
      expect(fuente.indexOf(despues), despues).toBeGreaterThan(control);
    }
  });
});

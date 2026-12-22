/**
 * Fuses de Electron (especificación 3.6, ADR 051): el instalador apaga RunAsNode, NODE_OPTIONS y los
 * argumentos de inspección, enciende la validación del asar, «solo el asar» y el cifrado de cookies.
 * La configuración sale de `scripts/fuses.mjs`; el build y el CI verifican el ejecutable con el mismo lector.
 *
 * Los valores esperados se repiten acá a propósito: un cambio en `fuses.mjs` tiene que cambiar este test.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { configuracion } from '../apps/desktop/instalador/configuracion.mjs';
import { CENTINELA, FUSES, leerFuses, problemasDeFuses } from '../scripts/fuses.mjs';

const RAIZ = path.resolve(import.meta.dirname, '..');

const ESPERADAS = {
  runAsNode: false,
  enableCookieEncryption: true,
  enableNodeOptionsEnvironmentVariable: false,
  enableNodeCliInspectArguments: false,
  enableEmbeddedAsarIntegrityValidation: true,
  onlyLoadAppFromAsar: true,
  loadBrowserProcessSpecificV8Snapshot: false,
  grantFileProtocolExtraPrivileges: false,
};
/** El cable correcto de Electron 45: 9 fuses, la última (WasmTrapHandlers) como viene. */
const CABLE_CORRECTO = '010011001';

/** Un binario de mentira con el cable de fuses en el medio. */
function binario(valores: string, { version = 1, centinelas = 1 } = {}): Buffer {
  const cable = Buffer.concat([
    Buffer.from(CENTINELA, 'latin1'),
    Buffer.from([version, valores.length]),
    Buffer.from(valores, 'latin1'),
  ]);
  const partes = [Buffer.from('MZ relleno antes ')];
  for (let i = 0; i < centinelas; i++) partes.push(cable, Buffer.from(' medio '));
  return Buffer.concat([...partes, Buffer.from(' relleno después')]);
}

describe('Fuses del instalador', () => {
  it('la configuración de electron-builder lleva exactamente estas fuses', () => {
    const config = configuracion({ carpetaNavegador: 'x', revisionNavegador: 'chromium-1' });
    expect(config.electronFuses).toEqual(ESPERADAS);
    expect(FUSES.map((f) => (f.valor ? '1' : '0')).join('')).toBe(CABLE_CORRECTO);
  });

  it('control positivo: el cable correcto no tiene problemas', () => {
    expect(problemasDeFuses(binario(CABLE_CORRECTO))).toEqual([]);
    expect(leerFuses(binario(CABLE_CORRECTO)).valores).toBe(CABLE_CORRECTO);
  });

  it.each(FUSES.map((fuse, i) => [fuse.nombre, i] as const))(
    'detecta %s con el valor contrario',
    (nombre, i) => {
      const contrario = CABLE_CORRECTO.charAt(i) === '1' ? '0' : '1';
      const cambiado = CABLE_CORRECTO.slice(0, i) + contrario + CABLE_CORRECTO.slice(i + 1);
      expect(problemasDeFuses(binario(cambiado))).toEqual([expect.stringContaining(nombre)]);
    },
  );

  it('una fuse quitada (r) también es un problema', () => {
    expect(problemasDeFuses(binario(`r${CABLE_CORRECTO.slice(1)}`))).toEqual([
      'RunAsNode: quitada, se esperaba apagada',
    ]);
  });

  it.each([
    ['una fuse de más (otra versión de Electron)', binario(`${CABLE_CORRECTO}1`), /tiene 10 fuses/],
    ['una de menos', binario(CABLE_CORRECTO.slice(0, 8)), /tiene 8 fuses/],
    ['otra versión del cable', binario(CABLE_CORRECTO, { version: 2 }), /versión de cable/],
    ['el centinela dos veces', binario(CABLE_CORRECTO, { centinelas: 2 }), /más de una vez/],
    ['sin centinela', Buffer.from('MZ sin fuses'), /no se encontró/],
  ])('falla cerrado con %s', (_, datos, esperado) => {
    expect(problemasDeFuses(datos).join(' | ')).toMatch(esperado);
  });

  it('sobre el Electron sin empaquetar (sin fuses aplicadas), el lector las ve encendidas', () => {
    const nombre = process.platform === 'win32' ? 'electron.exe' : 'electron';
    const ejecutable = path.join(RAIZ, 'node_modules/electron/dist', nombre);
    if (!existsSync(ejecutable))
      throw new Error('falta el binario de Electron: npm run setup:native');
    const problemas = problemasDeFuses(readFileSync(ejecutable));
    // Lee el cable real de 9 fuses y ve que no está endurecido.
    expect(problemas).toContain('RunAsNode: encendida, se esperaba apagada');
    expect(problemas).toContain('EnableNodeCliInspectArguments: encendida, se esperaba apagada');
    expect(problemas.join(' | ')).not.toMatch(/fuses y se esperaban/);
  });
});

/**
 * La lectura de la regla de firewall instalada (scripts/probar-instalado.mjs, D7). El CI de Windows la
 * lee con PowerShell después de instalar; acá se prueba la decisión con reglas armadas, con un control
 * por cada propiedad.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CENTINELA, FUSES, leerFuses } from '../scripts/fuses.mjs';
import {
  encenderInspeccion,
  problemasDeDepuracion,
  NOMBRE_DE_LA_REGLA,
  problemasDeLaRegla,
  type ReglaLeida,
} from '../scripts/probar-instalado.mjs';

const RAIZ = path.resolve(import.meta.dirname, '..');
const CHROME =
  'C:\\Program Files\\QAtlas\\resources\\navegadores\\chromium-1234\\chrome-win64\\chrome.exe';
const BIEN: ReglaLeida = {
  Direction: 'Inbound',
  Action: 'Block',
  Enabled: true,
  Profile: 'Any',
  Protocol: 'Any',
  Program: CHROME,
};

describe('Regla de firewall instalada', () => {
  it('control positivo: la regla esperada no tiene problemas (sin distinguir mayúsculas en la ruta)', () => {
    expect(problemasDeLaRegla([BIEN], CHROME)).toEqual([]);
    expect(problemasDeLaRegla([{ ...BIEN, Program: CHROME.toUpperCase() }], CHROME)).toEqual([]);
  });

  it.each([
    ['de salida', { Direction: 'Outbound' }, /entrada/],
    ['que permite', { Action: 'Allow' }, /bloquea/],
    ['desactivada', { Enabled: false }, /activa/],
    ['solo un perfil', { Profile: 'Public' }, /perfiles/],
    ['solo TCP', { Protocol: 'TCP' }, /protocolos/],
    ['para otro programa', { Program: 'C:\\Program Files\\QAtlas\\QAtlas.exe' }, /chrome/],
  ] as const)('detecta una regla %s', (_, cambio, esperado) => {
    expect(problemasDeLaRegla([{ ...BIEN, ...cambio }], CHROME).join(' | ')).toMatch(esperado);
  });

  it('exige exactamente una regla', () => {
    expect(problemasDeLaRegla([], CHROME)).toEqual(['se esperaba una regla y hay 0']);
    expect(problemasDeLaRegla([BIEN, BIEN], CHROME)).toEqual(['se esperaba una regla y hay 2']);
  });

  it('el nombre es el mismo que crea el instalador', () => {
    const nsh = readFileSync(path.join(RAIZ, 'apps/desktop/instalador/instalador.nsh'), 'utf8');
    expect(nsh).toContain(`!define QATLAS_REGLA "${NOMBRE_DE_LA_REGLA}"`);
  });
});

/** Un ejecutable de mentira con el cable dado. */
function binario(valores: string): Buffer {
  return Buffer.concat([
    Buffer.alloc(64, 0x41),
    Buffer.from(CENTINELA, 'latin1'),
    Buffer.from([1, valores.length]),
    Buffer.from(valores, 'latin1'),
    Buffer.alloc(64, 0x42),
  ]);
}
const CABLE = FUSES.map((f) => (f.valor ? '1' : '0')).join('');
const INSPECCION = FUSES.findIndex((f) => f.nombre === 'EnableNodeCliInspectArguments');

describe('Copia del smoke (D9)', () => {
  it('enciende solo la fuse de inspección: un byte distinto', () => {
    const original = binario(CABLE);
    const copia = encenderInspeccion(original);
    const distintos = [...copia].flatMap((b, i) => (b === original[i] ? [] : [i]));
    expect(distintos).toHaveLength(1);
    expect(leerFuses(copia).valores[INSPECCION]).toBe('1');
    expect(leerFuses(original).valores[INSPECCION]).toBe('0');
  });

  it('se niega si el ejecutable de partida no tiene las fuses del instalador', () => {
    const otro = `${CABLE.slice(0, 0)}1${CABLE.slice(1)}`; // RunAsNode encendida
    expect(() => encenderInspeccion(binario(otro))).toThrow(/fuses de partida/);
  });
});

describe('Depuración remota observada (D10)', () => {
  const CERRADA = { salioSola: true, salida: 1, intentos: 900, conexiones: 0, respuesta: false };

  it('control positivo: la app que sale con 1 sin escuchar cumple «rechaza»', () => {
    expect(problemasDeDepuracion('puerto', CERRADA, 'rechaza')).toEqual([]);
    expect(problemasDeDepuracion('pipe', { ...CERRADA, intentos: 0 }, 'rechaza')).toEqual([]);
  });

  it.each([
    ['una sola conexión al puerto', 'puerto', { conexiones: 1 }, /se pudo conectar/],
    ['una respuesta por el pipe', 'pipe', { respuesta: true }, /se pudo conectar/],
    ['otro código de salida', 'puerto', { salida: 0 }, /no salió con 1/],
    ['que siguiera abierta', 'puerto', { salioSola: false, salida: null }, /no salió con 1/],
    ['un puerto que nunca se sondeó', 'puerto', { intentos: 0 }, /no se llegó a sondear/],
  ] as const)('«rechaza» detecta %s', (_, modo, cambio, esperado) => {
    expect(problemasDeDepuracion(modo, { ...CERRADA, ...cambio }, 'rechaza').join(' | ')).toMatch(
      esperado,
    );
  });

  it('«acepta» (el control) exige conexión o respuesta', () => {
    expect(problemasDeDepuracion('puerto', { ...CERRADA, conexiones: 1 }, 'acepta')).toEqual([]);
    expect(problemasDeDepuracion('pipe', { ...CERRADA, respuesta: true }, 'acepta')).toEqual([]);
    expect(problemasDeDepuracion('puerto', CERRADA, 'acepta').join()).toMatch(/control/);
  });
});

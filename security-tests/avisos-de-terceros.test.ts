/**
 * D11 (ADR 051): los avisos de terceros salen de lo que va en el paquete, y el build falla cerrado si una
 * licencia no está permitida o falta su texto. Cada regla, con su control.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  armarAvisosDePaquetes,
  carpetaDelPaquete,
  licenciaAceptada,
  notasCuradas,
  TEXTO_EN_LAS_NOTAS,
  textoDeLicencia,
  type PaqueteLeido,
} from '../scripts/avisos-de-terceros.mjs';

const RAIZ = path.resolve(import.meta.dirname, '..');
const MIT: PaqueteLeido = {
  nombre: 'ejemplo',
  version: '1.0.0',
  licencia: 'MIT',
  repositorio: 'https://example.com/ejemplo',
  texto: 'MIT License\nCopyright (c) Ana',
};

describe('Avisos de terceros', () => {
  it('control positivo: un paquete MIT con su texto da un aviso', () => {
    const { avisos, problemas } = armarAvisosDePaquetes([MIT]);
    expect(problemas).toEqual([]);
    expect(avisos[0]).toContain('--- ejemplo 1.0.0 (MIT)');
    expect(avisos[0]).toContain('Copyright (c) Ana');
  });

  it.each([
    ['una licencia no permitida', { licencia: 'GPL-3.0-only' }, /no permitida/],
    ['sin licencia', { licencia: undefined }, /no permitida o ausente/],
    ['una licencia que no es texto', { licencia: { type: 'MIT' } }, /no permitida/],
    ['MIT sin su texto', { texto: null }, /no trae el texto/],
  ])('falla cerrado con %s', (_, cambio, esperado) => {
    expect(armarAvisosDePaquetes([{ ...MIT, ...cambio }]).problemas.join()).toMatch(esperado);
  });

  it('Apache 2.0 y MPL 2.0 sin archivo remiten al texto completo de las notas', () => {
    const { avisos, problemas } = armarAvisosDePaquetes([
      { ...MIT, licencia: 'Apache-2.0', texto: null },
    ]);
    expect(problemas).toEqual([]);
    expect(avisos[0]).toContain('sección «Apache-2.0»');
  });

  it('los paquetes con el texto en las notas son solo los de la lista, con sus avisos', () => {
    expect(Object.keys(TEXTO_EN_LAS_NOTAS).sort()).toEqual([
      '@zxcvbn-ts/core',
      '@zxcvbn-ts/language-common',
      '@zxcvbn-ts/language-es-es',
    ]);
    const { avisos, problemas } = armarAvisosDePaquetes([
      { ...MIT, nombre: '@zxcvbn-ts/core', texto: null, avisos: '[NOTICE.md]\nDatos' },
    ]);
    expect(problemas).toEqual([]);
    expect(avisos[0]).toContain('sección «zxcvbn-ts»');
    expect(avisos[0]).toContain('[NOTICE.md]');
  });

  it.each([
    ['MIT', 'MIT'],
    ['(MIT OR GPL-3.0)', 'MIT'],
    ['MIT AND BSD-3-Clause', 'MIT AND BSD-3-Clause'],
    ['MIT AND GPL-3.0', null],
    ['GPL-2.0 OR LGPL-3.0', null],
    ['', null],
  ])('la expresión %s se acepta como %s', (expresion, esperado) => {
    expect(licenciaAceptada(expresion)).toBe(esperado);
  });

  it('el texto junta la licencia y los avisos; sin archivo de licencia, la licencia es null', () => {
    const leer = (ruta: string) => `contenido de ${path.basename(ruta)}`;
    expect(
      textoDeLicencia('x', () => ['LICENSE', 'NOTICE.md', 'README.md', 'index.js'], leer),
    ).toEqual({
      licencia: '[LICENSE]\ncontenido de LICENSE\n\n[NOTICE.md]\ncontenido de NOTICE.md',
      avisos: '[NOTICE.md]\ncontenido de NOTICE.md',
    });
    expect(textoDeLicencia('x', () => ['NOTICE.md', 'README.md'], leer).licencia).toBeNull();
    expect(textoDeLicencia('x', () => ['LICENSE-3RD-PARTY.txt'], leer).avisos).toContain(
      'LICENSE-3RD-PARTY.txt',
    );
  });

  it('reconoce la carpeta del paquete en las rutas de los módulos', () => {
    expect(carpetaDelPaquete('/repo/node_modules/react/cjs/react.js')).toBe(
      path.normalize('/repo/node_modules/react'),
    );
    expect(carpetaDelPaquete('C:\\repo\\node_modules\\@scope\\pkg\\dist\\a.js')).toBe(
      path.normalize('C:/repo/node_modules/@scope/pkg'),
    );
    expect(carpetaDelPaquete('/repo/node_modules/a/node_modules/b/index.js')).toBe(
      path.normalize('/repo/node_modules/a/node_modules/b'),
    );
    expect(carpetaDelPaquete('/repo/packages/shared/src/index.ts')).toBeNull();
  });

  it('las notas quitan lo que es solo de desarrollo y tienen la sección de zxcvbn-ts', () => {
    const notas = notasCuradas(readFileSync(path.join(RAIZ, 'THIRD_PARTY_NOTICES.md'), 'utf8'));
    expect(notas).not.toMatch(/tesseract/i);
    expect(notas).toContain('\n## zxcvbn-ts\n');
    expect(notas).toContain('Copyright (c) 2021 @zxcvbn-ts');
    expect(notas).toContain('## Mozilla Public License 2.0');
  });

  it('el build los arma y el instalador los muestra y los copia', () => {
    const paquete = JSON.parse(
      readFileSync(path.join(RAIZ, 'apps/desktop/package.json'), 'utf8'),
    ) as { scripts: Record<string, string> };
    expect(paquete.scripts.build).toMatch(
      /electron-vite build && node \.\.\/\.\.\/scripts\/avisos-de-terceros\.mjs$/,
    );
    const config = readFileSync(
      path.join(RAIZ, 'apps/desktop/instalador/configuracion.mjs'),
      'utf8',
    );
    expect(config).toContain('license: AVISOS,');
    expect(config).toContain("{ from: AVISOS, to: 'THIRD_PARTY_NOTICES.txt' }");
  });
});

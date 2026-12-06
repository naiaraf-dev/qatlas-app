/**
 * La paleta de los documentos sale de los tokens del sistema Índigo, y las plantillas no usan colores
 * sueltos (CLAUDE.md, Diseño).
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  cssDePaleta,
  PALETA_CLARA,
  PALETA_OSCURA,
  TOKENS_DE_LA_PALETA,
  type ColorDeLaPaleta,
  type Paleta,
} from './paleta';

const CARPETA = import.meta.dirname;
const ESTILOS = readFileSync(path.join(CARPETA, '../../renderer/src/styles.css'), 'utf8');

/** Los `--qa-*` de un bloque de `styles.css`. */
function tokensDe(selector: string): Map<string, string> {
  const inicio = ESTILOS.indexOf(`${selector} {`);
  if (inicio < 0) throw new Error(`sin el bloque ${selector}`);
  const bloque = ESTILOS.slice(inicio, ESTILOS.indexOf('}', inicio));
  return new Map(
    [...bloque.matchAll(/--qa-([a-z0-9-]+):\s*([^;]+);/g)].map((m) => [
      m[1] ?? '',
      (m[2] ?? '').trim(),
    ]),
  );
}

function comparar(paleta: Paleta, tokens: Map<string, string>) {
  return (Object.keys(TOKENS_DE_LA_PALETA) as ColorDeLaPaleta[])
    .filter((color) => tokens.get(TOKENS_DE_LA_PALETA[color]) !== paleta[color])
    .map(
      (color) =>
        `${color}: ${paleta[color]} ≠ --qa-${TOKENS_DE_LA_PALETA[color]} ${String(tokens.get(TOKENS_DE_LA_PALETA[color]))}`,
    );
}

describe('Paleta de los documentos', () => {
  it('cada color es su token, en claro y en oscuro', () => {
    const claro = tokensDe(':root');
    const oscuro = tokensDe(":root[data-theme='dark']");
    expect(claro.size, 'control: se leyeron los tokens claros').toBeGreaterThan(20);
    expect(oscuro.size, 'control: se leyeron los tokens oscuros').toBeGreaterThan(20);
    expect(comparar(PALETA_CLARA, claro)).toEqual([]);
    expect(comparar(PALETA_OSCURA, oscuro)).toEqual([]);
  });

  it('control: un color distinto de su token se detecta', () => {
    expect(comparar({ ...PALETA_CLARA, texto: '#000000' }, tokensDe(':root'))).toHaveLength(1);
  });

  it('el CSS lleva el modo oscuro solo cuando se pide (el PDF se imprime claro)', () => {
    expect(cssDePaleta(false)).not.toContain('prefers-color-scheme');
    expect(cssDePaleta(true)).toContain('@media (prefers-color-scheme: dark)');
    expect(cssDePaleta(true)).toContain('--r-critica-texto:#fca5a5');
  });

  it('ninguna plantilla de reportes tiene un color suelto: solo la paleta', () => {
    const hexadecimal = /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i;
    const plantillas = readdirSync(CARPETA).filter(
      (nombre) => nombre.endsWith('.ts') && !nombre.endsWith('.test.ts') && nombre !== 'paleta.ts',
    );
    expect(plantillas.length, 'control: hay plantillas').toBeGreaterThan(3);
    const conColores = plantillas.filter((nombre) =>
      hexadecimal.test(readFileSync(path.join(CARPETA, nombre), 'utf8')),
    );
    expect(conColores).toEqual([]);
    // Control: la paleta misma sí tiene hexadecimales, así que el patrón los encuentra.
    expect(hexadecimal.test(readFileSync(path.join(CARPETA, 'paleta.ts'), 'utf8'))).toBe(true);
  });
});

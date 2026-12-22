/**
 * El CI corre exactamente el npm de `packageManager` (ADR 040), no el que trae Node: cada job que usa npm
 * activa Corepack (`corepack enable npm`) y comprueba la versión (`scripts/version-de-npm.mjs`) antes de
 * cualquier `npm` o `npx`. Corepack verifica lo que baja (firma del registro con sus claves y el tarball
 * contra el integrity firmado): nada del CI puede apagar esa verificación ni cambiar de dónde baja.
 *
 * Cada regla tiene su control: el mismo workflow, cambiado a propósito, tiene que fallar.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  problemaDeHash,
  problemaDeVersion,
  versionDePackageManager,
} from '../scripts/version-de-npm.mjs';

const RAIZ = path.resolve(import.meta.dirname, '..');
const WORKFLOWS = path.join(RAIZ, '.github/workflows');
const ACCION_E2E = path.join(RAIZ, '.github/actions/preparar-e2e/action.yml');

const COREPACK = 'run: corepack enable npm';
const VERSION = 'run: node scripts/version-de-npm.mjs "$(npm --version)"';
/** Variables de Corepack que apagan su verificación, cambian de dónde baja o lo dejan elegir otra versión. */
const PROHIBIDAS =
  /COREPACK_INTEGRITY_KEYS|COREPACK_NPM_REGISTRY|COREPACK_NPM_URL|COREPACK_ENABLE_STRICT|COREPACK_DEFAULT_TO_LATEST|npm (i|install) (-g|--global) npm|npx (--yes )?npm@/;

const sinComentarios = (texto: string) =>
  texto
    .split('\n')
    .filter((l) => !/^\s*#/.test(l))
    .join('\n');

/** Los jobs de un workflow: nombre y bloque (desde `  nombre:` hasta el próximo). */
function jobs(texto: string): { nombre: string; bloque: string }[] {
  const lineas = texto.split('\n');
  const inicio = lineas.findIndex((l) => l === 'jobs:');
  const lista: { nombre: string; bloque: string }[] = [];
  let actual: { nombre: string; lineas: string[] } | null = null;
  for (const linea of lineas.slice(inicio + 1)) {
    const m = /^ {2}([\w-]+):\s*$/.exec(linea);
    if (m?.[1]) {
      if (actual) lista.push({ nombre: actual.nombre, bloque: actual.lineas.join('\n') });
      actual = { nombre: m[1], lineas: [] };
    } else actual?.lineas.push(linea);
  }
  if (actual) lista.push({ nombre: actual.nombre, bloque: actual.lineas.join('\n') });
  return lista;
}

/** Lo que no cumple un job (o la acción compartida). Vacío: está bien. */
function problemasDelBloque(bloque: string): string[] {
  const lineas = sinComentarios(bloque).split('\n');
  // Una línea que corre npm o npx (`cache: npm` no: no lleva argumentos). La comprobación y los nombres
  // de los pasos no cuentan.
  const primerNpm = lineas.findIndex(
    (l) =>
      /(^|[\s"'(|&;])(npm|npx)\s+\S/.test(l) &&
      !l.includes('version-de-npm.mjs') &&
      !/^\s*(- )?name:/.test(l),
  );
  if (primerNpm === -1) return [];
  const accion = lineas.findIndex((l) => l.includes('uses: ./.github/actions/preparar-e2e'));
  if (accion !== -1 && accion < primerNpm) return [];
  const problemas: string[] = [];
  const setupNode = lineas.findIndex((l) => /uses: actions\/setup-node@/.test(l));
  const corepack = lineas.findIndex((l) => l.trim().endsWith(COREPACK));
  const version = lineas.findIndex((l) => l.trim().endsWith(VERSION));
  if (setupNode === -1) problemas.push('usa npm sin setup-node');
  if (corepack === -1) problemas.push('no activa Corepack');
  else if (corepack < setupNode) problemas.push('activa Corepack antes de setup-node');
  if (version === -1) problemas.push('no comprueba la versión de npm');
  else if (version < corepack) problemas.push('comprueba la versión antes de activar Corepack');
  if (corepack > primerNpm || version > primerNpm)
    problemas.push('corre npm antes de activar Corepack y comprobar la versión');
  return problemas;
}

/** Todo lo que no cumplen los workflows y la acción compartida. */
function problemas(workflows: Record<string, string>, accion: string): string[] {
  const lista: string[] = [];
  for (const [archivo, texto] of Object.entries(workflows)) {
    if (PROHIBIDAS.test(sinComentarios(texto)))
      lista.push(`${archivo}: toca la verificación de Corepack`);
    for (const { nombre, bloque } of jobs(texto))
      for (const p of problemasDelBloque(bloque)) lista.push(`${archivo} · ${nombre}: ${p}`);
  }
  if (PROHIBIDAS.test(sinComentarios(accion)))
    lista.push('preparar-e2e: toca la verificación de Corepack');
  for (const p of problemasDelBloque(accion)) lista.push(`preparar-e2e: ${p}`);
  return lista;
}

const reales = Object.fromEntries(
  readdirSync(WORKFLOWS)
    .filter((f) => f.endsWith('.yml'))
    .map((f) => [f, readFileSync(path.join(WORKFLOWS, f), 'utf8')]),
);
const accionReal = readFileSync(ACCION_E2E, 'utf8');

describe('npm del CI: el de packageManager, con Corepack (ADR 040)', () => {
  it('cada job que usa npm activa Corepack y comprueba la versión antes de usarlo', () => {
    expect(problemas(reales, accionReal)).toEqual([]);
    // Testigo: la regla mira de verdad los jobs que usan npm.
    expect(jobs(reales['ci.yml'] ?? '').map((j) => j.nombre)).toContain('calidad');
    expect(problemasDelBloque(accionReal)).toEqual([]);
  });

  it('control: sin Corepack, después de npm ci, sin la comprobación o en la acción, falla', () => {
    const ci = reales['ci.yml'] ?? '';
    const sinCorepack = ci.replace(`        ${COREPACK}\n`, '        run: echo nada\n');
    expect(problemas({ ...reales, 'ci.yml': sinCorepack }, accionReal)).toContain(
      'ci.yml · calidad: no activa Corepack',
    );

    const tarde = ci
      .replace(`      - name: npm de packageManager\n        ${COREPACK}\n`, '')
      .replace('      - run: npm ci\n', `      - run: npm ci\n      - ${COREPACK}\n`);
    expect(tarde).not.toBe(ci);
    expect(problemas({ ...reales, 'ci.yml': tarde }, accionReal)).toContain(
      'ci.yml · calidad: corre npm antes de activar Corepack y comprobar la versión',
    );

    const sinVersion = ci.replace(`        ${VERSION}\n`, '        run: echo nada\n');
    expect(problemas({ ...reales, 'ci.yml': sinVersion }, accionReal)).toContain(
      'ci.yml · calidad: no comprueba la versión de npm',
    );

    const accionSin = accionReal.replace(`      ${COREPACK}\n`, '      run: echo nada\n');
    expect(accionSin).not.toBe(accionReal);
    expect(problemas(reales, accionSin)).toContain('preparar-e2e: no activa Corepack');
  });

  it('control: apagar la verificación de Corepack o bajar otro npm, falla', () => {
    const ci = reales['ci.yml'] ?? '';
    for (const cambio of [
      'env:\n  COREPACK_INTEGRITY_KEYS: 0\n',
      'env:\n  COREPACK_NPM_REGISTRY: https://registro.example.test\n',
    ]) {
      const cambiado = ci.replace('permissions:\n', `${cambio}permissions:\n`);
      expect(problemas({ ...reales, 'ci.yml': cambiado }, accionReal)).toContain(
        'ci.yml: toca la verificación de Corepack',
      );
    }
    const global = accionReal.replace(
      '    - run: npm ci\n',
      '    - run: npm install -g npm@10.9.9\n',
    );
    expect(global).not.toBe(accionReal);
    expect(problemas(reales, global)).toContain('preparar-e2e: toca la verificación de Corepack');
  });
});

describe('scripts/version-de-npm.mjs', () => {
  it('la de packageManager pasa; otra, una ilegible o un packageManager que no es npm, falla', () => {
    expect(versionDePackageManager('npm@10.9.3')).toBe('10.9.3');
    expect(versionDePackageManager(`npm@10.9.3+sha512.${'ab'.repeat(64)}`)).toBe('10.9.3');
    expect(problemaDeVersion('npm@10.9.3', '10.9.3\n')).toBeNull();
    // Control: la que trae Node 22.24.0 en el CI.
    expect(problemaDeVersion('npm@10.9.3', '10.9.9')).toBe(
      'corre npm 10.9.9 y packageManager pide 10.9.3',
    );
    expect(problemaDeVersion('npm@10.9.3', '')).toBe('no se pudo leer la versión de npm que corre');
    expect(problemaDeVersion('pnpm@9.0.0', '10.9.3')).toBe('packageManager no es npm@X.Y.Z');
    expect(problemaDeVersion('npm@^10.9.3', '10.9.3')).toBe('packageManager no es npm@X.Y.Z');
  });

  it('el packageManager del repo es el que se comprueba', () => {
    const paquete = JSON.parse(readFileSync(path.join(RAIZ, 'package.json'), 'utf8')) as {
      packageManager?: string;
    };
    expect(versionDePackageManager(paquete.packageManager)).toBe('10.9.3');
    expect(problemaDeHash(paquete.packageManager)).toBeNull();
  });

  it('packageManager fija el SHA-512 del tarball; sin hash, con otro algoritmo o cortado, falla', () => {
    const hex = 'ab'.repeat(64);
    expect(problemaDeHash(`npm@10.9.3+sha512.${hex}`)).toBeNull();
    for (const malo of [
      'npm@10.9.3',
      `npm@10.9.3+sha256.${hex.slice(0, 64)}`,
      `npm@10.9.3+sha512.${hex.slice(2)}`,
    ])
      expect(problemaDeHash(malo), malo).toBe(
        'packageManager no fija el SHA-512 del tarball de npm',
      );
  });
});

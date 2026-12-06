/**
 * Playwright en una sola versión (ADR 020): `playwright-core` (el motor del runner y de la app) y
 * `@playwright/test` (el de los E2E, que trae su propio `playwright` y `playwright-core`) van siempre en la
 * misma versión exacta, y el lockfile tiene una sola copia de `playwright-core`.
 *
 * Si Dependabot sube una mitad sola, quedan dos copias con versiones distintas: los tipos `Browser` y
 * `BrowserContext` de una no son los de la otra (TS2345, `no-unsafe-call`), y el Chromium verificado por su
 * hash podría no ser el que pide la otra copia. Por eso, además, están en un mismo grupo de
 * `.github/dependabot.yml`.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const RAIZ = path.resolve(import.meta.dirname, '..');

/** Los paquetes de Playwright: se declaran o se instalan siempre en la misma versión. */
const PAQUETES = ['playwright-core', 'playwright', '@playwright/test'] as const;

/** Los package.json del monorepo que pueden declarar Playwright. */
const MANIFIESTOS = [
  'package.json',
  'apps/desktop/package.json',
  'apps/sandbox-site/package.json',
  'packages/runner/package.json',
  'packages/shared/package.json',
  'packages/db/package.json',
  'packages/crypto/package.json',
  'packages/redaction/package.json',
  'packages/importers/package.json',
];

type Lock = { packages: Record<string, { version?: string; link?: boolean }> };

const leer = (relativa: string): unknown =>
  JSON.parse(readFileSync(path.join(RAIZ, relativa), 'utf8'));

/** El nombre del paquete a partir de su clave en el lockfile (`node_modules/@a/b` → `@a/b`). */
const nombreDe = (clave: string) => clave.slice(clave.lastIndexOf('node_modules/') + 13);

/** Las copias instaladas de cada paquete de Playwright: clave del lockfile → versión. */
function copiasEnElLock(lock: Lock): Map<string, Map<string, string>> {
  const copias = new Map<string, Map<string, string>>();
  for (const [clave, entrada] of Object.entries(lock.packages)) {
    if (!clave.includes('node_modules/') || entrada.link) continue;
    const nombre = nombreDe(clave);
    if (!(PAQUETES as readonly string[]).includes(nombre)) continue;
    const porClave = copias.get(nombre) ?? new Map<string, string>();
    porClave.set(clave, entrada.version ?? '');
    copias.set(nombre, porClave);
  }
  return copias;
}

/** Los problemas del lockfile: más de una copia de playwright-core, o versiones distintas. */
function problemasDelLock(lock: Lock): string[] {
  const copias = copiasEnElLock(lock);
  const problemas: string[] = [];
  const core = copias.get('playwright-core');
  if (core?.size !== 1) {
    problemas.push(
      `playwright-core tiene ${String(core?.size ?? 0)} copias: ${[...(core?.keys() ?? [])].join(', ')}`,
    );
  }
  const versiones = new Set([...copias.values()].flatMap((m) => [...m.values()]));
  if (versiones.size > 1) problemas.push(`versiones distintas: ${[...versiones].join(', ')}`);
  return problemas;
}

describe('Playwright en una sola versión (ADR 020)', () => {
  it('cada package.json declara la misma versión exacta para todos los paquetes de Playwright', () => {
    const declaradas: string[] = [];
    for (const manifiesto of MANIFIESTOS) {
      const p = leer(manifiesto) as Record<string, Record<string, string> | undefined>;
      for (const campo of [
        'dependencies',
        'devDependencies',
        'optionalDependencies',
        'peerDependencies',
      ]) {
        for (const paquete of PAQUETES) {
          const version = p[campo]?.[paquete];
          if (version === undefined) continue;
          expect(version, `${manifiesto} ${paquete}`).toMatch(/^\d+\.\d+\.\d+$/);
          declaradas.push(version);
        }
      }
    }
    // El runner, la app y los E2E lo declaran.
    expect(declaradas.length).toBeGreaterThanOrEqual(3);
    expect(new Set(declaradas).size, declaradas.join(', ')).toBe(1);
  });

  it('el lockfile tiene una sola copia de playwright-core, en la versión declarada', () => {
    const lock = leer('package-lock.json') as Lock;
    expect(problemasDelLock(lock)).toEqual([]);
    const declarada = (leer('package.json') as { devDependencies: Record<string, string> })
      .devDependencies['@playwright/test'];
    const copias = copiasEnElLock(lock);
    for (const paquete of PAQUETES) {
      expect([...(copias.get(paquete)?.values() ?? [])], paquete).toEqual([declarada]);
    }
  });

  it('control: con una mitad subida sola (como #39 y #42), el lockfile tiene dos copias y se detecta', () => {
    const lock: Lock = {
      packages: {
        '': {},
        'node_modules/@playwright/test': { version: '1.65.2' },
        'node_modules/playwright': { version: '1.65.2' },
        'node_modules/playwright-core': { version: '1.65.2' },
        'packages/runner/node_modules/playwright-core': { version: '1.65.1' },
        'node_modules/@qatlas/runner': { link: true },
      },
    };
    const problemas = problemasDelLock(lock);
    expect(problemas.some((p) => p.startsWith('playwright-core tiene 2 copias'))).toBe(true);
    expect(problemas.some((p) => p.startsWith('versiones distintas'))).toBe(true);
  });

  it('Dependabot sube los paquetes de Playwright juntos, en un grupo propio', () => {
    const config = readFileSync(path.join(RAIZ, '.github/dependabot.yml'), 'utf8');
    const grupo = /\n {6}playwright:\n(?: {8}.*\n)+/.exec(config)?.[0] ?? '';
    expect(grupo).toContain("- 'playwright-core'");
    expect(grupo).toContain("- '@playwright/test'");
    expect(grupo).toContain("- 'playwright'");
  });
});

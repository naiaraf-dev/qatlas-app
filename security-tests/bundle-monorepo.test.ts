/**
 * Los paquetes del monorepo van dentro del bundle (electron.vite.config.ts): todo lo que el proceso principal
 * y el preload importan de `@qatlas/…` tiene que estar en `WORKSPACE_PACKAGES`, con su subpath. Si falta,
 * electron-vite lo deja externo y la app empaquetada no arranca (pasó con `@qatlas/importers`).
 *
 * Esto mira el código fuente, sin build. `e2e/bundle.e2e.ts` lo comprueba sobre la salida del build.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const RAIZ = path.resolve(import.meta.dirname, '..');
const DESKTOP = path.join(RAIZ, 'apps/desktop');

/** La lista `WORKSPACE_PACKAGES` tal como está escrita en la configuración. */
function paquetesDelBundle(): string[] {
  const config = readFileSync(path.join(DESKTOP, 'electron.vite.config.ts'), 'utf8');
  const lista = /const WORKSPACE_PACKAGES = \[([\s\S]*?)\];/.exec(config)?.[1] ?? '';
  return [...lista.matchAll(/'([^']+)'/g)].map((m) => m[1] ?? '');
}

/** Un import, export o import() de `@qatlas/…`. El grupo 2 marca `import type`, que no llega al bundle. */
const IMPORTACION =
  /(?:^|\n)\s*(import|export)\s+(type\s+)?[^;]*?from\s+'(@qatlas\/[^']+)'|import\(\s*'(@qatlas\/[^']+)'\s*\)/g;

/** Los especificadores de `@qatlas/…` que un texto importa en tiempo de ejecución. */
const especificadores = (texto: string): string[] =>
  [...texto.matchAll(IMPORTACION)].flatMap((m) => (m[2] ? [] : [m[3] ?? m[4] ?? '']));

/** Lo que el código (sin tests) importa de `@qatlas/…`, con el archivo donde aparece. */
function importadosDelMonorepo(carpeta: string): Map<string, string> {
  const encontrados = new Map<string, string>();
  const base = path.join(DESKTOP, carpeta);
  for (const relativo of readdirSync(base, { recursive: true }).map(String)) {
    if (!/\.(ts|tsx|mts|cts)$/.test(relativo) || /\.test\.tsx?$/.test(relativo)) continue;
    const texto = readFileSync(path.join(base, relativo), 'utf8');
    for (const especificador of especificadores(texto)) {
      encontrados.set(especificador, `${carpeta}/${relativo}`);
    }
  }
  return encontrados;
}

describe('Paquetes del monorepo dentro del bundle', () => {
  it('todo lo que importan main y preload de @qatlas/… está en WORKSPACE_PACKAGES', () => {
    const lista = new Set(paquetesDelBundle());
    expect(lista.size).toBeGreaterThan(0);
    const importados = new Map([
      ...importadosDelMonorepo('src/main'),
      ...importadosDelMonorepo('src/preload'),
    ]);
    // El proceso del importador usa el paquete y sus subpaths.
    expect([...importados.keys()].some((e) => e.startsWith('@qatlas/importers'))).toBe(true);
    const faltan = [...importados]
      .filter(([e]) => !lista.has(e))
      .map(([e, donde]) => `${e} (${donde})`);
    expect(faltan).toEqual([]);
  });

  it('control: un subpath que no está en la lista se detecta', () => {
    const lista = new Set(paquetesDelBundle());
    expect(lista.has('@qatlas/importers/inventado')).toBe(false);
    const texto =
      "import { x } from '@qatlas/importers/inventado';\nimport type { Y } from '@qatlas/otro';";
    // El import type no cuenta: no llega al bundle.
    expect(especificadores(texto)).toEqual(['@qatlas/importers/inventado']);
    expect(especificadores("const m = await import('@qatlas/importers/png');")).toEqual([
      '@qatlas/importers/png',
    ]);
  });
});

/**
 * ENT-01: el importador de paquetes corre en un proceso aparte, sin clave maestra ni red (ADR 050).
 * Estático y transitivo: se recorre todo lo que importa la entrada del proceso, también a través de otros
 * paquetes del monorepo, y solo puede llegar a una lista cerrada de módulos. Nada de red, archivos,
 * procesos, `electron`, la base, ni la implementación de Argon2id (la clave llega ya derivada).
 *
 * Control positivo: el mismo recorrido desde el índice de @qatlas/crypto encuentra `argon2`, y desde el
 * servicio de evidencias encuentra `node:fs`. La prueba con el proceso real está en `e2e/paquetes.e2e.ts`.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MensajeAlImportador, MensajeDelImportador } from '@qatlas/importers/paquete';

const RAIZ = path.resolve(import.meta.dirname, '..');
const ENTRADA = path.join(RAIZ, 'packages/importers/src/entrada-importador.ts');

/** Lo único externo a lo que puede llegar el importador. */
const PERMITIDOS = new Set([
  'zod',
  // Decodifica y vuelve a codificar los fotogramas de los videos recibidos (ADR 050). JavaScript puro: el
  // test de abajo verifica que no requiere nada más que sus propios archivos.
  'jpeg-js',
  'node:zlib',
  'node:crypto',
  'node:stream',
  'node:stream/promises',
  'node:buffer',
]);

const importaciones = (texto: string): string[] =>
  [
    ...texto.matchAll(
      /(?:from\s+|import\s*\(\s*|require\s*\(\s*|^import\s+|^export\s+[^'"]*from\s+)['"]([^'"]+)['"]/gm,
    ),
  ].map((m) => m[1] as string);

/** Un módulo del monorepo (`@qatlas/x` o `@qatlas/x/sub`), por los `exports` de su package.json. */
function resolverDelMonorepo(especificador: string): string | null {
  const [, paquete, sub] = /^@qatlas\/([^/]+)(?:\/(.+))?$/.exec(especificador) ?? [];
  if (!paquete) return null;
  for (const carpeta of ['packages', 'apps']) {
    const manifiesto = path.join(RAIZ, carpeta, paquete, 'package.json');
    if (!existsSync(manifiesto)) continue;
    const { exports } = JSON.parse(readFileSync(manifiesto, 'utf8')) as {
      exports: Record<string, string>;
    };
    const destino = exports[sub ? `./${sub}` : '.'];
    return destino ? path.join(RAIZ, carpeta, paquete, destino) : null;
  }
  return null;
}

function resolverRelativo(desde: string, especificador: string): string {
  const base = path.resolve(path.dirname(desde), especificador.replace(/\.js$/, ''));
  for (const candidato of [`${base}.ts`, path.join(base, 'index.ts')]) {
    if (existsSync(candidato)) return candidato;
  }
  throw new Error(`No se resuelve ${especificador} desde ${desde}`);
}

/** Todo lo externo a lo que llega `inicio`, directa o indirectamente, y los archivos recorridos. */
export function alcanzables(inicio: string): { externos: Set<string>; archivos: Set<string> } {
  const externos = new Set<string>();
  const archivos = new Set<string>();
  const pendientes = [inicio];
  while (pendientes.length > 0) {
    const archivo = pendientes.pop() ?? '';
    if (archivos.has(archivo)) continue;
    archivos.add(archivo);
    // Los tipos no se cargan al correr: `import type` no cuenta.
    const texto = readFileSync(archivo, 'utf8').replace(/^import type [^;]+;/gm, '');
    for (const especificador of importaciones(texto)) {
      if (especificador.startsWith('.')) {
        pendientes.push(resolverRelativo(archivo, especificador));
      } else if (especificador.startsWith('@qatlas/')) {
        const destino = resolverDelMonorepo(especificador);
        if (!destino) throw new Error(`Sin export: ${especificador}`);
        pendientes.push(destino);
      } else {
        externos.add(especificador);
      }
    }
  }
  return { externos, archivos };
}

describe('ENT-01 · El importador de paquetes, aislado', () => {
  const { externos, archivos } = alcanzables(ENTRADA);

  it('solo llega a los módulos permitidos: nada de red, archivos, procesos, electron ni Argon2id', () => {
    expect([...externos].filter((m) => !PERMITIDOS.has(m))).toEqual([]);
  });

  it('jpeg-js no requiere nada más que sus propios archivos: ni red, ni archivos, ni procesos', () => {
    const carpeta = path.join(RAIZ, 'node_modules/jpeg-js');
    const fuentes = [
      'index.js',
      ...readdirSync(path.join(carpeta, 'lib')).map((n) => `lib/${n}`),
    ].filter((n) => n.endsWith('.js'));
    expect(fuentes.length, 'control: se leyeron sus fuentes').toBeGreaterThan(2);
    const externos = fuentes.flatMap((n) =>
      importaciones(readFileSync(path.join(carpeta, n), 'utf8')).filter((m) => !m.startsWith('./')),
    );
    expect(externos).toEqual([]);
  });

  it('no llega a la base, a la bóveda ni al proceso principal', () => {
    const prohibidos = archivos.size > 0 ? [...archivos].map((a) => path.relative(RAIZ, a)) : [];
    expect(prohibidos.filter((a) => /packages[\\/]db|apps[\\/]desktop/.test(a))).toEqual([]);
    // Control: el recorrido sí pasó por el descifrado de archivos y el esquema.
    expect(prohibidos.some((a) => a.endsWith(path.join('crypto', 'src', 'archivos.ts')))).toBe(
      true,
    );
  });

  it('control: desde el índice de @qatlas/crypto se llega a argon2; desde las evidencias, a node:fs', () => {
    expect(
      alcanzables(path.join(RAIZ, 'packages/crypto/src/index.ts')).externos.has('argon2'),
    ).toBe(true);
    const evidencias = alcanzables(path.join(RAIZ, 'apps/desktop/src/main/evidencias/almacen.ts'));
    expect([...evidencias.externos].some((m) => /^(node:)?fs/.test(m))).toBe(true);
  });

  it('el mensaje de entrada lleva bytes y una clave de 32 bytes, sin contraseña ni nada más', () => {
    const bien = { tipo: 'abrir', paquete: new Uint8Array(1), clave: new Uint8Array(32) };
    expect(MensajeAlImportador.safeParse(bien).success).toBe(true);
    expect(MensajeAlImportador.safeParse({ ...bien, contrasena: 'x' }).success).toBe(false);
    expect(MensajeAlImportador.safeParse({ ...bien, clave: new Uint8Array(16) }).success).toBe(
      false,
    );
  });

  it('lo que vuelve se valida con un esquema cerrado', () => {
    expect(MensajeDelImportador.safeParse({ tipo: 'invalido', motivo: 'manifiesto' }).success).toBe(
      true,
    );
    expect(MensajeDelImportador.safeParse({ tipo: 'invalido', motivo: 'otro' }).success).toBe(
      false,
    );
    expect(
      MensajeDelImportador.safeParse({ tipo: 'invalido', motivo: 'manifiesto', ruta: 'x' }).success,
    ).toBe(false);
  });
});

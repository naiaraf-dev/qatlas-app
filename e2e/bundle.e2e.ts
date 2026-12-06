/**
 * La salida del build (requiere `npm run build` antes), mirada como archivos, sin abrir la app:
 *
 * - Los paquetes del monorepo van dentro del bundle: ni `main` ni `preload` importan `@qatlas/…`. Un paquete
 *   o un subpath que falta en `WORKSPACE_PACKAGES` (electron.vite.config.ts) queda externo y la app no
 *   arranca (pasó con `@qatlas/importers`).
 * - Nada incrustado bajo la CSP (`assetsInlineLimit: 0`, ADR 037): sin URIs `data:` ni `blob:` en el HTML,
 *   el CSS ni el JS del renderer, sin `<script>` ni `<style>` en línea, y las fuentes como archivos.
 * - La derivación rápida de los tests de la bóveda (no es Argon2id) no está en ningún archivo de la salida.
 *
 * Cada regla tiene su control con un texto armado que la viola.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { vigilarProcesos } from './procesos';

const SALIDA = path.resolve(import.meta.dirname, '../apps/desktop/out');

/** Los archivos de una carpeta de la salida, recursivo, con su contenido. */
function archivos(
  carpeta: string,
  extensiones: readonly string[],
): { nombre: string; texto: string }[] {
  return readdirSync(path.join(SALIDA, carpeta), { recursive: true })
    .map(String)
    .filter((n) => extensiones.some((e) => n.endsWith(e)))
    .map((n) => ({ nombre: n, texto: readFileSync(path.join(SALIDA, carpeta, n), 'utf8') }));
}

/** Importaciones de un paquete del monorepo que quedaron externas. */
const IMPORTA_MONOREPO =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*)["'`]@qatlas\/[^"'`]*["'`]/g;

/**
 * La marca de `derivacion-rapida.solo-tests.ts` (MARCA_DERIVACION_RAPIDA). Escrita acá a mano, sin importar
 * el módulo: importarlo fuera de Vitest falla, y la salida no tiene por qué parecerse al fuente.
 */
const MARCA_DERIVACION_RAPIDA = ['qatlas', 'derivacion-rapida', 'solo-tests'].join(':');

/** Una URI incrustada: `data:` con su tipo MIME, o `blob:`. */
const INCRUSTADO = /\bdata:[a-z]+\/[a-z0-9.+-]+[;,]|\bblob:/gi;

test.describe('Salida del build', () => {
  test(
    'main y preload no importan paquetes del monorepo: van dentro del bundle',
    { tag: ['@smoke', '@seguridad'] },
    () => {
      const salida = [
        ...archivos('main', ['.js', '.mjs', '.cjs']),
        ...archivos('preload', ['.js', '.mjs', '.cjs']),
      ];
      // Están el proceso principal, el preload y el proceso aislado del importador.
      const nombres = salida.map((a) => path.basename(a.nombre));
      expect(nombres).toEqual(
        expect.arrayContaining(['index.js', 'index.cjs', 'proceso-importador.js']),
      );
      const externos = salida.flatMap((a) =>
        [...a.texto.matchAll(IMPORTA_MONOREPO)].map((m) => `${a.nombre}: ${m[0]}`),
      );
      expect(externos).toEqual([]);
      // Control: el patrón encuentra las tres formas.
      for (const ejemplo of [
        'import { abrirPaquete } from "@qatlas/importers/paquete";',
        'const m = await import("@qatlas/importers");',
        "const s = require('@qatlas/shared');",
      ]) {
        expect(ejemplo.match(IMPORTA_MONOREPO), ejemplo).not.toBeNull();
      }
    },
  );

  test(
    'el renderer no incrusta nada: sin data: ni blob:, sin script ni style en línea, fuentes como archivos',
    { tag: ['@smoke', '@seguridad'] },
    () => {
      const renderer = archivos('renderer', ['.html', '.css', '.js']);
      const incrustados = renderer.flatMap((a) =>
        [...a.texto.matchAll(INCRUSTADO)].map((m) => `${a.nombre}: ${m[0]}`),
      );
      expect(incrustados).toEqual([]);

      // Sin los comentarios: el de index.html nombra el <style> de React Aria para explicar el marcador.
      const html = (renderer.find((a) => a.nombre === 'index.html')?.texto ?? '').replace(
        /<!--[\s\S]*?-->/g,
        '',
      );
      expect(html).toContain('<div id="root">');
      expect(html).toContain('id="react-aria-pressable-style"');
      // Todo script tiene src; no hay <style> (React Aria encuentra su marcador, ADR 042).
      expect(html).not.toMatch(/<script(?![^>]*\ssrc=)[^>]*>/i);
      expect(html).not.toMatch(/<style\b/i);

      // Las fuentes son archivos y el CSS las pide por su ruta.
      const fuentes = readdirSync(path.join(SALIDA, 'renderer/assets')).filter((n) =>
        n.endsWith('.woff2'),
      );
      expect(fuentes.length).toBeGreaterThan(0);
      const css = renderer
        .filter((a) => a.nombre.endsWith('.css'))
        .map((a) => a.texto)
        .join('\n');
      for (const fuente of fuentes) expect(css, fuente).toContain(fuente);

      // Controles: los patrones encuentran lo que prohíben.
      expect('src: url(data:font/woff2;base64,d09GMgAB)').toMatch(INCRUSTADO);
      expect('img.src = "blob:app://x/1"').toMatch(INCRUSTADO);
      expect('<script>alert(1)</script>').toMatch(/<script(?![^>]*\ssrc=)[^>]*>/i);
      // Un objeto con una propiedad `data` no es una URI.
      expect('{pending:!1,data:null}').not.toMatch(INCRUSTADO);
    },
  );
});

test(
  'la derivación rápida de los tests no está en la salida del build',
  { tag: ['@smoke', '@seguridad'] },
  () => {
    const salida = [
      ...archivos('main', ['.js', '.mjs', '.cjs']),
      ...archivos('preload', ['.js', '.mjs', '.cjs']),
      ...archivos('renderer', ['.html', '.css', '.js']),
    ];
    expect(salida.length).toBeGreaterThan(3);
    const conLaMarca = salida
      .filter((a) => a.texto.includes(MARCA_DERIVACION_RAPIDA))
      .map((a) => a.nombre);
    expect(conLaMarca).toEqual([]);
    // Control: la marca armada es la del módulo, y se encuentra en un texto que la contiene.
    expect(MARCA_DERIVACION_RAPIDA).toBe('qatlas:derivacion-rapida:solo-tests');
    expect(
      `throw new Error("${MARCA_DERIVACION_RAPIDA}: x")`.includes(MARCA_DERIVACION_RAPIDA),
    ).toBe(true);
  },
);

vigilarProcesos(test, import.meta.filename);

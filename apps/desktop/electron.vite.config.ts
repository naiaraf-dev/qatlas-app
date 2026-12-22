import { resolve } from 'node:path';
import optimizeLocales from '@react-aria/optimize-locales-plugin';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'electron-vite';
import { paquetesIncluidos } from '../../scripts/avisos-de-terceros.mjs';
import { navegadorRegistrado } from '../../scripts/navegador-registrado.mjs';
import { manifiestoRegistrado } from '../../scripts/nativos.mjs';
import { manifiestoCompilado } from '../../scripts/compilar-nativos.mjs';

// Los paquetes del monorepo se incluyen en el bundle (no se externalizan),
// así la app empaquetada no depende de node_modules del workspace.
const WORKSPACE_PACKAGES = [
  '@qatlas/shared',
  '@qatlas/shared/contrasena',
  '@qatlas/shared/dominios',
  '@qatlas/crypto',
  '@qatlas/crypto/archivos',
  '@qatlas/redaction',
  '@qatlas/db',
  '@qatlas/runner',
  '@qatlas/importers',
  '@qatlas/importers/png',
  '@qatlas/importers/video',
  '@qatlas/importers/paquete',
];

/**
 * Los módulos nativos de esta plataforma, con el SHA-256 REGISTRADO y revisado (ADR 007), no el que
 * tenga el disco. Antes, lo instalado de todas las plataformas se compara con el registro: si algo no
 * coincide, o esta plataforma no está registrada, el build falla.
 */
const manifiestoNativos = () => {
  const raiz = resolve(import.meta.dirname, '../..');
  const destino = `${process.platform}-${process.arch}`;
  const modo = process.env.QATLAS_NATIVOS;
  // El instalador (D3): los compilados desde el tarball, con su hash de scripts/nativos-compilados.json, en
  // build/Release. Lo arma solo el CI, con los compilados de nativos.yml (construir-instalador.mjs).
  if (modo === 'compilados') return manifiestoCompilado(raiz, destino);
  if (modo !== undefined) throw new Error('QATLAS_NATIVOS solo admite «compilados»');
  return manifiestoRegistrado(raiz, destino);
};

// `mode` es development solo con `electron-vite dev`: las herramientas de desarrollo y el menú por
// defecto existen solo ahí (especificación 3.6), también en un build sin empaquetar.
export default defineConfig(({ mode }) => ({
  main: {
    // El driver de Drizzle importa 'better-sqlite3'; acá se usa la variante con SQLCipher (ADR 006).
    resolve: { alias: { 'better-sqlite3': 'better-sqlite3-multiple-ciphers' } },
    plugins: [paquetesIncluidos(resolve(import.meta.dirname, '../..'), 'main')],
    define: {
      __QATLAS_NATIVOS__: JSON.stringify(manifiestoNativos()),
      // El navegador registrado de esta plataforma, para que la app instalada lo verifique (D5).
      __QATLAS_NAVEGADOR__: JSON.stringify(
        navegadorRegistrado(
          resolve(import.meta.dirname, '../..'),
          `${process.platform}-${process.arch}`,
        ),
      ),
      __QATLAS_DESARROLLO__: JSON.stringify(mode === 'development'),
    },
    build: {
      externalizeDeps: { exclude: WORKSPACE_PACKAGES },
      rolldownOptions: {
        input: {
          index: resolve(import.meta.dirname, 'src/main/index.ts'),
          // Procesos aparte (ADR 016 y 017): no importan ni la base ni las claves.
          'proceso-proxy': resolve(
            import.meta.dirname,
            '../../packages/runner/src/red/entrada-proxy.ts',
          ),
          'proceso-runner': resolve(
            import.meta.dirname,
            '../../packages/runner/src/motor/entrada-runner.ts',
          ),
          // Abre los paquetes recibidos: sin clave maestra, sin red y sin archivos (ENT-01, ADR 050).
          'proceso-importador': resolve(
            import.meta.dirname,
            '../../packages/importers/src/entrada-importador.ts',
          ),
        },
      },
    },
  },
  preload: {
    plugins: [paquetesIncluidos(resolve(import.meta.dirname, '../..'), 'preload')],
    build: {
      // Con sandbox: true, el preload debe ser un único archivo CommonJS sin
      // dependencias externas (Electron no permite require de node_modules).
      externalizeDeps: false,
      isolatedEntries: true,
      rolldownOptions: {
        input: { index: resolve(import.meta.dirname, 'src/preload/index.ts') },
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    root: resolve(import.meta.dirname, 'src/renderer'),
    plugins: [
      react(),
      tailwindcss(),
      // Solo las traducciones en español de React Aria (ADR 042). es-AR usa las de es-ES: el mismo idioma.
      optimizeLocales.vite({ locales: ['es-ES'] }),
      paquetesIncluidos(resolve(import.meta.dirname, '../..'), 'renderer'),
    ],
    build: {
      rolldownOptions: {
        input: { index: resolve(import.meta.dirname, 'src/renderer/index.html') },
      },
      // Sin mapas de código en producción: no exponen el código fuente.
      sourcemap: false,
      minify: true,
      // Nada se incrusta como data: (Vite lo hace con los archivos de menos de 4 KB, como un subconjunto
      // de una fuente): la CSP no admite data:, y ese archivo quedaba bloqueado.
      assetsInlineLimit: 0,
    },
  },
}));

/**
 * Lista permitida de scripts de instalación (especificación 3.11).
 *
 * .npmrc tiene `ignore-scripts=true`, así que ningún paquete ejecuta código al
 * instalarse. Los que realmente lo necesitan se listan acá, con el motivo, y se
 * ejecutan de forma explícita con `npm run setup:native`.
 *
 * Para agregar un paquete: justificarlo en el PR y revisar qué hace su script.
 *
 * Antes de correr cualquier script, verifica los binarios que esos scripts ejecutan
 * (`BINARIOS_DE_INSTALACION` en scripts/nativos.mjs, como el .node de
 * @electron-internal/extract-zip que usa el install.js de Electron) contra
 * scripts/nativos-hashes.json. Si algo no coincide, o este destino no tiene hash
 * registrado, no corre nada (falla cerrado).
 *
 *   node scripts/allowed-install-scripts.mjs              (npm run setup:native)
 *   node scripts/allowed-install-scripts.mjs --raiz <c>   otra raíz (lo usan los tests)
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { destinoActual, verificarBinariosDeInstalacion } from './nativos.mjs';

const argumentos = process.argv.slice(2);
const indiceRaiz = argumentos.indexOf('--raiz');
const raiz =
  indiceRaiz >= 0
    ? path.resolve(argumentos[indiceRaiz + 1] ?? '.')
    : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(raiz, 'package.json'));

const ALLOWED = [
  {
    pkg: 'electron',
    script: 'install.js',
    reason: 'Descarga el binario de Electron verificando su checksum SHA-256.',
  },
  // argon2 (`install: node-gyp-build`) y better-sqlite3-multiple-ciphers (`binding.gyp`) no están acá:
  // su compilación no hace falta y no se ejecuta. Usan los binarios precompilados de sus paquetes, y cada
  // .node está en scripts/nativos-hashes.json (ADR 005, 006 y 007). Agregar un paquete acá hace fallar
  // security-tests/scripts-de-instalacion.test.ts hasta que se consulte. Semana 10: compilar SQLCipher
  // desde fuente para los instaladores.
];

// Primero los binarios que esos scripts van a ejecutar: si no se pueden verificar, no corre ninguno.
let problemas;
try {
  problemas = verificarBinariosDeInstalacion(raiz, destinoActual());
} catch (error) {
  problemas = [
    `no se pudieron verificar: ${error instanceof Error ? error.message : String(error)}`,
  ];
}
if (problemas.length > 0) {
  console.error('[setup] Binarios de instalación que no coinciden con el registro (ADR 007):');
  for (const problema of problemas) console.error(`[setup] - ${problema}`);
  console.error('[setup] No se corrió ningún script de instalación.');
  process.exit(1);
}
console.log('[setup] Binarios de instalación verificados contra scripts/nativos-hashes.json.');

for (const { pkg, script, reason } of ALLOWED) {
  let pkgDir;
  try {
    pkgDir = path.dirname(
      require.resolve(`${pkg}/package.json`, {
        paths: [path.join(raiz, 'apps/desktop'), raiz],
      }),
    );
  } catch {
    console.warn(`[setup] ${pkg} no está instalado; se omite.`);
    continue;
  }
  const file = path.join(pkgDir, script);
  if (!existsSync(file)) {
    console.error(`[setup] No se encontró ${file}`);
    process.exit(1);
  }
  console.log(`[setup] ${pkg}: ${reason}`);
  execFileSync(process.execPath, [file], { cwd: pkgDir, stdio: 'inherit' });
}

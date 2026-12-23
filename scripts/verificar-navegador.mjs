/**
 * Verifica que el Chromium instalado sea el mismo de la primera descarga (ADR 020): Playwright solo
 * compara el tamaño de lo que baja, sin un hash. Sirve para desarrollo y CI; los instaladores llevan el
 * navegador adentro, firmado (semana 10).
 *
 * Es una confianza en el primer uso: protege de un cambio posterior, no de que esa primera descarga
 * ya estuviera alterada.
 *
 *   node scripts/verificar-navegador.mjs            verifica
 *   node scripts/verificar-navegador.mjs --calcular imprime el hash de esta plataforma, para registrarlo
 *
 * Mira la carpeta que usa Playwright (`PLAYWRIGHT_BROWSERS_PATH`), venga de una descarga o de la caché
 * del CI: lo restaurado de la caché se verifica igual (ADR 044).
 */
import { lstatSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { carpetaDelNavegador, hashDeCarpeta } from './inventario-carpeta.mjs';

const raiz = path.resolve(import.meta.dirname, '..');
const require = createRequire(path.join(raiz, 'packages/runner/package.json'));
const { chromium } = require('playwright-core');

// `--registro <archivo>`: otro registro, solo para los tests (security-tests/cache-ci.test.ts).
const indiceRegistro = process.argv.indexOf('--registro');
const REGISTRO =
  indiceRegistro >= 0
    ? path.resolve(process.argv[indiceRegistro + 1] ?? '')
    : path.join(raiz, 'scripts/navegador-hashes.json');
const plataforma = `${process.platform}-${process.arch}`;
const ejecutable = chromium.executablePath();
let ubicacion;
try {
  ubicacion = carpetaDelNavegador(ejecutable);
  lstatSync(ejecutable);
} catch {
  console.error('Falta el navegador de pruebas. Instalalo con: npm run navegador:instalar');
  process.exit(1);
}

const { carpeta, revision } = ubicacion;
const actual = await hashDeCarpeta(carpeta);

if (process.argv.includes('--calcular')) {
  console.log(`${revision} ${plataforma} ${actual}`);
  process.exit(0);
}

const registro = JSON.parse(readFileSync(REGISTRO, 'utf8'));
const esperado = registro[revision]?.[plataforma];
if (!esperado) {
  console.error(`No hay un hash registrado para ${revision} en ${plataforma}: ${actual}`);
  process.exit(1);
}
if (esperado !== actual) {
  console.error(`El navegador ${revision} no coincide con la primera descarga.`);
  process.exit(1);
}
console.log(`Navegador verificado: ${revision} (${plataforma}).`);

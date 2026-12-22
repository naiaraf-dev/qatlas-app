/**
 * Arma el instalador de Windows (ADR 051). Corre después de `npm run build` (que ya verificó los nativos y
 * los binarios de build):
 *
 * 1. Verifica el navegador (ADR 020): el que va en el instalador es el registrado.
 * 2. Prepara NSIS y 7-Zip verificados por hash (`herramientas-build.mjs`): electron-builder no
 *    descarga nada.
 * 3. Instala la guardia de procesos: solo corren esas herramientas, con su hash, y lo que genera el build.
 * 4. Corre electron-builder con `apps/desktop/instalador/configuracion.mjs`.
 * 5. Verifica las fuses del ejecutable empaquetado (`scripts/fuses.mjs`) y el contenido del asar y de lo
 *    desempaquetado (`scripts/contenido-del-paquete.mjs`).
 *
 * Al final imprime lo que se lanzó (solo nombres de archivo). Si algo falla, sale con 1.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AVISOS, configuracion, FIRMA } from '../apps/desktop/instalador/configuracion.mjs';
import { verificarCarpeta } from './contenido-del-paquete.mjs';
import { problemasDeFuses } from './fuses.mjs';
import { instalarGuardia } from './guardia-procesos.mjs';
import { prepararHerramientas } from './herramientas-build.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ESCRITORIO = path.join(RAIZ, 'apps/desktop');

function navegador() {
  // Antes de la guardia: verificar el navegador es un proceso de Node aparte.
  execFileSync(process.execPath, [path.join(RAIZ, 'scripts/verificar-navegador.mjs')], {
    stdio: 'inherit',
  });
  const requerir = createRequire(path.join(RAIZ, 'packages/runner/package.json'));
  const { chromium } = requerir('playwright-core');
  const partes = chromium.executablePath().split(path.sep);
  const indice = partes.findIndex((parte) => /^chromium-\d+$/.test(parte));
  if (indice === -1) throw new Error('no se reconoce la carpeta del navegador');
  return {
    carpetaNavegador: partes.slice(0, indice + 1).join(path.sep),
    revisionNavegador: partes[indice],
  };
}

/**
 * El .nsh que recibe electron-builder: define la ruta del chrome.exe empaquetado (para la regla de
 * firewall) e incluye apps/desktop/instalador/instalador.nsh. Con BOM: NSIS lee UTF-8 sin BOM como ANSI.
 */
function scriptNsis(revision) {
  if (!/^chromium-\d+$/.test(revision)) throw new Error('revisión del navegador inesperada');
  const ruta = path.join(RAIZ, 'node_modules/.cache/qatlas-herramientas/qatlas.nsh');
  const relativo = `resources\\navegadores\\${revision}\\chrome-win64\\chrome.exe`;
  writeFileSync(
    ruta,
    `\ufeff!define QATLAS_CHROME_RELATIVO "${relativo}"\n!include "${path.join(ESCRITORIO, 'instalador/instalador.nsh')}"\n`,
  );
  return ruta;
}

async function construir() {
  // Los avisos de terceros salen del build (D11): sin ellos no se arma el instalador.
  if (!existsSync(AVISOS))
    throw new Error('faltan los avisos de terceros: correr npm run build antes');
  const datosNavegador = navegador();
  // De cero: la guardia solo deja correr un .exe generado DESPUÉS de empezar, y en Windows sobrescribir
  // un archivo conserva su fecha de creación.
  rmSync(path.join(ESCRITORIO, 'release'), { recursive: true, force: true });
  const herramientas = await prepararHerramientas(RAIZ);
  Object.assign(process.env, herramientas.env);
  const guardia = instalarGuardia({
    permitidos: herramientas.ejecutables,
    salida: path.join(ESCRITORIO, 'release'),
    inicio: Date.now(),
  });
  try {
    const requerir = createRequire(path.join(ESCRITORIO, 'package.json'));
    const { build, Platform } = requerir('electron-builder');
    await build({
      targets: Platform.WINDOWS.createTarget('nsis', 1 /* Arch.x64 */),
      config: configuracion({
        ...datosNavegador,
        include: scriptNsis(datosNavegador.revisionNavegador),
      }),
      publish: 'never',
    });
  } finally {
    guardia.sacar();
    console.log('[instalador] Procesos que pidió electron-builder:');
    for (const { ejecutable, permitido, motivo } of guardia.lanzados) {
      console.log(
        `[instalador] - ${ejecutable}: ${permitido ? 'lanzado' : 'RECHAZADO'} (${motivo})`,
      );
    }
  }
}

try {
  await construir();
  const fuses = problemasDeFuses(
    readFileSync(path.join(ESCRITORIO, 'release/win-unpacked/QAtlas.exe')),
  );
  if (fuses.length > 0) throw new Error(`fuses: ${fuses.join('; ')}`);
  console.log('[instalador] Fuses verificadas.');
  const contenido = verificarCarpeta(RAIZ, path.join(ESCRITORIO, 'release/win-unpacked/resources'));
  if (contenido.length > 0) throw new Error(`contenido: ${contenido.join('; ')}`);
  console.log('[instalador] Contenido del paquete verificado.');
  if (FIRMA === null) console.log('[instalador] SIN FIRMA (D15): no hay certificado configurado.');
} catch (error) {
  console.error(`[instalador] ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}

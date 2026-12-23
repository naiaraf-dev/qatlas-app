/**
 * Arma el instalador de Windows (ADR 051). Corre después de `QATLAS_NATIVOS=compilados npm run build` (que ya
 * verificó los nativos y los binarios de build, y deja en la app el manifiesto de los compilados):
 *
 *   node scripts/construir-instalador.mjs --nativos <carpeta con los compilados de win32-x64 de nativos.yml>
 *
 * 0. Los nativos (D3): cada compilado tiene que tener el hash de `scripts/nativos-compilados.json`, y el bundle
 *    el manifiesto de esos hashes. Van en `build/Release` de cada paquete solo mientras corre electron-builder
 *    (el instalador no lleva ningún `prebuilds/`), y se sacan al terminar, aunque falle.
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
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AVISOS, configuracion, FIRMA } from '../apps/desktop/instalador/configuracion.mjs';
import { compiladosVerificados, problemasDelManifiesto } from './compilar-nativos.mjs';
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

/** El valor de `--nativos`: la carpeta con los compilados que bajó el job. Sin ella, no se arma nada. */
function carpetaDeNativos(argumentos) {
  const indice = argumentos.indexOf('--nativos');
  const carpeta = indice === -1 ? undefined : argumentos[indice + 1];
  if (!carpeta || !existsSync(carpeta))
    throw new Error(
      'falta --nativos <carpeta>: el instalador lleva solo los compilados de nativos.yml (D3)',
    );
  return carpeta;
}

function verificarBundle(compilados) {
  const carpeta = path.join(ESCRITORIO, 'out/main');
  const texto = readdirSync(carpeta, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.js'))
    .map((e) => readFileSync(path.join(e.parentPath, e.name), 'utf8'))
    .join('\n');
  const registro = JSON.parse(readFileSync(path.join(RAIZ, 'scripts/nativos-hashes.json'), 'utf8'));
  const precompilados = Object.values(registro).flatMap((versiones) =>
    Object.values(versiones).flatMap((archivos) =>
      Object.entries(archivos)
        .filter(([archivo]) => archivo.includes('win32-x64'))
        .map(([, hash]) => hash),
    ),
  );
  const problemas = problemasDelManifiesto(texto, compilados, precompilados);
  if (problemas.length > 0) throw new Error(problemas.join('; '));
}

/**
 * Pone cada compilado en `build/Release` de su paquete (el que resuelve apps/desktop). Falla si `build/` ya
 * existe: nunca pisa nada. Devuelve cómo sacarlos: solo lo que creó, por su ruta exacta.
 */
function ponerCompilados(compilados) {
  const requerir = createRequire(path.join(ESCRITORIO, 'package.json'));
  const creados = [];
  const sacar = () => {
    for (const { archivo, release, build } of creados.reverse()) {
      rmSync(archivo, { force: true });
      if (existsSync(release) && readdirSync(release).length === 0) rmdirSync(release);
      if (existsSync(build) && readdirSync(build).length === 0) rmdirSync(build);
    }
  };
  try {
    for (const { paquete, archivo, origen } of compilados) {
      const carpeta = path.dirname(requerir.resolve(`${paquete}/package.json`));
      const build = path.join(carpeta, 'build');
      if (existsSync(build)) throw new Error(`${paquete}: ya hay una carpeta build/, no se pisa`);
      const destino = path.join(carpeta, ...archivo.split('/'));
      mkdirSync(path.dirname(destino), { recursive: true });
      creados.push({ archivo: destino, release: path.dirname(destino), build });
      copyFileSync(origen, destino);
    }
  } catch (error) {
    sacar();
    throw error;
  }
  return sacar;
}

async function construir() {
  const compilados = compiladosVerificados(
    RAIZ,
    carpetaDeNativos(process.argv.slice(2)),
    'win32-x64',
  );
  verificarBundle(compilados);
  console.log(
    '[instalador] Nativos compilados verificados contra el registro, y el bundle con su manifiesto.',
  );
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
  let sacarCompilados = () => {};
  try {
    sacarCompilados = ponerCompilados(compilados);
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
    sacarCompilados();
    console.log('[instalador] Procesos que pidió electron-builder:');
    for (const { ejecutable, permitido, motivo, opciones } of guardia.lanzados) {
      const conOpciones = opciones.length > 0 ? ` · opciones: ${opciones.join(' ')}` : '';
      console.log(
        `[instalador] - ${ejecutable}: ${permitido ? 'lanzado' : 'RECHAZADO'} (${motivo})${conOpciones}`,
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

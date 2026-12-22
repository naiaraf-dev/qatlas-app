/**
 * Configuración de electron-builder para el instalador de Windows (ADR 051). La usa solo
 * `scripts/construir-instalador.mjs`, que antes prepara las herramientas verificadas y la guardia de
 * procesos: correr electron-builder directo no está previsto.
 *
 * - NSIS para toda la máquina (Program Files, con UAC), sin actualizaciones ni `publish`.
 * - Sin recompilar nada (`npmRebuild: false`): los nativos son los verificados (ADR 007).
 * - Electron sale de `node_modules/electron/dist`, verificado al instalar: no se descarga.
 * - asar con validación de integridad; fuera del asar, solo los `.node`.
 * - El Chromium verificado va en `resources/navegadores` (ADR 020).
 * - Fuses: las de `scripts/fuses.mjs`, verificadas sobre el ejecutable al terminar.
 * - `instalador.nsh`: regla de firewall del navegador (falla cerrado) y borrado opcional de los datos.
 */
import path from 'node:path';
import { fusesDeElectronBuilder } from '../../../scripts/fuses.mjs';

const ESCRITORIO = path.resolve(import.meta.dirname, '..');
const RAIZ = path.resolve(ESCRITORIO, '../..');
/**
 * Firma de código (D15): configurada pero apagada en la fase 1, porque no hay certificado. Para encenderla:
 * las opciones de `signtoolOptions` de electron-builder, el hash del signtool.exe que se use en
 * scripts/herramientas-build.json (con el consentimiento de la autora) y la ADR 051 actualizada. Mientras
 * sea null, el build avisa que sale sin firmar y la guardia rechaza cualquier signtool.
 * @type {null | Record<string, unknown>}
 */
export const FIRMA = null;

/** Los arma scripts/avisos-de-terceros.mjs al final del build (D11). */
export const AVISOS = path.join(ESCRITORIO, 'out/avisos/THIRD_PARTY_NOTICES.txt');

/**
 * Lo que electron-builder agregaría por ser dependencia de una dependencia, y la app no carga. El test
 * `security-tests/contenido-del-paquete.test.ts` lo comprueba sobre el asar y lo desempaquetado.
 */
export const EXCLUIDOS = [
  '**/*.map',
  '**/*.d.ts',
  '**/*.d.cts',
  '**/*.d.mts',
  // argon2 declara cross-env (y con él cross-spawn) para sus scripts de compilación.
  'node_modules/cross-env{,/**}',
  'node_modules/cross-spawn{,/**}',
  'node_modules/path-key{,/**}',
  'node_modules/shebang-command{,/**}',
  'node_modules/shebang-regex{,/**}',
  'node_modules/which{,/**}',
  'node_modules/isexe{,/**}',
  'node_modules/@epic-web/invariant{,/**}',
  // Encabezados de C++ para compilar: no se carga.
  'node_modules/node-addon-api{,/**}',
  // Fuentes de los nativos y los precompilados: el instalador lleva los compilados desde el tarball, en
  // build/Release (D3, construir-instalador.mjs).
  'node_modules/argon2/argon2{,/**}',
  'node_modules/argon2/*.cpp',
  'node_modules/argon2/prebuilds{,/**}',
  'node_modules/better-sqlite3-multiple-ciphers/deps{,/**}',
  'node_modules/better-sqlite3-multiple-ciphers/src{,/**}',
  'node_modules/better-sqlite3-multiple-ciphers/prebuilds{,/**}',
];

/**
 * @param {{ carpetaNavegador: string, revisionNavegador: string, include?: string }} opciones `include`: el
 *   .nsh que arma construir-instalador.mjs (define la ruta del navegador e incluye instalador.nsh).
 */
export function configuracion({ carpetaNavegador, revisionNavegador, include }) {
  return {
    appId: 'app.qatlas.desktop',
    productName: 'QAtlas',
    executableName: 'QAtlas',
    directories: {
      app: ESCRITORIO,
      output: path.join(ESCRITORIO, 'release'),
      buildResources: path.join(ESCRITORIO, 'resources'),
    },
    electronDist: path.join(RAIZ, 'node_modules/electron/dist'),
    electronVersion: '45.6.1',
    npmRebuild: false,
    nodeGypRebuild: false,
    buildDependenciesFromSource: false,
    // Sin la información de git de este equipo en el paquete.
    includePdb: false,
    // Sin el desempaquetado «inteligente»: sacaría del asar el paquete nativo entero, con sus fuentes.
    asar: { smartUnpack: false },
    asarUnpack: ['**/*.node'],
    files: ['out/**', 'package.json', ...EXCLUIDOS.map((patron) => `!${patron}`)],
    extraResources: [
      { from: carpetaNavegador, to: `navegadores/${revisionNavegador}` },
      // Los avisos de terceros, también como archivo en la instalación (D11).
      { from: AVISOS, to: 'THIRD_PARTY_NOTICES.txt' },
    ],
    publish: null,
    electronFuses: fusesDeElectronBuilder(),
    toolsets: { nsis: '1.2.1', winCodeSign: '1.1.0' },
    win: {
      target: [{ target: 'nsis', arch: ['x64'] }],
      icon: path.join(ESCRITORIO, 'resources/icon.ico'),
      // rcedit escribe el ícono y la versión del .exe. Sin certificado no se firma (D15).
      signAndEditExecutable: true,
      verifyUpdateCodeSignature: false,
      ...(FIRMA ? { signtoolOptions: FIRMA } : {}),
    },
    nsis: {
      oneClick: false,
      perMachine: true,
      allowElevation: true,
      allowToChangeInstallationDirectory: false,
      deleteAppDataOnUninstall: false,
      differentialPackage: false,
      createDesktopShortcut: true,
      createStartMenuShortcut: true,
      runAfterFinish: false,
      artifactName: 'QAtlas-${version}-instalador-x64.${ext}',
      // El instalador muestra los avisos de terceros antes de instalar (D11).
      license: AVISOS,
      // Español (3082), sin selector de idioma.
      language: '3082',
      multiLanguageInstaller: false,
      ...(include ? { include } : {}),
    },
  };
}

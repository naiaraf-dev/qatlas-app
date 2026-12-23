import { readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
// El perfil de la ejecución llega al runner como argumento, no como su carpeta de trabajo.
import { ARGUMENTO_PERFIL } from '@qatlas/runner';

/** Sin Electron, para poder probarlo con Vitest. */

/**
 * Lo único del entorno que un proceso de la ejecución hereda. Sin esto, hereda todo.
 *
 * Sin `SystemDrive`, Windows no expande la variable y Chromium crea una carpeta literal llamada
 * `%SystemDrive%` en su directorio de trabajo: lo mostró la verificación del hash del navegador.
 */
const VARIABLES_PERMITIDAS = [
  'SystemRoot',
  'SystemDrive',
  'ProgramData',
  'SYSTEMROOT',
  'WINDIR',
  'PATH',
  'Path',
  'HOME',
  'USERPROFILE',
];

/**
 * El navegador con ventana del login asistido necesita el servidor gráfico. En Windows no hace falta
 * nada; en Linux, sin estas el runner no puede abrir la ventana. Solo estos nombres, exactos, y solo
 * para el runner: el proxy no las recibe.
 */
const VARIABLES_DE_PANTALLA_LINUX = ['DISPLAY', 'XAUTHORITY', 'WAYLAND_DISPLAY'] as const;

export function variablesDePantalla(
  origen: NodeJS.ProcessEnv,
  plataforma: NodeJS.Platform,
): Record<string, string> {
  if (plataforma !== 'linux') return {};
  const entorno: Record<string, string> = {};
  for (const nombre of VARIABLES_DE_PANTALLA_LINUX) {
    const valor = origen[nombre];
    if (valor !== undefined) entorno[nombre] = valor;
  }
  return entorno;
}

export function entornoMinimo(
  origen: NodeJS.ProcessEnv,
  extra: Record<string, string>,
): Record<string, string> {
  const entorno: Record<string, string> = {};
  for (const nombre of VARIABLES_PERMITIDAS) {
    const valor = origen[nombre];
    if (valor !== undefined) entorno[nombre] = valor;
  }
  return { ...entorno, ...extra };
}

/**
 * Carpeta de trabajo del runner, del proxy y del importador: la de la instalación (la del ejecutable). El
 * instalador es por máquina y no deja cambiar la carpeta (ADR 051): queda en `Program Files`, donde los
 * usuarios comunes no escriben (lo comprueba el job de Windows, «carpeta-protegida»). Así, nada que dependa de
 * la carpeta de trabajo depende de desde dónde se abrió la app, ni cae en una carpeta escribible.
 */
export const carpetaDeTrabajo = (ejecutable: string): string => path.dirname(ejecutable);

/** La misma forma que acepta `firewall.ts`: `X:\Windows`, nada más. */
const SYSTEM_ROOT = /^[A-Za-z]:\\Windows$/i;

export interface CapasDeBusqueda {
  ComSpec: string;
  NoDefaultCurrentDirectoryInExePath: '1';
  PATH: string;
}

/**
 * En Windows, `playwright-core` cierra a la fuerza un Chromium con `taskkill … ` y `shell: true`: el runner
 * lanza `cmd`, y `cmd` lanza `taskkill`. Las dos búsquedas por nombre se cierran con tres variables, cada una
 * suficiente por su lado para lo que cubre (`runner-busqueda-de-ejecutables.test.ts` lo prueba una por una):
 * - `ComSpec`: Node lanza este `cmd.exe` por su ruta absoluta, sin buscarlo.
 * - `NoDefaultCurrentDirectoryInExePath`: ni Node ni `cmd` buscan en la carpeta de trabajo.
 * - `PATH` fijo: solo `System32` y la carpeta de Windows, sin las carpetas del usuario.
 *
 * Null si `SystemRoot` no tiene la forma esperada: entonces el runner no arranca (fallar cerrado).
 */
export function capasDeBusquedaWindows(systemRoot: string | undefined): CapasDeBusqueda | null {
  if (systemRoot === undefined || !SYSTEM_ROOT.test(systemRoot)) return null;
  return {
    ComSpec: `${systemRoot}\\System32\\cmd.exe`,
    NoDefaultCurrentDirectoryInExePath: '1',
    PATH: `${systemRoot}\\System32;${systemRoot}`,
  };
}

/**
 * El entorno del runner: el mínimo, las variables de pantalla (solo Linux) y `extra`. En Windows, además, las
 * capas de búsqueda, con su `PATH` en lugar del heredado. Si `SystemRoot` no valida, falla.
 */
export function entornoDelRunner(
  origen: NodeJS.ProcessEnv,
  plataforma: NodeJS.Platform,
  extra: Record<string, string>,
): Record<string, string> {
  const entorno = entornoMinimo(origen, { ...variablesDePantalla(origen, plataforma), ...extra });
  if (plataforma !== 'win32') return entorno;
  const capas = capasDeBusquedaWindows(systemRootDe(origen));
  if (!capas) throw new Error('SystemRoot no tiene la forma esperada: el runner no arranca');
  // Windows no distingue mayúsculas en los nombres: una sola variable PATH, la fija.
  const resto = Object.fromEntries(
    Object.entries(entorno).filter(([nombre]) => nombre.toUpperCase() !== 'PATH'),
  );
  return { ...resto, ...capas };
}

/**
 * El log de Chromium, si lo escribe, va dentro del perfil de la ejecución, que se borra al terminar (ADR 018): sin
 * esto va junto a su ejecutable, en la carpeta del navegador. Medida sin comprobar: no se pudo reproducir el
 * `debug.log` que apareció ahí una vez, y ese mensaje puede salir antes de que Chromium lea la variable. Lo que sí
 * lo detecta es que la carpeta del navegador quede igual (`runner-busqueda-de-ejecutables` y TS-01).
 */
export const NOMBRE_LOG_CHROMIUM = 'chrome_debug.log';

export interface OpcionesDelRunner {
  argumentos: string[];
  cwd: string;
  env: Record<string, string>;
}

/**
 * `SystemRoot`, por nombre (las dos formas que copia `entornoMinimo`). En `process.env` dan lo mismo; si en un
 * objeto copiado tienen valores distintos, no hay uno: undefined, y el runner no arranca.
 */
function systemRootDe(origen: NodeJS.ProcessEnv): string | undefined {
  const { SystemRoot: forma1, SYSTEMROOT: forma2 } = origen;
  if (forma1 !== undefined && forma2 !== undefined && forma1 !== forma2) return undefined;
  return forma1 ?? forma2;
}

/** Cómo se lanza el runner. La usa `procesos.ts` y la misma la prueba el control positivo. */
export function opcionesDelRunner({
  perfil,
  ejecutable,
  origen,
  plataforma,
  rutaNavegadores,
}: {
  perfil: string;
  ejecutable: string;
  origen: NodeJS.ProcessEnv;
  plataforma: NodeJS.Platform;
  rutaNavegadores: string | undefined;
}): OpcionesDelRunner {
  return {
    argumentos: [`${ARGUMENTO_PERFIL}${perfil}`],
    cwd: carpetaDeTrabajo(ejecutable),
    env: entornoDelRunner(origen, plataforma, {
      // Playwright crea ahí el perfil y sus archivos: nada va al temporal del sistema (ADR 018).
      TEMP: perfil,
      TMP: perfil,
      TMPDIR: perfil,
      CHROME_LOG_FILE: path.join(perfil, NOMBRE_LOG_CHROMIUM),
      ...(rutaNavegadores ? { PLAYWRIGHT_BROWSERS_PATH: rutaNavegadores } : {}),
    }),
  };
}

/** Dentro de la carpeta de datos, no en el temporal del sistema (ADR 018). */
export const carpetaPerfiles = (carpetaDatos: string): string =>
  path.join(carpetaDatos, 'perfiles');

/**
 * Solo el comienzo del ID: corre una ejecución a la vez, y en Linux Chromium crea un socket Unix dentro
 * de esta carpeta, con un límite de 107 bytes. Con el ID entero no entraba.
 */
export const carpetaPerfil = (carpetaDatos: string, ejecucionId: string): string =>
  path.join(carpetaPerfiles(carpetaDatos), ejecucionId.slice(0, 8));

/** Al arrancar: lo que haya quedado es de una ejecución cortada. */
export function limpiarPerfilesHuerfanos(carpetaDatos: string): void {
  const carpeta = carpetaPerfiles(carpetaDatos);
  let nombres: string[];
  try {
    nombres = readdirSync(carpeta);
  } catch {
    return;
  }
  for (const nombre of nombres) {
    rmSync(path.join(carpeta, nombre), { recursive: true, force: true, maxRetries: 3 });
  }
}

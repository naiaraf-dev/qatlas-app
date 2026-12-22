/**
 * Guardia de procesos del build del instalador: envuelve `child_process` en el proceso que corre
 * electron-builder, y solo deja lanzar:
 *
 * - un ejecutable registrado en `scripts/herramientas-build.json` (NSIS, rcedit, 7-Zip), en la ruta donde
 *   lo preparó `herramientas-build.mjs`, y con su SHA-256 verificado justo antes de lanzarlo;
 * - un `.exe` que generó este mismo build dentro de la carpeta de salida (el armador del desinstalador
 *   que compila NSIS y electron-builder ejecuta para extraerlo), creado después de empezar.
 *
 * Todo lo demás falla cerrado, antes de crear el proceso: un comando sin ruta absoluta, `shell`, `exec`
 * (siempre usa una shell), un binario de electron-winstaller o de @electron/windows-sign, o el mismo de
 * una herramienta con un byte cambiado. Lo que se lanzó y lo que se rechazó queda en `lanzados`, con las
 * opciones que se pueden mostrar sin rutas (`opcionesVisibles`).
 *
 * Límite: ve lo que lanza Node. Lo que lanza un ejecutable permitido por dentro no pasa por acá; de NSIS,
 * eso viene en el mismo archivo verificado por hash.
 */
import { createHash } from 'node:crypto';
import childProcess from 'node:child_process';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';

const sha256 = (datos) => createHash('sha256').update(datos).digest('hex');
const normalizar = (ruta) => path.resolve(ruta).toLowerCase();

/**
 * ¿Se puede lanzar? Pura salvo por leer el archivo: devuelve `{ permitido, motivo }`.
 * `permitidos`: ruta absoluta → SHA-256. `salida`: carpeta de salida del build. `inicio`: ms del inicio.
 */
export function decidir(comando, opciones, { permitidos, salida, inicio }) {
  if (opciones?.shell) return { permitido: false, motivo: 'con shell' };
  if (typeof comando !== 'string' || !path.isAbsolute(comando)) {
    return { permitido: false, motivo: 'sin ruta absoluta' };
  }
  let real;
  try {
    real = realpathSync(comando);
  } catch {
    return { permitido: false, motivo: 'no existe' };
  }
  for (const [ruta, esperado] of permitidos) {
    if (normalizar(ruta) !== normalizar(real)) continue;
    return sha256(readFileSync(real)) === esperado
      ? { permitido: true, motivo: 'herramienta registrada' }
      : { permitido: false, motivo: 'hash distinto del registrado' };
  }
  const relativa = path.relative(normalizar(salida), normalizar(real));
  if (
    relativa &&
    !relativa.startsWith('..') &&
    !path.isAbsolute(relativa) &&
    /\.exe$/i.test(real) &&
    statSync(real).birthtimeMs >= inicio
  ) {
    return { permitido: true, motivo: 'generado por este build' };
  }
  return { permitido: false, motivo: 'no registrado' };
}

/** Dónde empieza una ruta dentro de un argumento: unidad (no `https://`), barra, `./`, `../` o `~/`. */
const INICIO_DE_RUTA = /[A-Za-z]:(?:\\|\/(?!\/))|\.{1,2}[\\/]|~[\\/]|[\\/]/;

/**
 * Las opciones de una llamada que se pueden mostrar en el log público: solo las que empiezan con `-`, y
 * desde donde empieza una ruta se cambia por `<ruta>`, también si viene pegada (`-o<ruta>`,
 * `-DCARPETA=<ruta>`). Lo que no empieza con `-` (archivos, comandos, valores sueltos) no se muestra.
 *
 * @param {unknown} argumentos
 * @returns {string[]}
 */
export function opcionesVisibles(argumentos) {
  if (!Array.isArray(argumentos)) return [];
  return argumentos
    .filter((a) => typeof a === 'string' && a.startsWith('-'))
    .map((a) => {
      const ruta = INICIO_DE_RUTA.exec(a);
      return ruta ? `${a.slice(0, ruta.index)}<ruta>` : a;
    });
}

const NOMBRE = (comando) =>
  typeof comando === 'string' ? path.basename(comando) : String(comando);

/**
 * Envuelve `spawn`, `spawnSync`, `execFile`, `execFileSync`, `fork`, `exec` y `execSync`. Devuelve la lista
 * de lo lanzado y rechazado (solo nombres de archivo y motivos) y una función para sacar la guardia.
 */
export function instalarGuardia(contexto) {
  const originales = {};
  const lanzados = [];
  const controlar = (comando, opciones, argumentos) => {
    const { permitido, motivo } = decidir(comando, opciones, contexto);
    lanzados.push({
      ejecutable: NOMBRE(comando),
      permitido,
      motivo,
      opciones: opcionesVisibles(argumentos),
    });
    if (!permitido) {
      throw new Error(
        `[guardia] No se lanza ${NOMBRE(comando)}: ${motivo} (scripts/herramientas-build.json)`,
      );
    }
  };
  const opcionesDe = (args) => args.find((a) => a && typeof a === 'object' && !Array.isArray(a));
  for (const nombre of ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'fork']) {
    originales[nombre] = childProcess[nombre];
    childProcess[nombre] = function (comando, ...args) {
      // `fork` lanza Node con un módulo: Node no está en el registro, así que se rechaza.
      controlar(
        nombre === 'fork' ? process.execPath : comando,
        opcionesDe(args),
        args.find((a) => Array.isArray(a)),
      );
      return originales[nombre].call(this, comando, ...args);
    };
  }
  for (const nombre of ['exec', 'execSync']) {
    originales[nombre] = childProcess[nombre];
    childProcess[nombre] = function () {
      lanzados.push({
        ejecutable: 'shell',
        permitido: false,
        motivo: 'exec usa una shell',
        opciones: [],
      });
      throw new Error(`[guardia] No se lanza una shell (${nombre})`);
    };
  }
  syncBuiltinESMExports();
  return {
    lanzados,
    sacar() {
      Object.assign(childProcess, originales);
      syncBuiltinESMExports();
    },
  };
}

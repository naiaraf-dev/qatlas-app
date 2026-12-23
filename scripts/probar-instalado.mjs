/**
 * Prueba QAtlas instalado de verdad (CI de Windows y workflow de versión; ADR 051). No se corre en el
 * equipo de desarrollo: necesita un instalador ya ejecutado con permisos de administrador.
 *
 *   node scripts/probar-instalado.mjs instalado <carpeta>   fuses, contenido (con la lista de .exe, .dll y
 *       .node de scripts/ejecutables-instalados.json), carpeta protegida (los usuarios comunes no escriben en
 *       ella) con su control, navegador y regla de firewall
 *   node scripts/probar-instalado.mjs sin-regla             después de desinstalar: la regla ya no existe
 *   node scripts/probar-instalado.mjs copia-smoke <carpeta> <destino>
 *       copia lo instalado y enciende solo la fuse de inspección (D9): el único byte distinto, para que
 *       Playwright pueda manejarla. Esa copia vive solo dentro del job: el job de Windows no sube artefactos.
 *   node scripts/probar-instalado.mjs depuracion <exe> <rechaza|acepta>
 *       lo lanza con un puerto de depuración fijo, sondeado sin pausa mientras vive, y con
 *       --remote-debugging-pipe, pidiendo por el pipe. `rechaza`: nunca escucha ni responde y sale con 1.
 *       `acepta` (el control, sobre la copia del smoke): escucha o responde. Se cierra por su PID.
 *
 *   node scripts/probar-instalado.mjs iniciar                   empieza el registro de resultados
 *   node scripts/probar-instalado.mjs puede <prueba>            sale con 0 si lo que necesita se aprobó; si no,
 *       la registra como «no se pudo probar», con el motivo, y sale con 1
 *   node scripts/probar-instalado.mjs registrar <prueba> <código> [motivo]   el resultado de un paso externo
 *   node scripts/probar-instalado.mjs resumen <ci|version>      todas las pruebas, y sale con 1 si alguna no
 *       se aprobó (una que no corrió cuenta como «no se pudo probar»)
 *
 * Cada prueba se registra en el archivo de `QATLAS_PRUEBAS_INSTALADO` (sin él, falla). Una prueba corre aunque
 * otra anterior haya fallado; la que depende de una que no se aprobó (por ejemplo, el smoke de la copia) no se
 * corre y queda como «no se pudo probar», nunca como aprobada (PRUEBAS).
 *
 * Los mensajes no llevan rutas: el log del CI es público.
 */
import { execFileSync, spawn } from 'node:child_process';
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { destinoCompilado } from './compilar-nativos.mjs';
import { verificarCarpeta } from './contenido-del-paquete.mjs';
import { FUSES, leerFuses, problemasDeFuses } from './fuses.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const NOMBRE_DE_LA_REGLA = 'QAtlas - navegador de pruebas (entrada bloqueada)';

/** Los `.exe`, `.dll` y `.node` esperados en lo instalado: un registro, como los de hashes (CLAUDE.md). */
export const EJECUTABLES_ESPERADOS = path.join(RAIZ, 'scripts/ejecutables-instalados.json');

const ES_EJECUTABLE = /\.(exe|dll|node)$/i;

/**
 * Los `.exe`, `.dll` y `.node` de una carpeta, por ruta relativa con `/`, ordenados.
 *
 * @param {string} carpeta
 * @returns {string[]}
 */
export function listarEjecutables(carpeta) {
  return readdirSync(carpeta, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && ES_EJECUTABLE.test(e.name))
    .map((e) => path.relative(carpeta, path.join(e.parentPath, e.name)).split(path.sep).join('/'))
    .sort();
}

/**
 * Lo que falta y lo que sobra contra la lista esperada, por nombre exacto. Una lista esperada vacía o mal
 * formada falla: nunca se aprueba contra nada.
 *
 * @param {string[]} encontrados
 * @param {unknown} esperados
 * @returns {string[]}
 */
export function problemasDeEjecutables(encontrados, esperados) {
  if (
    !Array.isArray(esperados) ||
    esperados.length === 0 ||
    !esperados.every((e) => typeof e === 'string')
  ) {
    return ['la lista de ejecutables esperados está vacía o mal formada'];
  }
  const hay = new Set(encontrados);
  const esperado = new Set(esperados);
  return [
    ...esperados.filter((e) => !hay.has(e)).map((e) => `falta un ejecutable: ${e}`),
    ...encontrados.filter((e) => !esperado.has(e)).map((e) => `ejecutable no esperado: ${e}`),
  ];
}

/**
 * Los `.node` de la lista tienen que ser exactamente los compilados de `nativos-compilados.json`, en el lugar
 * donde los pone el armado (`destinoCompilado`): si cambia la receta y no la lista, falla en check.
 *
 * @param {string[]} lista
 * @param {string[]} paquetes los paquetes de `compilados` en nativos-compilados.json
 * @returns {string[]}
 */
export function problemasDeNativosDeLaLista(lista, paquetes) {
  if (paquetes.length === 0) return ['nativos-compilados.json no tiene compilados'];
  const esperados = paquetes.map(
    (p) =>
      `resources/app.asar.unpacked/node_modules/${p}/${destinoCompilado(/** @type {any} */ (p))}`,
  );
  const enLaLista = lista.filter((a) => /\.node$/i.test(a));
  return [
    ...esperados.filter((e) => !enLaLista.includes(e)).map((e) => `falta en la lista: ${e}`),
    ...enLaLista
      .filter((e) => !esperados.includes(e))
      .map((e) => `no es un compilado registrado: ${e}`),
  ];
}

/**
 * Lo que no cumple la regla de firewall leída con PowerShell (`Get-NetFirewallRule` y sus filtros), como
 * lista de reglas con ese nombre. Exactamente una: entrada, bloquear, activa, todos los perfiles y
 * protocolos, y el programa es el chrome.exe instalado.
 *
 * @param {import('./probar-instalado.d.mts').ReglaLeida[]} reglas
 * @param {string} chromeInstalado
 */
export function problemasDeLaRegla(reglas, chromeInstalado) {
  if (reglas.length !== 1) return [`se esperaba una regla y hay ${String(reglas.length)}`];
  const [regla] = reglas;
  const problemas = [];
  if (regla.Direction !== 'Inbound') problemas.push('no es de entrada');
  if (regla.Action !== 'Block') problemas.push('no bloquea');
  if (regla.Enabled !== true) problemas.push('no está activa');
  if (regla.Profile !== 'Any') problemas.push('no cubre todos los perfiles');
  if (regla.Protocol !== 'Any') problemas.push('no cubre todos los protocolos');
  if (String(regla.Program ?? '').toLowerCase() !== chromeInstalado.toLowerCase()) {
    problemas.push('no apunta al chrome.exe instalado');
  }
  return problemas;
}

/**
 * Una lista de PowerShell como JSON, siempre como lista. Es Windows PowerShell 5.1 (el de System32): no tiene
 * `-AsArray`, y por la tubería una lista de un elemento sale como objeto. Con `-InputObject` sale `[]`,
 * `[{…}]` o `[{…},{…}]`.
 *
 * @param {string} expresion
 */
export const listaComoJson = (expresion) =>
  `ConvertTo-Json -InputObject @(${expresion}) -Depth 3 -Compress`;

/**
 * El comando que lee las reglas con ese nombre y sus filtros, para Windows PowerShell 5.1.
 *
 * @param {string} nombre
 */
export function comandoDeReglas(nombre) {
  return `
    $r = @(Get-NetFirewallRule -DisplayName '${nombre.replaceAll("'", "''")}' -ErrorAction SilentlyContinue)
    ${listaComoJson(`$r | ForEach-Object {
      [pscustomobject]@{
        Direction = [string]$_.Direction; Action = [string]$_.Action; Enabled = ([string]$_.Enabled -eq 'True');
        Profile = [string]$_.Profile;
        Protocol = [string]($_ | Get-NetFirewallPortFilter).Protocol;
        Program = [string]($_ | Get-NetFirewallApplicationFilter).Program
      }
    }`)}`;
}

/** Windows PowerShell 5.1, por ruta absoluta. */
export const POWERSHELL = path.join(
  process.env.SystemRoot ?? 'C:\\Windows',
  'System32/WindowsPowerShell/v1.0/powershell.exe',
);

/**
 * Lo que devolvió PowerShell, como lista. Si no es una lista, falla: nunca se toma un objeto suelto ni nada
 * vacío como «sin reglas».
 *
 * @param {string} salida
 */
export function listaDePowershell(salida) {
  const datos = JSON.parse(salida.trim());
  if (!Array.isArray(datos)) throw new Error('PowerShell no devolvió una lista');
  return datos;
}

/**
 * Los únicos que pueden escribir en la carpeta instalada, por SID (no por nombre: los nombres cambian con el
 * idioma de Windows). Es la carpeta de trabajo del runner, del proxy y del importador, y ahí se buscan
 * ejecutables por nombre (perfiles.ts): ni los usuarios comunes ni la cuenta de quien instaló pueden poner
 * nada. Son los de `Program Files`. Propietario creador solo vale para lo que uno mismo crea, y nadie más
 * puede crear.
 */
export const PUEDEN_ESCRIBIR = {
  'S-1-3-0': 'Propietario creador',
  'S-1-5-18': 'SYSTEM',
  'S-1-5-32-544': 'Administradores',
  'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464': 'TrustedInstaller',
};

/** Los grupos de usuarios comunes, para nombrarlos en el mensaje. */
export const USUARIOS_COMUNES = {
  'S-1-1-0': 'Todos',
  'S-1-5-4': 'Interactivo',
  'S-1-5-11': 'Usuarios autentificados',
  'S-1-5-32-545': 'Usuarios',
};

/**
 * Los derechos que dejan poner algo en la carpeta, o darse permiso para hacerlo: crear archivos (0x2) o
 * carpetas (0x4), cambiar los permisos (0x40000) o el dueño (0x80000), y los genéricos de escritura
 * (0x40000000) y de todo (0x10000000).
 */
export const DERECHOS_DE_ESCRITURA = 0x2 | 0x4 | 0x40000 | 0x80000 | 0x10000000 | 0x40000000;

/**
 * Cómo se nombra una identidad en el mensaje, sin datos de la máquina: el SID de una cuenta o un grupo local
 * (S-1-5-21-…) no se imprime.
 *
 * @param {string} sid
 */
function nombreDeIdentidad(sid) {
  const comun = USUARIOS_COMUNES[/** @type {keyof typeof USUARIOS_COMUNES} */ (sid)];
  if (comun) return `«${comun}»`;
  if (sid.startsWith('S-1-5-21-')) return 'una cuenta o grupo de la máquina';
  return `la identidad ${sid}`;
}

/**
 * Lo que no cumple la lista de permisos de una carpeta (`GetAccessRules` con SID): ninguna entrada que permita
 * escribir a alguien fuera de `PUEDEN_ESCRIBIR`. Cuenta también la que solo se hereda (vale para lo de
 * adentro). Una lista vacía o mal formada falla: nunca se aprueba sin leer.
 *
 * @param {unknown} entradas
 * @returns {string[]}
 */
export function problemasDeEscritura(entradas) {
  if (!Array.isArray(entradas) || entradas.length === 0) {
    return ['no se pudo leer la lista de permisos'];
  }
  const problemas = new Set();
  for (const entrada of entradas) {
    const { sid, derechos, tipo } = /** @type {Record<string, unknown>} */ (entrada ?? {});
    if (
      typeof sid !== 'string' ||
      !sid.startsWith('S-') ||
      typeof derechos !== 'number' ||
      (tipo !== 'Allow' && tipo !== 'Deny')
    ) {
      problemas.add('una entrada de la lista de permisos no tiene la forma esperada');
      continue;
    }
    if (tipo === 'Allow' && (derechos & DERECHOS_DE_ESCRITURA) !== 0 && !(sid in PUEDEN_ESCRIBIR)) {
      problemas.add(`${nombreDeIdentidad(sid)} puede escribir`);
    }
  }
  return [...problemas];
}

/** El comando que lee la lista de permisos de `QATLAS_CARPETA`, con SID, para Windows PowerShell 5.1. */
export const COMANDO_DE_PERMISOS = `
  $acl = Get-Acl -LiteralPath $env:QATLAS_CARPETA
  ${listaComoJson(`$acl.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier]) | ForEach-Object {
    [pscustomobject]@{
      sid = [string]$_.IdentityReference.Value; derechos = [int64]$_.FileSystemRights.value__;
      tipo = [string]$_.AccessControlType
    }
  }`)}`;

/**
 * La lista de permisos de una carpeta. La ruta va por el entorno, nunca dentro del comando.
 *
 * @param {string} carpeta
 */
export function leerPermisos(carpeta) {
  const salida = execFileSync(
    POWERSHELL,
    ['-NoProfile', '-NonInteractive', '-Command', COMANDO_DE_PERMISOS],
    { encoding: 'utf8', env: { ...process.env, QATLAS_CARPETA: carpeta } },
  );
  return listaDePowershell(salida);
}

/**
 * El control de «carpeta-protegida»: una carpeta nueva del temporal (donde escribe la cuenta que la creó), a
 * la que además se les da a los Usuarios permiso de modificar con `icacls` (por SID). Se tienen que detectar
 * las dos cosas. Después se borra.
 */
export function controlCarpetaEscribible() {
  const carpeta = mkdtempSync(path.join(os.tmpdir(), 'qatlas-escribible-'));
  try {
    execFileSync(
      path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'icacls.exe'),
      [carpeta, '/grant', '*S-1-5-32-545:(OI)(CI)M'],
      { stdio: 'ignore', windowsHide: true },
    );
    const problemas = problemasDeEscritura(leerPermisos(carpeta));
    return [
      ...(problemas.includes('«Usuarios» puede escribir')
        ? []
        : ['no detectó que los Usuarios pueden escribir']),
      ...(problemas.includes('una cuenta o grupo de la máquina puede escribir')
        ? []
        : ['no detectó que la cuenta que creó la carpeta puede escribir']),
    ];
  } finally {
    rmSync(carpeta, { recursive: true, force: true });
  }
}

/** Las reglas con el nombre de QAtlas, con sus filtros. */
function leerReglas() {
  const salida = execFileSync(
    POWERSHELL,
    ['-NoProfile', '-NonInteractive', '-Command', comandoDeReglas(NOMBRE_DE_LA_REGLA)],
    { encoding: 'utf8' },
  );
  return listaDePowershell(salida);
}

/** La revisión de Chromium dentro de lo instalado. Si no está, la prueba no se pudo hacer. */
function revisionInstalada(navegadores) {
  const [revision] = existsSync(navegadores)
    ? readdirSync(navegadores).filter((n) => /^chromium-\d+$/.test(n))
    : [];
  if (!revision) throw new Error('el navegador no está en resources/navegadores');
  return revision;
}

/**
 * Las comprobaciones de lo instalado, cada una por su cuenta: una que falla no frena a las otras.
 *
 * @param {string} carpeta
 * @returns {Comprobacion[]}
 */
function comprobacionesDeLoInstalado(carpeta) {
  const navegadores = path.join(carpeta, 'resources', 'navegadores');
  return [
    {
      prueba: 'fuses',
      correr: () => problemasDeFuses(readFileSync(path.join(carpeta, 'QAtlas.exe'))),
    },
    {
      prueba: 'contenido',
      correr: () => [
        ...verificarCarpeta(RAIZ, path.join(carpeta, 'resources')),
        ...problemasDeEjecutables(
          listarEjecutables(carpeta),
          JSON.parse(readFileSync(EJECUTABLES_ESPERADOS, 'utf8')).archivos,
        ),
      ],
    },
    {
      prueba: 'carpeta-protegida',
      correr: () => {
        if (!existsSync(path.join(carpeta, 'QAtlas.exe'))) throw new Error('no está QAtlas.exe');
        return problemasDeEscritura(leerPermisos(carpeta));
      },
    },
    { prueba: 'control-carpeta-escribible', correr: controlCarpetaEscribible },
    {
      prueba: 'navegador',
      correr: () => {
        revisionInstalada(navegadores);
        try {
          execFileSync(process.execPath, [path.join(RAIZ, 'scripts/verificar-navegador.mjs')], {
            env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: navegadores },
            stdio: ['ignore', 'ignore', 'inherit'],
          });
          return [];
        } catch {
          return ['no coincide con el registrado (ADR 020)'];
        }
      },
    },
    {
      prueba: 'firewall',
      correr: () => {
        const chrome = path.join(
          navegadores,
          revisionInstalada(navegadores),
          'chrome-win64',
          'chrome.exe',
        );
        return problemasDeLaRegla(leerReglas(), chrome);
      },
    },
  ];
}

/**
 * Lo que necesita cada prueba: solo se corre si esas se aprobaron. Si no, queda «no se pudo probar».
 *
 * @type {Record<string, string[]>}
 */
export const PRUEBAS = {
  instalacion: [],
  fuses: ['instalacion'],
  contenido: ['instalacion'],
  'carpeta-protegida': ['instalacion'],
  'control-carpeta-escribible': [],
  navegador: ['instalacion'],
  firewall: ['instalacion'],
  'depuracion-instalado': ['instalacion'],
  'control-electron-dev': [],
  'busqueda-de-ejecutables': [],
  'copia-smoke': ['instalacion', 'fuses'],
  'control-copia': ['copia-smoke'],
  smoke: ['copia-smoke'],
  desinstalacion: ['instalacion'],
  'sin-regla': ['desinstalacion'],
};

/** Las pruebas de cada job, en orden. El workflow de versión no arma la copia del smoke (D9). */
export const CONJUNTOS = {
  ci: Object.keys(PRUEBAS),
  version: Object.keys(PRUEBAS).filter(
    (p) => !['copia-smoke', 'control-copia', 'smoke'].includes(p),
  ),
};

/**
 * @typedef {{ prueba: string, estado: 'aprobada' | 'fallo' | 'no-probada', detalle: string[] }} Resultado
 * @typedef {{ prueba: string, correr: () => string[] | Promise<string[]> }} Comprobacion
 */

/**
 * Por qué no se puede correr una prueba (lo que necesita no se aprobó o no corrió), o null.
 *
 * @param {string} prueba
 * @param {Resultado[]} resultados
 */
export function motivoParaNoProbar(prueba, resultados) {
  const necesita = PRUEBAS[prueba];
  if (!necesita) return `prueba desconocida: ${prueba}`;
  for (const previa of necesita) {
    const ultimo = resultados.findLast((r) => r.prueba === previa);
    if (!ultimo) return `«${previa}» no corrió`;
    if (ultimo.estado === 'fallo') return `«${previa}» falló`;
    if (ultimo.estado !== 'aprobada') return `«${previa}» no se pudo probar`;
  }
  return null;
}

/**
 * Corre las comprobaciones en orden, cada una aunque falle una anterior. La que no puede correr, o que tira
 * un error, queda «no se pudo probar»; nunca aprobada.
 *
 * @param {Comprobacion[]} comprobaciones
 * @param {Resultado[]} previos lo ya registrado
 * @returns {Promise<Resultado[]>} los resultados nuevos
 */
export async function correrComprobaciones(comprobaciones, previos) {
  /** @type {Resultado[]} */
  const nuevos = [];
  for (const { prueba, correr } of comprobaciones) {
    const motivo = motivoParaNoProbar(prueba, [...previos, ...nuevos]);
    if (motivo) {
      nuevos.push({ prueba, estado: 'no-probada', detalle: [motivo] });
      continue;
    }
    try {
      const problemas = await correr();
      nuevos.push({
        prueba,
        estado: problemas.length === 0 ? 'aprobada' : 'fallo',
        detalle: problemas,
      });
    } catch (error) {
      nuevos.push({
        prueba,
        estado: 'no-probada',
        detalle: [error instanceof Error ? error.message : String(error)],
      });
    }
  }
  return nuevos;
}

const ESTADOS = { aprobada: 'aprobada', fallo: 'FALLÓ', 'no-probada': 'NO SE PUDO PROBAR' };

/**
 * El resumen de un job: cada prueba esperada con su último resultado. Una que no corrió, o que figura
 * aprobada sin que se aprobara lo que necesita, cuenta como «no se pudo probar».
 *
 * @param {Resultado[]} resultados
 * @param {keyof typeof CONJUNTOS} conjunto
 */
export function resumenDePruebas(resultados, conjunto) {
  const esperadas = CONJUNTOS[conjunto];
  if (!esperadas) return { ok: false, lineas: [`conjunto desconocido: ${String(conjunto)}`] };
  const lineas = [];
  let ok = true;
  for (const prueba of esperadas) {
    /** @type {Resultado} */
    let resultado = resultados.findLast((r) => r.prueba === prueba) ?? {
      prueba,
      estado: 'no-probada',
      detalle: ['no corrió'],
    };
    const motivo = motivoParaNoProbar(prueba, resultados);
    if (resultado.estado === 'aprobada' && motivo)
      resultado = { prueba, estado: 'no-probada', detalle: [`figura aprobada, pero ${motivo}`] };
    if (resultado.estado !== 'aprobada') ok = false;
    lineas.push(
      `${prueba}: ${ESTADOS[resultado.estado]}${resultado.detalle.length ? ` (${resultado.detalle.join('; ')})` : ''}`,
    );
  }
  return { ok, lineas };
}

/** El archivo de resultados del job. Sin él, falla: nunca se prueba sin registrar. */
function archivoDeResultados() {
  const archivo = process.env.QATLAS_PRUEBAS_INSTALADO;
  if (!archivo) throw new Error('falta QATLAS_PRUEBAS_INSTALADO');
  return path.resolve(archivo);
}

/** @returns {Resultado[]} */
function leerResultados() {
  const archivo = archivoDeResultados();
  if (!existsSync(archivo)) throw new Error('el registro de resultados no se inició');
  return readFileSync(archivo, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

/** @param {Resultado[]} resultados */
function anotar(resultados) {
  const archivo = archivoDeResultados();
  if (!existsSync(archivo)) throw new Error('el registro de resultados no se inició');
  for (const r of resultados) {
    appendFileSync(archivo, `${JSON.stringify(r)}\n`);
    const detalle = r.detalle.length ? `: ${r.detalle.join('; ')}` : '';
    const linea = `[instalado] ${r.prueba}: ${ESTADOS[r.estado]}${detalle}`;
    if (r.estado === 'aprobada') console.log(linea);
    else console.error(linea);
  }
}

/** Índice de EnableNodeCliInspectArguments en el cable. */
const INSPECCION = FUSES.findIndex((f) => f.nombre === 'EnableNodeCliInspectArguments');

/**
 * El ejecutable con la fuse de inspección encendida. Falla si las fuses de partida no son las del
 * instalador o si el resultado difiere en algo más que ese byte.
 *
 * @param {Buffer} original
 */
export function encenderInspeccion(original) {
  const problemas = problemasDeFuses(original);
  if (problemas.length > 0)
    throw new Error(`las fuses de partida no son las del instalador: ${problemas.join('; ')}`);
  const copia = Buffer.from(original);
  copia[leerFuses(copia).desplazamiento + INSPECCION] = 0x31;
  const distintos = [];
  for (let i = 0; i < copia.length; i++) if (copia[i] !== original[i]) distintos.push(i);
  if (distintos.length !== 1 || leerFuses(copia).valores[INSPECCION] !== '1') {
    throw new Error('la copia difiere en algo más que la fuse de inspección');
  }
  return copia;
}

/** Copia lo instalado a `destino` (que no puede existir) y enciende la fuse de inspección. */
function copiaParaSmoke(carpeta, destino) {
  if (existsSync(destino)) throw new Error('el destino de la copia ya existe');
  cpSync(carpeta, destino, { recursive: true });
  const exe = path.join(destino, 'QAtlas.exe');
  writeFileSync(exe, encenderInspeccion(readFileSync(exe)));
  return [];
}

/** Un puerto libre de loopback, para fijarlo en la línea de comandos. */
function puertoLibre() {
  return new Promise((resolver, rechazar) => {
    const servidor = net.createServer();
    servidor.once('error', rechazar);
    servidor.listen(0, '127.0.0.1', () => {
      const direccion = servidor.address();
      servidor.close(() => {
        resolver(typeof direccion === 'object' && direccion ? direccion.port : 0);
      });
    });
  });
}

/** ¿Acepta una conexión ese puerto en ese host? */
function conecta(host, puerto) {
  return new Promise((resolver) => {
    const socket = net.connect({ host, port: puerto });
    socket.once('connect', () => {
      socket.destroy();
      resolver(true);
    });
    socket.once('error', () => {
      resolver(false);
    });
  });
}

/**
 * Lanza el ejecutable con un argumento de depuración y lo observa hasta que sale (o 10 s):
 * - puerto: un puerto fijo, sondeado sin pausa en 127.0.0.1 y ::1 mientras la app vive, y otra vez
 *   después de que sale. Chromium podría abrirlo antes de que corra el código de la app.
 * - pipe: pide Browser.getVersion por el pipe de entrada (fd 3) cada 20 ms y lee el de salida (fd 4).
 * La carpeta de datos es temporal. Si sigue abierta, se cierra por su PID.
 *
 * @param {string} exe
 * @param {'puerto' | 'pipe'} modo
 */
async function observarDepuracion(exe, modo) {
  const datos = mkdtempSync(path.join(os.tmpdir(), 'qatlas-depuracion-'));
  const puerto = modo === 'puerto' ? await puertoLibre() : 0;
  const argumento =
    modo === 'puerto' ? `--remote-debugging-port=${String(puerto)}` : '--remote-debugging-pipe';
  const hijo = spawn(exe, [argumento], {
    stdio: modo === 'pipe' ? ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] : 'ignore',
    env: { ...process.env, LOCALAPPDATA: datos, APPDATA: path.join(datos, 'roaming') },
  });
  /** @type {number | null | undefined} */
  let salida;
  const termino = new Promise((resolver) => {
    hijo.once('exit', (codigo) => {
      salida = codigo;
      resolver(undefined);
    });
  });
  const limite = Date.now() + 10_000;
  let intentos = 0;
  let conexiones = 0;
  let respuesta = false;
  if (modo === 'puerto') {
    while (salida === undefined && Date.now() < limite && conexiones === 0) {
      for (const host of ['127.0.0.1', '::1']) {
        intentos += 1;
        if (await conecta(host, puerto)) conexiones += 1;
      }
    }
  } else {
    const [, , , entrada, salidaPipe] = hijo.stdio;
    entrada?.on('error', () => undefined);
    salidaPipe?.on('data', () => {
      respuesta = true;
    });
    const pedir = () => {
      entrada?.write('{"id":1,"method":"Browser.getVersion"}\0');
    };
    pedir();
    const repetir = setInterval(pedir, 20);
    while (salida === undefined && Date.now() < limite && !respuesta) {
      await new Promise((resolver) => setTimeout(resolver, 10));
    }
    clearInterval(repetir);
  }
  const salioSola = salida !== undefined;
  if (!salioSola && hijo.pid !== undefined) process.kill(hijo.pid);
  await termino;
  if (modo === 'puerto') {
    for (const host of ['127.0.0.1', '::1']) if (await conecta(host, puerto)) conexiones += 1;
  }
  rmSync(datos, { recursive: true, force: true });
  return { salioSola, salida: salioSola ? salida : null, intentos, conexiones, respuesta };
}

/**
 * Lo que no cumple lo observado. `rechaza`: salió sola con 1, sin ninguna conexión ni respuesta, y con
 * el puerto sondeado al menos una vez mientras vivía. `acepta` (el control): hubo conexión o respuesta.
 *
 * @param {'puerto' | 'pipe'} modo
 * @param {{ salioSola: boolean, salida: number | null | undefined, intentos: number, conexiones: number, respuesta: boolean }} visto
 * @param {string | undefined} esperado
 */
export function problemasDeDepuracion(modo, visto, esperado) {
  const abierta = visto.conexiones > 0 || visto.respuesta;
  if (esperado === 'acepta') {
    return abierta ? [] : [`depuración remota (${modo}): el control no pudo conectarse`];
  }
  if (esperado !== 'rechaza') return ['se espera rechaza o acepta'];
  const problemas = [];
  if (abierta) problemas.push(`depuración remota (${modo}): se pudo conectar`);
  if (!visto.salioSola || visto.salida !== 1)
    problemas.push(`depuración remota (${modo}): no salió con 1`);
  if (modo === 'puerto' && visto.intentos === 0)
    problemas.push('depuración remota (puerto): no se llegó a sondear');
  return problemas;
}

/** Puerto y pipe, uno después del otro. */
async function probarDepuracion(exe, esperado) {
  const problemas = [];
  for (const modo of /** @type {const} */ (['puerto', 'pipe'])) {
    const visto = await observarDepuracion(exe, modo);
    console.log(`[instalado] ${modo}: ${JSON.stringify(visto)}`);
    problemas.push(...problemasDeDepuracion(modo, visto, esperado));
  }
  return problemas;
}

/** Lee `--prueba <nombre>` de los argumentos. */
function nombreDePrueba(argumentos) {
  const i = argumentos.indexOf('--prueba');
  const nombre = i >= 0 ? argumentos[i + 1] : undefined;
  if (!nombre || !(nombre in PRUEBAS)) throw new Error('falta --prueba <nombre conocido>');
  return nombre;
}

async function principal() {
  const [orden, ...argumentos] = process.argv.slice(2);
  if (orden === 'iniciar') {
    const archivo = archivoDeResultados();
    mkdirSync(path.dirname(archivo), { recursive: true });
    writeFileSync(archivo, '');
    console.log('[instalado] registro de resultados iniciado.');
    return 0;
  }
  if (orden === 'resumen') {
    const { ok, lineas } = resumenDePruebas(
      leerResultados(),
      /** @type {keyof typeof CONJUNTOS} */ (argumentos[0] ?? ''),
    );
    for (const linea of lineas) console.log(`[resumen] ${linea}`);
    console.log(ok ? '[resumen] todas aprobadas.' : '[resumen] hubo pruebas sin aprobar.');
    return ok ? 0 : 1;
  }
  if (orden === 'puede') {
    const prueba = argumentos[0] ?? '';
    const motivo = motivoParaNoProbar(prueba, leerResultados());
    if (!motivo) return 0;
    anotar([{ prueba, estado: 'no-probada', detalle: [motivo] }]);
    return 1;
  }
  if (orden === 'registrar') {
    const [prueba = '', codigo, ...motivo] = argumentos;
    if (!(prueba in PRUEBAS)) throw new Error(`prueba desconocida: ${prueba}`);
    anotar([
      codigo === '0'
        ? { prueba, estado: 'aprobada', detalle: [] }
        : {
            prueba,
            estado: 'fallo',
            detalle: [`salió con ${String(codigo)}`, ...(motivo.length ? [motivo.join(' ')] : [])],
          },
    ]);
    return codigo === '0' ? 0 : 1;
  }
  /** @type {Comprobacion[]} */
  let comprobaciones;
  if (orden === 'instalado')
    comprobaciones = comprobacionesDeLoInstalado(path.resolve(argumentos[0] ?? ''));
  else if (orden === 'copia-smoke') {
    comprobaciones = [
      {
        prueba: 'copia-smoke',
        correr: () =>
          copiaParaSmoke(path.resolve(argumentos[0] ?? ''), path.resolve(argumentos[1] ?? '')),
      },
    ];
  } else if (orden === 'sin-regla') {
    comprobaciones = [
      {
        prueba: 'sin-regla',
        correr: () => {
          const cantidad = leerReglas().length;
          return cantidad === 0 ? [] : [`quedan ${String(cantidad)} reglas después de desinstalar`];
        },
      },
    ];
  } else if (orden === 'depuracion') {
    comprobaciones = [
      {
        prueba: nombreDePrueba(argumentos),
        correr: () => probarDepuracion(path.resolve(argumentos[0] ?? ''), argumentos[1]),
      },
    ];
  } else {
    console.error(
      'uso: probar-instalado.mjs iniciar|instalado|depuracion|copia-smoke|sin-regla|puede|registrar|resumen …',
    );
    return 1;
  }
  const nuevos = await correrComprobaciones(comprobaciones, leerResultados());
  anotar(nuevos);
  return nuevos.every((r) => r.estado === 'aprobada') ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = await principal();
  } catch (error) {
    console.error(
      `[instalado] no se pudo probar: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  }
}

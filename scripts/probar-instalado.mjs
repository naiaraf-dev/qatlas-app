/**
 * Prueba QAtlas instalado de verdad (CI de Windows y workflow de versión; ADR 051). No se corre en el
 * equipo de desarrollo: necesita un instalador ya ejecutado con permisos de administrador.
 *
 *   node scripts/probar-instalado.mjs instalado <carpeta>   fuses, contenido, navegador y regla de firewall
 *   node scripts/probar-instalado.mjs sin-regla             después de desinstalar: la regla ya no existe
 *   node scripts/probar-instalado.mjs copia-smoke <carpeta> <destino>
 *       copia lo instalado y enciende solo la fuse de inspección (D9): el único byte distinto, para que
 *       Playwright pueda manejarla. Esa copia vive solo dentro del job: el job de Windows no sube artefactos.
 *   node scripts/probar-instalado.mjs depuracion <exe> <rechaza|acepta>
 *       lo lanza con un puerto de depuración fijo, sondeado sin pausa mientras vive, y con
 *       --remote-debugging-pipe, pidiendo por el pipe. `rechaza`: nunca escucha ni responde y sale con 1.
 *       `acepta` (el control, sobre la copia del smoke): escucha o responde. Se cierra por su PID.
 *
 * Los mensajes no llevan rutas: el log del CI es público.
 */
import { execFileSync, spawn } from 'node:child_process';
import {
  cpSync,
  existsSync,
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
import { verificarCarpeta } from './contenido-del-paquete.mjs';
import { FUSES, leerFuses, problemasDeFuses } from './fuses.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const NOMBRE_DE_LA_REGLA = 'QAtlas - navegador de pruebas (entrada bloqueada)';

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

/** Las reglas con el nombre de QAtlas, con sus filtros, leídas con PowerShell (por ruta absoluta). */
function leerReglas() {
  const powershell = path.join(
    process.env.SystemRoot ?? 'C:\\Windows',
    'System32/WindowsPowerShell/v1.0/powershell.exe',
  );
  const comando = `
    $r = @(Get-NetFirewallRule -DisplayName '${NOMBRE_DE_LA_REGLA}' -ErrorAction SilentlyContinue)
    @($r | ForEach-Object {
      [pscustomobject]@{
        Direction = [string]$_.Direction; Action = [string]$_.Action; Enabled = ([string]$_.Enabled -eq 'True');
        Profile = [string]$_.Profile;
        Protocol = [string]($_ | Get-NetFirewallPortFilter).Protocol;
        Program = [string]($_ | Get-NetFirewallApplicationFilter).Program
      }
    }) | ConvertTo-Json -AsArray -Depth 3`;
  const salida = execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', comando], {
    encoding: 'utf8',
  });
  return JSON.parse(salida.trim() || '[]');
}

/** Lo instalado: fuses del ejecutable, contenido del paquete, navegador registrado y regla. */
function probarInstalado(carpeta) {
  const problemas = [];
  const exe = path.join(carpeta, 'QAtlas.exe');
  problemas.push(...problemasDeFuses(readFileSync(exe)).map((p) => `fuses: ${p}`));
  problemas.push(
    ...verificarCarpeta(RAIZ, path.join(carpeta, 'resources')).map((p) => `contenido: ${p}`),
  );
  const navegadores = path.join(carpeta, 'resources', 'navegadores');
  const [revision] = readdirSync(navegadores).filter((n) => /^chromium-\d+$/.test(n));
  if (!revision) problemas.push('navegador: no está en resources/navegadores');
  else {
    try {
      execFileSync(process.execPath, [path.join(RAIZ, 'scripts/verificar-navegador.mjs')], {
        env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: navegadores },
        stdio: ['ignore', 'ignore', 'inherit'],
      });
    } catch {
      problemas.push('navegador: no coincide con el registrado (ADR 020)');
    }
    const chrome = path.join(navegadores, revision, 'chrome-win64', 'chrome.exe');
    problemas.push(...problemasDeLaRegla(leerReglas(), chrome).map((p) => `firewall: ${p}`));
  }
  return problemas;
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

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [orden, ...argumentos] = process.argv.slice(2);
  let problemas;
  try {
    if (orden === 'instalado') problemas = probarInstalado(path.resolve(argumentos[0] ?? ''));
    else if (orden === 'copia-smoke') {
      problemas = copiaParaSmoke(
        path.resolve(argumentos[0] ?? ''),
        path.resolve(argumentos[1] ?? ''),
      );
    } else if (orden === 'sin-regla') {
      const cantidad = leerReglas().length;
      problemas =
        cantidad === 0
          ? []
          : [`firewall: quedan ${String(cantidad)} reglas después de desinstalar`];
    } else if (orden === 'depuracion') {
      problemas = await probarDepuracion(path.resolve(argumentos[0] ?? ''), argumentos[1]);
    } else problemas = ['uso: probar-instalado.mjs instalado|copia-smoke|sin-regla|depuracion …'];
  } catch (error) {
    problemas = [`no se pudo probar: ${error instanceof Error ? error.message : String(error)}`];
  }
  if (problemas.length > 0) {
    for (const problema of problemas) console.error(`[instalado] - ${problema}`);
    process.exit(1);
  }
  console.log(`[instalado] ${String(orden)}: todo como se esperaba.`);
}

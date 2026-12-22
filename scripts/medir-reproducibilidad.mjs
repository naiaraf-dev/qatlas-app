/**
 * TEMPORAL (semana 10, decisión D4): ¿argon2 y better-sqlite3-multiple-ciphers compilados desde el tarball dan
 * el mismo `.node` en dos runners distintos? Lo corre `.github/workflows/medir-reproducibilidad.yml`, que se
 * borra (con este script) cuando la medición esté hecha y la decisión, en el ADR 007.
 *
 *   node scripts/medir-reproducibilidad.mjs compilar <paquete> <variante> <copia> <salida>
 *   node scripts/medir-reproducibilidad.mjs comparar <carpeta-con-los-resultados>
 *
 * - El tarball sale de la URL del lockfile y se verifica con su `integrity` antes de extraerlo.
 * - Cada copia (a, b) compila en una carpeta de nombre y largo distintos, para ver si la ruta entra en el
 *   binario.
 * - Variantes: `base` (como viene el paquete) y `reproducible` (Windows: `/Brepro` y `/PDBALTPATH:%_PDB%` por
 *   `CL` y `_LINK_`; Linux: `-ffile-prefix-map` en `CFLAGS` y `CXXFLAGS`). argon2 ya trae `/Brepro`,
 *   `/DEBUG:NONE` e `/INCREMENTAL:NO` en su `binding.gyp`.
 * - SQLCipher no compila si encuentra un precompilado: se saca `prebuilds/` y se fuerza con `force_build`.
 *
 * Lo que imprime no lleva rutas: el log del CI es público. Solo hashes, tamaños, tiempos y desplazamientos.
 */
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PAQUETES = ['argon2', 'better-sqlite3-multiple-ciphers'];
/**
 * - `reproducible-otra-vez`: la reproducible de nuevo, en la misma carpeta (¿es determinista?).
 * - `ruta-fija`: con las opciones reproducibles, en una carpeta del mismo nombre y largo en las dos copias
 *   (¿depende de la ruta?). El repo está en la misma ruta en todos los runners de GitHub de un mismo SO; el
 *   resumen lo comprueba por un hash de la ruta, sin mostrarla.
 */
const VARIANTES = ['base', 'reproducible', 'reproducible-otra-vez', 'ruta-fija'];
const CARPETA_FIJA = '.artefactos/medir/qatlasrutafijacomun';
const MARCA_FIJA = 'qatlasrutafijacomun';
/**
 * Carpetas distintas en nombre y largo para cada copia (dentro del repo, para resolver node-addon-api). La
 * última parte es una marca que no aparece por casualidad en un binario: el detector de «ruta dentro» la
 * busca a ella. (La primera medición usaba «a», una sola letra, que está en cualquier binario.)
 */
const CARPETAS = {
  a: '.artefactos/medir/qatlasmarcacopiaa',
  b: '.artefactos/medir/qatlasmarcaotracopiamaslargab',
};
const MARCA = /** @type {Record<string, string>} */ ({
  a: 'qatlasmarcacopiaa',
  b: 'qatlasmarcaotracopiamaslargab',
});

/** ¿Está la marca en el binario, en ASCII o UTF-16, sin distinguir mayúsculas? */
export function contieneMarca(datos, marca) {
  const texto = datos.toString('latin1').toLowerCase();
  const ancho = datos.toString('utf16le').toLowerCase();
  return (
    texto.includes(marca) ||
    ancho.includes(marca) ||
    datos.subarray(1).toString('utf16le').toLowerCase().includes(marca)
  );
}

// Control del detector antes de medir: con la marca la ve, sin ella no, y una letra suelta no cuenta.
for (const marca of Object.values(MARCA)) {
  const relleno = Buffer.alloc(4096, 0x61);
  if (
    !contieneMarca(
      Buffer.concat([relleno, Buffer.from(`C:\\x\\${marca.toUpperCase()}\\y`, 'latin1')]),
      marca,
    ) ||
    !contieneMarca(Buffer.concat([relleno, Buffer.from(`/x/${marca}/y`, 'utf16le')]), marca) ||
    contieneMarca(relleno, marca)
  ) {
    throw new Error('el detector de la ruta no pasa su control');
  }
}

const sha256 = (datos) => createHash('sha256').update(datos).digest('hex');

/** El node-gyp que trae npm: el mismo que usaría `npm rebuild`, sin dependencia nueva. */
function nodeGyp() {
  const base = path.dirname(process.execPath);
  const candidatos = [
    path.join(base, 'node_modules/npm/node_modules/node-gyp/bin/node-gyp.js'),
    path.join(base, '../lib/node_modules/npm/node_modules/node-gyp/bin/node-gyp.js'),
  ];
  const encontrado = candidatos.find((c) => existsSync(c));
  if (!encontrado) throw new Error('no se encontró el node-gyp de npm');
  return encontrado;
}

function archivosNode(carpeta) {
  const encontrados = [];
  const recorrer = (actual) => {
    for (const entrada of readdirSync(actual, { withFileTypes: true })) {
      const ruta = path.join(actual, entrada.name);
      if (entrada.isDirectory()) recorrer(ruta);
      else if (entrada.name.endsWith('.node')) encontrados.push(ruta);
    }
  };
  if (existsSync(carpeta)) recorrer(carpeta);
  return encontrados;
}

/** La primera línea de lo que imprime un programa (versión), o «no se pudo leer». */
function primeraLinea(programa, argumentos) {
  try {
    const salida = spawnSync(programa, argumentos, { encoding: 'utf8', timeout: 30_000 });
    const texto = `${salida.stdout ?? ''}\n${salida.stderr ?? ''}`;
    return (
      texto
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find((l) => /\d+\.\d+/.test(l)) ?? 'no se pudo leer'
    );
  } catch {
    return 'no se pudo leer';
  }
}

/**
 * Versiones exactas del compilador y del enlazador que usó node-gyp, sin rutas. En Windows: el toolset de
 * MSVC por defecto de la instalación que elige vswhere (la misma que usa node-gyp), el banner de cl.exe y de
 * link.exe, y el SDK de Windows del proyecto generado. En Linux: gcc, g++ y ld.
 */
function herramientas(fuente) {
  /** @type {Record<string, string>} */
  const salida = {
    node: process.version,
    // La ruta del repo no se muestra: solo un hash corto, para ver si es la misma en los dos runners.
    rutaDelRepo: sha256(RAIZ).slice(0, 12),
  };
  if (process.platform === 'win32') {
    const vswhere = path.join(
      process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)',
      'Microsoft Visual Studio/Installer/vswhere.exe',
    );
    const instalacion = spawnSync(
      vswhere,
      [
        '-latest',
        '-products',
        '*',
        '-requires',
        'Microsoft.VisualStudio.Component.VC.Tools.x86.x64',
        '-property',
        'installationPath',
      ],
      { encoding: 'utf8' },
    ).stdout?.trim();
    const version = instalacion
      ? readFileSync(
          path.join(instalacion, 'VC/Auxiliary/Build/Microsoft.VCToolsVersion.default.txt'),
          'utf8',
        ).trim()
      : '';
    salida.vs = instalacion
      ? primeraLinea(vswhere, [
          '-latest',
          '-products',
          '*',
          '-property',
          'catalog_productDisplayVersion',
        ])
      : 'no se encontró';
    salida.toolsetMsvc = version || 'no se encontró';
    const bin = path.join(instalacion ?? '', 'VC/Tools/MSVC', version, 'bin/Hostx64/x64');
    salida.cl = primeraLinea(path.join(bin, 'cl.exe'), []);
    salida.link = primeraLinea(path.join(bin, 'link.exe'), []);
    // Un dato de diagnóstico que falta no frena la medición: queda dicho.
    try {
      const proyecto = readdirSync(path.join(fuente, 'build')).find((n) => n.endsWith('.vcxproj'));
      salida.sdkWindows = proyecto
        ? (/<WindowsTargetPlatformVersion>([^<]+)</.exec(
            readFileSync(path.join(fuente, 'build', proyecto), 'utf8'),
          )?.[1] ?? 'sin dato')
        : 'sin proyecto';
    } catch {
      salida.sdkWindows = 'no se pudo leer';
    }
  } else {
    salida.gcc = primeraLinea('gcc', ['--version']);
    salida.gxx = primeraLinea('g++', ['--version']);
    salida.ld = primeraLinea('ld', ['--version']);
  }
  return salida;
}

/** Hash de cada objeto intermedio (`.obj`, `.o`, `.lib`, `.a`), por nombre de archivo. */
function objetosIntermedios(carpeta) {
  /** @type {Record<string, string>} */
  const salida = {};
  const recorrer = (actual) => {
    for (const entrada of readdirSync(actual, { withFileTypes: true })) {
      const ruta = path.join(actual, entrada.name);
      if (entrada.isDirectory()) recorrer(ruta);
      else if (/\.(obj|o|lib|a)$/.test(entrada.name))
        salida[entrada.name] = sha256(readFileSync(ruta)).slice(0, 16);
    }
  };
  if (existsSync(carpeta)) recorrer(carpeta);
  return salida;
}

async function compilar(paquete, variante, copia, salida) {
  if (!PAQUETES.includes(paquete)) throw new Error(`paquete desconocido: ${paquete}`);
  if (!VARIANTES.includes(variante)) throw new Error(`variante desconocida: ${variante}`);
  if (!Object.hasOwn(CARPETAS, copia)) throw new Error(`copia desconocida: ${copia}`);
  const lock = JSON.parse(readFileSync(path.join(RAIZ, 'package-lock.json'), 'utf8'));
  const entrada = lock.packages[`node_modules/${paquete}`];
  const tgz = Buffer.from(await (await fetch(entrada.resolved)).arrayBuffer());
  const integrity = `sha512-${createHash('sha512').update(tgz).digest('base64')}`;
  if (integrity !== entrada.integrity)
    throw new Error(`${paquete}: el tarball no coincide con el lockfile`);

  // «reproducible-otra-vez» recompila de cero en la carpeta de «reproducible», con las mismas opciones.
  const otraVez = variante === 'reproducible-otra-vez';
  const carpeta =
    variante === 'ruta-fija'
      ? path.join(RAIZ, CARPETA_FIJA, paquete)
      : path.join(RAIZ, CARPETAS[copia], otraVez ? 'reproducible' : variante, paquete);
  if (otraVez) {
    if (!existsSync(carpeta)) throw new Error('primero hay que compilar la variante reproducible');
    rmSync(carpeta, { recursive: true, force: true });
  } else if (existsSync(carpeta)) throw new Error('la carpeta de compilación ya existe');
  mkdirSync(carpeta, { recursive: true });
  writeFileSync(path.join(carpeta, 'paquete.tgz'), tgz);
  execFileSync('tar', ['-xzf', 'paquete.tgz'], { cwd: carpeta });
  const fuente = path.join(carpeta, 'package');
  rmSync(path.join(fuente, 'prebuilds'), { recursive: true, force: true });

  const env = { ...process.env };
  if (variante !== 'base') {
    if (process.platform === 'win32') {
      env.CL = '/Brepro';
      env._LINK_ = '/Brepro /PDBALTPATH:%_PDB%';
    } else {
      const mapa = `-ffile-prefix-map=${fuente}=.`;
      env.CFLAGS = mapa;
      env.CXXFLAGS = mapa;
    }
  }
  const inicio = Date.now();
  try {
    execFileSync(
      process.execPath,
      [
        nodeGyp(),
        'rebuild',
        '--release',
        `--devdir=${path.join(RAIZ, '.artefactos/medir/node-gyp')}`,
        '--',
        '-Dforce_build=1',
      ],
      { cwd: fuente, env, stdio: ['ignore', 'ignore', 'inherit'] },
    );
  } catch (error) {
    // El mensaje de execFileSync repite el comando con sus rutas: solo el código.
    const codigo = /** @type {{ status?: number }} */ (error).status;
    throw new Error(`${paquete} (${variante}): node-gyp falló con código ${String(codigo)}`, {
      cause: error,
    });
  }
  const segundos = Math.round((Date.now() - inicio) / 1000);
  const binarios = archivosNode(path.join(fuente, 'build/Release'));
  if (binarios.length === 0) throw new Error(`${paquete}: la compilación no dejó ningún .node`);

  mkdirSync(salida, { recursive: true });
  const so = `${process.platform}-${process.arch}`;
  for (const binario of binarios) {
    const datos = readFileSync(binario);
    const nombre = `${so}__${copia}__${variante}__${paquete}__${path.basename(binario)}`;
    copyFileSync(binario, path.join(salida, nombre));
    const resultado = {
      so,
      copia,
      variante,
      paquete,
      archivo: path.basename(binario),
      sha256: sha256(datos),
      bytes: datos.length,
      segundos,
      // ¿Quedó la carpeta de compilación dentro del binario? Solo sí o no: nunca la ruta.
      conRuta: contieneMarca(datos, variante === 'ruta-fija' ? MARCA_FIJA : MARCA[copia]),
      herramientas: herramientas(fuente),
      // Qué objeto cambió: el hash de cada .obj / .o intermedio, por nombre (sin la ruta).
      objetos: objetosIntermedios(path.join(fuente, 'build/Release')),
    };
    writeFileSync(path.join(salida, `${nombre}.json`), JSON.stringify(resultado));
    console.log(JSON.stringify(resultado));
  }
}

/** Las secciones de un PE: nombre y rango en el archivo. Vacío si no es un PE. */
function seccionesPe(datos) {
  if (datos[0] !== 0x4d || datos[1] !== 0x5a || datos.length < 0x40) return [];
  const pe = datos.readUInt32LE(0x3c);
  const cantidad = datos.readUInt16LE(pe + 6);
  const tabla = pe + 24 + datos.readUInt16LE(pe + 20);
  const secciones = [];
  for (let i = 0; i < cantidad; i++) {
    const s = tabla + i * 40;
    const nombre = datos
      .subarray(s, s + 8)
      .toString('latin1')
      .replace(/\0+$/, '');
    const desde = datos.readUInt32LE(s + 20);
    secciones.push({ nombre, desde, hasta: desde + datos.readUInt32LE(s + 16) });
  }
  return secciones;
}

/**
 * El texto imprimible que rodea un desplazamiento, clasificado sin mostrar rutas: un nombre de RTTI de MSVC
 * (`.?AV…`, con el hash `?A0x…` de un namespace anónimo) se muestra tal cual; algo con forma de ruta, solo
 * su largo.
 */
function textoAlrededor(datos, i) {
  const imprimible = (c) => c >= 0x20 && c < 0x7f;
  if (!imprimible(datos[i] ?? 0)) return null;
  let desde = i;
  let hasta = i;
  while (desde > 0 && imprimible(datos[desde - 1])) desde--;
  while (hasta < datos.length - 1 && imprimible(datos[hasta + 1])) hasta++;
  const texto = datos.subarray(desde, hasta + 1).toString('latin1');
  if (texto.length < 4) return null;
  if (/[\\/]/.test(texto) && /[:.]/.test(texto)) return `ruta (${String(texto.length)} caracteres)`;
  if (/^\.\?A|\?A0x[0-9a-f]{8}/i.test(texto)) return `RTTI ${texto.slice(0, 80)}`;
  return `texto de ${String(texto.length)} caracteres`;
}

/** Dónde difieren dos binarios: cantidad de bytes y los primeros rangos, y si es la fecha del PE. */
function diferencias(a, b) {
  const rangos = [];
  let distintos = 0;
  const largo = Math.max(a.length, b.length);
  for (let i = 0; i < largo; i++) {
    if (a[i] !== b[i]) {
      distintos++;
      const ultimo = rangos.at(-1);
      if (ultimo && ultimo[1] === i - 1) ultimo[1] = i;
      else rangos.push([i, i]);
    }
  }
  let fechaPe = '';
  if (a[0] === 0x4d && a[1] === 0x5a && a.length > 0x40) {
    const pe = a.readUInt32LE(0x3c);
    const fecha = [pe + 8, pe + 11];
    fechaPe = rangos.some(([d, h]) => d <= fecha[1] && h >= fecha[0])
      ? ' (incluye la fecha del encabezado PE)'
      : '';
  }
  const secciones = seccionesPe(a);
  /** @type {Record<string, number>} */
  const porSeccion = {};
  const textos = new Set();
  for (const [d, h] of rangos) {
    const s = secciones.find((x) => d >= x.desde && d < x.hasta)?.nombre ?? 'encabezados';
    porSeccion[s] = (porSeccion[s] ?? 0) + (h - d + 1);
    for (const datos of [a, b]) {
      const texto = textoAlrededor(datos, d);
      if (texto && textos.size < 8) textos.add(texto);
    }
  }
  const resumenSecciones = Object.entries(porSeccion)
    .map(([s, n]) => `${s} ${String(n)}`)
    .join(', ');
  const resumenTextos =
    textos.size > 0 ? `; texto en las diferencias: ${[...textos].join(' | ')}` : '';
  return `${String(distintos)} bytes en ${String(rangos.length)} rangos${fechaPe}; por sección: ${resumenSecciones}${resumenTextos}; primeros: ${rangos
    .slice(0, 6)
    .map(([d, h]) => `0x${d.toString(16)}-0x${h.toString(16)}`)
    .join(
      ', ',
    )}${a.length === b.length ? '' : `; tamaños ${String(a.length)} y ${String(b.length)}`}`;
}

function comparar(carpeta) {
  const resultados = [];
  const recorrer = (actual) => {
    for (const entrada of readdirSync(actual, { withFileTypes: true })) {
      const ruta = path.join(actual, entrada.name);
      if (entrada.isDirectory()) recorrer(ruta);
      else if (entrada.name.endsWith('.json')) {
        resultados.push({ ...JSON.parse(readFileSync(ruta, 'utf8')), binario: ruta.slice(0, -5) });
      }
    }
  };
  recorrer(carpeta);
  const registro = JSON.parse(readFileSync(path.join(RAIZ, 'scripts/nativos-hashes.json'), 'utf8'));
  const lineas = ['## D4: reproducibilidad de los nativos compilados desde el tarball', ''];
  const grupos = new Map();
  for (const r of resultados) {
    const clave = `${r.so} · ${r.paquete} · ${r.variante} · ${r.archivo}`;
    grupos.set(clave, [...(grupos.get(clave) ?? []), r]);
  }
  for (const [clave, grupo] of [...grupos].sort()) {
    const a = grupo.find((r) => r.copia === 'a');
    const b = grupo.find((r) => r.copia === 'b');
    if (!a || !b) {
      lineas.push(`- **${clave}:** falta una de las dos copias (no se puede comparar)`);
      continue;
    }
    const iguales = a.sha256 === b.sha256;
    const precompilados = Object.values(registro[a.paquete] ?? {}).flatMap((v) => Object.values(v));
    lineas.push(
      `- **${clave}:** ${iguales ? 'IGUALES' : 'DISTINTOS'} · a \`${a.sha256.slice(0, 16)}…\` (${String(a.bytes)} B, ${String(a.segundos)} s) · b \`${b.sha256.slice(0, 16)}…\` (${String(b.bytes)} B, ${String(b.segundos)} s) · ruta dentro: a ${a.conRuta ? 'sí' : 'no'}, b ${b.conRuta ? 'sí' : 'no'} · igual al precompilado registrado: ${precompilados.includes(a.sha256) ? 'sí' : 'no'}`,
    );
    if (!iguales) {
      lineas.push(
        `  - difieren en ${diferencias(readFileSync(a.binario), readFileSync(b.binario))}`,
      );
      const objetos = Object.keys({ ...a.objetos, ...b.objetos })
        .filter((o) => a.objetos?.[o] !== b.objetos?.[o])
        .sort();
      lineas.push(
        `  - objetos intermedios distintos: ${objetos.length > 0 ? objetos.join(', ') : 'ninguno'}`,
      );
    }
  }
  // Herramientas de cada runner: ¿compilaron las dos copias con lo mismo?
  lineas.push('', '### Herramientas de cada runner', '');
  const porRunner = new Map();
  for (const r of resultados) {
    if (r.herramientas) porRunner.set(`${r.so} · copia ${r.copia}`, r.herramientas);
  }
  for (const [runner, h] of [...porRunner].sort()) {
    lineas.push(
      `- **${runner}:** ${Object.entries(h)
        .map(([k, v]) => `${k} \`${v}\``)
        .join(' · ')}`,
    );
  }
  for (const so of new Set(resultados.map((r) => r.so))) {
    const a = JSON.stringify(porRunner.get(`${so} · copia a`));
    const b = JSON.stringify(porRunner.get(`${so} · copia b`));
    lineas.push(
      `- **${so}:** herramientas y ruta del repo ${a === b ? 'IGUALES' : 'DISTINTAS'} en las dos copias`,
    );
  }
  // La misma copia, la misma carpeta y las mismas opciones, compilada dos veces: ¿es determinista?
  lineas.push('', '### Dos compilaciones en el mismo runner y la misma carpeta', '');
  for (const r of resultados
    .filter((x) => x.variante === 'reproducible')
    .sort((x, y) =>
      `${x.so}${x.paquete}${x.archivo}${x.copia}`.localeCompare(
        `${y.so}${y.paquete}${y.archivo}${y.copia}`,
      ),
    )) {
    const otra = resultados.find(
      (x) =>
        x.variante === 'reproducible-otra-vez' &&
        x.so === r.so &&
        x.copia === r.copia &&
        x.paquete === r.paquete &&
        x.archivo === r.archivo,
    );
    if (!otra) continue;
    const igual = otra.sha256 === r.sha256;
    lineas.push(
      `- **${r.so} · ${r.paquete} · ${r.archivo} · copia ${r.copia}:** ${igual ? 'IGUALES' : 'DISTINTOS'}${igual ? '' : ` · ${diferencias(readFileSync(r.binario), readFileSync(otra.binario))}`}`,
    );
  }
  console.log(lineas.join('\n'));
}

const [orden, ...argumentos] = process.argv.slice(2);
try {
  if (orden === 'compilar') await compilar(...argumentos);
  else if (orden === 'comparar') comparar(argumentos[0] ?? '.');
  else throw new Error('uso: medir-reproducibilidad.mjs compilar|comparar …');
} catch (error) {
  console.error(
    `[medir-reproducibilidad] ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
}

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
import { execFileSync } from 'node:child_process';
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
const VARIANTES = ['base', 'reproducible'];
/** Carpetas distintas en nombre y largo para cada copia (dentro del repo, para resolver node-addon-api). */
const CARPETAS = { a: '.artefactos/medir/a', b: '.artefactos/medir/otra-carpeta-mas-larga-b' };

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

  const carpeta = path.join(RAIZ, CARPETAS[copia], variante, paquete);
  if (existsSync(carpeta)) throw new Error('la carpeta de compilación ya existe');
  mkdirSync(carpeta, { recursive: true });
  writeFileSync(path.join(carpeta, 'paquete.tgz'), tgz);
  execFileSync('tar', ['-xzf', 'paquete.tgz'], { cwd: carpeta });
  const fuente = path.join(carpeta, 'package');
  rmSync(path.join(fuente, 'prebuilds'), { recursive: true, force: true });

  const env = { ...process.env };
  if (variante === 'reproducible') {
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
      conRuta:
        datos.includes(Buffer.from(CARPETAS[copia].split('/').at(-1) ?? '', 'latin1')) ||
        datos.includes(Buffer.from(CARPETAS[copia].split('/').at(-1) ?? '', 'utf16le')),
    };
    writeFileSync(path.join(salida, `${nombre}.json`), JSON.stringify(resultado));
    console.log(JSON.stringify(resultado));
  }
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
  return `${String(distintos)} bytes en ${String(rangos.length)} rangos${fechaPe}; primeros: ${rangos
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
    }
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

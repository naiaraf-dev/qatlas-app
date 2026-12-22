/**
 * D3 y D4 (ADR 007 y 051): argon2 y SQLCipher compilados desde el tarball del lockfile, con una receta fija que
 * cualquiera puede repetir para llegar al mismo hash.
 *
 *   node scripts/compilar-nativos.mjs compilar <salida>    (un runner: compila los dos paquetes)
 *   node scripts/compilar-nativos.mjs comparar <carpeta>   (las dos copias contra sí y contra el registro)
 *
 * La receta:
 * - **Carpeta fija y corta, fuera del checkout:** `C:\qb` en Windows y `/tmp/qb` en Linux. argon2 en Windows da
 *   otro binario en otra ruta (medido en D4); con la misma ruta, el mismo binario en cualquier runner. La
 *   carpeta no puede existir antes: se crea de cero.
 * - **Todo desde el lockfile o el registro:** el tarball de cada paquete y el de node-addon-api, verificados con
 *   su `integrity` y extraídos con el lector de tar propio (sin `prebuilds/`). Los headers de Node y `node.lib`,
 *   de las URL fijas de `scripts/nativos-compilados.json`, verificados con su SHA-256 antes de extraer, y puestos
 *   donde node-gyp los busca: node-gyp no descarga nada (su servidor apunta a un nombre que no existe, así que
 *   si lo intentara, falla).
 * - **Opciones:** Windows, `/Brepro` (CL) y `/Brepro /PDBALTPATH:%_PDB%` (_LINK_); Linux, `-ffile-prefix-map`.
 * - Solo se toma el `.node` que carga la app: `test_extension.node` de SQLCipher no va.
 *
 * Lo que imprime no lleva rutas: el log del CI es público.
 */
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { leerTar } from './herramientas-build.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** Los paquetes y el `.node` que carga la app de cada uno. */
export const PAQUETES = /** @type {const} */ ({
  argon2: 'argon2.node',
  'better-sqlite3-multiple-ciphers': 'better_sqlite3.node',
});
/** La carpeta fija de cada sistema. Documentada en la ADR 007: para reproducir el hash, la misma. */
export const CARPETA_FIJA = /** @type {Record<string, string>} */ ({
  win32: 'C:\\qb',
  linux: '/tmp/qb',
});
/** El servidor de headers de node-gyp, apuntado a un nombre que no existe: nunca descarga. */
const SIN_DESCARGAS = 'https://sin-descargas.invalid/';

const sha256 = (datos) => createHash('sha256').update(datos).digest('hex');
const plataforma = () => `${process.platform}-${process.arch}`;

export const leerRegistro = (raiz = RAIZ) =>
  JSON.parse(readFileSync(path.join(raiz, 'scripts/nativos-compilados.json'), 'utf8'));

/** Escribe los archivos de un tar (en memoria) bajo `destino`, sacando el primer componente (`package/`). */
function escribirTar(archivos, destino, { saltear = () => false } = {}) {
  let escritos = 0;
  for (const [nombre, datos] of archivos) {
    const relativo = nombre.split('/').slice(1).join('/');
    if (!relativo || saltear(relativo)) continue;
    const ruta = path.join(destino, ...relativo.split('/'));
    mkdirSync(path.dirname(ruta), { recursive: true });
    writeFileSync(ruta, datos);
    escritos++;
  }
  if (escritos === 0) throw new Error('el tarball no trae archivos');
}

/** Baja una URL y verifica su hash (SHA-256 en hex, o el `integrity` sha512 del lockfile) antes de devolverla. */
async function bajarVerificado(url, { sha256: esperado, integrity }) {
  if (!/^https:\/\/(registry\.npmjs\.org|nodejs\.org)\//.test(url))
    throw new Error('descarga fuera del registro de npm o de nodejs.org');
  const respuesta = await fetch(url);
  if (!respuesta.ok) throw new Error(`la descarga respondió ${String(respuesta.status)}`);
  const datos = Buffer.from(await respuesta.arrayBuffer());
  if (esperado !== undefined && sha256(datos) !== esperado)
    throw new Error(`${path.basename(url)}: el SHA-256 no coincide con el registro`);
  if (
    integrity !== undefined &&
    `sha512-${createHash('sha512').update(datos).digest('base64')}` !== integrity
  )
    throw new Error(`${path.basename(url)}: no coincide con el integrity del lockfile`);
  return datos;
}

async function desdeElLockfile(nombre) {
  const lock = JSON.parse(readFileSync(path.join(RAIZ, 'package-lock.json'), 'utf8'));
  const entrada = lock.packages[`node_modules/${nombre}`];
  if (!entrada?.resolved || !entrada.integrity)
    throw new Error(`${nombre}: no está en el lockfile`);
  const datos = await bajarVerificado(entrada.resolved, { integrity: entrada.integrity });
  return { version: entrada.version, archivos: leerTar(gunzipSync(datos)) };
}

/** Headers de Node (y node.lib en Windows) donde node-gyp los busca, con su `installVersion`. */
async function prepararCabeceras(carpeta, registro) {
  const { version, descargas } = registro.cabecerasNode;
  const destino = path.join(carpeta, 'node-gyp', version);
  const tarball = descargas['headers.tar.gz'];
  escribirTar(leerTar(gunzipSync(await bajarVerificado(tarball.url, tarball))), destino);
  if (process.platform === 'win32') {
    const lib = descargas['win-x64/node.lib'];
    mkdirSync(path.join(destino, 'x64'), { recursive: true });
    writeFileSync(path.join(destino, 'x64', 'node.lib'), await bajarVerificado(lib.url, lib));
  }
  const nodeGyp = JSON.parse(
    readFileSync(path.join(path.dirname(rutaNodeGyp()), '..', 'package.json'), 'utf8'),
  );
  writeFileSync(path.join(destino, 'installVersion'), `${String(nodeGyp.installVersion)}\n`);
  return version;
}

/** El node-gyp que trae npm: sin dependencia nueva. */
function rutaNodeGyp() {
  const base = path.dirname(process.execPath);
  const candidatos = [
    path.join(base, 'node_modules/npm/node_modules/node-gyp/bin/node-gyp.js'),
    path.join(base, '../lib/node_modules/npm/node_modules/node-gyp/bin/node-gyp.js'),
  ];
  const encontrado = candidatos.find((c) => existsSync(c));
  if (!encontrado) throw new Error('no se encontró el node-gyp de npm');
  return encontrado;
}

/** La primera línea con una versión que imprime un programa, o «no se pudo leer». */
function primeraLinea(programa, argumentos) {
  const salida = spawnSync(programa, argumentos, { encoding: 'utf8', timeout: 30_000 });
  const texto = `${salida.stdout ?? ''}\n${salida.stderr ?? ''}`;
  return (
    texto
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => /\d+\.\d+/.test(l)) ?? 'no se pudo leer'
  );
}

/** Versiones exactas del compilador y del enlazador, sin rutas (las mismas que midió D4). */
export function herramientas() {
  if (process.platform !== 'win32') {
    return {
      gcc: primeraLinea('gcc', ['--version']),
      gxx: primeraLinea('g++', ['--version']),
      ld: primeraLinea('ld', ['--version']),
    };
  }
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
  if (!instalacion) return { cl: 'no se encontró', link: 'no se encontró' };
  const version = readFileSync(
    path.join(instalacion, 'VC/Auxiliary/Build/Microsoft.VCToolsVersion.default.txt'),
    'utf8',
  ).trim();
  const bin = path.join(instalacion, 'VC/Tools/MSVC', version, 'bin/Hostx64/x64');
  return {
    cl: primeraLinea(path.join(bin, 'cl.exe'), []),
    link: primeraLinea(path.join(bin, 'link.exe'), []),
  };
}

async function compilar(salida) {
  const carpeta = CARPETA_FIJA[process.platform];
  if (!carpeta || process.arch !== 'x64')
    throw new Error(`plataforma no soportada: ${plataforma()}`);
  if (existsSync(carpeta)) throw new Error('la carpeta fija ya existe: la receta empieza de cero');
  const registro = leerRegistro();
  const version = await prepararCabeceras(carpeta, registro);
  const addon = await desdeElLockfile('node-addon-api');
  escribirTar(addon.archivos, path.join(carpeta, 'node_modules', 'node-addon-api'));
  const versiones = herramientas();
  mkdirSync(salida, { recursive: true });
  for (const [paquete, archivo] of Object.entries(PAQUETES)) {
    const { version: versionPaquete, archivos } = await desdeElLockfile(paquete);
    const fuente = path.join(carpeta, paquete);
    escribirTar(archivos, fuente, { saltear: (r) => r.startsWith('prebuilds/') });
    const env = {
      ...process.env,
      NODEJS_ORG_MIRROR: SIN_DESCARGAS,
      NVM_NODEJS_ORG_MIRROR: SIN_DESCARGAS,
    };
    if (process.platform === 'win32') {
      env.CL = '/Brepro';
      env._LINK_ = '/Brepro /PDBALTPATH:%_PDB%';
    } else {
      env.CFLAGS = `-ffile-prefix-map=${fuente}=.`;
      env.CXXFLAGS = env.CFLAGS;
    }
    try {
      execFileSync(
        process.execPath,
        [
          rutaNodeGyp(),
          'rebuild',
          '--release',
          `--target=${version}`,
          `--devdir=${path.join(carpeta, 'node-gyp')}`,
          '--',
          '-Dforce_build=1',
        ],
        { cwd: fuente, env, stdio: ['ignore', 'ignore', 'inherit'] },
      );
    } catch (error) {
      // El mensaje de execFileSync repite el comando con sus rutas: solo el código.
      const codigo = /** @type {{ status?: number }} */ (error).status;
      throw new Error(`${paquete}: node-gyp falló con código ${String(codigo)}`, { cause: error });
    }
    const datos = readFileSync(path.join(fuente, 'build', 'Release', archivo));
    const nombre = `${plataforma()}__${paquete}__${archivo}`;
    writeFileSync(path.join(salida, nombre), datos);
    const resultado = {
      plataforma: plataforma(),
      paquete,
      version: versionPaquete,
      archivo,
      sha256: sha256(datos),
      bytes: datos.length,
      cabecerasNode: version,
      herramientas: versiones,
    };
    writeFileSync(path.join(salida, `${nombre}.json`), JSON.stringify(resultado));
    console.log(JSON.stringify(resultado));
  }
}

/**
 * Lo que no cumple: por cada paquete y plataforma, las dos copias tienen que coincidir entre sí y con el hash
 * registrado. Si no coincide y el compilador es otro que el registrado, lo dice: «cambió el compilador».
 * @param {{ copia: string, plataforma: string, paquete: string, version: string, sha256: string,
 *   herramientas: Record<string, string> }[]} resultados
 * @param {{ compilados: Record<string, Record<string, Record<string, string>>>,
 *   herramientas: Record<string, Record<string, string>> }} registro
 */
export function problemasDeCompilados(resultados, registro) {
  const problemas = [];
  const grupos = new Map();
  for (const r of resultados) {
    const clave = `${r.plataforma} · ${r.paquete}@${r.version}`;
    grupos.set(clave, [...(grupos.get(clave) ?? []), r]);
  }
  for (const plataformaEsperada of Object.keys(CARPETA_FIJA).map((so) => `${so}-x64`)) {
    for (const paquete of Object.keys(PAQUETES)) {
      if (
        ![...grupos.values()]
          .flat()
          .some((r) => r.plataforma === plataformaEsperada && r.paquete === paquete)
      )
        problemas.push(`${plataformaEsperada} · ${paquete}: falta la compilación`);
    }
  }
  for (const [clave, grupo] of grupos) {
    const copias = new Set(grupo.map((r) => r.copia));
    if (grupo.length !== 2 || !copias.has('a') || !copias.has('b')) {
      problemas.push(`${clave}: hacen falta las copias a y b, de dos runners`);
      continue;
    }
    const [a, b] = grupo;
    if (a.sha256 !== b.sha256) {
      problemas.push(
        `${clave}: las dos copias difieren (${a.sha256.slice(0, 16)}… y ${b.sha256.slice(0, 16)}…)`,
      );
      continue;
    }
    const registrado = registro.compilados[a.paquete]?.[a.version]?.[a.plataforma];
    if (registrado === a.sha256) continue;
    const antes = registro.herramientas[a.plataforma];
    const cambio = Object.entries(a.herramientas)
      .filter(([k, v]) => antes?.[k] !== v)
      .map(([k, v]) => `${k} ${antes?.[k] ?? 'sin registrar'} → ${v}`);
    if (registrado === undefined)
      problemas.push(`${clave}: sin hash registrado (compilado: ${a.sha256})`);
    else if (cambio.length > 0)
      problemas.push(
        `${clave}: cambió el compilador: ${cambio.join('; ')}. Hay que volver a revisar y registrar (compilado: ${a.sha256})`,
      );
    else problemas.push(`${clave}: no coincide con el hash registrado (compilado: ${a.sha256})`);
  }
  return problemas;
}

/** Dónde va cada compilado en el paquete: el primer lugar que miran los dos cargadores (antes que `prebuilds/`). */
export const destinoCompilado = (/** @type {keyof typeof PAQUETES} */ paquete) =>
  `build/Release/${PAQUETES[paquete]}`;

/**
 * El manifiesto de la app instalada (ADR 007, D3): cada `.node` compilado con el hash REGISTRADO para la
 * versión del lockfile. Falla si falta alguno: el instalador nunca lleva un nativo sin hash aprobado.
 */
export function manifiestoCompilado(raiz, plataformaDestino, registro = leerRegistro(raiz)) {
  const lock = JSON.parse(readFileSync(path.join(raiz, 'package-lock.json'), 'utf8'));
  return Object.keys(PAQUETES).map((paquete) => {
    const version = lock.packages[`node_modules/${paquete}`]?.version;
    const hash = registro.compilados[paquete]?.[version]?.[plataformaDestino];
    if (!version || !/^[0-9a-f]{64}$/.test(hash ?? ''))
      throw new Error(
        `${paquete} ${String(version)}: sin compilado registrado para ${plataformaDestino}`,
      );
    return {
      paquete,
      archivo: destinoCompilado(/** @type {keyof typeof PAQUETES} */ (paquete)),
      sha256: hash,
    };
  });
}

/**
 * Los compilados que bajó el job del instalador (un artefacto de nativos.yml), verificados contra el registro
 * antes de usarlos: cada uno con su hash registrado, y nada de más. Devuelve dónde está cada uno y adónde va.
 */
export function compiladosVerificados(
  raiz,
  carpeta,
  plataformaDestino,
  registro = leerRegistro(raiz),
) {
  const manifiesto = manifiestoCompilado(raiz, plataformaDestino, registro);
  const esperados = new Map(
    manifiesto.map((m) => [
      `${plataformaDestino}__${m.paquete}__${PAQUETES[/** @type {keyof typeof PAQUETES} */ (m.paquete)]}`,
      m,
    ]),
  );
  const binarios = readdirSync(carpeta).filter((nombre) => !nombre.endsWith('.json'));
  const sobran = binarios.filter((nombre) => !esperados.has(nombre));
  if (sobran.length > 0) throw new Error(`compilados que no se esperaban: ${sobran.join(', ')}`);
  return [...esperados].map(([nombre, m]) => {
    const ruta = path.join(carpeta, nombre);
    if (!existsSync(ruta)) throw new Error(`falta el compilado ${nombre}`);
    if (sha256(readFileSync(ruta)) !== m.sha256)
      throw new Error(`${nombre} no coincide con el hash registrado (ADR 007)`);
    return { ...m, origen: ruta };
  });
}

/**
 * El bundle del proceso principal tiene que traer el manifiesto de los compilados (QATLAS_NATIVOS=compilados):
 * cada hash compilado está y ningún precompilado de win32-x64 (nativos-hashes.json).
 */
export function problemasDelManifiesto(textoDelBundle, compilados, precompilados) {
  const problemas = [];
  for (const { paquete, sha256 } of compilados) {
    if (!textoDelBundle.includes(sha256))
      problemas.push(
        `el bundle no trae el hash compilado de ${paquete}: falta QATLAS_NATIVOS=compilados`,
      );
  }
  for (const hash of precompilados) {
    if (textoDelBundle.includes(hash)) problemas.push('el bundle trae el hash de un precompilado');
  }
  return problemas;
}

function comparar(carpeta) {
  const resultados = [];
  const recorrer = (actual, copia) => {
    for (const entrada of readdirSync(actual, { withFileTypes: true })) {
      const ruta = path.join(actual, entrada.name);
      // Cada artefacto se baja en su carpeta: nativos-<so>-<copia>.
      if (entrada.isDirectory()) recorrer(ruta, /-([ab])$/.exec(entrada.name)?.[1] ?? copia);
      else if (entrada.name.endsWith('.json'))
        resultados.push({ ...JSON.parse(readFileSync(ruta, 'utf8')), copia });
    }
  };
  recorrer(carpeta, undefined);
  const lineas = ['## D3: nativos compilados desde el tarball', ''];
  for (const r of [...resultados].sort((x, y) =>
    `${x.plataforma}${x.paquete}${x.copia}`.localeCompare(`${y.plataforma}${y.paquete}${y.copia}`),
  )) {
    lineas.push(
      `- **${r.plataforma} · ${r.paquete}@${r.version} · copia ${String(r.copia)}:** \`${r.sha256}\` (${String(r.bytes)} B) · headers de Node ${r.cabecerasNode} · ${Object.entries(
        r.herramientas,
      )
        .map(([k, v]) => `${k} \`${v}\``)
        .join(' · ')}`,
    );
  }
  const problemas = problemasDeCompilados(resultados, leerRegistro());
  lineas.push(
    '',
    problemas.length === 0 ? '**Todo coincide con el registro.**' : '### Problemas',
    '',
  );
  for (const p of problemas) lineas.push(`- ${p}`);
  console.log(lineas.join('\n'));
  return problemas.length === 0;
}

const directo = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (directo) {
  const [orden, argumento] = process.argv.slice(2);
  try {
    if (orden === 'compilar' && argumento) await compilar(argumento);
    else if (orden === 'comparar' && argumento) {
      if (!comparar(argumento)) process.exitCode = 1;
    } else throw new Error('uso: compilar-nativos.mjs compilar <salida> | comparar <carpeta>');
  } catch (error) {
    console.error(`[compilar-nativos] ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

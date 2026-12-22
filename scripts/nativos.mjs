/**
 * Registro de los módulos nativos precompilados (ADR 007).
 *
 * `scripts/nativos-hashes.json` guarda el SHA-256 de cada `.node` que traen los paquetes nativos, por
 * versión y por plataforma, revisado a mano. Lo usan tres lugares, con estas mismas funciones:
 *
 * - `scripts/verificar-nativos.mjs` (CI y `npm run check`): todo lo instalado, de todas las
 *   plataformas, tiene que coincidir con el registro.
 * - El build (`electron.vite.config.ts`): falla si no coincide, y lo que deja en la app es el valor
 *   registrado, no el que calculó del disco.
 * - Los tests de seguridad, con un binario con un byte cambiado.
 *
 * Los mensajes de error nunca llevan rutas absolutas: el log del CI es público.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

/** Los paquetes con binarios nativos que carga el proceso principal. */
export const PAQUETES_NATIVOS = ['argon2', 'better-sqlite3-multiple-ciphers'];

/** Desde dónde se resuelven: cada lugar del monorepo que los usa (una copia anidada también cuenta). */
const DESDE = ['apps/desktop', 'packages/crypto', 'packages/db', '.'];

export const leerRegistro = (raiz) =>
  JSON.parse(readFileSync(path.join(raiz, 'scripts/nativos-hashes.json'), 'utf8'));

export const sha256 = (datos) => createHash('sha256').update(datos).digest('hex');

/** Las carpetas instaladas de un paquete, sin repetir. Vacío si no está. */
export function carpetasDe(raiz, paquete) {
  const carpetas = new Set();
  for (const desde of DESDE) {
    try {
      const requerir = createRequire(path.join(raiz, desde, 'package.json'));
      carpetas.add(path.dirname(requerir.resolve(`${paquete}/package.json`)));
    } catch {
      // No lo usa ese lugar.
    }
  }
  return [...carpetas];
}

/** Todos los `.node` de `prebuilds/`, relativos a la carpeta del paquete, con barras normales. */
export function binariosDe(carpeta) {
  const base = path.join(carpeta, 'prebuilds');
  const encontrados = [];
  const recorrer = (actual) => {
    for (const nombre of readdirSync(actual)) {
      const ruta = path.join(actual, nombre);
      if (statSync(ruta).isDirectory()) recorrer(ruta);
      else if (nombre.endsWith('.node')) {
        encontrados.push(path.relative(carpeta, ruta).split(path.sep).join('/'));
      }
    }
  };
  if (existsSync(base)) recorrer(base);
  return encontrados.sort();
}

/**
 * Los `.node` de `build/`: los dos cargadores los prefieren a `prebuilds/` (argon2 por node-gyp-build;
 * SQLCipher mira antes `build/Debug` y `build/Release`). En node_modules no tiene que haber ninguno: el
 * instalador los pone solo mientras se arma (construir-instalador.mjs) y los saca al terminar.
 */
export function compiladosSueltos(carpeta) {
  const base = path.join(carpeta, 'build');
  if (!existsSync(base)) return [];
  return readdirSync(base, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.node'))
    .map((e) => path.relative(carpeta, path.join(e.parentPath, e.name)).split(path.sep).join('/'))
    .sort();
}

/**
 * Compara lo instalado con el registro. Devuelve los problemas (vacío si todo coincide): una versión
 * sin registrar, un binario que no está en el registro, uno registrado que falta, o un hash distinto.
 */
export function verificarInstalados(raiz, registro = leerRegistro(raiz)) {
  const problemas = [];
  for (const paquete of PAQUETES_NATIVOS) {
    const carpetas = carpetasDe(raiz, paquete);
    if (carpetas.length === 0) problemas.push(`${paquete}: no está instalado`);
    for (const carpeta of carpetas) {
      const { version } = JSON.parse(readFileSync(path.join(carpeta, 'package.json'), 'utf8'));
      const registrados = registro[paquete]?.[version];
      if (!registrados) {
        problemas.push(
          `${paquete} ${version}: versión no registrada en scripts/nativos-hashes.json`,
        );
        continue;
      }
      for (const archivo of compiladosSueltos(carpeta)) {
        problemas.push(
          `${paquete} ${version}: ${archivo} se cargaría antes que prebuilds/ y no está en el registro`,
        );
      }
      const instalados = binariosDe(carpeta);
      for (const archivo of instalados) {
        const esperado = registrados[archivo];
        if (!esperado) {
          problemas.push(`${paquete} ${version}: ${archivo} no está en el registro`);
        } else if (sha256(readFileSync(path.join(carpeta, archivo))) !== esperado) {
          problemas.push(`${paquete} ${version}: ${archivo} no coincide con el hash registrado`);
        }
      }
      for (const archivo of Object.keys(registrados)) {
        if (!instalados.includes(archivo)) {
          problemas.push(`${paquete} ${version}: falta ${archivo}, que está registrado`);
        }
      }
    }
  }
  return problemas;
}

/**
 * Lo que el build deja en la app: los valores registrados de esta plataforma. Antes verifica todo lo
 * instalado, y falla si algo no coincide o si esta plataforma no tiene binarios registrados.
 */
export function manifiestoRegistrado(raiz, plataforma, registro = leerRegistro(raiz)) {
  const problemas = verificarInstalados(raiz, registro);
  if (problemas.length > 0) {
    throw new Error(
      `Módulos nativos que no coinciden con el registro (ADR 007):\n- ${problemas.join('\n- ')}`,
    );
  }
  return PAQUETES_NATIVOS.flatMap((paquete) => {
    // La copia que carga el proceso principal es la que resuelve apps/desktop.
    const [carpeta] = carpetasDe(raiz, paquete);
    const { version } = JSON.parse(readFileSync(path.join(carpeta, 'package.json'), 'utf8'));
    const deLaPlataforma = Object.entries(registro[paquete][version]).filter(
      ([archivo]) =>
        archivo === `prebuilds/${plataforma}.node` ||
        archivo.startsWith(`prebuilds/${plataforma}/`),
    );
    if (deLaPlataforma.length === 0) {
      throw new Error(`${paquete} ${version}: no hay binarios registrados para ${plataforma}`);
    }
    return deLaPlataforma.map(([archivo, hash]) => ({ paquete, archivo, sha256: hash }));
  });
}

/** Para registrar una versión nueva, después de revisarla: los hashes de lo instalado. */
export function calcularRegistro(raiz) {
  const registro = {};
  for (const paquete of PAQUETES_NATIVOS) {
    const [carpeta] = carpetasDe(raiz, paquete);
    if (!carpeta) continue;
    const { version } = JSON.parse(readFileSync(path.join(carpeta, 'package.json'), 'utf8'));
    registro[paquete] = {
      [version]: Object.fromEntries(
        binariosDe(carpeta).map((archivo) => [
          archivo,
          sha256(readFileSync(path.join(carpeta, archivo))),
        ]),
      ),
    };
  }
  return registro;
}

// ---------------------------------------------------------------------------------------------------------
// Binarios que no van en la app pero se ejecutan en este equipo o en el CI: al instalar (setup:native) y al
// construir. Se registran solo para los destinos donde corren: el equipo de desarrollo (Windows x64) y el CI
// (Linux x64 con glibc). En otro destino, fallan cerrado: no hay hash con qué compararlos.

/** Los destinos con hashes registrados para los binarios de instalación y de build. */
export const DESTINOS_REGISTRADOS = ['win32-x64', 'linux-x64-gnu'];

/**
 * Binarios que corren al instalar, antes de que corra el script permitido que los usa: paquete → archivo que
 * carga en cada destino. `@electron-internal/extract-zip` trae los de todas las plataformas en el mismo
 * paquete; el install.js de Electron lo usa para descomprimir el binario de Electron.
 */
export const BINARIOS_DE_INSTALACION = {
  '@electron-internal/extract-zip': {
    'win32-x64': 'index.win32-x64-msvc.node',
    'linux-x64-gnu': 'index.linux-x64-gnu.node',
  },
};

/** El destino de este proceso: `win32-x64`, `linux-x64-gnu`, `linux-x64-musl`, `darwin-arm64`… */
export function destinoActual({
  plataforma = process.platform,
  arquitectura = process.arch,
  glibc = plataforma === 'linux'
    ? Boolean(process.report?.getReport?.()?.header?.glibcVersionRuntime)
    : undefined,
} = {}) {
  const base = `${plataforma}-${arquitectura}`;
  return plataforma === 'linux' ? `${base}-${glibc ? 'gnu' : 'musl'}` : base;
}

/** Las carpetas instaladas de un paquete, según el lockfile (también las anidadas). Falla sin lockfile. */
export function copiasInstaladas(raiz, paquete) {
  const lock = JSON.parse(readFileSync(path.join(raiz, 'package-lock.json'), 'utf8'));
  return Object.keys(lock.packages ?? {})
    .filter((clave) => clave.slice(clave.lastIndexOf('node_modules/') + 13) === paquete)
    .map((clave) => path.join(raiz, clave))
    .filter((carpeta) => existsSync(path.join(carpeta, 'package.json')));
}

/** Un archivo registrado de una copia: falta, no coincide, o coincide (null). */
function problemaDeArchivo(paquete, version, carpeta, archivo, esperado) {
  const ruta = path.join(carpeta, archivo);
  if (!existsSync(ruta)) return `${paquete} ${version}: falta ${archivo}, que está registrado`;
  if (sha256(readFileSync(ruta)) !== esperado) {
    return `${paquete} ${version}: ${archivo} no coincide con el hash registrado`;
  }
  return null;
}

/**
 * Los binarios de instalación de este destino, antes de correr un script permitido. Falla cerrado: un destino
 * sin hash registrado, un paquete que no está, una versión sin registrar o un hash distinto.
 */
export function verificarBinariosDeInstalacion(
  raiz,
  destino = destinoActual(),
  registro = leerRegistro(raiz),
) {
  const problemas = [];
  for (const [paquete, porDestino] of Object.entries(BINARIOS_DE_INSTALACION)) {
    const archivo = porDestino[destino];
    if (!archivo) {
      problemas.push(`${paquete}: no hay binario registrado para ${destino}`);
      continue;
    }
    const copias = copiasInstaladas(raiz, paquete);
    if (copias.length === 0) problemas.push(`${paquete}: no está instalado`);
    for (const carpeta of copias) {
      const { version } = JSON.parse(readFileSync(path.join(carpeta, 'package.json'), 'utf8'));
      const registrados = registro[paquete]?.[version];
      if (!registrados) {
        problemas.push(
          `${paquete} ${version}: versión no registrada en scripts/nativos-hashes.json`,
        );
        continue;
      }
      if (!registrados[archivo]) {
        problemas.push(`${paquete} ${version}: ${archivo} (${destino}) no está en el registro`);
      }
      // Los dos destinos, en cualquier equipo: el paquete trae los dos.
      for (const [registrado, esperado] of Object.entries(registrados)) {
        const problema = problemaDeArchivo(paquete, version, carpeta, registrado, esperado);
        if (problema) problemas.push(problema);
      }
    }
  }
  return problemas;
}

/**
 * Binarios que corren al construir (Vite, electron-vite y Tailwind): familia → paquete que se carga en cada
 * destino. No van en la app, pero un binario alterado puede cambiar lo que se empaqueta.
 */
export const BINARIOS_DE_BUILD = {
  rolldown: {
    'win32-x64': '@rolldown/binding-win32-x64-msvc',
    'linux-x64-gnu': '@rolldown/binding-linux-x64-gnu',
  },
  '@tailwindcss/oxide': {
    'win32-x64': '@tailwindcss/oxide-win32-x64-msvc',
    'linux-x64-gnu': '@tailwindcss/oxide-linux-x64-gnu',
  },
  lightningcss: {
    'win32-x64': 'lightningcss-win32-x64-msvc',
    'linux-x64-gnu': 'lightningcss-linux-x64-gnu',
  },
};

/** Los binarios de una carpeta de paquete, relativos y con barras normales (sin node_modules anidados). */
function binariosDelPaquete(carpeta) {
  const encontrados = [];
  const recorrer = (actual) => {
    for (const entrada of readdirSync(actual, { withFileTypes: true })) {
      const ruta = path.join(actual, entrada.name);
      if (entrada.isDirectory()) {
        if (entrada.name !== 'node_modules') recorrer(ruta);
      } else if (/\.(node|exe|dll|so|dylib)$/i.test(entrada.name)) {
        encontrados.push(path.relative(carpeta, ruta).split(path.sep).join('/'));
      }
    }
  };
  recorrer(carpeta);
  return encontrados.sort();
}

/**
 * Los binarios de build de este destino, antes de construir. Falla cerrado: un destino sin hash registrado,
 * el paquete de este destino que no está, una versión sin registrar (una actualización), un binario de más,
 * uno registrado que falta o un hash distinto.
 */
export function verificarBinariosDeBuild(
  raiz,
  destino = destinoActual(),
  registro = leerRegistro(raiz),
) {
  const problemas = [];
  for (const [familia, porDestino] of Object.entries(BINARIOS_DE_BUILD)) {
    const paquete = porDestino[destino];
    if (!paquete) {
      problemas.push(`${familia}: no hay binario registrado para ${destino}`);
      continue;
    }
    const copias = copiasInstaladas(raiz, paquete);
    if (copias.length === 0) problemas.push(`${paquete}: no está instalado`);
    for (const carpeta of copias) {
      const { version } = JSON.parse(readFileSync(path.join(carpeta, 'package.json'), 'utf8'));
      const registrados = registro[paquete]?.[version];
      if (!registrados) {
        problemas.push(
          `${paquete} ${version}: versión no registrada en scripts/nativos-hashes.json`,
        );
        continue;
      }
      const instalados = binariosDelPaquete(carpeta);
      for (const archivo of instalados) {
        if (!registrados[archivo]) {
          problemas.push(`${paquete} ${version}: ${archivo} no está en el registro`);
        }
      }
      for (const [archivo, esperado] of Object.entries(registrados)) {
        const problema = problemaDeArchivo(paquete, version, carpeta, archivo, esperado);
        if (problema) problemas.push(problema);
      }
    }
  }
  return problemas;
}

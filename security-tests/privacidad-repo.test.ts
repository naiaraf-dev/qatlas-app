/**
 * Datos personales en el repositorio. El repo es público: ningún archivo versionado puede
 * identificar a la autora ni a su equipo (ver "Reglas de seguridad" en CLAUDE.md).
 *
 * Los hallazgos dicen archivo, línea y regla, y NUNCA el valor encontrado ni los valores de la
 * máquina, porque los logs del CI son públicos.
 *
 * Límite: solo reconoce formatos (rutas, emails) y los valores de la máquina donde corre. Un nombre y
 * apellido o el nombre de una organización no se pueden detectar sin escribirlos acá, así que eso sigue
 * dependiendo de la revisión.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  EXTENSIONES_DE_IMAGEN,
  limpiarPng,
  limpiarSvg,
  metadatosDe,
  textoFueraDePixelesGif,
} from '../scripts/metadatos-imagenes.mjs';
import { armarGif } from '../scripts/gif-readme.mjs';
import { esEspecifico, NOMBRES_PERMITIDOS } from '../scripts/valores-genericos.mjs';

const RAIZ = fileURLToPath(new URL('..', import.meta.url));

const DOMINIOS_PERMITIDOS = ['example.com', 'example.test'];
const EMAILS_NOREPLY_GITHUB = /^(?:noreply@github\.com|[^@\s]+@users\.noreply\.github\.com)$/i;

const NOMBRE = String.raw`[A-Za-z0-9][^\s\\/'"\x60<>()\[\]{}$*:,;]*`;
const SEP = String.raw`(?:\\\\|\\|/)`;

/** El nombre de usuario queda en el grupo 1. El lookbehind evita tomar rutas dentro de una URL. */
const RUTAS_DE_USUARIO = [
  new RegExp(String.raw`[A-Za-z]:${SEP}Users${SEP}(${NOMBRE})`, 'gi'),
  new RegExp(String.raw`(?<![\w.:/-])(?:/[a-z])?/(?:Users|home)/(${NOMBRE})`, 'g'),
];

// El dominio termina en letras: así no toma versiones de paquetes como "react@19.3.1".
const EMAIL = /[A-Za-z0-9._%+-]+@((?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,})/g;

interface ValoresMaquina {
  usuario: string;
  carpetaPersonal: string;
  equipo: string;
}

function escapar(texto: string): string {
  return texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Palabra completa: que "ana" no coincida dentro de "mañana" ni un equipo "pc1" dentro de "pc10". */
function comoPalabra(valor: string): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapar(valor)}(?![\\p{L}\\p{N}])`, 'iu');
}

/** Devuelve solo nombres de reglas. Nunca incluye los valores, ni siquiera para depurar. */
function reglasDeMaquina(valores: ValoresMaquina): { regla: string; patron: RegExp }[] {
  const reglas: { regla: string; patron: RegExp }[] = [];
  const segmentos = valores.carpetaPersonal.split(/[\\/]+/).filter(Boolean);
  const ultimo = segmentos.at(-1) ?? '';

  if (esEspecifico(valores.usuario)) {
    reglas.push({ regla: 'usuario de la máquina', patron: comoPalabra(valores.usuario) });
  }
  if (esEspecifico(ultimo)) {
    reglas.push({ regla: 'carpeta personal de la máquina', patron: comoPalabra(ultimo) });
  }
  if (segmentos.length > 1 && !NOMBRES_PERMITIDOS.has(ultimo.toLowerCase())) {
    // En cualquier formato de separador: barra invertida, barra invertida escapada o barra.
    const ruta = segmentos.map(escapar).join(SEP + '+');
    reglas.push({ regla: 'carpeta personal de la máquina', patron: new RegExp(ruta, 'i') });
  }
  if (esEspecifico(valores.equipo)) {
    reglas.push({ regla: 'nombre del equipo', patron: comoPalabra(valores.equipo) });
  }
  return reglas;
}

/**
 * Emails de terceros aceptados, con su par exacto paquete@versión (`emails-de-terceros.json`): el aviso
 * de obsolescencia que npm copia al lockfile puede traer el email público del autor del paquete. Se
 * guarda el SHA-256 del email, no el email. Solo cuenta en una línea `"deprecated"` de
 * `package-lock.json` que pertenece a ese paquete en esa versión, y solo para la regla de emails.
 */
interface ParAprobado {
  paquete: string;
  version: string;
  emailSha256: string;
  motivo: string;
}
const PARES_APROBADOS = (
  JSON.parse(readFileSync(path.join(RAIZ, 'security-tests/emails-de-terceros.json'), 'utf8')) as {
    pares: ParAprobado[];
  }
).pares;

/** El paquete y la versión de una línea del lockfile, si está dentro de una entrada de paquete. */
interface UbicacionEnLockfile {
  paquete: string;
  version: string;
}

/** Para cada línea del lockfile, a qué entrada pertenece (la clave `node_modules/...` y su `version`). */
export function ubicacionesDelLockfile(lineas: string[]): (UbicacionEnLockfile | null)[] {
  let paquete: string | null = null;
  let version: string | null = null;
  return lineas.map((linea) => {
    const clave = /^ {4}"((?:[^"]*\/)?node_modules\/[^"]+)": \{\s*$/.exec(linea);
    if (clave) {
      paquete = (clave[1] ?? '').replace(/^.*node_modules\//, '');
      version = null;
      return null;
    }
    if (/^ {4}[}"]/.test(linea)) {
      paquete = null;
      version = null;
      return null;
    }
    const conVersion = /^ {6}"version": "([^"]+)",?\s*$/.exec(linea);
    if (conVersion && paquete) version = conVersion[1] ?? null;
    return paquete && version ? { paquete, version } : null;
  });
}

export function emailDeTerceroAprobado(
  email: string,
  linea: string,
  ubicacion: UbicacionEnLockfile | null | undefined,
  pares: ParAprobado[] = PARES_APROBADOS,
): boolean {
  if (!ubicacion || !/^\s*"deprecated": "/.test(linea)) return false;
  const hash = createHash('sha256').update(email.toLowerCase()).digest('hex');
  return pares.some(
    (par) =>
      par.paquete === ubicacion.paquete &&
      par.version === ubicacion.version &&
      par.emailSha256 === hash,
  );
}

function emailPermitido(email: string, dominio: string): boolean {
  const d = dominio.toLowerCase();
  return (
    EMAILS_NOREPLY_GITHUB.test(email) ||
    DOMINIOS_PERMITIDOS.some((p) => d === p || d.endsWith(`.${p}`))
  );
}

/** Reglas que se incumplen en una línea, sin el contenido encontrado. */
/**
 * Nombres que no pueden aparecer en ningún archivo versionado, en ninguna forma (mayúsculas, dominios,
 * pegados a otra palabra): el de un proyecto real. Se arma por partes para que este archivo no lo
 * contenga. Los datos de ejemplo usan «Tienda Demo» y tienda-demo.test.
 */
const NOMBRES_PROHIBIDOS: { regla: string; patron: RegExp }[] = [
  { regla: 'nombre de un proyecto real', patron: new RegExp(['lex', 'ora'].join(''), 'i') },
];

function reglasIncumplidas(
  linea: string,
  deMaquina: { regla: string; patron: RegExp }[],
  ubicacion: UbicacionEnLockfile | null = null,
  pares: ParAprobado[] = PARES_APROBADOS,
): string[] {
  const incumplidas = new Set<string>();
  for (const patron of RUTAS_DE_USUARIO) {
    for (const [, nombre] of linea.matchAll(patron)) {
      if (!NOMBRES_PERMITIDOS.has((nombre ?? '').toLowerCase())) {
        incumplidas.add('ruta de usuario con un nombre no permitido');
      }
    }
  }
  for (const [email, dominio] of linea.matchAll(EMAIL)) {
    if (
      !emailPermitido(email, dominio ?? '') &&
      !emailDeTerceroAprobado(email, linea, ubicacion, pares)
    ) {
      incumplidas.add('email no permitido');
    }
  }
  for (const { regla, patron } of [...deMaquina, ...NOMBRES_PROHIBIDOS]) {
    if (patron.test(linea)) incumplidas.add(regla);
  }
  return [...incumplidas];
}

/**
 * Un GIF (el del README) es binario: `leerSiEsTexto` lo saltea. Se revisan sus bytes así: lo que no son
 * píxeles (cabecera y extensiones) con todas las reglas, y el archivo entero con los valores de esta
 * máquina. Los píxeles van comprimidos con LZW, así que un texto dibujado no queda legible en los bytes:
 * lo revisa el OCR de cada cuadro al generarlo (`e2e/readme.recorrido.ts`).
 */
function reglasDeGif(
  archivo: string,
  deMaquina: { regla: string; patron: RegExp }[],
  leer: (archivo: string) => Buffer | null = (a) => {
    try {
      return readFileSync(path.join(RAIZ, a));
    } catch {
      return null; // Borrado en la copia de trabajo y todavía no commiteado.
    }
  },
): string[] {
  if (!/\.gif$/i.test(archivo)) return [];
  const datos = leer(archivo);
  if (datos === null) return [];
  const incumplidas = new Set(
    reglasIncumplidas(textoFueraDePixelesGif(datos), deMaquina).map(
      (r) => `fuera de los píxeles: ${r}`,
    ),
  );
  const todo = datos.toString('latin1');
  for (const { regla, patron } of deMaquina) {
    if (patron.test(todo)) incumplidas.add(`en los bytes: ${regla}`);
  }
  return [...incumplidas];
}

/**
 * La cuenta de GitHub del repositorio identifica a la autora. Solo puede aparecer en el comando que verifica el
 * instalador, como `<cuenta>/qatlas-app`, en estos archivos (decisión de la autora, semana 10b). Se lee de
 * `git remote`, así este archivo no la contiene. Ampliar la lista necesita su consentimiento (CLAUDE.md).
 */
const ARCHIVOS_CON_EL_REPOSITORIO = [
  /^README\.md$/,
  /^SECURITY\.md$/,
  /^docs\/versiones\/[^/]+\.md$/,
];

function duenoDelRepositorio(): string | null {
  const resultado = spawnSync('git', ['remote', 'get-url', 'origin'], {
    cwd: RAIZ,
    encoding: 'utf8',
  });
  const url = resultado.status === 0 ? resultado.stdout.trim() : '';
  return /github\.com[/:]([A-Za-z0-9-]+)\//.exec(url)?.[1] ?? null;
}

function reglasDelRepositorio(archivo: string, linea: string, dueno: string | null): string[] {
  if (!dueno) return [];
  const incumplidas = new Set<string>();
  const permitido = ARCHIVOS_CON_EL_REPOSITORIO.some((patron) => patron.test(archivo));
  const cuenta = new RegExp(
    `(?<![\\p{L}\\p{N}-])${escapar(dueno)}(?![\\p{L}\\p{N}-])(\\/qatlas-app\\b)?`,
    'giu',
  );
  for (const [, repositorio] of linea.matchAll(cuenta)) {
    if (!repositorio) incumplidas.add('cuenta de GitHub del repositorio');
    else if (!permitido) {
      incumplidas.add(
        'cuenta de GitHub del repositorio fuera de README, SECURITY y las notas de versión',
      );
    }
  }
  // En los archivos permitidos, el comando tiene que nombrar este repositorio y no otro.
  if (permitido) {
    for (const [, otra] of linea.matchAll(
      /(?:--repo\s+|--signer-workflow\s+|github\.com\/)([A-Za-z0-9-]+)\/qatlas-app\b/g,
    )) {
      if ((otra ?? '').toLowerCase() !== dueno.toLowerCase()) {
        incumplidas.add('otra cuenta en el comando del repositorio');
      }
    }
  }
  return [...incumplidas];
}

/** Archivos versionados y los nuevos sin ignorar, para detectarlo también antes de commitear. */
function archivosDelRepo(): string[] {
  const salida = execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--deduplicate'],
    { cwd: RAIZ, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  return salida.split('\0').filter(Boolean);
}

function leerSiEsTexto(archivo: string): string | null {
  let contenido: Buffer;
  try {
    contenido = readFileSync(path.join(RAIZ, archivo));
  } catch {
    return null; // Borrado en la copia de trabajo y todavía no commiteado.
  }
  return contenido.includes(0) ? null : contenido.toString('utf8');
}

describe('Datos personales en el repositorio', () => {
  const deMaquina = reglasDeMaquina({
    usuario: os.userInfo().username,
    carpetaPersonal: os.homedir(),
    equipo: os.hostname(),
  });

  const dueno = duenoDelRepositorio();

  it('ningún archivo contiene rutas de usuario, emails ni datos de esta máquina', () => {
    // Sin el dueño del repositorio no se puede revisar dónde aparece: falla cerrado.
    expect(
      dueno,
      'no se pudo leer el dueño del repositorio (git remote get-url origin)',
    ).toBeTruthy();
    const archivos = archivosDelRepo();
    expect(archivos.length).toBeGreaterThan(0);

    const hallazgos: string[] = [];
    for (const archivo of archivos) {
      for (const regla of reglasIncumplidas(archivo, deMaquina)) {
        hallazgos.push(`${archivo} (nombre del archivo): ${regla}`);
      }
      for (const regla of reglasDeGif(archivo, deMaquina)) hallazgos.push(`${archivo}: ${regla}`);
      const texto = leerSiEsTexto(archivo);
      if (texto === null) continue;
      const lineas = texto.split('\n');
      // Solo en el lockfile una línea puede pertenecer a un paquete@versión aprobado.
      const ubicaciones =
        archivo === 'package-lock.json' ? ubicacionesDelLockfile(lineas) : lineas.map(() => null);
      lineas.forEach((linea, i) => {
        for (const regla of reglasIncumplidas(linea, deMaquina, ubicaciones[i])) {
          hallazgos.push(`${archivo}:${i + 1}: ${regla}`);
        }
        for (const regla of reglasDelRepositorio(archivo, linea, dueno)) {
          hallazgos.push(`${archivo}:${i + 1}: ${regla}`);
        }
      });
    }
    // El mensaje solo lleva archivo, línea y regla: los logs del CI son públicos.
    expect(hallazgos).toEqual([]);
  });
});

describe('Emails de terceros en el lockfile (lista exacta)', () => {
  // Un email inventado, armado por partes: no es de nadie.
  const email = ['autora-de-un-paquete', 'example.org'].join('@');
  const pares: ParAprobado[] = [
    {
      paquete: 'glob',
      version: '7.2.3',
      emailSha256: createHash('sha256').update(email).digest('hex'),
      motivo: 'prueba',
    },
  ];
  const aviso = `      "deprecated": "Ya no se mantiene. Soporte: ${email}",`;
  const glob723 = { paquete: 'glob', version: '7.2.3' };
  const reglas = (linea: string, ubicacion: UbicacionEnLockfile | null) =>
    reglasIncumplidas(linea, [], ubicacion, pares);

  it('control positivo: el par aprobado en su línea "deprecated" no cuenta', () => {
    expect(reglas(aviso, glob723)).toEqual([]);
  });

  it('el mismo email en otro campo de la misma entrada cuenta', () => {
    expect(reglas(`      "author": "${email}",`, glob723)).toEqual(['email no permitido']);
  });

  it('el mismo email en otro archivo cuenta', () => {
    expect(reglas(aviso, null)).toEqual(['email no permitido']);
  });

  it('una ruta de usuario en el aviso aprobado sigue contando', () => {
    const conRuta = `      "deprecated": "Soporte: ${email}. Ver C:\\\\Users\\\\zoe\\\\notas",`;
    expect(reglas(conRuta, glob723)).toEqual(['ruta de usuario con un nombre no permitido']);
  });

  it('el mismo email con otra versión de glob cuenta', () => {
    expect(reglas(aviso, { paquete: 'glob', version: '7.2.0' })).toEqual(['email no permitido']);
  });

  it('otro email en el aviso del par aprobado cuenta', () => {
    const otro = ['otra-persona', 'example.org'].join('@');
    expect(reglas(aviso.replace(email, otro), glob723)).toEqual(['email no permitido']);
  });

  it('ubica cada línea del lockfile en su paquete@versión', () => {
    const lineas = [
      '  "packages": {',
      '    "node_modules/glob": {',
      '      "version": "7.2.3",',
      aviso,
      '    },',
      '    "node_modules/a/node_modules/glob": {',
      '      "version": "7.2.0",',
      aviso,
      '    }',
    ];
    const ubicaciones = ubicacionesDelLockfile(lineas);
    expect(ubicaciones[3]).toEqual(glob723);
    expect(ubicaciones[7]).toEqual({ paquete: 'glob', version: '7.2.0' });
    expect(ubicaciones[4]).toBeNull();
  });

  it('cada par de la lista existe en el lockfile, con un email en su aviso y su motivo', () => {
    const lock = JSON.parse(readFileSync(path.join(RAIZ, 'package-lock.json'), 'utf8')) as {
      packages: Record<string, { version?: string; deprecated?: string }>;
    };
    for (const par of PARES_APROBADOS) {
      expect(par.motivo.length).toBeGreaterThan(20);
      const entradas = Object.entries(lock.packages).filter(
        ([clave, e]) => clave.endsWith(`node_modules/${par.paquete}`) && e.version === par.version,
      );
      const hashes = entradas.flatMap(([, e]) =>
        [...(e.deprecated ?? '').matchAll(EMAIL)].map(([encontrado]) =>
          createHash('sha256').update(encontrado.toLowerCase()).digest('hex'),
        ),
      );
      expect(hashes, `${par.paquete}@${par.version}`).toContain(par.emailSha256);
    }
  });
});

describe('Metadatos en las imágenes', () => {
  it('ninguna imagen del repo trae metadatos (EXIF, XMP, comentarios, software, C2PA)', () => {
    const imagenes = archivosDelRepo().filter((archivo) => EXTENSIONES_DE_IMAGEN.test(archivo));
    expect(imagenes.length).toBeGreaterThan(0);
    const hallazgos: string[] = [];
    for (const archivo of imagenes) {
      let datos: Buffer;
      try {
        datos = readFileSync(path.join(RAIZ, archivo));
      } catch {
        continue; // Borrado en la copia de trabajo y todavía no commiteado.
      }
      for (const metadato of metadatosDe(datos, path.extname(archivo))) {
        hallazgos.push(`${archivo}: ${metadato}`);
      }
    }
    // Solo el archivo y el tipo de metadato, nunca su contenido. Se quitan con scripts/marca.mjs --limpiar.
    expect(hallazgos).toEqual([]);
  });

  it('el detector encuentra los metadatos, y la limpieza los saca', () => {
    // Un PNG mínimo de 1×1 con un chunk de texto (como el que dejan muchas herramientas).
    const chunk = (tipo: string, datos: Buffer) => {
      const largo = Buffer.alloc(4);
      largo.writeUInt32BE(datos.length);
      return Buffer.concat([largo, Buffer.from(tipo, 'latin1'), datos, Buffer.alloc(4)]);
    };
    const ihdr = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]);
    const png = Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk('IHDR', ihdr),
      chunk('tEXt', Buffer.from('Software Editor de ejemplo', 'latin1')),
      chunk('IDAT', Buffer.from([0])),
      chunk('IEND', Buffer.alloc(0)),
    ]);
    expect(metadatosDe(png, '.png')).toEqual(['chunk tEXt']);
    expect(metadatosDe(limpiarPng(png), '.png')).toEqual([]);

    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://example.com/i" inkscape:version="1"><!-- hecho a mano --><metadata><rdf:RDF/></metadata><rect width="1" height="1"/></svg>';
    expect(metadatosDe(Buffer.from(svg), '.svg')).toEqual(
      expect.arrayContaining(['metadata', 'comentario', 'RDF', 'Inkscape']),
    );
    const limpio = limpiarSvg(svg);
    expect(metadatosDe(Buffer.from(limpio), '.svg')).toEqual([]);
    expect(limpio).toContain('<rect width="1" height="1"/>');

    // Un GIF: solo las imágenes, su control gráfico y el bucle de NETSCAPE2.0.
    const blanco = Buffer.alloc(2 * 2 * 4, 255);
    const gif = armarGif({ ancho: 2, alto: 2, cuadros: [{ rgba: blanco, demoraMs: 125 }] });
    expect(metadatosDe(gif, '.gif')).toEqual([]);
    const conBloque = (etiqueta: number, contenido: Buffer) =>
      Buffer.concat([
        gif.subarray(0, -1),
        Buffer.from([0x21, etiqueta, contenido.length]),
        contenido,
        Buffer.from([0x00, 0x3b]),
      ]);
    expect(metadatosDe(conBloque(0xfe, Buffer.from('hecho a mano')), '.gif')).toEqual([
      'comentario',
    ]);
    expect(metadatosDe(conBloque(0xff, Buffer.from('XMP DataXMP<x:xmpmeta/>')), '.gif')).toEqual([
      'XMP',
    ]);
    expect(metadatosDe(conBloque(0xff, Buffer.from('EDITOR01abcdatos')), '.gif')).toEqual([
      'extensión de aplicación',
    ]);
    expect(metadatosDe(conBloque(0x01, Buffer.alloc(13)), '.gif')).toEqual(['texto plano']);
    // El bucle con datos de más ya no es el bucle.
    expect(
      metadatosDe(conBloque(0xff, Buffer.from('NETSCAPE2.0\x01\x00\x00extra', 'latin1')), '.gif'),
    ).toEqual(['extensión de aplicación']);
    expect(metadatosDe(Buffer.concat([gif, Buffer.from('cola')]), '.gif')).toEqual([
      'datos después del final',
    ]);
    expect(metadatosDe(gif.subarray(0, gif.length - 3), '.gif')).toEqual(['GIF truncado']);
    expect(metadatosDe(Buffer.from('GIF90a'), '.gif')).toEqual(['no es un GIF']);

    // Un formato que el detector no sabe revisar falla cerrado.
    expect(metadatosDe(Buffer.from([0xff, 0xd8]), '.jpg')).toEqual([
      'formato .jpg sin revisar: agregarlo a scripts/metadatos-imagenes.mjs',
    ]);
  });
});

// Las muestras se arman en tiempo de ejecución para que este archivo, que también se escanea, no
// dispare sus propias reglas. Todos los nombres son inventados.
const N = 'zoe';
const FICTICIO = `${N}.ficticia`;
const CORREO = 'correo.invalid';
const EJEMPLO = 'example.com';

describe('Datos personales · el detector funciona', () => {
  const maquina = reglasDeMaquina({
    usuario: FICTICIO,
    carpetaPersonal: `C:\\Users\\${FICTICIO}`,
    equipo: 'EQUIPO-FICTICIO-42',
  });

  it.each([
    ['Windows', `C:\\Users\\${N}\\AppData`],
    ['Windows escapada', `C:\\\\Users\\\\${N}\\\\AppData`],
    ['Windows con barras', `C:/Users/${N}/AppData`],
    ['minúsculas', `c:\\users\\${N}`],
    ['macOS', `cd /Users/${N}/proyecto`],
    ['Linux', `"/home/${N}/.config"`],
    ['Git Bash', `/c/Users/${N}/proyecto`],
  ])('detecta una ruta de usuario: %s', (_nombre, linea) => {
    expect(reglasIncumplidas(linea, [])).toEqual(['ruta de usuario con un nombre no permitido']);
  });

  it.each([
    'C:\\Users\\ana\\AppData\\Local\\QAtlas\\boveda.db',
    '/home/runner/work',
    '/Users/ana/proyecto',
    'https://example.com/home/inicio',
    'GET /users/42',
    'X:\\Users\\<nombre>, /Users/<nombre>',
  ])('acepta: %s', (linea) => {
    expect(reglasIncumplidas(linea, [])).toEqual([]);
  });

  it.each(['ana@example.com', 'qa@sub.example.test', '123+ana@users.noreply.github.com'])(
    'acepta el email %s',
    (linea) => {
      expect(reglasIncumplidas(linea, [])).toEqual([]);
    },
  );

  it.each([`ana@${CORREO}`, `ana@sub.${CORREO}`, `ana@no${EJEMPLO}`])(
    'rechaza un email fuera de los dominios permitidos',
    (linea) => {
      expect(reglasIncumplidas(linea, [])).toEqual(['email no permitido']);
    },
  );

  it('en un GIF, una ruta o un email fuera de los píxeles y un valor de la máquina en los bytes cuentan', () => {
    const blanco = Buffer.alloc(2 * 2 * 4, 255);
    const gif = armarGif({ ancho: 2, alto: 2, cuadros: [{ rgba: blanco, demoraMs: 125 }] });
    const conComentario = (texto: string) =>
      Buffer.concat([
        gif.subarray(0, -1),
        Buffer.from([0x21, 0xfe, Buffer.byteLength(texto, 'latin1')]),
        Buffer.from(texto, 'latin1'),
        Buffer.from([0x00, 0x3b]),
      ]);
    const revisar = (datos: Buffer) => reglasDeGif('docs/x.gif', maquina, () => datos);
    // Control: el GIF limpio no da nada.
    expect(revisar(gif)).toEqual([]);
    expect(revisar(conComentario(`C:\\Users\\${N}\\AppData`))).toEqual([
      'fuera de los píxeles: ruta de usuario con un nombre no permitido',
    ]);
    expect(revisar(conComentario(`ana@${CORREO}`))).toEqual([
      'fuera de los píxeles: email no permitido',
    ]);
    // El valor de la máquina, pegado al final de los bytes (fuera de toda estructura), también.
    expect(revisar(Buffer.concat([gif, Buffer.from(` ${FICTICIO} `, 'latin1')]))).toContain(
      'en los bytes: usuario de la máquina',
    );
    // Solo los .gif.
    expect(reglasDeGif('docs/x.png', maquina, () => conComentario(`ana@${CORREO}`))).toEqual([]);
  });

  it('la cuenta del repositorio: solo como <cuenta>/qatlas-app y solo en README, SECURITY y las notas', () => {
    const cuenta = `${N}-ficticia`;
    const comando = `gh attestation verify x.exe --repo ${cuenta}/qatlas-app`;
    // Control: en los archivos permitidos, pasa.
    for (const archivo of ['README.md', 'SECURITY.md', 'docs/versiones/0.1.0.md']) {
      expect(reglasDelRepositorio(archivo, comando, cuenta)).toEqual([]);
    }
    expect(reglasDelRepositorio('docs/fase-2.md', comando, cuenta)).toEqual([
      'cuenta de GitHub del repositorio fuera de README, SECURITY y las notas de versión',
    ]);
    expect(reglasDelRepositorio('README.md', `hecho por ${cuenta}`, cuenta)).toEqual([
      'cuenta de GitHub del repositorio',
    ]);
    expect(
      reglasDelRepositorio(
        'README.md',
        'gh attestation verify x.exe --repo otra/qatlas-app',
        cuenta,
      ),
    ).toEqual(['otra cuenta en el comando del repositorio']);
    // Sin la cuenta en el texto, nada (por ejemplo, la carpeta del checkout del runner).
    expect(reglasDelRepositorio('x.ts', '/home/runner/work/qatlas-app/qatlas-app', cuenta)).toEqual(
      [],
    );
  });

  it('no confunde versiones de paquetes con emails', () => {
    expect(reglasIncumplidas('npx paquete@1.10.3 y @types/node@22.0.0', [])).toEqual([]);
  });

  it.each([
    ['usuario', `hola ${FICTICIO}`, 'usuario de la máquina'],
    ['equipo', 'en equipo-ficticio-42.', 'nombre del equipo'],
    ['carpeta con barras', `en C:/Users/${FICTICIO}/x`, 'carpeta personal de la máquina'],
    ['carpeta escapada', `en C:\\\\Users\\\\${FICTICIO}`, 'carpeta personal de la máquina'],
  ])('detecta un valor de la máquina: %s', (_nombre, linea, regla) => {
    expect(reglasIncumplidas(linea, maquina)).toContain(regla);
  });

  it('ignora valores genéricos o muy cortos, y coincide solo con palabras completas', () => {
    const generica = reglasDeMaquina({
      usuario: 'admin',
      carpetaPersonal: 'admin',
      equipo: 'pc1',
    });
    expect(generica).toEqual([]);

    const corta = reglasDeMaquina({ usuario: 'zoel', carpetaPersonal: '', equipo: '' });
    expect(reglasIncumplidas('la zoelandia', corta)).toEqual([]);
    expect(reglasIncumplidas('dijo zoel', corta)).toEqual(['usuario de la máquina']);
  });

  it('una carpeta personal completa con nombre genérico sigue detectándose', () => {
    const generico = 'admin';
    const reglas = reglasDeMaquina({
      usuario: generico,
      carpetaPersonal: `C:\\Users\\${generico}`,
      equipo: '',
    });
    expect(reglasIncumplidas(`en C:/Users/${generico}`, reglas)).toContain(
      'carpeta personal de la máquina',
    );
    expect(reglasIncumplidas('el admin del sistema', reglas)).toEqual([]);
  });

  it('detecta el nombre del proyecto real en cualquier forma, y no el nombre de ejemplo', () => {
    const nombre = ['Lex', 'ora'].join('');
    for (const linea of [
      `proyecto: '${nombre}'`,
      `https://app.${nombre.toLowerCase()}.test/`,
      `${nombre.toUpperCase()}.Test`,
      `evil${nombre.toLowerCase()}.test`,
    ]) {
      expect(reglasIncumplidas(linea, []), linea).toContain('nombre de un proyecto real');
    }
    expect(
      reglasIncumplidas("proyecto: 'Tienda Demo' en https://app.tienda-demo.test/", []),
    ).toEqual([]);
  });

  it('el resultado nunca incluye el valor encontrado', () => {
    const resultado = reglasIncumplidas(
      `C:\\Users\\${N}\\x ${N}@${CORREO} ${FICTICIO} EQUIPO-FICTICIO-42`,
      maquina,
    );
    expect(resultado).toHaveLength(5);
    expect(JSON.stringify(resultado)).not.toMatch(/zoe|FICTICIO|correo/i);
  });
});

describe('Configuración local de Claude Code', () => {
  const ARCHIVO = '.claude/settings.local.json';

  it('.claude/settings.local.json está en .gitignore y no está en el repo', () => {
    // Tiene permisos y rutas de la máquina de quien trabaja: nunca se versiona.
    const ignorado = spawnSync('git', ['check-ignore', '-q', '--no-index', ARCHIVO], { cwd: RAIZ });
    expect(ignorado.status).toBe(0);
    expect(archivosDelRepo().filter((a) => a === ARCHIVO)).toEqual([]);
  });

  it('control: un archivo de .claude/ que no es ese no está ignorado', () => {
    const otro = spawnSync(
      'git',
      ['check-ignore', '-q', '--no-index', '.claude/skills/x/SKILL.md'],
      {
        cwd: RAIZ,
      },
    );
    expect(otro.status).toBe(1);
  });
});

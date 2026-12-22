/**
 * Las herramientas del instalador (ADR 051): NSIS 3.12 y 7-Zip 24.09 se bajan por URL fija, se verifican
 * por SHA-256 antes de extraer y se extraen con un lector propio en memoria (sin el paquete `tar`). La
 * guardia de procesos del build solo deja lanzar esas herramientas, con su hash, y lo que genera el mismo
 * build. Ningún binario de electron-winstaller ni de @electron/windows-sign se ejecuta.
 *
 * Cada control trabaja sobre datos armados acá o sobre copias en una carpeta temporal.
 */
import childProcess from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decidir, instalarGuardia, opcionesVisibles } from '../scripts/guardia-procesos.mjs';
import {
  archivosDeDescarga,
  CARPETA_CACHE,
  type Consultar,
  type Descarga,
  leerHerramientas,
  leerTar,
  obtenerDescarga,
  prepararHerramientas,
  rutaSegura,
  verificarExtraidas,
} from '../scripts/herramientas-build.mjs';

const RAIZ = path.resolve(import.meta.dirname, '..');
const sha256 = (datos: Buffer) => createHash('sha256').update(datos).digest('hex');

/** Una entrada de tar ustar: nombre, tipo ('0' archivo, '5' carpeta, '2' enlace, 'x' PAX) y contenido. */
function entrada(nombre: string, tipo: string, contenido = Buffer.alloc(0), enlace = ''): Buffer {
  const encabezado = Buffer.alloc(512);
  encabezado.write(nombre, 0, 100, 'utf8');
  encabezado.write('0000644\0', 100);
  encabezado.write(`${contenido.length.toString(8).padStart(11, '0')}\0`, 124);
  encabezado.write('00000000000\0', 136);
  encabezado.write(tipo, 156);
  encabezado.write(enlace, 157, 100, 'utf8');
  encabezado.write('ustar\0', 257);
  encabezado.write('00', 263);
  encabezado.fill(0x20, 148, 156);
  let suma = 0;
  for (const byte of encabezado) suma += byte;
  encabezado.write(`${suma.toString(8).padStart(6, '0')}\0 `, 148);
  const relleno = Buffer.alloc((512 - (contenido.length % 512)) % 512);
  return Buffer.concat([encabezado, contenido, relleno]);
}
const tar = (...entradas: Buffer[]) => Buffer.concat([...entradas, Buffer.alloc(1024)]);
const pax = (campos: Record<string, string>) => {
  const registros = Object.entries(campos).map(([clave, valor]) => {
    const resto = ` ${clave}=${valor}\n`;
    let largo = resto.length + 1;
    while (`${String(largo)}${resto}`.length !== largo) largo++;
    return `${String(largo)}${resto}`;
  });
  return entrada('PaxHeader', 'x', Buffer.from(registros.join(''), 'utf8'));
};

describe('Registro de herramientas del instalador', () => {
  const herramientas = leerHerramientas(RAIZ);

  it('NSIS 3.12 y 7-Zip 24.09, desde github.com, con hash y procedencia; rcedit no se usa', () => {
    expect(Object.keys(herramientas).sort()).toEqual(['7zip', 'nsis']);
    expect(herramientas.nsis?.version).toBe('3.12');
    expect(herramientas['7zip']?.version).toBe('24.09');
    for (const herramienta of Object.values(herramientas)) {
      expect(herramienta.procedencia).toMatch(/atestación SLSA/);
      for (const descarga of herramienta.descargas) {
        expect(descarga.url).toMatch(/^https:\/\/github\.com\/electron-userland\//);
        expect(descarga.sha256).toMatch(/^[0-9a-f]{64}$/);
      }
      for (const hash of Object.values({ ...herramienta.ejecutables, ...herramienta.enLaApp })) {
        expect(hash).toMatch(/^[0-9a-f]{64}$/);
      }
    }
  });
});

describe('Lector de tar propio', () => {
  it('lee archivos y carpetas comunes, también con nombre por PAX', () => {
    const archivos = leerTar(
      tar(
        entrada('a/', '5'),
        entrada('a/uno.txt', '0', Buffer.from('uno')),
        pax({ path: 'a/un-nombre-largo.txt' }),
        entrada('ignorado', '0', Buffer.from('dos')),
      ),
    );
    expect([...archivos.keys()]).toEqual(['a/uno.txt', 'a/un-nombre-largo.txt']);
    expect(archivos.get('a/uno.txt')?.toString()).toBe('uno');
  });

  it('lee el nombre largo de GNU (L) y el formato GNU, como el tar de headers de Node', () => {
    const largo = `node-v1/include/node/${'x'.repeat(120)}.h`;
    const gnu = (e: Buffer) => {
      const copia = Buffer.from(e);
      copia.write('ustar  \0', 257, 'latin1');
      // Basura en 345 (en GNU no es un prefijo): no tiene que entrar en el nombre.
      copia.write('../../basura', 345);
      return copia;
    };
    const archivos = leerTar(
      tar(
        gnu(entrada('././@LongLink', 'L', Buffer.from(`${largo}\0`))),
        gnu(entrada(largo.slice(0, 100), '0', Buffer.from('h'))),
        gnu(entrada('node-v1/corto.h', '0', Buffer.from('c'))),
      ),
    );
    expect([...archivos.keys()]).toEqual([largo, 'node-v1/corto.h']);
  });

  it.each([
    [
      'un nombre largo GNU inseguro',
      tar(
        entrada('././@LongLink', 'L', Buffer.from('../../afuera\0')),
        entrada('a', '0', Buffer.from('x')),
      ),
    ],
    [
      'un enlace largo GNU (K)',
      tar(
        entrada('././@LongLink', 'K', Buffer.from('/etc\0')),
        entrada('a', '2', Buffer.alloc(0), 'b'),
      ),
    ],
    [
      'dos nombres largos seguidos',
      tar(
        entrada('././@LongLink', 'L', Buffer.from('a\0')),
        entrada('././@LongLink', 'L', Buffer.from('b\0')),
        entrada('c', '0', Buffer.from('x')),
      ),
    ],
    ['un nombre largo sin entrada', tar(entrada('././@LongLink', 'L', Buffer.from('a\0')))],
    ['un enlace simbólico', tar(entrada('a/enlace', '2', Buffer.alloc(0), '../../afuera'))],
    ['un enlace duro', tar(entrada('a/duro', '1', Buffer.alloc(0), 'a/uno'))],
    ['una ruta con ..', tar(entrada('a/../../afuera.txt', '0', Buffer.from('x')))],
    ['una ruta absoluta', tar(entrada('/etc/afuera', '0', Buffer.from('x')))],
    ['una barra invertida', tar(entrada('a\\..\\afuera', '0', Buffer.from('x')))],
    ['una letra de unidad', tar(entrada('C:/afuera', '0', Buffer.from('x')))],
    ['un enlace por PAX', tar(pax({ linkpath: '/etc' }), entrada('a/b', '0', Buffer.from('x')))],
    ['un PAX global con ruta', tar(entrada('g', 'g', Buffer.from('16 path=a/b/c/d\n')))],
    [
      'un nombre repetido',
      tar(entrada('a', '0', Buffer.from('1')), entrada('a', '0', Buffer.from('2'))),
    ],
    ['un archivo truncado', entrada('a', '0', Buffer.from('contenido')).subarray(0, 600)],
    ['un archivo sin final', entrada('a', '0', Buffer.from('x'))],
  ])('rechaza %s', (_, datos) => {
    expect(() => leerTar(datos)).toThrow(/tar:/);
  });

  it('rutaSegura: solo relativas sin .. ni barras invertidas', () => {
    expect(rutaSegura('nsis/Bin/makensis.exe')).toBe(true);
    for (const mala of ['', '/a', 'a/../b', 'a\\b', 'C:/a', 'a//b', './a', 'a\0b']) {
      expect(rutaSegura(mala)).toBe(false);
    }
  });
});

describe('Descarga verificada antes de extraer', () => {
  let raiz: string;
  const contenido = Buffer.from('MZ herramienta de prueba');
  const archivo = gzipSync(tar(entrada('paquete/bin/herramienta.exe', '0', contenido)));
  const descarga: Descarga = {
    url: 'https://github.com/electron-userland/ejemplo/releases/download/v1/herramienta.tar.gz',
    sha256: sha256(archivo),
    formato: 'tar.gz',
    extraer: { 'paquete/bin/herramienta.exe': 'herramienta/herramienta.exe' },
  };
  const servir =
    (datos: Buffer): Consultar =>
    () =>
      Promise.resolve({
        ok: true,
        arrayBuffer: () => Promise.resolve(new Uint8Array(datos).buffer),
      });
  const alterado = (datos: Buffer) => {
    const copia = Buffer.from(datos);
    copia.writeUInt8((copia.readUInt8(copia.length >> 1) ^ 0xff) & 0xff, copia.length >> 1);
    return copia;
  };

  beforeAll(() => {
    raiz = mkdtempSync(path.join(os.tmpdir(), 'qatlas-herramientas-'));
    mkdirSync(path.join(raiz, 'scripts'));
    writeFileSync(
      path.join(raiz, 'scripts/herramientas-build.json'),
      JSON.stringify({
        prueba: {
          version: '1',
          descargas: [descarga],
          procedencia: 'atestación SLSA: prueba',
          ejecutables: { 'herramienta/herramienta.exe': sha256(contenido) },
          enLaApp: {},
        },
      }),
    );
  });
  afterAll(() => {
    rmSync(raiz, { recursive: true, force: true });
  });

  it('control positivo: con lo registrado, prepara la carpeta y devuelve el ejecutable permitido', async () => {
    const preparadas = await prepararHerramientas(raiz, {
      consultar: servir(archivo),
      destino: 'win32-x64',
    });
    const ruta = path.join(preparadas.carpeta, 'herramienta', 'herramienta.exe');
    expect(readFileSync(ruta)).toEqual(contenido);
    expect(preparadas.ejecutables.get(ruta)).toBe(sha256(contenido));
    expect(preparadas.env.ELECTRON_BUILDER_7ZIP_PATH).toMatch(/7za\.exe$/);
  });

  it('una descarga con un byte cambiado no se guarda ni se extrae', async () => {
    const otra = { ...descarga, url: `${descarga.url}?otra`, sha256: sha256(Buffer.from('otra')) };
    await expect(obtenerDescarga(raiz, otra, servir(alterado(archivo)))).rejects.toThrow(
      /SHA-256 no coincide/,
    );
    expect(existsSync(path.join(raiz, CARPETA_CACHE, 'descargas', otra.sha256))).toBe(false);
    expect(() => archivosDeDescarga(descarga, alterado(archivo))).toThrow(/sin verificar/);
  });

  it('una copia guardada alterada falla, sin volver a bajarla en silencio', async () => {
    const guardada = path.join(raiz, CARPETA_CACHE, 'descargas', descarga.sha256);
    const original = readFileSync(guardada);
    writeFileSync(guardada, alterado(original));
    try {
      await expect(obtenerDescarga(raiz, descarga, servir(archivo))).rejects.toThrow(
        /copia guardada .* no coincide/,
      );
    } finally {
      writeFileSync(guardada, original);
    }
  });

  it('una URL fuera de github.com se rechaza antes de consultarla', async () => {
    let consultada = false;
    const espia: Consultar = (url) => {
      consultada = true;
      return servir(archivo)(url);
    };
    await expect(
      obtenerDescarga(raiz, { ...descarga, url: 'https://example.com/herramienta.tar.gz' }, espia),
    ).rejects.toThrow(/fuera de github\.com/);
    expect(consultada).toBe(false);
  });

  it('un ejecutable extraído que no coincide con el registro es un problema', () => {
    const carpeta = mkdtempSync(path.join(raiz, 'extraidas-'));
    mkdirSync(path.join(carpeta, 'herramienta'));
    writeFileSync(path.join(carpeta, 'herramienta/herramienta.exe'), alterado(contenido));
    expect(verificarExtraidas(carpeta, leerHerramientas(raiz))).toEqual([
      'prueba: herramienta/herramienta.exe no coincide con el registro',
    ]);
  });

  it('fuera de win32-x64 falla cerrado', async () => {
    await expect(
      prepararHerramientas(raiz, { consultar: servir(archivo), destino: 'linux-x64' }),
    ).rejects.toThrow(/solo en win32-x64/);
  });
});

describe('Guardia de procesos del build', () => {
  let carpeta: string;
  let herramienta: string;
  let salida: string;
  const inicio = Date.now();

  beforeAll(() => {
    carpeta = mkdtempSync(path.join(os.tmpdir(), 'qatlas-guardia-'));
    herramienta = path.join(carpeta, 'herramientas', 'herramienta.exe');
    salida = path.join(carpeta, 'release');
    mkdirSync(path.dirname(herramienta), { recursive: true });
    mkdirSync(salida);
    writeFileSync(herramienta, Buffer.from('MZ herramienta registrada'));
  });
  afterAll(() => {
    rmSync(carpeta, { recursive: true, force: true });
  });

  const contexto = () => ({
    permitidos: new Map([[herramienta, sha256(readFileSync(herramienta))]]),
    salida,
    inicio,
  });

  it('control positivo: la herramienta registrada, con su hash, se lanza', () => {
    expect(decidir(herramienta, {}, contexto())).toEqual({
      permitido: true,
      motivo: 'herramienta registrada',
    });
  });

  it('la misma herramienta con un byte cambiado no se lanza', () => {
    const registrado = contexto();
    const original = readFileSync(herramienta);
    writeFileSync(herramienta, Buffer.from('MZ herramienta alterada!'));
    try {
      expect(decidir(herramienta, {}, registrado)).toEqual({
        permitido: false,
        motivo: 'hash distinto del registrado',
      });
    } finally {
      writeFileSync(herramienta, original);
    }
  });

  it.each([
    ['un comando sin ruta', 'powershell.exe', {}, 'sin ruta absoluta'],
    ['con shell', '__HERRAMIENTA__', { shell: true }, 'con shell'],
    ['un archivo que no existe', '__FALTA__', {}, 'no existe'],
  ])('rechaza %s', (_, comando, opciones, motivo) => {
    const real = comando
      .replace('__HERRAMIENTA__', herramienta)
      .replace('__FALTA__', path.join(carpeta, 'falta.exe'));
    expect(decidir(real, opciones, contexto())).toEqual({ permitido: false, motivo });
  });

  it('un .exe generado por este build en la salida se lanza; uno anterior al inicio, no', () => {
    const generado = path.join(salida, 'instalador__uninstaller.exe');
    writeFileSync(generado, 'MZ');
    expect(decidir(generado, {}, contexto()).permitido).toBe(true);
    expect(decidir(generado, {}, { ...contexto(), inicio: Date.now() + 60_000 })).toEqual({
      permitido: false,
      motivo: 'no registrado',
    });
    const afuera = path.join(carpeta, 'afuera.exe');
    writeFileSync(afuera, 'MZ');
    utimesSync(afuera, new Date(), new Date());
    expect(decidir(afuera, {}, contexto())).toEqual({ permitido: false, motivo: 'no registrado' });
  });

  it('instalada, rechaza antes de crear el proceso; al sacarla, todo vuelve a como estaba', async () => {
    const originales = [childProcess.spawn, childProcess.spawnSync, childProcess.execSync];
    const guardia = instalarGuardia({ permitidos: new Map(), salida, inicio });
    try {
      expect(() => childProcess.spawnSync(process.execPath, ['-e', '0'])).toThrow(/\[guardia\]/);
      expect(() => childProcess.execSync('echo hola')).toThrow(/shell/);
      expect(() => childProcess.fork(path.join(carpeta, 'modulo.js'))).toThrow(/\[guardia\]/);
      // También por la importación ESM.
      const esm = await import('node:child_process');
      expect(() => esm.execFileSync(process.execPath, ['-e', '0'])).toThrow(/\[guardia\]/);
    } finally {
      guardia.sacar();
    }
    expect(guardia.lanzados.every((l) => !l.permitido)).toBe(true);
    expect([childProcess.spawn, childProcess.spawnSync, childProcess.execSync]).toEqual(originales);
    expect(childProcess.spawnSync(process.execPath, ['-e', '0']).status).toBe(0);
  });

  it('registra solo las opciones con «-», sin rutas sueltas ni pegadas', () => {
    expect(
      opcionesVisibles([
        'a',
        '-m0=LZMA2:c=4m',
        '-mx=9',
        'C:\\Users\\ana\\AppData\\Local\\QAtlas\\app.7z',
        '-oC:\\Users\\ana\\AppData\\Local\\QAtlas',
        '-o/home/ana/qatlas',
        '-DCARPETA=D:\\demo\\release',
        '--salida=../release',
        '-i~/qatlas',
        '-w\\\\servidor\\carpeta',
        '/home/ana/qatlas/archivo',
        '-DURL=https://example.com/x',
      ]),
    ).toEqual([
      '-m0=LZMA2:c=4m',
      '-mx=9',
      '-o<ruta>',
      '-o<ruta>',
      '-DCARPETA=<ruta>',
      '--salida=<ruta>',
      '-i<ruta>',
      '-w<ruta>',
      '-DURL=https:<ruta>',
    ]);
    expect(opcionesVisibles(undefined)).toEqual([]);
  });

  it('control: sin el filtro, una opción con la ruta pegada se vería en el log', () => {
    const opcion = '-oC:\\Users\\ana\\AppData\\Local\\QAtlas';
    expect(opcion).toContain('ana');
    expect(opcionesVisibles([opcion]).join(' ')).not.toContain('ana');
  });

  it('instalada, cada llamada queda con sus opciones sin rutas', () => {
    const guardia = instalarGuardia({ permitidos: new Map(), salida, inicio });
    try {
      expect(() =>
        childProcess.spawnSync('powershell.exe', [
          '-NoProfile',
          '-File',
          'C:\\Users\\ana\\script.ps1',
          '-oC:\\Users\\ana\\salida',
        ]),
      ).toThrow(/\[guardia\]/);
    } finally {
      guardia.sacar();
    }
    expect(guardia.lanzados).toEqual([
      {
        ejecutable: 'powershell.exe',
        permitido: false,
        motivo: 'sin ruta absoluta',
        opciones: ['-NoProfile', '-File', '-o<ruta>'],
      },
    ]);
    expect(JSON.stringify(guardia.lanzados)).not.toContain('ana');
  });

  it('el armado imprime las opciones de cada llamada', () => {
    const fuente = readFileSync(path.join(RAIZ, 'scripts/construir-instalador.mjs'), 'utf8');
    expect(fuente).toMatch(/opciones: \$\{opciones\.join/);
  });
});

describe('Binarios que trae electron-builder y no deben ejecutarse', () => {
  /** Los .exe y .dll instalados de electron-winstaller y @electron/windows-sign. */
  const binarios = ['electron-winstaller', '@electron/windows-sign'].flatMap((paquete) => {
    const carpeta = path.join(RAIZ, 'node_modules', paquete);
    if (!existsSync(carpeta)) return [];
    return readdirSync(carpeta, { recursive: true })
      .map(String)
      .filter((nombre) => /\.(exe|dll)$/i.test(nombre))
      .map((nombre) => path.join(carpeta, nombre));
  });
  const herramientas = leerHerramientas(RAIZ);
  const permitidos = new Map(
    Object.values(herramientas).flatMap((h) =>
      Object.entries(h.ejecutables).map(
        ([relativo, hash]) =>
          [path.join(RAIZ, CARPETA_CACHE, 'extraidas', ...relativo.split('/')), hash] as const,
      ),
    ),
  );
  const contexto = {
    permitidos,
    salida: path.join(RAIZ, 'apps/desktop/release'),
    inicio: Date.now(),
  };

  it('están instalados (si no, este test no prueba nada)', () => {
    expect(binarios.length).toBeGreaterThanOrEqual(20);
    expect(binarios.some((b) => /signtool\.exe$/i.test(b))).toBe(true);
  });

  it('ninguno se puede lanzar con el registro real', () => {
    for (const binario of binarios) {
      expect(decidir(binario, {}, contexto), path.basename(binario)).toEqual({
        permitido: false,
        motivo: 'no registrado',
      });
    }
  });

  it('control positivo: si uno estuviera registrado con su hash, la guardia lo dejaría correr', () => {
    const [primero] = binarios;
    if (!primero) throw new Error('sin binarios');
    const conUno = new Map([...permitidos, [primero, sha256(readFileSync(primero))]]);
    expect(decidir(primero, {}, { ...contexto, permitidos: conUno }).permitido).toBe(true);
  });
});

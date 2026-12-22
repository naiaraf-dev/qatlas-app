/**
 * Regla de los 30 días para paquetes nativos (docs/seguridad/dependencias.md), con
 * `scripts/nativos-nuevos.mjs`. Acá, sin red: el registro revisado contra el lockfile y lo instalado, y la
 * regla de las fechas con la consulta al registro de npm simulada. El CI corre además el script con red
 * (`npm run nativos:nuevos`), que consulta las fechas de verdad.
 *
 * El control positivo es el PR de Dependabot #45: Vite 8.4.1 trae `napi-windows-process-start-time` 0.1.0,
 * un binario solo de Windows creado el 2026-11-13. En el CI de Linux no se instala, así que
 * `nativos:verificar` no lo veía y el PR quedaba en verde.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CAMPOS_REQUERIDOS,
  datosDe,
  deOtroRegistro,
  fechaDeCreacion,
  fechasDe,
  nativosDelLock,
  nativosEnDisco,
  problemasDeAtestacion,
  problemasDeFecha,
  problemasDelRegistro,
  scriptsPermitidos,
  sinRegistrar,
  unir,
  type Consulta,
  type DatosNpm,
  type Lock,
  type RegistroNativos,
} from '../scripts/nativos-nuevos.mjs';
import { cambiosDelRegistro, resumen } from '../scripts/nativos-resumen.mjs';

const RAIZ = path.resolve(import.meta.dirname, '..');
const leer = (relativa: string): unknown =>
  JSON.parse(readFileSync(path.join(RAIZ, relativa), 'utf8'));
const LOCK = leer('package-lock.json') as Lock;
const REGISTRO = leer('scripts/nativos-revisados.json') as RegistroNativos;

/** El lockfile del PR #45, reducido a lo que importa. */
const LOCK_45: Lock = {
  packages: {
    '': {},
    'node_modules/vite': {
      version: '8.4.1',
      resolved: 'https://registry.npmjs.org/vite/-/vite-8.4.1.tgz',
      dev: true,
    },
    'node_modules/napi-windows-process-start-time': {
      version: '0.1.0',
      resolved:
        'https://registry.npmjs.org/napi-windows-process-start-time/-/napi-windows-process-start-time-0.1.0.tgz',
      os: ['win32'],
      cpu: ['x64', 'arm64'],
      dev: true,
      optional: true,
    },
  },
};
const CREADO_45 = '2026-11-13T09:02:07.442Z';
const DIA = 86_400_000;
const ahora = (iso: string) => Date.parse(iso);

/** Una consulta al registro simulada: responde lo que se le diga, o falla. */
function registroFalso(respuestas: Record<string, { status: number; cuerpo: unknown } | Error>) {
  const pedidas: string[] = [];
  const consultar: Consulta = (url) => {
    pedidas.push(url);
    const nombre = decodeURIComponent(url.slice('https://registry.npmjs.org/'.length));
    const respuesta = respuestas[nombre];
    if (respuesta === undefined || respuesta instanceof Error) {
      return Promise.reject(respuesta ?? new Error('sin red'));
    }
    return Promise.resolve({
      ok: respuesta.status >= 200 && respuesta.status < 300,
      status: respuesta.status,
      json: () => Promise.resolve(respuesta.cuerpo),
    });
  };
  return { consultar, pedidas };
}

describe('Paquetes nativos: el registro revisado (sin red)', () => {
  const nativos = unir(nativosDelLock(LOCK), nativosEnDisco(RAIZ, LOCK));

  it('cada nativo del lockfile y de lo instalado está en nativos-revisados.json', () => {
    expect(sinRegistrar(nativos, REGISTRO)).toEqual([]);
    expect(deOtroRegistro(nativos, LOCK)).toEqual([]);
    // Los de la app y los que solo se ven en el disco están.
    for (const nombre of [
      'argon2',
      'better-sqlite3-multiple-ciphers',
      '@electron-internal/extract-zip',
    ]) {
      expect(nativos.has(nombre), nombre).toBe(true);
    }
  });

  it('el registro no guarda paquetes que ya no están: cada entrada se revisó para algo que se usa', () => {
    const enElLock = new Set(
      Object.keys(LOCK.packages ?? {}).map((clave) =>
        clave.slice(clave.lastIndexOf('node_modules/') + 13),
      ),
    );
    const sobran = Object.keys(REGISTRO.paquetes ?? {}).filter((nombre) => !enElLock.has(nombre));
    expect(sobran).toEqual([]);
    for (const [nombre, entrada] of Object.entries(REGISTRO.paquetes ?? {})) {
      expect(entrada.motivo, nombre).toMatch(/\S/);
      expect(entrada.revisado, nombre).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it('control (#45): un binario solo de Windows se detecta por el lockfile, aunque no esté instalado', () => {
    const del45 = nativosDelLock(LOCK_45);
    expect([...del45.keys()]).toEqual(['napi-windows-process-start-time']);
    expect(sinRegistrar(del45, REGISTRO)).toEqual([
      'napi-windows-process-start-time (binario por plataforma (os/cpu)): no está en scripts/nativos-revisados.json',
    ]);
  });

  it('control: un paquete con un .node que el lockfile no marca se detecta en lo instalado', () => {
    const raiz = mkdtempSync(path.join(os.tmpdir(), 'qatlas-nativos-'));
    try {
      const conBinario = path.join(raiz, 'node_modules/universal-nativo/lib');
      mkdirSync(conBinario, { recursive: true });
      writeFileSync(path.join(conBinario, 'enlace.node'), 'x');
      mkdirSync(path.join(raiz, 'node_modules/solo-js'), { recursive: true });
      writeFileSync(path.join(raiz, 'node_modules/solo-js/index.js'), 'x');
      const lock: Lock = {
        packages: { 'node_modules/universal-nativo': {}, 'node_modules/solo-js': {} },
      };
      expect([...nativosEnDisco(raiz, lock).keys()]).toEqual(['universal-nativo']);
    } finally {
      rmSync(raiz, { recursive: true, force: true });
    }
  });

  it('un nativo de otro registro falla: su fecha no se puede comprobar en npm', () => {
    const lock: Lock = {
      packages: {
        'node_modules/otro': { os: ['linux'], resolved: 'https://npm.example.com/otro-1.0.0.tgz' },
      },
    };
    expect(deOtroRegistro(nativosDelLock(lock), lock)).toEqual([
      'otro: no viene del registro público de npm',
    ]);
  });
});

describe('Paquetes nativos: 30 días desde su creación en npm', () => {
  const del45 = nativosDelLock(LOCK_45);

  it('control (#45): con 23 días falla; a los 30 días pasa', () => {
    const fechas = new Map<string, string | Error>([
      ['napi-windows-process-start-time', CREADO_45],
    ]);
    expect(problemasDeFecha(del45, fechas, REGISTRO, ahora('2026-12-06T12:00:00Z'))).toEqual([
      'napi-windows-process-start-time: se publicó hace 23 días (2026-11-13); los paquetes nativos nuevos esperan 30',
    ]);
    expect(
      problemasDeFecha(del45, fechas, REGISTRO, Date.parse(CREADO_45) + 30 * DIA - 1),
    ).toHaveLength(1);
    expect(problemasDeFecha(del45, fechas, REGISTRO, Date.parse(CREADO_45) + 30 * DIA)).toEqual([]);
  });

  it('una excepción anotada en el registro deja pasar uno nuevo; una vacía no', () => {
    const fechas = new Map<string, string | Error>([
      ['napi-windows-process-start-time', CREADO_45],
    ]);
    const con = (excepcion: string): RegistroNativos => ({
      paquetes: { 'napi-windows-process-start-time': { excepcion } },
    });
    const hoy = ahora('2026-12-06T12:00:00Z');
    expect(
      problemasDeFecha(del45, fechas, con('Urgencia de seguridad: ver dependencias.md'), hoy),
    ).toEqual([]);
    expect(problemasDeFecha(del45, fechas, con('  '), hoy)).toHaveLength(1);
  });

  it('falla cerrado: sin fecha, con un error, una fecha inválida o en el futuro', () => {
    const hoy = ahora('2026-12-06T12:00:00Z');
    const casos: [string, string | Error | undefined][] = [
      ['sin respuesta', undefined],
      ['error de red', new Error('sin red')],
      ['texto', 'ayer'],
      ['futura', '2027-01-01T00:00:00.000Z'],
    ];
    for (const [caso, valor] of casos) {
      const fechas = new Map<string, string | Error>();
      if (valor !== undefined) fechas.set('napi-windows-process-start-time', valor);
      expect(problemasDeFecha(del45, fechas, REGISTRO, hoy), caso).toHaveLength(1);
    }
  });

  it('la fecha sale de time.created del registro público de npm, y cada falla de la consulta queda como error', async () => {
    const { consultar, pedidas } = registroFalso({
      'napi-windows-process-start-time': { status: 200, cuerpo: { time: { created: CREADO_45 } } },
      '@scope/caido': { status: 503, cuerpo: {} },
      'sin-fecha': { status: 200, cuerpo: { name: 'sin-fecha' } },
      'sin-red': new Error('getaddrinfo ENOTFOUND'),
    });
    expect(await fechaDeCreacion('napi-windows-process-start-time', consultar)).toBe(CREADO_45);
    expect(pedidas).toEqual(['https://registry.npmjs.org/napi-windows-process-start-time']);

    const fechas = await fechasDe(['@scope/caido', 'sin-fecha', 'sin-red'], consultar);
    expect(pedidas).toContain('https://registry.npmjs.org/@scope%2fcaido');
    for (const nombre of ['@scope/caido', 'sin-fecha', 'sin-red']) {
      expect(fechas.get(nombre), nombre).toBeInstanceOf(Error);
    }
    const nativos = new Map([
      ['@scope/caido', { claves: [], motivo: 'x' }],
      ['sin-fecha', { claves: [], motivo: 'x' }],
      ['sin-red', { claves: [], motivo: 'x' }],
    ]);
    const problemas = problemasDeFecha(nativos, fechas, REGISTRO, ahora('2026-12-06T12:00:00Z'));
    expect(problemas).toHaveLength(3);
    expect(problemas.every((p) => p.includes('no se pudo consultar su fecha de publicación'))).toBe(
      true,
    );
  });

  it('el CI corre el control con red, y sin seguir de largo si falla', () => {
    const paquete = leer('package.json') as { scripts: Record<string, string> };
    expect(paquete.scripts['nativos:nuevos']).toBe('node scripts/nativos-nuevos.mjs');
    const ci = readFileSync(path.join(RAIZ, '.github/workflows/ci.yml'), 'utf8');
    const paso =
      /\n( +)- name: Paquetes nativos nuevos[^\n]*\n((?:\1 {2}.*\n)+)/.exec(ci)?.[2] ?? '';
    expect(paso).toContain('run: npm run nativos:nuevos');
    expect(paso).not.toContain('continue-on-error');
  });
});

describe('Paquetes nativos: cada entrada del registro, completa y coherente con el lockfile', () => {
  const PERMITIDOS = scriptsPermitidos(
    readFileSync(path.join(RAIZ, 'scripts/allowed-install-scripts.mjs'), 'utf8'),
  );
  const ENTRADA = REGISTRO.paquetes?.['argon2'];
  const con = (nombre: string, cambio: Record<string, unknown>): RegistroNativos => ({
    paquetes: { [nombre]: { ...REGISTRO.paquetes?.[nombre], ...cambio } },
  });

  it('una peer obligatoria cuenta en la cadena; marcada como opcional, no (control)', () => {
    const soloWinstaller: RegistroNativos = {
      paquetes: { 'electron-winstaller': REGISTRO.paquetes?.['electron-winstaller'] ?? {} },
    };
    expect(problemasDelRegistro(soloWinstaller, LOCK, PERMITIDOS)).toEqual([]);
    const conPeerOpcional = structuredClone(LOCK) as Lock & {
      packages: Record<string, { peerDependenciesMeta?: Record<string, { optional: boolean }> }>;
    };
    const appBuilderLib = conPeerOpcional.packages['node_modules/app-builder-lib'];
    if (!appBuilderLib) throw new Error('falta app-builder-lib en el lockfile');
    appBuilderLib.peerDependenciesMeta = {
      'electron-builder-squirrel-windows': { optional: true },
    };
    expect(problemasDelRegistro(soloWinstaller, conPeerOpcional, PERMITIDOS).join(' | ')).toMatch(
      /no es una cadena del lockfile/,
    );
  });

  it('las 45 entradas tienen todos los campos, con valores válidos y coherentes', () => {
    expect(PERMITIDOS).toEqual(['electron']);
    expect(Object.keys(REGISTRO.paquetes ?? {})).toHaveLength(45);
    expect(problemasDelRegistro(REGISTRO, LOCK, PERMITIDOS)).toEqual([]);
    // Solo el de electron corre (allowed-install-scripts.mjs); los de la app son los que conocemos.
    const entradas = Object.entries(REGISTRO.paquetes ?? {});
    expect(entradas.filter(([, e]) => e.scriptDeInstalacion === 'corre').map(([n]) => n)).toEqual([
      'electron',
    ]);
    expect(entradas.filter(([, e]) => e.alcance === 'app').map(([n]) => n)).toEqual([
      'argon2',
      'better-sqlite3-multiple-ciphers',
      'electron',
    ]);
  });

  it('control: falta cualquier campo, o está vacío, y falla', () => {
    expect(ENTRADA).toBeDefined();
    for (const campo of Object.keys(CAMPOS_REQUERIDOS)) {
      for (const vacio of [undefined, '', '  ', []]) {
        const problemas = problemasDelRegistro(con('argon2', { [campo]: vacio }), LOCK, PERMITIDOS);
        expect(problemas, `${campo} = ${JSON.stringify(vacio)}`).toContain(
          `argon2: falta «${campo}»`,
        );
      }
    }
  });

  it('control: valores fuera de la lista o que contradicen al lockfile fallan', () => {
    const casos: [string, RegistroNativos, RegExp][] = [
      ['alcance inventado', con('argon2', { alcance: 'a-veces' }), /«alcance» admite/],
      [
        'procedencia inventada',
        con('argon2', { procedencia: 'confiable' }),
        /«procedencia» admite/,
      ],
      ['fecha', con('argon2', { revisado: '6/12/2026' }), /AAAA-MM-DD/],
      [
        'repositorio',
        con('argon2', { repositorio: 'github.com/ranisalt/node-argon2' }),
        /URL https/,
      ],
      // argon2 es de producción en el lockfile: no puede ser solo de build.
      ['alcance de una de producción', con('argon2', { alcance: 'build' }), /tiene que ser app/],
      // Su script no corre (ignore-scripts y no está en la lista permitida).
      [
        'script que corre',
        con('argon2', { scriptDeInstalacion: 'corre' }),
        /allowed-install-scripts/,
      ],
      [
        'script que no tiene',
        con('argon2', { scriptDeInstalacion: 'no-tiene' }),
        /hasInstallScript/,
      ],
      [
        'electron sin correr',
        con('electron', { scriptDeInstalacion: 'no-tiene' }),
        /allowed-install-scripts/,
      ],
      [
        'os-cpu que el lockfile no marca',
        con('argon2', { porQueNativo: ['os-cpu', 'script-de-instalacion', 'binario-incluido'] }),
        /dice os-cpu/,
      ],
      [
        'os-cpu que falta',
        con('lightningcss-win32-x64-msvc', { porQueNativo: ['binario-incluido'] }),
        /no dice os-cpu/,
      ],
      [
        'cadena inventada',
        con('argon2', { traidoPor: ['@qatlas/desktop > vite > argon2'] }),
        /no es una cadena del lockfile/,
      ],
      [
        'cadena sin workspace',
        con('argon2', { traidoPor: ['electron > argon2'] }),
        /no es una cadena del lockfile/,
      ],
      [
        // app-builder-lib declara dmg-builder como peer, pero no lo trae a electron-winstaller.
        'cadena por una peer que no lo declara',
        con('electron-winstaller', {
          traidoPor: [
            '@qatlas/desktop > electron-builder > app-builder-lib > dmg-builder > electron-winstaller',
          ],
        }),
        /no es una cadena del lockfile/,
      ],
      [
        'paquete que no está',
        { paquetes: { 'ya-no-esta': { ...ENTRADA } } },
        /no está en el lockfile/,
      ],
    ];
    for (const [caso, registro, esperado] of casos) {
      const problemas = problemasDelRegistro(registro, LOCK, PERMITIDOS);
      expect(
        problemas.some((p) => esperado.test(p)),
        `${caso}: ${problemas.join(' | ')}`,
      ).toBe(true);
    }
  });

  it('el control del CI exige el registro completo: nativos:nuevos lo revisa', () => {
    const fuente = readFileSync(path.join(RAIZ, 'scripts/nativos-nuevos.mjs'), 'utf8');
    expect(fuente).toMatch(/\.\.\.problemasDelRegistro\(registro, lock, permitidos\)/);
  });
});

describe('Paquetes nativos: el resumen de cambios del registro en el CI', () => {
  const base: RegistroNativos = {
    paquetes: { a: { alcance: 'build', motivo: 'x' }, b: { alcance: 'build', motivo: 'y' } },
  };

  it('muestra las agregadas, sacadas y modificadas, con un aviso para cada una', () => {
    const pr: RegistroNativos = {
      paquetes: {
        a: { alcance: 'app', motivo: 'x' },
        c: {
          alcance: 'build',
          motivo: 'z',
          porQueNativo: ['os-cpu'],
          repositorio: 'https://github.com/c/c',
        },
      },
    };
    const cambios = cambiosDelRegistro(base, pr);
    expect(cambios).toEqual({
      agregadas: ['c'],
      sacadas: ['b'],
      modificadas: [{ nombre: 'a', campos: ['alcance'] }],
    });
    const { markdown, avisos } = resumen(cambios, pr);
    expect(markdown).toContain('[!WARNING]');
    expect(markdown).toContain('1 agregadas, 1 sacadas, 1 modificadas');
    expect(markdown).toMatch(/### Agregadas[\s\S]*\| c \| os-cpu \|/);
    expect(avisos).toEqual([
      '::warning title=Nativo agregado::c (build): revisar la entrada nueva de nativos-revisados.json',
      '::warning title=Nativo sacado::b: se sacó de nativos-revisados.json',
      '::warning title=Nativo modificado::a: cambió alcance en nativos-revisados.json',
    ]);
  });

  it('sin cambios lo dice, sin avisos; con el archivo nuevo, todas son agregadas', () => {
    expect(resumen(cambiosDelRegistro(base, base), base)).toEqual({
      markdown: expect.stringContaining('Sin cambios en el registro.') as string,
      avisos: [],
    });
    const nuevo = resumen(cambiosDelRegistro({ paquetes: {} }, base), base, { sinBase: true });
    expect(nuevo.markdown).toContain('no existía en la rama base');
    expect(nuevo.avisos).toHaveLength(2);
  });

  it('el texto de un PR no abre otro comando del CI ni rompe la tabla', () => {
    const pr: RegistroNativos = {
      paquetes: { d: { alcance: 'build\n::add-mask::x', traidoPor: ['a | b <img>'] } },
    };
    const { markdown, avisos } = resumen(cambiosDelRegistro({ paquetes: {} }, pr), pr);
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).not.toContain('\n');
    expect(avisos[0]).toContain('%0A::add-mask::x');
    expect(markdown).not.toContain('<img>');
    expect(markdown).toContain('a &#124; b &#60;img&#62;');
  });

  it('el CI lo corre en cada PR contra la base, y la plantilla del PR pide revisar cada entrada nueva', () => {
    const ci = readFileSync(path.join(RAIZ, '.github/workflows/ci.yml'), 'utf8');
    const paso =
      /\n( +)- name: Cambios en el registro de nativos[^\n]*\n((?:\1 {2}.*\n)+)/.exec(ci)?.[2] ??
      '';
    expect(paso).toContain("if: github.event_name == 'pull_request'");
    expect(paso).toContain("git cat-file -e 'HEAD^1^{commit}'");
    expect(paso).toContain('node scripts/nativos-resumen.mjs');
    expect(paso).not.toContain('continue-on-error');
    expect(ci).toMatch(/persist-credentials: false\n(?: +#.*\n)* +fetch-depth: 2\n/);
    const plantilla = readFileSync(path.join(RAIZ, '.github/pull_request_template.md'), 'utf8');
    expect(plantilla).toContain(
      '- [ ] Si cambió `scripts/nativos-revisados.json`, revisé cada entrada nueva',
    );
    const claude = readFileSync(path.join(RAIZ, 'CLAUDE.md'), 'utf8');
    expect(claude).toContain('nativos-revisados.json');
    expect(claude).toMatch(/consentimiento\s+explícito de la autora/);
  });
});

describe('Paquetes nativos: la atestación de procedencia que dice el registro, en npm', () => {
  const VERSION = LOCK.packages?.['node_modules/argon2']?.version ?? '';
  const argon2 = new Map([['argon2', { claves: ['node_modules/argon2'], motivo: 'x' }]]);
  const SLSA = { predicateType: 'https://slsa.dev/provenance/v1' };
  /** El documento de npm de argon2 con la versión del lockfile, con o sin atestación. */
  const documento = (attestations: unknown) => ({
    status: 200,
    cuerpo: {
      time: { created: '2015-12-19T00:00:00.000Z' },
      versions: { [VERSION]: { dist: attestations === undefined ? {} : { attestations } } },
    },
  });
  const consultar = async (respuesta: Parameters<typeof registroFalso>[0][string]) =>
    datosDe(['argon2'], registroFalso({ argon2: respuesta }).consultar);

  it('argon2 está marcado con-atestacion, y con la atestación en npm pasa', async () => {
    expect(REGISTRO.paquetes?.['argon2']?.procedencia).toBe('con-atestacion');
    const datos = await consultar(
      documento({ url: 'https://registry.npmjs.org/-/npm/v1/attestations/x', provenance: SLSA }),
    );
    expect(problemasDeAtestacion(argon2, datos, REGISTRO, LOCK)).toEqual([]);
  });

  it('control: la versión del lockfile sin atestación en npm falla', async () => {
    const datos = await consultar(documento(undefined));
    expect(problemasDeAtestacion(argon2, datos, REGISTRO, LOCK)).toEqual([
      `argon2 ${VERSION}: no tiene atestación de procedencia en npm, y nativos-revisados.json dice con-atestacion`,
    ]);
  });

  it('una atestación que no es de procedencia SLSA no cuenta', async () => {
    const datos = await consultar(
      documento({ provenance: { predicateType: 'https://example.com/otra' } }),
    );
    expect(problemasDeAtestacion(argon2, datos, REGISTRO, LOCK)).toHaveLength(1);
  });

  it('falla cerrado: sin respuesta, un error, sin versions, o una versión que npm no tiene', async () => {
    const casos = [
      await consultar(new Error('sin red')),
      await consultar({ status: 500, cuerpo: {} }),
      await consultar({ status: 200, cuerpo: { time: { created: '2015-12-19T00:00:00.000Z' } } }),
      await consultar({
        status: 200,
        cuerpo: { time: { created: '2015-12-19T00:00:00.000Z' }, versions: { '0.0.1': {} } },
      }),
      new Map<string, DatosNpm | Error>(),
    ];
    for (const datos of casos) {
      expect(problemasDeAtestacion(argon2, datos, REGISTRO, LOCK)).toHaveLength(1);
    }
  });

  it('un paquete marcado sin-atestacion no se exige', async () => {
    expect(REGISTRO.paquetes?.['electron']?.procedencia).toBe('sin-atestacion');
    const electron = new Map([['electron', { claves: ['node_modules/electron'], motivo: 'x' }]]);
    const datos = await datosDe(
      ['electron'],
      registroFalso({
        electron: { status: 200, cuerpo: { time: { created: '2012-05-18' }, versions: {} } },
      }).consultar,
    );
    expect(problemasDeAtestacion(electron, datos, REGISTRO, LOCK)).toEqual([]);
  });

  it('el control con red del CI lo corre', () => {
    const fuente = readFileSync(path.join(RAIZ, 'scripts/nativos-nuevos.mjs'), 'utf8');
    expect(fuente).toContain(
      'problemas.push(...problemasDeAtestacion(nativos, datos, registro, lock));',
    );
  });
});

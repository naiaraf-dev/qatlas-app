/**
 * Estado del firewall de Windows (ADR 051, D7 a): el único proceso que lanza el proceso principal.
 * - `reg.exe` sale de `SystemRoot` con la forma `X:\Windows`, nunca de PATH; si no, «no se pudo comprobar».
 * - Argumentos constantes (`CONSULTAS`), entorno mínimo y fijo, sin shell, oculto.
 * - Nada de la interfaz ni del usuario llega al proceso: el canal no recibe parámetros.
 * - Falla cerrado: un error o algo con otra forma es «no se pudo comprobar», nunca «encendido».
 * - Ningún otro archivo del proceso principal (ni el preload ni la interfaz) toca `child_process`.
 */
import { readdirSync, readFileSync } from 'node:fs';
import type { execFile } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CONSULTAS,
  ejecutarRegExe,
  leerFirewall,
  opcionesDeRegExe,
  rutaRegExe,
  type EjecutarReg,
} from '../apps/desktop/src/main/security/firewall';

const RAIZ = path.resolve(import.meta.dirname, '..');
const RAIZ_WINDOWS = 'C:\\Windows';
const HKLM = 'HKEY_LOCAL_MACHINE';
const DIRECTIVAS = `${HKLM}\\SOFTWARE\\Policies`;
const LOCAL = `${HKLM}\\SYSTEM\\CurrentControlSet\\Services\\SharedAccess\\Parameters\\FirewallPolicy`;

/** La salida de `reg query` de una clave con EnableFirewall (o sin él) y sus subclaves. */
const salida = (clave: string, valor: string | null, subclaves: string[] = []) =>
  [
    '',
    clave,
    ...(valor === null ? [] : [`    EnableFirewall    ${valor}`]),
    '    OtroValor    REG_DWORD    0x0',
    '',
    ...subclaves.map((s) => `${clave}\\${s}`),
    '',
  ].join('\r\n');

/** Las mismas claves, sin una. */
const sin = (claves: Record<string, string>, clave: string) =>
  Object.fromEntries(Object.entries(claves).filter(([k]) => k !== clave));

/** Un registro falso: clave → salida. Una clave que no está, sale con código 1 (como reg.exe). */
function registro(claves: Record<string, string>) {
  const llamadas: { ruta: string; argumentos: readonly string[] }[] = [];
  const ejecutar: EjecutarReg = (ruta, argumentos) => {
    llamadas.push({ ruta, argumentos });
    const clave = argumentos[1] ?? '';
    const texto = claves[clave];
    return Promise.resolve(
      texto === undefined ? { codigo: 1, salida: '' } : { codigo: 0, salida: texto },
    );
  };
  return { ejecutar, llamadas };
}

const ENCENDIDO = 'REG_DWORD    0x1';
const APAGADO = 'REG_DWORD    0x0';
/** Sin directivas del firewall, los tres perfiles locales con su valor. */
function sinDirectivas(dominio = ENCENDIDO, privado = ENCENDIDO, publico = ENCENDIDO) {
  return {
    [DIRECTIVAS]: salida(DIRECTIVAS, null, ['Microsoft']),
    [`${DIRECTIVAS}\\Microsoft`]: salida(`${DIRECTIVAS}\\Microsoft`, null, ['Windows Defender']),
    [`${LOCAL}\\DomainProfile`]: salida(`${LOCAL}\\DomainProfile`, dominio),
    [`${LOCAL}\\StandardProfile`]: salida(`${LOCAL}\\StandardProfile`, privado),
    [`${LOCAL}\\PublicProfile`]: salida(`${LOCAL}\\PublicProfile`, publico),
  };
}
/** Con directivas del firewall para los perfiles dados. */
function conDirectivas(locales: Record<string, string>, perfiles: Record<string, string | null>) {
  const fw = `${DIRECTIVAS}\\Microsoft\\WindowsFirewall`;
  return {
    ...locales,
    [`${DIRECTIVAS}\\Microsoft`]: salida(`${DIRECTIVAS}\\Microsoft`, null, ['WindowsFirewall']),
    [fw]: salida(fw, null, Object.keys(perfiles)),
    ...Object.fromEntries(
      Object.entries(perfiles).map(([p, v]) => [`${fw}\\${p}`, salida(`${fw}\\${p}`, v)]),
    ),
  };
}

const leer = (ejecutar: EjecutarReg, systemRoot: string | undefined = RAIZ_WINDOWS) =>
  leerFirewall({ plataforma: 'win32', systemRoot, ejecutar });

/** Las llamadas cuyos argumentos no son exactamente una de las CONSULTAS. */
function argumentosNoConstantes(llamadas: { argumentos: readonly string[] }[]) {
  return llamadas.filter(
    ({ argumentos }) =>
      !CONSULTAS.some(
        (c) => c.length === argumentos.length && c.every((a, i) => a === argumentos[i]),
      ),
  );
}

describe('Firewall de Windows: la ruta de reg.exe', () => {
  it.each(['C:\\Windows', 'd:\\WINDOWS'])('control positivo: %s', (raiz) => {
    expect(rutaRegExe(raiz)).toBe(`${raiz}\\System32\\reg.exe`);
  });

  it.each([
    undefined,
    '',
    'C:\\Windows\\',
    'C:\\Windows\\System32',
    'C:\\Windows\\..\\Users\\ana',
    '\\\\servidor\\Windows',
    'C:/Windows',
    'Windows',
    'C:\\WinNT',
    'C:\\Windows\nC:\\x',
  ])('con otra forma (%j): no hay ruta, y el estado es «no se pudo»', async (raiz) => {
    expect(rutaRegExe(raiz)).toBeNull();
    const { ejecutar, llamadas } = registro(sinDirectivas());
    expect(await leerFirewall({ plataforma: 'win32', systemRoot: raiz, ejecutar })).toEqual({
      estado: 'no-se-pudo',
    });
    expect(llamadas).toEqual([]);
  });

  it('fuera de Windows no aplica, y no lanza nada', async () => {
    const { ejecutar, llamadas } = registro(sinDirectivas());
    expect(await leerFirewall({ plataforma: 'linux', systemRoot: RAIZ_WINDOWS, ejecutar })).toEqual(
      {
        estado: 'no-aplica',
      },
    );
    expect(llamadas).toEqual([]);
  });
});

describe('Firewall de Windows: el estado', () => {
  it('control positivo: sin directivas y los tres perfiles encendidos', async () => {
    const { ejecutar, llamadas } = registro(sinDirectivas());
    expect(await leer(ejecutar)).toEqual({ estado: 'encendido' });
    expect(llamadas.every((l) => l.ruta === 'C:\\Windows\\System32\\reg.exe')).toBe(true);
    expect(argumentosNoConstantes(llamadas)).toEqual([]);
  });

  it('un perfil local apagado (el privado se llama StandardProfile)', async () => {
    expect(await leer(registro(sinDirectivas(ENCENDIDO, APAGADO)).ejecutar)).toEqual({
      estado: 'apagado',
      perfiles: ['privado'],
    });
    expect(await leer(registro(sinDirectivas(APAGADO, APAGADO, APAGADO)).ejecutar)).toEqual({
      estado: 'apagado',
      perfiles: ['dominio', 'privado', 'publico'],
    });
  });

  it('la directiva de grupo manda sobre lo local, en los dos sentidos', async () => {
    const apagaPorDirectiva = conDirectivas(sinDirectivas(), { PublicProfile: APAGADO });
    expect(await leer(registro(apagaPorDirectiva).ejecutar)).toEqual({
      estado: 'apagado',
      perfiles: ['publico'],
    });
    const enciendePorDirectiva = conDirectivas(sinDirectivas(APAGADO), {
      DomainProfile: ENCENDIDO,
    });
    expect(await leer(registro(enciendePorDirectiva).ejecutar)).toEqual({ estado: 'encendido' });
    // Una directiva del perfil sin EnableFirewall: vale lo local.
    const sinValor = conDirectivas(sinDirectivas(ENCENDIDO, ENCENDIDO, APAGADO), {
      PublicProfile: null,
    });
    expect(await leer(registro(sinValor).ejecutar)).toEqual({
      estado: 'apagado',
      perfiles: ['publico'],
    });
  });

  it.each([
    ['la raíz de las directivas no se puede leer', DIRECTIVAS],
    ['Policies\\Microsoft está listada pero no se puede leer', `${DIRECTIVAS}\\Microsoft`],
    ['un perfil local no se puede leer', `${LOCAL}\\PublicProfile`],
  ])('falla cerrado: %s', async (_, clave) => {
    const claves = sin(sinDirectivas(), clave);
    expect(await leer(registro(claves).ejecutar)).toEqual({ estado: 'no-se-pudo' });
  });

  it('falla cerrado: una directiva listada que no se puede leer', async () => {
    const claves = sin(
      conDirectivas(sinDirectivas(), { PublicProfile: APAGADO }),
      `${DIRECTIVAS}\\Microsoft\\WindowsFirewall\\PublicProfile`,
    );
    expect(await leer(registro(claves).ejecutar)).toEqual({ estado: 'no-se-pudo' });
  });

  it.each([
    ['otro tipo', 'REG_SZ    1'],
    ['otro número', 'REG_DWORD    0x2'],
    ['sin valor', null],
  ])('falla cerrado: EnableFirewall local con %s', async (_, valor) => {
    const claves: Record<string, string> = sinDirectivas();
    claves[`${LOCAL}\\DomainProfile`] = salida(`${LOCAL}\\DomainProfile`, valor);
    expect(await leer(registro(claves).ejecutar)).toEqual({ estado: 'no-se-pudo' });
  });

  it('falla cerrado: reg.exe que no se puede lanzar, o una salida enorme', async () => {
    expect(await leer(() => Promise.reject(new Error('ENOENT')))).toEqual({ estado: 'no-se-pudo' });
    expect(
      await leer(() => Promise.resolve({ codigo: 0, salida: 'x'.repeat(64 * 1024 + 1) })),
    ).toEqual({ estado: 'no-se-pudo' });
  });
});

describe('Firewall de Windows: nada de afuera llega al proceso', () => {
  it('el proceso: entorno mínimo y fijo (solo SystemRoot), sin shell, oculto, con límites', async () => {
    const vistos: unknown[] = [];
    const lanzar = ((
      ruta: string,
      argumentos: string[],
      opciones: unknown,
      listo: (...a: unknown[]) => void,
    ) => {
      vistos.push({ ruta, argumentos, opciones });
      listo(null, 'salida', '');
    }) as unknown as typeof execFile;
    process.env.QATLAS_NO_DEBE_PASAR = 'secreto';
    try {
      const resultado = await ejecutarRegExe(RAIZ_WINDOWS, lanzar)(
        'C:\\Windows\\System32\\reg.exe',
        CONSULTAS[0] ?? [],
      );
      expect(resultado).toEqual({ codigo: 0, salida: 'salida' });
    } finally {
      delete process.env.QATLAS_NO_DEBE_PASAR;
    }
    expect(vistos).toEqual([
      {
        ruta: 'C:\\Windows\\System32\\reg.exe',
        argumentos: ['query', DIRECTIVAS],
        opciones: {
          env: { SystemRoot: RAIZ_WINDOWS },
          shell: false,
          windowsHide: true,
          timeout: 5_000,
          maxBuffer: 64 * 1024,
          encoding: 'utf8',
        },
      },
    ]);
    expect(opcionesDeRegExe(RAIZ_WINDOWS).env).toEqual({ SystemRoot: RAIZ_WINDOWS });
  });

  it('los argumentos son siempre una de las CONSULTAS, congeladas', () => {
    expect(Object.isFrozen(CONSULTAS)).toBe(true);
    expect(CONSULTAS.every((c) => Object.isFrozen(c) && c[0] === 'query' && c.length === 2)).toBe(
      true,
    );
    expect(CONSULTAS.every((c) => (c[1] ?? '').startsWith('HKEY_LOCAL_MACHINE\\'))).toBe(true);
    // Control: el detector ve un argumento que no es constante.
    expect(
      argumentosNoConstantes([
        { argumentos: ['query', DIRECTIVAS, '/s'] },
        { argumentos: ['query', 'HKCU\\x'] },
      ]),
    ).toHaveLength(2);
  });

  it('el canal no recibe parámetros y no le pasa nada de la interfaz a leerFirewall', () => {
    const registro = readFileSync(path.join(RAIZ, 'apps/desktop/src/main/ipc/register.ts'), 'utf8');
    const contrato = readFileSync(path.join(RAIZ, 'packages/shared/src/ipc-contract.ts'), 'utf8');
    const sinEntrada = (texto: string) =>
      /'security:firewall': \(\) =>\s*leerFirewall\(\{ plataforma: process\.platform, systemRoot: process\.env\.SystemRoot \}\)/.test(
        texto,
      );
    expect(sinEntrada(registro)).toBe(true);
    expect(contrato).toMatch(/'security:firewall': \{\n\s+request: Empty,/);
    // Control: si el handler usara su entrada, el test lo ve.
    expect(
      sinEntrada(
        registro.replace("'security:firewall': () =>", "'security:firewall': (pedido) =>"),
      ),
    ).toBe(false);
    // Y leerFirewall solo arma la llamada con CONSULTAS[indice].
    const modulo = readFileSync(
      path.join(RAIZ, 'apps/desktop/src/main/security/firewall.ts'),
      'utf8',
    );
    expect(modulo.match(/ejecutar\(/g)).toHaveLength(1);
    expect(modulo).toContain('const argumentos = CONSULTAS[indice];');
    expect(modulo).toContain('await ejecutar(ruta, argumentos);');
  });
});

/** Los archivos de una carpeta (sin tests) que importan child_process. */
function lanzanProcesos(carpeta: string, textos?: Record<string, string>): string[] {
  const archivos =
    textos ??
    Object.fromEntries(
      readdirSync(carpeta, { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile() && /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name))
        .map((e) => {
          const ruta = path.join(e.parentPath, e.name);
          return [
            path.relative(carpeta, ruta).split(path.sep).join('/'),
            readFileSync(ruta, 'utf8'),
          ];
        }),
    );
  return Object.entries(archivos)
    .filter(([, texto]) => /['"](node:)?child_process['"]/.test(texto))
    .map(([archivo]) => archivo)
    .sort();
}

describe('El único proceso que lanza la app', () => {
  it('en el proceso principal, solo security/firewall.ts toca child_process', () => {
    expect(lanzanProcesos(path.join(RAIZ, 'apps/desktop/src/main'))).toEqual([
      'security/firewall.ts',
    ]);
    expect(lanzanProcesos(path.join(RAIZ, 'apps/desktop/src/preload'))).toEqual([]);
    expect(lanzanProcesos(path.join(RAIZ, 'apps/desktop/src/renderer'))).toEqual([]);
  });

  it('control: detecta otro archivo que importe child_process', () => {
    expect(
      lanzanProcesos('', {
        'security/firewall.ts': "import { execFile } from 'node:child_process';",
        'otro.ts': 'import { spawn } from "child_process";',
        'limpio.ts': "import { readFileSync } from 'node:fs';",
      }),
    ).toEqual(['otro.ts', 'security/firewall.ts']);
  });
});

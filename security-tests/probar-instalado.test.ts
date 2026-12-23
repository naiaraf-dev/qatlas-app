/**
 * La lectura de la regla de firewall instalada (scripts/probar-instalado.mjs, D7). El CI de Windows la
 * lee con PowerShell después de instalar; acá se prueba la decisión con reglas armadas, con un control
 * por cada propiedad.
 *
 * También: los comandos a Windows PowerShell 5.1 (el de System32) no usan sintaxis de PowerShell 7, y cada
 * comprobación de lo instalado corre aunque falle una anterior; la que depende de una que no se aprobó queda
 * «no se pudo probar», nunca aprobada, y el resumen lista todas y falla si alguna no se aprobó.
 *
 * Y la carpeta instalada: solo escriben SYSTEM, Administradores, TrustedInstaller y Propietario creador (es la
 * carpeta de trabajo del runner, del proxy y del importador; perfiles.ts).
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CENTINELA, FUSES, leerFuses } from '../scripts/fuses.mjs';
import {
  CONJUNTOS,
  comandoDeReglas,
  correrComprobaciones,
  listaComoJson,
  listaDePowershell,
  motivoParaNoProbar,
  POWERSHELL,
  type Resultado,
  resumenDePruebas,
  encenderInspeccion,
  problemasDeDepuracion,
  NOMBRE_DE_LA_REGLA,
  problemasDeLaRegla,
  type ReglaLeida,
  controlCarpetaEscribible,
  leerPermisos,
  problemasDeEscritura,
  PRUEBAS,
} from '../scripts/probar-instalado.mjs';

const RAIZ = path.resolve(import.meta.dirname, '..');
const CHROME =
  'C:\\Program Files\\QAtlas\\resources\\navegadores\\chromium-1234\\chrome-win64\\chrome.exe';
const BIEN: ReglaLeida = {
  Direction: 'Inbound',
  Action: 'Block',
  Enabled: true,
  Profile: 'Any',
  Protocol: 'Any',
  Program: CHROME,
};

describe('Regla de firewall instalada', () => {
  it('control positivo: la regla esperada no tiene problemas (sin distinguir mayúsculas en la ruta)', () => {
    expect(problemasDeLaRegla([BIEN], CHROME)).toEqual([]);
    expect(problemasDeLaRegla([{ ...BIEN, Program: CHROME.toUpperCase() }], CHROME)).toEqual([]);
  });

  it.each([
    ['de salida', { Direction: 'Outbound' }, /entrada/],
    ['que permite', { Action: 'Allow' }, /bloquea/],
    ['desactivada', { Enabled: false }, /activa/],
    ['solo un perfil', { Profile: 'Public' }, /perfiles/],
    ['solo TCP', { Protocol: 'TCP' }, /protocolos/],
    ['para otro programa', { Program: 'C:\\Program Files\\QAtlas\\QAtlas.exe' }, /chrome/],
  ] as const)('detecta una regla %s', (_, cambio, esperado) => {
    expect(problemasDeLaRegla([{ ...BIEN, ...cambio }], CHROME).join(' | ')).toMatch(esperado);
  });

  it('exige exactamente una regla', () => {
    expect(problemasDeLaRegla([], CHROME)).toEqual(['se esperaba una regla y hay 0']);
    expect(problemasDeLaRegla([BIEN, BIEN], CHROME)).toEqual(['se esperaba una regla y hay 2']);
  });

  it('el nombre es el mismo que crea el instalador', () => {
    const nsh = readFileSync(path.join(RAIZ, 'apps/desktop/instalador/instalador.nsh'), 'utf8');
    expect(nsh).toContain(`!define QATLAS_REGLA "${NOMBRE_DE_LA_REGLA}"`);
  });
});

/** Un ejecutable de mentira con el cable dado. */
function binario(valores: string): Buffer {
  return Buffer.concat([
    Buffer.alloc(64, 0x41),
    Buffer.from(CENTINELA, 'latin1'),
    Buffer.from([1, valores.length]),
    Buffer.from(valores, 'latin1'),
    Buffer.alloc(64, 0x42),
  ]);
}
const CABLE = FUSES.map((f) => (f.valor ? '1' : '0')).join('');
const INSPECCION = FUSES.findIndex((f) => f.nombre === 'EnableNodeCliInspectArguments');

describe('Copia del smoke (D9)', () => {
  it('enciende solo la fuse de inspección: un byte distinto', () => {
    const original = binario(CABLE);
    const copia = encenderInspeccion(original);
    const distintos = [...copia].flatMap((b, i) => (b === original[i] ? [] : [i]));
    expect(distintos).toHaveLength(1);
    expect(leerFuses(copia).valores[INSPECCION]).toBe('1');
    expect(leerFuses(original).valores[INSPECCION]).toBe('0');
  });

  it('se niega si el ejecutable de partida no tiene las fuses del instalador', () => {
    const otro = `${CABLE.slice(0, 0)}1${CABLE.slice(1)}`; // RunAsNode encendida
    expect(() => encenderInspeccion(binario(otro))).toThrow(/fuses de partida/);
  });
});

describe('Depuración remota observada (D10)', () => {
  const CERRADA = { salioSola: true, salida: 1, intentos: 900, conexiones: 0, respuesta: false };

  it('control positivo: la app que sale con 1 sin escuchar cumple «rechaza»', () => {
    expect(problemasDeDepuracion('puerto', CERRADA, 'rechaza')).toEqual([]);
    expect(problemasDeDepuracion('pipe', { ...CERRADA, intentos: 0 }, 'rechaza')).toEqual([]);
  });

  it.each([
    ['una sola conexión al puerto', 'puerto', { conexiones: 1 }, /se pudo conectar/],
    ['una respuesta por el pipe', 'pipe', { respuesta: true }, /se pudo conectar/],
    ['otro código de salida', 'puerto', { salida: 0 }, /no salió con 1/],
    ['que siguiera abierta', 'puerto', { salioSola: false, salida: null }, /no salió con 1/],
    ['un puerto que nunca se sondeó', 'puerto', { intentos: 0 }, /no se llegó a sondear/],
  ] as const)('«rechaza» detecta %s', (_, modo, cambio, esperado) => {
    expect(problemasDeDepuracion(modo, { ...CERRADA, ...cambio }, 'rechaza').join(' | ')).toMatch(
      esperado,
    );
  });

  it('«acepta» (el control) exige conexión o respuesta', () => {
    expect(problemasDeDepuracion('puerto', { ...CERRADA, conexiones: 1 }, 'acepta')).toEqual([]);
    expect(problemasDeDepuracion('pipe', { ...CERRADA, respuesta: true }, 'acepta')).toEqual([]);
    expect(problemasDeDepuracion('puerto', CERRADA, 'acepta').join()).toMatch(/control/);
  });
});

/** Lo que un comando para Windows PowerShell 5.1 usa de PowerShell 7 (o de la forma que en 5.1 rompe listas). */
export function sintaxisDePowershell7(comando: string): string[] {
  const sinInterpolaciones = comando.replace(/\$\{[^}]*\}/g, 'X');
  const reglas: [RegExp, string][] = [
    [/-AsArray\b/, '-AsArray'],
    [/-AsHashtable\b/, '-AsHashtable'],
    [/\?\?/, '??'],
    [/\?\./, '?.'],
    [/\s&&\s/, '&&'],
    [/\s\|\|\s/, '||'],
    [
      /\|\s*ConvertTo-Json/,
      'ConvertTo-Json por la tubería (en 5.1, una lista de uno sale como objeto)',
    ],
  ];
  const problemas = reglas.filter(([r]) => r.test(sinInterpolaciones)).map(([, n]) => n);
  if (
    /ConvertTo-Json(?![^\n]*-InputObject)/.test(sinInterpolaciones) &&
    !problemas.some((p) => p.startsWith('ConvertTo'))
  )
    problemas.push('ConvertTo-Json sin -InputObject');
  return problemas;
}

const CMDLET = /\b(Get|Set|New|Remove|ConvertTo|ConvertFrom|Where|ForEach|Select)-[A-Z]\w+/;

/** Los textos de PowerShell de un archivo que lanza powershell.exe: los literales con un cmdlet. */
function comandosDePowershell(texto: string): string[] {
  const literales = [...texto.matchAll(/`(?:[^`\\]|\\.)*`|'(?:[^'\\\n]|\\.)*'/g)].map((m) => m[0]);
  return literales.filter((l) => CMDLET.test(l));
}

function archivosQueLanzanPowershell(): string[] {
  const archivos: string[] = [];
  for (const carpeta of ['scripts', 'e2e', 'apps/desktop/src', 'packages']) {
    for (const relativo of readdirSync(path.join(RAIZ, carpeta), { recursive: true })) {
      const nombre = path.join(carpeta, String(relativo));
      if (/node_modules|[\\/]dist[\\/]/.test(nombre) || !/\.(m?[jt]s|tsx)$/.test(nombre)) continue;
      const texto = readFileSync(path.join(RAIZ, nombre), 'utf8');
      if (texto.includes('powershell.exe') || texto.includes('WindowsPowerShell'))
        archivos.push(nombre);
    }
  }
  return archivos;
}

describe('Comandos a Windows PowerShell 5.1', () => {
  it('ningún comando del repo usa sintaxis de PowerShell 7', () => {
    const archivos = archivosQueLanzanPowershell();
    expect(archivos).toEqual(
      expect.arrayContaining([
        'scripts/probar-instalado.mjs'.replaceAll('/', path.sep),
        path.join('e2e', 'sockets.ts'),
      ]),
    );
    const problemas = archivos.flatMap((archivo) =>
      comandosDePowershell(readFileSync(path.join(RAIZ, archivo), 'utf8')).flatMap((c) =>
        sintaxisDePowershell7(c).map((p) => `${archivo}: ${p}`),
      ),
    );
    expect(problemas).toEqual([]);
    expect(sintaxisDePowershell7(comandoDeReglas(NOMBRE_DE_LA_REGLA))).toEqual([]);
  });

  it('control: el comando que falló en el CI, y otras formas de PowerShell 7, se detectan', () => {
    const viejo = comandoDeReglas(NOMBRE_DE_LA_REGLA).replace(
      /ConvertTo-Json -InputObject @\(([\s\S]*)\) -Depth 3 -Compress/,
      '@($1) | ConvertTo-Json -AsArray -Depth 3',
    );
    expect(viejo).not.toBe(comandoDeReglas(NOMBRE_DE_LA_REGLA));
    expect(sintaxisDePowershell7(viejo)).toEqual(
      expect.arrayContaining(['-AsArray', expect.stringMatching(/tubería/)]),
    );
    expect(sintaxisDePowershell7('$a = $b ?? 1; Get-Item x')).toEqual(['??']);
    expect(sintaxisDePowershell7('Get-Item x && Get-Item y')).toEqual(['&&']);
    expect(sintaxisDePowershell7('ConvertTo-Json @(1)')).toEqual([
      'ConvertTo-Json sin -InputObject',
    ]);
    // El literal se encuentra en el texto de un archivo.
    expect(
      comandosDePowershell("x = 'Get-Item a | ConvertTo-Json -AsArray'; y = 'hola'"),
    ).toHaveLength(1);
  });

  it('lo que devuelve PowerShell es una lista, o falla cerrado', () => {
    expect(listaDePowershell('[]')).toEqual([]);
    expect(listaDePowershell('[{"A":1}]')).toEqual([{ A: 1 }]);
    expect(() => listaDePowershell('{"A":1}')).toThrow(/lista/);
    expect(() => listaDePowershell('')).toThrow();
  });

  it.runIf(process.platform === 'win32')(
    'en Windows, con el PowerShell 5.1 del sistema: sin reglas da [], y una lista de uno sigue siendo lista',
    { timeout: 60_000 },
    () => {
      const correr = (comando: string) =>
        execFileSync(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', comando], {
          encoding: 'utf8',
          windowsHide: true,
        });
      expect(
        listaDePowershell(correr(comandoDeReglas('QAtlas regla inventada que no existe'))),
      ).toEqual([]);
      const uno = '@(1) | ForEach-Object { [pscustomobject]@{ A = 1 } }';
      expect(listaDePowershell(correr(listaComoJson(uno)))).toEqual([{ A: 1 }]);
      // Control: por la tubería, en 5.1, la lista de uno sale como objeto y se rechaza.
      expect(() => listaDePowershell(correr(`@(${uno}) | ConvertTo-Json -Depth 3`))).toThrow(
        /lista/,
      );
    },
  );
});

const aprobada = (prueba: string): Resultado => ({ prueba, estado: 'aprobada', detalle: [] });

describe('Pruebas de lo instalado: cada una aunque falle otra', () => {
  it('corre todas en orden; la que falla o tira un error no frena a las siguientes', async () => {
    const corridas: string[] = [];
    const nuevos = await correrComprobaciones(
      [
        { prueba: 'fuses', correr: () => (corridas.push('fuses'), ['una fuse distinta']) },
        { prueba: 'contenido', correr: () => (corridas.push('contenido'), []) },
        {
          prueba: 'navegador',
          correr: () => {
            corridas.push('navegador');
            throw new Error('el navegador no está');
          },
        },
        { prueba: 'firewall', correr: () => (corridas.push('firewall'), []) },
        // Necesita las fuses, que fallaron: no se corre.
        { prueba: 'copia-smoke', correr: () => (corridas.push('copia-smoke'), []) },
      ],
      [aprobada('instalacion')],
    );
    expect(corridas).toEqual(['fuses', 'contenido', 'navegador', 'firewall']);
    expect(nuevos.map((r) => [r.prueba, r.estado])).toEqual([
      ['fuses', 'fallo'],
      ['contenido', 'aprobada'],
      ['navegador', 'no-probada'],
      ['firewall', 'aprobada'],
      ['copia-smoke', 'no-probada'],
    ]);
    expect(nuevos[4]?.detalle).toEqual(['«fuses» falló']);
  });

  it('control: con lo que necesita aprobado, la dependiente sí corre; sin la instalación, nada corre', async () => {
    const corrio: string[] = [];
    const copia = { prueba: 'copia-smoke', correr: () => (corrio.push('copia'), []) };
    expect(
      (await correrComprobaciones([copia], [aprobada('instalacion'), aprobada('fuses')]))[0]
        ?.estado,
    ).toBe('aprobada');
    expect(corrio).toEqual(['copia']);
    const sinInstalar = await correrComprobaciones(
      [{ prueba: 'fuses', correr: () => (corrio.push('fuses'), []) }],
      [{ prueba: 'instalacion', estado: 'fallo', detalle: ['salió con 2'] }],
    );
    expect(sinInstalar[0]).toEqual({
      prueba: 'fuses',
      estado: 'no-probada',
      detalle: ['«instalacion» falló'],
    });
    expect(corrio).toEqual(['copia']);
    expect(motivoParaNoProbar('smoke', [])).toBe('«copia-smoke» no corrió');
  });

  it('el resumen lista todas, y falla si alguna no se aprobó, no corrió o figura aprobada sin lo que necesita', () => {
    const todas = CONJUNTOS.version.map(aprobada);
    expect(resumenDePruebas(todas, 'version').ok).toBe(true);

    const conFalla = todas.map((r) =>
      r.prueba === 'fuses' ? { ...r, estado: 'fallo' as const, detalle: ['una fuse distinta'] } : r,
    );
    const { ok, lineas } = resumenDePruebas(conFalla, 'version');
    expect(ok).toBe(false);
    expect(lineas).toHaveLength(CONJUNTOS.version.length);
    expect(lineas).toContain('fuses: FALLÓ (una fuse distinta)');
    expect(lineas).toContain('sin-regla: aprobada');

    // En el CI faltan las de la copia: no corrieron.
    const ci = resumenDePruebas(todas, 'ci');
    expect(ci.ok).toBe(false);
    expect(ci.lineas).toContain('smoke: NO SE PUDO PROBAR (no corrió)');

    // Aprobada sin que se aprobara lo que necesita: no cuenta.
    const inconsistente = [
      ...CONJUNTOS.ci.filter((p) => p !== 'copia-smoke').map(aprobada),
      { prueba: 'copia-smoke', estado: 'fallo' as const, detalle: ['x'] },
    ];
    expect(resumenDePruebas(inconsistente, 'ci').lineas).toContain(
      'smoke: NO SE PUDO PROBAR (figura aprobada, pero «copia-smoke» falló)',
    );
  });
});

describe('probar-instalado.mjs por línea de comandos', () => {
  let carpeta = '';
  afterEach(() => {
    if (carpeta) rmSync(carpeta, { recursive: true, force: true });
    carpeta = '';
  });
  const script = path.join(RAIZ, 'scripts/probar-instalado.mjs');
  const correr = (archivo: string | undefined, ...args: string[]) => {
    const env = { ...process.env };
    delete env['QATLAS_PRUEBAS_INSTALADO'];
    if (archivo) env['QATLAS_PRUEBAS_INSTALADO'] = archivo;
    return spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env });
  };

  it('registra, marca las dependientes como no probadas y el resumen sale con 1', () => {
    carpeta = mkdtempSync(path.join(os.tmpdir(), 'qatlas-pruebas-'));
    const archivo = path.join(carpeta, 'pruebas.jsonl');
    expect(correr(archivo, 'iniciar').status).toBe(0);
    expect(
      correr(archivo, 'registrar', 'instalacion', '2', 'el instalador salió con error').status,
    ).toBe(1);
    const puede = correr(archivo, 'puede', 'desinstalacion');
    expect(puede.status).toBe(1);
    expect(puede.stderr).toContain('desinstalacion: NO SE PUDO PROBAR: «instalacion» falló');
    const resumen = correr(archivo, 'resumen', 'version');
    expect(resumen.status).toBe(1);
    expect(resumen.stdout).toContain(
      '[resumen] instalacion: FALLÓ (salió con 2; el instalador salió con error)',
    );
    expect(resumen.stdout).toContain(
      '[resumen] desinstalacion: NO SE PUDO PROBAR («instalacion» falló)',
    );
    expect(resumen.stdout).toContain('[resumen] fuses: NO SE PUDO PROBAR (no corrió)');
    expect(resumen.stdout).not.toContain(carpeta);
  });

  it('control: todo aprobado, sale con 0; sin el archivo del registro, falla', () => {
    carpeta = mkdtempSync(path.join(os.tmpdir(), 'qatlas-pruebas-'));
    const archivo = path.join(carpeta, 'pruebas.jsonl');
    // Cuánto tarda cada proceso: si vuelve a ser lento, se ve cuál fue.
    const tiempos: string[] = [];
    const medido = (nombre: string, ...args: Parameters<typeof correr>) => {
      const inicio = performance.now();
      const { status } = correr(...args);
      tiempos.push(`${nombre} ${String(Math.round(performance.now() - inicio))}`);
      return status;
    };
    try {
      expect(medido('iniciar', archivo, 'iniciar')).toBe(0);
      for (const prueba of CONJUNTOS.version)
        expect(medido(prueba, archivo, 'registrar', prueba, '0')).toBe(0);
      expect(medido('resumen', archivo, 'resumen', 'version')).toBe(0);
      expect(medido('resumen-sin-archivo', undefined, 'resumen', 'version')).toBe(1);
      const noIniciado = path.join(carpeta, 'no-iniciado.jsonl');
      expect(medido('puede-sin-iniciar', noIniciado, 'puede', 'smoke')).toBe(1);
    } finally {
      console.log(`[tiempos] ms por proceso: ${tiempos.join(', ')}`);
    }
    // 16 procesos seguidos: con la suite completa, todos tardan más y juntos rozan los 5 s por defecto.
  }, 30_000);
});

/** Los pasos del job a partir del registro de las pruebas: todos corren aunque falle uno anterior. */
function problemasDeLosPasos(workflow: string, conjunto: 'ci' | 'version'): string[] {
  const sinComentarios = workflow
    .split('\n')
    .filter((l) => !/^\s*#/.test(l))
    .join('\n');
  const inicio = sinComentarios.indexOf('        id: iniciar\n');
  if (inicio < 0) return ['no está el paso que inicia el registro'];
  const pasos = sinComentarios
    .slice(inicio)
    .split(/\n(?= {6}- )/)
    .slice(1);
  const resumen = pasos.findIndex((p) => p.includes(`probar-instalado.mjs resumen ${conjunto}`));
  if (resumen < 0) return [`falta el resumen ${conjunto}`];
  const problemas: string[] = [];
  const CONDICION = "if: ${{ !cancelled() && steps.iniciar.outcome == 'success' }}";
  for (const paso of pasos.slice(0, resumen + 1))
    if (!paso.includes(CONDICION))
      problemas.push(`sin la condición: ${paso.trim().split('\n')[0] ?? ''}`);
  const hasta = pasos.slice(0, resumen + 1).join('\n');
  for (const [prueba, texto] of [
    ['depuracion-instalado', '--prueba depuracion-instalado'],
    ['control-electron-dev', '--prueba control-electron-dev'],
    ['busqueda-de-ejecutables', 'registrar busqueda-de-ejecutables'],
    ['instalacion', 'registrar instalacion'],
    ['desinstalacion', 'registrar desinstalacion'],
    ...(conjunto === 'ci'
      ? [
          ['control-copia', '--prueba control-copia'],
          ['smoke', 'registrar smoke'],
        ]
      : []),
  ] as const)
    if (!hasta.includes(texto)) problemas.push(`no registra ${prueba}`);
  // Lo que viene después del resumen (publicar) corre solo si todo pasó.
  for (const paso of pasos.slice(resumen + 1))
    if (paso.includes('!cancelled()'))
      problemas.push('un paso después del resumen corre aunque haya fallas');
  return problemas;
}

describe('Los jobs que instalan corren todas las pruebas y terminan con el resumen', () => {
  const ci = readFileSync(path.join(RAIZ, '.github/workflows/ci.yml'), 'utf8');
  const version = readFileSync(path.join(RAIZ, '.github/workflows/version.yml'), 'utf8');
  const jobInstalador = (texto: string, nombre: string) => {
    const desde = texto.indexOf(`\n  ${nombre}:\n`);
    const hasta = texto.slice(desde + 1).search(/\n {2}[\w-]+:\n/);
    return texto.slice(desde, hasta < 0 ? undefined : desde + 1 + hasta);
  };

  it('ci.yml y version.yml', () => {
    expect(problemasDeLosPasos(jobInstalador(ci, 'instalador-windows'), 'ci')).toEqual([]);
    expect(problemasDeLosPasos(jobInstalador(version, 'instalador'), 'version')).toEqual([]);
  });

  it('control: un paso sin la condición, sin resumen, o publicar aunque haya fallas, se ve', () => {
    const job = jobInstalador(ci, 'instalador-windows');
    const sinCondicion = job.replace(
      "      - if: ${{ !cancelled() && steps.iniciar.outcome == 'success' }}\n        run: node scripts/probar-instalado.mjs sin-regla",
      '      - run: node scripts/probar-instalado.mjs sin-regla',
    );
    expect(sinCondicion).not.toBe(job);
    expect(problemasDeLosPasos(sinCondicion, 'ci').join()).toMatch(/sin la condición/);
    expect(problemasDeLosPasos(job.replace('resumen ci', 'resumen'), 'ci')).toEqual([
      'falta el resumen ci',
    ]);
    const v = jobInstalador(version, 'instalador');
    const publicar = v.replace(
      '      - name: Instalador, SBOM y SHA256SUMS\n',
      '      - name: Instalador, SBOM y SHA256SUMS\n        if: ${{ !cancelled() }}\n',
    );
    expect(publicar).not.toBe(v);
    expect(problemasDeLosPasos(publicar, 'version')).toContain(
      'un paso después del resumen corre aunque haya fallas',
    );
  });
});

describe('La carpeta instalada: solo escriben SYSTEM, Administradores, TrustedInstaller y Propietario creador', () => {
  const SISTEMA = 'S-1-5-18';
  const ADMINISTRADORES = 'S-1-5-32-544';
  const USUARIOS = 'S-1-5-32-545';
  // Como Program Files: los que pueden escribir, y los Usuarios con lectura y ejecución (0x1200a9) y la
  // genérica de lectura y ejecución heredable (0xa0000000, negativa como int32).
  const PROGRAM_FILES = [
    { sid: SISTEMA, derechos: 0x1f01ff, tipo: 'Allow' },
    { sid: ADMINISTRADORES, derechos: 0x1f01ff, tipo: 'Allow' },
    {
      sid: 'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464',
      derechos: 0x1f01ff,
      tipo: 'Allow',
    },
    { sid: 'S-1-3-0', derechos: 0x10000000, tipo: 'Allow' },
    { sid: USUARIOS, derechos: 0x1200a9, tipo: 'Allow' },
    { sid: USUARIOS, derechos: -1610612736, tipo: 'Allow' },
    { sid: 'S-1-15-2-1', derechos: 0x1200a9, tipo: 'Allow' },
  ];

  it('una lista como la de Program Files pasa', () => {
    expect(problemasDeEscritura(PROGRAM_FILES)).toEqual([]);
  });

  it.each([
    [
      'los Usuarios con modificar',
      { sid: USUARIOS, derechos: 0x1301bf, tipo: 'Allow' },
      '«Usuarios» puede escribir',
    ],
    [
      'Todos con crear archivos',
      { sid: 'S-1-1-0', derechos: 0x2, tipo: 'Allow' },
      '«Todos» puede escribir',
    ],
    [
      'los autentificados con crear carpetas',
      { sid: 'S-1-5-11', derechos: 0x4, tipo: 'Allow' },
      '«Usuarios autentificados» puede escribir',
    ],
    [
      'los interactivos con cambiar permisos',
      { sid: 'S-1-5-4', derechos: 0x40000, tipo: 'Allow' },
      '«Interactivo» puede escribir',
    ],
    [
      'los Usuarios con la genérica de escritura',
      { sid: USUARIOS, derechos: 0x40000000, tipo: 'Allow' },
      '«Usuarios» puede escribir',
    ],
    [
      'la cuenta de quien instaló, con control total',
      { sid: 'S-1-5-21-1-2-3-1001', derechos: 0x1f01ff, tipo: 'Allow' },
      'una cuenta o grupo de la máquina puede escribir',
    ],
    [
      'otra identidad con cambiar el dueño',
      { sid: 'S-1-5-32-547', derechos: 0x80000, tipo: 'Allow' },
      'la identidad S-1-5-32-547 puede escribir',
    ],
  ])('control: %s, falla', (_nombre, entrada, problema) => {
    expect(problemasDeEscritura([...PROGRAM_FILES, entrada])).toEqual([problema]);
  });

  it('una entrada que niega no da permiso, y una lista vacía o mal formada falla', () => {
    expect(
      problemasDeEscritura([...PROGRAM_FILES, { sid: USUARIOS, derechos: 0x1f01ff, tipo: 'Deny' }]),
    ).toEqual([]);
    expect(problemasDeEscritura([])).toEqual(['no se pudo leer la lista de permisos']);
    expect(problemasDeEscritura({})).toEqual(['no se pudo leer la lista de permisos']);
    expect(problemasDeEscritura([{ sid: 'BUILTIN\\Users', derechos: 0x2, tipo: 'Allow' }])).toEqual(
      ['una entrada de la lista de permisos no tiene la forma esperada'],
    );
  });

  it('la prueba y su control están en el registro, y el control no depende de la instalación', () => {
    expect(PRUEBAS['carpeta-protegida']).toEqual(['instalacion']);
    expect(PRUEBAS['control-carpeta-escribible']).toEqual([]);
    expect(CONJUNTOS.ci).toContain('carpeta-protegida');
    expect(CONJUNTOS.version).toContain('control-carpeta-escribible');
  });

  it.runIf(process.platform === 'win32')(
    'en Windows, de verdad: la carpeta de Windows pasa y el control detecta una carpeta escribible',
    { timeout: 60_000 },
    () => {
      expect(problemasDeEscritura(leerPermisos(process.env.SystemRoot ?? ''))).toEqual([]);
      expect(controlCarpetaEscribible()).toEqual([]);
    },
  );
});

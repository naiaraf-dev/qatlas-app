/**
 * Cada E2E termina con `vigilarProcesos(test, import.meta.filename)` (e2e/procesos.ts): falla si el
 * archivo deja procesos abiertos, y registra la memoria. Tiene que ser lo último del archivo, porque los
 * `afterAll` corren en el orden en que se registran.
 */
import { spawn } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  cadenaComoTexto,
  cadenaHasta,
  descendientes,
  identidad,
  procesos,
} from '../e2e/arbol-procesos';
import { LIMITE_LANZAMIENTO_MS } from '../e2e/lanzar';
import { registroDeLanzamiento, sinRutas } from '../e2e/registro-lanzamiento';

const E2E = path.resolve(import.meta.dirname, '../e2e');
const LLAMADA = 'vigilarProcesos(test, import.meta.filename);';

/** La última sentencia del archivo, sin comentarios ni líneas vacías. */
export function ultimaSentencia(texto: string): string {
  const lineas = texto
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.startsWith('//'));
  return lineas.at(-1) ?? '';
}

describe('E2E: el árbol de procesos, por PID', () => {
  it('encuentra los nietos aunque el padre no sea el raíz, y no se confunde con ciclos', () => {
    const arbol = [
      { pid: 10, ppid: 1, creado: 1000, nombre: 'worker' },
      { pid: 11, ppid: 10, creado: 2000, nombre: 'electron' },
      { pid: 12, ppid: 11, creado: 3000, nombre: 'electron' },
      { pid: 13, ppid: 12, creado: 4000, nombre: 'chrome' },
      { pid: 20, ppid: 1, creado: 1500, nombre: 'otro' },
      { pid: 30, ppid: 31, creado: 5000, nombre: 'ciclo' },
      { pid: 31, ppid: 30, creado: 6000, nombre: 'ciclo' },
    ];
    expect(
      descendientes(arbol, 10)
        .map((p) => p.pid)
        .sort(),
    ).toEqual([11, 12, 13]);
    expect(descendientes(arbol, 30).map((p) => p.pid)).toEqual([31]);
  });

  it('no adopta un proceso más viejo que su «padre»: el PID del padre muerto se reutilizó', () => {
    // La terminal (creada antes) tenía como padre el PID 11, que murió; Windows le dio el 11 a un
    // proceso del test. Por PID sola, la terminal parecería hija del test.
    const arbol = [
      { pid: 10, ppid: 1, creado: 1000, nombre: 'worker' },
      { pid: 11, ppid: 10, creado: 9000, nombre: 'chrome' },
      { pid: 40, ppid: 11, creado: 500, nombre: 'bash' },
      { pid: 41, ppid: 40, creado: 600, nombre: 'node' },
      { pid: 12, ppid: 11, creado: 9500, nombre: 'chrome' },
    ];
    expect(
      descendientes(arbol, 10)
        .map((p) => p.pid)
        .sort(),
    ).toEqual([11, 12]);
    expect(identidad({ pid: 11, creado: 9000 })).not.toBe(identidad({ pid: 11, creado: 100 }));
  });

  it('control positivo: un proceso que lanza este test aparece, y deja de aparecer al cerrarlo por su PID', async () => {
    const hijo = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
      stdio: 'ignore',
    });
    try {
      const pid = hijo.pid ?? -1;
      expect(descendientes(procesos(), process.pid).map((p) => p.pid)).toContain(pid);
      hijo.kill();
      await new Promise((listo) => hijo.once('exit', listo));
      expect(procesos().map((p) => p.pid)).not.toContain(pid);
    } finally {
      if (hijo.exitCode === null) hijo.kill();
    }
  }, 30_000);
});

describe('E2E: vigilancia de procesos', () => {
  const archivos = readdirSync(E2E).filter((n) => n.endsWith('.e2e.ts'));

  it('control: hay E2E, y el detector distingue la llamada al final de una en el medio', () => {
    expect(archivos.length).toBeGreaterThan(10);
    expect(ultimaSentencia(`test('a', () => {});\n\n// fin\n${LLAMADA}\n`)).toBe(LLAMADA);
    expect(ultimaSentencia(`${LLAMADA}\ntest.afterAll(() => {});\n`)).not.toBe(LLAMADA);
  });

  it('cada archivo .e2e.ts termina con vigilarProcesos', () => {
    const sin = archivos.filter(
      (nombre) => ultimaSentencia(readFileSync(path.join(E2E, nombre), 'utf8')) !== LLAMADA,
    );
    expect(sin).toEqual([]);
  });
});

describe('E2E: la cadena de un proceso que quedó vivo, hasta el test', () => {
  // Como en Windows: Playwright lanza la app con shell, así que cmd es el padre de QAtlas.
  const arbol = [
    { pid: 1, ppid: 0, creado: 0, nombre: 'services.exe' },
    { pid: 10, ppid: 1, creado: 1000, nombre: 'node.exe' },
    { pid: 4900, ppid: 10, creado: 2000, nombre: 'cmd.exe' },
    { pid: 628, ppid: 4900, creado: 3000, nombre: 'QAtlas.exe' },
    { pid: 6204, ppid: 628, creado: 4000, nombre: 'C:\\Users\\ana\\QAtlas.exe' },
  ];

  it('da PID, tipo y padre de cada eslabón, del proceso al test, sin rutas', () => {
    const cadena = cadenaHasta(arbol, 6204, 10);
    expect(cadena).toEqual([
      { pid: 6204, tipo: 'QAtlas', ppid: 628 },
      { pid: 628, tipo: 'QAtlas', ppid: 4900 },
      { pid: 4900, tipo: 'cmd', ppid: 10 },
      { pid: 10, tipo: 'node', ppid: 1 },
    ]);
    expect(cadenaComoTexto(cadena)).toBe(
      'QAtlas:6204 (padre 628) ← QAtlas:628 (padre 4900) ← cmd:4900 (padre 10) ← node:10 (padre 1)',
    );
    expect(cadenaComoTexto(cadena)).not.toContain('ana');
  });

  it('control: distingue un cmd hijo de QAtlas de uno padre', () => {
    const hijo = [
      ...arbol.filter((p) => p.pid !== 4900),
      { pid: 628, ppid: 10, creado: 3000, nombre: 'QAtlas.exe' },
      { pid: 4900, ppid: 628, creado: 5000, nombre: 'cmd.exe' },
    ].filter((p, i, todos) => todos.findLastIndex((q) => q.pid === p.pid) === i);
    expect(cadenaHasta(hijo, 4900, 10).map((e) => e.tipo)).toEqual(['cmd', 'QAtlas', 'node']);
    expect(cadenaHasta(arbol, 4900, 10).map((e) => e.tipo)).toEqual(['cmd', 'node']);
  });

  it('si el padre murió o su PID es de otro proceso más nuevo, la cadena lo dice con «?»', () => {
    const huerfano = [{ pid: 628, ppid: 4900, creado: 3000, nombre: 'QAtlas.exe' }];
    expect(cadenaHasta(huerfano, 628, 10)).toEqual([
      { pid: 628, tipo: 'QAtlas', ppid: 4900 },
      { pid: 4900, tipo: '?', ppid: -1 },
    ]);
    const reutilizado = [...huerfano, { pid: 4900, ppid: 10, creado: 9000, nombre: 'otro.exe' }];
    expect(cadenaHasta(reutilizado, 628, 10).at(-1)).toEqual({ pid: 4900, tipo: '?', ppid: -1 });
  });

  it('el vigilante imprime la cadena de cada proceso que quedó vivo', () => {
    const fuente = readFileSync(path.join(E2E, 'procesos.ts'), 'utf8');
    expect(fuente).toContain('cadenaHasta(todos, p.pid, process.pid)');
    expect(fuente).toMatch(/cadena de \$\{v\.tipo\}/);
  });
});

describe('E2E: el registro de un lanzamiento que falla, sin rutas', () => {
  const mensaje = [
    'electron.launch: Timeout 20000ms exceeded.',
    'Call log:',
    '  - <launching> "C:\\Users\\ana\\AppData\\Local\\Temp\\qatlas-smoke\\QAtlas.exe" "--inspect=0" "--user-data-dir=C:\\Users\\ana\\datos"',
    '  - <launched> pid=4900',
    '  - [pid=4900][err] Debugger listening on ws://127.0.0.1:9229/1f2e',
    '  - [pid=4900][err] [qatlas] instalacion.verificada completa=true',
    '  - [pid=4900][err] no se pudo abrir C:\\Users\\ana\\datos\\lockfile',
    '  - [pid=4900] <process did exit: exitCode=1, signal=null>',
  ].join('\n');

  it('deja los pasos y la salida de la app, sin el comando ni rutas', () => {
    const lineas = registroDeLanzamiento(mensaje);
    expect(lineas).toEqual([
      'electron.launch: Timeout 20000ms exceeded.',
      '<launching>',
      '<launched> pid=4900',
      '[pid=4900][err] Debugger listening on ws:<ruta>',
      '[pid=4900][err] [qatlas] instalacion.verificada completa=true',
      '[pid=4900][err] no se pudo abrir <ruta>',
      '[pid=4900] <process did exit: exitCode=1, signal=null>',
    ]);
    expect(lineas.join('\n')).not.toContain('ana');
  });

  it('control: sin el filtro, el mensaje de Playwright tiene la ruta y la línea de comandos', () => {
    expect(mensaje).toContain('ana');
    expect(sinRutas('abrir D:\\demo\\x y ./otra y ~/más')).toBe('abrir <ruta> y <ruta> y <ruta>');
  });

  it('el lanzamiento tiene un límite propio, menor que el del hook, y no muestra el error original', () => {
    expect(LIMITE_LANZAMIENTO_MS).toBeLessThan(30_000);
    const fuente = readFileSync(path.join(E2E, 'lanzar.ts'), 'utf8');
    expect(fuente).toContain('timeout: LIMITE_LANZAMIENTO_MS');
    expect(fuente).toContain('registroDeLanzamiento(');
    expect(fuente).not.toMatch(/throw error/);
  });
});

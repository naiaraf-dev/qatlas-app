/**
 * En Windows, `playwright-core` cierra a la fuerza un Chromium con `taskkill /pid N /T /F` y `shell: true`:
 * el runner lanza `cmd` y `cmd` lanza `taskkill`. Si alguno de los dos se busca en una carpeta en la que el
 * usuario escribe, un ejecutable puesto ahí corre dentro de QAtlas.
 *
 * Control positivo real: un `cmd.exe` y un `taskkill.exe` falsos e inofensivos (solo escriben una marca junto a
 * sí mismos), compilados en el momento con el compilador de C# que trae Windows (no se versiona ningún binario).
 * Se fuerza el camino del `taskkill` con el Node de Electron, como el runner (apoyo/forzar-taskkill.mjs):
 * - con las opciones de antes, cada uno de los cuatro lugares hace aparecer su marca;
 * - cada capa sola impide la marca de lo que cubre: `ComSpec` (el `cmd.exe` buscado), la carpeta de trabajo en
 *   la instalación (lo puesto en el perfil), `NoDefaultCurrentDirectoryInExePath` (lo puesto en la carpeta de
 *   trabajo) y el `PATH` fijo (lo puesto en una carpeta del usuario en el PATH);
 * - con las opciones reales (`opcionesDelRunner`), ninguna marca, aunque la carpeta de trabajo fuera escribible;
 * - al final, la carpeta del navegador verificado quedó igual.
 *
 * Chromium corre desde una copia, con el hash registrado, en la carpeta temporal del test: cerrado a la fuerza puede
 * dejar un `debug.log` junto a su ejecutable, que cambiaría el hash de la instalación (ADR 018). Si aparece en la
 * copia, se informa.
 *
 * Solo en Windows (check local y job del instalador). En Linux no aplica: no hay `cmd` ni `taskkill`.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  capasDeBusquedaWindows,
  carpetaDeTrabajo,
  entornoDelRunner,
  entornoMinimo,
  opcionesDelRunner,
} from '../apps/desktop/src/main/ejecuciones/perfiles';
import {
  ARGUMENTO_PERFIL,
  carpetaPerfilDeArgumentos,
} from '../packages/runner/src/motor/argumentos';
import {
  carpetaDelNavegador,
  diferencias,
  hashDeCarpeta,
  hashDeInventario,
  inventarioDeCarpeta,
  logsDeChromium,
} from '../scripts/inventario-carpeta.mjs';
import { rutaElectron } from '../scripts/ruta-electron.mjs';

const requerir = createRequire(import.meta.url);
const APOYO = path.join(import.meta.dirname, 'apoyo', 'forzar-taskkill.mjs');

describe('Las capas, como funciones', () => {
  it('ComSpec, PATH y NoDefaultCurrentDirectoryInExePath salen solo de un SystemRoot X:\\Windows', () => {
    expect(capasDeBusquedaWindows('C:\\Windows')).toEqual({
      ComSpec: 'C:\\Windows\\System32\\cmd.exe',
      NoDefaultCurrentDirectoryInExePath: '1',
      PATH: 'C:\\Windows\\System32;C:\\Windows',
    });
    // Controles: cualquier otra forma, ninguna capa (y el runner no arranca).
    for (const malo of [
      undefined,
      '',
      'Windows',
      'C:\\Windows\\',
      'C:\\Windows\\..\\Users\\ana',
      'C:\\Users\\ana\\Windows',
      '\\\\servidor.example.test\\Windows',
      'C:/Windows',
    ]) {
      expect(capasDeBusquedaWindows(malo)).toBeNull();
    }
  });

  it('en Windows el entorno del runner trae las capas y un solo PATH, el fijo', () => {
    const entorno = entornoDelRunner(
      {
        SystemRoot: 'C:\\Windows',
        Path: 'C:\\Users\\ana\\bin;C:\\Windows\\System32',
        ComSpec: 'x',
      },
      'win32',
      { TEMP: 'C:\\Users\\ana\\AppData\\Local\\QAtlas\\perfiles\\a' },
    );
    expect(entorno).toEqual({
      SystemRoot: 'C:\\Windows',
      ComSpec: 'C:\\Windows\\System32\\cmd.exe',
      NoDefaultCurrentDirectoryInExePath: '1',
      PATH: 'C:\\Windows\\System32;C:\\Windows',
      TEMP: 'C:\\Users\\ana\\AppData\\Local\\QAtlas\\perfiles\\a',
    });
    // Con otras mayúsculas, como Windows.
    expect(entornoDelRunner({ SYSTEMROOT: 'C:\\Windows' }, 'win32', {}).ComSpec).toBe(
      'C:\\Windows\\System32\\cmd.exe',
    );
    // Controles: sin un SystemRoot válido, o con dos distintos, falla (fallar cerrado).
    for (const origen of [
      {},
      { SystemRoot: 'C:\\Users\\ana' },
      { SystemRoot: 'C:\\Windows', SYSTEMROOT: 'D:\\Windows' },
    ]) {
      expect(() => entornoDelRunner(origen, 'win32', {})).toThrow(/SystemRoot/);
    }
  });

  it('en Linux no aplica: ni ComSpec ni NoDefaultCurrentDirectoryInExePath, y el PATH es el heredado', () => {
    const entorno = entornoDelRunner({ PATH: '/usr/bin', DISPLAY: ':0' }, 'linux', {});
    expect(entorno).toEqual({ PATH: '/usr/bin', DISPLAY: ':0' });
  });

  it('la carpeta de trabajo es la de la instalación y el perfil va como argumento', () => {
    const opciones = opcionesDelRunner({
      perfil: 'C:\\Users\\ana\\AppData\\Local\\QAtlas\\perfiles\\a',
      ejecutable: 'C:\\Program Files\\QAtlas\\QAtlas.exe',
      origen: { SystemRoot: 'C:\\Windows' },
      plataforma: 'win32',
      rutaNavegadores: undefined,
    });
    // path.dirname depende del sistema: se compara con la misma función.
    expect(opciones.cwd).toBe(carpetaDeTrabajo('C:\\Program Files\\QAtlas\\QAtlas.exe'));
    expect(opciones.cwd).not.toContain('perfiles');
    expect(opciones.argumentos).toEqual([
      `${ARGUMENTO_PERFIL}C:\\Users\\ana\\AppData\\Local\\QAtlas\\perfiles\\a`,
    ]);
    expect(opciones.env.TEMP).toBe('C:\\Users\\ana\\AppData\\Local\\QAtlas\\perfiles\\a');
  });

  it('el runner exige un solo argumento de perfil, con una ruta absoluta y normalizada', () => {
    const perfil = 'C:\\Users\\ana\\AppData\\Local\\QAtlas\\perfiles\\a';
    expect(
      carpetaPerfilDeArgumentos(
        ['electron', 'runner.js', `${ARGUMENTO_PERFIL}${perfil}`],
        path.win32,
      ),
    ).toBe(perfil);
    expect(carpetaPerfilDeArgumentos([`${ARGUMENTO_PERFIL}/tmp/qatlas/a`], path.posix)).toBe(
      '/tmp/qatlas/a',
    );
    // Controles: falta, repetido, relativo, sin normalizar o con un NUL: falla.
    for (const argumentos of [
      [],
      [`${ARGUMENTO_PERFIL}${perfil}`, `${ARGUMENTO_PERFIL}${perfil}`],
      [`${ARGUMENTO_PERFIL}perfiles\\a`],
      [ARGUMENTO_PERFIL],
      [`${ARGUMENTO_PERFIL}C:\\Users\\ana\\..\\bob\\a`],
      [`${ARGUMENTO_PERFIL}C:\\Users\\ana\0\\a`],
    ]) {
      expect(() => carpetaPerfilDeArgumentos(argumentos, path.win32)).toThrow();
    }
  });
});

/** Cada lugar donde alguien podría poner un ejecutable falso. */
type Lugar = 'perfil' | 'trabajo' | 'usuario';
type Falso = `${Lugar}/${'cmd' | 'taskkill'}`;

describe.runIf(process.platform === 'win32')(
  'El camino del taskkill de playwright-core, con ejecutables falsos',
  () => {
    let base = '';
    let falso = '';
    let chromium = '';
    let electron = '';
    let escenario = 0;
    let navegador = '';
    let navegadores = '';
    let inventarioAntes = new Map<string, string>();

    beforeAll(async () => {
      const systemRoot = process.env.SystemRoot ?? '';
      const csc = path.join(systemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
      // Nunca se saltea: si falta lo que necesita, falla.
      if (!existsSync(csc))
        throw new Error('falta el compilador de C# de Windows (.NET Framework)');
      // Sin pasar por el index.js de electron, que lo bajaría si falta (falla con setup:native).
      electron = rutaElectron();
      chromium = (
        requerir('playwright-core') as typeof import('playwright-core')
      ).chromium.executablePath();
      if (!existsSync(chromium)) throw new Error('falta el navegador: npm run navegador:instalar');
      const instalado = carpetaDelNavegador(chromium);
      navegador = instalado.carpeta;

      base = mkdtempSync(path.join(os.tmpdir(), 'qatlas-busqueda-'));
      const fuente = path.join(base, 'Falso.cs');
      falso = path.join(base, 'falso.exe');
      // Solo escribe «marca-<su nombre>.txt» junto a sí mismo: no lanza nada ni lee nada.
      writeFileSync(
        fuente,
        `using System; using System.IO;
class Falso {
  static void Main() {
    string nombre = Path.GetFileNameWithoutExtension(System.Diagnostics.Process.GetCurrentProcess().MainModule.FileName);
    File.WriteAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "marca-" + nombre + ".txt"), "lanzado");
  }
}
`,
      );
      execFileSync(csc, ['-nologo', `-out:${falso}`, fuente], {
        stdio: 'ignore',
        windowsHide: true,
      });
      inventarioAntes = await inventarioDeCarpeta(navegador);
      navegadores = path.join(base, 'navegadores');
      const copia = path.join(navegadores, instalado.revision);
      cpSync(navegador, copia, { recursive: true });
      const registro = JSON.parse(
        readFileSync(path.join(import.meta.dirname, '../scripts/navegador-hashes.json'), 'utf8'),
      ) as Record<string, Record<string, string>>;
      const esperado = registro[instalado.revision]?.[`win32-${process.arch}`];
      // La copia y la instalación, con el hash registrado: si no, no se lanza nada.
      if (!esperado || (await hashDeCarpeta(copia)) !== esperado)
        throw new Error('la copia del navegador no tiene el hash registrado');
      if (hashDeInventario(inventarioAntes) !== esperado)
        throw new Error('el navegador instalado no coincide: npm run navegador:verificar');
    }, 120_000);

    // Un proceso auxiliar de Chromium que nace durante el taskkill lo sobrevive unos 15 s y tiene abierta la copia
    // (ADR 018). Termina solo: se reintenta hasta poder borrarla, y si no se puede, falla.
    afterAll(async () => {
      const limite = Date.now() + 45_000;
      while (base) {
        try {
          rmSync(base, { recursive: true, force: true });
          return;
        } catch (error) {
          if (Date.now() > limite) throw error;
          await new Promise((r) => setTimeout(r, 500));
        }
      }
    }, 60_000);

    /**
     * Arma las carpetas de un escenario, pone los falsos pedidos, corre el apoyo y devuelve las marcas.
     * `opciones` recibe las carpetas y devuelve la carpeta de trabajo y el entorno del «runner».
     */
    function probar(
      falsos: Falso[],
      opciones: (c: Record<Lugar | 'instalacion', string> & { origen: NodeJS.ProcessEnv }) => {
        cwd: string;
        env: Record<string, string>;
      },
    ): string[] {
      escenario += 1;
      const raiz = path.join(base, `escenario-${String(escenario)}`);
      const carpetas = {
        perfil: path.join(raiz, 'perfil'),
        trabajo: path.join(raiz, 'trabajo'),
        usuario: path.join(raiz, 'usuario'),
        // La carpeta de la instalación: nadie puede poner nada ahí (lo comprueba el job de Windows).
        instalacion: path.join(raiz, 'instalacion'),
      };
      for (const carpeta of Object.values(carpetas)) mkdirSync(carpeta, { recursive: true });
      for (const f of falsos) {
        const [lugar, nombre] = f.split('/') as [Lugar, string];
        copyFileSync(falso, path.join(carpetas[lugar], `${nombre}.exe`));
      }
      // El entorno del usuario, con una carpeta suya al principio del PATH. Las variables se leen por su nombre
      // de process.env, que en Windows no distingue mayúsculas: una copia con Object.entries puede traerlas
      // escritas de otra forma (SYSTEMDRIVE) y entornoMinimo no las encontraría. Sin SystemDrive, Chromium
      // crea una carpeta «%SystemDrive%» en su propia carpeta y cambia su hash.
      const origen: NodeJS.ProcessEnv = { PATH: `${carpetas.usuario};${process.env.PATH ?? ''}` };
      for (const nombre of [
        'SystemRoot',
        'SystemDrive',
        'ProgramData',
        'WINDIR',
        'USERPROFILE',
        'HOME',
      ]) {
        const valor = process.env[nombre];
        if (valor !== undefined) origen[nombre] = valor;
      }
      // Control de lo de arriba: sin SystemDrive no se prueba nada.
      expect(origen.SystemDrive).toBeTruthy();
      const { cwd, env } = opciones({ ...carpetas, origen });
      const configuracion = path.join(raiz, 'configuracion.json');
      writeFileSync(configuracion, JSON.stringify({ cwd, env, navegadores }));
      const resultado = spawnSync(electron, [APOYO, configuracion], {
        // Playwright lee la carpeta de los navegadores al importarse: va en el entorno inicial.
        env: {
          ...process.env,
          ELECTRON_RUN_AS_NODE: '1',
          PLAYWRIGHT_BROWSERS_PATH: navegadores,
        },
        encoding: 'utf8',
        timeout: 60_000,
        windowsHide: true,
      });
      // Control de que el camino se recorrió: el navegador abrió y el proceso salió con él abierto.
      expect(resultado.stdout, resultado.stderr).toContain('navegador abierto');
      return (['perfil', 'trabajo', 'usuario'] as const).flatMap((lugar) =>
        readdirSync(carpetas[lugar])
          .filter((n) => n.startsWith('marca-'))
          .map((n) => `${lugar}/${n.slice('marca-'.length, -'.txt'.length)}`),
      );
    }

    /** Las opciones de antes: entorno mínimo heredado y el perfil como carpeta de trabajo. */
    const antes = (c: { perfil: string; origen: NodeJS.ProcessEnv }) => ({
      cwd: c.perfil,
      env: entornoMinimo(c.origen, { TEMP: c.perfil, TMP: c.perfil }),
    });
    const capas = () => {
      const resultado = capasDeBusquedaWindows(process.env.SystemRoot);
      if (!resultado) throw new Error('SystemRoot de este equipo sin la forma esperada');
      return resultado;
    };
    /** El PATH de un entorno, reemplazado (un solo PATH). */
    const conPath = (env: Record<string, string>, valor: string) => ({
      ...Object.fromEntries(Object.entries(env).filter(([n]) => n.toUpperCase() !== 'PATH')),
      PATH: valor,
    });

    it.each<Falso>(['perfil/cmd', 'perfil/taskkill', 'usuario/taskkill', 'usuario/cmd'])(
      'control: con las opciones de antes, el falso de %s se ejecuta',
      (lugar) => {
        expect(probar([lugar], antes)).toEqual([lugar]);
      },
      90_000,
    );

    it('ComSpec, sola: el cmd.exe ya no se busca (ni en la carpeta de trabajo ni en el PATH)', () => {
      expect(
        probar(['perfil/cmd', 'usuario/cmd'], (c) => {
          const { cwd, env } = antes(c);
          return { cwd, env: { ...env, ComSpec: capas().ComSpec } };
        }),
      ).toEqual([]);
    }, 90_000);

    it('NoDefaultCurrentDirectoryInExePath, sola: nada se busca en la carpeta de trabajo', () => {
      expect(
        probar(['perfil/cmd', 'perfil/taskkill'], (c) => {
          const { cwd, env } = antes(c);
          return { cwd, env: { ...env, NoDefaultCurrentDirectoryInExePath: '1' } };
        }),
      ).toEqual([]);
    }, 90_000);

    it('la carpeta de trabajo en la instalación, sola: lo puesto en el perfil no se encuentra', () => {
      expect(
        probar(['perfil/cmd', 'perfil/taskkill'], (c) => ({
          cwd: c.instalacion,
          env: antes(c).env,
        })),
      ).toEqual([]);
    }, 90_000);

    it('el PATH fijo, solo: lo puesto en una carpeta del usuario en el PATH no se encuentra', () => {
      expect(
        probar(['usuario/cmd', 'usuario/taskkill'], (c) => {
          const { cwd, env } = antes(c);
          return { cwd, env: conPath(env, capas().PATH) };
        }),
      ).toEqual([]);
    }, 90_000);

    it('con las opciones reales del runner, ninguna marca, aunque la carpeta de trabajo fuera escribible', () => {
      expect(
        probar(
          [
            'perfil/cmd',
            'perfil/taskkill',
            'trabajo/cmd',
            'trabajo/taskkill',
            'usuario/cmd',
            'usuario/taskkill',
          ],
          (c) => {
            const { cwd, env } = opcionesDelRunner({
              perfil: c.perfil,
              // Como si la instalación estuviera en «trabajo», donde acá sí se puede escribir.
              ejecutable: path.join(c.trabajo, 'QAtlas.exe'),
              origen: c.origen,
              plataforma: 'win32',
              rutaNavegadores: undefined,
            });
            return { cwd, env };
          },
        ),
      ).toEqual([]);
    }, 90_000);

    it('control: si Chromium no sale de la copia, el apoyo no lanza nada', () => {
      const configuracion = path.join(base, 'sin-copia.json');
      writeFileSync(configuracion, JSON.stringify({ cwd: base, env: {}, navegadores }));
      const env: NodeJS.ProcessEnv = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
      delete env.PLAYWRIGHT_BROWSERS_PATH;
      const resultado = spawnSync(electron, [APOYO, configuracion], {
        env,
        encoding: 'utf8',
        timeout: 60_000,
        windowsHide: true,
      });
      expect(resultado.status).toBe(3);
      expect(resultado.stderr).toContain('el navegador no sale de la copia');
      expect(resultado.stdout).not.toContain('navegador abierto');
    }, 90_000);

    // Último del bloque: los de arriba ya forzaron cada taskkill. Control: inventario-carpeta.test.ts.
    it('la carpeta del navegador queda igual después de los taskkill (ningún log ni archivo nuevo)', async () => {
      expect(diferencias(inventarioAntes, await inventarioDeCarpeta(navegador))).toEqual({
        nuevos: [],
        faltan: [],
        cambiados: [],
      });
      const logs = logsDeChromium(navegadores);
      if (logs.length > 0)
        console.log(`[navegador] Chromium dejó en la copia (ADR 018): ${logs.join(', ')}`);
      // Control de que se miró algo: el inventario tiene el ejecutable.
      expect(inventarioAntes.has('chrome-win64/chrome.exe')).toBe(true);
    }, 120_000);
  },
);

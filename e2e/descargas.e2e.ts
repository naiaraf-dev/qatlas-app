/**
 * Un sitio no puede hacer que el navegador de pruebas guarde un archivo: cada contexto del runner tiene
 * `acceptDownloads: false` (Chromium lo rechaza con «deny»). La zona `/descargas/` del sandbox ofrece un `.exe`
 * inofensivo, de contenido único, por un link con `download`, por una respuesta adjunta y por un clic que la
 * página dispara sola.
 *
 * - **El escaneo real**, desde la app (el runner en su `utilityProcess`): mientras corre se mira el perfil una
 *   y otra vez, y al terminar, la carpeta de datos, el temporal del sistema y Descargas. No puede haber ni el
 *   archivo ni uno a medio bajar.
 * - **La ventana del login asistido** (`abrirNavegadorVisible`, el contexto persistente): una persona hace clic
 *   en los dos links; lo mismo.
 *
 * El testigo es obligatorio en los dos: el sandbox anota cada vez que Chromium pidió el `.exe` (lo pide aunque
 * después no lo guarde). Si no lo pidió, «no se pudo comprobar»: «no quedó nada» podría ser porque nunca se
 * intentó. Los controles: la misma zona, con descargas permitidas (en un `launch` y en un contexto
 * persistente), deja el archivo donde Playwright guarda las descargas, y la búsqueda lo encuentra.
 */
import { readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import { chromium, type Download } from 'playwright-core';
import {
  HOST_SITIO,
  iniciarSandbox,
  MAPA_DE_HOSTS,
  NOMBRE_DESCARGA,
  type SandboxActivo,
} from '../apps/sandbox-site/src/servidor.mjs';
import { abrirNavegadorVisible, opcionesChromium } from '../packages/runner/src/motor/motor';
import { iniciarProxy } from '../packages/runner/src/red/proxy';
import { vigilarEntorno } from './entorno';
import { lanzarApp } from './lanzar';
import { vigilarProcesos } from './procesos';
import { crearCarpetaDePrueba } from './carpeta-de-prueba';
import { cerrarTodo } from './cerrar';

const CONTRASENA = 'tigre-morado-bajo-la-lluvia-73';
const CREDENCIAL_PROXY = { usuario: 'ejecucion', clave: 'clave-de-prueba-de-un-solo-uso' };
const DESCARGAS_DEL_USUARIO = path.join(os.homedir(), 'Downloads');

let sitio: SandboxActivo;
let carpeta: string;
let app: ElectronApplication;
let page: Page;
/**
 * Dónde guarda Playwright las descargas permitidas de este proceso. En el runner de la app es su temporal (el
 * perfil); dentro de un test de Playwright es su carpeta de artefactos, no el temporal del sistema. Lo averigua
 * el primer control, por la descarga real, y desde ahí se busca también.
 */
let artefactos = '';

test.describe.configure({ mode: 'serial', timeout: 180_000 });
vigilarEntorno(test);

/**
 * Lo que dejó una descarga debajo de `raiz`, modificado desde `desde`: el archivo con el contenido exacto,
 * uno con el nombre sugerido o uno a medio bajar (`.crdownload`). Con `soloNuevasArriba`, del primer nivel
 * solo recorre lo modificado desde `desde` (para el temporal del sistema, que puede ser enorme: Playwright y
 * Chromium crean ahí carpetas nuevas). Ignora lo que no se puede leer.
 */
function rastros(raiz: string, desde: number, { soloNuevasArriba = false } = {}): string[] {
  const contenido = sitio.descargas.contenido;
  const hallados: string[] = [];
  const recorrer = (actual: string, nivel: number) => {
    let nombres: string[];
    try {
      nombres = readdirSync(actual);
    } catch {
      return;
    }
    for (const nombre of nombres) {
      const ruta = path.join(actual, nombre);
      try {
        const datos = statSync(ruta);
        if (soloNuevasArriba && nivel === 0 && datos.mtimeMs < desde - 1000) continue;
        if (datos.isDirectory()) {
          recorrer(ruta, nivel + 1);
          continue;
        }
        if (datos.mtimeMs < desde - 1000) continue;
        if (
          nombre === NOMBRE_DESCARGA ||
          nombre.endsWith('.crdownload') ||
          (datos.size === contenido.length && readFileSync(ruta).equals(contenido))
        ) {
          hallados.push(path.relative(raiz, ruta));
        }
      } catch {
        // Borrado o bloqueado mientras se miraba.
      }
    }
  };
  recorrer(raiz, 0);
  return hallados;
}

/** Los cuatro lugares donde podría quedar algo. Sin la carpeta de artefactos, no se pudo comprobar. */
function enTodosLados(datos: string, desde: number) {
  if (!artefactos)
    throw new Error('No se pudo comprobar: el control no encontró dónde van las descargas');
  return {
    datos: rastros(datos, desde),
    temporal: rastros(os.tmpdir(), desde, { soloNuevasArriba: true }),
    descargas: rastros(DESCARGAS_DEL_USUARIO, desde, { soloNuevasArriba: true }),
    artefactos: rastros(artefactos, desde, { soloNuevasArriba: true }),
  };
}

/** El testigo: si Chromium no pidió el `.exe`, la prueba no prueba nada. */
function exigirTestigo(antes: number): void {
  const pedidos = sitio.descargas.registro.pedidos.slice(antes);
  if (!pedidos.includes('archivo.exe')) {
    throw new Error('No se pudo comprobar: Chromium no pidió el .exe (testigo del sandbox)');
  }
}

const resolver = (host: string) => {
  const ip = MAPA_DE_HOSTS[host];
  return ip ? Promise.resolve([ip]) : Promise.reject(new Error('ENOTFOUND'));
};

const titulo = (nombre: string) => page.getByRole('heading', { name: nombre, level: 1 });
const entrada = (etiqueta: string) =>
  page.getByLabel(etiqueta, { exact: true }).and(page.locator('input, textarea'));
const boton = (nombre: string) => page.getByRole('button', { name: nombre, exact: true });
const ejecucion = () =>
  page.getByRole('list', { name: 'Ejecuciones del proyecto' }).locator(':scope > li').first();

test.beforeAll(async () => {
  sitio = await iniciarSandbox({ puerto: 0 });
});

// Cada paso se intenta aunque falle otro; lo que no se creó se saltea (cerrar.ts).
test.afterAll(async () => {
  await cerrarTodo([
    [app, () => app.close()],
    [sitio, () => sitio.cerrar()],
    [
      carpeta,
      () => {
        rmSync(carpeta, { recursive: true, force: true, maxRetries: 5 });
      },
    ],
  ]);
});

test(
  'control: con descargas permitidas, la página deja el .exe y la búsqueda lo encuentra',
  { tag: ['@seguridad', '@lento'] },
  async () => {
    const desde = Date.now();
    const antes = sitio.descargas.registro.pedidos.length;
    const navegador = await chromium.launch(opcionesChromium({ headless: true }));
    try {
      const contexto = await navegador.newContext({ acceptDownloads: true });
      const pagina = await contexto.newPage();
      const descarga = pagina.waitForEvent('download', { timeout: 30_000 });
      await pagina.goto(`${sitio.url}/descargas/`);
      // Señal: terminó de guardarse. Su carpeta es la de los artefactos de este proceso.
      const guardado = await (await descarga).path();
      artefactos = path.dirname(path.dirname(guardado));
      exigirTestigo(antes);
      expect(rastros(artefactos, desde, { soloNuevasArriba: true })).toEqual([
        path.relative(artefactos, guardado),
      ]);
      await contexto.close();
    } finally {
      await navegador.close();
    }
    // Playwright lo borra al cerrar: no queda para confundir a lo que sigue.
    expect(enTodosLados(os.tmpdir(), desde)).toEqual({
      datos: [],
      temporal: [],
      descargas: [],
      artefactos: [],
    });
  },
);

test(
  'un escaneo de la app no guarda el .exe en ningún lado, aunque Chromium lo pidió',
  { tag: ['@seguridad', '@lento'] },
  async () => {
    carpeta = crearCarpetaDePrueba();
    ({ app, page } = await lanzarApp(electron, carpeta));
    await entrada('Contraseña maestra').fill(CONTRASENA);
    await entrada('Repetí la contraseña').fill(CONTRASENA);
    await page.getByRole('checkbox', { name: /no hay recuperación/ }).check();
    await boton('Crear bóveda').click();
    await expect(titulo('Te damos la bienvenida a QAtlas')).toBeVisible();
    await page.getByRole('navigation', { name: 'Principal' }).getByText('Proyectos').click();
    await boton('Crear proyecto').click();
    await entrada('Nombre').fill('Descargas');
    await entrada('URL base').fill(`${sitio.url}/descargas/`);
    await boton('Siguiente').click();
    await boton('Siguiente').click();
    await entrada('Profundidad').fill('1');
    await entrada('Timeout por página (segundos)').fill('10');
    await boton('Siguiente').click();
    await page.getByRole('checkbox', { name: 'Acepto esta declaración' }).check();
    await boton('Crear proyecto').click();
    await expect(titulo('Descargas')).toBeVisible();

    const desde = Date.now();
    const antes = sitio.descargas.registro.pedidos.length;
    const perfiles = path.join(carpeta, 'QAtlas', 'perfiles');
    const vistoMientras = new Set<string>();
    const mirar = setInterval(() => {
      for (const r of rastros(perfiles, desde)) vistoMientras.add(r);
    }, 100);
    try {
      await boton('Lanzar ejecución').click();
      await expect(ejecucion()).toContainText(/Ejecución: (Finalizada|Fallida)/, {
        timeout: 150_000,
      });
    } finally {
      clearInterval(mirar);
    }
    exigirTestigo(antes);
    expect([...vistoMientras]).toEqual([]);
    expect(enTodosLados(carpeta, desde)).toEqual({
      datos: [],
      temporal: [],
      descargas: [],
      artefactos: [],
    });
  },
);

test(
  'control: un contexto persistente con descargas permitidas guarda el .exe',
  { tag: ['@seguridad', '@lento'] },
  async () => {
    const desde = Date.now();
    const antes = sitio.descargas.registro.pedidos.length;
    const perfil = crearCarpetaDePrueba();
    try {
      const contexto = await chromium.launchPersistentContext(perfil, {
        ...opcionesChromium({ headless: false }),
        acceptDownloads: true,
      });
      try {
        const pagina = contexto.pages()[0] ?? (await contexto.newPage());
        const descarga = pagina.waitForEvent('download', { timeout: 30_000 });
        await pagina.goto(`${sitio.url}/descargas/`);
        const guardado = await (await descarga).path();
        exigirTestigo(antes);
        // También en la carpeta de artefactos: la búsqueda de la ventana del asistido mira ahí.
        expect(path.relative(artefactos, guardado).startsWith('..')).toBe(false);
        expect(enTodosLados(perfil, desde).artefactos).toEqual([
          path.relative(artefactos, guardado),
        ]);
      } finally {
        await contexto.close();
      }
    } finally {
      rmSync(perfil, { recursive: true, force: true, maxRetries: 3 });
    }
  },
);

test(
  'la ventana del login asistido no guarda el .exe aunque la persona haga clic',
  { tag: ['@seguridad', '@lento'] },
  async () => {
    const origen = `http://${HOST_SITIO}:${String(sitio.puerto)}`;
    const proxy = await iniciarProxy({
      politica: {
        urlBase: `${origen}/descargas/`,
        dominios: [HOST_SITIO],
        sistemaInterno: false,
        puertosLocales: [],
      },
      credencial: CREDENCIAL_PROXY,
      alRegistrar: () => undefined,
      resolver,
    });
    const carpetaVentana = crearCarpetaDePrueba();
    try {
      const desde = Date.now();
      const antes = sitio.descargas.registro.pedidos.length;
      const visible = await abrirNavegadorVisible(
        { servidor: `http://127.0.0.1:${String(proxy.puerto)}`, ...CREDENCIAL_PROXY },
        carpetaVentana,
      );
      const vistoMientras = new Set<string>();
      let fallas: (string | null)[] = [];
      try {
        const pagina = visible.contexto.pages()[0] ?? (await visible.contexto.newPage());
        const intentos: Download[] = [];
        pagina.on('download', (d) => intentos.push(d));
        await pagina.goto(`${origen}/descargas/`);
        await pagina.click('#con-download');
        await pagina.click('#adjunto');
        // Señal: Playwright vio los tres intentos (el automático y los dos clics), y cada uno terminó.
        await expect.poll(() => intentos.length, { timeout: 30_000 }).toBeGreaterThanOrEqual(3);
        fallas = await Promise.all(intentos.map((d) => d.failure()));
        // Con la ventana abierta: Playwright borra lo descargado al cerrarla.
        const mientras = enTodosLados(carpetaVentana, desde);
        for (const [lugar, hallados] of Object.entries(mientras))
          for (const r of hallados) vistoMientras.add(`${lugar}: ${r}`);
      } finally {
        await visible.cerrar();
      }
      exigirTestigo(antes);
      expect(sitio.descargas.registro.pedidos.slice(antes)).toContain('adjunto');
      expect([...vistoMientras]).toEqual([]);
      // Cada intento, cancelado por Chromium (con descargas permitidas, failure() da null).
      expect(fallas.length).toBeGreaterThanOrEqual(3);
      expect(fallas.filter((f) => f === null)).toEqual([]);
      expect(enTodosLados(carpetaVentana, desde)).toEqual({
        datos: [],
        temporal: [],
        descargas: [],
        artefactos: [],
      });
    } finally {
      await proxy.cerrar();
      rmSync(carpetaVentana, { recursive: true, force: true, maxRetries: 3 });
    }
  },
);

// Último: corre después de los afterAll del archivo (e2e/procesos.ts).
vigilarProcesos(test, import.meta.filename);

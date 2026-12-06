/**
 * El reporte de ejecución en la app real (EXP-04, ADR 049), con el escáner y el sandbox:
 *
 * 1. HTML: se exporta desde la página Reportes y se abre en un Chromium **sin red**. No hace ningún pedido
 *    fuera del archivo mismo, no viola su CSP, usa las fuentes incrustadas, sus gráficos son accesibles, las
 *    anclas funcionan y sigue el modo oscuro. Control: un HTML igual con una imagen de afuera sí la pide.
 * 2. PDF: sin software de origen, fechas ni título, y solo con las fuentes empaquetadas (TS-14).
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import { chromium, type Browser } from 'playwright-core';
import { iniciarSandbox, type SandboxActivo } from '../apps/sandbox-site/src/servidor.mjs';
import { PALETA_OSCURA } from '../apps/desktop/src/main/reportes/paleta';
import { problemasDeMetadatos } from '../apps/desktop/src/main/reportes/pdf-limpieza';
import { fuentesDelPdf } from '../apps/desktop/src/main/reportes/plantillas';
import { opcionesChromium } from '../packages/runner/src/motor/opciones-chromium';
import { elegirOpcion } from './controles';
import { vigilarEntorno } from './entorno';
import { crearBoveda } from './interfaz';
import { lanzarApp } from './lanzar';
import { vigilarProcesos } from './procesos';
import { proyectoEscaneado } from './proyecto-escaneado';
import { crearCarpetaDePrueba } from './carpeta-de-prueba';
import { cerrarTodo } from './cerrar';

let carpeta: string;
let app: ElectronApplication;
let page: Page;
let registro: string[] = [];
let sitio: SandboxActivo;
let navegador: Browser;

test.describe.configure({ mode: 'serial', timeout: 240_000 });
vigilarEntorno(test);

const boton = (nombre: string) => page.getByRole('button', { name: nombre, exact: true });
const estado = (texto: string | RegExp) => page.getByRole('status').filter({ hasText: texto });
const salida = (nombre: string) => path.join(carpeta, 'salida', nombre);

async function simularDestino(ruta: string): Promise<void> {
  await app.evaluate(({ dialog }, destino) => {
    dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath: destino });
    dialog.showMessageBox = () => Promise.resolve({ response: 1, checkboxChecked: false });
  }, ruta);
}

/** Exporta el reporte de la ejecución elegida (la única) desde la página Reportes. */
async function exportar(formato: 'HTML de un solo archivo' | 'PDF', archivo: string) {
  await page
    .getByRole('navigation', { name: 'Principal' })
    .getByText('Reportes', { exact: true })
    .click();
  await elegirOpcion(page, 'Formato del reporte de ejecución', formato);
  await boton('Ver qué incluye').click();
  const vista = page.getByRole('region', { name: 'Qué incluye el reporte de ejecución' });
  await expect(vista.getByText('Este archivo no está cifrado.')).toBeVisible();
  await expect(vista.getByText(/No incluye el detalle de cada aparición/)).toBeVisible();
  const confirmar = page.getByRole('checkbox', {
    name: 'Revisé lo redactado y quiero exportar igual',
  });
  if (await confirmar.isVisible()) await confirmar.check();
  await simularDestino(salida(archivo));
  await boton('Exportar el reporte de ejecución…').click();
  await expect(estado(/Se exportó el reporte de ejecución/)).toBeVisible({ timeout: 60_000 });
}

/** Abre un HTML local en un Chromium sin red, y devuelve qué pidió y qué dijo la consola. */
async function abrirSinRed(archivo: string, oscuro = false) {
  const contexto = await navegador.newContext({
    offline: true,
    serviceWorkers: 'block',
    colorScheme: oscuro ? 'dark' : 'light',
  });
  const pagina = await contexto.newPage();
  const pedidos: string[] = [];
  const consola: string[] = [];
  pagina.on('request', (pedido) => pedidos.push(pedido.url()));
  pagina.on('console', (mensaje) => consola.push(mensaje.text()));
  const url = pathToFileURL(archivo).href;
  await pagina.goto(url, { waitUntil: 'load', timeout: 30_000 });
  await pagina.evaluate(() => document.fonts.ready.then(() => undefined));
  return { contexto, pagina, pedidos, consola, url };
}

test.beforeAll(async () => {
  sitio = await iniciarSandbox({ puerto: 0 });
  carpeta = crearCarpetaDePrueba();
  mkdirSync(path.join(carpeta, 'salida'));
  ({ app, page, diagnostico: registro } = await lanzarApp(electron, carpeta));
  await crearBoveda(page);
  await proyectoEscaneado(page, {
    registro,
    nombre: 'Ejecución',
    urlBase: `${sitio.url}/evidencias/`,
  });
  navegador = await chromium.launch(opcionesChromium());
});

// Cada paso se intenta aunque falle otro; lo que el beforeAll no creó se saltea (cerrar.ts).
test.afterAll(async () => {
  await cerrarTodo([
    [navegador, () => navegador.close()],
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
  'HTML: se abre sin red y no pide nada; fuentes incrustadas, gráficos accesibles, anclas y modo oscuro',
  { tag: ['@seguridad', '@lento'] },
  async () => {
    await exportar('HTML de un solo archivo', 'reporte.html');
    const archivo = salida('reporte.html');

    // Control: el mismo documento con una imagen de afuera sí la pide, así que el registro funciona.
    const control = salida('control.html');
    writeFileSync(
      control,
      readFileSync(archivo, 'utf8')
        .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '')
        .replace('<body>', '<body><img alt="" src="https://example.test/afuera.png">'),
    );
    const conImagen = await abrirSinRed(control);
    expect(conImagen.pedidos).toContain('https://example.test/afuera.png');
    await conImagen.contexto.close();

    const { contexto, pagina, pedidos, consola, url } = await abrirSinRed(archivo);
    try {
      expect(pedidos).toEqual([url]);
      expect(consola.filter((m) => /Content Security Policy|Refused/i.test(m))).toEqual([]);
      expect(await pagina.locator('script').count()).toBe(0);
      // Las fuentes incrustadas se cargaron: no cayó en una del sistema por falta de red.
      expect(await pagina.evaluate(() => document.fonts.check('16px "QAtlas Inter"'))).toBe(true);
      // Gráficos: cada uno con su título y su tabla equivalente.
      const graficos = pagina.getByRole('img', { name: /Hallazgos por severidad/ });
      await expect(graficos).toHaveCount(1);
      expect(await pagina.locator('svg[role="img"] > title').count()).toBeGreaterThanOrEqual(4);
      expect(await pagina.locator('details.datos table').count()).toBeGreaterThanOrEqual(4);
      // Interactivo sin JavaScript: un ancla y un <details>.
      await pagina.getByRole('link', { name: 'Páginas' }).click();
      await expect(pagina).toHaveURL(/#paginas$/);
      const paginas = pagina.locator('#paginas details');
      await paginas.locator('summary').click();
      await expect(paginas).toHaveAttribute('open', '');
      expect(pedidos).toEqual([url]);
    } finally {
      await contexto.close();
    }

    const oscuro = await abrirSinRed(archivo, true);
    try {
      const fondo = await oscuro.pagina.evaluate(
        () => getComputedStyle(document.body).backgroundColor,
      );
      const [r, g, b] = [1, 3, 5].map((i) =>
        Number.parseInt(PALETA_OSCURA.fondo.slice(i, i + 2), 16),
      );
      expect(fondo).toBe(`rgb(${String(r)}, ${String(g)}, ${String(b)})`);
    } finally {
      await oscuro.contexto.close();
    }
  },
);

test(
  'PDF: sin software de origen, fechas ni título, y solo con las fuentes empaquetadas (TS-14)',
  { tag: ['@seguridad', '@lento'] },
  async () => {
    await exportar('PDF', 'reporte.pdf');
    const pdf = readFileSync(salida('reporte.pdf'));
    expect(pdf.toString('latin1').startsWith('%PDF-')).toBe(true);
    expect(problemasDeMetadatos(pdf)).toEqual([]);
    expect(pdf.toString('latin1')).not.toMatch(/Skia|Chromium|Electron/);
    const fuentes = fuentesDelPdf(pdf);
    expect(fuentes.length).toBeGreaterThan(0);
    for (const fuente of fuentes) expect(fuente).toMatch(/^(QAtlas|Inter|JetBrains)/);
  },
);

// Último: corre después de los afterAll del archivo (e2e/procesos.ts).
vigilarProcesos(test, import.meta.filename);

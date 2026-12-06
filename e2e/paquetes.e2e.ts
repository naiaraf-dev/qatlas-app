/**
 * El paquete cifrado y el PDF de verdad, en la app real (ADR 050), con el escáner y el sandbox:
 *
 * 1. Exportar un paquete desde la interfaz: la contraseña aparece solo en el diálogo del proceso principal
 *    (el test lo simula y la lee de ahí); nunca en la interfaz. El archivo no tiene nada en claro.
 * 2. Importarlo: un proyecto nuevo de solo lectura, todo como texto, sin links, con su evidencia.
 * 3. Una contraseña equivocada: se rechaza, y no se crea nada.
 * 4. Un paquete que agota la memoria (imágenes enormes y casi vacías, que pesan poco comprimidas): el
 *    proceso aislado real se corta por memoria, y no se crea nada.
 * 5. TS-01 sobre el PDF de verdad: sus páginas se dibujan con el visor de PDF (solo en una ventana de este
 *    test, ADR 050) y se leen con OCR, con el testigo. Control: un PDF con el canario a la vista sí lo muestra.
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
import type { QatlasApi } from '@qatlas/shared';
import { chromium } from 'playwright-core';
import { codificarPng } from '../packages/importers/src/formatos/png';
import { CABECERA_VIDEO, registroFotograma } from '../packages/importers/src/formatos/video';
import { opcionesChromium } from '../packages/runner/src/motor/opciones-chromium';
import { iniciarSandbox, type SandboxActivo } from '../apps/sandbox-site/src/servidor.mjs';
import { TESTIGO_OCR } from '../apps/sandbox-site/src/testigo.mjs';
import { generarContrasenaPaquete } from '@qatlas/crypto';
import { cifrarPaquete } from '../apps/desktop/src/main/paquetes/escribir';
import { escribirZip } from '../apps/desktop/src/main/reportes/zip';
import { elegirOpcion } from './controles';
import { vigilarEntorno } from './entorno';
import { crearBoveda } from './interfaz';
import { lanzarApp } from './lanzar';
import { contiene, crearOcr, esperarSinSecretos, uniformes } from './ocr';
import { vigilarProcesos } from './procesos';
import { proyectoEscaneado } from './proyecto-escaneado';
import { crearCarpetaDePrueba } from './carpeta-de-prueba';
import { cerrarTodo } from './cerrar';

let carpeta: string;
let app: ElectronApplication;
let page: Page;
let registro: string[] = [];
let sitio: SandboxActivo;

// Inventado y armado por partes: el secreto de una credencial del proyecto (TS-01).
const CANARIO = ['canario', 'paquete', '3Fh8', 'Qw27', 'Zt55'].join('-');

test.describe.configure({ mode: 'serial', timeout: 300_000 });
vigilarEntorno(test);

const titulo = (nombre: string) => page.getByRole('heading', { name: nombre, level: 1 });
const boton = (nombre: string) => page.getByRole('button', { name: nombre, exact: true });
const estado = (texto: string | RegExp) => page.getByRole('status').filter({ hasText: texto });
const salida = (nombre: string) => path.join(carpeta, 'salida', nombre);
const nav = () => page.getByRole('navigation', { name: 'Principal' });

/**
 * Los diálogos nativos, simulados en el proceso principal: el destino o el archivo elegido, y cada mensaje
 * que se mostró (de ahí sale la contraseña, como la vería la persona).
 */
async function simularDialogos(ruta: string): Promise<void> {
  await app.evaluate(({ dialog }, destino) => {
    const registro = globalThis as unknown as { mensajesDeDialogo: string[] };
    registro.mensajesDeDialogo = [];
    dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath: destino });
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [destino] });
    dialog.showMessageBox = (...argumentos: unknown[]) => {
      const opciones = argumentos.at(-1) as { message?: string };
      registro.mensajesDeDialogo.push(opciones.message ?? '');
      // «Ya la anoté» en el de la contraseña; «Guardar igual» en el de la carpeta sincronizada.
      return Promise.resolve({ response: 1, checkboxChecked: false });
    };
  }, ruta);
}

const mensajesDeDialogo = () =>
  app.evaluate(() => (globalThis as unknown as { mensajesDeDialogo: string[] }).mensajesDeDialogo);

const proyectosRecibidos = () =>
  page.evaluate(async () => {
    const { qatlas } = window as unknown as { qatlas: QatlasApi };
    const res = await qatlas.proyectos.listar();
    return res.ok ? res.data.filter((p) => p.nombre.startsWith('Paquete recibido')).length : -1;
  });

async function abrirReporte(): Promise<void> {
  await nav().getByText('Reportes', { exact: true }).click();
  await expect(titulo('Reportes')).toBeVisible();
  await page
    .getByRole('list', { name: 'Reportes de bug' })
    .getByRole('listitem')
    .filter({ hasNotText: 'Recibido en un paquete' })
    .getByRole('button', { name: /^Abrir «/ })
    .first()
    .click();
  await expect(titulo('Reporte de bug')).toBeVisible();
}

async function importar(contrasena: string, archivo: string): Promise<void> {
  await nav().getByText('Reportes', { exact: true }).click();
  await expect(titulo('Reportes')).toBeVisible();
  await simularDialogos(archivo);
  await page.getByLabel('Contraseña del paquete', { exact: true }).fill(contrasena);
  await boton('Elegir el paquete e importar…').click();
}

test.beforeAll(async () => {
  sitio = await iniciarSandbox({ puerto: 0 });
  carpeta = crearCarpetaDePrueba();
  mkdirSync(path.join(carpeta, 'salida'));
  ({ app, page, diagnostico: registro } = await lanzarApp(electron, carpeta));
  await crearBoveda(page);
  const { proyectoId } = await proyectoEscaneado(page, {
    registro,
    nombre: 'Paquetes',
    urlBase: `${sitio.url}/evidencias/`,
    secreto: CANARIO,
    urlLogin: `${sitio.url}/login`,
  });
  // El reporte, por la API: el recorrido por la interfaz ya lo cubre reportes.e2e.ts.
  await page.evaluate(async (id) => {
    const { qatlas } = window as unknown as { qatlas: QatlasApi };
    const hallazgos = await qatlas.hallazgos.listar({
      proyectoId: id,
      estados: [],
      severidades: [],
      tipos: [],
      soloRegresiones: false,
      incluirDescartados: false,
      soloSinCobertura: false,
    });
    const deLaFicha = hallazgos.ok
      ? hallazgos.data.find((h) => h.url.includes('/evidencias/ficha'))
      : undefined;
    if (!deLaFicha) throw new Error('sin hallazgo de la ficha');
    const creado = await qatlas.reportes.crear({ hallazgoIds: [deLaFicha.id] });
    if (!creado.ok || creado.data.resultado !== 'creado') throw new Error('no se creó');
  }, proyectoId);
});

// Cada paso se intenta aunque falle otro; lo que el beforeAll no creó se saltea (cerrar.ts).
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

let contrasena = '';

test(
  'exportar: cifrado, con el video; la contraseña solo en el diálogo del proceso principal',
  { tag: ['@seguridad', '@lento'] },
  async () => {
    await abrirReporte();
    await elegirOpcion(page, 'Formato', 'Paquete cifrado (.qatlas-paquete), con toda la evidencia');
    // El video no va por defecto (EXP-02); en el paquete se puede elegir.
    const video = page.getByRole('checkbox', { name: /^Video \(/ }).first();
    await expect(video).not.toBeChecked();
    await video.check();
    await boton('Ver exactamente qué sale').click();
    const vista = page.getByRole('region', { name: 'Vista previa del paquete' });
    await expect(vista.getByText('El paquete va cifrado.')).toBeVisible();
    await expect(vista.getByText(/Incluye video: no se puede redactar/)).toBeVisible();
    const confirmar = page.getByRole('checkbox', {
      name: 'Revisé las redacciones y las alertas, y quiero exportar igual',
    });
    if (await confirmar.isVisible()) await confirmar.check();
    await simularDialogos(salida('reporte.qatlas-paquete'));
    await boton('Exportar el paquete…').click();
    await expect(estado(/Se exportó el reporte/)).toBeVisible({ timeout: 60_000 });

    const mensajes = await mensajesDeDialogo();
    const conContrasena = mensajes.find((m) => m.startsWith('Contraseña del paquete'));
    contrasena = /([A-Z2-7]{4}-){6}[A-Z2-7]{2}/.exec(conContrasena ?? '')?.[0] ?? '';
    expect(contrasena).not.toBe('');
    // La interfaz nunca la tuvo.
    expect(await page.content()).not.toContain(contrasena);
    const paquete = readFileSync(salida('reporte.qatlas-paquete'));
    const texto = paquete.toString('latin1');
    expect(texto.startsWith('QATP')).toBe(true);
    for (const enClaro of [
      CANARIO,
      contrasena,
      'manifest.json',
      'IHDR',
      'QVID',
      '/evidencias/ficha',
    ]) {
      expect(texto, enClaro).not.toContain(enClaro);
    }
  },
);

test(
  'importar: proyecto nuevo de solo lectura, todo como texto y sin links, con su evidencia',
  { tag: ['@seguridad', '@lento'] },
  async () => {
    test.skip(!contrasena, 'necesita el paquete del test anterior');
    await importar(contrasena, salida('reporte.qatlas-paquete'));
    await expect(titulo('Reporte recibido')).toBeVisible({ timeout: 60_000 });
    const main = page.getByRole('main');
    // Nada recibido se vuelve un link: las URLs del sitio son texto.
    await expect(main.locator('a[href]')).toHaveCount(0);
    await expect(main.getByText(/\/evidencias\/ficha/).first()).toBeVisible();
    // Su captura, en un canvas: como cualquier evidencia.
    const captura = main.getByRole('img', { name: /Captura/ }).first();
    await expect
      .poll(() => captura.evaluate((c: HTMLCanvasElement) => c.width))
      .toBeGreaterThan(300);
    // Nada para editar (el deslizador del video es un control del visor, no un campo).
    await expect(main.getByRole('textbox')).toHaveCount(0);
    expect(await proyectosRecibidos()).toBe(1);
    expect(await page.content()).not.toContain(CANARIO);
  },
);

test(
  'una contraseña equivocada: se rechaza y no se crea nada',
  { tag: ['@seguridad', '@lento'] },
  async () => {
    test.skip(!contrasena, 'necesita el paquete del primer test');
    const antes = await proyectosRecibidos();
    const otra = contrasena.startsWith('A') ? `B${contrasena.slice(1)}` : `A${contrasena.slice(1)}`;
    await importar(otra, salida('reporte.qatlas-paquete'));
    await expect(estado(/La contraseña no es la de este paquete/)).toBeVisible({ timeout: 60_000 });
    expect(await proyectosRecibidos()).toBe(antes);
  },
);

test(
  'un paquete que agota la memoria: el proceso aislado se corta y no se crea nada',
  { tag: ['@seguridad', '@lento'] },
  async () => {
    const antes = await proyectosRecibidos();
    // Imágenes de 64 megapíxeles (el máximo que se decodifica): una fila de cada 32 con bytes al azar,
    // para que el ZIP no las vuelva a comprimir (eso lo frena antes el límite de «bomba ZIP»), y el resto
    // vacías. Comprimidas pesan unos 8 MB; decodificadas, cientos de MB cada una.
    const lado = 8000;
    const pixeles = new Uint8Array(lado * lado * 4);
    for (let fila = 0; fila < lado; fila += 32) {
      crypto.getRandomValues(pixeles.subarray(fila * lado * 4, fila * lado * 4 + 65_536));
      crypto.getRandomValues(pixeles.subarray(fila * lado * 4 + 65_536, (fila + 1) * lado * 4));
    }
    const enorme = codificarPng({ ancho: lado, alto: lado, datos: pixeles });
    const ids = Array.from({ length: 4 }, () => crypto.randomUUID());
    const manifiesto = {
      formato: 'qatlas-paquete',
      version: 1,
      reporte: {
        severidad: 'baja',
        contenido: {
          titulo: 'Imágenes enormes',
          pasos: ['Abrir https://example.test/'],
          esperado: 'x',
          obtenido: 'x',
          entorno: {
            url: 'https://example.test/',
            navegador: 'x',
            viewport: 'x',
            fecha: 'x',
            ejecucionId: 'x',
          },
        },
        hallazgos: [
          { tipo: 'error-http', severidad: 'baja', titulo: 'x', url: 'https://example.test/' },
        ],
      },
      evidencias: ids.map((id) => ({
        id,
        clase: 'captura',
        texto: null,
        secretosRedactados: 0,
        revisionPendiente: false,
        puedeTenerDatosSensibles: false,
      })),
    };
    const otraContrasena = generarContrasenaPaquete();
    const bomba = await cifrarPaquete(
      escribirZip([
        { nombre: 'manifest.json', datos: Buffer.from(JSON.stringify(manifiesto)) },
        ...ids.map((id) => ({ nombre: `evidencias/${id}.png`, datos: enorme })),
      ]),
      otraContrasena,
    );
    writeFileSync(salida('bomba.qatlas-paquete'), bomba);
    await importar(otraContrasena, salida('bomba.qatlas-paquete'));
    await expect(estado(/usó demasiada memoria y se cortó/)).toBeVisible({ timeout: 150_000 });
    expect(await proyectosRecibidos()).toBe(antes);
  },
);

/** Un paquete con un solo video, armado acá (el manifiesto mínimo). */
async function paqueteConVideo(video: Buffer, contrasenaVideo: string): Promise<Buffer> {
  const id = crypto.randomUUID();
  const manifiesto = {
    formato: 'qatlas-paquete',
    version: 1,
    reporte: {
      severidad: 'media',
      contenido: {
        titulo: 'Un video recibido',
        pasos: ['Abrir https://example.test/'],
        esperado: 'x',
        obtenido: 'x',
        entorno: {
          url: 'https://example.test/',
          navegador: 'x',
          viewport: 'x',
          fecha: 'x',
          ejecucionId: 'x',
        },
      },
      hallazgos: [
        { tipo: 'error-http', severidad: 'media', titulo: 'x', url: 'https://example.test/' },
      ],
    },
    evidencias: [
      {
        id,
        clase: 'video',
        texto: null,
        secretosRedactados: 0,
        revisionPendiente: false,
        puedeTenerDatosSensibles: true,
      },
    ],
  };
  return cifrarPaquete(
    escribirZip([
      { nombre: 'manifest.json', datos: Buffer.from(JSON.stringify(manifiesto)) },
      { nombre: `evidencias/${id}.qvideo`, datos: video },
    ]),
    contrasenaVideo,
  );
}

test(
  'un video de más de 600 fotogramas reales: queda en 600 dentro del tiempo, con el roto como hueco (control: uno chico no se reduce)',
  { tag: ['@seguridad', '@lento'] },
  async () => {
    // Fotogramas reales: capturas JPEG de 1280 × 720 con calidad 70, como las del runner.
    const navegador = await chromium.launch(opcionesChromium());
    const reales: Buffer[] = [];
    try {
      const pagina = await navegador.newPage({ viewport: { width: 1280, height: 720 } });
      for (const ruta of ['/evidencias/formulario', '/evidencias/ficha', '/', '/evidencias/']) {
        await pagina.goto(`${sitio.url}${ruta}`, { timeout: 30_000 });
        reales.push(await pagina.screenshot({ type: 'jpeg', quality: 70, timeout: 30_000 }));
      }
    } finally {
      await navegador.close();
    }
    // Firma JPEG correcta, contenido roto: el último, que siempre se conserva, queda como hueco.
    const roto = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(4000, 0x5a)]);
    const armarVideo = (cantidad: number, conRoto: boolean) =>
      Buffer.concat([
        CABECERA_VIDEO,
        ...Array.from({ length: cantidad }, (_, i) =>
          registroFotograma(i * 100, reales[i % reales.length] ?? roto),
        ),
        ...(conRoto ? [registroFotograma(cantidad * 100, roto)] : []),
      ]);

    const contrasenaGrande = generarContrasenaPaquete();
    writeFileSync(
      salida('video-grande.qatlas-paquete'),
      await paqueteConVideo(armarVideo(700, true), contrasenaGrande),
    );
    const inicio = performance.now();
    await importar(contrasenaGrande, salida('video-grande.qatlas-paquete'));
    await expect(titulo('Reporte recibido')).toBeVisible({ timeout: 150_000 });
    // Dentro del corte de 2 minutos del proceso aislado (si no, el proceso se habría cortado).
    expect(performance.now() - inicio).toBeLessThan(120_000);
    const reproductor = page
      .getByRole('main')
      .locator('figure')
      .filter({ hasText: 'Video del tramo' });
    await expect(
      reproductor.getByText(
        'Video importado reducido: se conserva 1 de cada 2 fotogramas (de 701 a 599)',
      ),
    ).toBeVisible();
    await expect(reproductor.getByText(/Se perdieron 1 fotogramas en este video/)).toBeVisible({
      timeout: 30_000,
    });

    const contrasenaChica = generarContrasenaPaquete();
    writeFileSync(
      salida('video-chico.qatlas-paquete'),
      await paqueteConVideo(armarVideo(40, false), contrasenaChica),
    );
    await importar(contrasenaChica, salida('video-chico.qatlas-paquete'));
    await expect(titulo('Reporte recibido')).toBeVisible({ timeout: 60_000 });
    const chico = page.getByRole('main').locator('figure').filter({ hasText: 'Video del tramo' });
    await expect(chico.getByRole('img', { name: /Fotograma 1 de 40/ })).toBeVisible({
      timeout: 30_000,
    });
    await expect(chico.getByText(/Video importado reducido/)).toHaveCount(0);
  },
);

/**
 * Las páginas de un PDF como imágenes, con el visor de PDF de Chromium, en una ventana de este test (la app
 * nunca usa `plugins: true`; TS-07 lo verifica). La señal de que terminó de dibujar: dos capturas iguales
 * seguidas y que no son de un solo color.
 */
async function paginasDelPdf(archivo: string, paginas: number): Promise<Buffer[]> {
  const imagenes: Buffer[] = [];
  for (let n = 1; n <= paginas; n++) {
    const url = `${pathToFileURL(archivo).href}#page=${String(n)}&toolbar=0&navpanes=0&view=FitH`;
    let anterior: Buffer | null = null;
    const estable: { png: Buffer | null } = { png: null };
    await expect
      .poll(
        async () => {
          const png = Buffer.from(
            await app.evaluate(async ({ BrowserWindow, session }, direccion) => {
              const global = globalThis as unknown as {
                ventanaPdf?: Electron.BrowserWindow;
                urlPdf?: string;
              };
              if (!global.ventanaPdf || global.ventanaPdf.isDestroyed()) {
                global.ventanaPdf = new BrowserWindow({
                  show: false,
                  width: 1000,
                  height: 1300,
                  // Una sesión propia, en memoria: la de la app deniega todo lo que no es app:// (y así
                  // tiene que seguir). Solo esta ventana del test abre el PDF.
                  webPreferences: {
                    sandbox: true,
                    contextIsolation: true,
                    plugins: true,
                    session: session.fromPartition('qatlas-prueba-visor-pdf'),
                  },
                });
              }
              if (global.urlPdf !== direccion) {
                global.urlPdf = direccion;
                await global.ventanaPdf.loadURL(direccion).catch(() => undefined);
              }
              // Antes de pintar, capturePage falla (UnknownVizError): se reintenta.
              try {
                return (await global.ventanaPdf.webContents.capturePage())
                  .toPNG()
                  .toString('base64');
              } catch {
                return '';
              }
            }, url),
            'base64',
          );
          if (png.length === 0) return false;
          const igual = anterior?.equals(png) ?? false;
          anterior = png;
          const [vacia] = await uniformes([png]);
          if (igual && !vacia) estable.png = png;
          return estable.png !== null;
        },
        { timeout: 30_000, intervals: [250] },
      )
      .toBe(true);
    if (estable.png) imagenes.push(estable.png);
  }
  await app.evaluate(() => {
    const global = globalThis as unknown as {
      ventanaPdf?: Electron.BrowserWindow;
      urlPdf?: string;
    };
    global.ventanaPdf?.destroy();
    delete global.ventanaPdf;
    delete global.urlPdf;
  });
  return imagenes;
}

const paginasDe = (pdf: Buffer): number =>
  Number(/\/Type\s*\/Pages[^>]*\/Count\s+(\d+)/.exec(pdf.toString('latin1'))?.[1] ?? '0');

test(
  'TS-01 sobre el PDF de verdad: el OCR lee el testigo y no el canario (control: a la vista, sí)',
  { tag: ['@seguridad', '@ocr', '@lento'] },
  async () => {
    // El canario escrito en el reporte, y el testigo al lado: se redacta el canario, queda el testigo.
    await abrirReporte();
    await page
      .getByLabel('Resultado obtenido', { exact: true })
      .fill(`${TESTIGO_OCR}\nSe ve la clave ${CANARIO} en pantalla.`);
    await boton('Guardar').click();
    await expect(page.getByText(/El detector tapó \d+ posibles secretos/)).toBeVisible();
    await elegirOpcion(page, 'Formato', 'PDF');
    // Sin la captura: una sola página, con el testigo en ella.
    for (const casilla of await page.getByRole('checkbox', { name: /^Captura \(/ }).all()) {
      if (await casilla.isChecked()) await casilla.uncheck();
    }
    await boton('Ver exactamente qué sale').click();
    // La señal: la vista previa, dibujada. Recién ahí se sabe si pide confirmar las alertas.
    await expect(
      page.getByRole('region', { name: 'Vista previa' }).getByText('Este archivo no está cifrado.'),
    ).toBeVisible();
    const confirmar = page.getByRole('checkbox', {
      name: 'Revisé las redacciones y las alertas, y quiero exportar igual',
    });
    if (await confirmar.isVisible()) await confirmar.check();
    await simularDialogos(salida('ts01.pdf'));
    await boton('Exportar…').click();
    await expect(estado(/Se exportó el reporte/)).toBeVisible({ timeout: 60_000 });
    const pdf = readFileSync(salida('ts01.pdf'));

    // Control: un PDF con el canario a la vista, dibujado igual, sí lo muestra.
    const control = salida('control.pdf');
    const bytesControl = await app.evaluate(
      async ({ BrowserWindow }, { canario, testigo }) => {
        const ventana = new BrowserWindow({
          show: false,
          webPreferences: { sandbox: true, javascript: false },
        });
        try {
          await ventana.loadURL(
            `data:text/html;charset=utf-8,${encodeURIComponent(`<p style="font:40px sans-serif">${testigo}</p><p style="font:40px sans-serif">${canario}</p>`)}`,
          );
          return Buffer.from(await ventana.webContents.printToPDF({})).toString('base64');
        } finally {
          ventana.destroy();
        }
      },
      { canario: CANARIO, testigo: TESTIGO_OCR },
    );
    writeFileSync(control, Buffer.from(bytesControl, 'base64'));

    const ocr = await crearOcr();
    try {
      const [imagenControl] = await paginasDelPdf(control, 1);
      const leidoControl = await ocr.leer(imagenControl ?? Buffer.alloc(0));
      expect(contiene(leidoControl, TESTIGO_OCR), 'control: el testigo').toBe(true);
      expect(contiene(leidoControl, CANARIO), 'control: el canario a la vista').toBe(true);

      const cantidad = paginasDe(pdf);
      expect(cantidad).toBeGreaterThan(0);
      const imagenes = await paginasDelPdf(salida('ts01.pdf'), cantidad);
      expect(imagenes).toHaveLength(cantidad);
      await esperarSinSecretos(ocr, imagenes, [CANARIO], 'ts01-pdf');
    } finally {
      await ocr.cerrar();
    }
  },
);

// Último: corre después de los afterAll del archivo (e2e/procesos.ts).
vigilarProcesos(test, import.meta.filename);

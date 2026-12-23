/**
 * El recorrido del GIF del README (D13). Corre en el CI (`readme-gif.yml`) sobre la copia del instalado con
 * la fuse de inspección encendida (`QATLAS_E2E_EJECUTABLE`), con el sitio de prueba y datos inventados.
 *
 * - Los cuadros se capturan en memoria, en el proceso principal (`capturePage`): nada pasa por el disco
 *   hasta el GIF.
 * - Antes de escribirlo, el OCR lee cada cuadro que va al GIF, a resolución completa, buscando el usuario, el
 *   equipo y las carpetas de esta máquina. Testigo: cada cuadro tiene que mostrar «Privacidad y conexiones»
 *   (la barra lateral); si no se lee, «no se pudo comprobar». Control positivo: un cuadro aparte, con la
 *   carpeta personal y la de datos escritas en la interfaz, tiene que dar «secreto visible».
 * - Si algo falla, no se escribe nada. El GIF lo revisa después privacidad-repo (bloques y bytes).
 *
 * Recorrido: el proyecto «Tienda Demo» → lanzar el escaneo → progreso en vivo (la espera, comprimida) →
 * hallazgos por severidad → una evidencia con su captura enmascarada → las conexiones bloqueadas.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import { iniciarSandbox, type SandboxActivo } from '../apps/sandbox-site/src/servidor.mjs';
import { armarGif, bgraARgba, elegirCuadros } from '../scripts/gif-readme.mjs';
import { metadatosDe } from '../scripts/metadatos-imagenes.mjs';
import { esEspecifico } from '../scripts/valores-genericos.mjs';
import { crearCarpetaDePrueba } from './carpeta-de-prueba';
import { cerrarTodo } from './cerrar';
import { vigilarEntorno } from './entorno';
import { lanzarApp } from './lanzar';
import { crearOcr, type Ocr } from './ocr';
import { contiene, normalizar, veredicto, type Lectura } from './ocr-texto';
import { vigilarProcesos } from './procesos';

/** Dónde se escribe el GIF. Sin esta variable, el recorrido no corre. */
const SALIDA = process.env.QATLAS_GIF_SALIDA;
const ANCHO_GIF = 900;
const TESTIGO = 'Privacidad y conexiones';
const CONTRASENA = 'tigre-morado-bajo-la-lluvia-73';
/** La espera del escaneo, comprimida a estos milisegundos en el GIF. */
const OBJETIVOS = { espera: 4000 };
/** Cada cuánto se captura: seguido mientras pasa algo; cada segundo en la espera. */
const INTERVALO_MS: Record<string, number> = { espera: 1000 };
const INTERVALO_POR_DEFECTO_MS = 120;
/** Un GIF más grande se rechaza: el README lo carga entero. */
const TAMANO_MAXIMO = 6 * 1024 * 1024;

let carpeta: string;
let app: ElectronApplication;
let page: Page;
let sitio: SandboxActivo;
let ocr: Ocr;

test.describe.configure({ mode: 'serial', timeout: 15 * 60_000 });
vigilarEntorno(test);

const titulo = (nombre: string) => page.getByRole('heading', { name: nombre, level: 1 });
const entrada = (etiqueta: string) =>
  page.getByLabel(etiqueta, { exact: true }).and(page.locator('input, textarea'));
const boton = (nombre: string) => page.getByRole('button', { name: nombre, exact: true });
const ejecucion = () =>
  page.getByRole('list', { name: 'Ejecuciones del proyecto' }).locator(':scope > li').first();

interface Captura {
  png: Buffer;
  bgra: Buffer;
  ancho: number;
  alto: number;
}

/** La ventana, en memoria: el PNG completo (para el OCR) y la versión chica en BGRA (para el GIF). */
async function capturar(): Promise<Captura> {
  const c = await app.evaluate(async ({ BrowserWindow }, ancho) => {
    const [ventana] = BrowserWindow.getAllWindows();
    if (!ventana) throw new Error('sin ventana');
    const imagen = await ventana.webContents.capturePage();
    const chica = imagen.resize({ width: ancho, quality: 'best' });
    const tamano = chica.getSize();
    return {
      png: imagen.toPNG().toString('base64'),
      bgra: chica.toBitmap().toString('base64'),
      ancho: tamano.width,
      alto: tamano.height,
    };
  }, ANCHO_GIF);
  return {
    png: Buffer.from(c.png, 'base64'),
    bgra: Buffer.from(c.bgra, 'base64'),
    ancho: c.ancho,
    alto: c.alto,
  };
}

/** Lo que no puede leerse en ningún cuadro, de esta máquina y de este runner, con su tipo (para el log). */
function prohibidosConTipo(): { tipo: string; valor: string }[] {
  const valores: (readonly [string, string | undefined])[] = [
    // El usuario y el equipo, solo si identifican algo (la misma regla que privacidad-repo): una palabra
    // común como «usuario» aparece en la interfaz. Una ruta que los contenga se sigue buscando entera.
    ...(
      [
        ['usuario', os.userInfo().username],
        ['equipo', os.hostname()],
      ] as const
    ).filter(([, valor]) => esEspecifico(valor)),
    ['carpeta personal', os.homedir()],
    ['carpeta temporal', os.tmpdir()],
    ['carpeta de datos', carpeta],
    ['carpeta del repositorio', process.env.GITHUB_WORKSPACE],
    ['carpeta temporal del runner', process.env.RUNNER_TEMP],
    ['ruta del ejecutable', process.execPath],
    ['AppData', 'AppData'],
  ];
  const vistos = new Set<string>();
  const salida: { tipo: string; valor: string }[] = [];
  for (const [tipo, valor] of valores) {
    // Los muy cortos darían falsos positivos con la tolerancia del OCR (y no identifican a nadie).
    if (!valor || normalizar(valor).length < 6 || vistos.has(valor)) continue;
    vistos.add(valor);
    salida.push({ tipo, valor });
  }
  return salida;
}

const prohibidos = () => prohibidosConTipo().map((p) => p.valor);

/** Qué tipos de valor se leyeron en cada cuadro marcado: el tipo, nunca el valor (el log es público). */
function tiposLeidos(lecturas: readonly Lectura[], indices: readonly number[]): string[] {
  return indices.map((i) => {
    const texto = lecturas[i]?.texto ?? '';
    const tipos = prohibidosConTipo()
      .filter((p) => contiene(texto, p.valor))
      .map((p) => p.tipo);
    return `cuadro ${String(i)}: ${tipos.join(', ')}`;
  });
}

async function leer(imagenes: readonly Buffer[]): Promise<Lectura[]> {
  return Promise.all(
    imagenes.map(async (imagen) => ({ texto: await ocr.leer(imagen), uniforme: false })),
  );
}

test.beforeAll(async () => {
  if (!SALIDA) throw new Error('Falta QATLAS_GIF_SALIDA: dónde escribir el GIF');
  sitio = await iniciarSandbox({ puerto: 0 });
  carpeta = crearCarpetaDePrueba();
  ({ app, page } = await lanzarApp(electron, carpeta));
  await entrada('Contraseña maestra').fill(CONTRASENA);
  await entrada('Repetí la contraseña').fill(CONTRASENA);
  await page.getByRole('checkbox', { name: /no hay recuperación/ }).check();
  await boton('Crear bóveda').click();
  await expect(titulo('Te damos la bienvenida a QAtlas')).toBeVisible();

  await page.getByRole('navigation', { name: 'Principal' }).getByText('Proyectos').click();
  await boton('Crear proyecto').click();
  await entrada('Nombre').fill('Tienda Demo');
  await entrada('URL base').fill(`${sitio.url}/`);
  await boton('Siguiente').click();
  await entrada('Puertos locales adicionales').fill(String(sitio.puertoApi));
  await boton('Siguiente').click();
  await entrada('Solicitudes por segundo').fill('50');
  await entrada('Profundidad').fill('2');
  await entrada('Timeout por página (segundos)').fill('10');
  await boton('Siguiente').click();
  await page.getByRole('checkbox', { name: 'Acepto esta declaración' }).check();
  await boton('Crear proyecto').click();
  await expect(titulo('Tienda Demo')).toBeVisible();
  ocr = await crearOcr();
});

test.afterAll(async () => {
  await cerrarTodo([
    [ocr, () => ocr.cerrar()],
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
  'el OCR encuentra una carpeta de la máquina escrita en la interfaz (control positivo)',
  { tag: ['@interfaz'] },
  async () => {
    const valores = [os.homedir(), carpeta];
    await page.evaluate((lineas) => {
      const aviso = document.createElement('div');
      aviso.id = 'control-ocr';
      // Por CSSOM: la CSP de la interfaz no admite estilos en línea, pero sí asignarlos así.
      Object.assign(aviso.style, {
        position: 'fixed',
        top: '35%',
        left: '25%',
        zIndex: '99999',
        background: '#ffffff',
        color: '#000000',
        font: '22px sans-serif',
        padding: '12px',
      });
      for (const linea of lineas) {
        const p = document.createElement('p');
        p.textContent = linea;
        aviso.append(p);
      }
      document.body.append(aviso);
    }, valores);
    try {
      // Que esté dibujado antes de capturar: visible y dos cuadros de animación después.
      await expect(page.locator('#control-ocr')).toBeVisible();
      await page.evaluate(
        () =>
          new Promise<void>((listo) => {
            requestAnimationFrame(() => {
              requestAnimationFrame(() => {
                listo();
              });
            });
          }),
      );
      const { png } = await capturar();
      const [lectura] = await leer([png]);
      expect(veredicto(lectura ? [lectura] : [], prohibidos(), TESTIGO).resultado).toBe(
        'secreto-visible',
      );
    } finally {
      await page.evaluate(() => document.getElementById('control-ocr')?.remove());
    }
  },
);

test(
  'graba el recorrido y escribe el GIF, sin rutas ni nombres de la máquina',
  { tag: ['@interfaz'] },
  async () => {
    const distintas = new Map<string, Captura>();
    const capturas: { t: number; fase: string; clave: string }[] = [];
    // En un objeto: el bucle lo lee mientras el test lo cambia.
    const estado = { fase: 'proyecto', grabando: true };
    const inicio = Date.now();
    const bucle = (async () => {
      while (estado.grabando) {
        const c = await capturar();
        const clave = createHash('sha256').update(c.bgra).digest('hex');
        if (!distintas.has(clave)) distintas.set(clave, c);
        capturas.push({ t: Date.now() - inicio, fase: estado.fase, clave });
        await new Promise((r) =>
          setTimeout(r, INTERVALO_MS[estado.fase] ?? INTERVALO_POR_DEFECTO_MS),
        );
      }
    })();
    const pausa = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const mostrar = async (region: ReturnType<Page['getByRole']>, ms: number) => {
      await region.scrollIntoViewIfNeeded();
      await pausa(ms);
    };

    try {
      await pausa(1500);
      estado.fase = 'lanzar';
      await boton('Lanzar ejecución').click();
      await expect.poll(() => sitio.registro.rutas.length, { timeout: 60_000 }).toBeGreaterThan(0);
      await pausa(1500);
      estado.fase = 'espera';
      await expect(ejecucion()).toContainText('Ejecución: Finalizada', { timeout: 300_000 });
      estado.fase = 'final';
      await pausa(1500);
      estado.fase = 'resultado';
      await boton('Ver resultado').click();
      const resultado = page.getByRole('region', { name: 'Hallazgos de la ejecución' });
      await expect(resultado).toBeVisible();
      await mostrar(
        resultado.getByRole('region', { name: 'Hallazgos de severidad Crítica' }),
        2500,
      );
      await mostrar(resultado.getByRole('region', { name: 'Hallazgos de severidad Media' }), 2000);
      const evidencias = page.getByRole('region', { name: 'Evidencias de la ejecución' });
      const captura = evidencias.getByRole('img', { name: /Captura de la página/ }).first();
      await captura.scrollIntoViewIfNeeded();
      await expect
        .poll(() => captura.evaluate((c: HTMLCanvasElement) => c.width), { timeout: 30_000 })
        .toBeGreaterThan(300);
      await pausa(3000);
      await mostrar(
        page.getByRole('region', { name: 'Conexiones bloqueadas de la ejecución' }),
        3000,
      );
    } finally {
      estado.grabando = false;
      await bucle;
    }

    const elegidos = elegirCuadros(capturas, OBJETIVOS);
    const claves = elegidos.map((e) => capturas[e.indice]?.clave ?? '');
    const unicas = [...new Set(claves)];
    const imagenes = unicas.map((clave) => distintas.get(clave));
    if (imagenes.some((c) => !c)) throw new Error('falta una captura elegida');
    const lista = imagenes as Captura[];

    // El OCR, cuadro por cuadro, antes de escribir nada.
    const lecturas = await leer(lista.map((c) => c.png));
    const resultado = veredicto(lecturas, prohibidos(), TESTIGO);
    const resumen = `OCR: ${String(resultado.porClase.comprobada.length)} cuadros comprobados, ${String(resultado.porClase['sin-testigo'].length)} sin testigo, ${String(resultado.porClase['con-secreto'].length)} con una ruta o un nombre de la máquina`;
    console.log(`[recorrido] ${resumen}`);
    for (const linea of tiposLeidos(lecturas, resultado.porClase['con-secreto'])) {
      console.log(`[recorrido] ${linea}`);
    }
    expect(resultado.resultado, resumen).toBe('limpio');

    const [primera] = lista;
    if (!primera) throw new Error('sin cuadros');
    const porClave = new Map(unicas.map((clave, i) => [clave, lista[i] as Captura]));
    const gif = armarGif({
      ancho: primera.ancho,
      alto: primera.alto,
      cuadros: elegidos.map((e, i) => ({
        rgba: bgraARgba((porClave.get(claves[i] ?? '') as Captura).bgra),
        demoraMs: e.demoraMs,
      })),
    });
    expect(metadatosDe(gif, '.gif')).toEqual([]);
    expect(gif.length).toBeLessThan(TAMANO_MAXIMO);

    mkdirSync(path.dirname(SALIDA ?? ''), { recursive: true });
    writeFileSync(SALIDA ?? '', gif);
    const duracion = elegidos.reduce((total, e) => total + e.demoraMs, 0);
    console.log(
      `[recorrido] GIF: ${String(primera.ancho)}×${String(primera.alto)}, ${String(elegidos.length)} cuadros (${String(unicas.length)} distintos), ${(duracion / 1000).toFixed(1)} s, ${(gif.length / 1024).toFixed(0)} KB`,
    );
  },
);

vigilarProcesos(test, import.meta.filename);

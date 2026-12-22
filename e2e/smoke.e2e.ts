/**
 * E2E de QAtlas (especificación, sección 11): QAtlas se prueba a sí misma.
 *
 * Abre la app compilada con Playwright y verifica, desde afuera, que:
 * - la ventana carga desde app:// (no desde file:// ni desde internet);
 * - la interfaz no tiene acceso a Node;
 * - todos los controles del panel de seguridad están en verde;
 * - la prueba de contención bloquea todas las conexiones salientes;
 * - el tema sigue al sistema y se puede cambiar a mano.
 *
 * Requiere `npm run build` antes.
 */
import { rmSync } from 'node:fs';
import path from 'node:path';
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import { diferenciasDeEntorno, restaurarEntorno } from './entorno';
import { lanzarApp } from './lanzar';
import { vigilarProcesos } from './procesos';
import { crearCarpetaDePrueba } from './carpeta-de-prueba';
import { cerrarTodo } from './cerrar';

const CONTRASENA = 'tigre-morado-bajo-la-lluvia-73';

let app: ElectronApplication;
let page: Page;
let diagnostico: string[];
let carpeta: string;

test.beforeAll(async () => {
  // Carpeta de datos temporal: nunca la bóveda real del equipo.
  carpeta = crearCarpetaDePrueba();
  ({ app, page, diagnostico } = await lanzarApp(electron, carpeta));
  await page.getByLabel('Contraseña maestra', { exact: true }).fill(CONTRASENA);
  await page.getByLabel('Repetí la contraseña', { exact: true }).fill(CONTRASENA);
  await page.getByRole('checkbox', { name: /no hay recuperación/ }).check();
  await page.getByRole('button', { name: 'Crear bóveda' }).click();
});

// Cada paso se intenta aunque falle otro; lo que el beforeAll no creó se saltea (cerrar.ts).
test.afterAll(async () => {
  await cerrarTodo([
    [app, () => app.close()],
    [
      carpeta,
      () => {
        rmSync(carpeta, { recursive: true, force: true });
      },
    ],
  ]);
});

const nav = () => page.getByRole('navigation', { name: 'Principal' });

/** El color del símbolo y de la línea de escaneo del isotipo visible: cambian con el modo (docs/marca). */
const coloresDelLogo = (pagina: Page) =>
  pagina
    .locator('[data-marca="isotipo"]')
    .first()
    .evaluate((svg) => ({
      simbolo: getComputedStyle(svg.querySelector('rect') as Element).fill,
      escaneo: getComputedStyle(svg.querySelector('path') as Element).stroke,
    }));
const LOGO_CLARO = { simbolo: 'rgb(91, 91, 214)', escaneo: 'rgb(156, 156, 242)' };
const LOGO_OSCURO = { simbolo: 'rgb(109, 109, 227)', escaneo: 'rgb(199, 201, 255)' };

test(
  'corre sobre el ejecutable pedido: el instalado (D9) o el Electron de desarrollo',
  { tag: ['@smoke', '@seguridad'] },
  async () => {
    const pedido = process.env.QATLAS_E2E_EJECUTABLE;
    const { empaquetada, ejecutable } = await app.evaluate(({ app: electronApp }) => ({
      empaquetada: electronApp.isPackaged,
      ejecutable: process.execPath,
    }));
    expect(empaquetada).toBe(Boolean(pedido));
    if (pedido) {
      expect(path.resolve(ejecutable).toLowerCase()).toBe(path.resolve(pedido).toLowerCase());
      // D5: al desbloquear, la app instalada verificó su navegador completo contra el registrado.
      test.setTimeout(150_000);
      await expect
        .poll(() => diagnostico.some((l) => l.includes('instalacion.verificada completa=true')), {
          timeout: 120_000,
        })
        .toBe(true);
      expect(diagnostico.some((l) => l.includes('instalacion.alterada'))).toBe(false);
    }
  },
);

test(
  'la interfaz carga desde el protocolo propio app://',
  { tag: ['@smoke', '@seguridad'] },
  async () => {
    await expect(
      page.getByRole('heading', { name: 'Te damos la bienvenida a QAtlas' }),
    ).toBeVisible();
    expect(page.url()).toBe('app://qatlas/index.html');
  },
);

test(
  'la interfaz no tiene acceso a Node ni a ipcRenderer',
  { tag: ['@smoke', '@seguridad'] },
  async () => {
    const exposed = await page.evaluate(() => {
      const scope = globalThis as Record<string, unknown>;
      return {
        require: typeof scope.require,
        process: typeof scope.process,
        module: typeof scope.module,
        apiKeys: Object.keys((scope.qatlas as object | undefined) ?? {}).sort(),
        apiFrozen: Object.isFrozen(scope.qatlas),
      };
    });
    expect(exposed).toEqual({
      require: 'undefined',
      process: 'undefined',
      module: 'undefined',
      apiKeys: [
        'app',
        'appearance',
        'credenciales',
        'ejecuciones',
        'evidencias',
        'hallazgos',
        'informes',
        'paquetes',
        'portapapeles',
        'privacy',
        'proyectos',
        'reportes',
        'security',
        'vault',
      ],
      apiFrozen: true,
    });
  },
);

test(
  'el indicador de protecciones está visible en la barra superior',
  { tag: ['@smoke', '@seguridad'] },
  async () => {
    await expect(page.getByText('Protecciones activas · sin conexiones externas')).toBeVisible();
  },
);

test(
  'las secciones no construidas muestran cuándo llegan',
  { tag: ['@smoke', '@seguridad'] },
  async () => {
    await page.getByRole('button', { name: 'UAT' }).click();
    await expect(page.getByRole('heading', { name: 'UAT', level: 1 })).toBeVisible();
    await expect(page.getByText('Llega en: Fase 2')).toBeVisible();
    await expect(page.getByRole('button', { name: 'UAT' })).toHaveAttribute('aria-current', 'page');
  },
);

test(
  'todos los controles del panel de seguridad están correctos',
  { tag: ['@smoke', '@seguridad'] },
  async () => {
    await page.getByRole('button', { name: 'Privacidad y conexiones' }).click();
    const panel = page.getByRole('region', { name: 'Estado de seguridad' });
    await expect(panel.getByText('correcto', { exact: true })).toHaveCount(9);
    await expect(panel.getByText('con problemas')).toHaveCount(0);
  },
);

test(
  'la prueba de contención bloquea todas las conexiones salientes',
  { tag: ['@smoke', '@seguridad'] },
  async () => {
    await page.getByRole('button', { name: 'Probar conexiones salientes' }).click();
    const results = page.getByRole('region', { name: 'Prueba de contención de red' });
    await expect(results.getByText('Bloqueado:')).toHaveCount(3);
    await expect(results.getByText('NO bloqueado:')).toHaveCount(0);
  },
);

test(
  'el estado del firewall de Windows se lee de verdad: encendido o apagado, nunca «no se pudo» (D7 a)',
  { tag: ['@smoke', '@seguridad'] },
  async () => {
    await page.getByRole('button', { name: 'Privacidad y conexiones' }).click();
    const tarjeta = page.getByRole('region', { name: 'Firewall de Windows' });
    // Sale de «Comprobando…»: reg.exe corrió con el entorno mínimo y su salida se entendió.
    await expect(tarjeta.getByText('Comprobando…')).toHaveCount(0, { timeout: 15_000 });
    const texto = (await tarjeta.innerText()).replace(/\s+/g, ' ');
    if (process.platform === 'win32') {
      expect(texto).toMatch(
        /Encendido en los perfiles dominio, privado y público|El firewall de Windows está apagado en/,
      );
      expect(texto).not.toContain('No se pudo comprobar');
    } else {
      expect(texto).toContain('Esta comprobación es solo para Windows.');
    }
  },
);

test(
  'los avisos de terceros del build se ven como texto plano (D11)',
  { tag: ['@smoke', '@interfaz'] },
  async () => {
    await page.getByRole('button', { name: 'Privacidad y conexiones' }).click();
    await page.getByRole('button', { name: 'Ver los avisos' }).click();
    const avisos = page.getByLabel('Texto de los avisos de terceros');
    await expect(avisos).toContainText('QAtlas · Avisos de terceros');
    await expect(avisos).toContainText('--- react ');
    await expect(avisos).toContainText('## gitleaks');
    // Texto plano: ningún enlace adentro, aunque los avisos traen URLs.
    await expect(avisos).toContainText('https://');
    await expect(avisos.locator('a')).toHaveCount(0);
  },
);

test(
  'el tema se puede cambiar a mano y vuelve a seguir al sistema',
  { tag: ['@smoke', '@seguridad'] },
  async () => {
    const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    const themes = page.getByRole('radiogroup', { name: 'Tema de la interfaz' });

    // El logo del menú lateral, en los dos modos, con los colores de la marca.
    await expect(page.locator('aside [data-marca="isotipo"]')).toBeVisible();

    await themes.getByRole('radio', { name: 'Oscuro' }).click();
    await expect.poll(background).toBe('rgb(11, 13, 18)');
    await expect.poll(() => coloresDelLogo(page)).toEqual(LOGO_OSCURO);

    await themes.getByRole('radio', { name: 'Claro' }).click();
    await expect.poll(background).toBe('rgb(246, 247, 249)');
    await expect.poll(() => coloresDelLogo(page)).toEqual(LOGO_CLARO);
    await expect(themes.getByRole('radio', { name: 'Claro' })).toBeChecked();

    await themes.getByRole('radio', { name: 'Sistema' }).click();
    await expect(themes.getByRole('radio', { name: 'Sistema' })).toBeChecked();
  },
);

test(
  'la app no muestra ventanas nuevas aunque la página lo intente',
  { tag: ['@smoke', '@seguridad'] },
  async () => {
    await page.evaluate(() => {
      globalThis.open('https://example.com', '_blank');
    });
    await page.waitForTimeout(500);
    expect(app.windows()).toHaveLength(1);
    await expect(nav()).toBeVisible();
  },
);

test(
  'la vigilancia del entorno detecta lo que cambió, y solo nombra la variable',
  { tag: ['@smoke', '@seguridad'] },
  () => {
    expect(diferenciasDeEntorno({ A: '1', B: '2' }, { A: '1', B: '2' })).toEqual([]);
    expect(diferenciasDeEntorno({ A: 'valor' }, { A: 'otro' })).toEqual(['A']);
    expect(diferenciasDeEntorno({}, { TMPDIR: 'undefined' })).toEqual(['TMPDIR']);
    expect(diferenciasDeEntorno({ TMPDIR: 'x' }, {})).toEqual(['TMPDIR']);
    // La única que se ignora es la que pone Playwright al transpilar, por su nombre exacto.
    expect(diferenciasDeEntorno({}, { BROWSERSLIST_IGNORE_OLD_DATA: 'true' })).toEqual([]);
    expect(
      diferenciasDeEntorno(
        {},
        {
          BROWSERSLIST_IGNORE_OLD_DATA_X: 'true',
          BROWSERSLIST_IGNORE_OLD: 'true',
          BROWSERSLIST_OTRA: 'true',
          browserslist_ignore_old_data: 'true',
          X_BROWSERSLIST_IGNORE_OLD_DATA: 'true',
        },
      ),
    ).toEqual([
      'BROWSERSLIST_IGNORE_OLD',
      'BROWSERSLIST_IGNORE_OLD_DATA_X',
      'BROWSERSLIST_OTRA',
      'X_BROWSERSLIST_IGNORE_OLD_DATA',
      'browserslist_ignore_old_data',
    ]);
  },
);

test(
  'restaurar una variable que no existía la borra, no guarda el texto "undefined"',
  { tag: ['@smoke', '@seguridad'] },
  () => {
    process.env.QATLAS_PRUEBA_ENTORNO = 'x';
    restaurarEntorno({ QATLAS_PRUEBA_ENTORNO: undefined });
    expect('QATLAS_PRUEBA_ENTORNO' in process.env).toBe(false);
  },
);

test(
  'Escaneos, Ejecuciones y Hallazgos tienen su página, sin «Llega en» (semana 8)',
  { tag: ['@smoke', '@seguridad'] },
  async () => {
    for (const seccion of ['Escaneos', 'Ejecuciones', 'Hallazgos']) {
      await nav().getByText(seccion, { exact: true }).click();
      await expect(page.getByRole('heading', { name: seccion, level: 1 })).toBeVisible();
      await expect(page.getByText(/Llega en/)).toHaveCount(0);
    }
  },
);

// Último: corre después de los afterAll del archivo (e2e/procesos.ts).
vigilarProcesos(test, import.meta.filename);

/**
 * E2E de proyectos (CU-01, CU-02): crear con autorización, editar, reautorizar, credenciales y
 * eliminar, en los dos modos. Carpeta temporal y datos inventados. Requiere `npm run build` antes.
 */
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import type { QatlasApi } from '@qatlas/shared';
import { vigilarEntorno } from './entorno';
import { listaDesplegable } from './controles';
import { lanzarApp } from './lanzar';
import { vigilarProcesos } from './procesos';
import { crearCarpetaDePrueba } from './carpeta-de-prueba';
import { cerrarTodo } from './cerrar';

const CONTRASENA = 'tigre-morado-bajo-la-lluvia-73';
const SECRETO = 'CANARIO-clave-de-prueba-inventada-41';
const SECRETO_NUEVO = 'CANARIO-otra-clave-inventada-58';

let carpeta: string;
let app: ElectronApplication;
let page: Page;

test.describe.configure({ mode: 'serial' });
vigilarEntorno(test);

test.beforeAll(async () => {
  carpeta = crearCarpetaDePrueba();
  ({ app, page } = await lanzarApp(electron, carpeta));
  await page.getByLabel('Contraseña maestra', { exact: true }).fill(CONTRASENA);
  await page.getByLabel('Repetí la contraseña', { exact: true }).fill(CONTRASENA);
  await page.getByRole('checkbox', { name: /no hay recuperación/ }).check();
  await page.getByRole('button', { name: 'Crear bóveda' }).click();
  await expect(titulo('Te damos la bienvenida a QAtlas')).toBeVisible();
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

const titulo = (nombre: string) => page.getByRole('heading', { name: nombre, level: 1 });
// Solo campos: los botones +/- de un campo numérico llevan la misma etiqueta (ADR 042).
const entrada = (etiqueta: string) =>
  page.getByLabel(etiqueta, { exact: true }).and(page.locator('input, textarea'));
const boton = (nombre: string) => page.getByRole('button', { name: nombre, exact: true });
const siguiente = () => boton('Siguiente').click();

test('Inicio habilita "Crear proyecto" y abre el asistente', { tag: ['@interfaz'] }, async () => {
  await boton('Crear proyecto').click();
  await expect(titulo('Nuevo proyecto')).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: '1. Datos' })).toHaveAttribute(
    'aria-current',
    'step',
  );
});

test(
  'el asistente propone el dominio de la URL y rechaza los comodines amplios',
  { tag: ['@interfaz'] },
  async () => {
    await expect(boton('Siguiente')).toBeDisabled();
    await entrada('Nombre').fill('Tienda Demo');
    await entrada('URL base').fill('HTTPS://App.Tienda-Demo.test/inicio');
    await siguiente();

    const dominios = entrada('Dominios permitidos');
    await expect(dominios).toHaveValue('app.tienda-demo.test');

    await dominios.fill('*.com');
    await siguiente();
    await expect(page.getByText('demasiado amplio')).toBeVisible();
    await expect(titulo('Nuevo proyecto')).toBeVisible();

    await dominios.fill('tienda-demo.test.evil.example');
    await siguiente();
    await expect(page.getByText('tiene que pertenecer a un dominio permitido')).toBeVisible();

    await dominios.fill('app.tienda-demo.test');
    await siguiente();
  },
);

test(
  'los límites y el modo solo lectura traen sus valores por defecto',
  { tag: ['@interfaz'] },
  async () => {
    await expect(entrada('Solicitudes por segundo')).toHaveValue('2');
    await expect(entrada('Máximo de páginas')).toHaveValue('200');
    await expect(entrada('Profundidad')).toHaveValue('5');
    await expect(entrada('Timeout por página (segundos)')).toHaveValue('30');
    await expect(page.getByRole('checkbox', { name: /Modo solo lectura/ })).toBeChecked();
    await expect(entrada('Exclusiones')).toHaveValue(/logout/);
    await expect(page.getByRole('checkbox', { name: /Modo datos sensibles/ })).not.toBeChecked();
    await siguiente();
  },
);

test(
  'la autorización es el último paso: sin marcar, no se puede crear',
  { tag: ['@interfaz'] },
  async () => {
    await expect(page.getByText('Declaración de autorización')).toBeVisible();
    await expect(
      page.getByText('https://app.tienda-demo.test/inicio · app.tienda-demo.test'),
    ).toBeVisible();
    const casilla = page.getByRole('checkbox', { name: 'Acepto esta declaración' });
    await expect(casilla).not.toBeChecked();
    await expect(boton('Crear proyecto')).toBeDisabled();
    await casilla.check();
    await expect(boton('Crear proyecto')).toBeEnabled();
    await boton('Crear proyecto').click();

    await expect(titulo('Tienda Demo')).toBeVisible();
    await expect(page.getByText('Autorización vigente')).toBeVisible();
  },
);

test('la lista muestra el proyecto', { tag: ['@interfaz'] }, async () => {
  await boton('Volver').click();
  await expect(titulo('Proyectos')).toBeVisible();
  await page.getByRole('button', { name: /Tienda Demo/ }).click();
  await expect(titulo('Tienda Demo')).toBeVisible();
});

test(
  'un nombre repetido se rechaza sin distinguir mayúsculas',
  { tag: ['@interfaz'] },
  async () => {
    await page.getByRole('navigation', { name: 'Principal' }).getByText('Proyectos').click();
    await boton('Crear proyecto').click();
    await entrada('Nombre').fill('TIENDA-DEMO');
    await entrada('URL base').fill('https://otra.tienda-demo.test/');
    await siguiente();
    await expect(page.getByText('Ya hay un proyecto con ese nombre')).toBeVisible();
    await boton('Cancelar').click();
    await page.getByRole('button', { name: /Tienda Demo/ }).click();
  },
);

/** Escrito pero sin enviar: ningún atributo lo refleja, aunque el campo lo tenga. */
async function verificarSinReflejo(etiqueta: string, valor: string): Promise<void> {
  await expect(entrada(etiqueta)).toHaveValue(valor);
  await expect(entrada(etiqueta)).not.toHaveAttribute('value');
  expect(await page.content()).not.toContain(valor);
}

test(
  'credenciales: el secreto escrito no se refleja, y se vacía aunque el envío falle',
  { tag: ['@interfaz'] },
  async () => {
    await boton('Agregar credencial').click();
    await entrada('Nombre de la credencial').fill('Usuario de prueba');
    await entrada('Rol').fill('admin');
    await entrada('Usuario').fill('ana@example.com');
    await entrada('Secreto').fill(SECRETO);
    await verificarSinReflejo('Secreto', SECRETO);
    await expect(entrada('Secreto')).toHaveAttribute('type', 'password');
    await expect(entrada('Secreto')).toHaveAttribute('autocomplete', 'new-password');
    await expect(entrada('Secreto')).toHaveAttribute('spellcheck', 'false');

    // La básica se ve, deshabilitada, con cuándo llega y por qué (ADR 025).
    await listaDesplegable(page, 'Forma de login').click();
    await expect(
      page.getByRole('option', { name: 'Autenticación HTTP básica (llega en: fase 2)' }),
    ).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('listbox')).toBeHidden();
    await expect(page.getByText(/podría mandarle la contraseña/)).toBeVisible();

    await entrada('URL de login').fill('https://evil.example/login');
    await boton('Guardar credencial').click();
    // La ayuda del campo está siempre en pantalla y también dice «dentro de los dominios permitidos»:
    // el error se busca por su alerta. Con getByText, el test pasaba solo si miraba antes de que llegara
    // la respuesta (un elemento) y fallaba si miraba después (dos).
    await expect(
      page.getByRole('alert').filter({ hasText: 'dentro de los dominios permitidos' }),
    ).toBeVisible();
    await expect(entrada('Secreto')).toHaveValue('');
    await expect(boton('Guardar credencial')).toBeDisabled();
    expect(await page.content()).not.toContain(SECRETO);
  },
);

test(
  'credenciales: guarda el secreto y solo muestra "configurado"',
  { tag: ['@interfaz'] },
  async () => {
    await entrada('Secreto').fill(SECRETO);
    await entrada('URL de login').fill('https://app.tienda-demo.test/login');
    await boton('Guardar credencial').click();

    await expect(page.getByText(/Configurado · reemplazado el/)).toBeVisible();
    expect(await page.content()).not.toContain(SECRETO);
  },
);

test(
  'sin indicador de éxito, "Probar login" no está disponible y dice por qué',
  { tag: ['@interfaz'] },
  async () => {
    await expect(boton('Probar login')).toBeDisabled();
    await expect(page.getByText('Configurá un indicador de éxito')).toBeVisible();
  },
);

test('el secreto se puede reemplazar, nunca ver', { tag: ['@interfaz'] }, async () => {
  await boton('Reemplazar secreto').click();
  await expect(entrada('Secreto nuevo')).toHaveValue('');
  await expect(page.getByText('conservan el secreto viejo')).toBeVisible();
  // Durante el reemplazo no hay confirmación: si no, esperarla no esperaría nada.
  await expect(page.getByText(/Configurado · reemplazado el/)).toBeHidden();
  await entrada('Secreto nuevo').fill(SECRETO_NUEVO);
  await verificarSinReflejo('Secreto nuevo', SECRETO_NUEVO);
  await boton('Guardar secreto').click();
  await expect(page.getByText(/Configurado · reemplazado el/)).toBeVisible();
  await expect(entrada('Secreto nuevo')).toBeHidden();
  expect(await page.content()).not.toContain(SECRETO_NUEVO);
});

test('cancelar el reemplazo descarta lo escrito', { tag: ['@interfaz'] }, async () => {
  await boton('Reemplazar secreto').click();
  await entrada('Secreto nuevo').fill(SECRETO_NUEVO);
  await boton('Cancelar').click();
  await boton('Reemplazar secreto').click();
  await expect(entrada('Secreto nuevo')).toHaveValue('');
  await boton('Cancelar').click();
});

test('un secreto a medio escribir se pierde al bloquear', { tag: ['@interfaz'] }, async () => {
  await boton('Reemplazar secreto').click();
  await entrada('Secreto nuevo').fill(SECRETO_NUEVO);
  await boton('Bloquear').click();
  await expect(titulo('Bóveda bloqueada')).toBeVisible();
  expect(await page.content()).not.toContain(SECRETO_NUEVO);

  await entrada('Contraseña maestra').fill(CONTRASENA);
  await boton('Desbloquear').click();
  await page.getByRole('navigation', { name: 'Principal' }).getByText('Proyectos').click();
  await page.getByRole('button', { name: /Tienda Demo/ }).click();
  await boton('Reemplazar secreto').click();
  await expect(entrada('Secreto nuevo')).toHaveValue('');
  await boton('Cancelar').click();
});

test('el secreto no queda en ningún archivo de la carpeta de datos', { tag: ['@interfaz'] }, () => {
  const datos = path.join(carpeta, 'QAtlas');
  for (const nombre of readdirSync(datos, { withFileTypes: true })) {
    if (!nombre.isFile()) continue;
    const contenido = readFileSync(path.join(datos, nombre.name));
    expect(contenido.includes(SECRETO)).toBe(false);
    expect(contenido.includes(SECRETO_NUEVO)).toBe(false);
  }
});

test('editar sin cambiar el alcance mantiene la autorización', { tag: ['@interfaz'] }, async () => {
  await boton('Editar proyecto').click();
  await entrada('Solicitudes por segundo').fill('5');
  await expect(page.getByText('Cambiaste el alcance')).toBeHidden();
  await boton('Guardar cambios').click();
  await expect(titulo('Tienda Demo')).toBeVisible();
  await expect(page.getByText('Autorización vigente')).toBeVisible();
});

test(
  'activar el login sin cifrar muestra un aviso claro y no invalida la autorización',
  { tag: ['@interfaz'] },
  async () => {
    await boton('Editar proyecto').click();
    const opcion = page.getByRole('checkbox', { name: /Permitir login sin cifrar/ });
    await expect(opcion).not.toBeChecked();
    await opcion.check();
    await expect(page.getByText('pueden viajar sin cifrar')).toBeVisible();
    await opcion.uncheck();
    await boton('Cancelar').click();
    await expect(page.getByText('Autorización vigente')).toBeVisible();
  },
);

test(
  'una opción relajada rechaza lo que siempre está prohibido',
  { tag: ['@interfaz'] },
  async () => {
    await boton('Editar proyecto').click();
    await page.getByRole('checkbox', { name: /Sistema interno/ }).check();
    await entrada('Dominios permitidos').fill('169.254.169.254');
    await boton('Guardar cambios').click();
    await expect(page.getByText('Esa IP no se admite')).toBeVisible();
    await boton('Cancelar').click();
  },
);

test(
  'cambiar el alcance invalida la autorización y exige aceptarla de nuevo',
  { tag: ['@interfaz'] },
  async () => {
    await boton('Editar proyecto').click();
    await entrada('URL base').fill('https://app.tienda-demo.test/otra');
    await expect(page.getByText('Cambiaste el alcance')).toBeVisible();
    await boton('Guardar cambios').click();

    await expect(page.getByText('Cambió el alcance: hay que aceptarla de nuevo')).toBeVisible();
    await expect(page.getByText('no se puede ejecutar nada')).toBeVisible();
    await expect(
      page.getByText('https://app.tienda-demo.test/otra · app.tienda-demo.test'),
    ).toBeVisible();

    const casilla = page.getByRole('checkbox', { name: 'Acepto esta declaración' });
    await expect(casilla).not.toBeChecked();
    await expect(boton('Aceptar autorización')).toBeDisabled();
    await casilla.check();
    await boton('Aceptar autorización').click();
    await expect(page.getByText('Autorización vigente')).toBeVisible();
    await expect(page.getByText(/^Aceptada el/)).toBeVisible();
  },
);

test(
  'los datos sobreviven a bloquear y desbloquear, y con la bóveda bloqueada no hay nada',
  { tag: ['@interfaz'] },
  async () => {
    await boton('Bloquear').click();
    await expect(titulo('Bóveda bloqueada')).toBeVisible();
    expect(await page.content()).not.toContain('Tienda Demo');
    const res = await page.evaluate(() =>
      (window as unknown as { qatlas: QatlasApi }).qatlas.proyectos.listar(),
    );
    expect(res).toEqual({ ok: false, error: 'BOVEDA_BLOQUEADA' });

    await entrada('Contraseña maestra').fill(CONTRASENA);
    await boton('Desbloquear').click();
    await page.getByRole('navigation', { name: 'Principal' }).getByText('Proyectos').click();
    await expect(page.getByRole('button', { name: /Tienda Demo/ })).toBeVisible();
  },
);

for (const tema of ['Claro', 'Oscuro'] as const) {
  test(`el detalle se ve bien en modo ${tema}`, { tag: ['@interfaz'] }, async () => {
    await page.getByRole('radio', { name: tema }).click();
    await page.getByRole('button', { name: /Tienda Demo/ }).click();
    await expect(titulo('Tienda Demo')).toBeVisible();
    const esperado = tema === 'Oscuro' ? 'dark' : 'light';
    await expect(page.locator('html')).toHaveAttribute('data-theme', esperado);
    // El fondo y el texto no son el mismo color: el token se aplicó.
    const { fondo, texto } = await page.evaluate(() => ({
      fondo: getComputedStyle(document.querySelector('.bg-bg') as Element).backgroundColor,
      texto: getComputedStyle(document.querySelector('h1') as Element).color,
    }));
    expect(fondo).not.toBe(texto);
    await page.getByRole('navigation', { name: 'Principal' }).getByText('Proyectos').click();
  });
}

test(
  'eliminar exige escribir el nombre y avisa de las copias',
  { tag: ['@interfaz'] },
  async () => {
    await page.getByRole('button', { name: /Tienda Demo/ }).click();
    await expect(page.getByText('copias de seguridad anteriores todavía contienen')).toBeVisible();
    const eliminar = boton('Eliminar definitivamente');
    await expect(eliminar).toBeDisabled();
    await entrada('Para confirmar, escribí «Tienda Demo»').fill('tienda-demo');
    await expect(eliminar).toBeDisabled();
    await entrada('Para confirmar, escribí «Tienda Demo»').fill('Tienda Demo');
    await eliminar.click();

    await expect(titulo('Proyectos')).toBeVisible();
    await expect(page.getByText('Todavía no hay proyectos.')).toBeVisible();
    await expect(page.getByRole('button', { name: /Tienda Demo/ })).toBeHidden();
  },
);

test(
  'el nombre queda libre y el proyecto no vuelve al desbloquear',
  { tag: ['@interfaz'] },
  async () => {
    await boton('Bloquear').click();
    await entrada('Contraseña maestra').fill(CONTRASENA);
    await boton('Desbloquear').click();
    await page.getByRole('navigation', { name: 'Principal' }).getByText('Proyectos').click();
    await expect(page.getByText('Todavía no hay proyectos.')).toBeVisible();
  },
);

// Último: corre después de los afterAll del archivo (e2e/procesos.ts).
vigilarProcesos(test, import.meta.filename);

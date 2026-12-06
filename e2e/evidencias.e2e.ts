/**
 * Las evidencias de un escaneo, con la app en este proceso (`app-en-proceso.ts`): el navegador, el proxy y
 * el runner reales, contra el sandbox.
 *
 * - TS-06 completo: la contraseña (un canario) no aparece en ningún fotograma del video ni en ninguna
 *   captura (OCR), ni en la traza ni en el HAR, en las cuatro estrategias. El sandbox la muestra como
 *   texto en el login («mostrar contraseña» y el token en la primera vista): si el login se grabara,
 *   estaría en los fotogramas. Control positivo: un video grabado a propósito con el canario a la vista
 *   sí lo tiene, y el OCR lo encuentra.
 * - EVI-02 y EVI-05: lo que se tapa en las capturas y en el snapshot, con un control sin enmascarar.
 * - EVI-07: una página sin fallas no deja video.
 * - Punto 6: mientras corre una ejecución con video y traza, ningún archivo de la carpeta de datos, del
 *   perfil ni del temporal tiene contenido de la página en claro, ni hay imágenes o videos sin cifrar.
 */
import { randomInt } from 'node:crypto';
import { readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import type { ResumenEjecucion } from '@qatlas/shared';
import { chromium } from 'playwright-core';
import { opcionesChromium } from '../packages/runner/src/motor/opciones-chromium';
import {
  CAMPOS_DEL_FORMULARIO,
  DATOS_SENSIBLES_DE_PRUEBA as DATOS,
  HOST_IDP,
  iniciarSandbox,
  USUARIOS_APP,
  valorDeCampo,
  type SandboxActivo,
} from '../apps/sandbox-site/src/servidor.mjs';
import {
  archivosCon,
  armar,
  conTemporal,
  enTexto,
  type AppEnProceso,
  type RespuestaDeMascaras,
} from './app-en-proceso';
import { vigilarEntorno } from './entorno';
import { contiene, crearOcr, esperarSinSecretos, leerTodas, type Ocr } from './ocr';
import { vigilarProcesos } from './procesos';
import { crearCarpetaDePrueba } from './carpeta-de-prueba';
import { cerrarTodo } from './cerrar';

/** Único en cada corrida y fácil de leer con OCR: letras y números grandes. */
const CANARIO = `CANARIO-TS06-${String(randomInt(100000, 999999))}`;

test.describe.configure({ mode: 'serial', timeout: 600_000 });
vigilarEntorno(test);

let sitio: SandboxActivo;
let ocr: Ocr;
const temporalDelSistema = os.tmpdir();

test.beforeAll(async () => {
  sitio = await iniciarSandbox({ puerto: 0, canario: CANARIO });
  ocr = await crearOcr();
});

// Cada paso se intenta aunque falle otro; lo que el beforeAll no creó se saltea (cerrar.ts).
test.afterAll(async () => {
  await cerrarTodo([
    [ocr, () => ocr.cerrar()],
    [sitio, () => sitio.cerrar()],
  ]);
});

/** Corre `cuerpo` con una app nueva en una carpeta propia, y la cierra y la borra al final. */
async function conApp(
  cuerpo: (app: AppEnProceso, raiz: string) => Promise<void>,
  respuestaDeMascaras: RespuestaDeMascaras = 'normal',
): Promise<void> {
  const raiz = crearCarpetaDePrueba();
  let abierta: AppEnProceso | undefined;
  try {
    await conTemporal(path.join(raiz, 'tmp'), async () => {
      const app = await armar(raiz, sitio, undefined, respuestaDeMascaras);
      abierta = app;
      await cuerpo(app, raiz);
      expect(app.runnersTerminados()).toBe(true);
      app.boveda.bloquear();
    });
  } finally {
    abierta?.boveda.bloquear();
    rmSync(raiz, { recursive: true, force: true, maxRetries: 3 });
  }
}

const leidos = (imagenes: readonly Buffer[]) => leerTodas(ocr, imagenes);
const algunoContiene = (textos: readonly string[], buscado: string) =>
  textos.some((texto) => contiene(texto, buscado));

/** Las evidencias de la página con esa ruta en una ejecución. */
function dePagina(app: AppEnProceso, ejecucionId: string, ruta: string) {
  const pagina = app.ejecuciones
    .detalle(ejecucionId)
    ?.paginas.find((p) => new URL(p.url).pathname === ruta);
  return app.evidencias.listar(ejecucionId).filter((e) => pagina && e.paginaId === pagina.id);
}

test(
  'TS-06: la contraseña no aparece en ningún fotograma, captura, traza ni HAR, en las cuatro estrategias',
  { tag: ['@seguridad', '@ocr', '@lento'] },
  async () => {
    await conApp(async (app) => {
      const { origen, crearProyecto, credencial, ejecuciones, escanear, evidenciasDe } = app;
      const proyecto = crearProyecto('App', '/app/inicio', [HOST_IDP]);
      const ids = [
        credencial(proyecto, 'admin', 'formulario', `${origen}/app/login`, CANARIO),
        credencial(proyecto, 'admin-sso', 'sso', `${origen}/app/sso`, CANARIO),
        credencial(
          proyecto,
          'admin-enlace',
          'token-url',
          '',
          sitio.autenticacion.emitirEnlace('admin', { reutilizable: true, token: CANARIO }),
        ),
      ];
      const ejecucionesHechas: string[] = [];
      for (const id of ids) ejecucionesHechas.push(await escanear(proyecto, id));

      // El asistido: la persona escribe la contraseña en la ventana, que la muestra como texto.
      const asistido = credencial(proyecto, 'admin-asistido', 'asistido', `${origen}/app/login`);
      const lanzada = ejecuciones.lanzarEscaneo(proyecto, asistido);
      if (lanzada.resultado !== 'encolada') throw new Error(lanzada.motivo);
      await expect
        .poll(() => app.ventana()?.contexto.pages()[0]?.url() ?? '', { timeout: 60_000 })
        .toContain('/app/login');
      const ventana = app.ventana()?.contexto.pages()[0];
      if (!ventana) throw new Error('No se abrió la ventana');
      await ventana.locator('#usuario').fill(USUARIOS_APP.admin.usuario);
      await ventana.locator('#clave').fill(CANARIO);
      // Control dentro del test: en el login, la contraseña estuvo a la vista y el OCR la lee.
      const pantallaDelLogin = await ventana.screenshot({
        type: 'jpeg',
        quality: 70,
        timeout: 10_000,
      });
      expect(contiene(await ocr.leer(pantallaDelLogin), CANARIO)).toBe(true);
      await ventana.locator('button[type=submit]').click();
      await expect
        .poll(
          () => ejecuciones.listar(proyecto).find((e) => e.id === lanzada.ejecucionId)?.estado,
          {
            timeout: 240_000,
          },
        )
        .toBe('finalizada');
      ejecucionesHechas.push(lanzada.ejecucionId);

      for (const id of ejecucionesHechas) {
        const { fotogramas, capturas, textos } = await evidenciasDe(id);
        // Hubo video, capturas, traza y HAR: el test no pasa porque no se grabó nada.
        expect(fotogramas.length, id).toBeGreaterThan(0);
        expect(capturas.length, id).toBeGreaterThan(0);
        expect(textos.map((t) => t.tipo)).toEqual(expect.arrayContaining(['traza', 'har']));
        // Entró de verdad: la traza tiene la página con sesión.
        expect(textos.find((t) => t.tipo === 'traza')?.texto).toContain('/app/informes');

        expect(enTexto(textos.map((t) => t.texto).join('\n'), CANARIO), id).toEqual([]);
        // Con testigo: cada imagen con algo dibujado tiene que haberse leído (e2e/ocr-texto.ts).
        await esperarSinSecretos(ocr, [...fotogramas, ...capturas], [CANARIO], `ts06-${id}`);
      }
    });
  },
);

test(
  'control positivo de TS-06: un video grabado con el canario a la vista lo tiene, y el OCR lo encuentra',
  { tag: ['@seguridad', '@ocr', '@lento'] },
  async () => {
    await conApp(async (app) => {
      const proyecto = app.crearProyecto('Visible', '/evidencias/visible', [], { maxPaginas: 1 });
      const id = await app.escanear(proyecto, null);
      const { fotogramas, lista } = await app.evidenciasDe(id);
      expect(lista.some((e) => e.tipo === 'video')).toBe(true);
      expect(algunoContiene(await leidos(fotogramas), CANARIO)).toBe(true);
    });
  },
);

test(
  'EVI-02 y EVI-07: se tapan las contraseñas y los selectores sensibles; una página sin fallas no deja video',
  { tag: ['@seguridad', '@ocr', '@lento'] },
  async () => {
    await conApp(async (app) => {
      const proyecto = app.crearProyecto('Ficha', '/evidencias/', [], {
        selectoresSensibles: ['.dato-sensible'],
        maxProfundidad: 1,
      });
      const id = await app.escanear(proyecto, null);

      const ficha = dePagina(app, id, '/evidencias/ficha');
      expect(ficha.map((e) => e.tipo).sort()).toEqual(['captura', 'snapshot-dom', 'video']);
      const captura = await app.evidencias.vista(ficha.find((e) => e.tipo === 'captura')?.id ?? '');
      if (captura?.tipo !== 'imagen') throw new Error('sin captura');
      const [leido = ''] = await leidos([Buffer.from(captura.datos)]);
      // Control: el OCR lee la captura (lo que no está tapado se ve).
      expect(contiene(leido, DATOS.nombre)).toBe(true);
      expect(contiene(leido, DATOS.nota)).toBe(true);
      await esperarSinSecretos(
        ocr,
        [Buffer.from(captura.datos)],
        [DATOS.documento, DATOS.email, DATOS.telefono],
        'evi02-ficha',
      );
      // Control de EVI-05: sin el modo datos sensibles, el valor de un campo se lee en la captura.
      const formulario = await app.evidencias.vista(
        dePagina(app, id, '/evidencias/formulario').find((e) => e.tipo === 'captura')?.id ?? '',
      );
      if (formulario?.tipo !== 'imagen') throw new Error('sin captura del formulario');
      const [leidoFormulario = ''] = await leidos([Buffer.from(formulario.datos)]);
      expect(contiene(leidoFormulario, valorDeCampo(1))).toBe(true);

      // El snapshot: texto, con lo sensible vaciado.
      const snapshot = await app.evidencias.vista(
        ficha.find((e) => e.tipo === 'snapshot-dom')?.id ?? '',
      );
      if (snapshot?.tipo !== 'texto') throw new Error('sin snapshot');
      expect(snapshot.texto).toContain(DATOS.nombre);
      expect(snapshot.texto).toContain('[ENMASCARADO]');
      for (const dato of [
        DATOS.documento,
        DATOS.email,
        DATOS.telefono,
        DATOS.clave,
        DATOS.oculto,
      ]) {
        expect(snapshot.texto, dato).not.toContain(dato);
      }
      expect(snapshot.texto).not.toMatch(/<script>[^<]/);

      // EVI-07: la página sin fallas no tiene video ni captura.
      expect(dePagina(app, id, '/evidencias/limpia')).toEqual([]);
    });
  },
);

test(
  'control de EVI-02: sin selectores sensibles, el OCR lee el documento en la captura',
  { tag: ['@seguridad', '@ocr', '@lento'] },
  async () => {
    await conApp(async (app) => {
      const proyecto = app.crearProyecto('Sin selectores', '/evidencias/ficha', [], {
        maxPaginas: 1,
      });
      const id = await app.escanear(proyecto, null);
      const { capturas } = await app.evidenciasDe(id);
      expect(algunoContiene(await leidos(capturas), DATOS.documento)).toBe(true);
    });
  },
);

test(
  'EVI-05: con el modo datos sensibles, sin video ni snapshots, y todos los campos tapados',
  { tag: ['@seguridad', '@ocr', '@lento'] },
  async () => {
    await conApp(async (app) => {
      const proyecto = app.crearProyecto('Sensible', '/evidencias/', [], {
        modoDatosSensibles: true,
        maxProfundidad: 1,
      });
      const id = await app.escanear(proyecto, null);
      const { lista, capturas, textos } = await app.evidenciasDe(id);
      expect(lista.some((e) => e.tipo === 'video' || e.tipo === 'snapshot-dom')).toBe(false);
      expect(lista.filter((e) => e.tipo === 'captura').every((e) => e.modoSensible)).toBe(true);
      expect(capturas.length).toBeGreaterThanOrEqual(2);
      const enCapturas = await leidos(capturas);
      // Control: la captura se lee.
      expect(algunoContiene(enCapturas, DATOS.nombre)).toBe(true);
      await esperarSinSecretos(
        ocr,
        capturas,
        [
          DATOS.nota,
          ...Array.from({ length: CAMPOS_DEL_FORMULARIO }, (_, i) => valorDeCampo(i + 1)),
        ],
        'evi05',
      );
      expect(textos.find((t) => t.tipo === 'traza')?.texto).not.toContain('"clase":"snapshot"');
    });
  },
);

/** Las firmas de los formatos de imagen y video, y lo que deja la grabación de Playwright. */
const IMAGEN_O_VIDEO = /\.(png|jpe?g|webm|mp4|trace|har|network)$/i;
function esImagenOVideo(ruta: string): boolean {
  if (IMAGEN_O_VIDEO.test(ruta)) return true;
  try {
    const inicio = readFileSync(ruta).subarray(0, 8);
    return (
      (inicio[0] === 0xff && inicio[1] === 0xd8 && inicio[2] === 0xff) ||
      inicio.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) ||
      inicio.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))
    );
  } catch {
    return false;
  }
}

/**
 * EVI-04, falla cerrado: antes de una captura, el runner pregunta al principal qué textos tienen un secreto.
 * Si la respuesta no llega a tiempo (una máquina lenta o cargada), la captura no se toma: nunca una sin tapar.
 * La página `/evidencias/visible` muestra el canario, que es el secreto de una credencial del proyecto: solo
 * se tapa si llega la respuesta. Lo que se mira son las capturas; el video no se tapa nunca, por diseño
 * (EXP-02: se marca «puede contener datos sensibles» y el modo datos sensibles lo apaga).
 */
async function escanearLaPaginaConElCanario(
  app: AppEnProceso,
): Promise<{ id: string; resumen: () => ResumenEjecucion | undefined }> {
  const proyecto = app.crearProyecto('Canario a la vista', '/evidencias/visible', [], {
    maxPaginas: 1,
  });
  app.credencial(proyecto, 'admin', 'formulario', `${app.origen}/app/login`, CANARIO);
  const id = await app.escanear(proyecto, null);
  return { id, resumen: () => app.ejecuciones.listar(proyecto).find((e) => e.id === id)?.resumen };
}

const capturasDe = async (app: AppEnProceso, ejecucionId: string): Promise<Buffer[]> => {
  const capturas: Buffer[] = [];
  for (const e of app.evidencias.listar(ejecucionId).filter((x) => x.tipo === 'captura')) {
    const vista = await app.evidencias.vista(e.id);
    if (vista?.tipo === 'imagen') capturas.push(Buffer.from(vista.datos));
  }
  return capturas;
};

/** Lo que registró el log técnico de la app de prueba. */
const registroDe = (app: AppEnProceso): string =>
  readdirSync(path.join(app.datos, 'logs'))
    .map((n) => readFileSync(path.join(app.datos, 'logs', n), 'utf8'))
    .join('\n');

for (const [caso, respuesta] of [
  ['cortada', 'cortar'],
  ['tardía (después del límite del runner)', { demoraMs: 7_000 }],
] as const) {
  test(
    `EVI-04: con la respuesta sobre qué tapar ${caso}, la captura se omite, se registra y se informa`,
    { tag: ['@seguridad', '@ocr', '@lento'] },
    async () => {
      await conApp(async (app) => {
        const { id, resumen: leerResumen } = await escanearLaPaginaConElCanario(app);
        // Falla cerrado: ninguna captura, así que ninguna puede mostrar el canario sin tapar.
        expect(await capturasDe(app, id)).toEqual([]);
        const resumen = leerResumen();
        expect(resumen?.capturasOmitidas).toBe(1);
        expect(resumen?.capturas).toBe(0);
        // El log dice qué pasó, con el ID y el motivo, nunca la URL.
        const registro = registroDe(app);
        expect(registro).toContain('evidencia.captura-omitida');
        expect(registro).toContain('mascaras-sin-respuesta');
        expect(registro).toContain(id);
        expect(registro).not.toContain('/evidencias/visible');
        // Una respuesta tardía no se usa después: sigue sin haber captura.
        expect(app.evidencias.listar(id).some((e) => e.tipo === 'captura')).toBe(false);
      }, respuesta);
    },
  );
}

test(
  'control de EVI-04: con la respuesta a tiempo, la captura se guarda con el canario tapado y el testigo se lee',
  { tag: ['@seguridad', '@ocr', '@lento'] },
  async () => {
    await conApp(async (app) => {
      const { id, resumen: leerResumen } = await escanearLaPaginaConElCanario(app);
      const capturas = await capturasDe(app, id);
      expect(capturas).toHaveLength(1);
      // Cada captura muestra el testigo del sandbox y no el canario: estaba a la vista y se tapó.
      await esperarSinSecretos(ocr, capturas, [CANARIO], 'evi04-a-tiempo');
      expect(leerResumen()?.capturasOmitidas).toBe(0);
    });
  },
);

/**
 * Punto 6 (diagnóstico del nocturno, issue #38): mirar el disco en un instante fijo es una carrera, porque lo
 * que graba en segundo plano escribe cuando quiere. El principal y su control usan **el mismo punto de
 * sincronización** (la página con el dato ya se dibujó y se registró) y **la misma ventana**: el control
 * espera hasta `VENTANA_PUNTO_6_MS` a que el dato aparezca en disco, y el principal sigue buscando al menos
 * ese tiempo después del punto de sincronización (y otra vez al final, con el runner ya cerrado). Así el
 * control demuestra que en esa ventana el dato estaría en disco si no lo protegiéramos.
 */
const VENTANA_PUNTO_6_MS = 15_000;

/**
 * Busca las marcas, y las imágenes o videos, en una carpeta, **sin bloquear**: en este archivo la app y el
 * runner corren en el mismo proceso que el test, y una búsqueda sincrónica los frena (medido: recorrer el
 * temporal del sistema llevaba unos 3,7 s por vuelta, la corrida pasaba a unos 2 minutos, y el runner llegaba
 * a quedarse sin la respuesta para tapar la captura). Cada archivo se lee una sola vez.
 */
async function buscarSinBloquear(
  carpeta: string,
  marcas: readonly string[],
  hallado: Set<string>,
  opciones: { desde?: number; saltear?: string; nombre: (ruta: string) => string },
): Promise<void> {
  const buscadas = marcas.map((m) => [m, Buffer.from(m)] as const);
  const recorrer = async (actual: string): Promise<void> => {
    let nombres: string[];
    try {
      nombres = await readdir(actual);
    } catch {
      return;
    }
    for (const nombre of nombres) {
      const ruta = path.join(actual, nombre);
      if (opciones.saltear && ruta.startsWith(opciones.saltear)) continue;
      try {
        const info = await stat(ruta);
        if (info.isDirectory()) {
          await recorrer(ruta);
          continue;
        }
        if (info.mtimeMs < (opciones.desde ?? 0)) continue;
        const contenido = await readFile(ruta);
        if (esImagenOVideoPorContenido(ruta, contenido)) {
          hallado.add(`imagen o video: ${opciones.nombre(ruta)}`);
        }
        for (const [marca, bytes] of buscadas) {
          if (contenido.includes(bytes)) hallado.add(`${marca} en ${opciones.nombre(ruta)}`);
        }
      } catch {
        // Se borró mientras se miraba, o es de otro proceso y está abierto.
      }
    }
  };
  await recorrer(carpeta);
}

function esImagenOVideoPorContenido(ruta: string, contenido: Buffer): boolean {
  if (IMAGEN_O_VIDEO.test(ruta)) return true;
  const inicio = contenido.subarray(0, 8);
  return (
    (inicio[0] === 0xff && inicio[1] === 0xd8 && inicio[2] === 0xff) ||
    inicio.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) ||
    inicio.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))
  );
}

function archivos(carpeta: string, desde = 0): string[] {
  const salida: string[] = [];
  const recorrer = (actual: string) => {
    let nombres: string[];
    try {
      nombres = readdirSync(actual);
    } catch {
      return;
    }
    for (const nombre of nombres) {
      const ruta = path.join(actual, nombre);
      try {
        const info = statSync(ruta);
        if (info.isDirectory()) recorrer(ruta);
        else if (info.mtimeMs >= desde) salida.push(ruta);
      } catch {
        // Se borró mientras se miraba.
      }
    }
  };
  recorrer(carpeta);
  return salida;
}

test(
  'punto 6: mientras corre con video y traza, nada de la página queda en claro en ningún archivo',
  { tag: ['@seguridad', '@ocr', '@lento'] },
  async () => {
    await conApp(async (app, raiz) => {
      const proyecto = app.crearProyecto('En claro', '/evidencias/', [], {
        selectoresSensibles: ['.dato-sensible'],
        maxProfundidad: 1,
      });
      const inicio = Date.now() - 1000;
      const marcas = [DATOS.nombre, DATOS.nota, DATOS.documento, valorDeCampo(7)];
      const hallado = new Set<string>();
      // Mientras corre, solo donde escribe QAtlas: la carpeta de datos y el perfil de la ejecución (su
      // TEMP, `conTemporal`). Chromium escribe sus temporales ahí, así que el temporal del sistema no recibe
      // nada de la ejecución mientras corre; se recorre una vez al final, con el runner cerrado.
      const mirar = async () => {
        for (const carpeta of [app.datos, app.temporal]) {
          await buscarSinBloquear(carpeta, marcas, hallado, {
            nombre: (ruta) => path.relative(raiz, ruta),
          });
        }
      };
      // Del temporal del sistema, solo lo nuevo y lo que no es del test: el contenido de la página o restos
      // de la grabación de Playwright. Una imagen cualquiera de otro programa no es de la prueba.
      const mirarElSistema = async () => {
        const delSistema = new Set<string>();
        await buscarSinBloquear(temporalDelSistema, marcas, delSistema, {
          desde: inicio,
          saltear: raiz,
          nombre: () => 'el temporal del sistema',
        });
        for (const encontrado of delSistema) {
          if (!encontrado.startsWith('imagen o video')) hallado.add(encontrado);
        }
        for (const ruta of archivos(temporalDelSistema, inicio)) {
          if (!ruta.startsWith(raiz) && /playwright-artifacts|\.webm$|\.trace$/.test(ruta)) {
            hallado.add('restos de la grabación de Playwright en el temporal del sistema');
          }
        }
      };
      const lanzada = app.ejecuciones.lanzarEscaneo(proyecto, null);
      if (lanzada.resultado !== 'encolada') throw new Error(lanzada.motivo);
      /**
       * El punto de sincronización: QAtlas ya registró la captura de `/evidencias/ficha`, la página con el
       * dato. Para entonces la página se dibujó con el dato a la vista, y lo que fuera a escribirlo en
       * segundo plano ya empezó.
       */
      const fichaRegistrada = (): boolean => {
        const ficha = app.ejecuciones
          .detalle(lanzada.ejecucionId)
          ?.paginas.find((p) => new URL(p.url).pathname === '/evidencias/ficha');
        return Boolean(
          ficha &&
          app.evidencias
            .listar(lanzada.ejecucionId)
            .some((e) => e.tipo === 'captura' && e.paginaId === ficha.id),
        );
      };
      let vueltas = 0;
      let sincronizado: number | null = null;
      let terminada = false;
      // Se busca durante toda la corrida y, desde el punto de sincronización, por lo menos la misma ventana
      // que necesita el control.
      while (
        !terminada ||
        sincronizado === null ||
        Date.now() - sincronizado < VENTANA_PUNTO_6_MS
      ) {
        if (sincronizado === null && fichaRegistrada()) sincronizado = Date.now();
        await mirar();
        vueltas += 1;
        const estado = app.ejecuciones
          .listar(proyecto)
          .find((e) => e.id === lanzada.ejecucionId)?.estado;
        terminada = estado === 'finalizada' || estado === 'fallida' || estado === 'cancelada';
        // Terminó sin llegar al punto de sincronización: no se puede afirmar nada.
        if (terminada && sincronizado === null && !fichaRegistrada()) break;
        await new Promise((listo) => setTimeout(listo, 250));
      }
      expect(
        sincronizado,
        'no se llegó al punto de sincronización: la captura de /evidencias/ficha no se registró',
      ).not.toBeNull();
      // Otra vez al final, con el runner y su navegador ya cerrados: nada sigue escribiendo.
      await expect.poll(() => app.runnersTerminados(), { timeout: 30_000 }).toBe(true);
      await mirar();
      await mirarElSistema();
      // Se miró de verdad mientras corría, y la ejecución grabó: hay video y capturas cifrados.
      expect(vueltas).toBeGreaterThan(5);
      const { lista } = await app.evidenciasDe(lanzada.ejecucionId);
      expect(lista.map((e) => e.tipo)).toEqual(
        expect.arrayContaining(['video', 'captura', 'traza', 'har']),
      );
      expect([...hallado]).toEqual([]);
    });
  },
);

test(
  'control del punto 6: la traza de Playwright sí deja la página en claro, y la búsqueda la encuentra',
  { tag: ['@seguridad', '@ocr', '@lento'] },
  async () => {
    // Lo que QAtlas no usa: la grabación de Playwright escribe mientras graba (ADR 036 y 037).
    const carpeta = crearCarpetaDePrueba();
    const navegador = await chromium.launch({ ...opcionesChromium(), tracesDir: carpeta });
    try {
      const contexto = await navegador.newContext();
      // Con la traza de Playwright Test activa, ya está empezada y escribe en el mismo `tracesDir`.
      await contexto.tracing.start({ snapshots: true }).catch(() => undefined);
      const pagina = await contexto.newPage();
      await pagina.goto(`${sitio.url}/evidencias/ficha`, { timeout: 10_000 });
      // El mismo punto de sincronización que el principal: la página con el dato, dibujada y registrada
      // (acá, una captura; en el principal, la captura que guarda QAtlas).
      await expect(pagina.getByText(DATOS.nombre)).toBeVisible({ timeout: 10_000 });
      await pagina.screenshot({ timeout: 10_000 });
      // Sin parar la traza: la traza escribe en segundo plano. Se espera, con la misma ventana que usa el
      // principal, a que el dato aparezca en disco.
      await expect
        .poll(() => archivosCon(carpeta, DATOS.nombre).length, {
          timeout: VENTANA_PUNTO_6_MS,
          message:
            'el control no pudo demostrar que la búsqueda funciona: la traza de Playwright no dejó el dato en disco dentro de la ventana',
        })
        .toBeGreaterThan(0);
      expect(archivos(carpeta).some(esImagenOVideo)).toBe(true);
    } finally {
      await navegador.close();
      rmSync(carpeta, { recursive: true, force: true, maxRetries: 3 });
    }
  },
);

// Último: corre después de los afterAll del archivo (e2e/procesos.ts).
vigilarProcesos(test, import.meta.filename);

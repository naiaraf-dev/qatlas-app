import type { CDPSession, Page } from 'playwright-core';
import { describe, expect, it } from 'vitest';
import type { MensajeDelRunner, OpcionesEvidencias } from '../protocolo';
import {
  EXPRESION_ESPERAR_PINTADO,
  EXPRESION_TEXTOS_VISIBLES,
  Grabacion,
  MAX_FOTOGRAMAS_EN_VUELO,
} from './grabacion';

/**
 * La grabación del lado del runner, con una página falsa: el orden de los fotogramas y de las
 * confirmaciones se fija acá, sin depender de cuánto tarde nada (f5).
 */

const OPCIONES: OpcionesEvidencias = {
  video: true,
  snapshots: false,
  capturas: true,
  traza: false,
  selectoresSensibles: ['.dni'],
  enmascararFormularios: false,
  maxCapturas: 200,
};

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 1]);

function paginaFalsa(opciones: { capturaFalla?: boolean } = {}) {
  let alFotograma: ((f: { data: Buffer }) => void) | undefined;
  const mascaras: string[][] = [];
  const pagina = {
    on: () => undefined,
    screencast: {
      start: (o: { onFrame: (f: { data: Buffer }) => void }) => {
        alFotograma = o.onFrame;
        return Promise.resolve({});
      },
      stop: () => Promise.resolve(),
    },
    locator: (selector: string) => ({ selector, count: () => Promise.resolve(1) }),
    screenshot: (o: { mask: { selector: string }[] }) => {
      mascaras.push(o.mask.map((m) => m.selector));
      return opciones.capturaFalla ? Promise.reject(new Error('selector')) : Promise.resolve(PNG);
    },
  } as unknown as Page;
  return {
    pagina,
    fotograma: () => alFotograma?.({ data: JPEG }),
    mascaras,
  };
}

const cdp = {} as CDPSession;

/** El texto visible de la página falsa: dos elementos. El segundo tiene «un secreto». */
const TEXTOS = [
  { xpath: '/html[1]/body[1]/p[1]', texto: 'Hola' },
  { xpath: '/html[1]/body[1]/p[2]', texto: 'clave de soporte' },
];
const mundo = (() => Promise.resolve(TEXTOS)) as unknown as ConstructorParameters<
  typeof Grabacion
>[2];

/**
 * El segundo parámetro es lo que contesta el «proceso principal» cuando le preguntan qué tapar. Null:
 * no contesta.
 */
function grabar(opciones = OPCIONES, responder: number[] | null = [1]) {
  const enviados: MensajeDelRunner[] = [];
  const grabacion: Grabacion = new Grabacion(
    opciones,
    (m) => {
      enviados.push(m);
      if (m.tipo === 'textos-de-captura' && responder) {
        queueMicrotask(() => {
          grabacion.mascaras(m.solicitud, responder);
        });
      }
    },
    mundo,
  );
  return { grabacion, enviados };
}

describe('Fotogramas (f5)', () => {
  it('con el principal atrasado se descartan, se cuentan y el siguiente dice dónde', async () => {
    const { grabacion, enviados } = grabar();
    const { pagina, fotograma } = paginaFalsa();
    await grabacion.vincular(pagina);
    grabacion.iniciarTramo('http://app.example.test/');
    for (let i = 0; i < MAX_FOTOGRAMAS_EN_VUELO + 5; i++) fotograma();
    const fotogramas = () =>
      enviados.filter(
        (m): m is Extract<MensajeDelRunner, { tipo: 'fotograma' }> => m.tipo === 'fotograma',
      );
    expect(fotogramas()).toHaveLength(MAX_FOTOGRAMAS_EN_VUELO);
    // El principal confirma tres: entran tres más; el primero lleva los cinco perdidos.
    grabacion.procesados(3);
    fotograma();
    fotograma();
    expect(fotogramas()).toHaveLength(MAX_FOTOGRAMAS_EN_VUELO + 2);
    expect(fotogramas().map((m) => m.perdidosAntes)).toEqual([
      ...Array<number>(MAX_FOTOGRAMAS_EN_VUELO).fill(0),
      5,
      0,
    ]);
    fotograma();
    fotograma(); // descartado: ya no hay lugar
    await grabacion.terminarTramo(pagina, cdp, { hallazgos: 0, errorNavegacion: false });
    expect(enviados.at(-1)).toEqual({
      tipo: 'tramo-fin',
      tramo: 1,
      errorNavegacion: false,
      perdidos: 6,
      perdidosAlFinal: 1,
    });
  });

  it('las capturas salen aunque los fotogramas se estén descartando', async () => {
    const { grabacion, enviados } = grabar();
    const { pagina, fotograma } = paginaFalsa();
    await grabacion.vincular(pagina);
    grabacion.iniciarTramo('http://app.example.test/');
    for (let i = 0; i < MAX_FOTOGRAMAS_EN_VUELO * 2; i++) fotograma();
    await grabacion.terminarTramo(pagina, cdp, { hallazgos: 1, errorNavegacion: false });
    expect(enviados.filter((m) => m.tipo === 'captura')).toHaveLength(1);
  });

  it('fuera de un tramo no se manda nada', async () => {
    const { grabacion, enviados } = grabar();
    const { pagina, fotograma } = paginaFalsa();
    await grabacion.vincular(pagina);
    fotograma();
    expect(enviados).toEqual([]);
  });

  it('sin video (modo datos sensibles) no hay screencast', async () => {
    const { grabacion, enviados } = grabar({ ...OPCIONES, video: false });
    const { pagina, fotograma } = paginaFalsa();
    await grabacion.vincular(pagina);
    grabacion.iniciarTramo('http://app.example.test/');
    fotograma();
    expect(enviados.filter((m) => m.tipo === 'fotograma')).toEqual([]);
  });
});

describe('Capturas (EVI-02 y EVI-05)', () => {
  it('antes de capturar espera el pintado (fuentes y cuadros), y si la señal falla captura igual', async () => {
    for (const falla of [false, true]) {
      const pedidas: string[] = [];
      const registrar = ((_cdp: CDPSession, expresion: string) => {
        pedidas.push(expresion);
        if (expresion === EXPRESION_ESPERAR_PINTADO) {
          return falla ? Promise.reject(new Error('sin señal')) : Promise.resolve(true);
        }
        return Promise.resolve(TEXTOS);
      }) as unknown as ConstructorParameters<typeof Grabacion>[2];
      const enviados: MensajeDelRunner[] = [];
      const grabacion: Grabacion = new Grabacion(
        OPCIONES,
        (m) => {
          enviados.push(m);
          if (m.tipo === 'textos-de-captura') {
            queueMicrotask(() => {
              grabacion.mascaras(m.solicitud, [1]);
            });
          }
        },
        registrar,
      );
      const { pagina } = paginaFalsa();
      await grabacion.vincular(pagina);
      grabacion.iniciarTramo('http://app.example.test/');
      await grabacion.terminarTramo(pagina, cdp, { hallazgos: 1, errorNavegacion: false });
      // Primero la señal, después los textos visibles; y la captura sale.
      expect(pedidas.indexOf(EXPRESION_ESPERAR_PINTADO)).toBe(0);
      expect(pedidas.indexOf(EXPRESION_TEXTOS_VISIBLES)).toBe(1);
      expect(
        enviados.filter((m) => m.tipo === 'captura'),
        String(falla),
      ).toHaveLength(1);
    }
    // Control de la expresión: espera las fuentes y dos cuadros.
    expect(EXPRESION_ESPERAR_PINTADO).toContain('document.fonts.ready');
    expect(EXPRESION_ESPERAR_PINTADO.match(/requestAnimationFrame/g)).toHaveLength(2);
  });

  it('sin respuesta del principal sobre qué tapar, no hay captura (falla cerrado), y se informa', async () => {
    const { grabacion, enviados } = grabar(OPCIONES, null);
    const { pagina } = paginaFalsa();
    await grabacion.vincular(pagina);
    grabacion.iniciarTramo('http://app.example.test/');
    await grabacion.terminarTramo(pagina, cdp, { hallazgos: 1, errorNavegacion: false });
    expect(enviados.filter((m) => m.tipo === 'captura')).toEqual([]);
    expect(enviados.filter((m) => m.tipo === 'captura-omitida')).toEqual([
      { tipo: 'captura-omitida', tramo: 1, motivo: 'mascaras-sin-respuesta' },
    ]);
  }, 15_000);

  it('una respuesta tardía de una captura omitida nunca tapa la siguiente con otra lista de textos', async () => {
    // La primera página no recibe respuesta a tiempo. En la segunda, antes de su respuesta llega la
    // tardía de la primera, con «nada que tapar»: si se usara, el secreto de la segunda quedaría a la vista.
    const enviados: MensajeDelRunner[] = [];
    const grabacion: Grabacion = new Grabacion(
      OPCIONES,
      (m) => {
        enviados.push(m);
        if (m.tipo === 'textos-de-captura' && m.solicitud === 2) {
          queueMicrotask(() => {
            grabacion.mascaras(1, []);
            grabacion.mascaras(2, [1]);
          });
        }
      },
      mundo,
    );
    const { pagina, mascaras } = paginaFalsa();
    await grabacion.vincular(pagina);
    grabacion.iniciarTramo('http://app.example.test/uno');
    await grabacion.terminarTramo(pagina, cdp, { hallazgos: 1, errorNavegacion: false });
    grabacion.iniciarTramo('http://app.example.test/dos');
    await grabacion.terminarTramo(pagina, cdp, { hallazgos: 1, errorNavegacion: false });
    expect(enviados.filter((m) => m.tipo === 'captura')).toHaveLength(1);
    // La captura de la segunda página tapa el elemento con el secreto: la tardía no se usó.
    expect(mascaras).toHaveLength(1);
    expect(mascaras[0]).toContain(`xpath=${TEXTOS[1]?.xpath ?? ''}`);
    expect(enviados.find((m) => m.tipo === 'captura-omitida')).toEqual({
      tipo: 'captura-omitida',
      tramo: 1,
      motivo: 'mascaras-sin-respuesta',
    });
  }, 15_000);

  it('sin poder leer los textos, o si la captura falla, se omite e informa el motivo', async () => {
    const sinLectura = (() =>
      Promise.reject(new Error('sin mundo'))) as unknown as ConstructorParameters<
      typeof Grabacion
    >[2];
    const enviadosA: MensajeDelRunner[] = [];
    const a = new Grabacion(OPCIONES, (m) => enviadosA.push(m), sinLectura);
    const paginaA = paginaFalsa().pagina;
    await a.vincular(paginaA);
    a.iniciarTramo('http://app.example.test/');
    await a.terminarTramo(paginaA, cdp, { hallazgos: 1, errorNavegacion: false });
    expect(enviadosA.find((m) => m.tipo === 'captura-omitida')).toMatchObject({
      motivo: 'mascaras-sin-lectura',
    });

    const { grabacion, enviados } = grabar();
    const { pagina } = paginaFalsa({ capturaFalla: true });
    await grabacion.vincular(pagina);
    grabacion.iniciarTramo('http://app.example.test/');
    await grabacion.terminarTramo(pagina, cdp, { hallazgos: 1, errorNavegacion: false });
    expect(enviados.find((m) => m.tipo === 'captura-omitida')).toMatchObject({
      motivo: 'captura-error',
    });
    expect(enviados.filter((m) => m.tipo === 'captura')).toEqual([]);
  });

  it('tapan las contraseñas y los selectores sensibles; solo de páginas con hallazgos', async () => {
    const { grabacion, enviados } = grabar();
    const { pagina, mascaras } = paginaFalsa();
    await grabacion.vincular(pagina);
    grabacion.iniciarTramo('http://app.example.test/a');
    await grabacion.terminarTramo(pagina, cdp, { hallazgos: 0, errorNavegacion: false });
    grabacion.iniciarTramo('http://app.example.test/b');
    await grabacion.terminarTramo(pagina, cdp, { hallazgos: 2, errorNavegacion: false });
    expect(mascaras).toEqual([['input[type=password]', '.dni', 'xpath=/html[1]/body[1]/p[2]']]);
    // El principal recibió los textos visibles para decidir, y nada más.
    expect(enviados.find((m) => m.tipo === 'textos-de-captura')).toEqual({
      tipo: 'textos-de-captura',
      tramo: 2,
      solicitud: 1,
      textos: ['Hola', 'clave de soporte'],
    });
    expect(enviados.find((m) => m.tipo === 'captura')).toMatchObject({ tramo: 2, enmascarados: 3 });
  });

  it('con el modo datos sensibles, además todos los campos de formulario', async () => {
    const { grabacion } = grabar({ ...OPCIONES, enmascararFormularios: true });
    const { pagina, mascaras } = paginaFalsa();
    await grabacion.vincular(pagina);
    grabacion.iniciarTramo('http://app.example.test/');
    await grabacion.terminarTramo(pagina, cdp, { hallazgos: 1, errorNavegacion: false });
    expect(mascaras[0]).toContain(
      'input, textarea, select, [contenteditable]:not([contenteditable="false"])',
    );
  });

  it('si no se puede tapar (un selector inválido), no hay captura: nunca una sin tapar', async () => {
    const { grabacion, enviados } = grabar();
    const { pagina } = paginaFalsa({ capturaFalla: true });
    await grabacion.vincular(pagina);
    grabacion.iniciarTramo('http://app.example.test/');
    await grabacion.terminarTramo(pagina, cdp, { hallazgos: 1, errorNavegacion: false });
    expect(enviados.filter((m) => m.tipo === 'captura')).toEqual([]);
  });

  it('respeta el máximo de capturas', async () => {
    const { grabacion, enviados } = grabar({ ...OPCIONES, maxCapturas: 1 });
    const { pagina } = paginaFalsa();
    await grabacion.vincular(pagina);
    for (const ruta of ['a', 'b', 'c']) {
      grabacion.iniciarTramo(`http://app.example.test/${ruta}`);
      await grabacion.terminarTramo(pagina, cdp, { hallazgos: 1, errorNavegacion: false });
    }
    expect(enviados.filter((m) => m.tipo === 'captura')).toHaveLength(1);
  });

  it('una página que no navegó no tiene captura: mostraría la anterior', async () => {
    const { grabacion, enviados } = grabar();
    const { pagina } = paginaFalsa();
    await grabacion.vincular(pagina);
    grabacion.iniciarTramo('http://app.example.test/');
    await grabacion.terminarTramo(pagina, cdp, { hallazgos: 1, errorNavegacion: true });
    expect(enviados.filter((m) => m.tipo === 'captura')).toEqual([]);
  });
});

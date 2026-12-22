/**
 * Reportes de bug y exportación guiada (3.9, 6.5, CU-05, ADR 048), en el proceso principal, con el destino, el
 * PDF y las capturas simulados. Datos inventados; el canario es el secreto de una credencial del proyecto.
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  agregarPaginaVisitada,
  insertarEjecucion,
  leerAuditoria,
  registrarAparicion,
  type BaseCifrada,
} from '@qatlas/db';
import { redactarTexto, type TextoRedactado } from '@qatlas/redaction';
import { EXCLUSIONES_POR_DEFECTO, PROYECTO_POR_DEFECTO } from '@qatlas/shared';
import { ServicioBoveda } from '../boveda/servicio';
import { contextoDetalle } from '../ejecuciones/servicio';
import { evidenciasEnReportes } from '../evidencias/retencion';
import { ProyectoDeSoloLectura, ServicioProyectos } from '../proyectos/servicio';
import { generarContrasenaPaquete } from '@qatlas/crypto';
import { abrirPaquete, PaqueteInvalido } from '@qatlas/importers/paquete';
import { CABECERA_VIDEO, registroFotograma } from '@qatlas/importers/video';
import { ServicioEvidencias } from '../evidencias/servicio';
import {
  supervisar,
  type ProcesoHijo,
  type Reloj as RelojImportador,
  type ResultadoAislado,
} from '../paquetes/aislado';
import { cifrarPaquete } from '../paquetes/escribir';
import { ServicioPaquetes } from '../paquetes/servicio';
import type { Destinos } from './destino';
import { chunksDePng, codificarPng, decodificarPng, type ImagenRgba } from './png';
import { ServicioReportes } from './servicio';
import { escribirZip, leerZip } from './zip';
import { derivaciones } from '../boveda/derivacion-rapida.solo-tests';

// Prueba lógica, no la derivación: Argon2id real queda en los tests de criptografía
// (derivacion-rapida.solo-tests.ts y security-tests/derivacion-rapida-aislada.test.ts).
vi.mock('@qatlas/crypto', async (importarOriginal) =>
  (await import('../boveda/derivacion-rapida.solo-tests')).conDerivacionRapida(importarOriginal),
);
// Testigo: la derivación que se usó fue la rápida.
afterAll(() => {
  expect(derivaciones.cantidad).toBeGreaterThan(0);
});

const CONTRASENA = 'tigre-morado-bajo-la-lluvia-73';
const CANARIO = ['CANARIO', 'reporte', '8f3a', 'b21c'].join('-');
const t = (texto: string): TextoRedactado => redactarTexto(texto).texto;

let carpeta: string;
let boveda: ServicioBoveda;
let proyectos: ServicioProyectos;
let escritos: { nombre: string; datos: Buffer }[];
let sincronizado: boolean;
let htmlDelPdf: string[];
let capturas: Map<string, Buffer>;
let desarrollo: Map<string, { tipo: 'traza' | 'har'; datos: Buffer }>;
let paraPaquete: Map<string, { tipo: 'video' | 'snapshot-dom'; datos: Buffer }>;
let contrasenas: string[];

const destinos: Destinos = {
  elegir: (nombre) => Promise.resolve({ ruta: `destino-falso/${nombre}`, sincronizado }),
  escribir: (ruta, datos) => {
    escritos.push({ nombre: ruta, datos: Buffer.from(datos) });
    return Promise.resolve();
  },
};

const copia = <T extends { datos: Buffer }>(valor: T | undefined): T | null =>
  valor ? { ...valor, datos: Buffer.from(valor.datos) } : null;

const servicio = () =>
  new ServicioReportes({
    boveda,
    proyectos,
    evidencias: {
      capturaPng: (id) =>
        Promise.resolve(capturas.get(id) ? Buffer.from(capturas.get(id) ?? []) : null),
      // Copias, como las que descifra el servicio real: la exportación las pone en cero al terminar.
      archivoDeDesarrollo: (id) => Promise.resolve(copia(desarrollo.get(id))),
      contenidoParaPaquete: (id) => Promise.resolve(copia(paraPaquete.get(id))),
    },
    mostrarContrasena: (contrasena) => {
      contrasenas.push(contrasena);
      return Promise.resolve();
    },
    destinos,
    renderizarPdf: (html) => {
      htmlDelPdf.push(html);
      return Promise.resolve(Buffer.from('%PDF-falso'));
    },
    fuentes: () => ({ inter: Buffer.from('inter'), mono: Buffer.from('mono') }),
  });

beforeEach(async () => {
  carpeta = mkdtempSync(path.join(os.tmpdir(), 'qatlas-reportes-'));
  boveda = new ServicioBoveda({ carpeta });
  await boveda.crear(CONTRASENA, false);
  proyectos = new ServicioProyectos(boveda);
  escritos = [];
  sincronizado = false;
  htmlDelPdf = [];
  capturas = new Map();
  desarrollo = new Map();
  paraPaquete = new Map();
  contrasenas = [];
});

afterEach(() => {
  boveda.bloquear();
  rmSync(carpeta, { recursive: true, force: true });
});

function crearProyecto(nombre = 'Tienda Demo'): string {
  const entrada = {
    ...PROYECTO_POR_DEFECTO,
    nombre,
    descripcion: '',
    urlBase: 'http://localhost:5173/',
    dominios: ['localhost'],
    puertosLocales: [],
    exclusiones: [...EXCLUSIONES_POR_DEFECTO],
    selectoresSensibles: [],
    dominiosAutenticacion: [],
  };
  const { declaracion } = proyectos.validar(entrada);
  if (!declaracion) throw new Error('inválido');
  const creado = proyectos.crear(entrada, { aceptada: true, ...declaracion });
  if (creado.resultado !== 'creado') throw new Error('no se creó');
  const credencial = proyectos.guardarCredencial({
    proyectoId: creado.id,
    nombre: 'Prueba',
    rol: 'admin',
    estrategia: 'formulario',
    usuario: 'ana@example.com',
    urlLogin: 'http://localhost:5173/login',
    pasosLogin: [{ accion: 'click', selector: 'button' }],
    secreto: CANARIO,
    indicadorExito: { tipo: 'aparece', selector: '#panel' },
  });
  if (credencial.resultado !== 'guardada') throw new Error('sin credencial');
  return creado.id;
}

/** Un PNG RGBA de prueba: rojo a la izquierda, verde a la derecha. */
const PNG = codificarPng({
  ancho: 20,
  alto: 10,
  datos: Uint8Array.from(
    { length: 20 * 10 * 4 },
    (_, i) => [i % 80 < 40 ? 200 : 30, i % 80 < 40 ? 30 : 200, 30, 255][i % 4] ?? 0,
  ),
});

/** Un hallazgo con una aparición (detalle cifrado) y, si se pide, una captura de su página. */
function hallazgo(
  proyectoId: string,
  datos: {
    tipo?: string;
    detalle?: string;
    conCaptura?: boolean;
    secretos?: number;
    /** Además, una evidencia de cada tipo de la ejecución: traza, HAR y video. */
    conDesarrollo?: boolean;
  } = {},
): {
  hallazgoId: string;
  ocurrenciaId: string;
  capturaId: string | null;
  traza?: string;
  har?: string;
  video?: string;
} {
  return boveda.conAcceso((base: BaseCifrada) => {
    const ejecucionId = crypto.randomUUID();
    insertarEjecucion(base, {
      id: ejecucionId,
      proyectoId,
      tipo: 'escaneo',
      objetivoId: proyectoId,
      navegador: 'chromium',
      estado: 'finalizada',
      resumen: {},
      credencialId: null,
      rol: null,
    });
    const paginaId = agregarPaginaVisitada(base, {
      proyectoId,
      ejecucionId,
      url: t('http://localhost:5173/excepcion-js'),
      urlCompletaCifrada: null,
      statusHttp: 200,
      tiempoCargaMs: 10,
      profundidad: 0,
    });
    const ocurrenciaId = crypto.randomUUID();
    const hallazgoId = registrarAparicion(
      base,
      {
        proyectoId,
        ejecucionId,
        tipo: datos.tipo ?? 'error-javascript',
        severidad: 'alta',
        titulo: t('Excepción de JavaScript no capturada'),
        url: t('http://localhost:5173/excepcion-js'),
        clave: t(`msj:${ocurrenciaId}`),
        huella: `h1:${ocurrenciaId}`,
        alcance: t('http://localhost:5173/excepcion-js'),
        versionNormalizacion: 2,
        estado: 'nuevo',
        estadoPrevio: null,
        aparicion: 'nueva',
        ocurrencia: {
          id: ocurrenciaId,
          urlOrigen: null,
          detalleCifrado: proyectos.cifrarDato(
            proyectoId,
            contextoDetalle(proyectoId, ocurrenciaId),
            datos.detalle ?? 'Error: Excepción plantada en el sandbox',
          ),
          secretosRedactados: datos.secretos ?? 0,
          paginaVisitadaId: paginaId,
        },
      },
      null,
    );
    let capturaId: string | null = null;
    if (datos.conCaptura) {
      capturaId = crypto.randomUUID();
      const ahora = new Date().toISOString();
      base
        .prepare(
          `INSERT INTO evidencia (id, created_at, updated_at, proyecto_id, ejecucion_id, pagina_visitada_id, tipo,
             archivo, semilla, tamano) VALUES (?, ?, ?, ?, ?, ?, 'captura', ?, ?, ?)`,
        )
        .run(
          capturaId,
          ahora,
          ahora,
          proyectoId,
          ejecucionId,
          paginaId,
          `${capturaId}.qev`,
          Buffer.alloc(32),
          PNG.length,
        );
      capturas.set(capturaId, PNG);
    }
    const otras: Record<string, string> = {};
    if (datos.conDesarrollo) {
      for (const tipo of ['traza', 'har', 'video'] as const) {
        const id = crypto.randomUUID();
        const ahora = new Date().toISOString();
        base
          .prepare(
            `INSERT INTO evidencia (id, created_at, updated_at, proyecto_id, ejecucion_id, pagina_visitada_id, tipo,
               archivo, semilla, tamano, puede_tener_datos_sensibles) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            id,
            ahora,
            ahora,
            proyectoId,
            ejecucionId,
            paginaId,
            tipo,
            `${id}.qev`,
            Buffer.alloc(32),
            10,
            tipo === 'video' ? 1 : 0,
          );
        if (tipo !== 'video') {
          desarrollo.set(id, {
            tipo,
            datos: Buffer.from(
              tipo === 'har' ? '{"log":{"version":"1.2","entries":[]}}' : '{"eventos":[]}',
            ),
          });
        }
        otras[tipo] = id;
      }
    }
    return { hallazgoId, ocurrenciaId, capturaId, ...otras };
  });
}

const todoEnClaro = () =>
  boveda.conAcceso((base) =>
    JSON.stringify(
      ['reporte_bug', 'reporte_hallazgo', 'exportacion', 'auditoria', 'hallazgo'].map((tabla) =>
        base.prepare(`SELECT * FROM ${tabla}`).all(),
      ),
    ),
  );

describe('Crear un reporte (CU-05)', () => {
  it('precargado desde el hallazgo; el hallazgo pasa a reportado; el contenido va cifrado', () => {
    const proyecto = crearProyecto();
    const { hallazgoId } = hallazgo(proyecto, { conCaptura: true });
    const creado = servicio().crear([hallazgoId]);
    if (creado.resultado !== 'creado') throw new Error(creado.motivo);
    const reporte = servicio().obtener(creado.reporteId);
    expect(reporte?.contenido.titulo).toBe('[/excepcion-js] Excepción de JavaScript no capturada');
    expect(reporte?.contenido.pasos).toEqual(['Abrir http://localhost:5173/excepcion-js']);
    expect(reporte?.contenido.obtenido).toContain('Excepción plantada en el sandbox');
    expect(reporte?.hallazgos.map((h) => h.estado)).toEqual(['reportado']);
    expect(todoEnClaro()).not.toContain('Pasos');
    expect(todoEnClaro()).not.toContain('Excepción plantada');
    const crear = boveda
      .conAcceso((b) => leerAuditoria(b))
      .find((a) => a.accion === 'reporte.crear');
    expect(crear?.detalle).toEqual({ proyectoId: proyecto, cantidad: 1 });
  });

  it('no desde un descartado, ni con hallazgos de dos proyectos', () => {
    const a = crearProyecto('A');
    const b = crearProyecto('B');
    const enA = hallazgo(a).hallazgoId;
    const enB = hallazgo(b).hallazgoId;
    expect(servicio().crear([enA, enB])).toEqual({
      resultado: 'rechazada',
      motivo: 'otro-proyecto',
    });
    boveda.conAcceso((base) =>
      base.prepare(`UPDATE hallazgo SET estado = 'descartado' WHERE id = ?`).run(enA),
    );
    expect(servicio().crear([enA])).toEqual({ resultado: 'rechazada', motivo: 'no-corresponde' });
  });
});

describe('Guardar: redacción y detector en el texto del reporte (EVI-04, TS-01)', () => {
  it('el secreto de una credencial escrito en el reporte se redacta, cuenta como alerta y no queda en claro', () => {
    const proyecto = crearProyecto();
    const { hallazgoId } = hallazgo(proyecto);
    const creado = servicio().crear([hallazgoId]);
    if (creado.resultado !== 'creado') throw new Error('no se creó');
    const actual = servicio().obtener(creado.reporteId);
    if (!actual) throw new Error('sin reporte');
    const guardado = servicio().guardar(creado.reporteId, {
      severidad: 'critica',
      contenido: { ...actual.contenido, obtenido: `Se ve la clave ${CANARIO} en la pantalla` },
    });
    expect(guardado?.alertasDetector).toBeGreaterThan(0);
    expect(guardado?.contenido.obtenido).not.toContain(CANARIO);
    expect(servicio().obtener(creado.reporteId)?.contenido.obtenido).not.toContain(CANARIO);
    expect(todoEnClaro()).not.toContain(CANARIO);
  });
});

describe('Exportar (3.9)', () => {
  function reporteCon(opciones: Parameters<typeof hallazgo>[1] = {}) {
    const proyecto = crearProyecto();
    const h = hallazgo(proyecto, opciones);
    const creado = servicio().crear([h.hallazgoId]);
    if (creado.resultado !== 'creado') throw new Error('no se creó');
    return { proyecto, reporteId: creado.reporteId, ...h };
  }

  it('RN-REP-01: sin ninguna evidencia no se exporta; el detalle de la aparición sí cuenta como evidencia', async () => {
    const { reporteId, ocurrenciaId } = reporteCon();
    expect(await servicio().exportar(reporteId, 'markdown', [], false)).toEqual({
      resultado: 'rechazada',
      motivo: 'sin-evidencia',
    });
    expect(await servicio().exportar(reporteId, 'markdown', [ocurrenciaId], false)).toEqual({
      resultado: 'exportado',
    });
    const markdown = escritos[0]?.datos.toString('utf8') ?? '';
    expect(markdown).toContain('Sin capturas: la evidencia es el detalle de cada aparición.');
    expect(markdown).toContain('Excepción plantada en el sandbox');
  });

  it('una evidencia que no es del reporte se rechaza', async () => {
    const { reporteId } = reporteCon();
    expect(await servicio().exportar(reporteId, 'markdown', [crypto.randomUUID()], false)).toEqual({
      resultado: 'rechazada',
      motivo: 'evidencia-ajena',
    });
  });

  it('RN-REP-03: con secretos redactados sin revisar pide confirmación explícita, y la registra', async () => {
    const { reporteId, ocurrenciaId } = reporteCon({ secretos: 2 });
    expect(await servicio().exportar(reporteId, 'markdown', [ocurrenciaId], false)).toEqual({
      resultado: 'rechazada',
      motivo: 'requiere-confirmacion',
    });
    expect(escritos).toHaveLength(0);
    expect(await servicio().exportar(reporteId, 'markdown', [ocurrenciaId], true)).toEqual({
      resultado: 'exportado',
    });
    expect(
      boveda.conAcceso((b) => b.prepare('SELECT alertas_confirmadas AS a FROM exportacion').get()),
    ).toEqual({ a: 1 });
  });

  it('el registro y la auditoría dicen qué, cuándo, en qué formato y si estaba sincronizado; nunca la ruta', async () => {
    sincronizado = true;
    const { reporteId, ocurrenciaId, proyecto } = reporteCon();
    await servicio().exportar(reporteId, 'markdown', [ocurrenciaId], false);
    const fila = boveda.conAcceso((b) => b.prepare('SELECT * FROM exportacion').get()) as Record<
      string,
      unknown
    >;
    expect(fila).toMatchObject({ formato: 'markdown', destino_sincronizado: 1 });
    expect(JSON.stringify(fila)).not.toContain('destino-falso');
    const auditoria = boveda
      .conAcceso((b) => leerAuditoria(b))
      .find((a) => a.accion === 'reporte.exportar');
    expect(auditoria?.detalle).toEqual({ proyectoId: proyecto, campos: ['markdown'], cantidad: 1 });
    expect(todoEnClaro()).not.toContain('destino-falso');
  });

  it('ZIP: nombres por ID, «no está cifrado», y la captura sin metadatos aunque el original los traiga', async () => {
    const { reporteId, capturaId } = reporteCon({ conCaptura: true });
    if (!capturaId) throw new Error('sin captura');
    await servicio().exportar(reporteId, 'zip', [capturaId], false);
    const entradas = leerZip(escritos[0]?.datos ?? Buffer.alloc(0));
    expect(entradas.map((e) => e.nombre)).toEqual([
      'reporte.md',
      'leeme.txt',
      `evidencias/${capturaId}.png`,
    ]);
    expect(Buffer.from(entradas[1]?.datos ?? []).toString('utf8')).toContain('no está cifrado');
    expect(chunksDePng(entradas[2]?.datos ?? Buffer.alloc(0))).toEqual(['IHDR', 'IDAT', 'IEND']);
    expect(Buffer.from(entradas[0]?.datos ?? []).toString('utf8')).toContain(
      `](evidencias/${capturaId}.png)`,
    );
  });

  it('PDF: el documento tiene CSP, título genérico, nada de afuera, y las imágenes y fuentes adentro', async () => {
    const { reporteId, capturaId } = reporteCon({ conCaptura: true });
    if (!capturaId) throw new Error('sin captura');
    await servicio().exportar(reporteId, 'pdf', [capturaId], false);
    const [html] = htmlDelPdf;
    expect(html).toContain('<title>Reporte de QAtlas</title>');
    expect(html).toContain("default-src 'none'");
    expect(html).not.toMatch(/\b(src|href)="https?:/);
    expect(html).not.toMatch(/url\(https?:/);
    expect(html).toContain('src="data:image/png;base64,');
    expect(html).not.toMatch(/<script/i);
  });

  it('un PDF que no se pudo generar no sale (falla cerrado)', async () => {
    const { reporteId, ocurrenciaId } = reporteCon();
    const fallido = new ServicioReportes({
      boveda,
      proyectos,
      evidencias: {
        capturaPng: () => Promise.resolve(null),
        archivoDeDesarrollo: () => Promise.resolve(null),
        contenidoParaPaquete: () => Promise.resolve(null),
      },
      mostrarContrasena: () => Promise.resolve(),
      destinos,
      renderizarPdf: () => Promise.reject(new Error('no se pudo limpiar')),
      fuentes: () => ({ inter: Buffer.alloc(0), mono: Buffer.alloc(0) }),
    });
    expect(await fallido.exportar(reporteId, 'pdf', [ocurrenciaId], false)).toEqual({
      resultado: 'rechazada',
      motivo: 'no-se-pudo-generar',
    });
    expect(escritos).toHaveLength(0);
  });
});

describe('Traza, HAR y video (EXP-02, EXP-05; semana 9b)', () => {
  function conDesarrollo() {
    const proyecto = crearProyecto();
    const h = hallazgo(proyecto, { conCaptura: true, conDesarrollo: true });
    const creado = servicio().crear([h.hallazgoId]);
    if (creado.resultado !== 'creado') throw new Error('no se creó');
    return { reporteId: creado.reporteId, ...h };
  }

  it('por defecto solo captura y detalle; traza y HAR «para desarrollo»; el video solo en el paquete', () => {
    const { reporteId, har, traza, video } = conDesarrollo();
    const evidencias = servicio().obtener(reporteId)?.evidencias ?? [];
    const de = (id: string | undefined) => evidencias.find((e) => e.id === id);
    expect(de(har)).toMatchObject({
      porDefecto: false,
      paraDesarrollo: true,
      salidas: ['zip', 'paquete'],
    });
    expect(de(traza)).toMatchObject({ porDefecto: false, paraDesarrollo: true });
    expect(de(video)).toMatchObject({
      porDefecto: false,
      salidas: ['paquete'],
      puedeTenerDatosSensibles: true,
    });
    expect(
      evidencias
        .filter((e) => e.porDefecto)
        .map((e) => e.clase)
        .sort(),
    ).toEqual(['captura', 'detalle']);
  });

  it('en el ZIP van como .har y como traza de QAtlas, y el Markdown los lista para desarrollo', async () => {
    const { reporteId, har, traza, ocurrenciaId } = conDesarrollo();
    expect(
      await servicio().exportar(reporteId, 'zip', [ocurrenciaId, har ?? '', traza ?? ''], false),
    ).toEqual({ resultado: 'exportado' });
    const entradas = leerZip(escritos[0]?.datos ?? Buffer.alloc(0));
    const nombres = entradas.map((e) => e.nombre);
    expect(nombres).toContain(`desarrollo/${har ?? ''}.har`);
    expect(nombres).toContain(`desarrollo/${traza ?? ''}-traza.json`);
    const md = Buffer.from(entradas[0]?.datos ?? []).toString('utf8');
    expect(md).toContain('## Para desarrollo');
  });

  it('ni el PDF ni el Markdown llevan traza o HAR; ningún formato lleva el video', async () => {
    const { reporteId, har, video, ocurrenciaId } = conDesarrollo();
    for (const formato of ['pdf', 'markdown'] as const) {
      expect(
        await servicio().exportar(reporteId, formato, [ocurrenciaId, har ?? ''], false),
      ).toEqual({
        resultado: 'rechazada',
        motivo: 'formato-no-admite',
      });
    }
    expect(await servicio().exportar(reporteId, 'zip', [ocurrenciaId, video ?? ''], false)).toEqual(
      {
        resultado: 'rechazada',
        motivo: 'formato-no-admite',
      },
    );
    expect(escritos).toHaveLength(0);
  });
});

describe('Captura anotada: tapar destruye, en el proceso principal', () => {
  const pixel = (img: ImagenRgba, x: number, y: number) => [
    ...img.datos.subarray((y * img.ancho + x) * 4, (y * img.ancho + x) * 4 + 4),
  ];

  it('aunque la interfaz mande la imagen sin tapar, lo pedido sale tapado y sin metadatos', async () => {
    const proyecto = crearProyecto();
    const { hallazgoId, capturaId } = hallazgo(proyecto, { conCaptura: true });
    const creado = servicio().crear([hallazgoId]);
    if (creado.resultado !== 'creado' || !capturaId) throw new Error('sin reporte');
    expect(
      await servicio().exportarCaptura(creado.reporteId, capturaId, PNG, [
        { x: 2, y: 2, ancho: 6, alto: 6 },
      ]),
    ).toEqual({
      resultado: 'exportado',
    });
    const salida = escritos[0]?.datos ?? Buffer.alloc(0);
    expect(chunksDePng(salida)).toEqual(['IHDR', 'IDAT', 'IEND']);
    const img = decodificarPng(salida);
    expect(pixel(img, 4, 4)).toEqual([0, 0, 0, 255]);
    // Control: fuera del recuadro, la imagen es la original.
    expect(pixel(img, 15, 4)).toEqual([30, 200, 30, 255]);
  });

  it('otra captura, otro tamaño o algo que no es PNG: se rechaza', async () => {
    const proyecto = crearProyecto();
    const { hallazgoId, capturaId } = hallazgo(proyecto, { conCaptura: true });
    const creado = servicio().crear([hallazgoId]);
    if (creado.resultado !== 'creado' || !capturaId) throw new Error('sin reporte');
    const chica = codificarPng({ ancho: 2, alto: 2, datos: new Uint8Array(16) });
    expect(
      await servicio().exportarCaptura(creado.reporteId, crypto.randomUUID(), PNG, []),
    ).toMatchObject({ motivo: 'evidencia-ajena' });
    expect(await servicio().exportarCaptura(creado.reporteId, capturaId, chica, [])).toMatchObject({
      motivo: 'imagen-invalida',
    });
    expect(
      await servicio().exportarCaptura(creado.reporteId, capturaId, Buffer.from('<svg/>'), []),
    ).toMatchObject({
      motivo: 'imagen-invalida',
    });
    expect(escritos).toHaveLength(0);
  });
});

describe('Retención y borrado criptográfico', () => {
  it('EVI-06: las evidencias de hallazgos incluidos en reportes no vencen; control: las otras sí', () => {
    const proyecto = crearProyecto();
    const reportado = hallazgo(proyecto, { conCaptura: true });
    const suelto = hallazgo(proyecto, { conCaptura: true });
    servicio().crear([reportado.hallazgoId]);
    const protegidas = boveda.conAcceso((b) => evidenciasEnReportes(b));
    expect(protegidas.has(reportado.capturaId ?? '')).toBe(true);
    expect(protegidas.has(suelto.capturaId ?? '')).toBe(false);
  });

  it('TS-10: al eliminar el proyecto, sus reportes y exportaciones desaparecen', async () => {
    const proyecto = crearProyecto();
    const { hallazgoId, ocurrenciaId } = hallazgo(proyecto);
    const creado = servicio().crear([hallazgoId]);
    if (creado.resultado !== 'creado') throw new Error('no se creó');
    await servicio().exportar(creado.reporteId, 'markdown', [ocurrenciaId], false);
    proyectos.eliminar(proyecto, 'Tienda Demo');
    for (const tabla of ['reporte_bug', 'reporte_hallazgo', 'exportacion']) {
      expect(
        boveda.conAcceso((b) => b.prepare(`SELECT COUNT(*) AS n FROM ${tabla}`).get()),
        tabla,
      ).toEqual({ n: 0 });
    }
    expect(servicio().obtener(creado.reporteId)).toBeNull();
  });
});

// --- Paquete cifrado (semana 9b, ADR 050) ------------------------------------------------------------

/** Un video válido del contenedor propio: un fotograma con firma JPEG. */
const VIDEO = Buffer.concat([
  CABECERA_VIDEO,
  registroFotograma(0, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0xff, 0xd9])),
]);

/** El importador, en este proceso: la misma función que corre en el proceso aislado. */
async function enProceso(paquete: Uint8Array, clave: Uint8Array): Promise<ResultadoAislado> {
  try {
    const { manifiesto, archivos, videos } = await abrirPaquete(
      Buffer.from(paquete),
      Buffer.from(clave),
    );
    return {
      tipo: 'listo',
      manifiesto,
      archivos: [...archivos].map(([id, datos]) => ({ id, datos: new Uint8Array(datos) })),
      videos: [...videos].map(([id, datos]) => ({ id, ...datos })),
    };
  } catch (error) {
    return {
      tipo: 'invalido',
      motivo: error instanceof PaqueteInvalido ? error.motivo : 'formato',
    };
  }
}

function importador(paquete: Buffer | null, abrirAislado = enProceso) {
  let elegido = 0;
  const servicioPaquetes = new ServicioPaquetes({
    boveda,
    proyectos,
    evidencias: new ServicioEvidencias(boveda, proyectos, carpeta),
    elegirPaquete: () => {
      elegido += 1;
      return Promise.resolve(
        paquete ? { resultado: 'leido', datos: Buffer.from(paquete) } : { resultado: 'cancelado' },
      );
    },
    abrirAislado,
  });
  return { servicioPaquetes, elegido: () => elegido };
}

async function paqueteExportado() {
  const proyecto = crearProyecto();
  const h = hallazgo(proyecto, { conCaptura: true, conDesarrollo: true });
  if (h.video) paraPaquete.set(h.video, { tipo: 'video', datos: VIDEO });
  const creado = servicio().crear([h.hallazgoId]);
  if (creado.resultado !== 'creado') throw new Error('no se creó');
  const elegidas = [h.ocurrenciaId, h.capturaId ?? '', h.har ?? '', h.video ?? ''];
  const resultado = await servicio().exportarPaquete(creado.reporteId, elegidas, false);
  if (resultado.resultado !== 'exportado') throw new Error(JSON.stringify(resultado));
  const paquete = escritos.at(-1)?.datos ?? Buffer.alloc(0);
  return { proyecto, reporteId: creado.reporteId, paquete, contrasena: contrasenas.at(-1) ?? '' };
}

const cantidad = (tabla: string) =>
  boveda.conAcceso(
    (b) => (b.prepare(`SELECT COUNT(*) AS n FROM ${tabla}`).get() as { n: number }).n,
  );

describe('Paquete cifrado: exportar (ADR 050)', () => {
  it('cifrado, con el video y lo de desarrollo; la contraseña se muestra una vez y no queda en ningún lado', async () => {
    const { paquete, contrasena, reporteId } = await paqueteExportado();
    expect(escritos.at(-1)?.nombre).toMatch(/\.qatlas-paquete$/);
    expect(contrasenas).toHaveLength(1);
    expect(contrasena).toMatch(/^([A-Z2-7]{4}-){6}[A-Z2-7]{2}$/);
    const texto = paquete.toString('latin1');
    expect(texto.startsWith('QATP')).toBe(true);
    for (const enClaro of ['Excepción plantada', 'manifest.json', 'IHDR', contrasena]) {
      expect(texto).not.toContain(enClaro);
    }
    expect(todoEnClaro()).not.toContain(contrasena);
    const fila = boveda.conAcceso((b) =>
      b.prepare('SELECT formato, nivel FROM exportacion WHERE reporte_id = ?').get(reporteId),
    );
    expect(fila).toEqual({ formato: 'paquete', nivel: 'completo' });
  });

  it('dos paquetes del mismo reporte tienen contraseñas distintas', async () => {
    const { reporteId } = await paqueteExportado();
    const ids = servicio()
      .obtener(reporteId)
      ?.evidencias.filter((e) => e.porDefecto)
      .map((e) => e.id);
    await servicio().exportarPaquete(reporteId, ids ?? [], false);
    expect(new Set(contrasenas).size).toBe(2);
  });
});

describe('Paquete cifrado: importar (ENT-01, ENT-06, ENT-08)', () => {
  it('a un proyecto nuevo de solo lectura, con todo lo que tenía, redactado y cifrado', async () => {
    const { paquete, contrasena, proyecto: origen } = await paqueteExportado();
    const { servicioPaquetes } = importador(paquete);
    const resultado = await servicioPaquetes.importar(
      contrasena.toLowerCase().replaceAll('-', ' '),
    );
    if (resultado.resultado !== 'importado') throw new Error(JSON.stringify(resultado));
    expect(resultado.proyectoId).not.toBe(origen);
    expect(proyectos.esDeSoloLectura(resultado.proyectoId)).toBe(true);
    const recibido = servicio().obtener(resultado.reporteId);
    expect(recibido?.estado).toBe('recibido');
    expect(recibido?.contenido.titulo).toBe('[/excepcion-js] Excepción de JavaScript no capturada');
    expect(recibido?.hallazgos.map((h) => h.titulo)).toEqual([
      'Excepción de JavaScript no capturada',
    ]);
    expect(recibido?.recibido?.detalles[0]?.texto).toContain('Excepción plantada');
    expect(recibido?.evidencias.map((e) => e.clase).sort()).toEqual(['captura', 'har', 'video']);
    expect(recibido?.evidencias.every((e) => e.salidas.length === 0)).toBe(true);
    // Las evidencias recibidas se descifran con la clave del proyecto nuevo.
    const evidencias = new ServicioEvidencias(boveda, proyectos, carpeta);
    const captura = recibido?.evidencias.find((e) => e.clase === 'captura');
    expect((await evidencias.vista(captura?.id ?? ''))?.tipo).toBe('imagen');
    // Del archivo, solo el hash (ENT-06).
    const hash = createHash('sha256').update(paquete).digest('hex');
    expect(
      boveda.conAcceso((b) => b.prepare('SELECT hash_sha256 AS h FROM paquete_recibido').get()),
    ).toEqual({ h: hash });
    expect(todoEnClaro()).not.toContain('Excepción plantada');
    const auditoria = boveda
      .conAcceso((b) => leerAuditoria(b))
      .find((a) => a.accion === 'paquete.importar');
    expect(auditoria?.detalle).toEqual({ proyectoId: resultado.proyectoId, cantidad: 4 });
  });

  it('lo recibido es de solo lectura: no se edita, no se autoriza, no se escanea, no se reexporta', async () => {
    const { paquete, contrasena } = await paqueteExportado();
    const resultado = await importador(paquete).servicioPaquetes.importar(contrasena);
    if (resultado.resultado !== 'importado') throw new Error('no se importó');
    const { proyectoId, reporteId } = resultado;
    expect(() => {
      proyectos.exigirAutorizacion(proyectoId);
    }).toThrow(ProyectoDeSoloLectura);
    expect(() =>
      proyectos.guardarCredencial({
        proyectoId,
        nombre: 'x',
        rol: 'x',
        estrategia: 'formulario',
        usuario: 'ana@example.com',
        urlLogin: 'https://example.test/login',
        pasosLogin: [],
        indicadorExito: null,
        secreto: 'x',
      }),
    ).toThrow(ProyectoDeSoloLectura);
    const actual = servicio().obtener(reporteId);
    if (!actual) throw new Error('sin reporte');
    expect(() =>
      servicio().guardar(reporteId, { severidad: 'baja', contenido: actual.contenido }),
    ).toThrow(ProyectoDeSoloLectura);
    expect(await servicio().exportar(reporteId, 'markdown', [], false)).toEqual({
      resultado: 'rechazada',
      motivo: 'solo-lectura',
    });
    // Control: se puede eliminar.
    const nombre = proyectos.obtener(proyectoId)?.nombre ?? '';
    expect(proyectos.eliminar(proyectoId, nombre)).toEqual({ resultado: 'eliminado' });
  });

  it('EVI-06: lo recibido no vence mientras exista su proyecto', async () => {
    const { paquete, contrasena } = await paqueteExportado();
    const resultado = await importador(paquete).servicioPaquetes.importar(contrasena);
    if (resultado.resultado !== 'importado') throw new Error('no se importó');
    const recibidas = boveda.conAcceso((b) =>
      b.prepare('SELECT id FROM evidencia WHERE proyecto_id = ?').all(resultado.proyectoId),
    ) as { id: string }[];
    expect(recibidas.length).toBeGreaterThan(0);
    const protegidas = boveda.conAcceso((b) => evidenciasEnReportes(b));
    expect(recibidas.every((e) => protegidas.has(e.id))).toBe(true);
  });

  it('una contraseña mal formada se rechaza antes de abrir el archivo', async () => {
    const { servicioPaquetes, elegido } = importador(Buffer.from('nada'));
    expect(await servicioPaquetes.importar('corta')).toEqual({
      resultado: 'rechazada',
      motivo: 'contrasena-invalida',
    });
    expect(elegido()).toBe(0);
  });

  it('paquetes rotos o alterados: se rechazan y no queda nada guardado', async () => {
    const { paquete, contrasena } = await paqueteExportado();
    const proyectosAntes = cantidad('proyecto');
    const cambiar = (posicion: number, valor: number) => {
      const copia = Buffer.from(paquete);
      copia[posicion] = valor;
      return copia;
    };
    const casos: [string, Buffer, string, string?][] = [
      ['contraseña equivocada', paquete, 'contrasena-o-alterado', generarContrasenaPaquete()],
      [
        'un byte del cuerpo cambiado',
        cambiar(paquete.length - 40, (paquete.at(-40) ?? 0) ^ 1),
        'contrasena-o-alterado',
      ],
      ['el salt cambiado', cambiar(20, (paquete[20] ?? 0) ^ 1), 'contrasena-o-alterado'],
      ['truncado', paquete.subarray(0, paquete.length - 100), 'contrasena-o-alterado'],
      ['otra versión', cambiar(4, 9), 'version'],
      ['otra marca', cambiar(0, 0x58), 'formato'],
      ['parámetros por debajo del piso', cambiar(6, 0), 'formato'],
      ['vacío', Buffer.alloc(0), 'formato'],
    ];
    for (const [caso, datos, motivo, otra] of casos) {
      expect(await importador(datos).servicioPaquetes.importar(otra ?? contrasena), caso).toEqual({
        resultado: 'rechazada',
        motivo,
      });
    }
    expect(cantidad('proyecto')).toBe(proyectosAntes);
    expect(cantidad('paquete_recibido')).toBe(0);
  });

  it('manifiesto o archivos inválidos dentro de un paquete bien cifrado: se rechazan', async () => {
    const contrasena = generarContrasenaPaquete();
    const id = crypto.randomUUID();
    const manifiesto = {
      formato: 'qatlas-paquete',
      version: 1,
      reporte: {
        severidad: 'alta',
        contenido: {
          titulo: 'Un bug',
          pasos: ['Abrir https://example.test/'],
          esperado: 'Que cargue',
          obtenido: 'No carga',
          entorno: {
            url: 'https://example.test/',
            navegador: 'x',
            viewport: 'x',
            fecha: 'x',
            ejecucionId: 'x',
          },
        },
        hallazgos: [
          {
            tipo: 'error-http',
            severidad: 'alta',
            titulo: 'Error 500',
            url: 'https://example.test/',
          },
        ],
      },
      evidencias: [
        {
          id,
          clase: 'captura',
          texto: null,
          secretosRedactados: 0,
          revisionPendiente: false,
          puedeTenerDatosSensibles: false,
        },
      ],
    };
    const armar = (m: unknown, archivos: { nombre: string; datos: Buffer }[]) =>
      cifrarPaquete(
        escribirZip([
          { nombre: 'manifest.json', datos: Buffer.from(JSON.stringify(m)) },
          ...archivos,
        ]),
        contrasena,
      );
    const png = { nombre: `evidencias/${id}.png`, datos: PNG };
    const casos: [string, Promise<Buffer>, string][] = [
      ['control: así, se importa', armar(manifiesto, [png]), 'importado'],
      [
        'un campo de más en el manifiesto',
        armar({ ...manifiesto, script: 'x' }, [png]),
        'manifiesto',
      ],
      [
        'un campo de más en una evidencia',
        armar({ ...manifiesto, evidencias: [{ ...manifiesto.evidencias[0], ruta: 'C:/x' }] }, [
          png,
        ]),
        'manifiesto',
      ],
      ['otra versión en el manifiesto', armar({ ...manifiesto, version: 2 }, [png]), 'manifiesto'],
      [
        'un archivo que no está en el manifiesto',
        armar(manifiesto, [png, { nombre: 'extra.txt', datos: Buffer.from('x') }]),
        'manifiesto',
      ],
      ['falta el archivo de una evidencia', armar(manifiesto, []), 'manifiesto'],
      [
        'la captura no es un PNG (SVG)',
        armar(manifiesto, [{ ...png, datos: Buffer.from('<svg onload="x"/>') }]),
        'archivo-invalido',
      ],
      [
        'un PNG con la firma bien y el resto roto',
        armar(manifiesto, [
          { ...png, datos: Buffer.concat([PNG.subarray(0, 16), Buffer.alloc(40, 1)]) },
        ]),
        'archivo-invalido',
      ],
      [
        'un HAR sin log',
        armar({ ...manifiesto, evidencias: [{ ...manifiesto.evidencias[0], clase: 'har' }] }, [
          { nombre: `desarrollo/${id}.har`, datos: Buffer.from('{"otro":1}') },
        ]),
        'archivo-invalido',
      ],
      [
        // Un fotograma que no se puede decodificar no rechaza el video: queda como hueco (ADR 050).
        'un video con un fotograma que no es JPEG: se importa, con ese fotograma como hueco',
        armar({ ...manifiesto, evidencias: [{ ...manifiesto.evidencias[0], clase: 'video' }] }, [
          {
            nombre: `evidencias/${id}.qvideo`,
            datos: Buffer.concat([CABECERA_VIDEO, registroFotograma(0, PNG)]),
          },
        ]),
        'importado',
      ],
      [
        'un contenedor de video roto',
        armar({ ...manifiesto, evidencias: [{ ...manifiesto.evidencias[0], clase: 'video' }] }, [
          { nombre: `evidencias/${id}.qvideo`, datos: Buffer.from('QVIDx') },
        ]),
        'archivo-invalido',
      ],
    ];
    for (const [caso, paquete, esperado] of casos) {
      const resultado = await importador(await paquete).servicioPaquetes.importar(contrasena);
      expect(
        resultado.resultado === 'importado'
          ? 'importado'
          : 'motivo' in resultado
            ? resultado.motivo
            : '',
        caso,
      ).toBe(esperado);
    }
    // 13 paquetes, cada uno con Argon2id real al cifrar y al importar: entre 2 y 7 s según la carga.
  }, 60_000);

  it('el importador cortado por tiempo, por memoria o porque se cayó: se rechaza con ese motivo', async () => {
    const { paquete, contrasena } = await paqueteExportado();
    for (const [motivo, esperado] of [
      ['tiempo', 'tiempo-agotado'],
      ['memoria', 'memoria-agotada'],
      ['proceso', 'proceso-fallo'],
    ] as const) {
      const cortado = () => Promise.resolve({ tipo: 'cortado', motivo } as const);
      expect(await importador(paquete, cortado).servicioPaquetes.importar(contrasena)).toEqual({
        resultado: 'rechazada',
        motivo: esperado,
      });
    }
  });

  it('la clave que recibe el importador se pone en cero al terminar', async () => {
    const { paquete, contrasena } = await paqueteExportado();
    let recibida: Uint8Array | undefined;
    const espia = (p: Uint8Array, c: Uint8Array) => {
      recibida = c;
      return enProceso(p, Buffer.from(c));
    };
    await importador(paquete, espia).servicioPaquetes.importar(contrasena);
    expect(recibida?.length).toBe(32);
    expect(recibida?.every((b) => b === 0)).toBe(true);
  });
});

describe('Supervisión del importador aislado', () => {
  function hijoFalso() {
    const oyentes: { mensaje?: (m: unknown) => void; salida?: () => void } = {};
    let muerto = false;
    const enviados: unknown[] = [];
    const hijo: ProcesoHijo = {
      pid: 4242,
      postMessage: (m) => enviados.push(m),
      on: (_evento, oyente) => {
        oyentes.mensaje = oyente;
      },
      once: (_evento, oyente) => {
        oyentes.salida = () => {
          oyente(1);
        };
      },
      kill: () => {
        muerto = true;
        return true;
      },
    };
    return { hijo, oyentes, enviados, muerto: () => muerto };
  }

  function relojFalso() {
    const tareas: { accion: () => void; repetida: boolean; cancelada: boolean }[] = [];
    const reloj: RelojImportador = {
      programar: (accion) => {
        const t = { accion, repetida: false, cancelada: false };
        tareas.push(t);
        return t;
      },
      repetir: (accion) => {
        const t = { accion, repetida: true, cancelada: false };
        tareas.push(t);
        return t;
      },
      cancelar: (t) => {
        (t as { cancelada: boolean }).cancelada = true;
      },
    };
    const correr = (repetidas: boolean) => {
      for (const t of tareas) if (t.repetida === repetidas && !t.cancelada) t.accion();
    };
    return { reloj, correr, tareas };
  }

  const MENSAJE = { paquete: new Uint8Array([1]), clave: new Uint8Array(32) };
  const LIMITES = { milisegundos: 1000, memoriaMiB: 100, intervaloMs: 10 };

  it('se pasa del tiempo: se corta', async () => {
    const f = hijoFalso();
    const r = relojFalso();
    const resultado = supervisar(f.hijo, MENSAJE, LIMITES, () => 10, r.reloj);
    r.correr(false);
    expect(await resultado).toEqual({ tipo: 'cortado', motivo: 'tiempo' });
    expect(f.muerto()).toBe(true);
    expect(r.tareas.every((t) => t.cancelada)).toBe(true);
  });

  it('se pasa de la memoria: se corta; control: por debajo, sigue', async () => {
    const f = hijoFalso();
    const r = relojFalso();
    let kib = 50 * 1024;
    const resultado = supervisar(f.hijo, MENSAJE, LIMITES, () => kib, r.reloj);
    r.correr(true);
    expect(f.muerto()).toBe(false);
    kib = 101 * 1024;
    r.correr(true);
    expect(await resultado).toEqual({ tipo: 'cortado', motivo: 'memoria' });
    expect(f.muerto()).toBe(true);
  });

  it('se cae, o contesta algo que no es del esquema', async () => {
    const caido = hijoFalso();
    const enCaida = supervisar(caido.hijo, MENSAJE, LIMITES, () => null, relojFalso().reloj);
    caido.oyentes.salida?.();
    expect(await enCaida).toEqual({ tipo: 'cortado', motivo: 'proceso' });
    const raro = hijoFalso();
    const enRaro = supervisar(raro.hijo, MENSAJE, LIMITES, () => null, relojFalso().reloj);
    raro.oyentes.mensaje?.({ tipo: 'listo', manifiesto: {}, archivos: [], extra: 1 });
    expect(await enRaro).toEqual({ tipo: 'invalido', motivo: 'formato' });
  });

  it('le manda los bytes y la clave, nunca una contraseña', () => {
    const f = hijoFalso();
    void supervisar(f.hijo, MENSAJE, LIMITES, () => null, relojFalso().reloj);
    expect(f.enviados).toEqual([{ tipo: 'abrir', paquete: MENSAJE.paquete, clave: MENSAJE.clave }]);
  });
});

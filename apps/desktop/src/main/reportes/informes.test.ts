/**
 * La exportación del reporte de ejecución (ADR 049): solo escaneos terminados, confirmación si se
 * redactaron secretos, registro y auditoría sin la ruta. Datos inventados.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { insertarEjecucion, leerAuditoria } from '@qatlas/db';
import {
  EXCLUSIONES_POR_DEFECTO,
  PROYECTO_POR_DEFECTO,
  type IpcResponse,
  type ResumenEjecucion,
} from '@qatlas/shared';
import { ServicioBoveda } from '../boveda/servicio';
import { ServicioProyectos } from '../proyectos/servicio';
import type { Destinos } from './destino';
import { ServicioInformes } from './informes';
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

let carpeta: string;
let boveda: ServicioBoveda;
let proyectos: ServicioProyectos;
let escritos: { ruta: string; datos: Buffer }[];
let cancelar: boolean;

const RESUMEN = {
  paginasVisitadas: 1,
  linksExcluidos: 0,
  conexionesPermitidas: 1,
  conexionesBloqueadas: 0,
  motivo: null,
  hallazgos: 1,
  hallazgosNuevos: 1,
  regresiones: 0,
  posiblementeResueltos: 0,
  detenido: null,
  noRecorridosSoloLectura: 0,
  noRecorridosExclusiones: 0,
  noRecorridosSinWebGL: 0,
  urlsDescartadas: 0,
  websocketDescartados: 0,
  logins: 0,
  loginsInesperados: 0,
  renovaciones: 0,
  secretosRedactados: 0,
  diagnostico: null,
  capturas: 0,
  videos: 0,
  fotogramasPerdidos: 0,
  topesAlcanzados: [],
  capturasOmitidas: 0,
} satisfies ResumenEjecucion;

const destinos: Destinos = {
  elegir: (nombre) =>
    Promise.resolve(cancelar ? null : { ruta: `destino-falso/${nombre}`, sincronizado: true }),
  escribir: (ruta, datos) => {
    escritos.push({ ruta, datos: Buffer.from(datos) });
    return Promise.resolve();
  },
};

beforeEach(async () => {
  carpeta = mkdtempSync(path.join(os.tmpdir(), 'qatlas-informes-'));
  boveda = new ServicioBoveda({ carpeta });
  await boveda.crear(CONTRASENA, false);
  proyectos = new ServicioProyectos(boveda);
  escritos = [];
  cancelar = false;
});

afterEach(() => {
  boveda.bloquear();
  rmSync(carpeta, { recursive: true, force: true });
});

function crearProyecto(): string {
  const entrada = {
    ...PROYECTO_POR_DEFECTO,
    nombre: 'Tienda Demo',
    descripcion: '',
    urlBase: 'https://example.test/',
    dominios: ['example.test'],
    puertosLocales: [],
    exclusiones: [...EXCLUSIONES_POR_DEFECTO],
    selectoresSensibles: [],
    dominiosAutenticacion: [],
  };
  const { declaracion } = proyectos.validar(entrada);
  if (!declaracion) throw new Error('inválido');
  const creado = proyectos.crear(entrada, { aceptada: true, ...declaracion });
  if (creado.resultado !== 'creado') throw new Error('no se creó');
  return creado.id;
}

function ejecucion(proyectoId: string, tipo: 'escaneo' | 'prueba-login' = 'escaneo'): string {
  const id = crypto.randomUUID();
  boveda.conAcceso((base) => {
    insertarEjecucion(base, {
      id,
      proyectoId,
      tipo,
      objetivoId: proyectoId,
      navegador: 'chromium',
      estado: 'finalizada',
      resumen: {},
      credencialId: null,
      rol: null,
    });
  });
  return id;
}

function servicio(
  estado: 'finalizada' | 'en-curso' = 'finalizada',
  secretos = 0,
  renderizarPdf: (html: string) => Promise<Buffer> = () => Promise.resolve(Buffer.from('%PDF-')),
) {
  return new ServicioInformes({
    boveda,
    detalle: (id): IpcResponse<'ejecuciones:detalle'> => ({
      ejecucion: {
        id,
        tipo: 'escaneo',
        estado,
        inicio: '2026-11-28T10:00:00.000Z',
        fin: '2026-11-28T10:01:00.000Z',
        resumen: { ...RESUMEN, secretosRedactados: secretos },
        rol: null,
      },
      conexiones: [],
      hallazgos: [
        {
          id: crypto.randomUUID(),
          tipo: 'error-http',
          severidad: 'alta',
          titulo: 'Error 500',
          url: 'https://example.test/a',
          urlOrigen: null,
          detalle: 'DETALLE-QUE-NO-VA-5531',
          secretosRedactados: 0,
          paginaId: null,
        },
      ],
      paginas: [],
    }),
    comparar: () => ({ resultado: 'rechazada', motivo: 'no-existe' }),
    destinos,
    renderizarPdf,
    fuentes: () => ({ inter: Buffer.from('i'), mono: Buffer.from('m') }),
  });
}

describe('Reporte de ejecución: exportación', () => {
  it('HTML: se escribe, sin el detalle de las apariciones, y queda registrado sin la ruta', async () => {
    const p = crearProyecto();
    const id = ejecucion(p);
    expect(await servicio().exportar(id, 'html', false)).toEqual({ resultado: 'exportado' });
    const html = escritos[0]?.datos.toString('utf8') ?? '';
    expect(html).toContain('Error 500');
    expect(html).not.toContain('DETALLE-QUE-NO-VA-5531');
    const fila = boveda.conAcceso((b) => b.prepare('SELECT * FROM exportacion').get()) as Record<
      string,
      unknown
    >;
    expect(fila).toMatchObject({
      ejecucion_id: id,
      reporte_id: null,
      formato: 'informe-html',
      destino_sincronizado: 1,
    });
    expect(JSON.stringify(fila)).not.toContain('destino-falso');
    const auditoria = boveda
      .conAcceso((b) => leerAuditoria(b))
      .find((a) => a.accion === 'ejecucion.exportar');
    expect(auditoria?.detalle).toEqual({ proyectoId: p, campos: ['html'] });
  });

  it('una prueba de login o una ejecución sin terminar no se reporta', () => {
    const p = crearProyecto();
    expect(servicio().vistaPrevia(ejecucion(p, 'prueba-login'))).toEqual({
      resultado: 'rechazada',
      motivo: 'no-existe',
    });
    expect(servicio('en-curso').vistaPrevia(ejecucion(p))).toEqual({
      resultado: 'rechazada',
      motivo: 'no-terminada',
    });
  });

  it('si la ejecución redactó secretos, pide confirmación (RN-REP-03)', async () => {
    const p = crearProyecto();
    const id = ejecucion(p);
    const conSecretos = servicio('finalizada', 2);
    expect(conSecretos.vistaPrevia(id)).toMatchObject({ alertasSinRevisar: 2, cifrado: false });
    expect(await conSecretos.exportar(id, 'pdf', false)).toEqual({
      resultado: 'rechazada',
      motivo: 'requiere-confirmacion',
    });
    expect(escritos).toHaveLength(0);
    expect(await conSecretos.exportar(id, 'pdf', true)).toEqual({ resultado: 'exportado' });
  });

  it('un PDF que no se pudo generar no sale; cancelar no registra nada', async () => {
    const p = crearProyecto();
    const id = ejecucion(p);
    const fallido = servicio('finalizada', 0, () =>
      Promise.reject(new Error('no se pudo limpiar')),
    );
    expect(await fallido.exportar(id, 'pdf', false)).toEqual({
      resultado: 'rechazada',
      motivo: 'no-se-pudo-generar',
    });
    cancelar = true;
    expect(await servicio().exportar(id, 'html', false)).toEqual({ resultado: 'cancelado' });
    expect(escritos).toHaveLength(0);
    expect(
      boveda.conAcceso((b) => b.prepare('SELECT COUNT(*) AS n FROM exportacion').get()),
    ).toEqual({ n: 0 });
  });
});

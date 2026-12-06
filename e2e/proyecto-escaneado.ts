/**
 * Un proyecto creado y escaneado con la API real de la app (la misma que usa la interfaz), para los E2E
 * que necesitan hallazgos y evidencias sin recorrer los formularios. La señal de terminado es la ejecución,
 * por su ID, finalizada: nunca un tiempo fijo.
 */
import { expect, type Page } from '@playwright/test';
import {
  EXCLUSIONES_POR_DEFECTO,
  PROYECTO_POR_DEFECTO,
  type ProyectoEntrada,
  type QatlasApi,
} from '@qatlas/shared';

export interface OpcionesEscaneo {
  nombre: string;
  /** La URL de inicio, en el sandbox. */
  urlBase: string;
  /** Si viene, una credencial del proyecto con este secreto (el canario de TS-01). */
  secreto?: string;
  urlLogin?: string;
  maxPaginas?: number;
  /**
   * Las líneas del registro de la app (`diagnostico` de `lanzarApp`): si la ejecución falla, el error dice
   * la causa registrada (por ejemplo, `causa=perfil-ruta-larga`).
   */
  registro?: readonly string[];
}

const TERMINADAS = new Set(['finalizada', 'fallida', 'cancelada']);

export async function proyectoEscaneado(
  page: Page,
  opciones: OpcionesEscaneo,
): Promise<{ proyectoId: string; ejecucionId: string }> {
  const proyecto: ProyectoEntrada = {
    ...PROYECTO_POR_DEFECTO,
    nombre: opciones.nombre,
    descripcion: '',
    urlBase: opciones.urlBase,
    dominios: ['127.0.0.1'],
    puertosLocales: [],
    exclusiones: [...EXCLUSIONES_POR_DEFECTO],
    selectoresSensibles: [],
    dominiosAutenticacion: [],
    maxRps: 10,
    maxPaginas: opciones.maxPaginas ?? 4,
    maxProfundidad: 1,
    timeoutPaginaSegundos: 10,
  };
  const ids = await page.evaluate(
    async ({ proyecto: entrada, secreto, urlLogin }) => {
      const { qatlas } = window as unknown as { qatlas: QatlasApi };
      const validado = await qatlas.proyectos.validar({ proyecto: entrada });
      if (!validado.ok || !validado.data.declaracion) throw new Error('proyecto inválido');
      const creado = await qatlas.proyectos.crear({
        proyecto: entrada,
        aceptacion: { aceptada: true, ...validado.data.declaracion },
      });
      if (!creado.ok || creado.data.resultado !== 'creado') throw new Error('no se creó');
      if (secreto) {
        const credencial = await qatlas.credenciales.guardar({
          proyectoId: creado.data.id,
          nombre: 'Prueba',
          rol: 'admin',
          estrategia: 'formulario',
          usuario: 'ana@example.com',
          urlLogin: urlLogin ?? '',
          pasosLogin: [{ accion: 'click', selector: 'button' }],
          indicadorExito: { tipo: 'aparece', selector: '#panel' },
          secreto,
        });
        if (!credencial.ok || credencial.data.resultado !== 'guardada') {
          throw new Error('sin credencial');
        }
      }
      const lanzada = await qatlas.ejecuciones.lanzarEscaneo({
        proyectoId: creado.data.id,
        credencialId: null,
      });
      if (!lanzada.ok || lanzada.data.resultado !== 'encolada') throw new Error('no se lanzó');
      return { proyectoId: creado.data.id, ejecucionId: lanzada.data.ejecucionId };
    },
    { proyecto, secreto: opciones.secreto ?? null, urlLogin: opciones.urlLogin ?? null },
  );
  // La señal: la ejecución, por su ID, terminada. Si terminó mal, se sabe enseguida y no al vencer el plazo.
  let final: { estado: string; motivo: string | null } | undefined;
  await expect
    .poll(
      async () => {
        final = await page.evaluate(async ({ proyectoId, ejecucionId }) => {
          const { qatlas } = window as unknown as { qatlas: QatlasApi };
          const res = await qatlas.ejecuciones.listar({ proyectoId });
          const ejecucion = res.ok ? res.data.find((e) => e.id === ejecucionId) : undefined;
          return ejecucion
            ? { estado: ejecucion.estado, motivo: ejecucion.resumen.motivo }
            : undefined;
        }, ids);
        return final !== undefined && TERMINADAS.has(final.estado);
      },
      { timeout: 120_000, message: 'la ejecución no terminó' },
    )
    .toBe(true);
  const causa = (opciones.registro ?? []).filter((linea) => linea.includes(ids.ejecucionId));
  expect(
    final?.estado,
    `La ejecución terminó «${final?.estado ?? '?'}», motivo ${final?.motivo ?? 'sin motivo'}. Registro: ${causa.join(' | ') || 'sin líneas de esta ejecución'}`,
  ).toBe('finalizada');
  return ids;
}

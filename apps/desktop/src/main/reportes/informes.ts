/**
 * El reporte de ejecución (6.5.1, EXP-04, ADR 049), por la misma exportación guiada que el de bug (3.9):
 * vista previa con lo que entra, confirmación si la ejecución redactó secretos (RN-REP-03), destino elegido
 * en el proceso principal, registro y auditoría sin la ruta. Sin `electron`: se prueba con Vitest.
 */
import { randomUUID } from 'node:crypto';
import {
  leerProyecto,
  registrarAuditoria,
  registrarExportacion,
  type BaseCifrada,
} from '@qatlas/db';
import type { IpcResponse } from '@qatlas/shared';
import type { ServicioBoveda } from '../boveda/servicio';
import type { Destinos } from './destino';
import { contenidoDelInforme, informeHtml, type DatosInforme } from './informe';
import type { FuentesEmbebidas } from './plantillas';

export type FormatoInforme = 'pdf' | 'html';

export interface DependenciasInformes {
  boveda: ServicioBoveda;
  detalle: (ejecucionId: string) => IpcResponse<'ejecuciones:detalle'>;
  comparar: (anteriorId: string, posteriorId: string) => IpcResponse<'ejecuciones:comparar'>;
  destinos: Destinos;
  renderizarPdf: (html: string) => Promise<Buffer>;
  fuentes: () => FuentesEmbebidas;
}

type Rechazo = 'no-existe' | 'no-terminada' | 'requiere-confirmacion' | 'no-se-pudo-generar';

const TERMINADAS = new Set(['finalizada', 'fallida', 'cancelada']);

const DESCRIPCION: Record<FormatoInforme, string> = { pdf: 'PDF', html: 'HTML de un solo archivo' };

export class ServicioInformes {
  constructor(private readonly d: DependenciasInformes) {}

  vistaPrevia(
    ejecucionId: string,
  ):
    | { resultado: 'lista'; contenido: string[]; cifrado: false; alertasSinRevisar: number }
    | { resultado: 'rechazada'; motivo: 'no-existe' | 'no-terminada' } {
    const datos = this.datos(ejecucionId);
    if ('motivo' in datos) return { resultado: 'rechazada', motivo: datos.motivo };
    return {
      resultado: 'lista',
      contenido: contenidoDelInforme(datos.informe),
      cifrado: false,
      alertasSinRevisar: datos.informe.ejecucion.resumen.secretosRedactados,
    };
  }

  async exportar(
    ejecucionId: string,
    formato: FormatoInforme,
    confirmaAlertas: boolean,
  ): Promise<
    | { resultado: 'exportado' }
    | { resultado: 'cancelado' }
    | { resultado: 'rechazada'; motivo: Rechazo }
  > {
    const datos = this.datos(ejecucionId);
    if ('motivo' in datos) return { resultado: 'rechazada', motivo: datos.motivo };
    const alertas = datos.informe.ejecucion.resumen.secretosRedactados;
    if (alertas > 0 && !confirmaAlertas) {
      return { resultado: 'rechazada', motivo: 'requiere-confirmacion' };
    }
    let archivo: Buffer;
    try {
      const html = informeHtml(datos.informe, {
        fuentes: this.d.fuentes(),
        paraImprimir: formato === 'pdf',
      });
      archivo = formato === 'pdf' ? await this.d.renderizarPdf(html) : Buffer.from(html, 'utf8');
    } catch {
      return { resultado: 'rechazada', motivo: 'no-se-pudo-generar' };
    }
    const destino = await this.d.destinos.elegir(
      `reporte-ejecucion-${ejecucionId.slice(0, 8)}.${formato}`,
      formato,
      DESCRIPCION[formato],
    );
    if (!destino) return { resultado: 'cancelado' };
    await this.d.destinos.escribir(destino.ruta, archivo);
    this.d.boveda.conAcceso((base) => {
      base.transaction(() => {
        registrarExportacion(base, {
          id: randomUUID(),
          proyectoId: datos.proyectoId,
          reporteId: null,
          ejecucionId,
          formato: `informe-${formato}`,
          nivel: 'metricas',
          evidenciasIncluidas: [],
          destinoSincronizado: destino.sincronizado,
          alertasConfirmadas: alertas > 0,
        });
        registrarAuditoria(base, {
          accion: 'ejecucion.exportar',
          entidad: 'ejecucion',
          entidadId: ejecucionId,
          detalle: { proyectoId: datos.proyectoId, campos: [formato] },
        });
      })();
    });
    return { resultado: 'exportado' };
  }

  private datos(
    ejecucionId: string,
  ): { proyectoId: string; informe: DatosInforme } | { motivo: 'no-existe' | 'no-terminada' } {
    const detalle = this.d.detalle(ejecucionId);
    if (!detalle) return { motivo: 'no-existe' };
    const fila = this.d.boveda.conAcceso((base) => filaDeEjecucion(base, ejecucionId));
    // Solo los escaneos: una prueba de login no tiene páginas ni hallazgos que reportar.
    if (!fila || fila.tipo !== 'escaneo') return { motivo: 'no-existe' };
    if (!TERMINADAS.has(detalle.ejecucion.estado)) return { motivo: 'no-terminada' };
    const proyecto = this.d.boveda.conAcceso((base) => leerProyecto(base, fila.proyectoId));
    if (!proyecto) return { motivo: 'no-existe' };
    const anterior = this.d.boveda.conAcceso((base) =>
      ejecucionAnterior(base, fila.proyectoId, ejecucionId, detalle.ejecucion.inicio),
    );
    const comparada = anterior ? this.d.comparar(anterior.id, ejecucionId) : null;
    return {
      proyectoId: fila.proyectoId,
      informe: {
        proyecto: proyecto.nombre,
        ejecucion: detalle.ejecucion,
        hallazgos: detalle.hallazgos.map((h) => ({
          tipo: h.tipo,
          severidad: h.severidad,
          titulo: h.titulo,
          url: h.url,
        })),
        paginas: detalle.paginas.map((p) => ({
          url: p.url,
          status: p.status,
          tiempoCargaMs: p.tiempoCargaMs,
        })),
        comparacion:
          anterior && comparada?.resultado === 'comparada'
            ? {
                anteriorId: anterior.id,
                anteriorFin: anterior.fin,
                nuevos: comparada.nuevos.length,
                recurrentes: comparada.recurrentes.length,
                regresiones: comparada.regresiones.length,
                resueltos: comparada.resueltos.length,
                noCubiertos: comparada.noCubiertos.length,
              }
            : null,
      },
    };
  }
}

function filaDeEjecucion(
  base: BaseCifrada,
  ejecucionId: string,
): { proyectoId: string; tipo: string } | undefined {
  return base
    .prepare('SELECT proyecto_id AS proyectoId, tipo FROM ejecucion WHERE id = ?')
    .get(ejecucionId) as { proyectoId: string; tipo: string } | undefined;
}

/** El escaneo finalizado anterior del mismo proyecto, por fecha de inicio. */
function ejecucionAnterior(
  base: BaseCifrada,
  proyectoId: string,
  ejecucionId: string,
  inicio: string | null,
): { id: string; fin: string | null } | undefined {
  if (!inicio) return undefined;
  return base
    .prepare(
      `SELECT id, fin FROM ejecucion
       WHERE proyecto_id = ? AND id <> ? AND tipo = 'escaneo' AND estado = 'finalizada' AND inicio < ?
       ORDER BY inicio DESC LIMIT 1`,
    )
    .get(proyectoId, ejecucionId, inicio) as { id: string; fin: string | null } | undefined;
}

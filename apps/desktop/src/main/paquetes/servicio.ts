/**
 * Importar un `.qatlas-paquete` (ENT-01, ENT-06, ENT-08, ADR 050). Sin `electron`: el diálogo, la lectura
 * del archivo y el proceso aislado se inyectan, para probarlo con Vitest.
 *
 * 1. La contraseña tiene la forma de una de paquete, o se rechaza antes de abrir nada.
 * 2. El proceso principal lee solo la cabecera (tamaño, marca y versión) y deriva la clave con Argon2id.
 * 3. El proceso aislado recibe los bytes y la clave (nunca la contraseña ni la clave maestra), descifra y
 *    valida todo. La clave se pone en cero en los dos procesos.
 * 4. Lo que vuelve se valida otra vez con el esquema, todo texto pasa por la redacción, y se guarda en un
 *    proyecto nuevo, de solo lectura, cifrado con su propia clave. Nunca sobre uno existente (ENT-08). Del
 *    archivo se guarda solo su hash (ENT-06).
 */
import { createHash, randomUUID } from 'node:crypto';
import {
  agregarEvidencia,
  insertarEjecucion,
  insertarPaqueteRecibido,
  insertarReporteRecibido,
  registrarAuditoria,
} from '@qatlas/db';
import {
  abrirClavePaquete,
  borrar,
  crearSemillaEvidencia,
  ErrorCripto,
  normalizarContrasenaPaquete,
} from '@qatlas/crypto';
import {
  leerCabecera,
  PaqueteInvalido,
  VERSION_PAQUETE,
  type ManifiestoPaquete,
  type MotivoPaqueteInvalido,
} from '@qatlas/importers/paquete';
import { contarRedacciones } from '@qatlas/redaction';
import type { ServicioBoveda } from '../boveda/servicio';
import { REDACTOR, type Redactor } from '../ejecuciones/redaccion';
import type { ServicioEvidencias } from '../evidencias/servicio';
import type { ServicioProyectos } from '../proyectos/servicio';
import { contextoPaquete, contextoReporte } from '../reportes/contextos';
import type { ResultadoAislado } from './aislado';
import type { LecturaDePaquete } from './dialogos';

/** Lo que se guarda cifrado en `paquete_recibido`: lo del reporte que no tiene tabla en este proyecto. */
export interface DatosRecibidos {
  hallazgos: ManifiestoPaquete['reporte']['hallazgos'];
  detalles: { id: string; texto: string; secretosRedactados: number }[];
}

export type MotivoImportacion =
  | 'contrasena-invalida'
  | 'demasiado-grande'
  | MotivoPaqueteInvalido
  | 'tiempo-agotado'
  | 'memoria-agotada'
  | 'proceso-fallo'
  | 'no-se-pudo-guardar';

export interface DependenciasPaquetes {
  boveda: ServicioBoveda;
  proyectos: ServicioProyectos;
  evidencias: Pick<ServicioEvidencias, 'escritor'>;
  elegirPaquete: () => Promise<LecturaDePaquete>;
  abrirAislado: (paquete: Uint8Array, clave: Uint8Array) => Promise<ResultadoAislado>;
  /** Para los tests: Argon2id de verdad es lento. */
  abrirClave?: typeof abrirClavePaquete;
  redactor?: Redactor;
}

const TIPO_EVIDENCIA = {
  captura: 'captura',
  video: 'video',
  traza: 'traza',
  har: 'har',
  'snapshot-dom': 'snapshot-dom',
} as const;

const FORMATO = {
  captura: 'image/png',
  video: 'qatlas-video',
  traza: 'qatlas-traza',
  har: 'har',
  'snapshot-dom': 'html-texto',
} as const;

export class ServicioPaquetes {
  private readonly redactor: Redactor;

  constructor(private readonly d: DependenciasPaquetes) {
    this.redactor = d.redactor ?? REDACTOR;
  }

  async importar(
    contrasena: string,
  ): Promise<
    | { resultado: 'importado'; proyectoId: string; reporteId: string }
    | { resultado: 'cancelado' }
    | { resultado: 'rechazada'; motivo: MotivoImportacion }
  > {
    if (!normalizarContrasenaPaquete(contrasena)) {
      return { resultado: 'rechazada', motivo: 'contrasena-invalida' };
    }
    const lectura = await this.d.elegirPaquete();
    if (lectura.resultado === 'cancelado') return { resultado: 'cancelado' };
    if (lectura.resultado === 'demasiado-grande') {
      return { resultado: 'rechazada', motivo: 'demasiado-grande' };
    }
    const paquete = lectura.datos;
    const hash = createHash('sha256').update(paquete).digest('hex');
    let clave: Buffer;
    try {
      const cabecera = leerCabecera(paquete);
      clave = await (this.d.abrirClave ?? abrirClavePaquete)(
        contrasena,
        cabecera.salt,
        cabecera.parametros,
      );
    } catch (error) {
      paquete.fill(0);
      if (error instanceof PaqueteInvalido) return { resultado: 'rechazada', motivo: error.motivo };
      // Parámetros de la KDF fuera del piso o del techo: el paquete no es uno de QAtlas.
      if (error instanceof ErrorCripto) return { resultado: 'rechazada', motivo: 'formato' };
      throw error;
    }
    let resultado: ResultadoAislado;
    try {
      resultado = await this.d.abrirAislado(paquete, clave);
    } finally {
      borrar(clave);
      paquete.fill(0);
    }
    if (resultado.tipo === 'cortado') {
      const motivo = {
        tiempo: 'tiempo-agotado',
        memoria: 'memoria-agotada',
        proceso: 'proceso-fallo',
      } as const;
      return { resultado: 'rechazada', motivo: motivo[resultado.motivo] };
    }
    if (resultado.tipo === 'invalido') return { resultado: 'rechazada', motivo: resultado.motivo };
    try {
      return await this.guardar(resultado, hash, lectura.datos.length);
    } catch {
      return { resultado: 'rechazada', motivo: 'no-se-pudo-guardar' };
    }
  }

  private async guardar(
    abierto: Extract<ResultadoAislado, { tipo: 'listo' }>,
    hash: string,
    tamano: number,
  ): Promise<{ resultado: 'importado'; proyectoId: string; reporteId: string }> {
    const { manifiesto } = abierto;
    const archivos = new Map(abierto.archivos.map((a) => [a.id, Buffer.from(a.datos)]));
    const videos = new Map(abierto.videos.map((v) => [v.id, v]));
    let alertas = 0;
    const r = (texto: string): string => {
      const redactado = this.redactor.texto(texto);
      alertas += contarRedacciones(redactado.registros);
      return redactado.texto;
    };
    const { contenido } = manifiesto.reporte;
    const contenidoRedactado = {
      titulo: r(contenido.titulo),
      pasos: contenido.pasos.map(r),
      esperado: r(contenido.esperado),
      obtenido: r(contenido.obtenido),
      entorno: {
        url: r(contenido.entorno.url),
        navegador: r(contenido.entorno.navegador),
        viewport: r(contenido.entorno.viewport),
        fecha: r(contenido.entorno.fecha),
        ejecucionId: r(contenido.entorno.ejecucionId),
      },
    };
    const datos: DatosRecibidos = {
      hallazgos: manifiesto.reporte.hallazgos.map((h) => ({
        ...h,
        titulo: r(h.titulo),
        url: r(h.url),
      })),
      detalles: manifiesto.evidencias
        .filter((e) => e.clase === 'detalle')
        .map((e) => {
          const redactado = this.redactor.texto(e.texto ?? '');
          const nuevos = contarRedacciones(redactado.registros);
          return {
            id: randomUUID(),
            texto: redactado.texto,
            secretosRedactados: e.secretosRedactados + nuevos,
          };
        }),
    };

    const proyectoId = this.d.proyectos.crearRecibido();
    const reporteId = randomUUID();
    const ejecucionId = randomUUID();
    // Los archivos se escriben antes que las filas: un archivo sin fila es un resto ilegible y se borra.
    const escritos: {
      id: string;
      clase: Exclude<ManifiestoPaquete['evidencias'][number]['clase'], 'detalle'>;
      archivo: string;
      semilla: Buffer;
      tamano: number;
      secretos: number;
      sensible: boolean;
      reducido: { original: number; conservados: number; unoDeCada: number } | null;
    }[] = [];
    try {
      for (const e of manifiesto.evidencias) {
        if (e.clase === 'detalle') continue;
        let bytes = archivos.get(e.id) ?? Buffer.alloc(0);
        let secretos = e.secretosRedactados;
        // El snapshot es texto: se redacta otra vez. La traza y el HAR son JSON: se cuentan las alertas,
        // sin tocarlos (redactar adentro podría romper el JSON).
        if (e.clase === 'snapshot-dom') {
          const redactado = this.redactor.texto(bytes.toString('utf8'));
          secretos += contarRedacciones(redactado.registros);
          bytes = Buffer.from(redactado.texto, 'utf8');
        } else if (e.clase === 'traza' || e.clase === 'har') {
          secretos += contarRedacciones(this.redactor.texto(bytes.toString('utf8')).registros);
        }
        const id = randomUUID();
        const semilla = crearSemillaEvidencia();
        const escritor = this.d.evidencias.escritor(proyectoId, id, semilla);
        try {
          await escritor.escribir(bytes);
          await escritor.terminar();
        } catch (error) {
          escritor.descartar();
          throw error;
        }
        escritos.push({
          id,
          clase: e.clase,
          archivo: escritor.archivo,
          semilla,
          tamano: escritor.bytes,
          secretos,
          sensible: e.puedeTenerDatosSensibles || e.clase === 'video',
          reducido: (() => {
            const v = videos.get(e.id);
            return v?.reducido
              ? {
                  original: v.original,
                  conservados: v.conservados,
                  unoDeCada: v.reducido.unoDeCada,
                }
              : null;
          })(),
        });
        bytes.fill(0);
      }
      this.d.boveda.conAcceso((base) => {
        base.transaction(() => {
          insertarEjecucion(base, {
            id: ejecucionId,
            proyectoId,
            tipo: 'paquete',
            objetivoId: proyectoId,
            navegador: 'chromium',
            estado: 'finalizada',
            resumen: {},
            credencialId: null,
            rol: null,
          });
          insertarReporteRecibido(base, {
            id: reporteId,
            proyectoId,
            severidad: manifiesto.reporte.severidad,
            contenidoCifrado: this.d.proyectos.cifrarDato(
              proyectoId,
              contextoReporte(proyectoId, reporteId),
              JSON.stringify(contenidoRedactado),
            ),
            alertasDetector: alertas,
          });
          insertarPaqueteRecibido(base, {
            id: randomUUID(),
            proyectoId,
            reporteId,
            hashSha256: hash,
            versionFormato: VERSION_PAQUETE,
            tamano,
            datosCifrado: this.d.proyectos.cifrarDato(
              proyectoId,
              contextoPaquete(proyectoId, reporteId),
              JSON.stringify(datos),
            ),
          });
          for (const e of escritos) {
            agregarEvidencia(base, {
              id: e.id,
              proyectoId,
              ejecucionId,
              paginaVisitadaId: null,
              tipo: TIPO_EVIDENCIA[e.clase],
              archivo: e.archivo,
              semilla: e.semilla,
              tamano: e.tamano,
              secretosRedactados: e.secretos,
              puedeTenerDatosSensibles: e.sensible,
              metadatos: {
                formato: FORMATO[e.clase],
                ...(e.reducido ? { reducido: e.reducido } : {}),
              },
            });
          }
          registrarAuditoria(base, {
            accion: 'paquete.importar',
            entidad: 'reporte',
            entidadId: reporteId,
            detalle: { proyectoId, cantidad: manifiesto.evidencias.length },
          });
        })();
      });
    } catch (error) {
      // Sin filas, los archivos escritos son restos ilegibles; el proyecto vacío se borra.
      this.d.proyectos.eliminarRecibido(proyectoId);
      throw error;
    } finally {
      for (const datosArchivo of archivos.values()) datosArchivo.fill(0);
    }
    return { resultado: 'importado', proyectoId, reporteId };
  }
}

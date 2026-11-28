import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, getTableColumns, gte, inArray, lt, ne, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import type { BaseCifrada } from './conexion';
import {
  auditoria,
  autorizacion,
  conexion,
  credencial,
  ejecucion,
  hallazgo,
  hallazgoOcurrencia,
  intentoLogin,
  paginaVisitada,
  proyecto,
  redaccion,
  type DetalleAuditoria,
} from './esquema';

export type FilaProyecto = typeof proyecto.$inferSelect;
export type FilaAutorizacion = typeof autorizacion.$inferSelect;
export type FilaCredencial = typeof credencial.$inferSelect;
export type FilaAuditoria = typeof auditoria.$inferSelect;
export type FilaEjecucion = typeof ejecucion.$inferSelect;
export type FilaConexion = typeof conexion.$inferSelect;
export type FilaPaginaVisitada = typeof paginaVisitada.$inferSelect;
export type FilaHallazgo = typeof hallazgo.$inferSelect;
export type FilaOcurrencia = typeof hallazgoOcurrencia.$inferSelect;

type Comunes = 'createdAt' | 'updatedAt';
// El origen se fija al crearlo y no cambia: un paquete recibido nunca pasa a ser propio (ADR 050).
export type NuevoProyecto = Omit<
  FilaProyecto,
  Comunes | 'redaccionVersion' | 'huellasVersion' | 'origen'
> & { origen?: FilaProyecto['origen'] };
type DatosProyecto = Omit<
  FilaProyecto,
  Comunes | 'id' | 'claveProyectoCifrada' | 'redaccionVersion' | 'huellasVersion' | 'origen'
>;
type NuevaAutorizacion = Omit<
  FilaAutorizacion,
  Comunes | 'id' | 'fecha' | 'verificacionDominio' | 'invalidadaEn'
>;
type NuevaCredencial = Omit<FilaCredencial, Comunes | 'secretoActualizadoEn'>;
type DatosCredencial = Pick<
  FilaCredencial,
  'nombre' | 'usuario' | 'urlLogin' | 'pasosLogin' | 'indicadorExito' | 'estrategia' | 'rol'
>;

/** Lista cerrada: un valor del usuario no puede terminar acá. */
export type AccionAuditoria =
  | 'proyecto.crear'
  | 'proyecto.editar'
  | 'proyecto.eliminar'
  | 'autorizacion.aceptar'
  | 'autorizacion.invalidar'
  | 'opcion.activar'
  | 'opcion.desactivar'
  | 'credencial.guardar'
  | 'credencial.reemplazar_secreto'
  | 'credencial.eliminar'
  | 'evidencias.retencion'
  | 'evidencias.modo-sensible-eliminar'
  | 'evidencias.modo-sensible-conservar'
  | 'configuracion.editar'
  // Hallazgos (semana 8, ADR 047): solo IDs, nombres de campos y cantidades.
  | 'hallazgo.confirmar'
  | 'hallazgo.descartar'
  | 'hallazgo.resolver'
  | 'hallazgo.reabrir'
  | 'hallazgo.severidad'
  | 'hallazgo.resolver-lote'
  | 'hallazgo.fusionar'
  | 'hallazgo.reportar'
  // Reportes (semana 9a, ADR 048): solo IDs, nombres de campos y cantidades; el formato es un nombre fijo.
  | 'reporte.crear'
  | 'reporte.editar'
  | 'reporte.exportar'
  // Semana 9b (ADR 049 y 050).
  | 'ejecucion.exportar'
  | 'paquete.exportar'
  | 'paquete.importar';

const orm = (base: BaseCifrada) => drizzle(base);

function marcas(ahora: string) {
  return { createdAt: ahora, updatedAt: ahora };
}

export function insertarProyecto(base: BaseCifrada, fila: NuevoProyecto): void {
  orm(base)
    .insert(proyecto)
    .values({ ...fila, ...marcas(new Date().toISOString()) })
    .run();
}

export function leerProyectos(base: BaseCifrada): FilaProyecto[] {
  return orm(base).select().from(proyecto).orderBy(asc(proyecto.nombreNormalizado)).all();
}

export function leerProyecto(base: BaseCifrada, id: string): FilaProyecto | undefined {
  return orm(base).select().from(proyecto).where(eq(proyecto.id, id)).get();
}

export function nombreEnUso(base: BaseCifrada, normalizado: string, excepto?: string): boolean {
  const mismoNombre = eq(proyecto.nombreNormalizado, normalizado);
  const fila = orm(base)
    .select({ id: proyecto.id })
    .from(proyecto)
    .where(excepto ? and(mismoNombre, ne(proyecto.id, excepto)) : mismoNombre)
    .get();
  return fila !== undefined;
}

export function actualizarProyecto(base: BaseCifrada, id: string, cambios: DatosProyecto): void {
  orm(base)
    .update(proyecto)
    .set({ ...cambios, updatedAt: new Date().toISOString() })
    .where(eq(proyecto.id, id))
    .run();
}

export function agregarAutorizacion(base: BaseCifrada, fila: NuevaAutorizacion): void {
  const ahora = new Date().toISOString();
  orm(base)
    .insert(autorizacion)
    .values({ ...fila, id: randomUUID(), fecha: ahora, ...marcas(ahora) })
    .run();
}

export function ultimaAutorizacion(
  base: BaseCifrada,
  proyectoId: string,
): FilaAutorizacion | undefined {
  // rowid desempata dos aceptaciones en el mismo milisegundo.
  return orm(base)
    .select()
    .from(autorizacion)
    .where(eq(autorizacion.proyectoId, proyectoId))
    .orderBy(desc(autorizacion.fecha), desc(sql`rowid`))
    .get();
}

/** RN-PRY-03: volver al alcance anterior no la revive; hay que aceptar de nuevo. */
export function invalidarAutorizacion(base: BaseCifrada, id: string): void {
  const ahora = new Date().toISOString();
  orm(base)
    .update(autorizacion)
    .set({ invalidadaEn: ahora, updatedAt: ahora })
    .where(eq(autorizacion.id, id))
    .run();
}

export function agregarCredencial(base: BaseCifrada, fila: NuevaCredencial): void {
  const ahora = new Date().toISOString();
  orm(base)
    .insert(credencial)
    .values({ ...fila, secretoActualizadoEn: ahora, ...marcas(ahora) })
    .run();
}

export function leerCredenciales(base: BaseCifrada, proyectoId: string): FilaCredencial[] {
  return orm(base)
    .select()
    .from(credencial)
    .where(eq(credencial.proyectoId, proyectoId))
    .orderBy(asc(credencial.createdAt))
    .all();
}

/** Atada al proyecto: un ID de credencial de otro proyecto no devuelve nada. */
export function leerCredencial(
  base: BaseCifrada,
  proyectoId: string,
  id: string,
): FilaCredencial | undefined {
  return orm(base)
    .select()
    .from(credencial)
    .where(and(eq(credencial.id, id), eq(credencial.proyectoId, proyectoId)))
    .get();
}

export function actualizarCredencial(
  base: BaseCifrada,
  id: string,
  cambios: DatosCredencial,
): void {
  orm(base)
    .update(credencial)
    .set({ ...cambios, updatedAt: new Date().toISOString() })
    .where(eq(credencial.id, id))
    .run();
}

/** `urlLogin` cambia junto con el secreto en el token en la URL: sale del enlace nuevo. */
export function reemplazarSecretoCredencial(
  base: BaseCifrada,
  id: string,
  secreto: Buffer,
  urlLogin?: string,
): void {
  const ahora = new Date().toISOString();
  orm(base)
    .update(credencial)
    .set({
      secreto,
      secretoActualizadoEn: ahora,
      updatedAt: ahora,
      ...(urlLogin === undefined ? {} : { urlLogin }),
    })
    .where(eq(credencial.id, id))
    .run();
}

export function borrarCredencial(base: BaseCifrada, id: string): void {
  orm(base).delete(credencial).where(eq(credencial.id, id)).run();
}

/** Solo IDs y nombres de campos (ADR 015). */
export function registrarAuditoria(
  base: BaseCifrada,
  entrada: {
    accion: AccionAuditoria;
    entidad:
      | 'proyecto'
      | 'autorizacion'
      | 'credencial'
      | 'configuracion'
      | 'hallazgo'
      | 'reporte'
      | 'ejecucion';
    entidadId: string;
    detalle?: DetalleAuditoria;
  },
): void {
  orm(base)
    .insert(auditoria)
    .values({
      id: randomUUID(),
      ...marcas(new Date().toISOString()),
      accion: entrada.accion,
      entidad: entrada.entidad,
      entidadId: entrada.entidadId,
      detalle: entrada.detalle ?? {},
    })
    .run();
}

export function insertarEjecucion(
  base: BaseCifrada,
  fila: Omit<FilaEjecucion, Comunes | 'inicio' | 'fin' | 'programacionId'>,
): void {
  orm(base)
    .insert(ejecucion)
    .values({ ...fila, ...marcas(new Date().toISOString()) })
    .run();
}

export function leerEjecucion(base: BaseCifrada, id: string): FilaEjecucion | undefined {
  return orm(base).select().from(ejecucion).where(eq(ejecucion.id, id)).get();
}

export function leerEjecuciones(base: BaseCifrada, proyectoId: string): FilaEjecucion[] {
  return (
    orm(base)
      .select()
      .from(ejecucion)
      // La de un paquete recibido no es una ejecución: solo cuelga sus evidencias (ADR 050).
      .where(and(eq(ejecucion.proyectoId, proyectoId), ne(ejecucion.tipo, 'paquete')))
      .orderBy(desc(ejecucion.createdAt), desc(sql`rowid`))
      .limit(50)
      .all()
  );
}

/** Las que no terminaron, en orden de llegada. */
export function leerEjecucionesActivas(base: BaseCifrada): FilaEjecucion[] {
  return (
    orm(base)
      .select()
      .from(ejecucion)
      // Pausada cuenta como activa: retiene la cola (RN-EJE-01).
      .where(inArray(ejecucion.estado, ['encolada', 'en-curso', 'pausada']))
      .orderBy(asc(ejecucion.createdAt), asc(sql`rowid`))
      .all()
  );
}

export function actualizarEjecucion(
  base: BaseCifrada,
  id: string,
  cambios: Partial<Pick<FilaEjecucion, 'estado' | 'inicio' | 'fin' | 'resumen'>>,
): void {
  orm(base)
    .update(ejecucion)
    .set({ ...cambios, updatedAt: new Date().toISOString() })
    .where(eq(ejecucion.id, id))
    .run();
}

export function agregarConexiones(
  base: BaseCifrada,
  filas: readonly Omit<FilaConexion, Comunes | 'id'>[],
): void {
  if (filas.length === 0) return;
  const ahora = new Date().toISOString();
  orm(base)
    .insert(conexion)
    .values(filas.map((fila) => ({ ...fila, id: randomUUID(), ...marcas(ahora) })))
    .run();
}

export function leerConexionesDeEjecucion(base: BaseCifrada, ejecucionId: string): FilaConexion[] {
  return orm(base)
    .select()
    .from(conexion)
    .where(eq(conexion.ejecucionId, ejecucionId))
    .orderBy(asc(conexion.fecha), asc(sql`rowid`))
    .limit(500)
    .all();
}

export function leerUltimasConexiones(base: BaseCifrada, limite: number): FilaConexion[] {
  return orm(base)
    .select()
    .from(conexion)
    .orderBy(desc(sql`rowid`))
    .limit(limite)
    .all();
}

/** Devuelve el ID: las evidencias y las ocurrencias de esa página lo usan. */
export function agregarPaginaVisitada(
  base: BaseCifrada,
  fila: Omit<FilaPaginaVisitada, Comunes | 'id'>,
): string {
  const id = randomUUID();
  orm(base)
    .insert(paginaVisitada)
    .values({ ...fila, id, ...marcas(new Date().toISOString()) })
    .run();
  return id;
}

export function leerPaginasVisitadas(base: BaseCifrada, ejecucionId: string): FilaPaginaVisitada[] {
  return orm(base)
    .select()
    .from(paginaVisitada)
    .where(eq(paginaVisitada.ejecucionId, ejecucionId))
    .orderBy(asc(sql`rowid`))
    .limit(500)
    .all();
}

/** El hallazgo y su aparición, juntos. */
export function agregarHallazgo(
  base: BaseCifrada,
  fila: Pick<
    FilaHallazgo,
    'proyectoId' | 'ejecucionId' | 'tipo' | 'severidad' | 'titulo' | 'descripcion' | 'url' | 'clave'
  >,
  ocurrencia: Pick<FilaOcurrencia, 'urlOrigen' | 'detalleCifrado' | 'secretosRedactados'> & {
    id: string;
    paginaVisitadaId?: string | null;
  },
): void {
  const ahora = new Date().toISOString();
  const hallazgoId = randomUUID();
  base.transaction(() => {
    orm(base)
      .insert(hallazgo)
      .values({
        ...fila,
        id: hallazgoId,
        huella: null,
        estado: 'nuevo',
        primeraVezEn: ahora,
        ultimaVezEn: ahora,
        casoId: null,
        pasoIndice: null,
        ...marcas(ahora),
      })
      .run();
    orm(base)
      .insert(hallazgoOcurrencia)
      .values({
        id: ocurrencia.id,
        proyectoId: fila.proyectoId,
        hallazgoId,
        ejecucionId: fila.ejecucionId,
        url: fila.url,
        urlOrigen: ocurrencia.urlOrigen,
        detalleCifrado: ocurrencia.detalleCifrado,
        secretosRedactados: ocurrencia.secretosRedactados,
        paginaVisitadaId: ocurrencia.paginaVisitadaId ?? null,
        // Con secretos redactados, la exportación pide revisarla (RN-REP-03).
        revisionPendiente: ocurrencia.secretosRedactados > 0,
        ...marcas(ahora),
      })
      .run();
  })();
}

export function leerHallazgosDeEjecucion(
  base: BaseCifrada,
  ejecucionId: string,
): (FilaHallazgo & {
  ocurrenciaId: string;
  urlOrigen: FilaOcurrencia['urlOrigen'];
  detalleCifrado: Buffer | null;
  secretosRedactados: number;
  paginaVisitadaId: string | null;
})[] {
  return (
    orm(base)
      .select({
        ...getTableColumns(hallazgo),
        ocurrenciaId: hallazgoOcurrencia.id,
        urlOrigen: hallazgoOcurrencia.urlOrigen,
        detalleCifrado: hallazgoOcurrencia.detalleCifrado,
        secretosRedactados: hallazgoOcurrencia.secretosRedactados,
        paginaVisitadaId: hallazgoOcurrencia.paginaVisitadaId,
      })
      .from(hallazgo)
      .innerJoin(hallazgoOcurrencia, eq(hallazgoOcurrencia.hallazgoId, hallazgo.id))
      // Por la ocurrencia: desde la semana 8 un hallazgo aparece en varias ejecuciones, y su
      // `ejecucion_id` es la primera.
      .where(eq(hallazgoOcurrencia.ejecucionId, ejecucionId))
      .orderBy(asc(sql`hallazgo_ocurrencia.rowid`))
      .limit(1000)
      .all()
  );
}

export function registrarIntentoLogin(
  base: BaseCifrada,
  fila: { proyectoId: string; credencialId: string; fecha: string },
): void {
  orm(base)
    .insert(intentoLogin)
    .values({ ...fila, id: randomUUID(), ...marcas(fila.fecha) })
    .run();
}

/** Las fechas de los intentos desde `desde`, de la más vieja a la más nueva. */
export function leerIntentosLogin(
  base: BaseCifrada,
  credencialId: string,
  desde: string,
): string[] {
  return orm(base)
    .select({ fecha: intentoLogin.fecha })
    .from(intentoLogin)
    .where(and(eq(intentoLogin.credencialId, credencialId), gte(intentoLogin.fecha, desde)))
    .orderBy(asc(intentoLogin.fecha))
    .all()
    .map(({ fecha }) => fecha);
}

export function leerAuditoria(base: BaseCifrada): FilaAuditoria[] {
  return orm(base).select().from(auditoria).orderBy(asc(auditoria.createdAt)).all();
}

export type FilaRedaccion = typeof redaccion.$inferSelect;
export type NuevaRedaccion = Omit<FilaRedaccion, Comunes | 'id'>;

/** El registro de lo que se redactó: regla, tipo y cantidad, nunca el valor. */
export function agregarRedacciones(base: BaseCifrada, filas: readonly NuevaRedaccion[]): void {
  if (filas.length === 0) return;
  const ahora = new Date().toISOString();
  orm(base)
    .insert(redaccion)
    .values(filas.map((fila) => ({ ...fila, id: randomUUID(), ...marcas(ahora) })))
    .run();
}

export function leerRedacciones(base: BaseCifrada, proyectoId: string): FilaRedaccion[] {
  return orm(base).select().from(redaccion).where(eq(redaccion.proyectoId, proyectoId)).all();
}

/** El detalle de una aparición, otra vez redactado (un secreto partido en dos mensajes). */
export function actualizarDetalleOcurrencia(
  base: BaseCifrada,
  id: string,
  detalleCifrado: Buffer,
  secretosRedactados: number,
): void {
  orm(base)
    .update(hallazgoOcurrencia)
    .set({
      detalleCifrado,
      secretosRedactados,
      revisionPendiente: secretosRedactados > 0,
      updatedAt: new Date().toISOString(),
    })
    .where(eq(hallazgoOcurrencia.id, id))
    .run();
}

// --- Redacción de lo guardado antes (ADR 033) ---------------------------------------------------

/** Los proyectos que todavía no pasaron por esta versión de la redacción. */
export function proyectosSinRedactar(base: BaseCifrada, version: number): FilaProyecto[] {
  return orm(base).select().from(proyecto).where(lt(proyecto.redaccionVersion, version)).all();
}

export function marcarProyectoRedactado(base: BaseCifrada, id: string, version: number): void {
  orm(base).update(proyecto).set({ redaccionVersion: version }).where(eq(proyecto.id, id)).run();
}

/** Todo lo que puede tener texto del sitio en un proyecto, para redactarlo. Lee como texto común. */
export function leerParaRedactar(base: BaseCifrada, proyectoId: string) {
  const crudo = (consulta: string) =>
    base.prepare(consulta).all(proyectoId) as Record<string, unknown>[];
  return {
    paginas: crudo(
      'SELECT id, ejecucion_id, url, url_completa_cifrada FROM pagina_visitada WHERE proyecto_id = ?',
    ) as { id: string; ejecucion_id: string; url: string; url_completa_cifrada: Buffer | null }[],
    hallazgos: crudo(
      'SELECT id, tipo, titulo, descripcion, url, clave FROM hallazgo WHERE proyecto_id = ?',
    ) as {
      id: string;
      tipo: string;
      titulo: string;
      descripcion: string;
      url: string;
      clave: string;
    }[],
    ocurrencias: crudo(
      'SELECT id, hallazgo_id, url, url_origen, detalle_cifrado, secretos_redactados FROM hallazgo_ocurrencia WHERE proyecto_id = ?',
    ) as {
      id: string;
      hallazgo_id: string;
      url: string;
      url_origen: string | null;
      detalle_cifrado: Buffer | null;
      secretos_redactados: number;
    }[],
    conexiones: crudo('SELECT id, destino FROM conexion WHERE proyecto_id = ?') as {
      id: string;
      destino: string;
    }[],
  };
}

export function reescribirPagina(
  base: BaseCifrada,
  id: string,
  cambios: { url: FilaPaginaVisitada['url']; urlCompletaCifrada: Buffer | null },
): void {
  orm(base).update(paginaVisitada).set(cambios).where(eq(paginaVisitada.id, id)).run();
}

export function reescribirHallazgo(
  base: BaseCifrada,
  id: string,
  cambios: Pick<FilaHallazgo, 'titulo' | 'descripcion' | 'url' | 'clave'>,
): void {
  orm(base).update(hallazgo).set(cambios).where(eq(hallazgo.id, id)).run();
}

export function reescribirOcurrencia(
  base: BaseCifrada,
  id: string,
  cambios: Pick<FilaOcurrencia, 'url' | 'urlOrigen' | 'detalleCifrado' | 'secretosRedactados'>,
): void {
  orm(base)
    .update(hallazgoOcurrencia)
    .set({ ...cambios, revisionPendiente: cambios.secretosRedactados > 0 })
    .where(eq(hallazgoOcurrencia.id, id))
    .run();
}

export function reescribirConexion(
  base: BaseCifrada,
  id: string,
  destino: FilaConexion['destino'],
): void {
  orm(base).update(conexion).set({ destino }).where(eq(conexion.id, id)).run();
}

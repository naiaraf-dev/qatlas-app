import type { BaseCifrada } from './conexion';
import { ErrorBoveda } from './errores';

export interface Migracion {
  version: number;
  sql: string;
}

/** Solo se agregan al final: una migración publicada no se modifica. La versión es user_version. */
export const MIGRACIONES: readonly Migracion[] = [
  {
    version: 1,
    sql: `
      CREATE TABLE boveda_meta (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        version_esquema INTEGER NOT NULL,
        recordar_en_equipo INTEGER NOT NULL
      );
      CREATE TABLE configuracion (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        bloqueo_minutos INTEGER NOT NULL,
        actualizaciones_activas INTEGER NOT NULL,
        retencion_dias INTEGER NOT NULL,
        idioma TEXT NOT NULL,
        tema TEXT NOT NULL
      );
      CREATE TABLE proyecto_lapida (
        proyecto_id TEXT PRIMARY KEY,
        eliminado_en TEXT NOT NULL
      );
    `,
  },
  {
    version: 2,
    sql: `
      CREATE TABLE proyecto (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        nombre TEXT NOT NULL,
        nombre_normalizado TEXT NOT NULL UNIQUE,
        descripcion TEXT NOT NULL,
        url_base TEXT NOT NULL,
        dominios_permitidos TEXT NOT NULL,
        max_rps INTEGER NOT NULL,
        max_paginas INTEGER NOT NULL,
        max_profundidad INTEGER NOT NULL,
        timeout_pagina_segundos INTEGER NOT NULL,
        solo_lectura INTEGER NOT NULL,
        exclusiones TEXT NOT NULL,
        modo_datos_sensibles INTEGER NOT NULL,
        selectores_sensibles TEXT NOT NULL,
        sistema_interno INTEGER NOT NULL,
        permitir_login_http INTEGER NOT NULL,
        clave_proyecto_cifrada BLOB NOT NULL
      );
      CREATE TABLE autorizacion (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        proyecto_id TEXT NOT NULL REFERENCES proyecto(id),
        texto_aceptado TEXT NOT NULL,
        version_texto INTEGER NOT NULL,
        fecha TEXT NOT NULL,
        url_base_aceptada TEXT NOT NULL,
        dominios_aceptados TEXT NOT NULL,
        sistema_interno_aceptado INTEGER NOT NULL,
        invalidada_en TEXT,
        verificacion_dominio TEXT
      );
      CREATE TABLE credencial (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        proyecto_id TEXT NOT NULL REFERENCES proyecto(id),
        nombre TEXT NOT NULL,
        usuario TEXT NOT NULL,
        secreto BLOB NOT NULL,
        secreto_actualizado_en TEXT NOT NULL,
        url_login TEXT NOT NULL,
        pasos_login TEXT NOT NULL
      );
      CREATE TABLE auditoria (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        accion TEXT NOT NULL,
        entidad TEXT NOT NULL,
        entidad_id TEXT NOT NULL,
        detalle TEXT NOT NULL
      );
      CREATE INDEX autorizacion_proyecto ON autorizacion(proyecto_id);
      CREATE INDEX credencial_proyecto ON credencial(proyecto_id);
    `,
  },
  {
    version: 3,
    sql: `
      ALTER TABLE proyecto ADD COLUMN puertos_locales TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE autorizacion ADD COLUMN puertos_aceptados TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE credencial ADD COLUMN indicador_exito TEXT;
      CREATE TABLE ejecucion (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        proyecto_id TEXT NOT NULL REFERENCES proyecto(id),
        tipo TEXT NOT NULL,
        objetivo_id TEXT NOT NULL,
        navegador TEXT NOT NULL,
        estado TEXT NOT NULL,
        inicio TEXT,
        fin TEXT,
        resumen TEXT NOT NULL,
        programacion_id TEXT
      );
      CREATE TABLE conexion (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        proyecto_id TEXT NOT NULL REFERENCES proyecto(id),
        ejecucion_id TEXT NOT NULL REFERENCES ejecucion(id),
        fecha TEXT NOT NULL,
        proceso TEXT NOT NULL,
        destino TEXT NOT NULL,
        permitida INTEGER NOT NULL,
        regla TEXT NOT NULL
      );
      CREATE INDEX ejecucion_proyecto ON ejecucion(proyecto_id);
      CREATE INDEX ejecucion_estado ON ejecucion(estado);
      CREATE INDEX conexion_ejecucion ON conexion(ejecucion_id);
    `,
  },
  {
    version: 4,
    sql: `
      CREATE TABLE intento_login (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        proyecto_id TEXT NOT NULL REFERENCES proyecto(id),
        credencial_id TEXT NOT NULL,
        fecha TEXT NOT NULL
      );
      CREATE INDEX intento_login_credencial ON intento_login(credencial_id, fecha);
    `,
  },
  {
    version: 5,
    sql: `
      ALTER TABLE proyecto ADD COLUMN max_minutos INTEGER NOT NULL DEFAULT 30;
      CREATE TABLE pagina_visitada (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        proyecto_id TEXT NOT NULL REFERENCES proyecto(id),
        ejecucion_id TEXT NOT NULL REFERENCES ejecucion(id),
        url TEXT NOT NULL,
        url_completa_cifrada BLOB,
        status_http INTEGER,
        tiempo_carga_ms INTEGER,
        profundidad INTEGER NOT NULL
      );
      CREATE TABLE hallazgo (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        proyecto_id TEXT NOT NULL REFERENCES proyecto(id),
        ejecucion_id TEXT NOT NULL REFERENCES ejecucion(id),
        tipo TEXT NOT NULL,
        severidad TEXT NOT NULL,
        titulo TEXT NOT NULL,
        descripcion TEXT NOT NULL,
        url TEXT NOT NULL,
        clave TEXT NOT NULL,
        huella TEXT,
        estado TEXT NOT NULL,
        primera_vez_en TEXT NOT NULL,
        ultima_vez_en TEXT NOT NULL,
        caso_id TEXT,
        paso_indice INTEGER
      );
      CREATE TABLE hallazgo_ocurrencia (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        proyecto_id TEXT NOT NULL REFERENCES proyecto(id),
        hallazgo_id TEXT NOT NULL REFERENCES hallazgo(id),
        ejecucion_id TEXT NOT NULL REFERENCES ejecucion(id),
        url TEXT NOT NULL,
        url_origen TEXT,
        detalle_cifrado BLOB
      );
      CREATE INDEX pagina_visitada_ejecucion ON pagina_visitada(ejecucion_id);
      CREATE INDEX hallazgo_ejecucion ON hallazgo(ejecucion_id);
      CREATE INDEX hallazgo_ocurrencia_hallazgo ON hallazgo_ocurrencia(hallazgo_id);
    `,
  },
  {
    version: 6,
    // SQLite no deja cambiar a NOT NULL ni sacarlo: la credencial se reconstruye. Lo existente pasa a
    // «formulario», con su nombre como rol (único en el proyecto) y su secreto intacto (ADR 025).
    sql: `
      ALTER TABLE proyecto ADD COLUMN dominios_autenticacion TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE proyecto ADD COLUMN sesion_max_minutos INTEGER;
      ALTER TABLE autorizacion ADD COLUMN dominios_autenticacion_aceptados TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE ejecucion ADD COLUMN credencial_id TEXT;
      ALTER TABLE ejecucion ADD COLUMN rol TEXT;
      CREATE TABLE credencial_nueva (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        proyecto_id TEXT NOT NULL REFERENCES proyecto(id),
        nombre TEXT NOT NULL,
        usuario TEXT NOT NULL,
        secreto BLOB,
        secreto_actualizado_en TEXT NOT NULL,
        url_login TEXT NOT NULL,
        pasos_login TEXT NOT NULL,
        indicador_exito TEXT,
        estrategia TEXT NOT NULL,
        rol TEXT NOT NULL
      );
      INSERT INTO credencial_nueva
        SELECT id, created_at, updated_at, proyecto_id, nombre, usuario, secreto, secreto_actualizado_en,
          url_login, pasos_login, indicador_exito, 'formulario',
          -- El rol es único por proyecto: si dos credenciales tenían el mismo nombre, la segunda lleva un número.
          substr(nombre, 1, 50) || coalesce(' (' || nullif((
            SELECT count(*) + 1 FROM credencial AS previa
            WHERE previa.proyecto_id = credencial.proyecto_id
              AND lower(substr(previa.nombre, 1, 50)) = lower(substr(credencial.nombre, 1, 50))
              AND previa.id < credencial.id
          ), 1) || ')', '')
        FROM credencial;
      DROP TABLE credencial;
      ALTER TABLE credencial_nueva RENAME TO credencial;
      CREATE INDEX credencial_proyecto ON credencial(proyecto_id);
    `,
  },
  {
    version: 7,
    // Redacción y detector de secretos (semana 7, ADR 030 a 034). Lo guardado antes se redacta al
    // desbloquear, proyecto por proyecto: `redaccion_version` dice hasta dónde llegó.
    sql: `
      ALTER TABLE proyecto ADD COLUMN redaccion_version INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE hallazgo_ocurrencia ADD COLUMN secretos_redactados INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE hallazgo_ocurrencia ADD COLUMN revision_pendiente INTEGER NOT NULL DEFAULT 0;
      CREATE TABLE redaccion (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        proyecto_id TEXT NOT NULL REFERENCES proyecto(id),
        ejecucion_id TEXT REFERENCES ejecucion(id),
        origen TEXT NOT NULL,
        regla TEXT NOT NULL,
        tipo TEXT NOT NULL,
        cantidad INTEGER NOT NULL
      );
      CREATE INDEX redaccion_ejecucion ON redaccion(ejecucion_id);
      CREATE INDEX redaccion_proyecto ON redaccion(proyecto_id);
    `,
  },
  {
    version: 8,
    // Evidencias (semana 7b, ADR 035 a 038). La semilla de cada archivo vive solo en esta fila.
    sql: `
      ALTER TABLE hallazgo_ocurrencia ADD COLUMN pagina_visitada_id TEXT;
      CREATE TABLE evidencia (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        proyecto_id TEXT NOT NULL REFERENCES proyecto(id),
        ejecucion_id TEXT NOT NULL REFERENCES ejecucion(id),
        pagina_visitada_id TEXT REFERENCES pagina_visitada(id),
        tipo TEXT NOT NULL,
        archivo TEXT NOT NULL UNIQUE,
        semilla BLOB NOT NULL,
        tamano INTEGER NOT NULL,
        secretos_redactados INTEGER NOT NULL DEFAULT 0,
        revision_pendiente INTEGER NOT NULL DEFAULT 0,
        puede_tener_datos_sensibles INTEGER NOT NULL DEFAULT 0,
        metadatos TEXT NOT NULL DEFAULT '{}'
      );
      CREATE INDEX evidencia_ejecucion ON evidencia(ejecucion_id);
      CREATE INDEX evidencia_proyecto ON evidencia(proyecto_id);
      CREATE INDEX evidencia_creada ON evidencia(created_at);
    `,
  },
  {
    version: 9,
    // La barra lateral, expandida o colapsada: una preferencia de la interfaz, cifrada como el tema.
    sql: `
      ALTER TABLE configuracion ADD COLUMN barra_lateral TEXT NOT NULL DEFAULT 'expandida';
    `,
  },
  {
    version: 10,
    // Huella, estados y regresiones (semana 8, ADR 046 y 047). La huella es única por proyecto: lo guardado
    // antes se fusiona al desbloquear, y `huellas_version` dice hasta dónde llegó.
    sql: `
      ALTER TABLE hallazgo ADD COLUMN alcance TEXT;
      ALTER TABLE hallazgo ADD COLUMN version_normalizacion INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE hallazgo ADD COLUMN estado_previo TEXT;
      ALTER TABLE hallazgo ADD COLUMN severidad_manual INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE hallazgo ADD COLUMN motivo_descarte_cifrado BLOB;
      ALTER TABLE hallazgo ADD COLUMN decision_en TEXT;
      ALTER TABLE hallazgo ADD COLUMN cubierto_en TEXT;
      ALTER TABLE hallazgo_ocurrencia ADD COLUMN aparicion TEXT NOT NULL DEFAULT 'nueva';
      ALTER TABLE proyecto ADD COLUMN huellas_version INTEGER NOT NULL DEFAULT 0;
      CREATE UNIQUE INDEX hallazgo_huella ON hallazgo(proyecto_id, huella) WHERE huella IS NOT NULL;
      CREATE INDEX hallazgo_proyecto_estado ON hallazgo(proyecto_id, estado);
      CREATE INDEX hallazgo_ocurrencia_ejecucion ON hallazgo_ocurrencia(ejecucion_id);
    `,
  },
  {
    version: 11,
    // Reportes de bug y exportaciones (semana 9a, ADR 048). Lo que escribe la persona y lo precargado del
    // sitio va en `contenido_cifrado`, con la clave del proyecto. Una exportación guarda qué, cuándo y en qué
    // formato, nunca la ruta del destino.
    sql: `
      CREATE TABLE reporte_bug (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        proyecto_id TEXT NOT NULL REFERENCES proyecto(id),
        severidad TEXT NOT NULL,
        estado TEXT NOT NULL,
        contenido_cifrado BLOB NOT NULL,
        alertas_detector INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE reporte_hallazgo (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        proyecto_id TEXT NOT NULL REFERENCES proyecto(id),
        reporte_id TEXT NOT NULL REFERENCES reporte_bug(id),
        hallazgo_id TEXT NOT NULL REFERENCES hallazgo(id)
      );
      CREATE TABLE exportacion (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        proyecto_id TEXT NOT NULL REFERENCES proyecto(id),
        reporte_id TEXT NOT NULL REFERENCES reporte_bug(id),
        formato TEXT NOT NULL,
        nivel TEXT NOT NULL,
        evidencias_incluidas TEXT NOT NULL DEFAULT '[]',
        destino_sincronizado INTEGER NOT NULL DEFAULT 0,
        alertas_confirmadas INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX reporte_bug_proyecto ON reporte_bug(proyecto_id);
      CREATE UNIQUE INDEX reporte_hallazgo_par ON reporte_hallazgo(reporte_id, hallazgo_id);
      CREATE INDEX reporte_hallazgo_hallazgo ON reporte_hallazgo(hallazgo_id);
      CREATE INDEX exportacion_reporte ON exportacion(reporte_id);
    `,
  },
  {
    version: 12,
    // Semana 9b (ADR 049 y 050). Una exportación es de un reporte de bug o de una ejecución (el reporte de
    // ejecución), nunca de las dos. Un proyecto es propio o un paquete recibido: el recibido es de solo
    // lectura, y `paquete_recibido` guarda el hash del archivo importado (ENT-06), no el archivo, y, cifrados
    // con la clave del proyecto, los hallazgos y los detalles del reporte recibido (no tienen huella acá).
    // Sus evidencias cuelgan de una ejecución de tipo 'paquete', que no aparece en las listas.
    sql: `
      CREATE TABLE exportacion_nueva (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        proyecto_id TEXT NOT NULL REFERENCES proyecto(id),
        reporte_id TEXT REFERENCES reporte_bug(id),
        ejecucion_id TEXT REFERENCES ejecucion(id),
        formato TEXT NOT NULL,
        nivel TEXT NOT NULL,
        evidencias_incluidas TEXT NOT NULL DEFAULT '[]',
        destino_sincronizado INTEGER NOT NULL DEFAULT 0,
        alertas_confirmadas INTEGER NOT NULL DEFAULT 0,
        CHECK ((reporte_id IS NULL) <> (ejecucion_id IS NULL))
      );
      INSERT INTO exportacion_nueva (id, created_at, updated_at, proyecto_id, reporte_id, ejecucion_id, formato,
          nivel, evidencias_incluidas, destino_sincronizado, alertas_confirmadas)
        SELECT id, created_at, updated_at, proyecto_id, reporte_id, NULL, formato, nivel, evidencias_incluidas,
          destino_sincronizado, alertas_confirmadas
        FROM exportacion;
      DROP TABLE exportacion;
      ALTER TABLE exportacion_nueva RENAME TO exportacion;
      CREATE INDEX exportacion_reporte ON exportacion(reporte_id);
      CREATE INDEX exportacion_ejecucion ON exportacion(ejecucion_id);

      ALTER TABLE proyecto ADD COLUMN origen TEXT NOT NULL DEFAULT 'propio';
      CREATE TABLE paquete_recibido (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        proyecto_id TEXT NOT NULL REFERENCES proyecto(id),
        reporte_id TEXT NOT NULL REFERENCES reporte_bug(id),
        hash_sha256 TEXT NOT NULL,
        version_formato INTEGER NOT NULL,
        tamano INTEGER NOT NULL,
        datos_cifrado BLOB NOT NULL
      );
      CREATE INDEX paquete_recibido_proyecto ON paquete_recibido(proyecto_id);
    `,
  },
  {
    version: 13,
    // La verificación del navegador instalado, una vez por versión (ADR 051, D5): versión de la app y
    // SHA-256 de chrome.exe, en JSON. Null: nunca se verificó.
    sql: `
      ALTER TABLE configuracion ADD COLUMN instalacion_verificada TEXT;
    `,
  },
];

export const VERSION_ESQUEMA = MIGRACIONES.at(-1)?.version ?? 0;

/**
 * Aplica en una transacción las migraciones pendientes. Si la base es de una versión más nueva
 * de QAtlas, falla cerrado en lugar de tocarla.
 */
export function migrar(base: BaseCifrada, migraciones: readonly Migracion[] = MIGRACIONES): void {
  const actual = base.pragma('user_version', { simple: true }) as number;
  const ultima = migraciones.at(-1)?.version ?? 0;
  if (actual > ultima) throw new ErrorBoveda('ESQUEMA_MAS_NUEVO');

  const aplicar = base.transaction(() => {
    for (const { version, sql } of migraciones) {
      if (version <= actual) continue;
      base.exec(sql);
      base.pragma(`user_version = ${version}`);
    }
  });
  aplicar();
}

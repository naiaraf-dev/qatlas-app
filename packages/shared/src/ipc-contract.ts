import { z } from 'zod';
import { LIMITES_PROYECTO } from './proyectos.js';

/**
 * Contrato IPC de QAtlas (especificación, sección 9).
 *
 * Es la ÚNICA forma en que la interfaz se comunica con el proceso principal.
 * Cada canal declara el esquema de su entrada y de su salida:
 * - el proceso principal valida la entrada antes de ejecutar nada;
 * - el proceso principal valida su propia salida antes de devolverla, para que
 *   nunca se filtre un campo que no esté declarado (por ejemplo, un secreto);
 * - el preload solo expone los canales listados acá.
 *
 * Reglas al agregar un canal:
 * - nunca aceptar rutas de archivo arbitrarias desde la interfaz;
 * - nunca devolver claves, secretos ni contenido sin redactar;
 * - usar `.strict()` en los objetos para rechazar campos desconocidos.
 */

const Empty = z.undefined();

export const SecurityStatus = z
  .object({
    contextIsolation: z.boolean(),
    sandbox: z.boolean(),
    nodeIntegration: z.boolean(),
    webSecurity: z.boolean(),
    cspActive: z.boolean(),
    networkPolicy: z.literal('deny-by-default'),
    telemetry: z.literal('none'),
    dataDirectorySynced: z.boolean(),
  })
  .strict();
export type SecurityStatus = z.infer<typeof SecurityStatus>;

export const AppInfo = z
  .object({
    name: z.string(),
    version: z.string(),
    platform: z.enum(['win32', 'darwin', 'linux']),
    electron: z.string(),
    chrome: z.string(),
    isPackaged: z.boolean(),
  })
  .strict();
export type AppInfo = z.infer<typeof AppInfo>;

export const ConnectionEntry = z
  .object({
    id: z.number().int().nonnegative(),
    timestamp: z.string(),
    origin: z.enum(['interfaz', 'runner', 'proxy', 'navegador', 'integracion', 'actualizaciones']),
    destination: z.string().max(2048),
    allowed: z.boolean(),
    rule: z.string(),
  })
  .strict();
export type ConnectionEntry = z.infer<typeof ConnectionEntry>;

export const ThemePreference = z.enum(['system', 'light', 'dark']);
export type ThemePreference = z.infer<typeof ThemePreference>;

/** La barra lateral. Con la bóveda bloqueada no se conoce (va cifrada): vale el valor por defecto. */
export const BarraLateral = z.enum(['expandida', 'colapsada']);
export type BarraLateral = z.infer<typeof BarraLateral>;

export const AppearanceState = z
  .object({
    preference: ThemePreference,
    effective: z.enum(['light', 'dark']),
    barraLateral: BarraLateral,
  })
  .strict();
export type AppearanceState = z.infer<typeof AppearanceState>;

// La contraseña solo viaja de la interfaz al proceso principal. Ningún esquema de salida la incluye.
const Contrasena = z.string().min(1).max(1024);
const MotivoRechazoContrasena = z.enum(['corta', 'comun', 'debil', 'ya-existe', 'no-coincide']);

export const VaultStatus = z
  .object({
    estado: z.enum(['sin-boveda', 'bloqueada', 'desbloqueada', 'danada']),
    esperaSegundos: z.number().int().nonnegative(),
  })
  .strict();
export type VaultStatus = z.infer<typeof VaultStatus>;

export const BLOQUEO_MINUTOS_MIN = 1;
export const BLOQUEO_MINUTOS_MAX = 240;

/** EVI-06: cuántos días se guardan las evidencias. Por defecto, 90. */
export const RETENCION_DIAS_MIN = 1;
export const RETENCION_DIAS_MAX = 3650;

export const VaultSettings = z
  .object({
    bloqueoMinutos: z.number().int().min(BLOQUEO_MINUTOS_MIN).max(BLOQUEO_MINUTOS_MAX),
    retencionDias: z.number().int().min(RETENCION_DIAS_MIN).max(RETENCION_DIAS_MAX),
  })
  .strict();
export type VaultSettings = z.infer<typeof VaultSettings>;

const IdEntidad = z.uuid();

export const MotivoValidacion = z.enum([
  'vacio',
  'invalido',
  'esquema-no-permitido',
  'credenciales-en-url',
  'comodin-invalido',
  'comodin-amplio',
  'sufijo-publico',
  'ip-no-canonica',
  'ip-no-permitida',
  'localhost-no-exacto',
  'requiere-sistema-interno',
  'sin-dominios',
  'url-fuera-de-dominios',
  'puertos-sin-host-local',
  'nombre-repetido',
  'login-fuera-de-dominios',
  'login-sin-cifrar',
  'declaracion-distinta',
  'rol-repetido',
  'estrategia-fija',
  // La forma de login existe pero todavía no se puede usar (ESTRATEGIAS_PENDIENTES).
  'estrategia-no-disponible',
  'secreto-requerido',
  'secreto-no-corresponde',
  'usuario-requerido',
]);
export type MotivoValidacion = z.infer<typeof MotivoValidacion>;

export const ErrorValidacion = z
  .object({
    campo: z.enum([
      'nombre',
      'urlBase',
      'dominios',
      'puertosLocales',
      'dominiosAutenticacion',
      'urlLogin',
      'secreto',
      'usuario',
      'rol',
      'estrategia',
      'declaracion',
    ]),
    motivo: MotivoValidacion,
  })
  .strict();
export type ErrorValidacion = z.infer<typeof ErrorValidacion>;

const entero = ({ min, max }: { min: number; max: number }) => z.number().int().min(min).max(max);

export const ProyectoEntrada = z
  .object({
    nombre: z.string().trim().min(1).max(120),
    descripcion: z.string().max(2000),
    urlBase: z.string().max(2048),
    dominios: z.array(z.string().max(300)).max(50),
    // Además del puerto de la URL base. Cambia el alcance: invalida la autorización.
    puertosLocales: z.array(z.number().int().min(1).max(65535)).max(20),
    // Solo para el login: el crawler nunca los recorre. Cambian el alcance (ADR 025).
    dominiosAutenticacion: z.array(z.string().max(300)).max(20),
    // Para renovar el login un poco antes de que venza. `null`: sin máximo conocido.
    sesionMaxMinutos: z.number().int().min(2).max(720).nullable(),
    maxRps: entero(LIMITES_PROYECTO.maxRps),
    maxPaginas: entero(LIMITES_PROYECTO.maxPaginas),
    maxProfundidad: entero(LIMITES_PROYECTO.maxProfundidad),
    timeoutPaginaSegundos: entero(LIMITES_PROYECTO.timeoutPaginaSegundos),
    // RN-ESC-05. No cambia el alcance: no invalida la autorización.
    maxMinutos: entero(LIMITES_PROYECTO.maxMinutos),
    soloLectura: z.boolean(),
    exclusiones: z.array(z.string().trim().min(1).max(200)).max(200),
    modoDatosSensibles: z.boolean(),
    selectoresSensibles: z.array(z.string().trim().min(1).max(500)).max(200),
    sistemaInterno: z.boolean(),
    permitirLoginHttp: z.boolean(),
  })
  .strict();
export type ProyectoEntrada = z.infer<typeof ProyectoEntrada>;

/** Prueba de qué texto se aceptó: el proceso principal lo compara con el que le corresponde. */
const AceptacionDeclaracion = z
  .object({
    aceptada: z.literal(true),
    version: z.number().int().positive(),
    texto: z.string().max(10000),
  })
  .strict();

export const Declaracion = z
  .object({ version: z.number().int().positive(), texto: z.string() })
  .strict();

export const EstadoAutorizacion = z.discriminatedUnion('vigente', [
  z.object({ vigente: z.literal(true) }).strict(),
  z
    .object({
      vigente: z.literal(false),
      motivo: z.enum(['sin-aceptar', 'version-anterior', 'alcance-cambiado']),
    })
    .strict(),
]);

export type EstadoAutorizacion = z.infer<typeof EstadoAutorizacion>;

export const ProyectoResumen = z
  .object({
    id: IdEntidad,
    nombre: z.string(),
    urlBase: z.string(),
    autorizacion: EstadoAutorizacion,
    credenciales: z.number().int().nonnegative(),
  })
  .strict();
export type ProyectoResumen = z.infer<typeof ProyectoResumen>;

// Acciones tipadas: no hay un campo de texto libre donde pueda quedar una contraseña escrita a mano.
const Selector = z.string().trim().min(1).max(500);
export const PasoLogin = z.discriminatedUnion('accion', [
  z
    .object({
      accion: z.literal('rellenar'),
      selector: Selector,
      origen: z.enum(['usuario', 'secreto']),
    })
    .strict(),
  z.object({ accion: z.literal('click'), selector: Selector }).strict(),
  z.object({ accion: z.literal('esperar'), selector: Selector }).strict(),
]);
export type PasoLogin = z.infer<typeof PasoLogin>;

// Sin indicador no hay forma de saber si el login funcionó: "Probar login" no se habilita.
export const IndicadorExito = z.discriminatedUnion('tipo', [
  z.object({ tipo: z.literal('url'), patron: z.string().trim().min(1).max(500) }).strict(),
  z.object({ tipo: z.literal('aparece'), selector: Selector }).strict(),
  z.object({ tipo: z.literal('desaparece'), selector: Selector }).strict(),
]);
export type IndicadorExito = z.infer<typeof IndicadorExito>;

/** Cómo se inicia sesión (ADR 025). Ninguna tiene un campo de texto libre para un valor secreto. */
export const EstrategiaLogin = z.enum(['formulario', 'sso', 'token-url', 'asistido', 'basica']);
export type EstrategiaLogin = z.infer<typeof EstrategiaLogin>;

const DatosCredencial = {
  proyectoId: IdEntidad,
  nombre: z.string().trim().min(1).max(120),
  // Para escanear con distintos roles; comparar lo que ve cada uno llega en la fase 4.
  rol: z.string().trim().min(1).max(60),
  estrategia: EstrategiaLogin,
  // Vacío en el login asistido y en el token en la URL: no lo usan.
  usuario: z.string().max(320),
  urlLogin: z.string().max(2048),
  pasosLogin: z.array(PasoLogin).max(30),
  indicadorExito: IndicadorExito.nullable().default(null),
};
// El secreto solo viaja de la interfaz al proceso principal. Ningún esquema de salida lo incluye.
const Secreto = z.string().min(1).max(4096);

export const CredencialResumen = z
  .object({
    id: IdEntidad,
    nombre: z.string(),
    usuario: z.string(),
    urlLogin: z.string(),
    pasosLogin: z.array(PasoLogin),
    indicadorExito: IndicadorExito.nullable(),
    rol: z.string(),
    estrategia: EstrategiaLogin,
    // RN-PRY-04: sin indicios (ADR 013). Solo "configurado" y cuándo se reemplazó.
    secretoConfigurado: z.boolean(),
    secretoActualizadoEn: z.string(),
    // La URL de login quedó fuera de los dominios o en http sin la opción: no se puede usar.
    requiereRevision: z.boolean(),
  })
  .strict();
export type CredencialResumen = z.infer<typeof CredencialResumen>;

export const ProyectoDetalle = ProyectoEntrada.extend({
  id: IdEntidad,
  autorizacion: EstadoAutorizacion,
  aceptadaEn: z.string().nullable(),
  // Lo que hay que aceptar para el alcance actual.
  declaracion: Declaracion,
  credenciales: z.array(CredencialResumen),
}).strict();
export type ProyectoDetalle = z.infer<typeof ProyectoDetalle>;

export const EstadoEjecucion = z.enum([
  'encolada',
  'en-curso',
  'finalizada',
  'fallida',
  'cancelada',
  'pausada',
]);
export type EstadoEjecucion = z.infer<typeof EstadoEjecucion>;

export const MotivoFinEjecucion = z.enum([
  'proxy-no-inicio',
  'proxy-caido',
  'runner-caido',
  'navegador-no-disponible',
  // La ventana del login asistido no se pudo abrir (sin pantalla, o el navegador terminó al abrirse).
  'ventana-no-disponible',
  'autorizacion-no-vigente',
  'bloqueo',
  'interrumpida',
  'usuario',
  // Escaneo autenticado (ADR 027).
  'login-fallido',
  'limite-logins',
  'ventana-cerrada',
  'tiempo-agotado',
  'pausa-vencida',
  'credencial-no-disponible',
  // El navegador instalado no está verificado o no coincide con el registrado (D5).
  'instalacion-no-verificada',
]);
export type MotivoFinEjecucion = z.infer<typeof MotivoFinEjecucion>;

const Cantidad = z.number().int().nonnegative();

export const ResumenEjecucion = z
  .object({
    paginasVisitadas: Cantidad,
    linksExcluidos: Cantidad,
    conexionesPermitidas: Cantidad,
    conexionesBloqueadas: Cantidad,
    motivo: MotivoFinEjecucion.nullable(),
    hallazgos: Cantidad,
    // Semana 8 (ADR 047): cuántos hallazgos aparecieron por primera vez, cuántos volvieron estando resueltos
    // (se destacan, CU-09) y cuántos pasaron a «posiblemente resuelto» porque la ejecución los cubrió.
    hallazgosNuevos: Cantidad,
    regresiones: Cantidad,
    posiblementeResueltos: Cantidad,
    // RN-ESC-05: por qué se detuvo antes de recorrer todo. `null` si no quedó nada por recorrer.
    detenido: z.enum(['max-paginas', 'max-tiempo', 'sesion']).nullable(),
    // Cobertura no alcanzada: un reporte tiene que decir qué no cubrió.
    noRecorridosSoloLectura: Cantidad,
    noRecorridosExclusiones: Cantidad,
    // Páginas que fallaron porque el navegador de pruebas no tiene WebGL (ADR 041).
    noRecorridosSinWebGL: Cantidad,
    urlsDescartadas: Cantidad,
    websocketDescartados: Cantidad,
    // Escaneo autenticado: todos los logins, los que se hicieron porque la sesión venció y las
    // renovaciones planificadas por la duración máxima de la sesión.
    logins: Cantidad,
    loginsInesperados: Cantidad,
    renovaciones: Cantidad,
    // EVI-04: cuántos secretos se redactaron en todo lo que se guardó de la ejecución.
    secretosRedactados: Cantidad,
    // Por qué no arrancó el navegador o la ventana: las líneas de Chromium, sin rutas y redactadas.
    // Va acá, cifrado, y no al log (ADR 034).
    diagnostico: z.string().max(300).nullable(),
    // Evidencias (semana 7b): cuántas se guardaron, los fotogramas que se perdieron y los topes que se
    // alcanzaron (la ejecución lo informa: no es un error).
    capturas: Cantidad,
    videos: Cantidad,
    fotogramasPerdidos: Cantidad,
    topesAlcanzados: z.array(z.enum(['capturas', 'video'])).max(2),
    // Capturas que no se tomaron porque no se supo a tiempo qué tapar: falla cerrado, nunca una sin tapar.
    capturasOmitidas: Cantidad,
  })
  .strict();
export type ResumenEjecucion = z.infer<typeof ResumenEjecucion>;

export const EjecucionResumen = z
  .object({
    id: IdEntidad,
    tipo: z.enum(['escaneo', 'prueba-login']),
    estado: EstadoEjecucion,
    inicio: z.string().nullable(),
    fin: z.string().nullable(),
    resumen: ResumenEjecucion,
    // Con qué rol se escaneó. Null: anónimo.
    rol: z.string().nullable(),
  })
  .strict();
export type EjecucionResumen = z.infer<typeof EjecucionResumen>;

export const TipoHallazgo = z.enum([
  'error-http',
  'link-roto',
  'recurso-con-error',
  'error-javascript',
  'console-error',
  'accesibilidad',
  'rendimiento',
  'cookie-insegura',
  'contenido-mixto',
  'login-sin-cifrar',
  'recurso-externo-bloqueado',
  // Semana 6b: un token o una clave en la URL, y el sitio guardando la contraseña en el navegador.
  'parametro-sensible',
  'secreto-en-almacenamiento',
]);
export type TipoHallazgo = z.infer<typeof TipoHallazgo>;

export const SeveridadHallazgo = z.enum(['critica', 'alta', 'media', 'baja', 'informativa']);
export type SeveridadHallazgo = z.infer<typeof SeveridadHallazgo>;

// Los siete estados de la especificación (5.2). «Recurrente» es la aparición de una ocurrencia (ADR 047).
export const EstadoHallazgo = z.enum([
  'nuevo',
  'confirmado',
  'descartado',
  'reportado',
  'posiblemente_resuelto',
  'resuelto',
  'regresion',
]);
export type EstadoHallazgo = z.infer<typeof EstadoHallazgo>;

export const AparicionHallazgo = z.enum(['nueva', 'recurrente', 'regresion']);
export type AparicionHallazgo = z.infer<typeof AparicionHallazgo>;

export const HallazgoVista = z
  .object({
    id: IdEntidad,
    tipo: TipoHallazgo,
    severidad: SeveridadHallazgo,
    titulo: z.string().max(300),
    url: z.string().max(2048),
    urlOrigen: z.string().max(2048).nullable(),
    // Puede traer contenido de la página: redactado, cifrado y mostrado solo acá (ADR 021 y 032).
    detalle: z.string().max(2000),
    // Cuántos secretos se redactaron en este hallazgo: la interfaz lo avisa, sin el valor (EVI-04).
    secretosRedactados: Cantidad,
    // La página donde apareció: sus evidencias. Null en lo guardado antes de la semana 7b.
    paginaId: IdEntidad.nullable(),
  })
  .strict();
export type HallazgoVista = z.infer<typeof HallazgoVista>;

// --- Semana 8: bandeja de hallazgos y comparación (ADR 046 y 047) ---------------------------------------

const Fecha = z.string().max(40);

export const HallazgoBandeja = z
  .object({
    id: IdEntidad,
    proyectoId: IdEntidad,
    proyectoNombre: z.string().max(120),
    tipo: TipoHallazgo,
    severidad: SeveridadHallazgo,
    severidadManual: z.boolean(),
    titulo: z.string().max(300),
    url: z.string().max(2048),
    // Dónde está el problema: el origen, la URL rota o la forma de la página. Redactado.
    alcance: z.string().max(2048),
    // «El mismo problema en varias páginas»: igual tipo y clave. Un hash, nunca la clave.
    grupo: z.string().regex(/^[0-9a-f]{16}$/),
    estado: EstadoHallazgo,
    primeraVezEn: Fecha,
    ultimaVezEn: Fecha,
    cubiertoEn: Fecha.nullable(),
    ocurrencias: Cantidad,
    paginas: Cantidad,
    ultimaAparicion: AparicionHallazgo.nullable(),
    sinCobertura: z.boolean(),
  })
  .strict();
export type HallazgoBandeja = z.infer<typeof HallazgoBandeja>;

export const FiltrosBandeja = z
  .object({
    proyectoId: IdEntidad.nullable(),
    estados: z.array(EstadoHallazgo).max(7),
    severidades: z.array(SeveridadHallazgo).max(5),
    tipos: z.array(TipoHallazgo).max(13),
    soloRegresiones: z.boolean(),
    incluirDescartados: z.boolean(),
    soloSinCobertura: z.boolean(),
  })
  .strict();
export type FiltrosBandeja = z.infer<typeof FiltrosBandeja>;

export const OcurrenciaHistorial = z
  .object({
    ejecucionId: IdEntidad,
    fecha: Fecha,
    url: z.string().max(2048),
    aparicion: AparicionHallazgo,
    secretosRedactados: Cantidad,
  })
  .strict();

export const HallazgoComparado = z
  .object({
    hallazgoId: IdEntidad,
    tipo: TipoHallazgo,
    severidad: SeveridadHallazgo,
    titulo: z.string().max(300),
    alcance: z.string().max(2048),
    estado: EstadoHallazgo,
  })
  .strict();
export type HallazgoComparado = z.infer<typeof HallazgoComparado>;

const ListaComparada = z.array(HallazgoComparado).max(1000);

export const PaginaVista = z
  .object({
    id: IdEntidad,
    url: z.string().max(2048),
    status: z.number().int().nullable(),
    tiempoCargaMs: z.number().int().nullable(),
    profundidad: Cantidad,
  })
  .strict();

export const TipoEvidencia = z.enum(['captura', 'video', 'traza', 'har', 'snapshot-dom']);
export type TipoEvidencia = z.infer<typeof TipoEvidencia>;

/** Una evidencia, sin su contenido ni su semilla. Nada de esto es texto del sitio. */
export const EvidenciaVista = z
  .object({
    id: IdEntidad,
    tipo: TipoEvidencia,
    paginaId: IdEntidad.nullable(),
    creadaEn: z.string(),
    tamano: Cantidad,
    secretosRedactados: Cantidad,
    revisionPendiente: z.boolean(),
    // EXP-02: el video y los snapshots no se pueden redactar del todo.
    puedeTenerDatosSensibles: z.boolean(),
    ancho: Cantidad.nullable(),
    alto: Cantidad.nullable(),
    duracionMs: Cantidad.nullable(),
    fotogramas: Cantidad.nullable(),
    fotogramasPerdidos: Cantidad,
    enmascarados: Cantidad.nullable(),
    entradas: Cantidad.nullable(),
    modoSensible: z.boolean(),
    // Un video recibido que se redujo al importarlo (ADR 050). Distinto de un fotograma perdido.
    reducido: z
      .object({ original: Cantidad, conservados: Cantidad, unoDeCada: Cantidad })
      .strict()
      .nullable(),
  })
  .strict();
export type EvidenciaVista = z.infer<typeof EvidenciaVista>;

/** Lo que se muestra de una evidencia. Las imágenes van en bytes y la interfaz las dibuja en un canvas. */
export const MAX_BYTES_IMAGEN = 20 * 1024 * 1024;
export const MAX_CARACTERES_TEXTO = 8 * 1024 * 1024;
const Imagen = z
  .instanceof(Uint8Array)
  .refine((datos) => datos.byteLength > 0 && datos.byteLength <= MAX_BYTES_IMAGEN);
const Hueco = z.object({ t: Cantidad, cantidad: Cantidad }).strict();

export const VistaEvidencia = z.discriminatedUnion('tipo', [
  z
    .object({
      tipo: z.literal('imagen'),
      formato: z.enum(['image/png', 'image/jpeg']),
      datos: Imagen,
    })
    .strict(),
  z
    .object({
      tipo: z.literal('video'),
      tiempos: z.array(Cantidad).max(100_000),
      huecos: z.array(Hueco).max(100_000),
      fotogramasPerdidos: Cantidad,
    })
    .strict(),
  z
    .object({
      tipo: z.literal('texto'),
      formato: z.enum(['traza', 'har', 'html-texto']),
      texto: z.string().max(MAX_CARACTERES_TEXTO),
    })
    .strict(),
]);
export type VistaEvidencia = z.infer<typeof VistaEvidencia>;

/** Lo que el proceso principal manda a la interfaz mientras corre una ejecución. */
export const ProgresoEjecucion = z
  .object({
    ejecucionId: IdEntidad,
    estado: EstadoEjecucion,
    paginaActual: z.string().max(2048).nullable(),
    paginasVisitadas: Cantidad,
    hallazgos: Cantidad,
    conexionesBloqueadas: Cantidad,
    // Lo que la ejecución espera de la persona: entrar en la ventana, volver a entrar después de una
    // pausa, o un enlace nuevo. Null: nada.
    espera: z.enum(['login-asistido', 'sesion-vencida', 'enlace-vencido']).nullable(),
  })
  .strict();
export type ProgresoEjecucion = z.infer<typeof ProgresoEjecucion>;

export const ConexionEjecucion = z
  .object({
    fecha: z.string(),
    proceso: z.enum(['proxy', 'navegador', 'runner']),
    // Solo host y puerto: una ruta o una query pueden tener tokens.
    destino: z.string().max(300),
    permitida: z.boolean(),
    regla: z.string().max(60),
  })
  .strict();
export type ConexionEjecucion = z.infer<typeof ConexionEjecucion>;

const respuestaConErrores = <T extends z.ZodObject>(exito: T) =>
  z.union([
    exito,
    z
      .object({ resultado: z.literal('rechazado'), errores: z.array(ErrorValidacion).min(1) })
      .strict(),
  ]);

// --- Semana 9a: reportes de bug y exportación guiada (ADR 048) -----------------------------------------

const TextoReporte = (max: number) => z.string().max(max);

export const ContenidoReporte = z
  .object({
    titulo: TextoReporte(300),
    pasos: z.array(TextoReporte(2000)).max(50),
    esperado: TextoReporte(10_000),
    obtenido: TextoReporte(10_000),
    entorno: z
      .object({
        url: TextoReporte(2048),
        navegador: TextoReporte(200),
        viewport: TextoReporte(50),
        fecha: TextoReporte(40),
        ejecucionId: TextoReporte(40),
      })
      .strict(),
  })
  .strict();
export type ContenidoReporte = z.infer<typeof ContenidoReporte>;

export const FormatoExportacion = z.enum(['pdf', 'markdown', 'zip']);
export type FormatoExportacion = z.infer<typeof FormatoExportacion>;

export const EvidenciaDeReporte = z
  .object({
    id: IdEntidad,
    clase: z.enum(['captura', 'detalle', 'video', 'traza', 'har', 'snapshot-dom']),
    // Captura y detalle, en todo; traza y HAR, en el ZIP y el paquete; video y snapshot, solo en el paquete
    // (EXP-02, EXP-05, ADR 049).
    salidas: z.array(z.enum(['pdf', 'markdown', 'zip', 'paquete'])).max(4),
    porDefecto: z.boolean(),
    paraDesarrollo: z.boolean(),
    hallazgoId: IdEntidad.nullable(),
    secretosRedactados: Cantidad,
    revisionPendiente: z.boolean(),
    puedeTenerDatosSensibles: z.boolean(),
  })
  .strict();

export const ReporteVista = z
  .object({
    id: IdEntidad,
    proyectoId: IdEntidad,
    severidad: SeveridadHallazgo,
    estado: z.enum(['borrador', 'exportado', 'recibido']),
    contenido: ContenidoReporte,
    alertasDetector: Cantidad,
    hallazgos: z
      .array(
        z
          .object({
            id: IdEntidad,
            tipo: TipoHallazgo,
            severidad: SeveridadHallazgo,
            titulo: z.string().max(300),
            url: z.string().max(2048),
            estado: EstadoHallazgo,
          })
          .strict(),
      )
      .max(50),
    evidencias: z.array(EvidenciaDeReporte).max(500),
    // Un reporte recibido en un paquete (ADR 050): de solo lectura. Sus detalles van como texto: se muestran
    // como texto plano, nunca como HTML ni Markdown (ENT-05).
    recibido: z
      .object({
        recibidoEn: z.string().max(40),
        // Sus evidencias se ven con el visor de siempre, por esta ejecución (que no aparece en las listas).
        ejecucionId: IdEntidad,
        detalles: z
          .array(
            z
              .object({
                id: IdEntidad,
                texto: z.string().max(MAX_CARACTERES_TEXTO),
                secretosRedactados: Cantidad,
              })
              .strict(),
          )
          .max(500),
      })
      .strict()
      .nullable(),
  })
  .strict();
export type ReporteVista = z.infer<typeof ReporteVista>;

const Recuadro = z
  .object({
    x: z.number().int().min(0).max(20_000),
    y: z.number().int().min(0).max(20_000),
    ancho: z.number().int().min(1).max(20_000),
    alto: z.number().int().min(1).max(20_000),
  })
  .strict();

const RechazoExportacion = z.enum([
  'no-existe',
  'sin-evidencia',
  'evidencia-ajena',
  // Una evidencia que ese formato no lleva (por ejemplo, el video fuera del paquete).
  'formato-no-admite',
  // Un reporte recibido en un paquete no se vuelve a exportar (ADR 050).
  'solo-lectura',
  'requiere-confirmacion',
  'no-se-pudo-generar',
]);

export const ipcContract = {
  'app:getInfo': { request: Empty, response: AppInfo },
  // Los avisos de terceros que arma el build (D11), como texto plano. No disponible en un build viejo.
  'app:avisosDeTerceros': {
    request: Empty,
    response: z.discriminatedUnion('disponible', [
      z.object({ disponible: z.literal(true), texto: z.string().max(4_000_000) }).strict(),
      z.object({ disponible: z.literal(false) }).strict(),
    ]),
  },
  'security:getStatus': { request: Empty, response: SecurityStatus },
  // Estado del firewall de Windows (D7 a): sin parámetros. Lo lee el proceso principal con reg.exe y
  // argumentos constantes (main/security/firewall.ts).
  'security:firewall': {
    request: Empty,
    response: z.discriminatedUnion('estado', [
      z.object({ estado: z.literal('encendido') }).strict(),
      z
        .object({
          estado: z.literal('apagado'),
          perfiles: z
            .array(z.enum(['dominio', 'privado', 'publico']))
            .min(1)
            .max(3),
        })
        .strict(),
      z.object({ estado: z.literal('no-se-pudo') }).strict(),
      z.object({ estado: z.literal('no-aplica') }).strict(),
    ]),
  },
  'privacy:listConnections': {
    request: z.object({ limit: z.number().int().min(1).max(500) }).strict(),
    response: z.array(ConnectionEntry),
  },
  'appearance:get': { request: Empty, response: AppearanceState },
  'appearance:setTheme': {
    request: z.object({ preference: ThemePreference }).strict(),
    response: AppearanceState,
  },
  // Se guarda en la configuración cifrada: con la bóveda bloqueada, se rechaza (no está en
  // CANALES_SIN_BOVEDA).
  'appearance:setBarraLateral': {
    request: z.object({ estado: BarraLateral }).strict(),
    response: AppearanceState,
  },
  'vault:getStatus': { request: Empty, response: VaultStatus },
  'vault:create': {
    request: z
      .object({
        contrasena: Contrasena,
        confirmacion: Contrasena,
        // CU-00: sin esta confirmación no se crea nada.
        entiendeSinRecuperacion: z.literal(true),
      })
      .strict(),
    response: z.discriminatedUnion('resultado', [
      z.object({ resultado: z.literal('creada') }).strict(),
      z.object({ resultado: z.literal('rechazada'), motivo: MotivoRechazoContrasena }).strict(),
    ]),
  },
  'vault:unlock': {
    request: z.object({ contrasena: Contrasena }).strict(),
    response: z.discriminatedUnion('resultado', [
      z.object({ resultado: z.literal('desbloqueada') }).strict(),
      z
        .object({
          resultado: z.literal('rechazada'),
          esperaSegundos: z.number().int().nonnegative(),
        })
        .strict(),
    ]),
  },
  'vault:lock': {
    request: Empty,
    response: z.object({ estado: z.literal('bloqueada') }).strict(),
  },
  'vault:getSettings': { request: Empty, response: VaultSettings },
  'vault:setSettings': { request: VaultSettings, response: VaultSettings },
  // Las rutas las elige el proceso principal con un diálogo nativo: nunca viajan por IPC.
  'vault:createBackup': {
    request: Empty,
    response: z.object({ resultado: z.enum(['creada', 'cancelada']) }).strict(),
  },
  'vault:restoreBackup': {
    request: z.object({ contrasena: Contrasena }).strict(),
    response: z.object({ resultado: z.enum(['restaurada', 'cancelada', 'rechazada']) }).strict(),
  },
  'proyectos:listar': { request: Empty, response: z.array(ProyectoResumen) },
  'proyectos:obtener': {
    request: z.object({ id: IdEntidad }).strict(),
    response: ProyectoDetalle.nullable(),
  },
  // Para que el asistente muestre los errores antes del último paso. No guarda nada.
  'proyectos:validar': {
    request: z.object({ proyecto: ProyectoEntrada, id: IdEntidad.optional() }).strict(),
    response: z
      .object({
        errores: z.array(ErrorValidacion),
        dominioPropuesto: z.string().nullable(),
        declaracion: Declaracion.nullable(),
      })
      .strict(),
  },
  // CU-01: el proyecto, su clave y la aceptación se crean juntos. Sin aceptación no se crea.
  'proyectos:crear': {
    request: z.object({ proyecto: ProyectoEntrada, aceptacion: AceptacionDeclaracion }).strict(),
    response: respuestaConErrores(
      z.object({ resultado: z.literal('creado'), id: IdEntidad }).strict(),
    ),
  },
  'proyectos:actualizar': {
    request: z.object({ id: IdEntidad, proyecto: ProyectoEntrada }).strict(),
    response: respuestaConErrores(
      z.object({ resultado: z.literal('actualizado'), autorizacion: EstadoAutorizacion }).strict(),
    ),
  },
  'proyectos:eliminar': {
    request: z.object({ id: IdEntidad, nombreConfirmacion: z.string().max(120) }).strict(),
    response: z.object({ resultado: z.enum(['eliminado', 'nombre-no-coincide']) }).strict(),
  },
  'proyectos:aceptarAutorizacion': {
    request: z.object({ id: IdEntidad, aceptacion: AceptacionDeclaracion }).strict(),
    response: z.object({ resultado: z.enum(['aceptada', 'declaracion-distinta']) }).strict(),
  },
  // Crear lleva secreto; editar, nunca: se reemplaza solo por `credenciales:reemplazarSecreto`.
  'credenciales:guardar': {
    request: z.union([
      z.object({ ...DatosCredencial, secreto: Secreto }).strict(),
      z.object({ ...DatosCredencial, credencialId: IdEntidad }).strict(),
      // Solo el login asistido se crea sin secreto: la persona lo escribe en la ventana.
      z.object({ ...DatosCredencial }).strict(),
    ]),
    response: respuestaConErrores(
      z.object({ resultado: z.literal('guardada'), credencialId: IdEntidad }).strict(),
    ),
  },
  'credenciales:reemplazarSecreto': {
    request: z
      .object({ proyectoId: IdEntidad, credencialId: IdEntidad, secreto: Secreto })
      .strict(),
    response: respuestaConErrores(z.object({ resultado: z.literal('reemplazado') }).strict()),
  },
  'credenciales:eliminar': {
    request: z.object({ proyectoId: IdEntidad, credencialId: IdEntidad }).strict(),
    response: z.object({ resultado: z.literal('eliminada') }).strict(),
  },
  // Devuelve solo el resultado y un motivo genérico: nunca contenido de la página (EVI-01).
  'credenciales:probarLogin': {
    request: z.object({ proyectoId: IdEntidad, credencialId: IdEntidad }).strict(),
    response: z.discriminatedUnion('resultado', [
      z.object({ resultado: z.literal('funciono') }).strict(),
      // No se hizo ningún intento: se llegó al límite (LIMITE_PRUEBAS_LOGIN).
      z
        .object({ resultado: z.literal('limite'), esperaSegundos: z.number().int().positive() })
        .strict(),
      z
        .object({
          resultado: z.literal('fallo'),
          motivo: z.enum([
            'no-confirmado',
            'sin-indicador',
            'estrategia-no-disponible',
            'credencial-a-revisar',
            'sin-autorizacion',
            'ocupado',
            'no-se-pudo-ejecutar',
            // Login asistido: la persona cerró la ventana sin terminar.
            'ventana-cerrada',
            // Login asistido: pasaron 5 minutos sin que se cumpla el indicador.
            'tiempo-agotado',
            // Login asistido: la ventana del navegador de pruebas no se pudo abrir.
            'ventana-no-disponible',
            // D5: verificando el navegador instalado, o no coincide con el registrado.
            'instalacion-verificando',
            'instalacion-alterada',
          ]),
        })
        .strict(),
    ]),
  },
  // Con `credencialId`, un escaneo autenticado con ese rol; null, anónimo.
  'ejecuciones:lanzarEscaneo': {
    request: z.object({ proyectoId: IdEntidad, credencialId: IdEntidad.nullable() }).strict(),
    response: z.discriminatedUnion('resultado', [
      z.object({ resultado: z.literal('encolada'), ejecucionId: IdEntidad }).strict(),
      z
        .object({
          resultado: z.literal('rechazada'),
          motivo: z.enum([
            'ya-en-curso',
            'sin-autorizacion',
            'credencial-no-usable',
            'estrategia-no-disponible',
            // D5: verificando el navegador instalado, o no coincide con el registrado.
            'instalacion-verificando',
            'instalacion-alterada',
          ]),
        })
        .strict(),
    ]),
  },
  // Una ejecución pausada sigue: vuelve a entrar (login asistido o enlace nuevo).
  'ejecuciones:reanudar': {
    request: z.object({ ejecucionId: IdEntidad }).strict(),
    response: z.object({ resultado: z.enum(['reanudada', 'no-pausada']) }).strict(),
  },
  'ejecuciones:cancelar': {
    request: z.object({ ejecucionId: IdEntidad }).strict(),
    response: z.object({ resultado: z.enum(['cancelada', 'ya-terminada']) }).strict(),
  },
  'ejecuciones:listar': {
    request: z.object({ proyectoId: IdEntidad }).strict(),
    response: z.array(EjecucionResumen),
  },
  'evidencias:listar': {
    request: z.object({ ejecucionId: IdEntidad }).strict(),
    response: z.array(EvidenciaVista).max(10_000),
  },
  // Descifra en el proceso principal y devuelve el contenido solo para mostrarlo (3.7): nunca rutas.
  'evidencias:obtenerVista': {
    request: z.object({ evidenciaId: IdEntidad }).strict(),
    response: VistaEvidencia.nullable(),
  },
  'evidencias:obtenerFotograma': {
    request: z
      .object({ evidenciaId: IdEntidad, indice: z.number().int().min(0).max(99_999) })
      .strict(),
    response: z.object({ datos: Imagen, t: Cantidad }).strict().nullable(),
  },
  // EVI-05: al activar el modo datos sensibles, lo que ya existe y no cumple (f6).
  'evidencias:noCumplenModoSensible': {
    request: z.object({ proyectoId: IdEntidad }).strict(),
    response: z.object({ videos: Cantidad, snapshots: Cantidad }).strict(),
  },
  'evidencias:resolverModoSensible': {
    request: z
      .object({ proyectoId: IdEntidad, accion: z.enum(['eliminar', 'conservar']) })
      .strict(),
    response: z.object({ cantidad: Cantidad }).strict(),
  },
  // Semana 8: la bandeja, las decisiones de la persona y la comparación (ADR 047).
  'hallazgos:listar': {
    request: FiltrosBandeja,
    response: z.array(HallazgoBandeja).max(1000),
  },
  // El motivo de un descarte se descifra solo para mostrarlo acá.
  'hallazgos:detalle': {
    request: z.object({ hallazgoId: IdEntidad }).strict(),
    response: z
      .object({
        historial: z.array(OcurrenciaHistorial).max(200),
        motivoDescarte: z.string().max(500).nullable(),
      })
      .strict()
      .nullable(),
  },
  'hallazgos:decidir': {
    request: z.discriminatedUnion('accion', [
      z.object({ accion: z.literal('confirmar'), hallazgoId: IdEntidad }).strict(),
      z
        .object({
          accion: z.literal('descartar'),
          hallazgoId: IdEntidad,
          motivo: z.string().trim().min(1).max(500),
        })
        .strict(),
      z.object({ accion: z.literal('resolver'), hallazgoId: IdEntidad }).strict(),
      z.object({ accion: z.literal('reabrir'), hallazgoId: IdEntidad }).strict(),
    ]),
    response: z.discriminatedUnion('resultado', [
      z.object({ resultado: z.literal('hecho'), estado: EstadoHallazgo }).strict(),
      z
        .object({
          resultado: z.literal('rechazada'),
          motivo: z.enum(['no-existe', 'no-corresponde']),
        })
        .strict(),
    ]),
  },
  'hallazgos:cambiarSeveridad': {
    request: z.object({ hallazgoId: IdEntidad, severidad: SeveridadHallazgo }).strict(),
    response: z.object({ resultado: z.enum(['hecho', 'no-existe']) }).strict(),
  },
  // Solo los «posiblemente resueltos»: los demás se rechazan.
  'hallazgos:resolverEnLote': {
    request: z.object({ hallazgoIds: z.array(IdEntidad).min(1).max(500) }).strict(),
    response: z.object({ resueltos: Cantidad, rechazados: Cantidad }).strict(),
  },
  'ejecuciones:listarTodas': {
    request: z.object({ proyectoId: IdEntidad.nullable() }).strict(),
    response: z
      .array(
        EjecucionResumen.extend({
          proyectoId: IdEntidad,
          proyectoNombre: z.string().max(120),
        }).strict(),
      )
      .max(500),
  },
  'ejecuciones:comparar': {
    request: z.object({ anteriorId: IdEntidad, posteriorId: IdEntidad }).strict(),
    response: z.discriminatedUnion('resultado', [
      z
        .object({
          resultado: z.literal('comparada'),
          anteriorId: IdEntidad,
          posteriorId: IdEntidad,
          nuevos: ListaComparada,
          recurrentes: ListaComparada,
          regresiones: ListaComparada,
          resueltos: ListaComparada,
          noCubiertos: ListaComparada,
        })
        .strict(),
      z
        .object({
          resultado: z.literal('rechazada'),
          motivo: z.enum(['misma', 'no-existe', 'otro-proyecto', 'no-terminada']),
        })
        .strict(),
    ]),
  },
  'reportes:crear': {
    request: z.object({ hallazgoIds: z.array(IdEntidad).min(1).max(50) }).strict(),
    response: z.discriminatedUnion('resultado', [
      z.object({ resultado: z.literal('creado'), reporteId: IdEntidad }).strict(),
      z
        .object({
          resultado: z.literal('rechazada'),
          motivo: z.enum(['no-existe', 'otro-proyecto', 'no-corresponde']),
        })
        .strict(),
    ]),
  },
  'reportes:obtener': {
    request: z.object({ reporteId: IdEntidad }).strict(),
    response: ReporteVista.nullable(),
  },
  'reportes:listar': {
    request: z.object({ proyectoId: IdEntidad.nullable() }).strict(),
    response: z
      .array(
        z
          .object({
            id: IdEntidad,
            proyectoId: IdEntidad,
            proyectoNombre: z.string().max(120),
            titulo: z.string().max(300),
            severidad: SeveridadHallazgo,
            estado: z.enum(['borrador', 'exportado', 'recibido']),
            hallazgos: Cantidad,
            exportaciones: Cantidad,
            actualizadoEn: z.string().max(40),
          })
          .strict(),
      )
      .max(500),
  },
  // Lo que se guarda vuelve redactado: la persona ve qué se tapó (EVI-04).
  'reportes:guardar': {
    request: z
      .object({ reporteId: IdEntidad, severidad: SeveridadHallazgo, contenido: ContenidoReporte })
      .strict(),
    response: z
      .object({ contenido: ContenidoReporte, alertasDetector: Cantidad })
      .strict()
      .nullable(),
  },
  // Exactamente lo que sale: el texto y los archivos, por nombre (IDs), y si está cifrado.
  'reportes:vistaPrevia': {
    request: z
      .object({
        reporteId: IdEntidad,
        formato: FormatoExportacion,
        evidenciaIds: z.array(IdEntidad).max(500),
      })
      .strict(),
    response: z.discriminatedUnion('resultado', [
      z
        .object({
          resultado: z.literal('lista'),
          texto: z.string().max(2_000_000),
          archivos: z.array(z.string().max(200)).max(600),
          cifrado: z.literal(false),
          capturas: Cantidad,
          alertasSinRevisar: Cantidad,
        })
        .strict(),
      z.object({ resultado: z.literal('rechazada'), motivo: RechazoExportacion }).strict(),
    ]),
  },
  // El destino lo elige el proceso principal: la interfaz nunca manda ni recibe una ruta.
  'reportes:exportar': {
    request: z
      .object({
        reporteId: IdEntidad,
        formato: FormatoExportacion,
        evidenciaIds: z.array(IdEntidad).max(500),
        confirmaAlertas: z.boolean(),
      })
      .strict(),
    response: z.discriminatedUnion('resultado', [
      z.object({ resultado: z.literal('exportado') }).strict(),
      z.object({ resultado: z.literal('cancelado') }).strict(),
      z.object({ resultado: z.literal('rechazada'), motivo: RechazoExportacion }).strict(),
    ]),
  },
  // La imagen la arma la interfaz; el proceso principal vuelve a tapar los recuadros y la limpia.
  'reportes:exportarCaptura': {
    request: z
      .object({
        reporteId: IdEntidad,
        evidenciaId: IdEntidad,
        imagen: Imagen,
        tapados: z.array(Recuadro).max(100),
      })
      .strict(),
    response: z.discriminatedUnion('resultado', [
      z.object({ resultado: z.literal('exportado') }).strict(),
      z.object({ resultado: z.literal('cancelado') }).strict(),
      z
        .object({
          resultado: z.literal('rechazada'),
          motivo: z.enum(['no-existe', 'evidencia-ajena', 'imagen-invalida']),
        })
        .strict(),
    ]),
  },
  // Semana 9b: el paquete cifrado (ADR 050). La contraseña la muestra el proceso principal, una sola vez:
  // ninguna respuesta la trae. El destino y el archivo a importar los elige el principal.
  'paquetes:exportar': {
    request: z
      .object({
        reporteId: IdEntidad,
        evidenciaIds: z.array(IdEntidad).max(500),
        confirmaAlertas: z.boolean(),
      })
      .strict(),
    response: z.discriminatedUnion('resultado', [
      z.object({ resultado: z.literal('exportado') }).strict(),
      z.object({ resultado: z.literal('cancelado') }).strict(),
      z
        .object({
          resultado: z.literal('rechazada'),
          motivo: z.enum([
            'no-existe',
            'sin-evidencia',
            'evidencia-ajena',
            'formato-no-admite',
            'solo-lectura',
            'requiere-confirmacion',
            'no-se-pudo-generar',
            'demasiado-grande',
          ]),
        })
        .strict(),
    ]),
  },
  // Lo que va en el paquete: los archivos, por nombre (IDs). Va cifrado; la contraseña no viaja.
  'paquetes:vistaPrevia': {
    request: z.object({ reporteId: IdEntidad, evidenciaIds: z.array(IdEntidad).max(500) }).strict(),
    response: z.discriminatedUnion('resultado', [
      z
        .object({
          resultado: z.literal('lista'),
          archivos: z.array(z.string().max(200)).max(600),
          cifrado: z.literal(true),
          conVideo: z.boolean(),
          alertasSinRevisar: Cantidad,
        })
        .strict(),
      z.object({ resultado: z.literal('rechazada'), motivo: RechazoExportacion }).strict(),
    ]),
  },
  // La contraseña va de la interfaz al principal, como la de la bóveda. Nunca vuelve.
  'paquetes:importar': {
    request: z.object({ contrasena: z.string().min(1).max(64) }).strict(),
    response: z.discriminatedUnion('resultado', [
      z
        .object({ resultado: z.literal('importado'), proyectoId: IdEntidad, reporteId: IdEntidad })
        .strict(),
      z.object({ resultado: z.literal('cancelado') }).strict(),
      z
        .object({
          resultado: z.literal('rechazada'),
          motivo: z.enum([
            'contrasena-invalida',
            'demasiado-grande',
            'tamano',
            'version',
            'formato',
            'contrasena-o-alterado',
            'limite',
            'manifiesto',
            'archivo-invalido',
            'tiempo-agotado',
            'memoria-agotada',
            'proceso-fallo',
            'no-se-pudo-guardar',
          ]),
        })
        .strict(),
    ]),
  },
  // Semana 9b: el reporte de ejecución (EXP-04, ADR 049). Ninguna ruta: el destino lo elige el principal.
  'informes:vistaPrevia': {
    request: z.object({ ejecucionId: IdEntidad }).strict(),
    response: z.discriminatedUnion('resultado', [
      z
        .object({
          resultado: z.literal('lista'),
          contenido: z.array(z.string().max(500)).max(20),
          cifrado: z.literal(false),
          alertasSinRevisar: Cantidad,
        })
        .strict(),
      z
        .object({
          resultado: z.literal('rechazada'),
          motivo: z.enum(['no-existe', 'no-terminada']),
        })
        .strict(),
    ]),
  },
  'informes:exportar': {
    request: z
      .object({
        ejecucionId: IdEntidad,
        formato: z.enum(['pdf', 'html']),
        confirmaAlertas: z.boolean(),
      })
      .strict(),
    response: z.discriminatedUnion('resultado', [
      z.object({ resultado: z.literal('exportado') }).strict(),
      z.object({ resultado: z.literal('cancelado') }).strict(),
      z
        .object({
          resultado: z.literal('rechazada'),
          motivo: z.enum([
            'no-existe',
            'no-terminada',
            'requiere-confirmacion',
            'no-se-pudo-generar',
          ]),
        })
        .strict(),
    ]),
  },
  // La interfaz no tiene permiso de portapapeles: copia por acá, redactado (3.9).
  'portapapeles:copiar': {
    request: z.object({ texto: z.string().max(2_000_000), sensible: z.boolean() }).strict(),
    response: z.object({ limpiaEnMs: Cantidad.nullable() }).strict(),
  },
  'ejecuciones:detalle': {
    request: z.object({ ejecucionId: IdEntidad }).strict(),
    response: z
      .object({
        ejecucion: EjecucionResumen,
        conexiones: z.array(ConexionEjecucion),
        hallazgos: z.array(HallazgoVista),
        paginas: z.array(PaginaVista),
      })
      .strict()
      .nullable(),
  },
} as const;

/**
 * Canales que exponen o modifican datos: con la bóveda bloqueada se rechazan todos (RN-BOV-03). Una
 * lista de permitidos: un canal nuevo queda bloqueado salvo que se agregue acá de forma explícita.
 */
export const CANALES_SIN_BOVEDA: ReadonlySet<string> = new Set([
  'app:getInfo',
  'security:getStatus',
  'appearance:get',
  'vault:getStatus',
  'vault:create',
  'vault:unlock',
  'vault:lock',
  'vault:restoreBackup',
]);

export type IpcContract = typeof ipcContract;
export type IpcChannel = keyof IpcContract;
export type IpcRequest<C extends IpcChannel> = z.input<IpcContract[C]['request']>;
export type IpcResponse<C extends IpcChannel> = z.output<IpcContract[C]['response']>;

export const IPC_CHANNELS = Object.keys(ipcContract) as IpcChannel[];

/**
 * Eventos del proceso principal a la interfaz. El principal valida lo que manda con el esquema; la
 * interfaz solo se suscribe por las funciones del preload.
 */
export const ipcEventos = {
  'ejecuciones:progreso': ProgresoEjecucion,
} as const;
export type IpcEvento = keyof typeof ipcEventos;

/** Respuesta envuelta: los errores llegan a la interfaz sin detalles internos. */
export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: IpcErrorCode };

export const IpcErrorCode = z.enum([
  'ORIGEN_NO_PERMITIDO',
  'ENTRADA_INVALIDA',
  'CANAL_DESCONOCIDO',
  'BOVEDA_BLOQUEADA',
  'ERROR_INTERNO',
]);
export type IpcErrorCode = z.infer<typeof IpcErrorCode>;

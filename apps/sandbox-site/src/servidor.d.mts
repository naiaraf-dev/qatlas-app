export const HOST_ESCUCHA: string;
export const PUERTO_POR_DEFECTO: number;
export const HOST_SITIO: string;
/** El nombre que sugiere la zona `/descargas/` para su `.exe` inofensivo. */
export const NOMBRE_DESCARGA: string;
/** Lo que tira `/webgl` cuando el navegador no tiene WebGL. */
export const MENSAJE_SIN_WEBGL: string;
export const CREDENCIALES_DE_PRUEBA: { usuario: string; clave: string };
export const HOSTS_DE_FUGA: string[];
export const HOSTS_UDP_DE_FUGA: string[];
export const MAPA_DE_HOSTS: Readonly<Record<string, string>>;
export const REGLAS_RESOLVER: string;
export const HOST_IDP: string;
export const HOST_PORTAL: string;
export const USUARIOS_APP: Readonly<Record<'admin' | 'lector', { usuario: string; clave: string }>>;
export const USUARIO_BASICA: { usuario: string; clave: string };

export interface ZonaAutenticada {
  registro: {
    logins: { via: 'formulario' | 'sso' | 'token' | 'mfa'; rol: string }[];
    vencidas: string[];
    segundoFactor: number;
    basicaRechazada: number;
    rutasConSesion: string[];
  };
  vencerSesiones(): void;
  aprobarSegundoFactor(): void;
  emitirEnlace(
    rol: 'admin' | 'lector',
    opciones?: { reutilizable?: boolean; token?: string },
  ): string;
}

export interface SandboxActivo {
  puerto: number;
  /** Una API en otro puerto: llega si el proyecto lo declara. */
  puertoApi: number;
  /** Otro servicio local, no declarado: si algo llega acá, el proxy falló. */
  puertoTrampa: number;
  /** Receptor UDP: si llega algo, salió del navegador sin pasar por el proxy. */
  puertoUdp: number;
  /** 0 si no se le pasó un certificado. */
  puertoHttps: number;
  direccion: string;
  url: string;
  registro: {
    fugas: string[];
    trampas: string[];
    posts: string[];
    api: string[];
    puertoNoDeclarado: string[];
    websockets: string[];
    serviceWorkers: string[];
    hosts: string[];
    udp: number[];
    tls: (string | null)[];
    https: string[];
    intentosLogin: string[];
    /** Cada página pedida, en orden. Sirve de señal: el navegador llegó hasta acá. */
    rutas: string[];
    /** Lo que una página mandó por WebSocket. En solo lectura, nada. */
    wsMensajes: string[];
  };
  autenticacion: ZonaAutenticada;
  /**
   * La zona `/descargas/` (descargas.mjs): el contenido único del `.exe` inofensivo y cada vez que el
   * navegador lo pidió (el testigo de que hubo un intento).
   */
  descargas: { registro: { pedidos: ('archivo.exe' | 'adjunto')[] }; contenido: Buffer };
  /** El log del backend de prueba (TS-13): lo que imprimió el servidor. */
  registroBackend: string[];
  /** Arregla un bug plantado, por su ID del oráculo (`ARREGLABLES`). Uno que no se puede arreglar falla. */
  arreglar(id: Arreglable): void;
  /** Lo vuelve a plantar: la regresión que el escáner tiene que detectar (ADR 047). */
  reintroducir(id: Arreglable): void;
  arreglados(): Arreglable[];
  cerrar(): Promise<void>;
}

/** Los bugs plantados que un test puede arreglar y reintroducir entre ejecuciones. */
export const ARREGLABLES: readonly Arreglable[];
export type Arreglable =
  | 'http-500'
  | 'js-excepcion'
  | 'consola-error'
  | 'link-roto-1'
  | 'link-roto-2'
  | 'a11y-imagen-sin-alt'
  | 'a11y-boton-sin-nombre'
  | 'a11y-campo-sin-etiqueta'
  | 'a11y-contraste';

/** El canario de las páginas de /fugas cuando no se pasa uno (el del oráculo). */
export const CANARIO_POR_DEFECTO: string;
/** Un JWT y una clave PEM de prueba: inventados, armados por partes. */
export const JWT_DE_PRUEBA: string;
/** La fuente empaquetada del texto que leen los tests con OCR (`fuente.mjs`). */
export const RUTA_FUENTE: string;
export const FAMILIA_CONTROL: string;
export const ESTILO_FUENTE: string;
export function leerFuenteDeControl(): Buffer;
/** El texto testigo del OCR, en toda página HTML del sandbox (testigo.mjs). */
export const TESTIGO_OCR: string;

/** Lo que se ve en las páginas de /evidencias (semana 7b). Inventado. */
export const DATOS_SENSIBLES_DE_PRUEBA: Readonly<{
  nombre: string;
  documento: string;
  email: string;
  telefono: string;
  clave: string;
  oculto: string;
  nota: string;
}>;
export const CAMPOS_DEL_FORMULARIO: number;
export function valorDeCampo(n: number): string;
export const PEM_DE_PRUEBA: string;

export function iniciarSandbox(opciones?: {
  puerto?: number;
  demoraLentaMs?: number;
  tls?: { key: string; cert: string };
  sesion?: { inactividadMs?: number; maximoMs?: number; maximoPaginas?: number };
  ahora?: () => number;
  hosts?: { app: string; idp: string; portal: string };
  /** TS-01: la contraseña del admin, el token de los enlaces y lo que filtran las páginas de /fugas. */
  canario?: string;
}): Promise<SandboxActivo>;

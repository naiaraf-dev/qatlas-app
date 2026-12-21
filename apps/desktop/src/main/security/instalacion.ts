import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';

/**
 * Integridad del navegador instalado (ADR 020 y 051, D5). Sin firma del instalador, la app lo verifica
 * ella misma:
 *
 * - Una vez por versión: el hash de toda la carpeta del navegador contra el REGISTRADO
 *   (`scripts/navegador-hashes.json`), que el build deja dentro del bundle (cubierto por la validación
 *   del asar). Si coincide, se guarda en la bóveda la versión y el SHA-256 de `chrome.exe`.
 * - En cada desbloqueo: solo el SHA-256 de `chrome.exe` contra el guardado (milisegundos).
 * - Los `.node` se verifican en cada arranque, antes de cargarlos (ADR 007).
 *
 * Mientras no está verificada, o si no coincide, no se lanza ninguna ejecución. Lógica sin `electron`:
 * se prueba con Vitest.
 */

/** El navegador registrado para esta plataforma, que el build deja en el bundle. */
export interface NavegadorRegistrado {
  /** `chromium-<revisión>`. */
  revision: string;
  /** El hash de carpeta de `verificar-navegador.mjs`. */
  hashCarpeta: string;
}

/** Lo que se guarda en la bóveda después de una verificación completa. */
export interface VerificacionGuardada {
  version: string;
  chromeSha256: string;
}

export type EstadoInstalacion =
  'no-aplica' | 'sin-verificar' | 'verificando' | 'verificada' | 'alterada';

/** Por qué no se puede ejecutar, o null si se puede. */
export type MotivoInstalacion = 'instalacion-verificando' | 'instalacion-alterada';

/** Los escribe Playwright al instalar: no son contenido propio del navegador (igual que el script). */
const SIN_CONTENIDO_PROPIO = new Set(['INSTALLATION_COMPLETE', 'DEPENDENCIES_VALIDATED']);

/** El ejecutable del navegador dentro de su carpeta, por plataforma. */
const EJECUTABLE: Partial<Record<NodeJS.Platform, string>> = {
  win32: 'chrome-win64/chrome.exe',
  linux: 'chrome-linux64/chrome',
};

export function hashDeArchivo(ruta: string): Promise<string> {
  return new Promise((resolver, rechazar) => {
    const hash = createHash('sha256');
    createReadStream(ruta)
      .on('data', (trozo) => hash.update(trozo))
      .on('end', () => {
        resolver(hash.digest('hex'));
      })
      .on('error', rechazar);
  });
}

/**
 * El mismo hash que `scripts/verificar-navegador.mjs`: nombres relativos con `/` y contenidos, en orden
 * fijo, sin los archivos de Playwright. Un enlace simbólico no cuenta como archivo (no se sigue).
 */
export async function hashDeCarpeta(carpeta: string): Promise<string> {
  const nombres: string[] = [];
  for (const nombre of await readdir(carpeta, { recursive: true })) {
    const normalizado = nombre.replaceAll('\\', '/');
    const info = await lstat(path.join(carpeta, nombre));
    if (info.isFile() && !SIN_CONTENIDO_PROPIO.has(path.basename(normalizado))) {
      nombres.push(normalizado);
    }
  }
  nombres.sort();
  const total = createHash('sha256');
  for (const nombre of nombres) {
    total.update(`${nombre}\0${await hashDeArchivo(path.join(carpeta, nombre))}\n`);
  }
  return total.digest('hex');
}

export interface OpcionesVerificacion {
  registrado: NavegadorRegistrado | null;
  /** `resources/navegadores`. */
  carpetaNavegadores: string;
  /** La versión de la app. */
  version: string;
  /** Lo guardado en la bóveda, o null si nunca se verificó. */
  guardada: VerificacionGuardada | null;
  plataforma: NodeJS.Platform;
  /** Solo los tests. */
  hashCarpeta?: (carpeta: string) => Promise<string>;
  hashArchivo?: (ruta: string) => Promise<string>;
}

export interface ResultadoVerificacion {
  estado: 'verificada' | 'alterada';
  /** Si hay que guardar una verificación completa nueva. */
  guardar?: VerificacionGuardada;
  /** Si fue la completa o la rápida (para el log). */
  completa: boolean;
}

/** La verificación del desbloqueo: la completa si la versión no está verificada, si no, la rápida. */
export async function verificarInstalacion(
  o: OpcionesVerificacion,
): Promise<ResultadoVerificacion> {
  const hashCarpeta = o.hashCarpeta ?? hashDeCarpeta;
  const hashArchivo = o.hashArchivo ?? hashDeArchivo;
  const completa = o.guardada?.version !== o.version;
  try {
    const ejecutable = EJECUTABLE[o.plataforma];
    if (!o.registrado || !ejecutable || !/^chromium-\d+$/.test(o.registrado.revision)) {
      return { estado: 'alterada', completa };
    }
    const carpeta = path.join(o.carpetaNavegadores, o.registrado.revision);
    const chrome = path.join(carpeta, ejecutable);
    if (!completa && o.guardada) {
      const actual = await hashArchivo(chrome);
      return { estado: actual === o.guardada.chromeSha256 ? 'verificada' : 'alterada', completa };
    }
    if ((await hashCarpeta(carpeta)) !== o.registrado.hashCarpeta)
      return { estado: 'alterada', completa };
    const chromeSha256 = await hashArchivo(chrome);
    return { estado: 'verificada', guardar: { version: o.version, chromeSha256 }, completa };
  } catch {
    // No se pudo leer: falla cerrado.
    return { estado: 'alterada', completa };
  }
}

export interface DependenciasControl {
  /** false en desarrollo: el navegador lo verifican los scripts (ADR 020). */
  aplica: boolean;
  verificar: (guardada: VerificacionGuardada | null) => Promise<ResultadoVerificacion>;
  guardar: (verificacion: VerificacionGuardada) => void;
  registrarEvento?: (evento: string, campos: Record<string, string | boolean>) => void;
}

/**
 * El estado de la instalación entre desbloqueos. Al desbloquear verifica; al bloquear vuelve a
 * «sin verificar». Un resultado que llega después de un bloqueo se descarta.
 */
export class ControlInstalacion {
  private estadoActual: EstadoInstalacion;
  private generacion = 0;

  constructor(private readonly dependencias: DependenciasControl) {
    this.estadoActual = dependencias.aplica ? 'sin-verificar' : 'no-aplica';
  }

  estado(): EstadoInstalacion {
    return this.estadoActual;
  }

  /** null: se puede ejecutar. Falla cerrado en cualquier estado que no sea verificada o no-aplica. */
  motivo(): MotivoInstalacion | null {
    switch (this.estadoActual) {
      case 'no-aplica':
      case 'verificada':
        return null;
      case 'alterada':
        return 'instalacion-alterada';
      default:
        return 'instalacion-verificando';
    }
  }

  /**
   * Verifica (sin bloquear el desbloqueo), con lo guardado en la bóveda que se acaba de abrir. Devuelve
   * la promesa para los tests.
   */
  async alDesbloquear(guardada: VerificacionGuardada | null): Promise<void> {
    if (!this.dependencias.aplica) return;
    const generacion = ++this.generacion;
    this.estadoActual = 'verificando';
    let resultado: ResultadoVerificacion;
    try {
      resultado = await this.dependencias.verificar(guardada);
    } catch {
      resultado = { estado: 'alterada', completa: false };
    }
    if (generacion !== this.generacion) return;
    if (resultado.guardar) {
      try {
        this.dependencias.guardar(resultado.guardar);
      } catch {
        // Si no se pudo guardar, la próxima vez se verifica completa otra vez: no cambia el resultado.
      }
    }
    this.estadoActual = resultado.estado;
    this.dependencias.registrarEvento?.(`instalacion.${resultado.estado}`, {
      completa: resultado.completa,
    });
  }

  alBloquear(): void {
    if (!this.dependencias.aplica) return;
    this.generacion += 1;
    this.estadoActual = 'sin-verificar';
  }
}

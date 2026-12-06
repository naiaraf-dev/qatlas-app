/**
 * La única forma de crear la carpeta de datos de un E2E (`security-tests/carpetas-e2e.test.ts` lo exige).
 *
 * En Linux y macOS, Chromium crea un socket Unix dentro del perfil de cada ejecución, y la ruta de un socket
 * no puede pasar de 107 bytes. La app lo controla y falla cerrado (`perfil-ruta-larga`). Antes, cada archivo
 * armaba su carpeta con su propio prefijo: con uno largo (`qatlas-e2e-reporte-ejecucion-`), la ruta llegaba a
 * 112 bytes y la ejecución fallaba en el CI de Linux; en Windows no existe ese límite y pasaba.
 *
 * - Prefijo corto y fijo.
 * - En Linux y macOS, siempre en `/tmp`: el temporal de macOS (`/var/folders/…`) o el de otro CI pueden ser
 *   largos. En Windows, el temporal del sistema.
 * - Se verifica al crearla, con la ruta más larga que puede tener el socket (el perfil de una ejecución de la
 *   app lanzada con `lanzarApp`): si no entra, falla acá, con el largo, y no como una ejecución fallida.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { carpetaPerfil } from '../apps/desktop/src/main/ejecuciones/perfiles';
import { LARGO_MAXIMO_SOCKET, SUFIJO_SOCKET } from '../packages/runner/src/motor/diagnostico';

/** Dentro de la carpeta de prueba, la carpeta de datos de la app (`--user-data-dir` en `lanzarApp`). */
export const CARPETA_DE_LA_APP = 'QAtlas';
export const PREFIJO = 'qa-';

// Al cargar el módulo: algunos tests cambian TMPDIR mientras corren (`conTemporal`).
const TEMPORAL_DEL_SISTEMA = os.tmpdir();

/** Dónde se crean las carpetas de prueba. */
export function baseDeCarpetas(
  plataforma: NodeJS.Platform = process.platform,
  temporal: string = TEMPORAL_DEL_SISTEMA,
): string {
  return plataforma === 'win32' ? temporal : '/tmp';
}

/** La ruta más larga del socket de Chromium bajo una carpeta de prueba: el perfil de una ejecución. */
export function rutaDelSocket(carpeta: string): string {
  const perfil = carpetaPerfil(
    path.join(carpeta, CARPETA_DE_LA_APP),
    '00000000-0000-4000-8000-000000000000',
  );
  return `${perfil}${SUFIJO_SOCKET}`;
}

export function socketEntra(
  carpeta: string,
  plataforma: NodeJS.Platform = process.platform,
): boolean {
  return plataforma === 'win32' || Buffer.byteLength(rutaDelSocket(carpeta)) <= LARGO_MAXIMO_SOCKET;
}

/**
 * Una carpeta nueva para un E2E. `dentro`: una carpeta de prueba ya creada, para una subcarpeta propia.
 * El test la borra al terminar.
 */
export function crearCarpetaDePrueba(opciones: { dentro?: string } = {}): string {
  const carpeta = mkdtempSync(path.join(opciones.dentro ?? baseDeCarpetas(), PREFIJO));
  if (!socketEntra(carpeta)) {
    const largo = Buffer.byteLength(rutaDelSocket(carpeta));
    rmSync(carpeta, { recursive: true, force: true });
    throw new Error(
      `La carpeta de prueba deja la ruta del socket de Chromium en ${String(largo)} bytes (máximo ${String(LARGO_MAXIMO_SOCKET)}): la ejecución fallaría con perfil-ruta-larga.`,
    );
  }
  return carpeta;
}

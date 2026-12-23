import path from 'node:path';

/**
 * El proceso principal le pasa al runner la carpeta de la ejecución (su perfil, en la carpeta de datos; ADR
 * 018) como argumento. Antes era su carpeta de trabajo, que ahora es la de la instalación: la carpeta de
 * trabajo no puede ser una en la que el usuario escribe, porque ahí se buscan ejecutables por nombre.
 */
export const ARGUMENTO_PERFIL = '--qatlas-perfil=';

/**
 * La carpeta del perfil, de los argumentos del proceso: exactamente uno con el prefijo, y una ruta absoluta y
 * normalizada. Si no, falla: el runner no arranca sin saber dónde escribir.
 */
export function carpetaPerfilDeArgumentos(
  argumentos: readonly string[],
  rutas: Pick<typeof path, 'isAbsolute' | 'normalize'> = path,
): string {
  const encontrados = argumentos.filter((a) => a.startsWith(ARGUMENTO_PERFIL));
  if (encontrados.length !== 1) {
    throw new Error(`se esperaba un ${ARGUMENTO_PERFIL} y hay ${String(encontrados.length)}`);
  }
  const carpeta = (encontrados[0] ?? '').slice(ARGUMENTO_PERFIL.length);
  if (
    carpeta.includes('\0') ||
    !rutas.isAbsolute(carpeta) ||
    rutas.normalize(carpeta) !== carpeta
  ) {
    throw new Error('la carpeta del perfil no es una ruta absoluta y normalizada');
  }
  return carpeta;
}

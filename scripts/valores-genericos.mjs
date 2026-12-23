/**
 * Valores de la máquina que no identifican a nadie: los comparten `security-tests/privacidad-repo.test.ts`
 * (archivos del repo) y `e2e/readme.recorrido.ts` (el OCR del GIF del README), para que las dos revisiones
 * usen la misma regla.
 */

/** Nombres ficticios o de CI aceptados en rutas: "ana" es el de los ejemplos, "runner" el de GitHub Actions. */
export const NOMBRES_PERMITIDOS = new Set(['ana', 'runner']);

/**
 * Valores de la máquina que se ignoran porque darían falsos positivos: palabras comunes (la
 * documentación en español dice "usuario" cientos de veces) y nombres que Windows o Linux usan por
 * defecto, que tampoco identifican a nadie. También se ignora lo que tenga menos de 4 caracteres.
 * Una ruta completa con uno de estos nombres sigue fallando por la regla de rutas de usuario.
 */
export const VALORES_GENERICOS = new Set([
  'usuario',
  'usuarios',
  'user',
  'users',
  'admin',
  'administrador',
  'administrator',
  'equipo',
  'desktop',
  'laptop',
  'localhost',
  'home',
  'root',
  'test',
  'prueba',
]);

export const LARGO_MINIMO = 4;

/** Si un valor de la máquina identifica algo: ni genérico, ni permitido, ni demasiado corto. */
export function esEspecifico(valor) {
  const v = valor.toLowerCase();
  return v.length >= LARGO_MINIMO && !VALORES_GENERICOS.has(v) && !NOMBRES_PERMITIDOS.has(v);
}

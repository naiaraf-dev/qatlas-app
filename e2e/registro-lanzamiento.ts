/**
 * El registro de Playwright cuando no puede lanzar la app (e2e/lanzar.ts), para el log público del CI: los
 * pasos (`<launching>`, `<launched> pid=…`, la salida del proceso, `<process did exit…>`) sin rutas ni la
 * línea de comandos. Sin Playwright: se prueba con Vitest (security-tests/e2e-procesos.test.ts).
 */

/** Dónde empieza una ruta en una palabra: unidad, barra, `./`, `../` o `~/` (como en guardia-procesos.mjs). */
const INICIO_DE_RUTA = /[A-Za-z]:(?:\\|\/(?!\/))|\.{1,2}[\\/]|~[\\/]|[\\/]/;

/** Cada palabra con una ruta queda cortada desde donde empieza la ruta: `<ruta>`. */
export const sinRutas = (linea: string) =>
  linea
    .split(/(\s+)/)
    .map((palabra) => {
      const ruta = INICIO_DE_RUTA.exec(palabra);
      return ruta ? `${palabra.slice(0, ruta.index)}<ruta>` : palabra;
    })
    .join('');

const MAXIMO_DE_LINEAS = 60;

/**
 * Las líneas del error de `electron.launch` que se pueden mostrar: `<launching>` sin el comando (lleva la
 * ruta del ejecutable y los argumentos), y todo lo demás sin rutas. Las últimas 60.
 */
export function registroDeLanzamiento(mensaje: string): string[] {
  return mensaje
    .split(/\r?\n/)
    .map((linea) => linea.replace(/^\s*-\s+/, '').trimEnd())
    .filter((linea) => linea.trim() !== '' && linea.trim() !== 'Call log:')
    .map((linea) => (linea.startsWith('<launching>') ? '<launching>' : sinRutas(linea)))
    .slice(-MAXIMO_DE_LINEAS);
}

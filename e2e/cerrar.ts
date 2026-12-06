/**
 * El cierre de un `afterAll` que no se cae si el `beforeAll` falló a mitad de camino: cada paso se intenta
 * aunque falle otro, y lo que nunca se creó se saltea. Así igual se cierran la app, el navegador y el sitio,
 * y el error que se ve es el real del `beforeAll`, no un «Cannot read properties of undefined».
 *
 *   await cerrarTodo([
 *     [navegador, () => navegador.close()],
 *     [app, () => app.close()],
 *     [carpeta, () => rmSync(carpeta, { recursive: true, force: true })],
 *   ]);
 *
 * Si algún paso falla con un recurso que sí existía, al final se informa (el primero, con los demás como
 * causa), después de haber intentado todos.
 */
export type PasoDeCierre = readonly [recurso: unknown, cerrar: () => unknown];

export async function cerrarTodo(pasos: readonly PasoDeCierre[]): Promise<void> {
  const errores: unknown[] = [];
  for (const [recurso, cerrar] of pasos) {
    // Lo que el beforeAll no llegó a crear: no hay nada que cerrar.
    if (recurso === undefined || recurso === null) continue;
    try {
      await cerrar();
    } catch (error) {
      errores.push(error);
    }
  }
  if (errores.length === 1) throw errores[0];
  if (errores.length > 1) throw new AggregateError(errores, 'Fallaron varios pasos del cierre');
}

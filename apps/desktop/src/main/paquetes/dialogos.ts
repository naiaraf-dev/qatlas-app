import { stat, readFile } from 'node:fs/promises';
import { dialog, type BrowserWindow } from 'electron';
import { EXTENSION_PAQUETE, LIMITES_PAQUETE } from '@qatlas/importers/paquete';

/**
 * Los diálogos nativos de los paquetes (ADR 050). La contraseña se muestra acá, en el proceso principal, una
 * sola vez: nunca viaja a la interfaz. La ruta del paquete a importar nace y queda acá.
 */

export function mostrarContrasenaNativa(
  ventana: () => BrowserWindow | null,
  copiarSensible: (texto: string) => Promise<unknown>,
): (contrasena: string) => Promise<void> {
  return async (contrasena) => {
    const opciones = {
      type: 'info' as const,
      title: 'Contraseña del paquete',
      message: `Contraseña del paquete:\n\n${contrasena}`,
      detail:
        'Anotala o copiala ahora: QAtlas no la guarda y no se puede volver a ver. Sin ella, el paquete no se abre.\n\nMandala por otro canal que el paquete: no en el mismo correo ni en el mismo chat. Copiada, se borra del portapapeles a los 30 segundos.',
      buttons: ['Copiar la contraseña', 'Ya la anoté'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    };
    const actual = ventana();
    const { response } = actual
      ? await dialog.showMessageBox(actual, opciones)
      : await dialog.showMessageBox(opciones);
    if (response === 0) await copiarSensible(contrasena);
  };
}

export type LecturaDePaquete =
  | { resultado: 'leido'; datos: Buffer }
  | { resultado: 'cancelado' }
  | { resultado: 'demasiado-grande' };

/** Elige el paquete y lo lee, si no supera el tamaño máximo (se mira antes de leerlo). */
export function elegirPaqueteNativo(
  ventana: () => BrowserWindow | null,
): () => Promise<LecturaDePaquete> {
  return async () => {
    const opciones = {
      properties: ['openFile' as const],
      filters: [{ name: 'Paquete cifrado de QAtlas', extensions: [EXTENSION_PAQUETE] }],
    };
    const actual = ventana();
    const { canceled, filePaths } = actual
      ? await dialog.showOpenDialog(actual, opciones)
      : await dialog.showOpenDialog(opciones);
    const ruta = filePaths[0];
    if (canceled || !ruta) return { resultado: 'cancelado' };
    const { size } = await stat(ruta);
    if (size > LIMITES_PAQUETE.bytesPaquete) return { resultado: 'demasiado-grande' };
    return { resultado: 'leido', datos: await readFile(ruta) };
  };
}

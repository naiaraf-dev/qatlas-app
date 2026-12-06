/**
 * Lo que va y viene entre el proceso principal y el importador aislado (ENT-01, ADR 050). Va: los bytes
 * del paquete y la clave ya derivada, nunca la contraseña ni la clave maestra. Vuelve: el manifiesto y los
 * archivos validados, o el motivo del rechazo. El principal vuelve a validar lo que recibe con este esquema.
 */
import { z } from 'zod';
import { LIMITES_PAQUETE, ManifiestoPaquete } from './formato';

const Bytes = z.instanceof(Uint8Array);

export const MensajeAlImportador = z
  .object({ tipo: z.literal('abrir'), paquete: Bytes, clave: Bytes.refine((c) => c.length === 32) })
  .strict();
export type MensajeAlImportador = z.infer<typeof MensajeAlImportador>;

export const MensajeDelImportador = z.discriminatedUnion('tipo', [
  z
    .object({
      tipo: z.literal('listo'),
      manifiesto: ManifiestoPaquete,
      archivos: z
        .array(
          z
            .object({
              id: z.uuid(),
              datos: Bytes.refine((d) => d.length <= LIMITES_PAQUETE.bytesVideo),
            })
            .strict(),
        )
        .max(500),
      // Por video: cuántos fotogramas traía, cuántos quedaron, cuántos estaban rotos y si se redujo.
      videos: z
        .array(
          z
            .object({
              id: z.uuid(),
              original: z.number().int().nonnegative(),
              conservados: z.number().int().nonnegative(),
              rotos: z.number().int().nonnegative(),
              reducido: z
                .object({ unoDeCada: z.number().int().min(2) })
                .strict()
                .nullable(),
            })
            .strict(),
        )
        .max(500),
    })
    .strict(),
  z
    .object({
      tipo: z.literal('invalido'),
      motivo: z.enum([
        'tamano',
        'version',
        'formato',
        'contrasena-o-alterado',
        'limite',
        'manifiesto',
        'archivo-invalido',
      ]),
    })
    .strict(),
]);
export type MensajeDelImportador = z.infer<typeof MensajeDelImportador>;

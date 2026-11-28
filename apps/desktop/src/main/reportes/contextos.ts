/** Los contextos con que se cifran, con la clave del proyecto, el reporte y lo recibido en un paquete. */
export const contextoReporte = (proyectoId: string, reporteId: string): string =>
  `reporte:${proyectoId}:${reporteId}`;

export const contextoPaquete = (proyectoId: string, reporteId: string): string =>
  `paquete:${proyectoId}:${reporteId}`;

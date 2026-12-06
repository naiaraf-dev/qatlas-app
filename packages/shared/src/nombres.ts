/**
 * Los nombres que ve la persona de los tipos y las severidades de un hallazgo, en la interfaz y en los
 * reportes exportados. Siempre con texto: el color nunca comunica solo.
 */
import type { SeveridadHallazgo, TipoHallazgo } from './ipc-contract.js';

export const NOMBRE_TIPO: Record<TipoHallazgo, string> = {
  'error-http': 'Error HTTP',
  'link-roto': 'Link roto',
  'recurso-con-error': 'Recurso con error',
  'error-javascript': 'Excepción de JavaScript',
  'console-error': 'Error en la consola',
  accesibilidad: 'Accesibilidad',
  rendimiento: 'Rendimiento',
  'cookie-insegura': 'Cookie insegura',
  'contenido-mixto': 'Contenido mixto',
  'login-sin-cifrar': 'Login sin cifrar',
  'recurso-externo-bloqueado': 'Recurso externo bloqueado',
  'parametro-sensible': 'Parámetro sensible en la URL',
  'secreto-en-almacenamiento': 'Secreto guardado en el navegador',
};

export const ORDEN_SEVERIDAD: readonly SeveridadHallazgo[] = [
  'critica',
  'alta',
  'media',
  'baja',
  'informativa',
];

export const NOMBRE_SEVERIDAD: Record<SeveridadHallazgo, string> = {
  critica: 'Crítica',
  alta: 'Alta',
  media: 'Media',
  baja: 'Baja',
  informativa: 'Informativa',
};

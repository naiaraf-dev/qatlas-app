/**
 * Los colores de los documentos que exporta QAtlas (PDF y HTML de los reportes), en un solo lugar y
 * derivados de los tokens del sistema Índigo (`renderer/src/styles.css`, `--qa-*`). Un test compara cada
 * valor con su token, en los dos modos: si cambia un token, el test pide actualizar acá.
 *
 * Las plantillas usan solo las variables CSS que arma `variablesDePaleta` (`--r-*`), nunca un color suelto:
 * otro test lo verifica.
 */

/** Cada color del documento, con el token del que sale. */
export const TOKENS_DE_LA_PALETA = {
  fondo: 'surface',
  fondo2: 'surface-2',
  borde: 'border',
  texto: 'text',
  texto2: 'text-2',
  tenue: 'muted',
  acento: 'accent',
  acentoSuave: 'accent-soft',
  acentoTexto: 'accent-text',
  okFondo: 'ok-bg',
  okTexto: 'ok-text',
  criticaFondo: 'crit-bg',
  criticaTexto: 'crit-text',
  altaFondo: 'high-bg',
  altaTexto: 'high-text',
  mediaFondo: 'med-bg',
  mediaTexto: 'med-text',
  bajaFondo: 'low-bg',
  bajaTexto: 'low-text',
} as const;

export type ColorDeLaPaleta = keyof typeof TOKENS_DE_LA_PALETA;
export type Paleta = Record<ColorDeLaPaleta, string>;

export const PALETA_CLARA: Paleta = {
  fondo: '#ffffff',
  fondo2: '#f9fafb',
  borde: '#e4e7ec',
  texto: '#101828',
  texto2: '#344054',
  tenue: '#5b6475',
  acento: '#5b5bd6',
  acentoSuave: '#eef0ff',
  acentoTexto: '#4646c2',
  okFondo: '#ecfdf3',
  okTexto: '#067647',
  criticaFondo: '#fee4e2',
  criticaTexto: '#b42318',
  altaFondo: '#fef0c7',
  altaTexto: '#b54708',
  mediaFondo: '#fef7c3',
  mediaTexto: '#854a0e',
  bajaFondo: '#f2f4f7',
  bajaTexto: '#475467',
};

export const PALETA_OSCURA: Paleta = {
  fondo: '#141821',
  fondo2: '#1a1f2b',
  borde: '#232836',
  texto: '#e7e9ee',
  texto2: '#b4bac8',
  tenue: '#9aa1b2',
  acento: '#5b5bd6',
  acentoSuave: '#1d2136',
  acentoTexto: '#a5a8ff',
  okFondo: '#10261f',
  okTexto: '#7ee2b8',
  criticaFondo: '#3a1518',
  criticaTexto: '#fca5a5',
  altaFondo: '#3a2312',
  altaTexto: '#fdba74',
  mediaFondo: '#33300f',
  mediaTexto: '#fde68a',
  bajaFondo: '#222733',
  bajaTexto: '#c3c9d6',
};

/** `colorDeLaPaleta` → `--r-color-de-la-paleta`. */
export const variable = (color: ColorDeLaPaleta): string =>
  `--r-${color.replace(/[A-Z]/g, (letra) => `-${letra.toLowerCase()}`)}`;

/** El color como `var(...)`, para las plantillas. */
export const c = (color: ColorDeLaPaleta): string => `var(${variable(color)})`;

/** Las declaraciones de una paleta, para un bloque `:root { ... }`. */
export function variablesDePaleta(paleta: Paleta): string {
  return (Object.keys(paleta) as ColorDeLaPaleta[])
    .map((color) => `${variable(color)}:${paleta[color]}`)
    .join(';');
}

/**
 * El CSS de los colores: claro siempre (el PDF se imprime claro) y, con `conModoOscuro`, el oscuro según el
 * sistema de quien abre el HTML.
 */
export function cssDePaleta(conModoOscuro: boolean): string {
  const claro = `:root{color-scheme:${conModoOscuro ? 'light dark' : 'light'};${variablesDePaleta(PALETA_CLARA)}}`;
  return conModoOscuro
    ? `${claro}@media (prefers-color-scheme: dark){:root{${variablesDePaleta(PALETA_OSCURA)}}}`
    : claro;
}

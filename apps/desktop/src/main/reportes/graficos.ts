/**
 * Gráficos propios en SVG para los reportes (EXP-04, ADR 049): sin librerías ni recursos externos.
 *
 * Cada gráfico es accesible sin verlo: el SVG lleva `role="img"` con su título y una descripción con todos
 * los valores, cada barra muestra su valor en texto (el color nunca comunica solo), y abajo va la tabla
 * equivalente. Los colores salen de la paleta (`c(...)`), nunca sueltos.
 */
import { c, type ColorDeLaPaleta } from './paleta';
import { escaparHtml } from './plantillas';

export interface Barra {
  etiqueta: string;
  valor: number;
  /** Relleno de la barra. El texto siempre va en el color de texto del documento. */
  color: ColorDeLaPaleta;
}

export interface Grafico {
  /** Para el `id` del SVG y de la tabla: solo letras, números y guiones. */
  id: string;
  titulo: string;
  barras: readonly Barra[];
  /** Si se abre la tabla de datos (en el PDF va abierta: un `<details>` cerrado no se imprime). */
  tablaAbierta?: boolean;
}

const ID_VALIDO = /^[a-z0-9-]+$/;
const ALTO_BARRA = 22;
const SEPARACION = 8;
const ANCHO = 640;
const ANCHO_ETIQUETA = 200;
const ANCHO_VALOR = 56;

const numero = (n: number): string => n.toLocaleString('es-AR');

/** Un gráfico de barras horizontales, con su tabla equivalente. Sin barras, un texto que lo dice. */
export function graficoDeBarras(grafico: Grafico): string {
  if (!ID_VALIDO.test(grafico.id)) throw new Error('id de gráfico inválido');
  const e = escaparHtml;
  const titulo = e(grafico.titulo);
  if (grafico.barras.length === 0) {
    return `<figure class="grafico"><figcaption>${titulo}</figcaption><p>Sin datos.</p></figure>`;
  }
  const maximo = Math.max(1, ...grafico.barras.map((b) => b.valor));
  const alto = grafico.barras.length * (ALTO_BARRA + SEPARACION) + SEPARACION;
  const anchoBarras = ANCHO - ANCHO_ETIQUETA - ANCHO_VALOR;
  const descripcion = grafico.barras.map((b) => `${b.etiqueta}: ${numero(b.valor)}`).join('; ');
  const filas = grafico.barras
    .map((b, i) => {
      const y = SEPARACION + i * (ALTO_BARRA + SEPARACION);
      const ancho = b.valor === 0 ? 0 : Math.max(2, Math.round((b.valor / maximo) * anchoBarras));
      const medio = y + ALTO_BARRA / 2;
      return (
        `<text x="${String(ANCHO_ETIQUETA - 8)}" y="${String(medio)}" text-anchor="end" dominant-baseline="middle" fill="${c('texto')}">${e(b.etiqueta)}</text>` +
        `<rect x="${String(ANCHO_ETIQUETA)}" y="${String(y)}" width="${String(ancho)}" height="${String(ALTO_BARRA)}" rx="3" fill="${c(b.color)}" stroke="${c('borde')}"/>` +
        `<text x="${String(ANCHO_ETIQUETA + ancho + 6)}" y="${String(medio)}" dominant-baseline="middle" fill="${c('texto')}">${numero(b.valor)}</text>`
      );
    })
    .join('');
  const tabla =
    `<details class="datos"${grafico.tablaAbierta ? ' open' : ''}><summary>Datos de «${titulo}»</summary>` +
    `<table><caption>${titulo}</caption><thead><tr><th scope="col">Categoría</th><th scope="col">Cantidad</th></tr></thead><tbody>` +
    grafico.barras
      .map((b) => `<tr><th scope="row">${e(b.etiqueta)}</th><td>${numero(b.valor)}</td></tr>`)
      .join('') +
    '</tbody></table></details>';
  return (
    `<figure class="grafico" id="grafico-${grafico.id}">` +
    `<svg role="img" aria-labelledby="titulo-${grafico.id} desc-${grafico.id}" viewBox="0 0 ${String(ANCHO)} ${String(alto)}" width="100%">` +
    `<title id="titulo-${grafico.id}">${titulo}</title><desc id="desc-${grafico.id}">${e(descripcion)}</desc>` +
    filas +
    '</svg>' +
    `<figcaption>${titulo}</figcaption>${tabla}</figure>`
  );
}

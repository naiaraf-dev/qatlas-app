/**
 * El reporte de ejecución (6.5.1, EXP-04, ADR 049): métricas y gráficos de una ejecución, para QA, líder y
 * PM. Funciones puras, sin `electron`.
 *
 * - **HTML:** un solo archivo autocontenido. Sin JavaScript (`script-src 'none'`): «interactivo» con
 *   `<details>` y anclas. Fuentes y colores adentro; ningún enlace a otro sitio: las URLs del sitio probado
 *   van como texto, nunca como link. Sigue el modo claro u oscuro de quien lo abre.
 * - **PDF:** el mismo HTML, en claro y con todo abierto (un `<details>` cerrado no se imprime).
 * - **Contenido:** solo lo que ya se mostró redactado: títulos, tipos, severidades y URLs. Nunca el detalle de
 *   una aparición, que es para el reporte de bug (menos datos del sitio en un archivo sin cifrar).
 */
import {
  NOMBRE_SEVERIDAD,
  NOMBRE_TIPO,
  ORDEN_SEVERIDAD,
  type EstadoEjecucion,
  type ResumenEjecucion,
  type SeveridadHallazgo,
  type TipoHallazgo,
} from '@qatlas/shared';
import { graficoDeBarras, type Barra } from './graficos';
import { c, cssDePaleta, type ColorDeLaPaleta } from './paleta';
import { escaparHtml, rutaDe, type FuentesEmbebidas } from './plantillas';

export interface DatosInforme {
  proyecto: string;
  ejecucion: {
    id: string;
    rol: string | null;
    estado: EstadoEjecucion;
    inicio: string | null;
    fin: string | null;
    resumen: ResumenEjecucion;
  };
  hallazgos: readonly {
    tipo: TipoHallazgo;
    severidad: SeveridadHallazgo;
    titulo: string;
    url: string;
  }[];
  paginas: readonly { url: string; status: number | null; tiempoCargaMs: number | null }[];
  /** Contra la ejecución terminada anterior del mismo proyecto, si hay. Cantidades. */
  comparacion: {
    anteriorId: string;
    anteriorFin: string | null;
    nuevos: number;
    recurrentes: number;
    regresiones: number;
    resueltos: number;
    noCubiertos: number;
  } | null;
}

/** La CSP del HTML exportado: nada de afuera, ningún script. Fuentes solo como `data:`; sin imágenes. */
export const CSP_INFORME =
  "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src 'none'; base-uri 'none'; form-action 'none'";

const COLOR_SEVERIDAD: Record<SeveridadHallazgo, ColorDeLaPaleta> = {
  critica: 'criticaTexto',
  alta: 'altaTexto',
  media: 'mediaTexto',
  baja: 'bajaTexto',
  informativa: 'acento',
};

const MOTIVO_DETENIDO: Record<NonNullable<ResumenEjecucion['detenido']>, string> = {
  'max-paginas': 'llegó al máximo de páginas del proyecto',
  'max-tiempo': 'llegó al tiempo máximo del proyecto',
  sesion: 'la sesión venció y no se pudo renovar',
};

const ESTADO: Record<EstadoEjecucion, string> = {
  finalizada: 'Finalizada',
  fallida: 'Fallida',
  cancelada: 'Cancelada',
  'en-curso': 'En curso',
  encolada: 'En cola',
  pausada: 'Pausada',
};

const numero = (n: number): string => n.toLocaleString('es-AR');

function fecha(iso: string | null): string {
  if (!iso) return '—';
  const valor = new Date(iso);
  return Number.isNaN(valor.getTime())
    ? iso
    : valor.toLocaleString('es-AR', { dateStyle: 'medium', timeStyle: 'short' });
}

function duracion(inicio: string | null, fin: string | null): string {
  if (!inicio || !fin) return '—';
  const ms = new Date(fin).getTime() - new Date(inicio).getTime();
  if (!Number.isFinite(ms) || ms < 0) return '—';
  const s = Math.round(ms / 1000);
  return s < 60 ? `${String(s)} s` : `${String(Math.floor(s / 60))} min ${String(s % 60)} s`;
}

function grupoDeEstado(status: number | null): string {
  if (status === null) return 'Sin respuesta';
  if (status >= 500) return '5xx';
  if (status >= 400) return '4xx';
  if (status >= 300) return '3xx';
  return '2xx';
}

/** Lo que entra en el reporte, en cantidades: para la vista previa de la exportación. */
export function contenidoDelInforme(datos: DatosInforme): string[] {
  return [
    `Proyecto «${datos.proyecto}», ejecución ${datos.ejecucion.id}.`,
    `${numero(datos.ejecucion.resumen.paginasVisitadas)} páginas visitadas y ${numero(datos.hallazgos.length)} hallazgos (títulos, tipos, severidades y URLs, ya redactados).`,
    'Gráficos: hallazgos por severidad, por tipo y por aparición; estados HTTP de las páginas.',
    `Las ${String(Math.min(10, new Set(datos.hallazgos.map((h) => h.url)).size))} páginas con más hallazgos, la lista de páginas y la cobertura no alcanzada.`,
    datos.comparacion
      ? 'Comparación con la ejecución anterior del proyecto.'
      : 'Sin comparación: no hay una ejecución anterior terminada.',
    'No incluye el detalle de cada aparición, capturas, videos, trazas ni HAR.',
  ];
}

export interface OpcionesInforme {
  fuentes: FuentesEmbebidas;
  /** El PDF: claro y con todo abierto. El HTML: sigue el modo de quien lo abre. */
  paraImprimir: boolean;
}

export function informeHtml(datos: DatosInforme, opciones: OpcionesInforme): string {
  const e = escaparHtml;
  const { resumen } = datos.ejecucion;
  const abierto = opciones.paraImprimir ? ' open' : '';

  const porSeveridad: Barra[] = ORDEN_SEVERIDAD.map((s) => ({
    etiqueta: NOMBRE_SEVERIDAD[s],
    valor: datos.hallazgos.filter((h) => h.severidad === s).length,
    color: COLOR_SEVERIDAD[s],
  }));
  const tipos = [...new Set(datos.hallazgos.map((h) => h.tipo))];
  const porTipo: Barra[] = tipos
    .map((t) => ({
      etiqueta: NOMBRE_TIPO[t],
      valor: datos.hallazgos.filter((h) => h.tipo === t).length,
      color: 'acento' as const,
    }))
    .sort((a, b) => b.valor - a.valor);
  const recurrentes = Math.max(
    0,
    resumen.hallazgos - resumen.hallazgosNuevos - resumen.regresiones,
  );
  const porAparicion: Barra[] = [
    { etiqueta: 'Nuevos', valor: resumen.hallazgosNuevos, color: 'acento' },
    { etiqueta: 'Recurrentes', valor: recurrentes, color: 'bajaTexto' },
    { etiqueta: 'Regresiones', valor: resumen.regresiones, color: 'criticaTexto' },
  ];
  const estados = ['2xx', '3xx', '4xx', '5xx', 'Sin respuesta'];
  const porEstado: Barra[] = estados.map((g) => ({
    etiqueta: g,
    valor: datos.paginas.filter((p) => grupoDeEstado(p.status) === g).length,
    color:
      g === '5xx' || g === '4xx' ? 'criticaTexto' : g === 'Sin respuesta' ? 'tenue' : 'okTexto',
  }));

  const conteoPorPagina = new Map<string, number>();
  for (const h of datos.hallazgos)
    conteoPorPagina.set(h.url, (conteoPorPagina.get(h.url) ?? 0) + 1);
  const masHallazgos = [...conteoPorPagina].sort((a, b) => b[1] - a[1]).slice(0, 10);

  const cobertura = [
    resumen.detenido
      ? `Se detuvo antes de recorrer todo: ${MOTIVO_DETENIDO[resumen.detenido]}.`
      : null,
    resumen.noRecorridosSoloLectura > 0
      ? `${numero(resumen.noRecorridosSoloLectura)} links o botones no se siguieron por el modo solo lectura.`
      : null,
    resumen.noRecorridosExclusiones > 0
      ? `${numero(resumen.noRecorridosExclusiones)} no se siguieron por las exclusiones del proyecto.`
      : null,
    resumen.noRecorridosSinWebGL > 0
      ? `${numero(resumen.noRecorridosSinWebGL)} páginas no se pudieron analizar porque necesitan WebGL.`
      : null,
    resumen.urlsDescartadas > 0
      ? `${numero(resumen.urlsDescartadas)} URLs se descartaron (fuera del alcance o repetidas).`
      : null,
    resumen.conexionesBloqueadas > 0
      ? `${numero(resumen.conexionesBloqueadas)} conexiones se bloquearon por estar fuera de los dominios permitidos.`
      : null,
  ].filter((linea): linea is string => linea !== null);

  const hallazgosPorSeveridad = ORDEN_SEVERIDAD.map((s) => {
    const lista = datos.hallazgos.filter((h) => h.severidad === s);
    if (lista.length === 0) return '';
    return (
      `<details${abierto}><summary>${e(NOMBRE_SEVERIDAD[s])}: ${numero(lista.length)}</summary><ul>` +
      lista
        .map(
          (h) =>
            `<li><span class="sev sev-${s}">${e(NOMBRE_SEVERIDAD[s])}</span> ${e(h.titulo)} <span class="tenue">· ${e(NOMBRE_TIPO[h.tipo])} · ${e(rutaDe(h.url))}</span></li>`,
        )
        .join('') +
      '</ul></details>'
    );
  }).join('');

  const comparacion = datos.comparacion
    ? `<section id="comparacion"><h2>Comparación con la ejecución anterior</h2>
<p>Contra la ejecución ${e(datos.comparacion.anteriorId)}, terminada el ${e(fecha(datos.comparacion.anteriorFin))}.</p>
${graficoDeBarras({
  id: 'comparacion',
  titulo: 'Cambios desde la ejecución anterior',
  tablaAbierta: opciones.paraImprimir,
  barras: [
    { etiqueta: 'Nuevos', valor: datos.comparacion.nuevos, color: 'acento' },
    { etiqueta: 'Recurrentes', valor: datos.comparacion.recurrentes, color: 'bajaTexto' },
    { etiqueta: 'Regresiones', valor: datos.comparacion.regresiones, color: 'criticaTexto' },
    { etiqueta: 'Ya no aparecen', valor: datos.comparacion.resueltos, color: 'okTexto' },
    { etiqueta: 'Sin cubrir esta vez', valor: datos.comparacion.noCubiertos, color: 'tenue' },
  ],
})}</section>`
    : '<section id="comparacion"><h2>Comparación con la ejecución anterior</h2><p>No hay una ejecución anterior terminada de este proyecto.</p></section>';

  const fuente = (familia: string, datosFuente: Buffer) =>
    `@font-face{font-family:'${familia}';src:url(data:font/woff2;base64,${datosFuente.toString('base64')}) format('woff2');font-weight:100 900;}`;

  return `<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP_INFORME}">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Reporte de QAtlas</title>
<style>
${fuente('QAtlas Inter', opciones.fuentes.inter)}${fuente('QAtlas Mono', opciones.fuentes.mono)}
${cssDePaleta(!opciones.paraImprimir)}
body{font-family:'QAtlas Inter';color:${c('texto')};background:${c('fondo')};margin:24px auto;max-width:960px;padding:0 16px;font-size:13px;line-height:1.5}
h1{font-size:22px;margin:0 0 4px}h2{font-size:16px;margin:28px 0 8px;padding-top:8px;border-top:1px solid ${c('borde')}}
nav ul{display:flex;flex-wrap:wrap;gap:12px;list-style:none;padding:0}
a{color:${c('acentoTexto')}}
.tenue{color:${c('tenue')}}
.cifras{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin:12px 0}
.cifra{background:${c('fondo2')};border:1px solid ${c('borde')};border-radius:8px;padding:8px 12px}
.cifra strong{display:block;font-size:20px}
.grafico{margin:16px 0}.grafico svg{font-family:'QAtlas Inter';font-size:12px;max-width:640px}
figcaption{font-weight:600;margin-top:4px}
table{border-collapse:collapse;margin:8px 0}th,td{border:1px solid ${c('borde')};padding:4px 8px;text-align:left}
details{margin:6px 0}summary{cursor:pointer;font-weight:600}
.sev{font-weight:600;padding:0 6px;border-radius:4px}
.sev-critica{background:${c('criticaFondo')};color:${c('criticaTexto')}}.sev-alta{background:${c('altaFondo')};color:${c('altaTexto')}}
.sev-media{background:${c('mediaFondo')};color:${c('mediaTexto')}}.sev-baja,.sev-informativa{background:${c('bajaFondo')};color:${c('bajaTexto')}}
.url{font-family:'QAtlas Mono';font-size:12px;word-break:break-all}
.pie{margin-top:32px;font-size:11px;color:${c('tenue')}}
@media print{body{margin:0;max-width:none}nav{display:none}}
</style></head><body>
<header id="resumen">
<h1>Reporte de ejecución</h1>
<p class="tenue">Proyecto «${e(datos.proyecto)}» · Ejecución ${e(datos.ejecucion.id)}${datos.ejecucion.rol ? ` · Rol: ${e(datos.ejecucion.rol)}` : ' · Sin login'}</p>
</header>
<nav aria-label="Secciones"><ul>
<li><a href="#resumen">Resumen</a></li><li><a href="#graficos">Gráficos</a></li><li><a href="#hallazgos">Hallazgos</a></li>
<li><a href="#paginas">Páginas</a></li><li><a href="#cobertura">Cobertura</a></li><li><a href="#comparacion">Comparación</a></li>
</ul></nav>
<div class="cifras">
<div class="cifra">Estado<strong>${e(ESTADO[datos.ejecucion.estado])}</strong></div>
<div class="cifra">Inicio<strong>${e(fecha(datos.ejecucion.inicio))}</strong></div>
<div class="cifra">Duración<strong>${e(duracion(datos.ejecucion.inicio, datos.ejecucion.fin))}</strong></div>
<div class="cifra">Páginas visitadas<strong>${numero(resumen.paginasVisitadas)}</strong></div>
<div class="cifra">Hallazgos<strong>${numero(datos.hallazgos.length)}</strong></div>
<div class="cifra">Regresiones<strong>${numero(resumen.regresiones)}</strong></div>
</div>
<section id="graficos"><h2>Gráficos</h2>
${graficoDeBarras({ id: 'severidad', titulo: 'Hallazgos por severidad', barras: porSeveridad, tablaAbierta: opciones.paraImprimir })}
${graficoDeBarras({ id: 'tipo', titulo: 'Hallazgos por tipo', barras: porTipo, tablaAbierta: opciones.paraImprimir })}
${graficoDeBarras({ id: 'aparicion', titulo: 'Hallazgos por aparición', barras: porAparicion, tablaAbierta: opciones.paraImprimir })}
${graficoDeBarras({ id: 'http', titulo: 'Páginas por estado HTTP', barras: porEstado, tablaAbierta: opciones.paraImprimir })}
</section>
<section id="hallazgos"><h2>Hallazgos</h2>
${datos.hallazgos.length === 0 ? '<p>Esta ejecución no encontró hallazgos.</p>' : hallazgosPorSeveridad}
${
  masHallazgos.length === 0
    ? ''
    : `<h3>Páginas con más hallazgos</h3><table><thead><tr><th scope="col">Página</th><th scope="col">Hallazgos</th></tr></thead><tbody>${masHallazgos
        .map(([url, n]) => `<tr><td class="url">${e(rutaDe(url))}</td><td>${numero(n)}</td></tr>`)
        .join('')}</tbody></table>`
}
</section>
<section id="paginas"><h2>Páginas</h2>
<details${abierto}><summary>${numero(datos.paginas.length)} páginas visitadas</summary>
<table><thead><tr><th scope="col">Página</th><th scope="col">Estado HTTP</th><th scope="col">Carga</th></tr></thead><tbody>
${datos.paginas
  .map(
    (p) =>
      `<tr><td class="url">${e(rutaDe(p.url))}</td><td>${p.status === null ? 'Sin respuesta' : String(p.status)}</td><td>${p.tiempoCargaMs === null ? '—' : `${numero(p.tiempoCargaMs)} ms`}</td></tr>`,
  )
  .join('')}
</tbody></table></details>
</section>
<section id="cobertura"><h2>Cobertura no alcanzada</h2>
${cobertura.length === 0 ? '<p>Se recorrió todo lo que estaba al alcance.</p>' : `<ul>${cobertura.map((l) => `<li>${e(l)}</li>`).join('')}</ul>`}
</section>
${comparacion}
<p class="pie">Generado con QAtlas. Los datos del sitio se redactaron antes de guardarse. Este archivo no está cifrado.</p>
</body></html>`;
}

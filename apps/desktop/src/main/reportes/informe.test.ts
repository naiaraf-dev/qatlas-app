/**
 * El reporte de ejecución (EXP-04, ADR 049): un solo archivo, sin JavaScript, sin nada de afuera, con
 * gráficos accesibles. Datos inventados.
 */
import { describe, expect, it } from 'vitest';
import type { ResumenEjecucion } from '@qatlas/shared';
import { graficoDeBarras } from './graficos';
import { contenidoDelInforme, CSP_INFORME, informeHtml, type DatosInforme } from './informe';

const RESUMEN: ResumenEjecucion = {
  paginasVisitadas: 3,
  linksExcluidos: 0,
  conexionesPermitidas: 10,
  conexionesBloqueadas: 2,
  motivo: null,
  hallazgos: 3,
  hallazgosNuevos: 1,
  regresiones: 1,
  posiblementeResueltos: 0,
  detenido: 'max-paginas',
  noRecorridosSoloLectura: 4,
  noRecorridosExclusiones: 0,
  noRecorridosSinWebGL: 1,
  urlsDescartadas: 0,
  websocketDescartados: 0,
  logins: 0,
  loginsInesperados: 0,
  renovaciones: 0,
  secretosRedactados: 0,
  diagnostico: null,
  capturas: 0,
  videos: 0,
  fotogramasPerdidos: 0,
  topesAlcanzados: [],
  capturasOmitidas: 0,
};

const DATOS: DatosInforme = {
  proyecto: 'Tienda Demo <b>',
  ejecucion: {
    id: '00000000-0000-4000-8000-000000000001',
    rol: null,
    estado: 'finalizada',
    inicio: '2026-11-28T10:00:00.000Z',
    fin: '2026-11-28T10:01:30.000Z',
    resumen: RESUMEN,
  },
  hallazgos: [
    { tipo: 'error-http', severidad: 'alta', titulo: 'Error 500', url: 'https://example.test/a' },
    {
      tipo: 'accesibilidad',
      severidad: 'media',
      titulo: '<img src=x onerror=alert(1)>',
      url: 'https://example.test/b?x=1',
    },
    { tipo: 'error-http', severidad: 'alta', titulo: 'Error 404', url: 'https://example.test/a' },
  ],
  paginas: [
    { url: 'https://example.test/a', status: 500, tiempoCargaMs: 120 },
    { url: 'https://example.test/b?x=1', status: 200, tiempoCargaMs: 80 },
    { url: 'https://example.test/c', status: null, tiempoCargaMs: null },
  ],
  comparacion: {
    anteriorId: '00000000-0000-4000-8000-000000000000',
    anteriorFin: '2026-11-27T10:00:00.000Z',
    nuevos: 1,
    recurrentes: 1,
    regresiones: 1,
    resueltos: 2,
    noCubiertos: 0,
  },
};

const FUENTES = { inter: Buffer.from('inter'), mono: Buffer.from('mono') };
const html = informeHtml(DATOS, { fuentes: FUENTES, paraImprimir: false });
const pdf = informeHtml(DATOS, { fuentes: FUENTES, paraImprimir: true });

describe('Reporte de ejecución: un solo archivo, sin nada de afuera (EXP-04)', () => {
  it('CSP sin scripts ni recursos externos, y ningún script', () => {
    expect(html).toContain(`content="${CSP_INFORME}"`);
    expect(CSP_INFORME).toContain("default-src 'none'");
    expect(CSP_INFORME).toContain("script-src 'none'");
    expect(html).not.toMatch(/<script/i);
    // Ningún atributo de evento en una etiqueta (el texto escapado del sitio puede decir «onerror=»).
    expect(html).not.toMatch(/<[a-z][^>]*\son[a-z]+\s*=/i);
    // Control: el patrón sí encuentra un atributo de evento.
    expect('<img src="x" onerror="y">').toMatch(/<[a-z][^>]*\son[a-z]+\s*=/i);
  });

  it('ningún enlace ni recurso a otro sitio: las URLs del sitio van como texto', () => {
    expect(html).not.toMatch(/(src|href)\s*=\s*["']?(https?:|\/\/|file:)/i);
    expect(html).not.toMatch(/url\(\s*["']?(https?:|\/\/)/i);
    expect(html).not.toMatch(/<link\b|@import/i);
    // Los únicos href son anclas internas.
    const hrefs = [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
    expect(hrefs.length).toBeGreaterThan(0);
    expect(hrefs.every((h) => h?.startsWith('#'))).toBe(true);
  });

  it('el texto del sitio y del proyecto se escapa', () => {
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('Tienda Demo &lt;b&gt;');
  });

  it('título genérico y fuentes incrustadas', () => {
    expect(html).toContain('<title>Reporte de QAtlas</title>');
    expect(html).toContain(`url(data:font/woff2;base64,${FUENTES.inter.toString('base64')})`);
  });

  it('HTML: sigue el modo oscuro del sistema; PDF: claro y todo abierto', () => {
    expect(html).toContain('prefers-color-scheme: dark');
    expect(pdf).not.toContain('prefers-color-scheme');
    expect(pdf).not.toMatch(/<details(?![^>]*\bopen\b)/);
    expect(html).toMatch(/<details(?![^>]*\bopen\b)/);
  });
});

describe('Contenido', () => {
  it('métricas, gráficos, hallazgos por severidad, páginas, cobertura y comparación', () => {
    for (const ancla of [
      'resumen',
      'graficos',
      'hallazgos',
      'paginas',
      'cobertura',
      'comparacion',
    ]) {
      expect(html).toContain(`id="${ancla}"`);
      expect(html).toContain(`href="#${ancla}"`);
    }
    expect(html).toContain('1 min 30 s');
    expect(html).toContain('llegó al máximo de páginas del proyecto');
    expect(html).toContain('4 links o botones no se siguieron por el modo solo lectura.');
    expect(html).toContain('necesitan WebGL');
    expect(html).toContain('Ya no aparecen');
    // Las páginas con más hallazgos: /a tiene 2.
    expect(html).toMatch(/<td class="url">\/a<\/td><td>2<\/td>/);
  });

  it('nunca el detalle de una aparición: no hay de dónde sacarlo', () => {
    expect(Object.keys(DATOS.hallazgos[0] ?? {})).toEqual(['tipo', 'severidad', 'titulo', 'url']);
    expect(contenidoDelInforme(DATOS).join(' ')).toContain(
      'No incluye el detalle de cada aparición',
    );
  });

  it('sin ejecución anterior, lo dice', () => {
    const sin = informeHtml(
      { ...DATOS, comparacion: null },
      { fuentes: FUENTES, paraImprimir: false },
    );
    expect(sin).toContain('No hay una ejecución anterior terminada de este proyecto.');
  });
});

describe('Gráficos accesibles', () => {
  const svg = graficoDeBarras({
    id: 'prueba',
    titulo: 'Por severidad',
    barras: [
      { etiqueta: 'Alta', valor: 2, color: 'altaTexto' },
      { etiqueta: 'Baja', valor: 0, color: 'bajaTexto' },
    ],
  });

  it('título, descripción con los valores, cada valor en texto y la tabla equivalente', () => {
    expect(svg).toContain('role="img"');
    expect(svg).toContain('aria-labelledby="titulo-prueba desc-prueba"');
    expect(svg).toContain('<title id="titulo-prueba">Por severidad</title>');
    expect(svg).toContain('<desc id="desc-prueba">Alta: 2; Baja: 0</desc>');
    expect(svg).toMatch(/<text[^>]*>2<\/text>/);
    expect(svg).toContain('<th scope="row">Alta</th><td>2</td>');
  });

  it('los colores salen de la paleta; un id raro se rechaza', () => {
    expect(svg).toContain('fill="var(--r-alta-texto)"');
    expect(svg).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(() => graficoDeBarras({ id: 'x"><script>', titulo: 't', barras: [] })).toThrow();
  });

  it('sin datos, un texto', () => {
    expect(graficoDeBarras({ id: 'vacio', titulo: 'Nada', barras: [] })).toContain('Sin datos.');
  });
});

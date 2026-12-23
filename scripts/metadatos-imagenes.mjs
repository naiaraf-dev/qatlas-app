/**
 * Metadatos en imágenes: detectarlos y quitarlos. Sin dependencias. Lo usan `scripts/marca.mjs` (para
 * limpiar lo que se versiona) y `security-tests/privacidad-repo.test.ts` (para comprobar que ninguna
 * imagen versionada los tenga).
 *
 * Una imagen puede traer datos del equipo o de quien la hizo: EXIF, XMP, comentarios, el software de
 * origen, credenciales de contenido (C2PA), rutas. La regla es estricta: en un PNG solo quedan los chunks
 * de la imagen; en un SVG, nada de metadatos, comentarios ni espacios de nombres de editores; en un GIF, solo
 * las imágenes, su control gráfico y el bucle de NETSCAPE2.0.
 */

const FIRMA_PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

/** Los chunks que forman la imagen. Cualquier otro (tEXt, iTXt, eXIf, caBX, tIME, iCCP…) es metadato. */
const CHUNKS_DE_IMAGEN = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS']);

export const esPng = (datos) => datos.subarray(0, 8).equals(FIRMA_PNG);

function chunksPng(datos) {
  const chunks = [];
  let o = 8;
  while (o + 12 <= datos.length) {
    const largo = datos.readUInt32BE(o);
    const tipo = datos.toString('latin1', o + 4, o + 8);
    chunks.push({ tipo, inicio: o, fin: o + 12 + largo });
    o += 12 + largo;
    if (tipo === 'IEND') break;
  }
  return chunks;
}

/** Un PNG solo con los chunks de la imagen. */
export function limpiarPng(datos) {
  if (!esPng(datos)) throw new Error('No es un PNG');
  const partes = [FIRMA_PNG];
  for (const chunk of chunksPng(datos)) {
    if (CHUNKS_DE_IMAGEN.has(chunk.tipo)) partes.push(datos.subarray(chunk.inicio, chunk.fin));
  }
  return Buffer.concat(partes);
}

/** Las imágenes de un ICO: cada una es un PNG o un BMP (que no admite metadatos). */
function imagenesIco(datos) {
  const cantidad = datos.readUInt16LE(4);
  const imagenes = [];
  for (let i = 0; i < cantidad; i++) {
    const entrada = 6 + i * 16;
    const largo = datos.readUInt32LE(entrada + 8);
    const inicio = datos.readUInt32LE(entrada + 12);
    imagenes.push(datos.subarray(inicio, inicio + largo));
  }
  return imagenes;
}

/**
 * Los bloques de un GIF (87a u 89a), en orden. De cada extensión guarda su contenido (para revisarlo como
 * texto); de cada imagen, solo que existe: sus píxeles van comprimidos con LZW y los revisa el OCR al
 * generarla. Falla cerrado: un bloque desconocido, un GIF truncado o datos después del final se informan.
 */
export function bloquesGif(datos) {
  const cabecera = datos.toString('latin1', 0, 6);
  if (cabecera !== 'GIF87a' && cabecera !== 'GIF89a')
    return { bloques: [], problemas: ['no es un GIF'] };
  const bloques = [];
  const problemas = [];
  let o = 6;
  const truncado = () => {
    problemas.push('GIF truncado');
    return { bloques, problemas };
  };
  if (o + 7 > datos.length) return truncado();
  const banderas = datos[o + 4] ?? 0;
  o += 7;
  if (banderas & 0x80) o += 3 * (1 << ((banderas & 0x07) + 1));
  /** Los sub-bloques desde `o`: su contenido unido y dónde terminan; null si se corta. */
  const subBloques = (desde) => {
    const partes = [];
    let p = desde;
    for (;;) {
      if (p >= datos.length) return null;
      const largo = datos[p] ?? 0;
      p += 1;
      if (largo === 0) return { contenido: Buffer.concat(partes), fin: p };
      if (p + largo > datos.length) return null;
      partes.push(datos.subarray(p, p + largo));
      p += largo;
    }
  };
  for (;;) {
    if (o >= datos.length) return truncado();
    const introductor = datos[o];
    if (introductor === 0x3b) {
      if (o + 1 !== datos.length) problemas.push('datos después del final');
      return { bloques, problemas };
    }
    if (introductor === 0x2c) {
      if (o + 10 > datos.length) return truncado();
      const local = datos[o + 9] ?? 0;
      o += 10;
      if (local & 0x80) o += 3 * (1 << ((local & 0x07) + 1));
      o += 1; // tamaño mínimo del código LZW
      const pixeles = subBloques(o);
      if (!pixeles) return truncado();
      bloques.push({ tipo: 'imagen' });
      o = pixeles.fin;
      continue;
    }
    if (introductor === 0x21) {
      const etiqueta = datos[o + 1];
      const extension = subBloques(o + 2);
      if (etiqueta === undefined || !extension) return truncado();
      bloques.push({ tipo: 'extension', etiqueta, contenido: extension.contenido });
      o = extension.fin;
      continue;
    }
    problemas.push('bloque desconocido');
    return { bloques, problemas };
  }
}

/** El bucle de NETSCAPE2.0: el identificador y un sub-bloque [1, repeticiones (2 bytes)]. Nada más. */
const esBucleNetscape = (contenido) =>
  contenido.length === 14 &&
  contenido.toString('latin1', 0, 11) === 'NETSCAPE2.0' &&
  contenido[11] === 1;

/** Qué tiene un GIF además de la imagen: cualquier extensión que no sea el control gráfico o el bucle. */
function metadatosGif(datos) {
  const { bloques, problemas } = bloquesGif(datos);
  const salida = [...problemas];
  for (const bloque of bloques) {
    if (bloque.tipo !== 'extension') continue;
    if (bloque.etiqueta === 0xf9 && bloque.contenido.length === 4) continue;
    if (bloque.etiqueta === 0xff && esBucleNetscape(bloque.contenido)) continue;
    if (bloque.etiqueta === 0xfe) salida.push('comentario');
    else if (bloque.etiqueta === 0x01) salida.push('texto plano');
    else if (bloque.etiqueta === 0xff) {
      salida.push(
        bloque.contenido.toString('latin1', 0, 11) === 'XMP DataXMP'
          ? 'XMP'
          : 'extensión de aplicación',
      );
    } else salida.push('extensión desconocida');
  }
  return salida;
}

/**
 * Lo que un GIF tiene fuera de los píxeles, como texto (cabecera y extensiones): lo que privacidad-repo
 * revisa con sus reglas. Los píxeles van comprimidos y los revisa el OCR al generarlo.
 */
export function textoFueraDePixelesGif(datos) {
  const { bloques } = bloquesGif(datos);
  return [
    datos.toString('latin1', 0, 6),
    ...bloques.filter((b) => b.tipo === 'extension').map((b) => b.contenido.toString('latin1')),
  ].join('\n');
}

const PATRONES_SVG = [
  ['metadata', /<metadata[\s>]/i],
  ['comentario', /<!--/],
  ['RDF', /<rdf:|xmlns:rdf=/i],
  ['Dublin Core', /<dc:|xmlns:dc=/i],
  ['XMP', /xmlns:xmp|<x:xmpmeta|xpacket/i],
  ['C2PA', /c2pa/i],
  ['Inkscape', /inkscape[:\s]/i],
  ['Sodipodi', /sodipodi[:\s]/i],
  ['Illustrator', /xmlns:(?:i|x|graph)=|adobe/i],
  ['Sketch', /sketch:|xmlns:sketch/i],
  ['Figma', /figma/i],
  ['generador', /generator|generated by|created with/i],
];

/**
 * Qué metadatos tiene una imagen, por nombre (sin el contenido). Vacío si no tiene. Un formato que no
 * se sabe revisar falla cerrado.
 */
export function metadatosDe(datos, extension) {
  const ext = extension.toLowerCase().replace(/^\./, '');
  if (ext === 'svg') {
    const texto = datos.toString('utf8');
    return PATRONES_SVG.filter(([, patron]) => patron.test(texto)).map(([nombre]) => nombre);
  }
  if (ext === 'png') {
    if (!esPng(datos)) return ['no es un PNG'];
    return chunksPng(datos)
      .map((c) => c.tipo)
      .filter((tipo) => !CHUNKS_DE_IMAGEN.has(tipo))
      .map((tipo) => `chunk ${tipo}`);
  }
  if (ext === 'gif') return metadatosGif(datos);
  if (ext === 'ico') {
    if (datos.readUInt16LE(0) !== 0 || datos.readUInt16LE(2) !== 1) return ['no es un ICO'];
    return imagenesIco(datos).flatMap((imagen, i) =>
      esPng(imagen) ? metadatosDe(imagen, 'png').map((m) => `imagen ${i}: ${m}`) : [],
    );
  }
  return [`formato .${ext} sin revisar: agregarlo a scripts/metadatos-imagenes.mjs`];
}

/** Extensiones de imagen que el test revisa. */
export const EXTENSIONES_DE_IMAGEN = /\.(png|jpe?g|gif|webp|avif|bmp|tiff?|ico|icns|svg|heic)$/i;

/** Un SVG sin metadatos, comentarios ni espacios de nombres que no sean de SVG. */
export function limpiarSvg(texto) {
  return texto
    .replace(/<metadata[\s\S]*?<\/metadata>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\s+xmlns:(?!xlink=)[\w-]+="[^"]*"/g, '')
    .replace(/\s+[\w-]+:[\w-]+="[^"]*"/g, (atributo) =>
      /^\s+xlink:/.test(atributo) ? atributo : '',
    );
}

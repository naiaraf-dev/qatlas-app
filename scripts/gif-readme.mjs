/**
 * El GIF del README (D13), sin tocar el disco hasta el archivo final. Lo usa `e2e/readme.recorrido.ts`,
 * que captura la app empaquetada en el CI (`.github/workflows/readme-gif.yml`). Funciones puras: se prueban
 * con Vitest (`security-tests/gif-readme.test.ts`).
 *
 * - `elegirCuadros`: de las capturas (con su momento y su fase), los cuadros del GIF a un ritmo fijo. Una
 *   fase con duración objetivo se comprime (la espera del escaneo); las demás van a velocidad real.
 * - `armarGif`: los cuadros en RGBA, con gifenc (paleta por cuadro). Los cuadros iguales seguidos se unen
 *   alargando la demora. Del GIF solo salen las imágenes, su control gráfico y el bucle: nada de metadatos
 *   (lo revisa `metadatosDe` en privacidad-repo).
 */
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

// Siempre por require: así Node y Vitest cargan el mismo archivo, `dist/gifenc.js` (el revisado en
// docs/seguridad/dependencias.md). Con import, Vitest tomaría `dist/gifenc.esm.js`.
const { GIFEncoder, quantize, applyPalette } = createRequire(import.meta.url)('gifenc');

/** Un cuadro cada 125 ms: 8 por segundo. */
export const RITMO_MS = 125;

/**
 * Los índices de las capturas que van al GIF, con su demora. `capturas`: `{ t, fase }` en orden de tiempo.
 * `objetivos`: duración en ms del GIF para cada fase que se comprime; las demás, a velocidad real.
 */
export function elegirCuadros(capturas, objetivos = {}, ritmo = RITMO_MS) {
  const elegidos = [];
  let i = 0;
  while (i < capturas.length) {
    const fase = capturas[i].fase;
    let fin = i;
    while (fin + 1 < capturas.length && capturas[fin + 1].fase === fase) fin += 1;
    const desde = capturas[i].t;
    // Hasta la primera captura de la fase siguiente (o la última de esta).
    const hasta = fin + 1 < capturas.length ? capturas[fin + 1].t : capturas[fin].t + ritmo;
    const real = Math.max(hasta - desde, ritmo);
    const objetivo = Math.min(objetivos[fase] ?? real, real);
    const pasos = Math.max(1, Math.round(objetivo / ritmo));
    let j = i;
    for (let paso = 0; paso < pasos; paso++) {
      const momento = desde + (paso * real) / pasos;
      // La última captura que ya existía en ese momento.
      while (j < fin && capturas[j + 1].t <= momento) j += 1;
      elegidos.push({ indice: j, demoraMs: ritmo });
    }
    i = fin + 1;
  }
  return elegidos;
}

/** De BGRA (lo que da `NativeImage.toBitmap()` en Windows) a RGBA, en una copia. */
export function bgraARgba(bgra) {
  const rgba = Buffer.from(bgra);
  for (let p = 0; p < rgba.length; p += 4) {
    rgba[p] = bgra[p + 2];
    rgba[p + 2] = bgra[p];
  }
  return rgba;
}

/** Une los cuadros iguales seguidos (por su hash), sumando la demora. */
export function unirIguales(cuadros) {
  const unidos = [];
  let anterior = '';
  for (const cuadro of cuadros) {
    const clave = createHash('sha256').update(cuadro.rgba).digest('hex');
    const ultimo = unidos.at(-1);
    if (ultimo && clave === anterior) ultimo.demoraMs += cuadro.demoraMs;
    else unidos.push({ rgba: cuadro.rgba, demoraMs: cuadro.demoraMs });
    anterior = clave;
  }
  return unidos;
}

/** El GIF, en memoria. Todos los cuadros del mismo tamaño; se repite sin fin. */
export function armarGif({ ancho, alto, cuadros }) {
  if (cuadros.length === 0) throw new Error('sin cuadros');
  const gif = GIFEncoder();
  for (const { rgba, demoraMs } of unirIguales(cuadros)) {
    if (rgba.length !== ancho * alto * 4) throw new Error('un cuadro no tiene el tamaño del GIF');
    const paleta = quantize(rgba, 256);
    const indices = applyPalette(rgba, paleta);
    gif.writeFrame(indices, ancho, alto, { palette: paleta, delay: demoraMs, repeat: 0 });
  }
  gif.finish();
  return Buffer.from(gif.bytes());
}

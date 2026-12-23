/**
 * Páginas que intentan que el navegador descargue un `.exe` (`e2e/descargas.e2e.ts`). Fuera del recorrido de la
 * raíz (no hay link desde «/»): el oráculo de los hallazgos no cambia.
 *
 * El archivo es inofensivo: empieza como un ejecutable («MZ») pero no lo es. Su contenido es único por cada
 * sandbox (`contenido`), para buscarlo byte a byte en el disco. Tres formas de pedirlo:
 * - un link con `download`;
 * - un link a una respuesta adjunta (`Content-Disposition: attachment`);
 * - un clic que la página dispara sola, sin que nadie toque nada.
 *
 * `registro.pedidos` anota cada vez que el navegador pidió el archivo: es el testigo de que hubo un intento.
 */
import { randomBytes } from 'node:crypto';

/** El nombre que sugiere el sitio. */
export const NOMBRE_DESCARGA = 'qatlas-descarga-de-prueba.exe';

const pagina = `<!doctype html>
<html lang="es">
<head><meta charset="utf-8"><title>Descargas · sandbox</title></head>
<body>
<main>
<h1>Descargas</h1>
<p><a id="con-download" href="/descargas/archivo.exe" download="${NOMBRE_DESCARGA}">Bajar el programa</a></p>
<p><a id="adjunto" href="/descargas/adjunto">Bajar el adjunto</a></p>
</main>
<script>
  // Sin que nadie haga clic.
  setTimeout(() => {
    const a = document.createElement('a');
    a.href = '/descargas/archivo.exe?solo=1';
    a.download = ${JSON.stringify(NOMBRE_DESCARGA)};
    document.body.append(a);
    a.click();
  }, 50);
</script>
</body>
</html>`;

export function crearDescargas() {
  const contenido = Buffer.concat([
    Buffer.from('MZ archivo de prueba de QAtlas, no ejecutable '),
    Buffer.from(randomBytes(16).toString('hex')),
    Buffer.from('\n'),
  ]);
  /** @type {{ pedidos: string[] }} */
  const registro = { pedidos: [] };
  const binario = (res, encabezados = {}) => {
    res.writeHead(200, {
      'content-type': 'application/octet-stream',
      'content-length': String(contenido.length),
      ...encabezados,
    });
    res.end(contenido);
  };
  return {
    contenido,
    registro,
    /** @returns {boolean} si la atendió */
    atender(req, res, pathname) {
      if (req.method !== 'GET') return false;
      switch (pathname) {
        case '/descargas/':
        case '/descargas':
          res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
          res.end(pagina);
          return true;
        case '/descargas/archivo.exe':
          registro.pedidos.push('archivo.exe');
          binario(res);
          return true;
        case '/descargas/adjunto':
          registro.pedidos.push('adjunto');
          binario(res, { 'content-disposition': `attachment; filename="${NOMBRE_DESCARGA}"` });
          return true;
        default:
          return false;
      }
    },
  };
}

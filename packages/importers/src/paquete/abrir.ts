/**
 * Abrir un paquete recibido, dentro del proceso aislado (ENT-01, ENT-08, ADR 050). Recibe los bytes del
 * archivo y la clave ya derivada (nunca la contraseña ni la clave maestra) y devuelve solo datos validados:
 *
 * 1. La cabecera: tamaño, marca y versión antes que nada.
 * 2. El cuerpo, descifrado bloque por bloque: un bloque que no se autentica corta todo (contraseña
 *    equivocada o paquete alterado; no se distinguen).
 * 3. El ZIP, con los límites de `zip-seguro.ts`.
 * 4. El manifiesto, con un esquema estricto: un campo de más lo rechaza. Cada archivo tiene que estar en el
 *    manifiesto con el nombre que le toca, y cada evidencia del manifiesto, su archivo.
 * 5. Cada archivo según su tipo: la imagen por su firma, decodificada y vuelta a codificar (sin metadatos);
 *    el video por su contenedor, con cada fotograma vuelto a codificar (como mucho 600 por paquete; un
 *    fotograma roto queda como hueco, `video-recibido.ts`); la traza y el HAR como JSON; el texto como
 *    UTF-8 válido. Nada se ejecuta ni se interpreta como HTML.
 */
import { Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { crearDescifradorArchivo } from '@qatlas/crypto/archivos';
import { codificarPng, decodificarPng } from '../formatos/png';
import { esPng, indexarVideo } from '../formatos/video';
import { recodificarVideo, repartirPresupuesto, type VideoRecibido } from './video-recibido';
import {
  archivoDeEvidencia,
  idDelCuerpo,
  LARGO_CABECERA,
  LIMITES_PAQUETE,
  leerCabecera,
  ManifiestoPaquete,
  PaqueteInvalido,
} from './formato';
import { leerZipSeguro, LIMITES_ZIP_PAQUETE } from './zip-seguro';

export interface PaqueteAbierto {
  manifiesto: ManifiestoPaquete;
  /** Por ID de evidencia: los bytes ya validados (la imagen y cada fotograma, vueltos a codificar). */
  archivos: Map<string, Buffer>;
  /** Por ID de video: cuántos fotogramas traía, cuántos quedaron, cuántos estaban rotos y si se redujo. */
  videos: Map<string, Omit<VideoRecibido, 'video'>>;
}

async function descifrarCuerpo(paquete: Buffer, clave: Buffer): Promise<Buffer> {
  const cabecera = leerCabecera(paquete);
  const partes: Buffer[] = [];
  let total = 0;
  try {
    await pipeline(
      Readable.from([paquete.subarray(LARGO_CABECERA)]),
      crearDescifradorArchivo(clave, idDelCuerpo(cabecera), cabecera.semilla),
      new Writable({
        write(trozo: Buffer, _codificacion, listo) {
          total += trozo.length;
          if (total > LIMITES_PAQUETE.bytesPaquete) {
            listo(new PaqueteInvalido('limite'));
            return;
          }
          partes.push(trozo);
          listo();
        },
      }),
    );
  } catch (error) {
    if (error instanceof PaqueteInvalido) throw error;
    throw new PaqueteInvalido('contrasena-o-alterado');
  }
  return Buffer.concat(partes);
}

const DECODIFICADOR = new TextDecoder('utf-8', { fatal: true });

function texto(datos: Buffer): string {
  try {
    return DECODIFICADOR.decode(datos);
  } catch {
    throw new PaqueteInvalido('archivo-invalido');
  }
}

function json(datos: Buffer): unknown {
  try {
    return JSON.parse(texto(datos)) as unknown;
  } catch {
    throw new PaqueteInvalido('archivo-invalido');
  }
}

/** Cada archivo según su tipo. Devuelve los bytes que se van a guardar. */
function validarArchivo(
  clase: ManifiestoPaquete['evidencias'][number]['clase'],
  datos: Buffer,
): Buffer {
  try {
    switch (clase) {
      case 'captura': {
        if (!esPng(datos)) throw new PaqueteInvalido('archivo-invalido');
        // Decodificada y vuelta a codificar: sin metadatos ni nada fuera de la imagen.
        return codificarPng(decodificarPng(datos));
      }
      case 'video': {
        // La estructura acá; los fotogramas se vuelven a codificar después, con el reparto del paquete.
        const { fotogramas } = indexarVideo(datos);
        if (fotogramas.length === 0) throw new PaqueteInvalido('archivo-invalido');
        return datos;
      }
      case 'traza': {
        const valor = json(datos);
        if (typeof valor !== 'object' || valor === null || Array.isArray(valor)) {
          throw new PaqueteInvalido('archivo-invalido');
        }
        return datos;
      }
      case 'har': {
        const valor = json(datos) as { log?: { version?: unknown; entries?: unknown } } | null;
        if (typeof valor?.log?.version !== 'string' || !Array.isArray(valor.log.entries)) {
          throw new PaqueteInvalido('archivo-invalido');
        }
        return datos;
      }
      case 'snapshot-dom':
        texto(datos);
        return datos;
      case 'detalle':
        throw new PaqueteInvalido('manifiesto');
    }
  } catch (error) {
    if (error instanceof PaqueteInvalido) throw error;
    throw new PaqueteInvalido('archivo-invalido');
  }
}

export async function abrirPaquete(paquete: Buffer, clave: Buffer): Promise<PaqueteAbierto> {
  const cuerpo = await descifrarCuerpo(paquete, clave);
  const entradas = leerZipSeguro(cuerpo, LIMITES_ZIP_PAQUETE);
  cuerpo.fill(0);

  const crudo = entradas.get('manifest.json');
  if (!crudo) throw new PaqueteInvalido('manifiesto');
  let manifiesto: ManifiestoPaquete;
  try {
    manifiesto = ManifiestoPaquete.parse(JSON.parse(texto(crudo)));
  } catch {
    throw new PaqueteInvalido('manifiesto');
  }

  // Cada archivo, en el manifiesto con su nombre; cada evidencia, con su archivo. Nada de más.
  const ids = new Set<string>();
  const esperados = new Map<string, string>();
  for (const e of manifiesto.evidencias) {
    if (ids.has(e.id)) throw new PaqueteInvalido('manifiesto');
    ids.add(e.id);
    const nombre = archivoDeEvidencia(e.clase, e.id);
    if (nombre) esperados.set(nombre, e.id);
  }
  const sobran = [...entradas.keys()].filter((n) => n !== 'manifest.json' && !esperados.has(n));
  const faltan = [...esperados.keys()].filter((n) => !entradas.has(n));
  if (sobran.length > 0 || faltan.length > 0) throw new PaqueteInvalido('manifiesto');

  const archivos = new Map<string, Buffer>();
  for (const e of manifiesto.evidencias) {
    const nombre = archivoDeEvidencia(e.clase, e.id);
    if (!nombre) continue;
    archivos.set(e.id, validarArchivo(e.clase, entradas.get(nombre) ?? Buffer.alloc(0)));
  }

  // Los videos: el máximo de fotogramas se reparte entre todos, en proporción a su largo (ADR 050).
  const deVideo = manifiesto.evidencias.filter((e) => e.clase === 'video').map((e) => e.id);
  const largos = deVideo.map(
    (id) => indexarVideo(archivos.get(id) ?? Buffer.alloc(0)).fotogramas.length,
  );
  const presupuestos = repartirPresupuesto(largos);
  const videos = new Map<string, Omit<VideoRecibido, 'video'>>();
  deVideo.forEach((id, i) => {
    const { video, ...datos } = recodificarVideo(
      archivos.get(id) ?? Buffer.alloc(0),
      presupuestos[i] ?? 0,
    );
    archivos.set(id, video);
    videos.set(id, datos);
  });
  return { manifiesto, archivos, videos };
}

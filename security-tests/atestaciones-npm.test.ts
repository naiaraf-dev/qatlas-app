/**
 * El diagnóstico de la caché de npm (`scripts/diagnostico-atestaciones.mjs`, ADR 044): distingue una
 * respuesta de atestaciones completa de una que no trae la atestación de publicación o su `keyid`, que es
 * lo que hace fallar `npm audit signatures` con EMISSINGSIGNATUREKEY. Todo inventado, en una carpeta
 * temporal con la forma de cacache.
 *
 * En el CI, el diagnóstico corre antes de las firmas (lo que trajo la caché restaurada) y otra vez después,
 * pasen o fallen (lo que npm acaba de recibir del registro, con la línea de pkijs@3.4.3 siempre). Las firmas
 * nunca se saltean.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  analizarAtestaciones,
  atestacionesEnCache,
  lineasDelDiagnostico,
  rutaDelContenido,
} from '../scripts/diagnostico-atestaciones.mjs';

const PUBLICACION = 'https://github.com/npm/attestation/tree/main/specs/publish/v0.1';
const PROCEDENCIA = 'https://slsa.dev/provenance/v1';
const atestacion = (predicateType: string, keyid: string) => ({
  predicateType,
  bundle: { dsseEnvelope: { payload: '', signatures: [{ keyid, sig: 'firma-inventada' }] } },
});
const COMPLETA = JSON.stringify({
  attestations: [atestacion(PUBLICACION, 'SHA256:clave-inventada'), atestacion(PROCEDENCIA, '')],
});
const SIN_PUBLICACION = JSON.stringify({ attestations: [atestacion(PROCEDENCIA, '')] });

describe('Respuestas de atestaciones', () => {
  it('completa: la de publicación con su keyid', () => {
    expect(analizarAtestaciones(COMPLETA)).toMatchObject({
      completa: true,
      keyids: ['SHA256:clave-inventada'],
      motivo: null,
    });
  });

  it('incompleta: sin la de publicación, sin keyid, o que no es JSON', () => {
    expect(analizarAtestaciones(SIN_PUBLICACION)).toMatchObject({
      completa: false,
      motivo: 'sin la atestación de publicación',
    });
    expect(
      analizarAtestaciones(JSON.stringify({ attestations: [atestacion(PUBLICACION, '')] })),
    ).toMatchObject({ completa: false, motivo: 'la atestación de publicación no tiene keyid' });
    expect(analizarAtestaciones('<html>504</html>')).toMatchObject({
      completa: false,
      motivo: 'no es JSON',
    });
  });
});

describe('La caché de npm (cacache)', () => {
  let carpeta: string;
  afterEach(() => {
    rmSync(carpeta, { recursive: true, force: true });
  });

  /** Guarda una respuesta como lo hace npm: el contenido por su integridad y una línea en el índice. */
  function guardar(
    cache: string,
    url: string,
    cuerpo: string,
    time: number,
    resHeaders?: Record<string, string>,
  ) {
    const integridad = `sha512-${createHash('sha512').update(cuerpo).digest('base64')}`;
    const ruta = rutaDelContenido(cache, integridad);
    mkdirSync(path.dirname(ruta), { recursive: true });
    writeFileSync(ruta, cuerpo);
    const indice = path.join(cache, '_cacache', 'index-v5', 'aa', 'bb');
    mkdirSync(indice, { recursive: true });
    const linea = JSON.stringify({
      key: `make-fetch-happen:request-cache:${url}`,
      integrity: integridad,
      time,
      ...(resHeaders ? { metadata: { resHeaders } } : {}),
    });
    writeFileSync(path.join(indice, createHash('sha1').update(url).digest('hex')), `x\t${linea}\n`);
  }

  it('encuentra la incompleta entre las completas; sin caché, no hay nada', () => {
    carpeta = mkdtempSync(path.join(os.tmpdir(), 'qatlas-npm-cache-'));
    const base = 'https://registry.npmjs.org/-/npm/v1/attestations/';
    guardar(carpeta, `${base}paquete-a@1.0.0`, COMPLETA, 1000);
    guardar(carpeta, `${base}@ambito%2fpaquete-b@2.0.0`, SIN_PUBLICACION, 2000, {
      date: 'Tue, 22 Dec 2026 05:23:42 GMT',
      'last-modified': 'Wed, 21 Oct 2026 12:52:30 GMT',
    });
    const resultado = atestacionesEnCache(carpeta);
    expect(resultado).toHaveLength(2);
    expect(resultado.filter((a) => !a.completa).map((a) => a.paquete)).toEqual([
      '@ambito/paquete-b@2.0.0',
    ]);
    // Los encabezados con los que llegó: un last-modified viejo es una copia guardada en el CDN.
    const incompleta = resultado.find((a) => !a.completa);
    expect(incompleta?.modificada).toBe('Wed, 21 Oct 2026 12:52:30 GMT');
    expect(incompleta?.fecha).toBe('Tue, 22 Dec 2026 05:23:42 GMT');
    // Sin encabezados guardados, no se inventan.
    expect(resultado.find((a) => a.completa)?.modificada).toBeNull();
    expect(atestacionesEnCache(path.join(carpeta, 'no-existe'))).toEqual([]);
  });
});

describe('Líneas del diagnóstico', () => {
  const base = { tipos: [], keyids: [], fecha: null, modificada: null, guardada: 'x' };
  const completa = { ...base, paquete: 'pkijs@3.4.3', completa: true, motivo: null };
  const incompleta = {
    ...base,
    paquete: 'otro@1.0.0',
    completa: false,
    motivo: 'sin la atestación de publicación',
  };

  it('el paquete pedido sale aunque esté completo, y una sola vez si además está incompleto', () => {
    const lineas = lineasDelDiagnostico([completa, incompleta], { paquetes: ['pkijs@3.4.3'] });
    expect(lineas[0]).toContain('2 respuestas de atestaciones en la caché de npm; 1 incompletas.');
    expect(lineas.filter((l) => l.includes('pkijs@3.4.3 · guardada'))).toHaveLength(1);
    expect(lineas.filter((l) => l.includes('otro@1.0.0 · guardada'))).toHaveLength(1);
    const repetido = lineasDelDiagnostico([incompleta], { paquetes: ['otro@1.0.0'] });
    expect(repetido.filter((l) => l.includes('otro@1.0.0 · guardada'))).toHaveLength(1);
  });

  it('control: sin pedirlo, la completa no sale; pedido y ausente, se dice', () => {
    expect(lineasDelDiagnostico([completa]).join('\n')).not.toContain('pkijs@3.4.3');
    expect(lineasDelDiagnostico([], { paquetes: ['pkijs@3.4.3'] })).toContain(
      '[atestaciones] pkijs@3.4.3 · no está en la caché',
    );
  });
});

const CI = readFileSync(
  path.resolve(import.meta.dirname, '..', '.github/workflows/ci.yml'),
  'utf8',
);
const DIAGNOSTICO =
  'run: node scripts/diagnostico-atestaciones.mjs --cache "$(npm config get cache)"';

/** Los pasos de un workflow, en orden: cada uno desde su `- ` hasta el siguiente, sin comentarios. */
function pasos(texto: string): string[] {
  const sinComentarios = texto
    .split('\n')
    .filter((l) => !/^\s*#/.test(l))
    .join('\n');
  return sinComentarios.split(/\n(?= {6}- )/).slice(1);
}

/** Lo que no cumple el paso de las firmas y sus dos diagnósticos. Vacío: está bien. */
function problemasDeLasFirmas(texto: string): string[] {
  const lista = pasos(texto);
  const i = lista.findIndex((p) => /name: Firmas de los paquetes\n/.test(p));
  if (i === -1) return ['no está el paso de las firmas'];
  const firmas = lista[i] ?? '';
  const problemas: string[] = [];
  if (!/\n {8}id: firmas\n/.test(firmas)) problemas.push('las firmas no tienen id: firmas');
  if (!/\n {8}run: npm audit signatures --prefer-online\s*$/.test(firmas))
    problemas.push('las firmas no corren npm audit signatures --prefer-online');
  if (/continue-on-error|\n {8}if:/.test(firmas)) problemas.push('las firmas se pueden saltear');
  if (!(lista[i - 1] ?? '').includes(DIAGNOSTICO)) problemas.push('falta el diagnóstico de antes');
  const despues = lista[i + 1] ?? '';
  if (!despues.includes(DIAGNOSTICO)) problemas.push('falta el diagnóstico de después');
  if (!despues.includes(`${DIAGNOSTICO} --paquete pkijs@3.4.3`))
    problemas.push('el diagnóstico de después no muestra pkijs@3.4.3');
  const SIEMPRE =
    "if: ${{ !cancelled() && (steps.firmas.outcome == 'success' || steps.firmas.outcome == 'failure') }}";
  if (!despues.includes(`\n        ${SIEMPRE}\n`))
    problemas.push('el diagnóstico de después no corre siempre después de las firmas');
  return problemas;
}

describe('Firmas de npm en el CI', () => {
  it('el diagnóstico corre antes y después de las firmas, pasen o fallen', () => {
    expect(problemasDeLasFirmas(CI)).toEqual([]);
  });

  it('control: sin el diagnóstico de después, salteable, solo si fallan o sin pkijs, falla', () => {
    const sinDespues = CI.replace(
      /\n {6}- name: Atestaciones recibidas[^\n]*\n( {8}[^\n]*\n)+/,
      '\n',
    );
    expect(sinDespues).not.toBe(CI);
    expect(problemasDeLasFirmas(sinDespues)).toContain('falta el diagnóstico de después');

    const salteable = CI.replace(
      '        id: firmas\n',
      '        id: firmas\n        continue-on-error: true\n',
    );
    expect(problemasDeLasFirmas(salteable)).toContain('las firmas se pueden saltear');

    const soloSiFallan = CI.replace(
      "if: ${{ !cancelled() && (steps.firmas.outcome == 'success' || steps.firmas.outcome == 'failure') }}",
      "if: failure() && steps.firmas.outcome == 'failure'",
    );
    expect(soloSiFallan).not.toBe(CI);
    expect(problemasDeLasFirmas(soloSiFallan)).toContain(
      'el diagnóstico de después no corre siempre después de las firmas',
    );

    const sinPkijs = CI.replace(' --paquete pkijs@3.4.3', '');
    expect(problemasDeLasFirmas(sinPkijs)).toContain(
      'el diagnóstico de después no muestra pkijs@3.4.3',
    );

    const otraOrden = CI.replace('npm audit signatures --prefer-online', 'npm audit signatures');
    expect(problemasDeLasFirmas(otraOrden)).toContain(
      'las firmas no corren npm audit signatures --prefer-online',
    );
  });
});

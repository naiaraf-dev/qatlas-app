/**
 * El workflow del GIF del README (D13, `readme-gif.yml`) y su recorrido:
 * - corre solo a mano y nunca pide escritura sobre el repo;
 * - `id-token` y `attestations: write` solo en el job de la atestación, que atestigua el GIF;
 * - imágenes fijas;
 * - graba sobre la copia del smoke (D9), que nunca sale del runner: se sube un solo archivo, el GIF;
 * - el recorrido no deja traza, capturas ni video de Playwright, y lo único que escribe es el GIF.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const RAIZ = path.resolve(import.meta.dirname, '..');
const leer = (archivo: string) => readFileSync(path.join(RAIZ, archivo), 'utf8');
const WORKFLOW = leer('.github/workflows/readme-gif.yml');
const CONFIG = leer('playwright.recorrido.config.ts');
const RECORRIDO = leer('e2e/readme.recorrido.ts');

const sinComentarios = (texto: string) =>
  texto
    .split('\n')
    .filter((l) => !/^\s*#/.test(l))
    .join('\n');

/** El bloque de un job (desde `  nombre:` hasta el próximo job de dos espacios). */
function job(texto: string, nombre: string): string {
  const lineas = texto.split('\n');
  const inicio = lineas.findIndex((l) => l === `  ${nombre}:`);
  if (inicio === -1) return '';
  const fin = lineas.findIndex((l, i) => i > inicio && /^ {2}[\w-]+:\s*$/.test(l));
  return lineas.slice(inicio, fin === -1 ? undefined : fin).join('\n');
}

/** Lo que no cumple el workflow. Vacío: está bien. */
export function problemasDelWorkflow(texto: string): string[] {
  const codigo = sinComentarios(texto);
  const problemas: string[] = [];
  const disparo = /^on:\n([\s\S]*?)\n(?=\S)/m.exec(codigo)?.[1] ?? '';
  if (disparo.trim() !== 'workflow_dispatch:') problemas.push('no corre solo a mano');
  if (!/^permissions:\n {2}contents: read\n(?! )/m.test(codigo)) {
    problemas.push('los permisos generales no son solo contents: read');
  }
  if (/contents:\s*write|write-all|pull-requests:\s*write|packages:\s*write/.test(codigo)) {
    problemas.push('pide permisos de escritura sobre el repo');
  }
  const gif = job(codigo, 'gif');
  const atestacion = job(codigo, 'atestacion');
  if (!gif || !atestacion) return [...problemas, 'faltan los jobs gif y atestacion'];
  if (/id-token|attestations/.test(codigo.replace(atestacion, ''))) {
    problemas.push('id-token o attestations fuera del job de la atestación');
  }
  if (!/^ {6}id-token: write\n {6}attestations: write$/m.test(atestacion)) {
    problemas.push('la atestación no tiene sus permisos');
  }
  if (!/subject-path: gif\/recorrido\.gif\s*$/.test(atestacion)) {
    problemas.push('la atestación no es la del GIF');
  }
  if (
    !/^ {4}runs-on: windows-2022$/m.test(gif) ||
    !/^ {4}runs-on: ubuntu-26\.04$/m.test(atestacion)
  ) {
    problemas.push('las imágenes no son fijas');
  }
  if (/-latest/.test(codigo)) problemas.push('usa una imagen -latest');
  // Lo único que sale del runner: un archivo, el GIF.
  const subidas = gif.match(/actions\/upload-artifact@/g) ?? [];
  if (subidas.length !== 1) problemas.push('sube más de una cosa');
  const ruta = /upload-artifact@[\s\S]*?\n {10}path: (.+)$/m.exec(gif)?.[1]?.trim() ?? '';
  if (ruta !== '${{ runner.temp }}/gif/recorrido.gif') problemas.push('sube algo que no es el GIF');
  if (/actions\/cache\/save|actions\/cache@/.test(gif)) problemas.push('guarda una caché propia');
  if (!/QATLAS_E2E_EJECUTABLE: \$\{\{ runner\.temp \}\}\/qatlas-smoke\/QAtlas\.exe/.test(gif)) {
    problemas.push('no graba sobre la copia del instalado');
  }
  if (!/npx playwright test -c playwright\.recorrido\.config\.ts$/m.test(gif)) {
    problemas.push('no corre el recorrido con su configuración');
  }
  return problemas;
}

/** Lo que no cumple la configuración del recorrido. */
export function problemasDeLaConfiguracion(texto: string): string[] {
  const problemas: string[] = [];
  for (const opcion of ['trace', 'screenshot', 'video']) {
    if (!new RegExp(`^\\s+${opcion}: 'off',$`, 'm').test(texto)) {
      problemas.push(`${opcion} no está apagado`);
    }
  }
  if (!/^\s+retries: 0,$/m.test(texto)) problemas.push('reintenta');
  if (!/testMatch: '\*\*\/\*\.recorrido\.ts'/.test(texto))
    problemas.push('no corre solo el recorrido');
  return problemas;
}

/** Lo que no cumple el recorrido: lo único que escribe es el GIF. */
export function problemasDelRecorrido(texto: string): string[] {
  const problemas: string[] = [];
  const escrituras =
    texto.match(/\b(?:writeFileSync|appendFileSync|createWriteStream|writeFile)\(/g) ?? [];
  if (escrituras.length !== 1 || !/writeFileSync\(SALIDA \?\? '', gif\)/.test(texto)) {
    problemas.push('escribe algo además del GIF');
  }
  if (/outputPath\(|\.attach\(|recordVideo|tracing\./.test(texto)) {
    problemas.push('deja archivos de Playwright');
  }
  if (!/if \(!SALIDA\) throw/.test(texto)) problemas.push('corre sin saber dónde escribir');
  return problemas;
}

describe('Workflow del GIF del README', () => {
  it('cumple todo', () => {
    expect(problemasDelWorkflow(WORKFLOW)).toEqual([]);
  });

  it.each([
    [
      'otro disparo',
      (t: string) => t.replace('  workflow_dispatch:', '  workflow_dispatch:\n  push:'),
      'no corre solo a mano',
    ],
    [
      'escritura sobre el repo',
      (t: string) => t.replace('permissions:\n  contents: read', 'permissions:\n  contents: write'),
      'pide permisos de escritura sobre el repo',
    ],
    [
      'id-token en el job que graba',
      (t: string) =>
        t.replace(
          '    needs: nativos\n',
          '    needs: nativos\n    permissions:\n      id-token: write\n',
        ),
      'id-token o attestations fuera del job de la atestación',
    ],
    [
      'una imagen -latest',
      (t: string) => t.replace('runs-on: windows-2022', 'runs-on: windows-latest'),
      'las imágenes no son fijas',
    ],
    [
      'subir la copia del smoke',
      (t: string) =>
        t.replace(
          'path: ${{ runner.temp }}/gif/recorrido.gif',
          'path: ${{ runner.temp }}/qatlas-smoke',
        ),
      'sube algo que no es el GIF',
    ],
    [
      'una segunda subida',
      (t: string) =>
        t.replace(
          '      - name: Suma del GIF',
          '      - uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2\n        with:\n          path: x\n      - name: Suma del GIF',
        ),
      'sube más de una cosa',
    ],
    [
      'grabar sobre el Electron de desarrollo',
      (t: string) => t.replace(/ {10}QATLAS_E2E_EJECUTABLE: .*\n/, ''),
      'no graba sobre la copia del instalado',
    ],
    [
      'atestar otra cosa',
      (t: string) => t.replace('subject-path: gif/recorrido.gif', 'subject-path: gif/*'),
      'la atestación no es la del GIF',
    ],
  ])('control: %s falla', (_nombre, cambiar, problema) => {
    expect(problemasDelWorkflow(cambiar(WORKFLOW))).toContain(problema);
  });
});

describe('Configuración y recorrido', () => {
  it('sin traza, capturas, video ni reintentos', () => {
    expect(problemasDeLaConfiguracion(CONFIG)).toEqual([]);
  });

  it.each(['trace', 'screenshot', 'video'])('control: %s encendido falla', (opcion) => {
    const cambiada = CONFIG.replace(`${opcion}: 'off'`, `${opcion}: 'on'`);
    expect(problemasDeLaConfiguracion(cambiada)).toContain(`${opcion} no está apagado`);
  });

  it('lo único que escribe es el GIF, y sin destino no corre', () => {
    expect(problemasDelRecorrido(RECORRIDO)).toEqual([]);
  });

  it.each([
    [
      'una escritura de más',
      (t: string) =>
        t.replace(
          'writeFileSync(SALIDA',
          "writeFileSync('x.png', Buffer.alloc(1));\n  writeFileSync(SALIDA",
        ),
      'escribe algo además del GIF',
    ],
    [
      'un adjunto de Playwright',
      (t: string) => `${t}\nawait test.info().attach('x', { body: '' });`,
      'deja archivos de Playwright',
    ],
    [
      'sin exigir el destino',
      (t: string) => t.replace('if (!SALIDA) throw', 'if (false) throw'),
      'corre sin saber dónde escribir',
    ],
  ])('control: %s falla', (_nombre, cambiar, problema) => {
    expect(problemasDelRecorrido(cambiar(RECORRIDO))).toContain(problema);
  });
});

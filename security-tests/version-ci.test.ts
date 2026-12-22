/**
 * El workflow de versión (ADR 051, D12) y la firma apagada (D15):
 * - corre solo con un tag vX.Y.Z y nunca tiene `contents: write` (la release la crea la autora);
 * - `id-token` y `attestations: write` solo en el job de la atestación;
 * - el instalador que se publica se instala y se prueba antes: fuses, contenido, regla y el rechazo de la
 *   depuración remota, con su control; nunca se arma la copia del smoke (D9);
 * - publica el instalador, el SBOM y SHA256SUMS, y la atestación revisa las sumas antes de firmar;
 * - imágenes fijas;
 * - el instalador lleva los nativos compilados de nativos.yml (D3).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { configuracion, FIRMA } from '../apps/desktop/instalador/configuracion.mjs';

const RAIZ = path.resolve(import.meta.dirname, '..');
const VERSION = readFileSync(path.join(RAIZ, '.github/workflows/version.yml'), 'utf8');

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
export function problemasDeVersion(texto: string): string[] {
  const codigo = sinComentarios(texto);
  const problemas: string[] = [];
  const disparo = /^on:\n([\s\S]*?)\n(?=\S)/m.exec(codigo)?.[1] ?? '';
  if (disparo.trim() !== "push:\n    tags: ['v[0-9]+.[0-9]+.[0-9]+']") {
    problemas.push('no corre solo con un tag vX.Y.Z');
  }
  if (!/^permissions:\n {2}contents: read\n(?! )/m.test(codigo)) {
    problemas.push('los permisos generales no son solo contents: read');
  }
  if (/contents:\s*write|write-all|pull-requests:\s*write|packages:\s*write/.test(codigo)) {
    problemas.push('pide permisos de escritura sobre el repo');
  }
  const instalador = job(codigo, 'instalador');
  const atestacion = job(codigo, 'atestacion');
  if (!instalador || !atestacion) return [...problemas, 'faltan los jobs instalador y atestacion'];
  if (/id-token|attestations/.test(codigo.replace(atestacion, ''))) {
    problemas.push('id-token o attestations fuera del job de la atestación');
  }
  if (!/^ {6}id-token: write\n {6}attestations: write$/m.test(atestacion)) {
    problemas.push('la atestación no tiene sus permisos');
  }
  if (
    !/^ {4}runs-on: windows-2022$/m.test(instalador) ||
    !/^ {4}runs-on: ubuntu-26\.04$/m.test(atestacion)
  ) {
    problemas.push('imágenes que no son las fijas');
  }
  if (/copia-smoke|QATLAS_E2E_EJECUTABLE|qatlas-smoke/.test(codigo)) {
    problemas.push('arma la copia del smoke');
  }
  if (!/^ {4}uses: \.\/\.github\/workflows\/nativos\.yml$/m.test(job(codigo, 'nativos')))
    problemas.push('falta el job nativos (nativos.yml)');
  if (!/^ {4}needs: nativos$/m.test(instalador))
    problemas.push('el instalador no espera a los nativos compilados');
  const pasos = [
    'if [ "$GITHUB_REF_NAME" != "v$version" ]',
    'name: nativos-windows-2022-a',
    'QATLAS_NATIVOS: compilados',
    'node scripts/construir-instalador.mjs --nativos "$RUNNER_TEMP/nativos"',
    "-ArgumentList '/S'",
    'probar-instalado.mjs instalado "$INSTALADO"',
    'probar-instalado.mjs depuracion "$INSTALADO/QAtlas.exe" rechaza',
    'probar-instalado.mjs depuracion node_modules/electron/dist/electron.exe acepta',
    'Uninstall QAtlas.exe',
    'probar-instalado.mjs sin-regla',
    'npm sbom --sbom-format cyclonedx --omit dev',
    'sha256sum',
    'actions/upload-artifact@',
  ];
  let desde = 0;
  for (const paso of pasos) {
    const indice = instalador.indexOf(paso, desde);
    if (indice === -1) problemas.push(`falta, o está fuera de orden: ${paso}`);
    else desde = indice;
  }
  const verifica = atestacion.indexOf('sha256sum --check --strict SHA256SUMS');
  const atesta = atestacion.indexOf('actions/attest-build-provenance@');
  if (verifica === -1 || atesta === -1 || verifica > atesta) {
    problemas.push('la atestación no revisa las sumas antes de atestar');
  }
  if (
    (codigo.match(/actions\/upload-artifact@/g) ?? []).length !== 1 ||
    !/path: publicar\/\n/.test(instalador)
  ) {
    problemas.push('sube algo más que la carpeta publicar/');
  }
  return problemas;
}

describe('Workflow de versión (D12)', () => {
  it('control positivo: el workflow cumple todo', () => {
    expect(problemasDeVersion(VERSION)).toEqual([]);
  });

  it.each([
    [
      'contents: write',
      ['permissions:\n  contents: read\n', 'permissions:\n  contents: write\n'],
      /escritura|generales/,
    ],
    ['otro disparador', ['on:\n  push:\n', 'on:\n  workflow_dispatch:\n  push:\n'], /tag/],
    [
      'id-token en el instalador',
      [
        '    timeout-minutes: 60\n',
        '    timeout-minutes: 60\n    permissions:\n      id-token: write\n',
      ],
      /fuera del job/,
    ],
    [
      'sin el control de la depuración',
      [
        '        run: node scripts/probar-instalado.mjs depuracion node_modules/electron/dist/electron.exe acepta --prueba control-electron-dev\n',
        '        run: echo nada\n',
      ],
      /electron\.exe acepta/,
    ],
    [
      'la copia del smoke',
      [
        '        run: node scripts/probar-instalado.mjs sin-regla\n',
        '        run: node scripts/probar-instalado.mjs sin-regla\n      - run: node scripts/probar-instalado.mjs copia-smoke "$INSTALADO" "$RUNNER_TEMP/qatlas-smoke"\n',
      ],
      /copia del smoke/,
    ],
    [
      'atestar sin revisar las sumas',
      ['      - run: cd publicar && sha256sum --check --strict SHA256SUMS\n', ''],
      /sumas/,
    ],
    [
      'windows-latest',
      ['    runs-on: windows-2022\n', '    runs-on: windows-latest\n'],
      /imágenes/,
    ],
    ['el instalador no espera a los nativos', ['    needs: nativos\n', ''], /espera a los nativos/],
    ['arma sin los compilados', [' --nativos "$RUNNER_TEMP/nativos"', ''], /--nativos/],
    [
      'el comentario no cuenta',
      [
        '    steps:\n      - uses: actions/checkout@',
        '    steps:\n      # contents: write\n      - uses: actions/checkout@',
      ],
      null,
    ],
  ])('%s', (_, cambio, esperado) => {
    const [antes, despues] = cambio as [string, string];
    expect(VERSION).toContain(antes);
    const problemas = problemasDeVersion(VERSION.replace(antes, despues));
    if (esperado === null) expect(problemas).toEqual([]);
    else expect(problemas.join('\n')).toMatch(esperado);
  });
});

describe('Firma apagada (D15)', () => {
  it('sin certificado: ninguna opción de firma en la configuración', () => {
    expect(FIRMA).toBeNull();
    const config = configuracion({ carpetaNavegador: 'x', revisionNavegador: '1' });
    expect(JSON.stringify(config)).not.toMatch(/signtoolOptions|azureSignOptions|certificate/i);
  });

  it('el build y el workflow de versión dicen que sale sin firmar', () => {
    const construir = readFileSync(path.join(RAIZ, 'scripts/construir-instalador.mjs'), 'utf8');
    expect(construir).toContain("if (FIRMA === null) console.log('[instalador] SIN FIRMA (D15)");
    expect(VERSION).toContain('Instalador **sin firma** (D15)');
  });
});

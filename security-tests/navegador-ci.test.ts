/**
 * El hash del navegador de pruebas, calculado en el CI en dos runners por sistema (ADR 020):
 * - las dos copias de cada plataforma tienen que coincidir entre sí y con el registro; si no, falla;
 * - una revisión sin registrar falla, y el informe muestra el hash de cada copia y su origen;
 * - el workflow baja el navegador de cero (sin la caché del CI), en dos runners por SO, y el CI lo llama.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  informeDelNavegador,
  origenDelLog,
  problemasDelNavegador,
} from '../scripts/navegador-ci.mjs';

const RAIZ = path.resolve(import.meta.dirname, '..');
const HASH = (n: number) => n.toString(16).padStart(64, '0');
const REGISTRO = { 'chromium-1260': { 'win32-x64': HASH(1), 'linux-x64': HASH(2) } };
const ORIGEN = 'https://cdn.playwright.dev/builds/cft/161.0.8219.4/win64/chrome-win64.zip';

/** Las cuatro copias (2 SO × a y b) que coinciden con REGISTRO. */
function copias() {
  return (['a', 'b'] as const).flatMap((copia) => [
    {
      so: 'windows-2022',
      copia,
      revision: 'chromium-1260',
      plataforma: 'win32-x64',
      hash: HASH(1),
      origen: ORIGEN,
    },
    {
      so: 'ubuntu-26.04',
      copia,
      revision: 'chromium-1260',
      plataforma: 'linux-x64',
      hash: HASH(2),
      origen: ORIGEN,
    },
  ]);
}

describe('Hash del navegador en dos runners (ADR 020)', () => {
  it('las cuatro copias iguales entre sí y al registro: vale', () => {
    expect(problemasDelNavegador(copias(), REGISTRO)).toEqual([]);
    expect(informeDelNavegador(copias(), REGISTRO).texto).toContain(
      'Resultado: las copias coinciden entre sí y con el registro.',
    );
  });

  it('control: dos copias distintas de un sistema fallan, aunque una sea la registrada', () => {
    const distinta = copias().map((c) =>
      c.plataforma === 'linux-x64' && c.copia === 'b' ? { ...c, hash: HASH(9) } : c,
    );
    expect(problemasDelNavegador(distinta, REGISTRO)).toEqual([
      'linux-x64: las dos copias dan hashes distintos',
    ]);
  });

  it('control: sin registrar falla, y el informe muestra cada hash con su origen', () => {
    const { texto, problemas } = informeDelNavegador(copias(), {});
    expect(problemas).toEqual([
      'win32-x64: chromium-1260 no está registrado',
      'linux-x64: chromium-1260 no está registrado',
    ]);
    expect(texto).toContain(
      `copia a (windows-2022): \`${HASH(1)}\` · sin registrar · origen: ${ORIGEN}`,
    );
    expect(texto).toContain(`copia b (ubuntu-26.04): \`${HASH(2)}\` · sin registrar`);
    expect(texto).toContain('Resultado: no vale.');
  });

  it('control: iguales entre sí pero distintas del registro, falla', () => {
    const otro = { 'chromium-1260': { 'win32-x64': HASH(1), 'linux-x64': HASH(7) } };
    expect(problemasDelNavegador(copias(), otro)).toEqual([
      'linux-x64: no coincide con el registro',
    ]);
  });

  it('control: falta una copia, otra revisión o un hash mal formado, falla', () => {
    expect(problemasDelNavegador(copias().slice(1), REGISTRO)).toEqual([
      'win32-x64: hacen falta las copias a y b (hay: b)',
    ]);
    const otraRevision = copias().map((c, i) =>
      i === 0 ? { ...c, revision: 'chromium-1255' } : c,
    );
    expect(problemasDelNavegador(otraRevision, REGISTRO)[0]).toBe(
      'las copias no son de la misma revisión: chromium-1255, chromium-1260',
    );
    const malFormado = copias().map((c) =>
      c.plataforma === 'win32-x64' ? { ...c, hash: 'abc' } : c,
    );
    expect(problemasDelNavegador(malFormado, REGISTRO)).toEqual([
      'win32-x64: un hash no tiene la forma de un SHA-256',
    ]);
    expect(problemasDelNavegador([], REGISTRO)).toHaveLength(3);
  });

  it('el origen sale del log de playwright install, sin nada más', () => {
    expect(
      origenDelLog(
        `Downloading Chrome for Testing 161.0.8219.4 (playwright chromium v1260) from ${ORIGEN}\n|■■■| 100%`,
      ),
    ).toBe(ORIGEN);
    // Con los colores de la terminal y ffmpeg bajado antes: igual toma la de Chromium.
    const ffmpeg =
      'https://cdn.playwright.dev/dbazure/download/playwright/builds/ffmpeg/1013/ffmpeg-win64.zip';
    expect(
      origenDelLog(
        `Downloading FFmpeg (playwright ffmpeg v1013) from ${ffmpeg}\n` +
          `Downloading Chrome for Testing 161.0.8219.4 (playwright chromium v1260)\u001b[2m from ${ORIGEN}\u001b[22m\n`,
      ),
    ).toBe(ORIGEN);
    // Control: sin la línea de descarga de Chromium (si no bajó nada, o solo ffmpeg), no inventa uno.
    expect(origenDelLog('chromium 161.0.8219.4 is already downloaded')).toBeNull();
    expect(origenDelLog(`Downloading FFmpeg (playwright ffmpeg v1013) from ${ffmpeg}`)).toBeNull();
  });

  it('el workflow: dos runners por SO, de cero, la comparación con pipefail, y el CI lo llama', () => {
    const flujo = readFileSync(path.join(RAIZ, '.github/workflows/navegador.yml'), 'utf8');
    expect(flujo).toContain('so: [windows-2022, ubuntu-26.04]');
    expect(flujo).toContain('copia: [a, b]');
    // De cero: una carpeta vacía del runner, sin la caché del navegador ni la de npm.
    expect(
      flujo.match(/PLAYWRIGHT_BROWSERS_PATH: \$\{\{ runner\.temp \}\}\/navegadores/g),
    ).toHaveLength(2);
    expect(flujo).not.toMatch(/actions\/cache|cache: npm|ms-playwright/);
    expect(flujo).toContain('run: npx playwright install --no-shell chromium 2>&1 | tee');
    expect(flujo).toMatch(
      /shell: bash\n\s+run: node scripts\/navegador-ci\.mjs comparar "\$RUNNER_TEMP\/resultados" \| tee -a "\$GITHUB_STEP_SUMMARY"/,
    );
    expect(flujo).not.toMatch(/contents:\s*write|id-token/);
    const ci = readFileSync(path.join(RAIZ, '.github/workflows/ci.yml'), 'utf8');
    expect(ci).toContain('uses: ./.github/workflows/navegador.yml');
  });
});

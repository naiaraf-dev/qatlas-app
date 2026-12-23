import { defineConfig } from '@playwright/test';

/**
 * El recorrido del GIF del README (D13): solo `e2e/*.recorrido.ts`, fuera de la suite E2E. Corre en el CI
 * (`.github/workflows/readme-gif.yml`) sobre la copia del instalado con la fuse de inspección encendida.
 * Sin traza, captura ni video de Playwright: los cuadros se capturan en memoria y lo único que se escribe es
 * el GIF, si pasa el OCR (un test lo exige).
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.recorrido.ts',
  tsconfig: './tsconfig.e2e.json',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    channel: 'chromium',
    trace: 'off',
    screenshot: 'off',
    video: 'off',
  },
});

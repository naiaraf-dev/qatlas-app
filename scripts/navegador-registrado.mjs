/**
 * El navegador de pruebas de una plataforma con su hash REGISTRADO (scripts/navegador-hashes.json), que el
 * build deja en el bundle para que la app instalada lo verifique (ADR 020 y 051, D5). La revisión es la del
 * playwright-core del lockfile. Si no está registrado, falla (y con él, el build).
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

/**
 * @param {string} raiz
 * @param {string} plataforma por ejemplo `win32-x64`
 * @returns {{ revision: string, hashCarpeta: string }}
 */
export function navegadorRegistrado(raiz, plataforma) {
  // browsers.json no está en los "exports" del paquete: se lee al lado de su package.json.
  const requerir = createRequire(path.join(raiz, 'packages/runner/package.json'));
  const carpeta = path.dirname(requerir.resolve('playwright-core/package.json'));
  /** @type {{ browsers: { name: string, revision: string }[] }} */
  const navegadores = JSON.parse(readFileSync(path.join(carpeta, 'browsers.json'), 'utf8'));
  const numero = navegadores.browsers.find((b) => b.name === 'chromium')?.revision;
  const revision = `chromium-${String(numero)}`;
  /** @type {Record<string, Record<string, string> | undefined>} */
  const registro = JSON.parse(
    readFileSync(path.join(raiz, 'scripts/navegador-hashes.json'), 'utf8'),
  );
  const hashCarpeta = registro[revision]?.[plataforma];
  if (!numero || !hashCarpeta || !/^[0-9a-f]{64}$/.test(hashCarpeta)) {
    throw new Error(`El navegador ${revision} no está registrado para ${plataforma} (ADR 020).`);
  }
  return { revision, hashCarpeta };
}

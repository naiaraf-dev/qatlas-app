/**
 * El npm que corre es exactamente el de `packageManager` (ADR 040), y `packageManager` fija el SHA-512 de su
 * tarball: Corepack compara lo que baja contra ese hash. En el CI, Corepack lo pone en lugar del
 * que trae Node; este paso lo comprueba y falla si no coincide. Sin procesos: la versión llega como argumento.
 *
 *   node scripts/version-de-npm.mjs "$(npm --version)"
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** La versión de npm de `packageManager` (`npm@X.Y.Z`, con o sin `+sha512.<hash>`), o null. */
export function versionDePackageManager(packageManager) {
  const m = /^npm@(\d+\.\d+\.\d+)(?:\+sha(?:224|256|512)\.[0-9a-f]+)?$/.exec(
    String(packageManager ?? ''),
  );
  return m ? m[1] : null;
}

/** null si `packageManager` fija el SHA-512 del tarball (`+sha512.` y 128 hex); si no, el problema. */
export function problemaDeHash(packageManager) {
  return /^npm@\d+\.\d+\.\d+\+sha512\.[0-9a-f]{128}$/.test(String(packageManager ?? ''))
    ? null
    : 'packageManager no fija el SHA-512 del tarball de npm';
}

/** null si la versión que corre es la de `packageManager`; si no, el problema. */
export function problemaDeVersion(packageManager, versionReal) {
  const esperada = versionDePackageManager(packageManager);
  if (esperada === null) return 'packageManager no es npm@X.Y.Z';
  const real = String(versionReal ?? '').trim();
  if (!/^\d+\.\d+\.\d+$/.test(real)) return 'no se pudo leer la versión de npm que corre';
  if (real !== esperada) return `corre npm ${real} y packageManager pide ${esperada}`;
  return null;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const { packageManager } = JSON.parse(readFileSync(path.join(raiz, 'package.json'), 'utf8'));
  const problema =
    problemaDeHash(packageManager) ?? problemaDeVersion(packageManager, process.argv[2]);
  if (problema) {
    console.error(`[version-de-npm] ${problema}`);
    process.exit(1);
  }
  console.log(
    `[version-de-npm] npm ${versionDePackageManager(packageManager)}, el de packageManager.`,
  );
}

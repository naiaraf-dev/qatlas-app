/** La versión de npm de `packageManager` (`npm@X.Y.Z`, con o sin `+sha512.<hash>`), o null. */
export function versionDePackageManager(packageManager: unknown): string | null;
/** null si la versión que corre es la de `packageManager`; si no, el problema. */
export function problemaDeVersion(packageManager: unknown, versionReal: unknown): string | null;
/** null si `packageManager` fija el SHA-512 del tarball (`+sha512.` y 128 hex); si no, el problema. */
export function problemaDeHash(packageManager: unknown): string | null;

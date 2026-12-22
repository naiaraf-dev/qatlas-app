/** La versión de npm de `packageManager` (`npm@X.Y.Z`, con o sin `+sha512.<hash>`), o null. */
export function versionDePackageManager(packageManager: unknown): string | null;
/** null si la versión que corre es la de `packageManager`; si no, el problema. */
export function problemaDeVersion(packageManager: unknown, versionReal: unknown): string | null;

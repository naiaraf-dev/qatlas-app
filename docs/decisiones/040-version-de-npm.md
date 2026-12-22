# 040 — Versión de npm fijada

- **Estado:** aceptada
- **Fecha:** 2026-11-25

## Contexto

En una copia de trabajo, `package-lock.json` apareció con `"hasInstallScript": true` en
`better-sqlite3-multiple-ciphers` sin que nadie lo cambiara. npm 10.9.3 no genera esa línea (respeta el
`"gypfile": false` del paquete) y el registro tampoco la marca: la escribió otra versión de npm, que no se
pudo identificar. El lockfile cambiaba según quién instalara, y un cambio así en el lockfile tapa los que
sí importan, como un script de instalación nuevo (ADR 006, `CONTRIBUTING.md`).

## Decisión

- `"packageManager": "npm@10.9.3"`: la versión con la que se genera el lockfile. Era informativa (Corepack
  no estaba activo); desde la semana 10a, el CI la usa con Corepack (abajo).
- `"engines": { "npm": ">=10.9.3 <11" }`: con `engine-strict=true` en `.npmrc`, `npm install` y `npm ci`
  fallan con otra versión mayor de npm. Se admiten los parches de la 10.9, que es lo que trae Node 22 en el
  CI.
- Pasar a npm 11 es una decisión aparte: instalar con la versión nueva, revisar el diff del lockfile línea
  por línea y actualizar esta ADR.

## Consecuencias

- Quien tenga npm 11 instalado necesita la 10.9 para instalar dependencias (`npx npm@10.9.3 ci`, o la que
  trae Node 22).
- No cambia nada de lo que se ejecuta al instalar: `ignore-scripts=true` sigue siendo el control
  (`security-tests/scripts-de-instalacion.test.ts`).

## Corepack en el CI (agregado el 2026-12-22)

En el PR de la semana 10a, el CI corría npm 10.9.9 (el que trae Node 22.24.0) y la autora, 10.9.3 con
Corepack. El rango de `engines` admitía los dos. Ahora el CI corre exactamente el de `packageManager`:

- **Cada job que usa npm** (y la acción `preparar-e2e`), después de `setup-node` y antes de cualquier `npm` o
  `npx`: `corepack enable npm` y `node scripts/version-de-npm.mjs "$(npm --version)"`, que falla si la versión
  no es la de `packageManager`. `security-tests/npm-del-ci.test.ts` lo exige en todos los workflows, con
  controles. `setup-node` corre `npm config get cache` con el npm que trae Node: solo lee la carpeta de la
  caché, que es la misma.
- **Cómo verifica Corepack lo que baja** (Corepack 0.37.0, el que trae Node 22.24.0; leído en su código y
  probado en local con un `COREPACK_HOME` aislado):
  - Baja `npm-10.9.3.tgz` del registro de npm. Sin hash en `packageManager`, verifica la firma ECDSA del
    registro sobre `npm@10.9.3:<integrity>` con las claves que **trae Corepack adentro** (no las pide al
    registro; incluye `SHA256:DhQ8wR5APBvFHLF/+Tc+AYvPOdTpcIDqOhxsBHRwC7U`), y después que el SHA-512 del
    tarball sea ese `integrity`.
  - Probado: con una clave que no coincide («Signature does not match»), con un `keyid` desconocido («not
    signed by any trusted keys») y con un hash distinto («Mismatch hashes»), sale con 1 y no instala nada.
  - Con un hash en `packageManager` (`npm@10.9.3+sha512.<hex>`), Corepack compara el tarball solo contra ese
    hash y no mira la firma.
- **El hash fijado (2026-12-22, aprobado por la autora):** `packageManager` es
  `npm@10.9.3+sha512.e84875bb…4fbc4825` (el valor completo, en `package.json` y en
  `scripts-de-instalacion.test.ts`). Antes de registrarlo se comprobó que:
  - la firma del registro sobre `npm@10.9.3:<integrity>` (`keyid` `SHA256:DhQ8…`) es válida con la clave de
    `/-/npm/v1/keys` y con la que trae Corepack;
  - el `integrity` firmado, pasado a hexadecimal, es ese hash;
  - el SHA-512 de `npm-10.9.3.tgz` bajado del registro (2714798 bytes) es ese hash, y su SHA-1 es el `shasum`;
  - la instalación de Corepack que ya usaba la autora guardó el mismo hash.

  `scripts/version-de-npm.mjs` falla si `packageManager` no fija un SHA-512. Al cambiar de versión de npm, se
  repite la comprobación y se registra el hash nuevo con el consentimiento de la autora.
  - La variable `COREPACK_INTEGRITY_KEYS` apaga la verificación, y `COREPACK_NPM_REGISTRY` cambia de dónde
    baja: el test prohíbe esas y otras variables de Corepack en los workflows.

- **`nativos.yml` no cambia:** no corre npm. Usa el node-gyp que trae el npm de Node, que es parte de las
  herramientas registradas (ADR 007); `corepack enable npm` no lo toca.

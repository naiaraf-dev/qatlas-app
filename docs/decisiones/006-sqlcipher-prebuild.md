# 006 — SQLCipher con el binario precompilado del paquete

- **Estado:** aceptada
- **Fecha:** 2026-10-30

## Contexto

La especificación (3.4) pide SQLite cifrada completa con SQLCipher, mediante
`better-sqlite3-multiple-ciphers`. Había que decidir cómo se compila el módulo nativo para Electron,
si suma scripts de instalación a la lista permitida y cómo corre en CI.

## Verificación previa

Con la versión 13.0.3, en una carpeta temporal y con Electron 45.1.0:

- El tarball trae binarios en `prebuilds/` para 8 plataformas. No declara `preinstall`, `install` ni
  `postinstall`, pero trae `binding.gyp`, que npm suele tomar como un `node-gyp rebuild` implícito. Lo
  desactiva con `"gypfile": false` en su `package.json`. Ver «Script de instalación» más abajo.
- Usa la API estable de Node (`node-addon-api`), así que no depende del ABI de Electron: el binario
  cargó en Node 22 y en Electron sin compilar.
- Con el cifrador `sqlcipher` (`legacy=4`), el archivo no tiene cabecera de SQLite ni texto plano, y no
  abre sin clave ni con una clave incorrecta.

## Decisión

Usar el binario precompilado del paquete, con la versión exacta fija.

- **Sin compilación:** no hace falta `@electron/rebuild`.
- **Sin scripts:** no se agrega nada a `scripts/allowed-install-scripts.mjs`. Lo que traiga para
  compilar no se ejecuta (`ignore-scripts=true`).
- **CI:** usa el mismo binario de Linux x64. `npm run test:crypto:electron` corre los tests de la base
  y TS-02 dentro del runtime real de Electron.

La clave se pasa cruda (`x'…'`, sin el PBKDF2 de SQLCipher, porque ya sale de HKDF) con `db.key(Buffer)`,
armada byte a byte: no pasa por un string de JavaScript, que no se podría borrar. TS-02 verifica que
también abra con la forma estándar `PRAGMA key`.

## Dependencias

| Paquete                                  | Para qué                   | Alternativas                             | Script de instalación    | Mantenimiento                                     |
| ---------------------------------------- | -------------------------- | ---------------------------------------- | ------------------------ | ------------------------------------------------- |
| `better-sqlite3-multiple-ciphers` 13.2.0 | SQLite con SQLCipher       | `@journeyapps/sqlcipher` (API asíncrona) | `binding.gyp`, ver abajo | Un mantenedor principal; publica procedencia SLSA |
| `drizzle-orm` 0.45.4                     | Esquema y consultas        | SQL a mano; Kysely                       | No                       | Publicación frecuente                             |
| `node-addon-api` (ya estaba)             | Dependencia de la anterior | —                                        | No                       | Proyecto de Node.js                               |

`drizzle-kit` queda afuera: suma `esbuild`, con su script de instalación, y `tsx`. Las migraciones son
SQL escrito a mano, en `packages/db/src/migraciones.ts`, y un test compara sus columnas con el esquema.

El driver de Drizzle importa `better-sqlite3`, que no está instalado: se resuelve con un alias al
paquete cifrado en `electron.vite.config.ts` y `vitest.config.ts`. Así nunca puede cargarse por error
una variante sin cifrado.

## Script de instalación (corregido el 2026-11-25)

Esta ADR decía que el paquete «no declara script de instalación». Es cierto solo a medias:

- El tarball del lockfile (integridad `sha512-UYabM82r…`, verificada) no tiene `preinstall`, `install` ni
  `postinstall`, pero sí `binding.gyp` y el código fuente para compilarse.
- Su `package.json` dice `"gypfile": false`, y npm 10.9 respeta eso: no agrega el `node-gyp rebuild`
  implícito ni marca `hasInstallScript`. El registro de npm tampoco lo marca.
- Otra versión de npm puede marcarlo igual (`"hasInstallScript": true` en el lockfile): pasó en una copia de
  trabajo, sin que se pudiera saber con qué versión. Esa línea no cambia nada:
  **con `ignore-scripts=true` no se ejecuta nada**, el paquete no está en la lista permitida, y se usa el
  binario de `prebuilds/`, verificado por su SHA-256 (ADR 007).

`security-tests/scripts-de-instalacion.test.ts` lo verifica: `ignore-scripts` es la configuración efectiva,
cada paquete con script o `binding.gyp` está revisado, la lista permitida es la consultada, y ningún
paquete con `binding.gyp` tiene salida de node-gyp (`build/`).

## Consecuencias

- **Tradeoff aceptado:** se confía en un binario publicado por un solo mantenedor. La procedencia indica
  cómo se generó, pero no reemplaza una revisión del código.
- **Pendiente para la semana 10:** compilar SQLCipher desde fuente, en CI, para los instaladores.
- **No se compila en ningún equipo:** con `ignore-scripts=true` no corre nada al instalar. El `.node` de cada plataforma es el del tarball, y su SHA-256 está en
  `scripts/nativos-hashes.json`, revisado: el CI, el build y la app lo comparan ([ADR 007](007-integridad-modulos-nativos.md)).
  Un comentario viejo en `scripts/allowed-install-scripts.mjs` hablaba de «compilación para Electron»; se
  corrigió el 2026-11-07.
- Al actualizar el paquete hay que volver a correr TS-02 en Electron, revisar esta ADR y registrar los
  hashes nuevos después de revisarlos (ADR 007).

## Bóvedas de formatos anteriores (agregado el 2026-11-26)

**Regla:** toda actualización de `better-sqlite3-multiple-ciphers` tiene que abrir las bóvedas creadas
con las versiones anteriores. `apps/desktop/src/main/boveda/formatos-anteriores.test.ts` lo verifica,
en Node y dentro de Electron (`npm run test:crypto:electron`), con cada fixture de `boveda/fixtures/`:

- `base-clave-cruda/`: una base abierta como la abre la app (`cipher='sqlcipher'`, `legacy=4`, clave
  cruda `x'…'`), migrada y con una configuración conocida. La clave sale del SHA-256 de una frase
  inventada.
- `boveda-completa/`: una bóveda creada por `ServicioBoveda` con la contraseña inventada de los E2E.

El test abre una copia, lee la configuración, escribe y vuelve a abrir, y comprueba que con otra clave u
otra contraseña no abre. Los fixtures quedan para siempre: nunca se regeneran ni se borran. Antes de
actualizar, con la versión vieja instalada, se crea el de esa versión si no existe
(`QATLAS_GENERAR_FIXTURE_SQLCIPHER=1`, ver el test). El primero es `sqlcipher-13.0.3` (unos 400 KB).

## Actualización a 13.2.0 (2026-11-26)

- **Qué trae:** SQLite 3.53.4 → 3.54.1 y SQLite3 Multiple Ciphers 2.4.0 → 2.7.1. Sin scripts de
  instalación, con `"gypfile": false` y la misma dependencia (`node-addon-api` ^8). Procedencia SLSA y
  firmas del registro.
- **Parámetros del cifrado:** iguales. Las constantes de SQLCipher del amalgamado son idénticas (formato 4,
  256 000 iteraciones de KDF, 2 del KDF del HMAC, página de 4096, SHA-512, máscara de sal 0x3a), y
  `legacy=4` las fija.
- **Cambios del cifrador:** el HMAC se compara en tiempo constante y antes de descifrar; un error al poner
  la clave ya no deja la base sin cifrar en silencio (2.7.0). Para bases SQLCipher, `legacy != 0` pasa a
  ser obligatorio: ya lo usamos. La clave cruda `x'…'` de 64 hexadecimales sigue entrando por la misma
  rama; las formas nuevas `raw:hex:` y `raw:bin:` no se usan. Se quitó el modo WAL «legacy» y cambió
  `rekey`: no usamos ninguno de los dos. La clave se pone antes de `temp_store`, como pide 2.7.0.
- **Binarios:** los 8 son nuevos, todos con SQLite 3.54.1 (fuente del 2026-10-16) y Multiple Ciphers
  2.7.1. Crecen entre 70 y 112 KB, salvo `darwin-arm64`, que crece 336 bytes con la misma fuente: no es
  una plataforma soportada (ADR 005), queda anotado. Registrados en `scripts/nativos-hashes.json`.
- **Verificación:** las bóvedas de 13.0.3 abren con 13.2.0 en Node y en Electron; TS-02, TS-09 y TS-10
  pasan.

## Semana 10 (2026-12-21)

- El instalador lleva por ahora el `.node` precompilado del tarball, verificado contra el registro, fuera del
  asar (`asarUnpack` solo para los `.node`) y vuelto a verificar sobre el paquete armado
  ([ADR 051](051-instalador-de-windows.md)).
- **Compilar desde fuente sigue pendiente:** espera la medición de reproducibilidad en el CI (D4). Las imágenes
  de los runners quedan fijas para que el compilador no cambie sin aviso.

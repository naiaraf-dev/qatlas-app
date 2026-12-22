# 007 — Integridad de los módulos nativos: un registro revisado

- **Estado:** aceptada (revisada el 2026-11-07: el hash sale de un registro revisado, no del disco)
- **Fecha:** 2026-10-30

## Contexto

Un `.node` no se puede cargar desde dentro del asar: va desempaquetado (`asarUnpack`). La documentación
de Electron no dice que su validación de integridad cubra esos archivos, así que se asume que no. Un
módulo manipulado corre dentro del proceso principal y ve la contraseña y las claves (amenaza A-21).

Los dos paquetes nativos, `argon2` y `better-sqlite3-multiple-ciphers`, traen sus binarios precompilados
en `prebuilds/`, para varias plataformas. Ninguno se compila al instalar: `argon2` declara
`install: node-gyp-build` y `better-sqlite3-multiple-ciphers` trae `binding.gyp` (con `"gypfile": false`),
pero `ignore-scripts=true` bloquea los dos y ninguno está en la lista permitida (ADR 005 y 006).

## Qué garantizaba antes, y el hueco

Hasta el 2026-11-06, el build calculaba el SHA-256 de los `.node` **que encontraba en `node_modules`** y lo
dejaba en el bundle, y la app lo comparaba al iniciar. Eso detectaba un cambio **después** del build. No
había ningún hash revisado en el repo: un binario nuevo que llegaba con una actualización se aceptaba
solo. Lo único que fijaba su contenido era la integridad del tarball en `package-lock.json`, y Dependabot
la actualiza sola.

Lo mostró el PR de Dependabot de `argon2` 0.45.1 → 0.45.2: el CI pasó aunque el `.node` de Windows x64
cambió. Además, el CI corre en Linux y solo miraba el binario de Linux, que esta vez no había cambiado.

## Decisión

1. **Un registro revisado:** `scripts/nativos-hashes.json` guarda el SHA-256 de cada `.node` de cada
   plataforma que traen los paquetes, por versión. Se registra a mano, después de revisar la versión
   (`node scripts/verificar-nativos.mjs --calcular` imprime los hashes de lo instalado), y el commit
   dice qué se revisó.
2. **El CI y `npm run check`** corren `npm run nativos:verificar`: todo lo instalado, de todas las
   plataformas, tiene que coincidir con el registro. Falla con una versión sin registrar, un binario de
   más, uno registrado que falta o un hash distinto. Así, el CI de Linux también ve un cambio en el
   binario de Windows, y un PR que cambia un binario falla hasta que alguien lo revisa y lo registra.
3. **El CI verifica las firmas de npm** (`npm audit signatures`): la firma del registro y la procedencia
   de cada paquete instalado.
4. **El build** (`electron.vite.config.ts`) usa `manifiestoRegistrado`: verifica lo mismo que el script, y
   falla si algo no coincide o si su plataforma no tiene binarios registrados. Lo que deja en el bundle
   es el **valor registrado**, no el calculado del disco.
5. **Al iniciar**, `verificarNativos` compara cada archivo con ese valor **antes de cargarlo**. Por eso
   `boveda/servicio` se importa de forma dinámica, y un test comprueba que `index.ts` solo tenga un import
   de tipos de él. Si un archivo falta o no coincide, o el manifiesto está vacío, QAtlas muestra un error
   y sale sin ejecutar nada.

Los mensajes del script y del build no llevan rutas: el log del CI es público.

## Qué garantiza ahora

- Un binario nativo entra a la app solo si su hash fue revisado y registrado en el repo.
- El cambio de un binario en una actualización, en cualquier plataforma, frena el CI hasta revisarlo.
- La app instalada desde un build de CI no carga un `.node` distinto del registrado.

## Qué queda para la semana 10

- **Firma y fuses.** El manifiesto está protegido solo si el asar está validado (fuses activos) y el
  ejecutable firmado. Hasta entonces, quien puede modificar los archivos de la app instalada también puede
  modificar el manifiesto: se detectan la corrupción y las manipulaciones parciales.
- **`asarUnpack` y la verificación sobre el binario final**, cuando se elija el empaquetador
  ([ADR 001](001-electron-vite.md)). `rutaFueraDelAsar` ya resuelve esas rutas.
- **Compilar SQLCipher desde fuente** para los instaladores (ADR 006). Ese binario se registra igual.

## Tradeoffs

- **Revisar es humano.** El registro no dice si un binario es bueno, sino que alguien lo revisó. La
  revisión compara el binario con el anterior, mira qué cambió en el paquete y su procedencia.
- **Ventana entre verificar y cargar:** alguien podría cambiar el archivo en ese instante. Quien puede
  hacerlo ya tiene control del equipo, que está fuera del alcance (3.1).
- **Costo:** leer y calcular el hash de pocos archivos al iniciar, y de todos los de `prebuilds/` en el
  CI y en el build.

## Verificación

- `security-tests/nativos-registro.test.ts`: sobre una copia de los paquetes, un byte cambiado en un
  `.node` hace fallar el script (por línea de comandos), el build (`manifiestoRegistrado`) y la app
  (contra el valor registrado). El binario de otra plataforma también se detecta, igual que una versión
  sin registrar, un binario de más y uno que falta. Al restaurar, todo vuelve a pasar.
- `security-tests/nativos-integridad.test.ts`: binario modificado, faltante, paquete inexistente,
  manifiesto vacío y orden de carga.
- El E2E confirma que la app arranca con los binarios reales.

## Revisiones registradas

- **2026-11-26, `better-sqlite3-multiple-ciphers` 13.0.3 → 13.2.0.** Los 8 binarios de 13.0.3 coincidían
  con el registro. Los de 13.2.0 se revisaron antes de registrarlos: el tarball coincide con la integridad
  del lockfile, tiene procedencia SLSA, y cada `.node` contiene la versión de SQLite y de Multiple Ciphers
  que anuncia la versión. El detalle, en la [ADR 006](006-sqlcipher-prebuild.md). Se reemplazó la entrada
  de 13.0.3: el registro solo guarda la versión instalada.

## Semana 10 (2026-12-21)

- **Fuses y asar:** la validación de integridad del asar y la carga solo desde el asar están encendidas, y
  `asarUnpack` saca solo los `.node`. `construir-instalador.mjs` verifica las fuses y el contenido del paquete
  (`contenido-del-paquete.test.ts`) sobre el binario final; el job de Windows, sobre lo instalado.
- **Firma:** sigue sin certificado (D15). Hasta tenerla, quien puede escribir en Program Files puede cambiar
  el ejecutable: lo acota la instalación para toda la máquina, que pide administrador.
- **Compilar desde fuente:** pendiente de la medición de D4 ([ADR 051](051-instalador-de-windows.md)).

## D3 y D4: compilados desde el tarball, con una receta reproducible (2026-12-22)

**Medido** (dos mediciones en el CI, cada copia en su propio runner): argon2 y SQLCipher salen idénticos en Linux
siempre, y SQLCipher en Windows con `/Brepro` y `/PDBALTPATH` (sin ellas, la ruta de compilación queda dentro).
argon2 en Windows es determinista (dos compilaciones en la misma carpeta dan lo mismo) pero **depende de la
ruta**: en otra carpeta da otro binario; en la misma, el mismo en cualquier runner. Las herramientas eran
idénticas en los dos runners (MSVC 19.44.35230, gcc 15.2.0).

**Decisión (D4 a, los cuatro casos):** el hash de cada compilado se registra en `scripts/nativos-compilados.json`,
revisado por la autora, y el CI exige que dos runners distintos lleguen a ese mismo hash antes de que el
instalador use el binario (`.github/workflows/nativos.yml`).

**La receta** (`scripts/compilar-nativos.mjs`), que cualquiera puede repetir para llegar al mismo hash:

- **Carpeta fija y corta, fuera del checkout:** `C:\qb` en Windows y `/tmp/qb` en Linux. No depende de cómo
  GitHub arma sus carpetas ni del nombre del repo. Adentro: `<paquete>/` (el tarball sin `package/` ni
  `prebuilds/`), `node_modules/node-addon-api/` y `node-gyp/<versión de Node>/` (los headers). La carpeta no
  puede existir antes.
- **Fuentes:** el tarball de cada paquete y el de node-addon-api, del lockfile y verificados con su
  `integrity`. **Headers de Node** 22.24.0 y `win-x64/node.lib`, de nodejs.org con su SHA-256 registrado
  (coincide con el `SHASUMS256.txt` publicado), puestos donde node-gyp los busca: node-gyp no descarga nada.
  **Firma verificada una vez (2026-12-22)** con una fuente independiente de nodejs.org: el `SHASUMS256.txt` de
  la 22.24.0 (y su `.sig`) se verificó con el keyring `gpg-only-active-keys/pubring.kbx` del repositorio
  `nodejs/release-keys` en GitHub (commit `47a8f4e30fa1951b69510aa070a3e2d70b80307b`). Firma válida de la clave EdDSA de
  Antoine du Hamel, releaser de Node.js, huella `5BE8 A3F6 C8A5 C01D 106C 0AD8 20B1 A390 B168 D356`, que figura
  en el `keys.list` y el README de ese repositorio. Los dos hashes registrados son los de ese archivo firmado.
  Al cambiar de versión de Node, se repite: la firma, la clave y su huella van acá.
- **Compilación:** el node-gyp de npm, `rebuild --release --target=22.24.0 -- -Dforce_build=1`. Windows:
  `CL=/Brepro` y `_LINK_=/Brepro /PDBALTPATH:%_PDB%`; Linux: `-ffile-prefix-map=<carpeta>=.`.
- Solo va el `.node` que carga la app: `test_extension.node` de SQLCipher no.

**argon2 en Windows: qué condición importa para reproducirlo (2026-12-22).** El hash registrado
(`144ede9c…`) salió en `C:\qb\argon2` en los dos runners de `nativos.yml`, y es el mismo que dio la copia b
de la primera medición, en otra carpeta y otra unidad. Entre las dos mediciones y la receta, argon2 se compiló
en diez carpetas y salieron solo cuatro binarios (las carpetas, relativas al checkout de la medición, que
estaba en la unidad `D:` del runner):

- `f1acd6c1…`: `.artefactos\medir\a\base`, y `qatlasmarcacopiaa\base` y `\reproducible` (segunda medición).
- `07edbd5b…`: `.artefactos\medir\a\reproducible`, `qatlasmarcaotracopiamaslargab\base` y
  `qatlasrutafijacomun` (la ruta fija, en los dos runners).
- `144ede9c…`: `.artefactos\medir\otra-carpeta-mas-larga-b\base` y `\reproducible`, y `C:\qb\argon2` (la receta).
- `6b0c6ff5…`: `qatlasmarcaotracopiamaslargab\reproducible`.

Qué se descartó, con esos datos:

- **No es la unidad:** la copia a de la primera medición estaba en la misma unidad que la b y dio otro
  binario; `C:\qb` está en otra unidad y dio el mismo que la b.
- **No son las opciones:** argon2 ya trae `/Brepro` en su `binding.gyp`; en la misma carpeta, con y sin las
  opciones de la receta, sale lo mismo (`qatlasmarcacopiaa`).
- **No es el largo de la ruta** (de la carpeta ni del `argon2.cpp`), ni el largo módulo n, de 2 a 64.
- **No es la ruta relativa a node-addon-api** (argon2 la incluye con una ruta relativa): `07edbd5b…` sale a 5 y a
  6 niveles, y `144ede9c…` a 1 y a 6. **Ni la carpeta de los headers:** `144ede9c…` sale con las dos que se usaron.

Lo comprobado: en una misma carpeta da siempre lo mismo (recompilado de cero y en dos runners), y la ruta no
queda escrita. Las diferencias entre binarios son pocas: 2 a 13 bytes en `.text` y unos 70 en `.rdata`, sin
texto legible. Los `.obj` también cambian con la carpeta.

**Hipótesis, sin comprobar:** algo derivado de la ruta, como el nombre que MSVC le da al namespace anónimo
de `argon2.cpp`, cambia el orden en que el enlazador acomoda funciones. Eso da pocos resultados posibles, y dos
rutas distintas pueden caer en el mismo: la coincidencia con la copia b sería eso, no una condición compartida.

**Para reproducir el hash, la condición es la receta completa:** la carpeta `C:\qb` con `argon2`,
`node_modules\node-addon-api` y `node-gyp\22.24.0` adentro, como las arma `compilar-nativos.mjs`. Otra carpeta
puede dar otro binario, aunque sea correcto.

**Cómo llegan al instalador:** en `build/Release` de cada paquete, con el manifiesto de la app armado desde este
registro (`QATLAS_NATIVOS=compilados`); el detalle está en la ADR 051. En desarrollo y en los E2E se siguen
usando los precompilados de `prebuilds/`, verificados contra `nativos-hashes.json`, y un `.node` en `build/`
hace fallar `verificar-nativos`.

**Costo aceptado:** el hash depende del compilador. Un parche de MSVC en `windows-2022` o de gcc en
`ubuntu-26.04` hace fallar la comparación con «cambió el compilador: X → Y» hasta que la autora revise y
registre los hashes nuevos. Nunca se registra un hash que no salió igual en dos runners.

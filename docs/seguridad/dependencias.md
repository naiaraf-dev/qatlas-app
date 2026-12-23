# Alertas de dependencias

Decisiones sobre alertas de seguridad de dependencias: qué se hizo, por qué y cuándo revisarlo.

`npm run audit:deps` corre `npm audit --audit-level=high` en el job de calidad del CI: falla con una alerta
alta o crítica. Las moderadas y bajas no lo frenan; se revisan acá.

## Regla: paquetes nativos nuevos esperan 30 días

Un paquete nuevo con binarios nativos (`.node`, ejecutables o bibliotecas compiladas) entra recién cuando
tiene **al menos 30 días desde su publicación** en el registro, aunque sea opcional o solo de desarrollo y
llegue como dependencia de otra. Así hay tiempo para que se detecte una versión maliciosa o retirada. La
excepción es una urgencia de seguridad: se documenta acá con el motivo.

Si una actualización trae un paquete así, esa actualización espera. Se revisa el lockfile
(`npm ls <paquete>` y `npm view <paquete> time.created`) antes de aceptarla.

**Control en el CI** (`npm run nativos:nuevos`, `scripts/nativos-nuevos.mjs`, desde el 2026-12-06):

- **Qué cuenta como nativo:** una entrada del lockfile con `os`, `cpu` o `hasInstallScript`, o un paquete
  instalado que trae `.node`, `.exe`, `.dll`, `.so`, `.dylib` o `binding.gyp`. El lockfile es igual en todas
  las plataformas: un binario solo de Windows se ve aunque el CI corra en Linux, donde no se instala. Por
  eso el PR #45 (Vite 8.4.1 con `napi-windows-process-start-time`) quedaba en verde: `nativos:verificar`
  solo mira lo instalado.
- **Registro:** cada nativo tiene que estar en `scripts/nativos-revisados.json`. Solo la autora agrega,
  modifica o saca entradas. Cada una lleva, y el control falla si falta alguno o contradice al lockfile:
  - `porQueNativo`: `os-cpu`, `script-de-instalacion`, `binario-incluido` o `binario-descargado`;
  - `traidoPor`: la cadena de `npm ls`, desde un workspace;
  - `alcance`: `app` (va en la app empaquetada o es su runtime), `build` (arma el bundle) o `desarrollo`;
  - `scriptDeInstalacion`: `corre` (solo los de `scripts/allowed-install-scripts.mjs`: electron),
    `no-corre` o `no-tiene`;
  - `repositorio`, `procedencia` (`con-atestacion` o `sin-atestacion`, según `dist.attestations` de la
    versión en npm), `revisado` y `motivo`.
- **Resumen en el PR:** el paso «Cambios en el registro de nativos» escribe en el resumen del job qué
  entradas se agregaron, sacaron o modificaron, con un aviso por cada una. La plantilla del PR pide
  revisar cada entrada nueva.
- **Fecha:** sale del registro público de npm, por HTTPS (`https://registry.npmjs.org/<paquete>`, campo
  `time.created`, la creación del paquete). Tiene que ser de hace 30 días o más. Una versión nueva de un
  paquete ya revisado no espera: la regla es para paquetes nuevos.
- **Falla cerrado:** si el registro no responde, responde un error, no trae `time.created`, la fecha no es
  válida o está en el futuro, o el paquete viene de otro registro, el control falla con «no se puede
  comprobar la regla». No hay modo de saltearlo.
- **Excepción:** por urgencia de seguridad, el campo `excepcion` de su entrada, con el motivo, y la nota
  acá.

- **Atestación:** si la entrada dice `con-atestacion`, la versión del lockfile la tiene que tener en npm
  (`dist.attestations`, procedencia SLSA), en la misma consulta de la fecha. Una versión publicada sin ella
  falla; sin respuesta, también. La firma la verifica `npm audit signatures`. Los `sin-atestacion` hoy son
  electron, los 11 de Lightning CSS, fsevents y tesseract.js.

## Regla: una versión mayor recién publicada espera 7 días

Una versión mayor nueva de **cualquier** dependencia, nativa o no, directa o transitiva (también un
`override`), entra recién cuando tiene **al menos 7 días desde su publicación**. Se elige la versión más
vieja de esa mayor que resuelva lo que hace falta, no la última. La excepción es una urgencia de seguridad
justificada: se documenta acá con el motivo. Vale además de la regla de 30 días de los nativos, que sigue
siendo la más estricta.

Se revisa a mano (`npm view <paquete> time --json`) con la skill `revision-dependencias`. Primer caso: el
`override` de `tar` a la 8 (semana 10), que esperó a la 8.0.2 en vez de usar la 8.1.4 del mismo día.

## Hashes de los binarios de build y de instalación (ADR 007)

Además de argon2 y SQLCipher, que van en la app, `scripts/nativos-hashes.json` registra binarios que se
ejecutan en el equipo de desarrollo o en el CI. Solo para **win32-x64** y **linux-x64 con glibc**: en otro
destino (también Linux con musl) la verificación falla cerrada.

- **Instalación:** `@electron-internal/extract-zip` (`index.win32-x64-msvc.node` e
  `index.linux-x64-gnu.node`). Lo usa el install.js de Electron. `setup:native` lo verifica antes de correr
  cualquier script permitido; si no coincide, no corre ninguno. Revisado el 2026-12-06: su atestación SLSA
  dice repositorio `github.com/electron/extract-zip` (de la organización electron, no es un fork), workflow
  `.github/workflows/release.yml` en `main` y commit `d0e50f90da2a89aba3db23c3fbff038a7586d197`; el
  digest es el `integrity` del lockfile, y electron 45.6.1 lo declara en sus dependencias (sigue igual con 45.8.2).
- **Build:** `@rolldown/binding-*`, `@tailwindcss/oxide-*` y `lightningcss-*` de esos dos destinos. Los
  verifican `nativos:verificar` (CI y `check`, antes de lint y tests) y el build de apps/desktop, antes de
  cargar Vite.
- **Cómo se registran:** del tarball del registro de npm, verificado con el `integrity` del lockfile y
  leído en memoria (el de Linux no se instala en Windows), y comparado con lo instalado cuando se puede.
  Una actualización sin hash registrado falla: los hashes nuevos los registra la autora, después de
  revisarlos.

La suite de seguridad (`security-tests/nativos-nuevos.test.ts`) comprueba el registro sin red y la regla
de las fechas con la consulta simulada, con el caso del #45 como control.

## cross-spawn < 7.1.1: inyección de comandos y argumentos en Windows (crítica)

- **Estado:** resuelta el 2026-12-06, sin `overrides`. Avisos: GHSA-ghv9-86vm-4v8m (archivos `.bat` y
  `.cmd`), GHSA-m6qr-m48x-3xhh (barras invertidas antes de una comilla) y GHSA-w3gc-668g-rf8f (un comando
  que no es un nombre de programa ni una ruta simple). Todos atacan el camino por `cmd.exe` en Windows.
- **Por dónde llega:** dos caminos, los dos con `cross-spawn` 7.0.6.
  - `eslint` 10.15.0, solo de desarrollo.
  - `argon2` 0.45.2 → `cross-env` 10.1.0, que es dependencia de producción de argon2:
    `npm ls cross-spawn --omit=dev` lo muestra.
- **Por qué no nos afectaba:**
  - **argon2** usa `cross-env` solo en su script `install`, que nunca corre: `ignore-scripts=true`, y argon2
    no está en la lista permitida. Su código (`argon2.cjs`) solo carga `@phc/format` y `node-gyp-build`, y el
    binario es el precompilado, verificado por hash (ADR 007). El build de la app no incluye `cross-spawn`.
  - **eslint** lo llama solo con `--init`, `--mcp`, `--inspect-config` y `--env-info`, con argumentos fijos
    (`npm`, `npx` y versiones). Ningún script nuestro ni el CI usa esas opciones.
  - Ningún script del repo usa `cross-spawn` ni `cross-env`. Nada le llega desde rutas, nombres de archivo
    ni texto de un sitio probado.
- **Qué se hizo:** `npm update cross-spawn minimatch` con el npm fijado (10.9.3), dentro de los rangos que
  ya piden los padres (`cross-env` y `eslint` piden ^7.0.6): queda `cross-spawn` 7.1.2. No hacía falta
  subir un padre: ninguna versión nueva exige un mínimo más alto. El lockfile cambia solo en esos dos
  paquetes, sin paquetes que entren o salgan ni cambios de `hasInstallScript`. El diff del código de 7.0.6
  a 7.1.2 es el de los avisos: escapado propio para archivos batch, `%` neutralizado, rechazo de saltos de
  línea y comillas según las reglas de Microsoft. Es un paquete JavaScript, sin binario: no aplica la
  espera de 30 días.
- **Semana 10:** al armar el instalador, revisar que `cross-env` y `cross-spawn` no viajen con argon2. Si
  viajan, que sea en una versión corregida.

## minimatch 11.0.6 a 11.0.9: claves de prototipo en la caché de patrones (baja)

- **Estado:** resuelta el 2026-12-06, sin `overrides`. Aviso GHSA-3924-r96c-gp9w: una clave como
  `__proto__` esquiva el peso de la caché compartida de patrones.
- **Por dónde llega:** `eslint` 10.15.0, `@eslint/config-array` 0.23.6 y `typescript-eslint` 8.74.0. Solo
  desarrollo: `npm ls minimatch --omit=dev` da vacío.
- **Por qué no nos afectaba:** los patrones son los de `eslint.config.js` y los que arma typescript-eslint,
  escritos en el repo; ninguno viene de afuera.
- **Qué se hizo:** la misma actualización, dentro de los rangos (^11.0.5 y ^11.0.1): queda `minimatch`
  11.0.10. Sus dependencias no cambian (`brace-expansion` y `@isaacs/nonrecursive-glob-match`, que ya
  estaban).

## electron-builder: `tar` y `plist` por `overrides` (altas, semana 10)

electron-builder 26.18.x (26.18.0, y la 26.18.1 desde el 2026-12-22; solo build, ADR 051) trae dos paquetes con avisos altos que `audit:deps` no deja
pasar. Ninguno corre al armar el instalador de Windows, pero el audit los cuenta igual: se fijan por
`overrides`, con el motivo en `//overrides` del `package.json` de la raíz.

- **`tar` 7.5.x → 8.0.2:** escapes por enlaces simbólicos al extraer, inyección en encabezados PAX y
  agotamiento de memoria, corregidos recién en la 8. electron-builder lo usa para extraer sus toolsets, y
  nosotros no se los dejamos bajar (las herramientas las extrae nuestro lector de tar). La 8.1.4 era del mismo
  día; se eligió la 8.0.2, la más vieja de la 8 con más de 7 días que corrige todo. **Sacarlo** cuando
  electron-builder pida `tar` 8.
- **`plist` 3.1.0 → 5.0.1:** solo lo usa la firma y el empaquetado de macOS, que no armamos. La 5.0.1 tiene
  atestación SLSA, se publicó el 2026-11-06 y es solo ESM: Node 22 la carga con `require` (comprobado:
  electron-builder y su empaquetador de macOS cargan, y `parse` y `build` funcionan). Cambia su
  dependencia a `@xmldom/xmldom` 0.9 y deja de traer `base64-js`. **Sacarlo** cuando electron-builder pida
  un `plist` sin el aviso.
- **Cómo se armó el lockfile:** desde el de la rama, con los `overrides` puestos antes de instalar
  electron-builder (npm 10 no reemplaza lo que ya está bloqueado). Ningún paquete que ya estaba cambia.

## Vite < 8.3.7: ejecución remota de código por el servidor de desarrollo (crítica)

- **Estado:** resuelta el 2026-12-22, con Vite 8.3.8. Aviso GHSA-p4f5-76q4-ffq7: el servidor de desarrollo
  (`vite`, `electron-vite dev` y el de Vitest) permite ejecutar código. La app no lo usa: solo el equipo de
  desarrollo y el CI.
- **Por qué 8.3.8 y no 8.4:** queda en la línea 8.3, sin `napi-windows-process-start-time` (ver abajo). Se
  publicó el 2026-11-11, con atestación SLSA: no fue una urgencia de las que saltean la regla de los 7 días.
- **rolldown 1.2.18 exacta, por `overrides`:** Vite 8.3.8 pide `~1.2.18`, y npm elegía la 1.2.19, que suma
  `@rolldown/binding-wasm32-wasi` (un binding WebAssembly opcional, un paquete nativo nuevo) y cinco paquetes
  más que lo acompañan, uno en beta (`@emnapi/core` 2.0.0-beta.2). La 1.2.18 cumple el rango, se publicó el
  2026-11-09 y tiene atestación. Los hashes de sus binarios de win32-x64 y linux-x64 los aprobó la autora,
  calculados del tarball verificado con su `integrity`. **Cuándo sacarlo:** cuando Vite o electron-vite pidan
  un rolldown fuera de `~1.2.18`; se revisa qué trae la versión nueva antes.
- **Cómo se armó el lockfile:** con el `override` desde el principio, npm 10 no reemplaza lo ya bloqueado (lo
  mismo que con `tar`). Se instaló Vite 8.3.8 sin `override`, y después se volvió a resolver solo rolldown con
  el `override` puesto. El resultado: solo cambian Vite, rolldown con sus bindings y `@oxc-project/types`.

## Vite 8.4.0: espera por `napi-windows-process-start-time` (2026-11-26)

- **Qué trae:** Vite 8.4.0 suma `napi-windows-process-start-time` 0.1.0 como `optionalDependency`: un
  binario nativo de Windows que su CLI usa para leer cuándo arrancó un proceso. Sin él, Vite usa PowerShell.
  Es solo de desarrollo y no va en la app.
- **Lo revisado:** sin script de instalación, licencia MIT, procedencia SLSA, mantenido por alguien del
  equipo de Vite.
- **Decisión:** se publicó el 2026-11-13. Por la regla de arriba, Vite y `@vitejs/plugin-react` quedan en
  8.3.5 y 6.2.1 hasta el 2026-12-13, o hasta que Dependabot traiga una versión más nueva y se revise de nuevo.
- **Revisado de nuevo (2026-12-06, PR de Dependabot #42):** Vite 8.4.1 sigue pidiendo
  `napi-windows-process-start-time` ^0.1.0, y no hay otra versión del binario. Vite 8.4.1 y
  `@vitejs/plugin-react` 6.3.1 esperan hasta el 2026-12-13. El resto del grupo se actualizó.
- **Revisado de nuevo (2026-12-22, PR de Dependabot #56):** `@vitejs/plugin-react` 6.3.1 entra (pide
  `vite ^8.0.0`, anda con la 8.3.8). **Vite 8.4.4 espera, por decisión de la autora:** no corrige ningún
  aviso (la 8.3.8 no tiene) y trae rolldown ~1.5.0 (habría que sacar el override de 1.2.18, con hashes nuevos
  y el binding WebAssembly) y `napi-windows-process-start-time` 0.1.0 (dos `.node` de Windows, creado el
  2026-11-13: ya cumple los 30 días, pero sería una entrada nueva en `nativos-revisados.json`). Mientras siga
  afuera, Dependabot lo vuelve a proponer en el grupo.

## gifenc 1.0.3: codificador del GIF del README (solo desarrollo, semana 10b)

- **Para qué:** arma el GIF del README (D13) con los cuadros que se capturan en memoria en el CI
  (`scripts/recorrido-readme`). No va en la app ni en el instalador, así que no va en `THIRD_PARTY_NOTICES.md`.
- **Lo revisado (2026-12-23):** licencia MIT, sin dependencias, sin script de instalación (solo
  `prepublishOnly`, que npm no corre al instalar) y sin binarios. Pesa unos 170 KB. El tarball coincide con el
  `integrity` del lockfile. Se leyó `dist/gifenc.js` (el que carga Node) y `dist/gifenc.esm.js`: no usan
  `require`, red, archivos, procesos, `eval` ni `Function`. Del GIF solo escriben el control gráfico, los
  descriptores de imagen y la extensión NETSCAPE2.0 (el bucle): ningún comentario ni otro metadato.
- **Límites:** la 1.0.3 se publicó el 2021-03-07 y el paquete no tiene versiones nuevas desde 2022, como
  jpeg-js. Tiene la firma del registro, pero no atestación de procedencia (es anterior a las atestaciones de
  npm). Lo que sale del GIF lo controlan `privacidad-repo.test.ts` (bloques y bytes) y el OCR de cada cuadro.
- **Alternativa si hace falta reemplazarlo:** un codificador propio (LZW y paleta fija), sin dependencias.

## cross-spawn empaquetado dentro de playwright-core (sin alerta de npm audit)

- **Qué es:** `playwright-core` lleva su propia copia de `cross-spawn` dentro de `lib/utilsBundle.js`.
  npm audit no la ve, porque no figura en el lockfile. En 1.65.1 era la 7.0.6; en 1.65.2 es la 7.1.0, que
  corrige GHSA-ghv9-86vm-4v8m y GHSA-m6qr-m48x-3xhh pero sigue dentro de GHSA-w3gc-668g-rf8f (< 7.1.1).
  **En 1.66.1 es la 7.1.2** (2026-12-22): queda fuera de los tres avisos.
- **Por qué no nos afecta:** el bundle no la exporta. Solo la usa el cliente stdio del SDK de MCP que
  Playwright trae para su servidor MCP. El runner y la app lanzan el navegador con `launch` y nunca usan MCP.
  Ningún argumento de afuera llega a esa copia.
- **Cuándo revisarlo:** con cada actualización de Playwright (`grep cross-spawn@` en
  `lib/utilsBundle.js.LICENSE`). Si una versión empieza a usarlo para lanzar el navegador, o la copia sigue
  vulnerable cuando se empaquete la app (semana 10), se vuelve a evaluar.

## minimatch < 11.0.1: denegación de servicio por amplificación de `globParts` (moderada)

- **Estado:** resuelta el 2026-11-26. `eslint` 10.15.0 pide `minimatch` ^11.0.5 (lo cita por la
  CVE-2026-118764) y `typescript-eslint` 8.74.0, ^11.0.1. Se sacó el `overrides` y su comentario: queda
  `minimatch` 11.0.9 en todo el árbol, y `npm audit` no reporta nada.
- **Fecha:** 2026-11-07.
- **Por dónde llega:** `eslint` 10.14.0 (y `@eslint/config-array`) y `typescript-eslint` 8.72.1, que piden
  `minimatch` ^10. Solo dependencias de desarrollo: `npm ls minimatch --omit=dev` da vacío, y el bundle
  de la app no la incluye.
- **Por qué no aplica en la práctica:** el ataque pide patrones controlados por un atacante. Acá los
  patrones son los de `eslint.config.js` y los que arma typescript-eslint, escritos en el repo.
- **Qué se hizo:** un `overrides` de npm a `minimatch` 11.0.1 en el `package.json` de la raíz, con un
  comentario (`//overrides`). Con el override, eslint revisa los mismos 150 archivos, con los mismos
  ignorados y sin errores, y `npm audit` no reporta nada. Suma una dependencia de desarrollo de minimatch
  11: `@isaacs/nonrecursive-glob-match`.
- **Cuándo sacarlo:** cuando `eslint` y `typescript-eslint` pidan `minimatch` 11. Si una versión nueva de
  eslint deja de funcionar con el override, no se fuerza: se saca y se vuelve a esta nota.

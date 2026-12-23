# Fase 2: lo que pasó de la fase 1

Lo que la fase 1 dejó para después, con el motivo. Cada punto tiene un **test** que lo reproduce (un `test.fail`
que avisa cuando deja de fallar, o un control que ya existe) o un **borrador de issue** para crear en GitHub. En
la interfaz, lo que todavía no existe se ve deshabilitado y con «Llega en: fase 2».

Lo que depende del tiempo o de la carga de la máquina no lleva `test.fail`: un test así pasaría o fallaría por
la máquina, no por el código.

## Seguridad del escaneo

### Autenticación básica en redirecciones

Si el origen base redirige a otro origen, Chromium le manda el `Authorization` que puso la ruta: la contraseña
llega a un sitio que no la debería ver. La básica está deshabilitada y visible (`ESTRATEGIAS_PENDIENTES` en
`@qatlas/shared`). ADR 025, amenaza E-29.

- **Test:** `e2e/basica-encabezado.e2e.ts`, con `test.fail`: reproduce la fuga. Cuando la solución la cierre, el
  test pasa y Playwright lo marca como error hasta sacarle el `test.fail`.

### El socket UDP de WebRTC

Mientras una página probada usa WebRTC, el navegador de pruebas tiene un socket UDP sin conectar ligado a todas
las interfaces (`0.0.0.0` o `::`). No sale nada por él (`fugas-udp-tls.e2e.ts`), pero es superficie de entrada; la
regla de firewall del instalador la cierra en Windows. ADR 045, amenaza E-46.

- **Test:** `e2e/webrtc-sin-escucha.e2e.ts`, con `test.fail` en el caso del socket UDP (lo mira por PID).

### Semilla TOTP

La estrategia «TOTP automático» (especificación 6.2.1) guarda la semilla del segundo factor cifrada como un
secreto más y calcula el código en el momento del login.

- **Borrador de issue.**
  - _Título:_ Login con TOTP automático: semilla cifrada y código calculado en el proceso principal.
  - _Contexto:_ la semilla es un secreto de largo plazo, más valioso que una contraseña de prueba. Tiene que
    vivir como las credenciales (cifrado de campo, HMAC para comparar, nunca en la interfaz ni en la auditoría) y
    el código se calcula sin que la semilla llegue al runner.
  - _Criterio:_ TS-01 con la semilla como canario (no aparece en ningún archivo, log, evidencia ni exportación);
    TS-08 con el canal nuevo; el runner recibe solo el código de 6 dígitos; vector de prueba de RFC 6238 dentro
    de Electron.

### Confiar en el certificado de un sistema interno por su huella

Hoy el proxy rechaza cualquier certificado que no valide; un sistema interno con certificado propio no se puede
escanear.

- **Borrador de issue.**
  - _Título:_ Confiar en un certificado por su huella SHA-256 exacta, por proyecto.
  - _Contexto:_ una opción explícita del proyecto, auditada (solo ID y huella), que confía en ese certificado
    para ese host y nada más. Nunca «aceptar cualquier certificado».
  - _Criterio:_ con la huella correcta, el escaneo pasa; con otro certificado del mismo host, o con la misma huella
    en otro host, se bloquea y se registra; cambiar la huella queda en la auditoría y descarta las sesiones.

## Plataformas y navegadores

### Linux, con su network namespace

El código corre en Linux (el CI prueba todo ahí), pero no hay paquete. El sandbox de Chromium necesita que el
sistema permita user namespaces sin privilegios: en Ubuntu 24.04 o más nuevo, AppArmor los restringe, y el CI los
habilita con `sysctl kernel.apparmor_restrict_unprivileged_userns=0` (`.github/actions/preparar-e2e`). Un
instalador no puede hacer eso en el equipo del usuario sin relajar su seguridad: hace falta un perfil de AppArmor
propio para el binario. ADR 045 y 051.

- **Borrador de issue.**
  - _Título:_ Paquete de Linux con el sandbox de Chromium y un network namespace sin salida.
  - _Contexto:_ perfil de AppArmor para el navegador de pruebas en vez del `sysctl`; el runner dentro de un network
    namespace sin salida salvo el proxy, como segunda capa de la superficie de entrada (ADR 045) y prueba a nivel
    del sistema operativo de que no hay conexiones no autorizadas (ADR 016). El E2E del CI de Linux corre adentro
    de ese namespace.
  - _Criterio:_ el sandbox de Chromium activo sin tocar el `sysctl`; el E2E completo pasa dentro del namespace; un
    control que intenta salir sin el proxy falla; las pruebas del instalado (fuses, contenido, depuración) en
    Linux.

### macOS

- **Borrador de issue.**
  - _Título:_ Paquete de macOS (arm64 y x64), firmado y notarizado.
  - _Contexto:_ necesita certificado de Apple, argon2 y SQLCipher compilados desde el tarball con su receta y
    sus hashes (ADR 007), el Chromium de Playwright registrado por hash y una forma de cerrar la entrada del
    socket UDP sin firewall propio.
  - _Criterio:_ las pruebas del instalado en un runner de macOS; `test:crypto:electron` en verde; las bóvedas de
    formatos anteriores abren.

### Firefox y WebKit

- **Borrador de issue.**
  - _Título:_ Escaneo con Firefox y WebKit de Playwright.
  - _Contexto:_ cada navegador con su hash registrado (ADR 020), sus opciones de privacidad equivalentes a
    `opcionesChromium` (ADR 041) y la contención del proxy probada (TS-03, TS-04). La redacción de capturas y
    la grabación en memoria tienen que funcionar igual.
  - _Criterio:_ `contencion.e2e.ts`, `navegador-ruido.e2e.ts` y TS-01 en los tres navegadores.

## Interfaz

### Elegir otra ubicación para la carpeta de datos

CU-00, flujo 5a. Si la carpeta de datos parece sincronizada con la nube, la fase 1 avisa: la bóveda está cifrada,
pero se subiría a un servicio externo. Decidido en la semana 10.

- **Borrador de issue.**
  - _Título:_ Primer inicio: elegir otra ubicación para la carpeta de datos.
  - _Contexto:_ la ubicación elegida se guarda fuera de la bóveda, se valida (que no sea otra carpeta
    sincronizada, que se pueda escribir, que no sea de otro usuario) y la desinstalación (D6) la conoce.
  - _Criterio:_ `data-dir.test.ts` con los casos nuevos; una ubicación sincronizada se rechaza con su motivo; la
    desinstalación ofrece borrar la carpeta elegida.

## Cadena de suministro y CI

### OSV-Scanner

El Anexo B lo pide desde la fase 2. Hoy el CI corre `npm audit --audit-level=high` (`audit:deps`).

- **Borrador de issue.**
  - _Título:_ OSV-Scanner en el CI, sobre el lockfile.
  - _Contexto:_ la acción fijada por SHA y verificada en dos fuentes (skill `revision-dependencias`), sin red más
    allá de su base de datos. Un hallazgo alto o crítico sin justificar en `docs/seguridad/dependencias.md` frena
    el CI.
  - _Criterio:_ un control con un lockfile que trae una versión vulnerable conocida hace fallar el paso.

### Vite 8.4.4

Espera por decisión de la autora (`docs/seguridad/dependencias.md`, 2026-12-22): no corrige ningún aviso y trae
rolldown ~1.5.0 (sacar el override de 1.2.18, con hashes nuevos) y `napi-windows-process-start-time` 0.1.0 (dos
`.node` de Windows, una entrada nueva en `nativos-revisados.json`).

- **Borrador de issue.**
  - _Título:_ Actualizar Vite a 8.4.x.
  - _Criterio:_ la revisión de rolldown y de `napi-windows-process-start-time` con la skill
    `revision-dependencias`; sus hashes aprobados por la autora, uno por uno; el build y el instalador iguales.

### Los dos tests de criptografía lentos con la máquina cargada

`archivos.test.ts` («MiB pasan sin cargarse enteros en memoria», 1 GiB en local) y `aead.test.ts` («los nonces no
se repiten en 200 000 operaciones») tardan mucho cuando la máquina está cargada, y con la cobertura pueden pasar
su límite de tiempo. En la fase 1 se descartó separarlos en otro proyecto de Vitest y se pasaron a la derivación
rápida los tests que probaban lógica, no Argon2id. Depende de la carga: sin `test.fail`.

- **Borrador de issue.**
  - _Título:_ Tests de estrés de `packages/crypto` estables con la máquina cargada.
  - _Contexto:_ medir con la misma carga cuánto tardan y por qué (memoria, GC, la instrumentación de la
    cobertura); ninguna aserción ni límite se afloja.
  - _Criterio:_ cinco corridas seguidas de la cobertura con la máquina cargada, sin fallas; el reporte de
    `.artefactos/` muestra los tiempos.

### Reporte a npm: copias viejas en el CDN

`npm audit signatures` falló con `EMISSINGSIGNATUREKEY` porque el CDN del registro servía una copia de la respuesta
de atestaciones generada antes de que figurara la de publicación: `pkijs@3.4.3` (3 de 6 corridas en un día) y
`electron-publish@26.18.0` (resuelto subiendo a 26.18.1). La autora lo reportó a npm; sin respuesta por ahora.
ADR 044, con la regla de cuándo se puede relanzar el job.

- **Test:** el paso «Atestaciones recibidas» del CI (`scripts/diagnostico-atestaciones.mjs`) corre siempre
  después de las firmas y muestra qué llegó de cada paquete.
- **Pendiente:** anotar en la ADR 044 la respuesta de npm cuando llegue.

### Posible reporte a Playwright: `taskkill` con shell

Al cerrar un Chromium a la fuerza en Windows, `playwright-core` corre
``spawnSync(`taskkill /pid ${pid} /T /F`, { shell: true })``: lanza `cmd` y `taskkill` sin ruta, y Windows los
busca primero en la carpeta de trabajo. QAtlas lo cierra con cuatro capas (ADR 017); el reporte es para que
Playwright no dependa de la búsqueda por nombre.

- **Test:** el control de `security-tests/runner-busqueda-de-ejecutables.test.ts`: con las opciones de antes, el
  `cmd.exe` falso deja su marca.
- **Borrador del reporte (en inglés, lo manda la autora):**

  > **Windows: `killProcessTree` resolves `cmd` and `taskkill` by name, including from the current directory**
  >
  > In `killProcessTree`, Playwright runs ``spawnSync(`taskkill /pid ${pid} /T /F`, { shell: true })`` on Windows.
  > With `shell: true`, Node starts `process.env.ComSpec` (or `cmd.exe` looked up by name), and `cmd` then looks up
  > `taskkill` by name. Windows searches the current working directory before `PATH` unless
  > `NoDefaultCurrentDirectoryInExePath` is set. If the process that launched the browser has a working directory
  > a user or a tested site can write to (for example, a browser profile folder), a planted `cmd.exe` or
  > `taskkill.exe` there runs with the privileges of that process.
  >
  > Suggested fix: run `%SystemRoot%\System32\taskkill.exe` by absolute path, with `shell: false` and the arguments
  > as an array (`['/pid', String(pid), '/T', '/F']`), resolving `SystemRoot` once and validating it.
  >
  > We reproduced it with a harmless fake `cmd.exe` that only writes a marker file, placed in the working directory
  > of the process that launches Chromium, and forcing the kill path. We mitigate it on our side by setting the
  > working directory to a read-only folder, a fixed `ComSpec` and `PATH`, and `NoDefaultCurrentDirectoryInExePath`.

## Fase 3

### Aislamiento de los `.spec.ts` importados

Los `.spec.ts` importados son código de terceros: correrlos en el runner de hoy (un proceso aparte, sin claves,
con entorno cerrado) no alcanza. ADR 017.

- **Borrador de issue.**
  - _Título:_ Correr `.spec.ts` importados con aislamiento del sistema operativo.
  - _Contexto:_ AppContainer o un token restringido en Windows, namespaces y seccomp en Linux; sin acceso a la
    carpeta de datos, a la red salvo el proxy, ni a procesos.
  - _Criterio:_ un `.spec.ts` de prueba que intenta leer la carpeta de datos, abrir un socket propio y lanzar un
    proceso falla en los tres casos, y el intento queda registrado.

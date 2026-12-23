# 018 — Perfil del navegador en memoria, dentro de la carpeta de datos

- **Estado:** aceptada, como excepción aprobada
- **Fecha:** 2026-11-01

## Contexto

La sección 3.7 pedía una carpeta temporal cifrada o en memoria, y CLAUDE.md prohíbe escribir datos del usuario sin
cifrar. Chromium no ofrece una carpeta de perfil cifrada.

## Decisión

- **`launch` más `newContext`:** un contexto off-the-record, con cookies, almacenamiento y caché en memoria.
- **La carpeta del perfil va en la carpeta de datos** (`perfiles/<ejecución>`), no en el temporal del sistema. Se logra
  pasándole al runner `TEMP`, `TMP` y `TMPDIR` apuntando ahí.
- **El nombre es corto:** el comienzo del ID de la ejecución. En Linux y macOS, Chromium crea un socket Unix dentro de
  `TMPDIR`, y esa ruta no puede pasar de 107 bytes. Con una carpeta de datos más larga, la ejecución falla sin abrir nada,
  y el log dice por qué.
- **Se borra al terminar,** y al arrancar se borra cualquier carpeta de una ejecución cortada.
- **El orden del final (2026-11-07).** El runner cierra sus navegadores (el del escaneo y la ventana del asistido, si
  está abierta), espera a que terminen y sale. Recién entonces el proceso principal detiene el proxy y borra la
  carpeta, sin bloquearse. La ejecución **figura terminada recién después de ese borrado**, y la cola espera; lo
  registrado (conexiones y resumen) se guarda enseguida. Antes, figuraba terminada primero y el borrado venía
  después.
- **Si el runner no sale en 10 segundos, se lo corta.** Su Chromium termina al perder el pipe de control, y mientras
  tiene archivos abiertos, borrar falla en Windows: los reintentos esperan a que los suelte. En Linux un archivo
  abierto se puede borrar, así que en ese caso extremo un Chromium que se está cerrando podría escribir algo
  después del borrado; lo que quede, lo borra el próximo inicio.
- **Al bloquear**, la base se cierra en el momento: el estado se guarda enseguida (nadie lo ve hasta desbloquear) y
  la limpieza sigue igual.
- **La ventana del login asistido** (ADR 028) tiene un perfil persistente propio, para apagar el gestor de
  contraseñas: va dentro de la carpeta de la ejecución (`asistido-…`), así que lo alcanzan las mismas limpiezas.
- **Descargas bloqueadas.** El estado de sesión del login cifrado llega en la semana 6.

## Medido

Con una cookie persistente, `localStorage` y `sessionStorage` con un canario, el canario no apareció en ningún archivo
del perfil mientras el navegador corría. Lo verifica `e2e/contencion.e2e.ts`.

## Límites

- **Es una excepción:** el perfil no está cifrado. Lo que Chromium escriba en él por su cuenta, sin datos del sitio,
  queda en claro hasta terminar la ejecución.
- **El canario es un caso simple.** IndexedDB, caché de código o un archivo descargado por el sitio no están probados.
- **El sistema operativo** puede paginar la memoria de Chromium al disco. QAtlas no lo controla.
- Si la carpeta de datos estuviera sincronizada, el perfil también. El primer inicio ya avisa de eso.
- **Chromium puede dejar un `debug.log` junto a su ejecutable.** Pasa a veces cuando se lo cierra a la fuerza
  (`taskkill /T`) con la máquina cargada: un error de crashpad, sin datos del sitio en los casos vistos. Es un log fuera
  del perfil y cambia el hash del navegador. Sin `--enable-logging`, Chromium solo registra errores; no se puede
  asegurar que ninguno traiga una URL.
  - **En la app instalada no se puede escribir:** la carpeta del navegador está en la instalación, donde un usuario
    común no escribe (prueba «carpeta-protegida»). En desarrollo y en el CI, sí.
  - **`CHROME_LOG_FILE` no lo evita (comprobado el 2026-12-23):** con la variable apuntando al perfil, el archivo
    apareció igual junto al ejecutable. Se probó en el runner y se sacó.
  - **Esperar una página cargada antes del cierre tampoco (comprobado el 2026-12-23):** con la suite de tests como
    carga, apareció en 2 de 8 cierres con la espera y en 1 de 8 sin ella.
  - **De dónde sale (observado el 2026-12-23):** en 48 cierres forzados, dos dejaron vivo un proceso auxiliar de
    Chromium (`chrome.mojom.ProcessorMetrics`) nacido durante el `taskkill`, que no lo alcanza. Termina solo a los
    15 s, más o menos. Que sea él quien escribe el error (crashpad ya murió) es una suposición: coincide con el mensaje.
  - **El test que fuerza el `taskkill` usa una copia del navegador** en su carpeta temporal, con el hash registrado, y
    espera a poder borrarla. Si Chromium no sale de la copia, no lanza nada.
  - Lo que lo detecta es que la carpeta del navegador quede igual: si aparece algo, fallan los tests de abajo.

## Verificación

`e2e/contencion.e2e.ts` (canario) y `e2e/ejecuciones.e2e.ts` (dentro de la carpeta de datos, borrado al terminar, al
cancelar, al bloquear y al arrancar). La carpeta del navegador queda igual (`scripts/inventario-carpeta.mjs`, con su
control en `security-tests/inventario-carpeta.test.ts`): después de los `taskkill` de
`runner-busqueda-de-ejecutables.test.ts` y después de las ejecuciones de TS-01 (`e2e/ts-01-canario.e2e.ts`), que
además busca el canario en lo que haya cambiado ahí y cualquier log de Chromium en la carpeta de la prueba.

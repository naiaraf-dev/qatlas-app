# Checklist de seguridad de Electron

La [lista de seguridad de Electron](https://www.electronjs.org/docs/latest/tutorial/security), punto por
punto, con cómo la cumple QAtlas y qué test lo comprueba. Revisada al cerrar la fase 1 (semana 10).

Estados: **cumple** (con test), **cumple, sin test propio** (pendiente de test, abajo) y **no aplica**.

| #   | Punto                                           | Estado                  | Cómo                                                                                                                                                                                                                                         | Test                                                                                                                     |
| --- | ----------------------------------------------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| 1   | Solo contenido seguro                           | cumple                  | La interfaz sale solo de `app://`; la red de la interfaz se deniega por defecto (CSP y `onBeforeRequest`). Los sitios probados van en el navegador de pruebas, aparte.                                                                       | TS-03 (`ts-03-network-ui.test.ts`), TS-07 (CSP, sin recursos remotos), smoke («la prueba de contención…»)                |
| 2   | Sin Node en los renderers                       | cumple                  | `SECURE_WEB_PREFERENCES`: `nodeIntegration` y `nodeIntegrationInWorker` en `false`.                                                                                                                                                          | TS-07 («toda ventana se crea con SECURE_WEB_PREFERENCES», «ningún archivo habilita Node…»), smoke («sin acceso a Node»)  |
| 3   | Aislamiento de contexto                         | cumple                  | `contextIsolation: true`; el preload expone solo funciones específicas.                                                                                                                                                                      | TS-07 (preferencias y preload)                                                                                           |
| 4   | Sandbox de procesos                             | cumple                  | `sandbox: true` en cada ventana y `app.enableSandbox()` global.                                                                                                                                                                              | TS-07 («el sandbox se fuerza globalmente»)                                                                               |
| 5   | `setPermissionRequestHandler`                   | cumple, sin test propio | Toda solicitud y consulta de permiso se niega (`hardening.ts`: pedido, chequeo y dispositivos).                                                                                                                                              | Pendiente: un E2E que pida un permiso y lo vea negado.                                                                   |
| 6   | No desactivar `webSecurity`                     | cumple                  | Nunca se toca; está prohibido en todo el código.                                                                                                                                                                                             | TS-07 («ningún archivo… desactiva…»)                                                                                     |
| 7   | Content Security Policy                         | cumple                  | `default-src 'none'`, sin `unsafe-inline` ni `eval`, sin `data:` ni `blob:`, en cada respuesta de `app://`.                                                                                                                                  | TS-07 (CSP de producción), E2E de componentes (ninguna violación, con control positivo)                                  |
| 8   | No `allowRunningInsecureContent`                | cumple                  | `false` en las preferencias; prohibido en todo el código.                                                                                                                                                                                    | TS-07                                                                                                                    |
| 9   | No `experimentalFeatures`                       | cumple                  | `false` en `SECURE_WEB_PREFERENCES`, con su valor exigido.                                                                                                                                                                                   | TS-07 (las ventanas usan esas preferencias)                                                                              |
| 10  | No `enableBlinkFeatures`                        | cumple                  | No se usa. Al revés: `disableBlinkFeatures: 'Auxclick'`.                                                                                                                                                                                     | Electronegativity (`docs/seguridad/electronegativity.md`)                                                                |
| 11  | `<webview>`: sin `allowpopups`                  | no aplica               | No hay `<webview>`: `webviewTag: false` y `will-attach-webview` se cancela.                                                                                                                                                                  | TS-07 (`webviewTag` prohibido)                                                                                           |
| 12  | `<webview>`: verificar opciones                 | no aplica               | Igual que el 11.                                                                                                                                                                                                                             | TS-07                                                                                                                    |
| 13  | Limitar la navegación                           | cumple, sin test propio | `will-navigate` y `will-redirect` se cancelan fuera del origen de la app; la decisión es `makeSenderCheck`, la misma del IPC.                                                                                                                | La decisión: TS-08 (origen exacto). Pendiente: un E2E que intente navegar afuera.                                        |
| 14  | Limitar ventanas nuevas                         | cumple                  | `setWindowOpenHandler` siempre niega.                                                                                                                                                                                                        | Smoke («la app no muestra ventanas nuevas…»)                                                                             |
| 15  | `shell.openExternal` con contenido no confiable | cumple                  | No se usa. Abrir links externos llega con un canal propio, solo HTTPS y con confirmación (3.6).                                                                                                                                              | TS-07 («no se usa shell.openExternal…»)                                                                                  |
| 16  | Electron actualizado                            | cumple                  | Versión exacta (45.8.2), revisada con la skill `revision-dependencias`; un parche crítico se adopta en menos de 2 semanas (3.6). Dependabot avisa.                                                                                           | `npm run check` (versión exacta); revisión manual por versión                                                            |
| 17  | Validar el remitente del IPC                    | cumple                  | Cada canal mira el origen del remitente, valida la entrada y la salida con Zod `.strict()`, y queda bloqueado con la bóveda bloqueada salvo `CANALES_SIN_BOVEDA`.                                                                            | TS-08                                                                                                                    |
| 18  | Protocolo propio en vez de `file://`            | cumple                  | `app://`, con path traversal rechazado y CSP en cada respuesta.                                                                                                                                                                              | `app-protocol.test.ts`, smoke («carga desde app://»)                                                                     |
| 19  | Fuses                                           | cumple                  | Apagadas: `RunAsNode`, `EnableNodeOptionsEnvironmentVariable`, `EnableNodeCliInspectArguments` y `GrantFileProtocolExtraPrivileges`. Encendidas: cifrado de cookies, validación de integridad del asar y carga solo desde el asar (ADR 051). | `fuses.test.ts`, `construir-instalador.mjs` (sobre el `.exe`), job del CI y workflow de versión (`probar-instalado.mjs`) |
| 20  | No exponer APIs de Electron al contenido        | cumple                  | El preload no expone `ipcRenderer`, solo funciones; los eventos pasan los datos, no el evento.                                                                                                                                               | TS-07 (preload), smoke («sin acceso a Node ni a ipcRenderer»)                                                            |

## Además de la lista

- **Depuración remota en producción (D10):** la app instalada sale con 1 si recibe `--remote-debugging-port`,
  `--remote-debugging-pipe` u otro argumento de depuración remota, y si no puede leer sus propias fuses lo
  trata como apagadas. Lo prueban `depuracion-remota.test.ts` y, sobre lo instalado, el job de Windows y el
  workflow de versión: el puerto nunca escucha y el pipe nunca responde; el control es el Electron de
  desarrollo, que sí.
- **Herramientas de desarrollo y menú:** en producción no hay menú por defecto y las DevTools se cierran si se
  abren (TS-07).
- **Navegador de pruebas:** verificado por hash al instalar (ADR 020) y otra vez en la app instalada, completo
  por versión y `chrome.exe` en cada desbloqueo (D5, `instalacion-verificada.test.ts`).
- **Regla de firewall de entrada** para el navegador de pruebas, creada por el instalador (ADR 045, D7): la
  mira el job de Windows. El socket en sí sigue existiendo: el test de WebRTC sigue en `test.fail`.
- **Procesos que lanza la app:** el proceso principal lanza uno solo, `reg.exe`, para leer el estado del
  firewall (D7 a): ruta de `SystemRoot` validada, nunca de PATH; argumentos constantes; entorno mínimo y fijo;
  sin shell; `windowsHide`. Si un perfil está apagado o no se puede comprobar, la app avisa. Lo prueban
  `firewall.test.ts` (también que ningún otro archivo del principal, del preload ni de la interfaz toque
  `child_process`) y TS-08.
- **Procesos que lanza el runner:** solo `playwright-core`, y en Windows, al cerrar un Chromium a la fuerza, `cmd` y
  `taskkill`. Nunca se buscan en una carpeta escribible: `ComSpec` fijo, `NoDefaultCurrentDirectoryInExePath`,
  `PATH` de sistema y la carpeta de trabajo en la instalación (también la del proxy y la del importador); el perfil va
  como argumento. Lo prueba `runner-busqueda-de-ejecutables.test.ts` con ejecutables falsos, capa por capa, y el job
  de Windows comprueba que en la carpeta instalada solo escriben SYSTEM, Administradores, TrustedInstaller y
  Propietario creador (E-61, ADR 017).
- **Descargas del navegador de pruebas:** bloqueadas en cada contexto (`acceptDownloads: false`). Lo prueba
  `e2e/descargas.e2e.ts` con un escaneo real y con la ventana del asistido, con el testigo del sandbox y sus
  controles (E-62, ADR 017).

## Pendientes

- Un E2E para el punto 5: pedir un permiso (por ejemplo, notificaciones) desde la interfaz y ver que se
  niega.
- Un E2E para el punto 13: intentar navegar fuera de `app://` y ver que la ventana se queda, con una señal
  determinística y no un tiempo fijo.

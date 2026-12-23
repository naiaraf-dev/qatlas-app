# CLAUDE.md — Contexto para Claude Code

## Proyecto

QAtlas es una aplicación de ESCRITORIO de testing para aplicaciones web: escaneo automático,
importación de casos desde Excel, ejecución manual y UAT, casos sin código y reportes de bugs con
evidencia. Es un proyecto de portfolio de QA Automation.

La especificación completa está en `docs/especificacion-qatlas.md`. Leé la sección 3 (Seguridad y
privacidad) antes de cualquier cambio: es el requisito central del proyecto.

## Estado actual

- Fase 1, semana 1 terminada: monorepo, Electron endurecido, CSP, protocolo `app://`, IPC tipado,
  suite de seguridad inicial (TS-03 parcial, TS-07, TS-08), E2E con Playwright y CI.
- Sistema de diseño Índigo aplicado: shell con menú lateral, Inicio, Privacidad y conexiones,
  páginas "en construcción" y selector de tema (Sistema · Claro · Oscuro).
- Fase 1, semana 2 terminada: paquete `packages/crypto` (Argon2id, jerarquía de claves, archivos en
  streaming, campos, borrado criptográfico). Ver su README.
- Fase 1, semana 3 terminada: `packages/db` (SQLCipher, Drizzle, migraciones, `boveda.sellada`, copia),
  primer inicio, desbloqueo con freno, bloqueo, restauración, tema persistido; TS-02 y TS-09. Ver las
  ADR 006 a 010.
- Por ahora solo se soporta Windows x64 (ver `docs/decisiones/005-argon2id.md`).
- Fase 1, semana 4 terminada: proyectos, autorización versionada, credenciales cifradas, auditoría, purga
  por lápida y `apps/sandbox-site`. Ver las ADR 011 a 015.
- Fase 1, semana 5 terminada: `packages/runner` (proxy de salida en su `utilityProcess`, runner por
  ejecución, agente de Node), ejecuciones con cola, `credenciales:probarLogin`, monitor de conexiones,
  TS-03, TS-04 y TS-05. Ver las ADR 016 a 020.
- Fase 1, semana 6a terminada: crawler y chequeos del escaneo (ESC), `pagina_visitada`, `hallazgo` y
  `hallazgo_ocurrencia` con el detalle cifrado, evento `ejecuciones:progreso`, TS-05 completo y el oráculo
  del sandbox. Ver las ADR 021 a 024.
- Fase 1, semana 6b terminada: estrategias de login (formulario, SSO, enlace con token, asistido), roles,
  dominios de autenticación, proxy de login aparte, estado de sesión en memoria y cifrado, sesión vencida con
  confirmación, límites y pausa, parámetros sensibles, TS-06 y la zona con login del sandbox. Ver las ADR 025 a 029
  y el catálogo de estrategias en la especificación (6.2.1).
- La básica pasó a la fase 2 (ADR 025): si el origen base redirige a otro origen, Chromium le manda el
  `Authorization` que puso la ruta. `ESTRATEGIAS_PENDIENTES` en `@qatlas/shared` la deja visible y deshabilitada;
  `e2e/basica-encabezado.e2e.ts` reproduce la fuga con `test.fail`.
- La ventana del asistido usa un perfil propio con el gestor de contraseñas apagado, dentro de la carpeta de la
  ejecución en la carpeta de datos (ADR 018 y 028): `crearRunner` recibe `carpetaPerfil`. En Linux, el runner recibe
  `DISPLAY`, `XAUTHORITY` y `WAYLAND_DISPLAY` (`variablesDePantalla`); si la ventana no abre, la ejecución falla
  enseguida con `ventana-no-disponible`.
- Todo paquete con binario nativo (también de desarrollo u opcional) va en `scripts/nativos-revisados.json`,
  y uno nuevo necesita 30 días desde su creación en npm: lo controla `npm run nativos:nuevos` en el CI,
  que falla cerrado si no puede consultar la fecha (docs/seguridad/dependencias.md). Cada entrada lleva
  todos los campos de `CAMPOS_REQUERIDOS` (`scripts/nativos-nuevos.mjs`), coherentes con el lockfile.
- **Nunca agregar, modificar ni sacar entradas de `scripts/nativos-revisados.json` sin el consentimiento
  explícito de la autora**, aunque el CI falle por un nativo nuevo: se propone la entrada y se espera. Todo
  cambio a ese archivo se avisa siempre en el informe, entrada por entrada. El CI lo muestra en el resumen
  del job y la plantilla del PR pide revisarlo.
- Los `.node` de argon2 y SQLCipher están en `scripts/nativos-hashes.json` (ADR 007). Al actualizar uno de esos
  paquetes, revisar el binario y registrarlo con `node scripts/verificar-nativos.mjs --calcular`; nunca
  desactivar la verificación.
- En el mismo registro, solo para win32-x64 y linux-x64 (glibc): los binarios de build (rolldown, Tailwind
  oxide, Lightning CSS), verificados en el CI, en `check` y antes de cada build, y el de
  `@electron-internal/extract-zip`, verificado en `setup:native` antes de correr cualquier script. Una
  actualización de esos paquetes falla hasta que la autora registre los hashes nuevos (del tarball
  verificado con el `integrity` del lockfile; docs/seguridad/dependencias.md). Nunca registrarlos sin su
  consentimiento, como los de nativos-revisados.json.
- El instalador de Windows lo arma solo `scripts/construir-instalador.mjs` (ADR 051): NSIS 3.12 y 7-Zip 24.09 salen de
  `scripts/herramientas-build.json` (URL fija, SHA-256 verificado antes de extraer, lector de tar propio), y la guardia de
  procesos (`guardia-procesos.mjs`) solo deja lanzar esas herramientas, con su hash, y lo que genera el build. Ningún
  binario de electron-winstaller ni de @electron/windows-sign se ejecuta. Ese registro sigue la misma regla que
  nativos-revisados.json: nunca agregar, cambiar ni sacar una entrada sin el consentimiento explícito de la autora.
  La guardia imprime las opciones de cada llamada sin rutas (`opcionesVisibles`).
- La prueba «contenido» del instalado compara los `.exe`, `.dll` y `.node` de la carpeta instalada con
  `scripts/ejecutables-instalados.json`, por nombre: falta uno o aparece otro, falla. Esa lista sigue la regla de
  nativos-revisados.json: nunca agregar, cambiar ni sacar una entrada sin el consentimiento explícito de la autora,
  aunque el CI falle (por ejemplo, al subir Playwright o Electron): se propone el cambio y se espera.
- argon2 y SQLCipher del instalador se compilan desde el tarball con la receta fija de
  `scripts/compilar-nativos.mjs` (carpeta `C:\qb` o `/tmp/qb`, ADR 007), en dos runners, y tienen que coincidir
  con `scripts/nativos-compilados.json`. Ese registro (headers de Node, `node.lib`, herramientas y compilados) sigue
  la regla de nativos-revisados.json: nunca agregar, cambiar ni sacar una entrada sin el consentimiento explícito
  de la autora. Si falla por «cambió el compilador», se propone la entrada nueva y se espera.
- Toda actualización de SQLCipher tiene que abrir las bóvedas de formatos anteriores
  (`boveda/formatos-anteriores.test.ts`, en Node y en Electron). Antes de actualizar, crear el fixture de la
  versión vieja si no existe; los fixtures nunca se regeneran ni se borran (ADR 006).
- Fase 1, semana 7a terminada: `packages/redaction` (redacción de red y detector de secretos), redacción en el
  proceso principal de todo lo que se guarda o se muestra, credenciales por HMAC, clave de los hallazgos con HMAC
  del proyecto, redacción de lo guardado al desbloquear, logs técnicos, TS-01 (canario) y TS-13 parcial. Ver las
  ADR 030 a 034.
- Fase 1, semana 7b terminada: evidencias (capturas enmascaradas, video por tramos, traza propia, HAR y
  snapshot del DOM como texto), formato de archivo v2 con semilla por evidencia, visor con canvas y CSP sin
  `data:` ni `blob:`, modo datos sensibles, retención, TS-06 completo con OCR, TS-01 sobre las evidencias y
  TS-10 parcial. Ver las ADR 035 a 039.
- Fase 1, semana 8 terminada: huella de cada hallazgo (HMAC con subclave del proyecto, alcance según el tipo,
  normalización v2 con versión guardada), los siete estados con la aparición en cada ocurrencia, cobertura por
  forma y contexto, decisiones de la persona (motivo de descarte cifrado, auditoría con IDs), fusión de lo
  guardado al desbloquear, bandeja, comparar ejecuciones, las páginas Hallazgos, Ejecuciones y Escaneos, y el
  sandbox con bugs arreglables. Ver las ADR 046 y 047.
- Fase 1, semana 9a terminada: reportes de bug (cifrados, desde uno o varios hallazgos del mismo proyecto, que
  pasan a «reportado»), exportación guiada en PDF, Markdown, captura anotada y ZIP sin cifrar, portapapeles por el
  proceso principal, TS-01 sobre las exportaciones, TS-10 con los reportes y TS-14. Ver la ADR 048.
- Fase 1, semana 9b terminada: reporte de ejecución en PDF y en HTML de un solo archivo sin JavaScript, con
  gráficos propios en SVG y la paleta derivada de los tokens; traza y HAR en el ZIP y el paquete; paquete cifrado
  `.qatlas-paquete` con importación aislada a un proyecto de solo lectura; TS-01 sobre el PDF con OCR. Ver las ADR 049
  y 050.
- Fase 1, semana 10a terminada: instalador de Windows con electron-builder, NSIS y 7-Zip verificados y la guardia
  de procesos (ADR 051); argon2 y SQLCipher compilados desde el tarball (ADR 007); fuses y rechazo de la
  depuración remota; regla de firewall y aviso de firewall apagado; avisos de terceros; navegador empaquetado y
  verificado por la app; workflow de versión sin firma (D15); job de Windows que instala y prueba.
- Fase 1, semana 10b terminada: README con el GIF generado en el CI (ADR 052), SECURITY.md, notas de la 0.1.0
  (`docs/versiones/0.1.0.md`) con el checklist del Anexo B y `docs/fase-2.md` con cada pendiente. **La fase 1 está
  cerrada** (versión 0.1.0, Windows x64); el tag y la release los hace la autora.
- Próximo: la fase 2 (`docs/fase-2.md`).
- El proceso principal lanza un solo proceso: `reg.exe`, para leer el firewall (`main/security/firewall.ts`):
  ruta de `SystemRoot` validada, argumentos constantes, entorno fijo, sin shell. Un test prohíbe `child_process`
  en cualquier otro archivo del principal, del preload o de la interfaz.
- El runner no lanza procesos por su cuenta, pero `playwright-core` sí: en Windows, al cerrar un Chromium a la fuerza,
  `cmd` y `taskkill`. El runner se lanza solo con `opcionesDelRunner` (`ejecuciones/perfiles.ts`): carpeta de trabajo
  en la instalación, el perfil como argumento (`--qatlas-perfil=`), y en Windows `ComSpec` y `PATH` fijos desde un
  `SystemRoot` validado y `NoDefaultCurrentDirectoryInExePath`. El proxy y el importador también trabajan en la carpeta
  de la instalación. Nunca un proceso de la app con su carpeta de trabajo en una carpeta escribible (perfil, datos,
  temporal). `runner-busqueda-de-ejecutables.test.ts` lo prueba con ejecutables falsos, capa por capa (ADR 017).
- La contraseña de un paquete nunca viaja a la interfaz: la muestra el proceso principal (`mostrarContrasena`) y
  ninguna respuesta del IPC la trae. Lo que llega de afuera se abre solo en `packages/importers` (proceso aislado):
  ese código no importa red, archivos, procesos, `electron`, la base ni Argon2id (un test lo verifica, transitivo).
- Lo recibido en un paquete es de solo lectura (`ProyectoDeSoloLectura`) y se muestra siempre como texto, sin links.
  Su ejecución de tipo `paquete` solo cuelga evidencias: las listas la excluyen.
- Los colores del PDF y del HTML de los reportes salen solo de `main/reportes/paleta.ts`, derivada de los tokens
  (un test compara cada valor y prohíbe colores sueltos en las plantillas).
- `@qatlas/importers` (y sus subpaths) va en `WORKSPACE_PACKAGES` de `electron.vite.config.ts`: un paquete nuevo
  del monorepo que falta ahí queda externo, y la app no arranca.
- Un script de medición que corre en Electron se lanza con `scripts/medir-en-electron.mjs` (sin el cartel de error).
- La ruta del Electron de desarrollo sale solo de `rutaElectron()` (`scripts/ruta-electron.mjs`), nunca de
  `require('electron')`: su `index.js` lo baja si falta, por fuera de `setup:native`. Un test lo verifica.
- Una exportación nunca recibe ni devuelve una ruta: el destino lo elige `destinos.elegir` en el proceso principal,
  con el aviso de carpeta sincronizada, y `exportacion` guarda qué salió, nunca dónde. Lo exportado se arma desde lo
  guardado (redactado); todo texto de la persona pasa por la redacción al guardar y al copiar.
- El PDF sale solo de `renderizarPdf` (`main/reportes/pdf.ts`): ventana aislada sin JavaScript, fuentes empaquetadas,
  `limpiarMetadatosPdf` y verificación de fuentes, que fallan cerrado. Al subir Electron, correr el TS-14 de
  `e2e/reportes.e2e.ts`: si Chromium cambia la forma del PDF (`/ObjStm`, XMP), el PDF deja de salir y hay que revisarlo.
- Toda imagen que sale se vuelve a codificar con `codificarPng` (solo IHDR, IDAT e IEND). Tapar destruye (negro
  opaco) y lo vuelve a aplicar el proceso principal; nunca desenfocar.
- Un hallazgo se guarda por su huella (`registrarPorHuella` en el servicio de ejecuciones): nunca se inserta
  directo. Si cambia cómo se calcula la huella o la normalización, subir `VERSION_NORMALIZACION` (si es la
  normalización) y siempre `VERSION_HUELLAS`: esa es la que hace recalcular lo guardado al desbloquear (ADR 047).
- Nunca usar la grabación de Playwright (`recordVideo`, `tracing`, `recordHar`): escribe en claro en disco.
  El runner manda fotogramas, capturas y eventos en memoria (`grabacion.ts`); el principal los redacta y los
  cifra (`main/evidencias/`). Solo `grabacion.ts` captura la pantalla, y el login nunca la conoce: un test
  lo verifica.
- Cada evidencia se cifra con la clave del proyecto y su semilla, que vive solo en su fila: borrar la fila es
  su borrado criptográfico (ADR 035). Un archivo sin fila es un resto ilegible y se borra.
- Una imagen nueva en la interfaz llega en bytes validados por su firma y se dibuja en un canvas. La CSP no
  admite `data:` ni `blob:`, y el build no incrusta nada (`assetsInlineLimit: 0`).
- Un test que dice «no aparece» en una imagen usa el OCR de `e2e/ocr.ts` (solo desarrollo, sin red), tiene
  su control positivo, que sí lo encuentra, y usa `esperarSinSecretos`: cada imagen tiene que mostrar el testigo
  del sandbox leído, o falla como «no se pudo comprobar» (ADR 039).
- Todo texto del sitio pasa por la redacción en el proceso principal antes de guardarse, mostrarse o registrarse
  (`ejecuciones/redaccion.ts`). Una columna nueva con texto del sitio es `TextoRedactado`; nunca un cast.
- Logs: solo `registrar()` (`main/registro.ts`), con eventos, códigos de `CODIGOS_PERMITIDOS`, IDs y tiempos. Nunca
  URLs, hosts ni contenido, aunque estén redactados. Nada de `console.*` en el proceso principal.
- Un patrón nuevo del detector entra con un ejemplo positivo y uno negativo, inventados y armados por partes.
- El runner es `crearRunner` (runner.ts); entrada-runner.ts solo lo conecta al `parentPort`. Un E2E que necesita
  manejar la ventana del login asistido corre los servicios y el runner en su proceso (`ts-06-login-asistido.e2e.ts`).
- El estado de sesión nunca va a la base ni a disco. Un cambio que deja sin valor una sesión avisa con el callback
  de `ServicioProyectos` (`descartarSesiones`).
- Los E2E cargan con `tsconfig.e2e.json` (sin el mapeo de better-sqlite3 a sus tipos). Node 22.15 o más nuevo.
- El oráculo (`hallazgos-esperados.json`) se compara en `e2e/escaneo-oraculo.e2e.ts` y `e2e/escaneo.e2e.ts`:
  un chequeo nuevo necesita su caso plantado en el sandbox, y un hallazgo sin documentar hace fallar el test.
- `packages/runner/src/motor` no importa red, `child_process` ni `electron`: un test lo verifica.
- La interfaz usa los controles de `renderer/src/ui/` (React Aria, ADR 042), nunca los nativos: un test lo verifica.
  React Aria no puede inyectar `<style>` (CSP): el marcador `#react-aria-pressable-style` de `index.html` lo evita,
  y el E2E de la CSP falla si una versión nueva inyecta otro. La barra lateral se guarda cifrada (ADR 043).
- Todo navegador de pruebas, de la app, de un test o de un script, se lanza con `opcionesChromium`
  (`opciones-chromium.ts`): un solo `--disable-features`, porque Chromium se queda con el último (ADR 041). Un
  test busca su conexión por destino, nunca «la última».
- El navegador de pruebas no liga sockets fuera de loopback: `e2e/webrtc-sin-escucha.e2e.ts` lo mira por PID (ADR 045).
  El aviso del firewall en un control positivo (`sinArgumentosDeRed`) es esperable: «Cancelar».
- Sin `--enable-unsafe-swiftshader` (`ignoreDefaultArgs`): una página que falla por no tener WebGL es cobertura
  no alcanzada, no un hallazgo (ADR 041). Al subir Playwright, revisar qué apaga y qué pasa de nuevo, y registrar
  el hash de su Chromium (ADR 020).
- Cada tabla nueva con `proyecto_id` va en `TABLAS_DE_PROYECTO` (un test lo verifica), y un canal IPC
  nuevo queda bloqueado con la bóveda bloqueada salvo que se agregue a `CANALES_SIN_BOVEDA`.
- La auditoría guarda solo IDs y nombres de campos (ADR 015).
- Pendientes al cerrar la fase 1 (cada uno con su test o su borrador de issue en `docs/fase-2.md`). La firma del
  instalador y del Chromium empaquetado espera un certificado (D15, `FIRMA = null`): activarla registra el
  hash de `signtool`. En Linux, el sandbox de Chromium necesita configuración (en CI se usa `sysctl`): si
  algún día se distribuye para Linux, resolverlo en el instalador sin relajar la seguridad del equipo del
  usuario, con el network namespace sin salida de abajo como segunda capa de la superficie de entrada (ADR
  045).
- Pendientes de la fase 3: los `.spec.ts` importados son código de terceros y necesitan aislamiento a
  nivel del sistema operativo (ADR 017).
- Pendiente (sin semana): confiar en el certificado de un sistema interno por su huella exacta, como opción por
  proyecto, explícita y auditada. Nunca «aceptar cualquier certificado».
- Pendiente: correr el E2E del CI de Linux dentro de un network namespace sin salida, para probar a nivel
  del sistema operativo que la app no abre conexiones no autorizadas (ADR 016), ni acepta conexiones
  entrantes (ADR 045).

## Stack (no cambiar sin consultar)

- Electron + electron-vite. React 19 + TypeScript 6 + Vite 8 + Tailwind 4.
- IPC solo por el contrato de `packages/shared/src/ipc-contract.ts` (Zod).
- Vitest para unitarios y seguridad; Playwright para E2E de la app.
- Motor de pruebas: `playwright-core` en versión exacta, con Chromium fijado por su hash (ADR 020).
- Accesibilidad: `axe-core` en versión exacta, inyectado en un mundo aislado (ADR 021).
- Criptografía: `crypto` de Node (AES-256-GCM, HKDF) + `argon2` (versión exacta, ADR 005).
- SQLite + SQLCipher (better-sqlite3-multiple-ciphers, versión exacta, ADR 006) + Drizzle, sin
  drizzle-kit. Contraseñas: `@zxcvbn-ts` (ADR 008). Dominios: `tldts` (ADR 011).
- Fotogramas de los videos recibidos: `jpeg-js` en versión exacta, solo en el proceso aislado del importador
  (ADR 050). Sin mantenimiento desde 2022: ante una falla seria sin corrección, la alternativa es la ventana
  oculta de Chromium (ADR 050).
- TypeScript 6 (no 7): typescript-eslint todavía no soporta TS 7. Ver `docs/decisiones/`.

## Reglas de seguridad (no negociables)

- Ningún dato sale del equipo salvo por acción explícita del usuario. Cero telemetría, cero CDNs,
  cero recursos remotos en la interfaz.
- Denegar por defecto: toda conexión no permitida se bloquea y se registra.
- Nunca escribir datos del usuario en disco sin cifrar (incluye temporales).
- Nunca loguear secretos, contenidos de formularios ni cuerpos de respuestas.
- Toda ventana usa `SECURE_WEB_PREFERENCES`. Nunca `nodeIntegration: true`, `sandbox: false`,
  `contextIsolation: false` ni `webSecurity: false` (TS-07 lo verifica).
- Canales IPC nuevos: agregarlos al contrato con esquemas `.strict()` de entrada y salida; nunca
  aceptar rutas de archivo desde la interfaz ni devolver secretos. Agregar casos a TS-08.
- El preload solo importa tipos de `@qatlas/shared` y expone funciones específicas.
- Fallar cerrado: si un control de seguridad no se puede aplicar, no se ejecuta nada.
- Criptografía: solo primitivas estándar, de una implementación de referencia o auditada. Nada de
  criptografía propia. Lo que dependa de `crypto` debe probarse también en Electron (usa BoringSSL).
- Cada control de seguridad tiene su test en `security-tests/`. Ninguna tarea está terminada si la
  suite de seguridad no pasa.
- `.npmrc` tiene `ignore-scripts=true`. Si un paquete necesita su script de instalación, agregarlo a
  `scripts/allowed-install-scripts.mjs` con el motivo, previa consulta.
- Cada dependencia nueva: justificarla y consultar antes de agregarla.
- Nunca usar `npx` (ni `npm exec`, ni `dlx`) con un paquete que no esté en el lockfile: lo baja sin revisar. Para
  correr TypeScript suelto, Vitest o los scripts del repo. Si hace falta otra herramienta, se consulta como una
  dependencia nueva.
- Si una decisión implica un tradeoff de seguridad, explicarlo y esperar respuesta. Nunca relajar un
  control para "hacer que funcione".
- Datos personales: el repo es público. En ningún archivo versionado, mensaje de commit, test, fixture,
  log de ejemplo, documentación ni descripción de PR puede aparecer nada que identifique a la autora o
  a su equipo: rutas locales, nombre de usuario de Windows, nombre del equipo, nombres de carpetas
  reales, emails, nombres de organizaciones, URLs internas ni datos de su trabajo.
  - Usar siempre datos ficticios inventados: usuario "ana", rutas como
    `C:\Users\ana\AppData\Local\QAtlas`, dominios `example.com` y `example.test`, emails `@example.com`.
  - Nunca partir de un valor real para redactarlo o abreviarlo (ni iniciales). Inventarlo desde cero.
  - Si un comando muestra una ruta o dato real de la máquina, no copiarlo a ningún archivo ni repetirlo
    en resúmenes: decir "la ruta local". `security-tests/privacidad-repo.test.ts` lo verifica.
  - La única excepción son los pares exactos paquete@versión + SHA-256 del email de
    `security-tests/emails-de-terceros.json` (el email público de un autor en el aviso `"deprecated"` del
    lockfile). **Nunca agregar, cambiar ni sacar un par sin el consentimiento explícito de la autora**, aunque
    el CI falle por un email nuevo: se propone el par y se espera.
  - La cuenta de GitHub del repositorio solo aparece como `<cuenta>/qatlas-app`, en el comando que verifica el
    instalador, en README.md, SECURITY.md y `docs/versiones/*.md` (`ARCHIVOS_CON_EL_REPOSITORIO`). **Nunca sumar
    archivos a esa lista sin el consentimiento explícito de la autora.**
  - El GIF del README se genera solo en el CI (`readme-gif.yml`, ADR 052): nunca en un equipo, y se commitea
    recién después de verificar su atestación con `gh attestation verify`.

## Reglas de Git (no negociables)

- Nunca hacer push, pull ni fetch de remotos, merge a `develop` o `main`, force push ni borrar ramas
  remotas. Eso lo hace la autora. Claude solo commitea en local.
- `gh` solo para leer: runs del CI (`gh run list`, `gh run view`, `gh run view --log-failed`) y PR
  (`gh pr list`, `gh pr view`, `gh pr diff`), y `gh attestation verify` para verificar un archivo que la autora
  bajó de un run. Cualquier acción que cambie algo en GitHub la hace la autora.
- Ramas: siempre `feat/[funcionalidad-modulo]`, creadas desde `develop` (ej.: `feat/boveda-db`,
  `feat/escaneo-runner`, `feat/importacion-excel`).
- Nunca commitear en `main` ni en `develop`.
- Al terminar una tarea, entregar el título y la descripción del PR, usando la plantilla
  `.github/pull_request_template.md`, con el checklist ya evaluado ítem por ítem y la tabla de
  dependencias nuevas completa.
- Flujo completo: `CONTRIBUTING.md`.

## Reglas de procesos

- Nunca cerrar procesos por nombre (por ejemplo, todos los `electron.exe`). Solo los que inició Claude,
  por su PID.
- Nunca `rm -rf` (ni `Remove-Item -Recurse`) con rutas armadas desde variables en la terminal: una variable
  vacía apunta a la raíz.
- El trabajo temporal (láminas, diagnósticos, pruebas sueltas) va en `.artefactos/`, ignorada por git, nunca
  fuera del repo. Se borra solo con `node scripts/borrar-temporal.mjs <ruta>`: verifica que la ruta no esté
  vacía, que quede dentro del repo (resolviendo enlaces), que no sea la raíz ni la carpeta temporal misma,
  que git la ignore y que no tenga nada versionado. Si algo no cumple, falla sin borrar.
  `security-tests/borrar-temporal.test.ts` lo prueba.
- Nunca borrar nada fuera del repo. Lo temporal, solo con `borrar-temporal.mjs`; un archivo versionado se
  borra con `git rm`, en un commit.

## Diseño

- Sistema de diseño "Índigo": `docs/diseno/sistema-de-diseno.md`. Un sistema, dos modos (claro y
  oscuro); por defecto sigue al sistema operativo.
- Usar siempre los tokens (`bg-surface`, `text-muted`, `bg-accent`…) y los componentes de
  `renderer/src/ui/`. Nunca colores sueltos en hexadecimal.
- Verificar contraste en los dos modos. El color nunca comunica solo: siempre con texto.
- Funciones que todavía no existen: visibles, deshabilitadas y con "Llega en: …". Nunca datos
  inventados en la interfaz.

## Convenciones

- Interfaz, comentarios y documentación en español.
- Lógica de seguridad en funciones puras (sin importar `electron`) para poder probarla con Vitest.
- Commits chicos y descriptivos.

## Skills del proyecto

El proceso está escrito en `.claude/skills/`. Ordenan en pasos las reglas de este archivo; si alguna
contradice a `CLAUDE.md`, gana `CLAUDE.md`.

- `semana-qatlas`: al empezar una semana, un módulo o una funcionalidad (rama `feat/`), hasta el resumen
  del PR.
- `diagnostico-ci`: cuando falla el CI, un test falla o pasa «a veces», o un error no se reproduce en local.
- `revision-dependencias`: antes de agregar o actualizar un paquete, una acción de GitHub o el navegador,
  con un PR de Dependabot o con una alerta de seguridad de dependencias.

## Antes de dar una tarea por terminada

```bash
npm run check                                   # siempre: formato, lint, tipos, tests, Electronegativity
npm run navegador:instalar                      # una vez, o al subir Playwright
npm run build && npm run test:e2e:area -- <área> # E2E del área tocada, más el smoke
```

- **Localmente:** `check` siempre; del E2E, solo el área tocada más el smoke (`test:e2e:area`, por
  ejemplo `-- boveda` o `-- componentes,barra-lateral`, con las áreas separadas por coma). Si el cambio no toca un área en particular,
  `test:e2e:smoke`. La suite completa (`test:e2e`) la confirma el CI, en cinco partes paralelas.
- **Las «3 corridas seguidas»** son el job nocturno (`.github/workflows/nocturno.yml`): la suite completa
  con `--repeat-each=3` y `failOnFlakyTests`. Ya no se piden localmente.
- **Un archivo E2E en modo serial cae entero en una parte** (un test lo exige): si un test suyo no es `@lento`
  pero el resto sí, va con `@lento`. Un `describe` que prepara su propio estado puede ir aparte, declarado en
  `GRUPOS_INDEPENDIENTES` (ADR 044). Cada test prepara lo que necesita y se puede correr solo con `--grep`.
- **La carpeta de datos de un E2E sale solo de `crearCarpetaDePrueba`** (`e2e/carpeta-de-prueba.ts`; un test prohíbe
  `mkdtemp` en `e2e/`): en Linux, la ruta del socket de Chromium no puede pasar de 107 bytes. Los `afterAll` cierran
  con `cerrarTodo` (`e2e/cerrar.ts`), que no se cae si el `beforeAll` falló.
- **Cada test E2E lleva al menos una etiqueta** (`@seguridad`, `@lento`, `@ocr`, `@interfaz`, `@smoke`). Un
  test `@lento` u `@ocr` de un archivo nuevo necesita su parte en `scripts/e2e-partes.mjs` (un test lo
  exige). Cada archivo E2E termina con `vigilarProcesos(test, import.meta.filename)` (ADR 044).

Si Electronegativity reporta algo nuevo, corregirlo o documentarlo en
`docs/seguridad/electronegativity.md` con su justificación.

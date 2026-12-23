# 020 — De dónde sale el navegador de pruebas

- **Estado:** aceptada
- **Fecha:** 2026-11-01

## Contexto

Playwright descarga sus navegadores desde internet, y eso choca con «nada se descarga sin acción explícita». Además,
**Playwright (1.64.1, y sigue igual en 1.65.1) solo compara el tamaño de la descarga con `content-length`:** no verifica un hash.

## Opciones

| Opción                        | Motivo                                                                                |
| ----------------------------- | ------------------------------------------------------------------------------------- |
| **Chromium en el instalador** | **Elegida.** Sin red, con la firma del instalador. Agranda la descarga                |
| Descarga explícita            | Para Firefox y WebKit, más adelante: tres navegadores no entran bien en un instalador |
| El Chromium de Electron       | Playwright lo maneja como app. El sitio probado correría dentro del binario de QAtlas |

## Decisión

- **Producto:** Chromium completo en `resources/navegadores` (semana 10). Ocupa 437 MB instalado en Windows, contra
  278 MB de headless shell, pero la grabación de la fase 3 necesita ventana visible.
- **La app nunca descarga un navegador:** le pasa la ruta al runner, y `launch` no descarga. Si falta, la ejecución
  falla sin abrir nada. Un E2E lo verifica con una carpeta vacía.
- **Desarrollo y CI:** `npm run navegador:instalar`, con Playwright en versión exacta.
- **Hash de la primera descarga:** `scripts/navegador-hashes.json`, por revisión y plataforma.
  `scripts/verificar-navegador.mjs` lo compara antes y después de los E2E. Si no coincide, falla. El «después» ya
  sirvió: un entorno sin `SystemDrive` hacía que Chromium escribiera en su propia carpeta.

### Lo que la app verifica y lo que no

**La app no calcula el hash al lanzar una ejecución.** Lo hace `scripts/verificar-navegador.mjs`, en desarrollo y en CI. En el
producto, la integridad llega con la firma del instalador (semana 10). La app falla cerrado si el navegador no arranca,
y el log del proceso principal dice la causa: `ruta`, `perfil-ruta-larga`, `sandbox`, `dependencias` u `otra`.

## Dependencias

| Paquete                  | Para qué               | Script de instalación | Tamaño instalado | Licencia   | Mantenimiento |
| ------------------------ | ---------------------- | --------------------- | ---------------- | ---------- | ------------- |
| `playwright-core` 1.65.1 | Controlar el navegador | No                    | 14 MB            | Apache-2.0 | Microsoft     |

Ya estaba como transitiva de `@playwright/test`, que también pasa a versión exacta. Alternativa: hablar CDP a mano, que
es peor. No trae navegadores ni los descarga al instalarse.

## Límites

- **Es confianza en el primer uso:** protege de un cambio posterior, no de que esa primera descarga ya estuviera
  alterada. La comparación con una fuente independiente llega con los instaladores.
- **El hash de Linux se calculó en Windows,** descargando la versión de Linux con
  `PLAYWRIGHT_HOST_PLATFORM_OVERRIDE`. Si difiere, el CI falla e imprime el hash que encontró. Antes de registrarlo hay
  que entender por qué difiere.
- Subir Playwright cambia la revisión de Chromium: hay que registrar el hash nuevo a propósito.

## Actualizaciones

- **2026-11-26, Playwright 1.64.1 → 1.65.1:** Chromium 156.0.8078.4 (revisión 1248) → 159.0.8154.6
  (revisión 1255). Los hashes de Windows y de Linux se registraron como la primera vez; el de Linux se
  calculó con la misma función sobre la descarga de `ubuntu24.04-x64`, y el de Windows coincide con el del
  script. Se sacó la revisión 1248, que esta versión ya no usa. Los cambios en lo que Playwright pasa a
  Chromium están en la [ADR 041](041-opciones-del-navegador.md).
- **2026-12-22, Playwright 1.65.2 → 1.66.1:** Chromium 159.0.8154.6 (revisión 1255) → 161.0.8219.4
  (revisión 1260). Primeros hashes calculados en el CI en dos runners por sistema (run 51167884858 de
  `navegador.yml`, sección siguiente), aprobados por la autora:
  - win32-x64 `b6c57018db1711e743f087c9be8be870dc14b9157f5b94631b5043375bc32394`: copias a y b de
    `windows-2022`, iguales, y la descarga en el equipo de la autora (otra red) también;
  - linux-x64 `8f9f5da051c34aee66fc50f9297ff934744d03d59fbe15db6bf94d72c99f81a6`: copias a y b de
    `ubuntu-26.04`, iguales, sin comparación desde otra red.
  - Origen: `cdn.playwright.dev/builds/cft/161.0.8219.4/` (`win64/chrome-win64.zip` y
    `linux64/chrome-linux64.zip`). La revisión 1255 se sacó del registro el mismo día, a pedido de la autora: esta
    versión ya no la usa.

## Semana 10 (2026-12-21): el navegador en el instalador

- El Chromium verificado va en `resources/navegadores/<revisión>` del instalador
  ([ADR 051](051-instalador-de-windows.md)).
- **Sin firma del instalador (D15), la integridad la cubre la app (D5):** el build mete en el bundle el hash
  registrado. La app instalada recorre la carpeta del navegador una vez por versión (unos 1,1 s) y guarda en
  la bóveda la versión y el hash de `chrome.exe`; en cada desbloqueo compara solo `chrome.exe` (unos 4 ms).
  Mientras verifica o si no coincide, no lanza ejecuciones y la interfaz dice por qué. Esto reemplaza «la
  integridad llega con la firma del instalador» de arriba.
- **Límite:** entre desbloqueos, solo se mira `chrome.exe`; un cambio en otro archivo se ve en la versión
  siguiente. Lo acota la instalación para toda la máquina.

## El hash, en dos runners por sistema (2026-12-22)

- **`navegador.yml`, que llama el CI:** en `windows-2022` y `ubuntu-26.04`, dos runners cada uno (copias a y b),
  baja el Chromium del `playwright-core` del lockfile de cero, en una carpeta vacía y sin ninguna caché, y calcula
  el hash de su carpeta con la misma función de `verificar-navegador.mjs`. Las dos copias de cada sistema tienen
  que coincidir entre sí y con el registro (`scripts/navegador-ci.mjs comparar`); si no, falla. El resumen y el
  log muestran el hash de cada copia y la URL de la que bajó.
- **Al subir Playwright:** la revisión nueva falla por no estar registrada, con los cuatro hashes a la vista. La
  autora los aprueba y recién ahí se registran. Reemplaza calcular el de Linux en Windows (límite de arriba).
- **Playwright no publica checksums** de sus navegadores (su descarga solo mira el tamaño): la comparación es
  entre runners distintos, no contra una fuente del fabricante. Sigue siendo confianza en la primera descarga,
  ahora repetida en cuatro runners en cada CI.
- **Límite: los cuatro runners comparan contra el mismo CDN.** Todos bajan de `cdn.playwright.dev`, desde la red
  de GitHub. Detectan una descarga que cambia de un runner a otro (un error de transferencia, un nodo del CDN con
  otra copia), pero si el CDN sirviera el mismo archivo alterado a todos, los cuatro coincidirían con él. Una
  descarga desde otra red (el equipo de la autora, con otro nodo del CDN) suma una comparación fuera de GitHub:
  se hace en local al subir Playwright, solo para win32-x64, y no es el origen del registro. Linux no tiene esa
  segunda red.
- **Control:** con la revisión 1255 ya registrada, la descarga de cero en local dio el mismo hash de win32-x64.

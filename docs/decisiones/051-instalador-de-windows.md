# 051 — Instalador de Windows: empaquetador, herramientas, guardia, fuses y procedencia

- **Estado:** aceptada
- **Fecha:** 2026-12-21

## Contexto

La semana 10 cierra la fase 1 con un instalador. La especificación (3.6, 3.11) pide fuses, `asarUnpack` solo
para los nativos, builds generados en el CI, SBOM, sumas y procedencia. El plan de la semana dejó dieciséis
decisiones (D1 a D16), respondidas por la autora; esta ADR junta las del instalador. La fase 1 cierra con
**Windows x64** (D8): Linux, con su namespace y el perfil de AppArmor, pasa a la fase 2.

## Decisión

### Empaquetador (D1)

**electron-builder 26.18.0 con NSIS**, medido contra Electron Forge con WiX en `.artefactos/` antes de
elegir. En riesgo salieron parecidos: electron-builder trae más paquetes pero menos nativos, y Forge depende de
`electron-wix-msi` (sin publicar desde 2024, sin atestación) y de WiX por fuera del lockfile. Condiciones:

- `npmRebuild: false` y sin compilar nada: los nativos son los verificados (ADR 007).
- **Ninguna herramienta la descarga electron-builder.** `scripts/construir-instalador.mjs` es el único camino:
  baja NSIS 3.12 (toolset `nsis` 1.2.1) y 7-Zip 24.09 de las URL fijas de `scripts/herramientas-build.json`,
  verifica el SHA-256 del archivo **antes** de extraer, lo extrae con un lector de tar propio (sin el paquete
  `tar`) y verifica cada ejecutable extraído. Las variables `ELECTRON_BUILDER_*` apuntan a esas carpetas;
  rcedit apunta a una carpeta vacía (electron-builder 26 edita el `.exe` sin él).
- **NSIS 3.12 y no el 3.0.4.1 por defecto:** la CVE-2023-37378 (carpeta temporal insegura del desinstalador,
  escalada de privilegios) se corrigió en NSIS 3.09, y QAtlas se instala para toda la máquina.
- **Guardia de procesos** (`scripts/guardia-procesos.mjs`): durante el build envuelve `child_process` y solo
  deja lanzar los ejecutables registrados, en su ruta y con su hash, y lo que genera el build en `release/`
  después de empezar. Ningún binario de `electron-winstaller` ni de `@electron/windows-sign` se ejecuta. Un
  control positivo comprueba que rechaza uno no registrado.
- El registro sigue la regla de `nativos-revisados.json`: ninguna entrada se agrega, cambia ni saca sin el
  consentimiento de la autora.

### Instalación (D2, D6, D7)

- **Para toda la máquina:** Program Files, con UAC al instalar y al desinstalar. Un proceso del usuario no
  puede modificar la app.
- **Regla de firewall de entrada** para el Chromium empaquetado, creada antes de copiar nada. Si no se puede
  crear, el instalador se cancela. Se saca al desinstalar, salvo en una actualización. La mira el job de
  Windows del CI. El socket de WebRTC sigue existiendo (ADR 045): lo que se cierra es la entrada.
- **Aviso de firewall apagado (D7 a):** la regla solo sirve con el firewall encendido. La app lo lee con
  `reg.exe` (ni Node ni Electron leen el registro; la API COM necesitaría código nativo): es el único proceso
  que lanza el proceso principal. `%SystemRoot%\System32\reg.exe` con `SystemRoot` de la forma `X:\Windows`,
  argumentos constantes (cinco consultas en el caso común, unos 120 ms), entorno solo con `SystemRoot`, sin
  shell y oculto. Las directivas de grupo mandan sobre lo local, y un «no existe» se lee de la lista de la
  clave padre, nunca de un error. Avisa en Inicio y en Privacidad y conexiones si algún perfil está apagado
  (no sabe cuál está activo) o si no se pudo comprobar. `main/security/firewall.ts`.
- **Desinstalar:** una casilla sin marcar borra los datos de QAtlas de **este** usuario, con advertencia. En
  modo silencioso nunca se borran.

### Fuses y depuración remota (D9, D10)

- Apagadas: `RunAsNode`, `EnableNodeOptionsEnvironmentVariable`, `EnableNodeCliInspectArguments`,
  `LoadBrowserProcessSpecificV8Snapshot` y `GrantFileProtocolExtraPrivileges`. Encendidas: cifrado de
  cookies, validación de integridad del asar y carga solo desde el asar. Se verifican sobre el `.exe` al
  terminar el build y sobre lo instalado.
- **Depuración remota:** ninguna fuse cubre `--remote-debugging-port`. La app sale con 1 si recibe un
  argumento de depuración remota (con `--`, `-` o `/`, sin distinguir mayúsculas) y su fuse de inspección
  está apagada; si no puede leer sus fuses, las trata como apagadas. Leerlas cuesta entre 50 y 140 ms, solo
  cuando aparece uno de esos argumentos. Medido sobre la app empaquetada, en 20 corridas por modo: el puerto
  nunca llegó a escuchar y el pipe nunca respondió; el Electron de desarrollo sí (el control).
- **El smoke sobre lo instalado** corre sobre una copia con un solo byte distinto, el de la fuse de
  inspección (Playwright la necesita). La copia vive solo en la carpeta temporal del runner y el job no sube
  artefactos: un test lo exige.

### Verificación en la app instalada (D5)

La app instalada compara su navegador con el hash registrado (que el build mete en el bundle) una vez por
versión, y guarda el resultado en la bóveda; en cada desbloqueo, solo `chrome.exe`. Mientras verifica o si no
coincide, no se ejecuta nada y la interfaz dice por qué. Detalle en la ADR 020.

### Avisos de terceros (D11)

Un script propio arma `THIRD_PARTY_NOTICES.txt` desde lo que el build dejó en cada bundle y en el asar, más las
notas curadas de `THIRD_PARTY_NOTICES.md`. Falla si una licencia no está en la lista permitida o falta su
texto. El instalador lo muestra y lo copia; la app lo muestra como texto plano.

### Versión publicable (D12, D15, D16)

- `.github/workflows/version.yml`, con un tag `vX.Y.Z`: instala y prueba el instalador (fuses, contenido,
  regla, rechazo de la depuración con su control), y publica como artefacto el instalador, el SBOM de npm
  (CycloneDX, sin desarrollo) y `SHA256SUMS`. La atestación de procedencia corre en otro job, el único con
  `id-token` y `attestations: write`, después de revisar las sumas. Sin `contents: write`: la release la crea
  la autora.
- **Sin firma (D15):** no hay certificado. `FIRMA = null` en la configuración; el build y el resumen del job lo
  dicen. Activarla necesita registrar el hash del `signtool` y actualizar esta ADR.
- **Sin actualizaciones (D16):** ni automática ni consulta. Se descarga el instalador a mano.

### Nativos compilados desde el tarball (D3 y D4)

El instalador lleva argon2 y SQLCipher compilados con la receta fija de `scripts/compilar-nativos.mjs` (ADR 007),
nunca los precompilados de `prebuilds/`:

- `nativos.yml` compila en dos runners por sistema y exige que las dos copias coincidan entre sí y con
  `scripts/nativos-compilados.json` (D4 a, los cuatro casos aprobados por la autora). El job del instalador
  del CI y el del workflow de versión lo esperan (`needs`) y bajan los compilados de Windows.
- `QATLAS_NATIVOS=compilados npm run build` deja en la app el manifiesto de esos hashes, en
  `build/Release/<archivo>.node`: el primer lugar que miran los dos cargadores (node-gyp-build y el de
  SQLCipher).
- `construir-instalador.mjs --nativos <carpeta>` falla sin la carpeta. Verifica cada compilado contra el
  registro (ni uno de más ni de menos) y que el bundle traiga sus hashes y ningún precompilado. Los pone en
  `build/Release` solo mientras corre electron-builder, sin pisar nada, y los saca al terminar aunque falle.
- `contenido-del-paquete.mjs` exige, fuera del asar, exactamente esos dos `.node` con el hash compilado, y la
  configuración excluye todos los `prebuilds/`.
- `verificar-nativos` falla si hay un `.node` en `build/` de esos paquetes: los cargadores lo preferirían al
  precompilado verificado, en desarrollo y en los E2E.
- **Costo:** un instalador ya no se arma en un equipo de desarrollo sin los compilados del CI.

### Imágenes fijas de los runners

Los jobs del instalador, del workflow de versión y de los nativos compilados (`nativos.yml`) usan `windows-2022` y `ubuntu-26.04`,
nunca `-latest`: `windows-latest` pasó a Visual Studio 2026, que `node-gyp` 11.5 no reconoce, y cambiar el
compilador sin aviso invalida lo medido. **Cómo nos enteramos del retiro:** cuando GitHub retira una imagen,
el job no encuentra runner y falla cerrado; se revisa, se elige la imagen siguiente a propósito y se vuelve a
medir. Nunca se vuelve a `-latest`. Un test exige las imágenes fijas.

## Pendiente

- La regla de firewall no se puede probar «desde afuera» en el CI (Windows no filtra lo que el equipo se manda
  a sí mismo): queda la lectura de la regla.
- Linux (paquete, AppArmor y network namespace) y macOS: fase 2.

## Dependencias

| Paquete                        | Para qué                | Script de instalación           | Licencia     | Mantenimiento                                    |
| ------------------------------ | ----------------------- | ------------------------------- | ------------ | ------------------------------------------------ |
| `electron-builder` 26.18.0     | Empaquetar y armar NSIS | No                              | MIT          | 1 cuenta, con atestación                         |
| `electron-winstaller` 5.4.0    | Transitiva (Squirrel)   | Sí, no corre (`ignore-scripts`) | MIT          | electron; ningún binario corre                   |
| `@electron/windows-sign` 1.2.2 | Transitiva (firma)      | No                              | BSD-2-Clause | 1 cuenta, con atestación; su `signtool` no corre |

Todas de desarrollo: ninguna va en la app. `tar` queda en 8.0.2 por un `override` (avisos altos de la 7.x),
documentado en `docs/seguridad/dependencias.md`.

## Actualizaciones

- **2026-12-22, electron-builder 26.18.0 → 26.18.1** (con `app-builder-lib`, `electron-publish`, `builder-util`,
  `dmg-builder`, `electron-builder-squirrel-windows` y `builder-util-runtime` 9.7.1). Motivo: la respuesta de
  atestaciones de `electron-publish@26.18.0` que el CDN de npm sirve a los runners de GitHub no es JSON y frena
  las firmas (ADR 044); con la 26.18.1 la URL es otra.
  - **Procedencia revisada:** las atestaciones SLSA de `electron-builder`, `app-builder-lib` y `electron-publish`
    dicen repositorio `github.com/electron-userland/electron-builder` (ID 35998691, no es un fork), organización
    `electron-userland` (ID 17519142), workflow `.github/workflows/pr-release.yml` en `refs/heads/release/v26`,
    evento `push`, commit `f979f0e793005734a2b86649a9c6eddc1b835fc4`: el del tag `electron-builder@26.18.1`, que
    está en la rama `release/v26` del repositorio oficial (18 commits detrás de su punta). La 26.18.0 salió del
    mismo workflow y la misma rama (commit `e2a86045…`, tag `electron-builder@26.18.0`).
  - **Por qué `latest` sigue en 26.18.0:** desde el PR #10407 del repositorio oficial, las versiones de
    `release/v26` se publican solo con el dist-tag `v26`, y `latest` se mueve a mano cuando una versión ya
    demostró andar; el PR #10720, abierto, lo mueve a la 26.18.1. No hay una versión retirada por un problema.
  - **Qué cambia para nosotros:** con Electron 45, `electron_wer.dll` pasa a llamarse `QAtlas_wer.dll` (el
    ayudante de Windows Error Reporting; solo se activa si la app llama a `crashReporter.start()`, y QAtlas no
    lo llama); el paquete diferencial le pasa a 7-Zip `-m0=LZMA2:c=4m`; la firma reordena cómo elige los
    algoritmos (no corre, D15); `builder-util-runtime` cuenta bien las redirecciones (publicación y
    actualizaciones, que no usamos). Sin binarios ni herramientas nuevas: `herramientas-build.json` no cambia.
    `tar` y `plist` siguen fijados por `overrides`.
  - **Lockfile:** se sacó y se volvió a agregar con npm 10.9.3. Con `npm install <paquete> -w`, npm la anidaba en
    `apps/desktop` y ahí no aplicaba los `overrides` (`tar` 7.5.24 y `plist` 3.1.0): así no se usa.
- **2026-12-22, lista de ejecutables y opciones de la guardia.** La prueba «contenido» compara los `.exe`, `.dll` y
  `.node` de la carpeta instalada con `scripts/ejecutables-instalados.json` (por ruta relativa, exacta): falta uno o
  aparece otro, falla. Así se ve, por ejemplo, el ayudante de errores renombrado (`QAtlas_wer.dll`, no
  `electron_wer.dll`) o un binario que un empaquetador nuevo sume sin avisar. La lista incluye el Chromium empaquetado,
  así que cambia al subir Playwright; solo se cambia con el consentimiento de la autora, como los demás registros.
  La guardia, además, registra las opciones de cada llamada (solo las que empiezan con `-`, con toda ruta, suelta o
  pegada como en `-o<ruta>`, cambiada por `<ruta>`) y el armado las imprime: así queda a la vista qué recibe 7-Zip.
- **2026-12-23, carpeta instalada protegida.** La carpeta de la instalación pasa a ser la carpeta de trabajo del
  runner, del proxy y del importador (ADR 017, «Ejecutables buscados por nombre»). La prueba «carpeta-protegida» lee
  su lista de permisos por SID (los nombres cambian con el idioma) y falla si puede escribir alguien fuera de SYSTEM,
  Administradores, TrustedInstaller y Propietario creador: ni los usuarios comunes ni la cuenta de quien instaló.
  Su control, «control-carpeta-escribible», crea una carpeta en el temporal, les da a los Usuarios permiso de
  modificar y tiene que detectar a los dos. Los jobs que instalan corren además «busqueda-de-ejecutables», el
  control positivo con ejecutables falsos.

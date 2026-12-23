<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/marca/logo-oscuro.svg">
    <img src="docs/marca/logo-claro.svg" alt="QAtlas" width="320">
  </picture>
</p>

# QAtlas

**Aplicación de escritorio para testing de aplicaciones web: local-first, cifrada y sin telemetría.**

## In English

QAtlas is a desktop app (Windows x64) that scans an authorized web application for errors and for
accessibility, performance and security issues, and turns each failure into a bug report with evidence.
Everything stays encrypted on your machine; nothing leaves it unless you export it. Every security control has
an automated test, and the installer is built, tested and attested in CI.

![QAtlas scanning the demo site: live progress, findings by severity, a screenshot with the password masked, and the blocked connections](docs/recorrido.gif)

What the tests found during phase 1, one line each (details in Spanish below):

- **A stale npm CDN copy:** signature checks failed now and then because the registry's CDN served an old
  attestation response; the check was never relaxed, the cause was proven and reported to npm.
- **Executables looked up by name:** Playwright kills Chromium through `cmd` and `taskkill`, which Windows looked
  up first in a user-writable folder; four layers now prevent it, each tested with planted fake executables.
- **A late answer masking the wrong screenshot:** a delayed masking reply could apply to the next capture and
  leave a secret visible; replies now carry their request number.
- **A secret mirrored into the DOM:** React copied password values into the HTML `value` attribute; sensitive
  fields are now uncontrolled and emptied on submit and unmount.
- **Basic auth sent across a redirect:** Chromium forwards the `Authorization` header to another origin; basic
  auth moved to phase 2 and a `test.fail` keeps reproducing the leak.
- **A positive control passing for the wrong reason:** the OCR check of this very GIF first "found" a path only
  because a generic username was on screen; it now proves it reads the paths themselves.

[Seguí en español ↓](#qué-es-qatlas)

## Qué es QAtlas

QAtlas escanea una aplicación web autorizada y encuentra errores HTTP, links rotos, errores de JavaScript y
problemas de accesibilidad, de rendimiento y de seguridad. Cada falla queda con su evidencia (captura con los
datos sensibles tapados, video del tramo, traza y HAR) y se convierte en un reporte de bug para exportar.

Todo se procesa y se guarda en el equipo, cifrado. Ningún dato sale salvo por una acción explícita del usuario:
sin telemetría, sin CDNs, y con un proxy de salida que solo deja pasar los dominios del proyecto.

> **Estado:** fase 1 cerrada, versión 0.1.0 para Windows x64. La importación desde Excel y la ejecución manual y
> UAT llegan en la fase 2 ([lo que pasó a la fase 2](docs/fase-2.md), [notas de la 0.1.0](docs/versiones/0.1.0.md)).

## Por qué

- Los casos de prueba y los scripts de UAT viven en Excel, desconectados de la automatización.
- Las herramientas de testing en la nube obligan a subir URLs, credenciales y capturas de sistemas internos a
  servidores de terceros.
- Arreglar un bug y romper otra cosa es habitual cuando no hay una regresión repetible.

## Instalación

1. Bajá de la release `QAtlas-0.1.0-instalador-x64.exe` y `SHA256SUMS`.
2. **Verificá el instalador antes de abrirlo** (abajo).
3. Ejecutalo. Se instala para toda la máquina, en Program Files, y pide permiso de administrador. Crea una regla
   de firewall de entrada para el navegador de pruebas; si no puede crearla, se cancela.

### El aviso de SmartScreen

Windows va a mostrar «Windows protegió tu PC» y, al pedir permiso, «Editor: desconocido». Aparece porque **el
instalador no está firmado**: no hay certificado de firma de código (D15,
[ADR 051](docs/decisiones/051-instalador-de-windows.md)), y SmartScreen desconfía de lo que no tiene firma ni
reputación. No es un error del instalador, pero tampoco una garantía: antes de elegir «Más información» →
«Ejecutar de todos modos», comprobá las dos cosas de abajo.

### Verificar el instalador

**La suma SHA-256**, contra `SHA256SUMS` de la misma release:

```powershell
# PowerShell: el valor tiene que ser el de la línea del instalador en SHA256SUMS.
Get-FileHash .\QAtlas-0.1.0-instalador-x64.exe -Algorithm SHA256
```

```bash
# Git Bash, Linux o macOS
sha256sum --check --ignore-missing SHA256SUMS
```

**La atestación de procedencia**, con la [CLI de GitHub](https://cli.github.com/): prueba que el instalador salió
del workflow de versión de este repositorio, con el tag de la versión, en un runner de GitHub.

```bash
gh attestation verify QAtlas-0.1.0-instalador-x64.exe \
  --repo naiaraf-dev/qatlas-app \
  --signer-workflow naiaraf-dev/qatlas-app/.github/workflows/version.yml \
  --source-ref refs/tags/v0.1.0 \
  --deny-self-hosted-runners
```

El SBOM (`QAtlas-0.1.0-sbom.cdx.json`, CycloneDX) lista las dependencias de la app y se verifica igual. La app no
se actualiza sola ni consulta si hay versiones nuevas (D16).

## Seguridad primero

La seguridad no se agrega al final: es lo primero que se construye, y cada control tiene su test. Ninguna tarea
está terminada si la suite de seguridad no pasa. Los tests de `security-tests/` y los unitarios corren con
Vitest en cada `check`; los de `e2e/`, sobre la app compilada en el CI; y las pruebas del instalado, sobre el
instalador en un runner de Windows.

| Control                                                                                                       | Test                                                                                                        |
| ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Interfaz en sandbox, sin Node, con aislamiento de contexto y sin permisos del navegador                       | TS-07 `ts-07-electron-config.test.ts`                                                                       |
| Content Security Policy estricta (`connect-src 'none'`, sin `data:` ni `blob:`)                               | `bundle.e2e.ts`, `componentes.e2e.ts`                                                                       |
| Red de la interfaz: denegar por defecto, con registro                                                         | TS-03 `ts-03-network-ui.test.ts`                                                                            |
| Protocolo propio `app://`, protegido contra path traversal                                                    | `app-protocol.test.ts`                                                                                      |
| IPC tipado: valida origen, entrada **y salida**; canales cerrados con la bóveda bloqueada                     | TS-08 `ts-08-ipc.test.ts`                                                                                   |
| Bóveda con Argon2id, AES-256-GCM, HKDF y SQLCipher; desbloqueo con freno                                      | TS-02 `ts-02-base-cifrada.test.ts`, `packages/crypto`, `boveda/freno.test.ts`                               |
| Bloqueo manual, por inactividad, al suspender y al cerrar; nada accesible después                             | TS-09 `ts-09-bloqueo.test.ts`, `boveda-inactividad.e2e.ts`                                                  |
| Borrado criptográfico de proyectos, evidencias y reportes                                                     | TS-10 `ts-10-*.test.ts`                                                                                     |
| Datos fuera de carpetas sincronizadas                                                                         | `security/data-dir.test.ts`                                                                                 |
| Credenciales con cifrado de campo; ningún canal devuelve el secreto; campos sin reflejo en el HTML            | `secreto-credenciales.test.ts`, `campos-sensibles.test.ts`                                                  |
| Proxy de salida: solo dominios y puertos del proyecto, DNS rebinding, sin interceptar TLS                     | TS-03 `red/proxy.test.ts`, `contencion.e2e.ts`                                                              |
| Contención del crawler: links, redirecciones, WebSockets y service workers no llegan a destino                | TS-04 `contencion.e2e.ts`, `sandbox-fugas.test.ts`                                                          |
| Solo lectura: sin escrituras HTTP ni botones excluidos                                                        | TS-05 `ejecuciones.e2e.ts`, `escaneo-oraculo.e2e.ts`                                                        |
| Runner en su proceso, sin claves, con entorno cerrado; ningún ejecutable buscado en una carpeta escribible    | `runner-aislamiento.test.ts`, `runner-busqueda-de-ejecutables.test.ts`                                      |
| Navegador de pruebas verificado por hash, con su sandbox, sin escuchar fuera de loopback ni guardar descargas | `navegador-verificado.test.ts`, `webrtc-sin-escucha.e2e.ts`, `descargas.e2e.ts`                             |
| Login en un contexto aparte que nunca graba, también el asistido                                              | TS-06 `ts-06-login-asistido.e2e.ts`, `escaneo-autenticado.e2e.ts`                                           |
| Redacción y detector de secretos en todo lo que se guarda o se muestra; logs solo técnicos                    | TS-01 `ts-01-canario.e2e.ts`, `redaccion.test.ts`, `registro.test.ts`                                       |
| Evidencias en memoria y cifradas; capturas con contraseñas y secretos tapados (OCR con testigo)               | TS-01 y TS-06 `evidencias.e2e.ts`, `ocr-testigo.test.ts`                                                    |
| Visor sin renderizar el sitio: imágenes en un canvas                                                          | `evidencias-app.e2e.ts`                                                                                     |
| Huella de cada hallazgo con HMAC del proyecto; regresiones solo con la misma cobertura                        | `hallazgos/huella.test.ts`, `regresiones.e2e.ts`                                                            |
| Exportaciones sin metadatos ni software de origen; tapar destruye                                             | TS-14 `ts-14-metadatos.test.ts`, `reportes.e2e.ts`                                                          |
| Reporte HTML de un solo archivo, sin JavaScript ni pedidos                                                    | `reportes-ejecucion.e2e.ts`                                                                                 |
| Paquete cifrado con contraseña que nunca llega a la interfaz; importación aislada y de solo lectura           | `paquetes.e2e.ts`, `importador-aislamiento.test.ts`                                                         |
| Módulos nativos compilados desde el tarball y verificados por hash en dos runners                             | `nativos-compilados.test.ts`, `nativos-integridad.test.ts`                                                  |
| Scripts de instalación bloqueados; firmas y procedencia de cada paquete                                       | `scripts-de-instalacion.test.ts`, `atestaciones-npm.test.ts`                                                |
| Instalador: herramientas por hash, guardia de procesos, fuses, contenido exacto y carpeta protegida           | `instalador-herramientas.test.ts`, `fuses.test.ts`, `ejecutables-instalados.test.ts`, pruebas del instalado |
| La app rechaza la depuración remota                                                                           | `depuracion-remota.test.ts`, prueba «depuracion-instalado»                                                  |
| Regla de firewall y aviso de firewall apagado, sin lanzar más proceso que `reg.exe`                           | `firewall.test.ts`, pruebas «firewall» y «sin-regla»                                                        |
| Ningún dato de la autora ni de su equipo en el repositorio (tampoco en el GIF)                                | `privacidad-repo.test.ts`, OCR de `readme.recorrido.ts`                                                     |

Detalle: [SECURITY.md](SECURITY.md) · [modelo de amenazas](docs/modelo-de-amenazas.md) ·
[especificación, sección 3](docs/especificacion-qatlas.md).

## Lo que encontraron los tests

Los tests no solo confirmaron lo que ya funcionaba. Estos son casos reales de la fase 1:

- **Una copia vieja en el CDN de npm.** `npm audit signatures` fallaba a veces con `EMISSINGSIGNATUREKEY` en
  `pkijs@3.4.3`: 3 de 6 corridas en un día. Un paso de diagnóstico mostró que el CDN del registro servía una copia
  de la respuesta de atestaciones generada 8 segundos después de publicar, cuando todavía no figuraba la
  atestación de publicación. Las firmas nunca se aflojaron: se documentó cuándo se puede relanzar y se reportó a
  npm. Con `electron-publish@26.18.0` apareció otra copia mala, que se resolvió subiendo de versión
  ([ADR 044](docs/decisiones/044-e2e-en-partes.md)).
- **Ejecutables buscados por nombre.** Al cerrar un Chromium a la fuerza, Playwright lanza `cmd` y `taskkill` sin
  ruta, y Windows los buscaba primero en la carpeta de trabajo del runner: el perfil, donde el usuario puede
  escribir. Un `cmd.exe` puesto ahí corría dentro de QAtlas. Se reprodujo con ejecutables falsos compilados en el
  momento. Ahora hay cuatro capas, y un test prueba que cada una sola alcanza
  ([ADR 017](docs/decisiones/017-aislamiento-del-runner.md)).
- **Una respuesta tardía que tapaba otra captura.** Antes de cada captura, el proceso principal le dice al runner
  qué textos tapar. Una respuesta que llegaba tarde podía aplicarse a la captura siguiente y tapar otros elementos,
  dejando un secreto a la vista. Ahora cada respuesta lleva el número de su pedido, y el test de la carrera falla
  sin él.
- **Un secreto reflejado en el DOM.** Un campo de contraseña controlado por React copiaba su valor al atributo
  `value`, legible en el HTML de la interfaz. Los campos sensibles pasaron a un componente no controlado que se
  vacía al enviar, al desmontar y al salir de la página.
- **La autenticación básica en una redirección.** Si el sitio redirige a otro origen, Chromium le manda el
  `Authorization` que puso la ruta. La básica pasó a la fase 2 y un `test.fail` reproduce la fuga: si un día deja de
  fugar, el test avisa ([ADR 025](docs/decisiones/025-estrategias-de-login.md)).
- **Un control positivo que pasaba por la razón equivocada.** El OCR que revisa este mismo GIF «encontraba» una
  ruta de la máquina, pero solo porque el nombre de usuario era una palabra común que también aparecía en pantalla:
  el aviso de prueba todavía no estaba dibujado. Ahora espera a verlo y prueba que lee las rutas
  ([ADR 052](docs/decisiones/052-gif-del-readme.md)).

## Diseño

Sistema de diseño «Índigo»: un sistema, dos modos (claro y oscuro), que por defecto sigue al sistema operativo. El
GIF muestra el modo claro; esta es la pantalla de inicio en el oscuro.

![QAtlas en modo oscuro: la pantalla de inicio](docs/captura-oscuro.png)

## Stack

Electron · React 19 + TypeScript · Vite · Tailwind CSS (tokens propios, Inter y JetBrains Mono empaquetadas) ·
Zod · SQLite + SQLCipher · Drizzle · Playwright (motor de pruebas, con su Chromium verificado) · Vitest ·
electron-builder con NSIS.

## Estructura

```
apps/
  desktop/          App Electron: main (seguridad, IPC), preload (puente mínimo), renderer (React)
  sandbox-site/     Sitio de prueba con errores y trampas plantadas (nunca se empaqueta)
packages/
  shared/           Contrato IPC con Zod, compartido por todos los procesos
  crypto/           Esquema de claves, cifrado de archivos y de campos
  db/               SQLCipher, esquema, migraciones, archivo sellado y copia de seguridad
  runner/           Proxy de salida, runner y motor de pruebas
  redaction/        Redacción y detector de secretos
  importers/        Lo que llega de afuera, en un proceso aislado
security-tests/     Suite de seguridad (obligatoria en el CI)
e2e/                QAtlas probándose a sí misma con Playwright
docs/               Especificación, modelo de amenazas, decisiones técnicas y versiones
```

## Desarrollo

Requisitos: Node.js 22.15 o más nuevo, el npm fijado en `packageManager` (con Corepack), Git y Windows 10/11 x64
([plataformas](packages/crypto/README.md#plataformas)).

```bash
npm run setup               # npm ci + scripts de instalación permitidos (binario de Electron, verificado)
npm run navegador:instalar  # el Chromium de Playwright, verificado por hash
npm run dev                 # app en modo desarrollo
```

| Comando                           | Qué hace                                                                    |
| --------------------------------- | --------------------------------------------------------------------------- |
| `npm run check`                   | Formato, módulos nativos, lint, tipos, tests, cobertura y Electronegativity |
| `npm test`                        | Tests unitarios y suite de seguridad                                        |
| `npm run build`                   | Compila la app                                                              |
| `npm run test:e2e:area -- <área>` | E2E de un área, más el smoke (después de `build`)                           |
| `npm run test:e2e`                | Toda la suite E2E (el CI la corre en cinco partes)                          |
| `npm run test:crypto:electron`    | Crypto, base y proyectos, dentro de Electron                                |
| `npm run audit:deps`              | Auditoría de dependencias                                                   |

## Documentación

- [Especificación funcional, técnica y de seguridad](docs/especificacion-qatlas.md)
- [Modelo de amenazas](docs/modelo-de-amenazas.md) · [SECURITY.md](SECURITY.md)
- [Notas de la versión 0.1.0](docs/versiones/0.1.0.md) · [Fase 2](docs/fase-2.md)
- [Decisiones técnicas](docs/decisiones/) · [Dependencias y alertas](docs/seguridad/dependencias.md)
- [Sistema de diseño](docs/diseno/sistema-de-diseno.md) · [Cómo contribuir](CONTRIBUTING.md)

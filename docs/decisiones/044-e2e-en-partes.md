# 044 — E2E en partes paralelas, etiquetas y corridas nocturnas

- **Estado:** aceptada
- **Fecha:** 2026-11-25

## Contexto

La suite E2E tiene 198 tests y tarda unos 15 minutos en una máquina. Una corrida completa local se cortó
dos veces por falta de memoria, y faltan la fase 1 y otras tres: la suite va a seguir creciendo. Hacía
falta que dejara de depender de una sola máquina.

## Decisión

**Etiquetas.** Todo test lleva al menos una: `@seguridad`, `@lento`, `@ocr`, `@interfaz`, `@smoke` (con la
opción `tag` de Playwright). `security-tests/e2e-etiquetas.test.ts` lo verifica con la lista de Playwright
(`--list`), la misma que usa al correr.

**Scripts.**

- `test:e2e:smoke`: los tests `@smoke` (la app abre desde `app://`, sin Node, con sus protecciones y su
  CSP). 11 tests, unos 12 s.
- `test:e2e:area -- <patrón>`: los archivos cuyo nombre coincide con el patrón, más el smoke.
- `test:e2e:parte -- <n>`: una parte del CI.
- `test:e2e`: la suite completa, como antes.

**Partes explícitas, no solo `--shard`.** Playwright reparte `--shard` por cantidad de tests, con cada
archivo entero y en orden alfabético. Con unos pocos archivos largos quedaba muy desparejo (con los tiempos
medidos: 492 s y 201 s en dos partes; 475 s, 50 s y 168 s en tres). Tiene una variable interna para
ponderar (`PWTEST_SHARD_WEIGHTS`), pero no está documentada. Las partes se definen en
`scripts/e2e-partes.mjs`, por archivo y etiqueta:

1. **rápidos:** todo lo que no es `@lento` ni `@ocr`. Un archivo nuevo entra acá sin tocar nada.
2. **Bóveda: inactividad:** `boveda-inactividad.e2e.ts` (TS-09, esperas reales de más de un minuto).
   Se separó de `boveda.e2e.ts`: esos tests dependían del orden del archivo y no podían correr solos.
3. **contención: solo lectura:** el bloque TS-05 de `contencion.e2e.ts`, con escaneos reales.
4. **ejecuciones y escaneos.**
5. **OCR y evidencias.**

Cada test cae en exactamente una parte (lo verifica el mismo test). Una parte que crezca puede llevar
además `shard` y se reparte con `--shard`.

**CI.** Un job por parte (`E2E n/5 · nombre`), en paralelo después de `calidad`, con la preparación común
en `.github/actions/preparar-e2e`. Cada parte deja un reporte `blob` (siempre) y sus `test-results` (si
falla), y escribe su duración y la memoria de cada archivo en el resumen del job. `E2E · reporte unificado`
junta los reportes en uno HTML y falla si alguna parte falló. Los tests de crypto en Electron corren una
vez, en la parte 1.

**Nocturno** (`.github/workflows/nocturno.yml`): la suite completa con `--repeat-each=3` y
`failOnFlakyTests`, en las mismas partes, todos los días y a mano. Si falla, abre un issue con la etiqueta
`e2e-nocturno` (o comenta en el abierto), solo con la rama, el commit y el enlace a la corrida. Reemplaza
las «3 corridas seguidas» locales.

**Localmente** (CLAUDE.md): `check` siempre; del E2E, el área tocada más el smoke. La suite completa la
confirma el CI.

**Limpieza.** Cada archivo termina con `vigilarProcesos` (desde la rama anterior): sigue por PID y hora de
creación los procesos que lanzó, falla si queda alguno vivo y registra la memoria libre al empezar, la
mínima y al terminar.

## Mediciones locales

En una máquina con 15,3 GB, de a una parte por vez (sin la preparación del CI). La memoria es la libre
del sistema entero, con lo demás que estuviera abierto.

| Parte                        | Tests | Duración |           Memoria libre mínima |
| ---------------------------- | ----: | -------: | -----------------------------: |
| 1 · rápidos                  |   123 |    147 s |           4,22 GB (contención) |
| 2 · Bóveda: inactividad      |     2 |    177 s |                        4,80 GB |
| 3 · contención: solo lectura |     9 |    152 s |                        4,76 GB |
| 4 · ejecuciones y escaneos   |    43 |    310 s |              3,81 GB (escaneo) |
| 5 · OCR y evidencias         |    21 |    145 s | 4,12 GB (evidencias en la app) |

En el CI, en paralelo, la duración la marca la parte 4, más la preparación de cada job (instalar, build y
Chromium). La duración real de cada parte queda en el resumen de su job desde la primera corrida.

## Caché de Electron y del navegador (agregado el 2026-11-27)

Cada una de las cinco partes, y cada job del nocturno, descargaba el binario de Electron y el Chromium de
Playwright; una descarga falló con un 504 de GitHub. La acción `preparar-e2e` usa `actions/cache` (fijada
por SHA, con `restore` y `save` por separado) para:

- la caché de `@electron/get` (`~/.cache/electron`, con `electron_config_cache`), con la clave
  `electron-<sistema>-<arquitectura>-<versión exacta>`;
- la carpeta de la revisión de Chromium (`~/.cache/ms-playwright/chromium-<revisión>`), con la clave
  `chromium-<sistema>-<arquitectura>-playwright-<versión exacta>-<revisión>`. Solo esa carpeta: es la que
  tiene el hash registrado (ADR 020).

Las claves son exactas, sin `restore-keys`: una versión nueva no restaura la anterior.

### Las verificaciones no cambian

- **Electron:** antes del script de instalación, `scripts/verificar-cache-electron.mjs` compara cada archivo
  de la caché que figura en `checksums.json` del paquete `electron` (que llega por el lockfile, con su
  integridad) con su SHA-256. Si uno no coincide, falla y no se instala nada. `@electron/get` también lo
  compara, pero ante una diferencia vuelve a descargar sin avisar; acá una caché alterada es un incidente y
  frena el job.
- **Chromium:** `npm run navegador:verificar` compara la carpeta con el hash registrado, venga de la
  descarga o de la caché. Ya corría antes de los tests; ahora también inmediatamente después de instalar.
- **Qué se guarda:** si la clave no estaba, se guarda inmediatamente después de verificar, antes del build y de
  cualquier test. Así se guarda lo verificado, no lo que haya quedado al final del job.

### Riesgo de envenenamiento de la caché, y por qué es aceptable

Quien pueda escribir una entrada de la caché podría dejar un Electron o un Chromium alterados para los
jobs siguientes.

- **Quién puede escribir:** GitHub separa las cachés por rama. Un PR, aunque venga de un fork, escribe en el
  ámbito de su propia rama y puede leer las de la rama base, pero no escribir en ellas. Una entrada de
  `develop` o `main` solo la escribe un job de esa rama. Las entradas no se pisan: una clave existente
  no se vuelve a guardar.
- **Qué pasa si igual llega una alterada:** no se usa. El binario de Electron se compara con
  `checksums.json`, que no viene de la caché sino del lockfile, y Chromium con el hash del repo. Para que
  pase, habría que alterar a la vez la caché y lo versionado, y lo versionado se revisa en el PR.
- **Lo que no cubre:** es la misma confianza en el primer uso de la ADR 020. Si la primera descarga ya
  hubiera sido alterada, el hash registrado sería el alterado; la caché no cambia eso.
- **Si falla una verificación:** el job se frena. Hay que borrar esa entrada (Actions → Caches) y averiguar
  cómo llegó ahí antes de volver a correr.

## Firmas de npm y la caché de npm (agregado el 2026-11-27)

En `develop`, `npm audit signatures` falló dos veces seguidas con `EMISSINGSIGNATUREKEY`:
«enhanced-resolve@5.27.0 has attestations but no corresponding public key(s) can be found».

- **El paquete está bien.** `enhanced-resolve` 5.27.0 llega por `@tailwindcss/vite` → `@tailwindcss/node`
  (desde la actualización a Tailwind 4.3.5). Su firma del registro y su atestación de publicación usan la
  clave `SHA256:DhQ8wR5APBvFHLF/+Tc+AYvPOdTpcIDqOhxsBHRwC7U`, que el registro publica (en su API y en el
  repositorio TUF de sigstore) para firmas y para atestaciones, sin vencimiento. Con una caché vacía, npm
  10.9.3 verifica los 266 paquetes.
- **No es nuestra versión de npm.** npm 10.9.11, la última 10.9.x, busca las claves de las atestaciones de
  la misma manera; ese error sale cuando la respuesta de atestaciones no trae un `keyid` que coincida.
- **El mecanismo: una respuesta incompleta, guardada en caché.** El registro sirve las atestaciones con
  `Cache-Control: max-age=31557600` (un año). npm las guarda en su caché, y `actions/setup-node` (`cache:
npm`) la restaura en cada corrida con el mismo lockfile. Si una vez llegó una respuesta sin la atestación
  de publicación (un problema pasajero del registro), cada corrida la reusa: por eso el reintento también
  falló. Se reprodujo en local con una caché así: el mismo error y el mismo mensaje.
- **Qué se hizo, sin desactivar nada:**
  - `npm audit signatures --prefer-online`: npm revalida con el registro lo que tiene en caché, y verifica
    contra lo que el registro sirve hoy. La verificación es la misma.
  - Antes, `scripts/diagnostico-atestaciones.mjs` muestra las respuestas de atestaciones que trae la caché
    y marca las incompletas. Solo lee; con eso la próxima corrida confirma si la caché tenía la respuesta
    incompleta.
- **El diagnóstico también después (2026-12-22).** En el PR de la semana 10a falló igual con
  `pkijs@3.4.3` (que llega con electron-builder), con la caché vacía: npm recibió la respuesta fresca del
  registro, y el diagnóstico de antes no vio nada. En local, con caché vacía y npm 10.9.3 y 10.9.9 (la del
  CI), se verifica con la clave vigente. Por eso, si las firmas fallan, el diagnóstico corre otra vez después
  (`if: failure() && steps.firmas.outcome == 'failure'`) y muestra lo que npm acaba de recibir. La caché de
  un job que falla no se guarda (`setup-node`: `post-if: success()`), así que el reintento la vuelve a pedir.
  Un test exige los dos pasos alrededor de las firmas, con controles.
- **Si con datos frescos igual fallara,** el problema sería del registro: entonces se evalúa una excepción
  acotada a ese paquete y versión, con vencimiento y el reporte del problema, y se consulta antes.
- **El caso de `pkijs@3.4.3` (2026-12-22): una copia vieja en el CDN del registro (comprobado).** Con el mismo
  lockfile y sin respuestas de atestaciones en la caché antes de las firmas, fallaron 3 de las 6 corridas del día:
  - **03:26 UTC (run 50963093999):** falló con `EMISSINGSIGNATUREKEY` en `pkijs@3.4.3` (todavía con npm 10.9.9).
  - **05:23 UTC (run 50980474218):** falló igual, con npm 10.9.3 por Corepack. La respuesta recibida: solo
    `slsa.dev/provenance/v1`, sin la atestación de publicación y sin `keyid`.
  - **09:21 UTC (run 51021053145):** las firmas pasaron.
  - **15:20 UTC (run 51094241848):** pasaron; `pkijs@3.4.3` llegó completa, con `last-modified` del 2026-11-24
    10:25:15 GMT.
  - **16:21 UTC (run 51108112874):** pasaron.
  - **17:07 UTC (run 51118415338):** falló. La respuesta mala, con `last-modified` del **2026-10-21 12:54:08 GMT**:
    solo la procedencia, sin la atestación de publicación ni `keyid`.
  - **Los tiempos del 2026-10-21 (UTC),** del registro y de Rekor: la procedencia se registra a las 12:51:11, la
    versión se publica a las 12:53:58 y la atestación de publicación se registra a las 12:54:00. La copia mala
    se generó 8 segundos después, antes de que el registro listara la atestación de publicación.
  - **Las copias completas** que se vieron: `last-modified` del 2026-10-21 13:18:33, del 2026-11-24 10:25:15 y
    del 2026-12-22 03:34:38 GMT, todas con la atestación de publicación y `SHA256:DhQ8…`.
  - **Por qué a veces sí y a veces no:** el registro sirve las atestaciones con `Cache-Control` de un año, y
    Cloudflare tiene guardadas varias copias de la misma URL (`CF-Cache-Status: HIT`, `Age` de semanas); cuál
    toca depende del nodo y de los encabezados del pedido (supuesto sobre el reparto, no sobre las copias).
  - **No hay forma de saltear la copia desde el cliente:** un parámetro en la URL, `Cache-Control: no-cache` y
    `Pragma: no-cache` devuelven igual una copia guardada (Cloudflare ignora el parámetro y no revalida). npm
    no puede pedir la respuesta completa, y verificar `pkijs` por otro lado sería criptografía propia o una
    dependencia nueva. `npm audit signatures` tampoco excluye un paquete. Lo que corresponde es que npm borre
    esa copia de su CDN.
  - **Reportado a npm por la autora el 2026-12-22,** con la URL, las dos copias y los tiempos. Sin respuesta
    todavía. Mientras tanto, se aplica la regla de abajo: es el patrón que permite relanzar.
- **Cuándo se relanza el job si «Firmas de los paquetes» falla.** Solo si el diagnóstico de después muestra
  este patrón: un paquete cuya respuesta llegó sin la atestación de publicación, cuando en otras corridas
  llega completa. Ese paquete y su versión se anotan acá con la fecha de la corrida. Cualquier otro error de
  las firmas (otro código, una firma que no coincide, una clave desconocida en una atestación completa, o una
  respuesta incompleta que se repite en cada corrida) no se relanza: se diagnostica. Las firmas nunca se
  saltean, se pasan a advertencia ni se excluye un paquete sin consultar.
- **El caso de `electron-publish@26.18.0` (2026-12-22): otra copia mala en el CDN, con otro síntoma.** Es aparte
  del de `pkijs` y no es el patrón que permite relanzar.
  - **El error:** `FETCH_ERROR`, «invalid json response body … Unexpected token 'O', "OK"». La respuesta de
    atestaciones de `electron-publish@26.18.0` (llega con electron-builder 26.18.0, por `app-builder-lib`) trae
    solo el texto `OK`, no JSON.
  - **Comprobado:** 2 de 2 corridas del día desde el CI la recibieron, las dos con `last-modified` del
    **2026-11-24 21:53:42 GMT**: la del PR de Dependabot #56 (19:17 UTC, run 51146835066) y la del PR #57 (20:57
    UTC, run 51167884858). Desde otra red, la misma URL devuelve el JSON completo (atestación de publicación con
    `SHA256:DhQ8…` y procedencia), con `last-modified` del 2026-12-22. El paquete se publicó el 2026-10-20: la
    copia mala es de 35 días después, así que no es la carrera de la publicación de `pkijs`.
  - **Supuesto:** el nodo del CDN que atiende a los runners de GitHub guardó una respuesta de error del origen y
    la sigue sirviendo con el `Cache-Control` de un año.
  - **No se relanza:** la respuesta no es una atestación incompleta sino un cuerpo que no es JSON, y se repitió en
    las dos corridas con la misma copia. Frena las firmas de todo PR y del nocturno mientras npm no la borre.
  - **Para reportar:** el texto para sumarlo al reporte a npm está listo; lo manda la autora.

## Cuando no corre ninguna parte

Si falla el job de calidad, las partes del E2E no corren. El reporte unificado lo dice
(«No corrió ninguna parte del E2E porque falló el job…») en vez de caerse con «Directory does not exist».
Si las partes corrieron pero ninguna subió su reporte, también lo dice.

## El nombre de las partes salteadas (decidido el 2026-11-27)

Si falla el job de calidad, las partes se saltean y GitHub las muestra como
«E2E ${{ matrix.numero }}/5 · ${{ matrix.nombre }}»: un job con matriz que se saltea por su `needs` no
expande la matriz. Se puede evitar con cinco jobs explícitos, pero **se deja así a propósito**:

- Con la matriz salteada, los checks obligatorios «E2E 1/5 · rápidos», etc. no se reportan: quedan
  **pendientes y bloquean** el merge.
- Con jobs explícitos, un job salteado se reporta como «skipped», y la protección de ramas lo cuenta como
  **exitoso**. Se prefiere que un E2E que no corrió bloquee, antes que verlo como aprobado.
- Sacar `needs: calidad` tampoco: el E2E correría paquetes antes de verificar sus firmas y sus binarios.

## Estado compartido y partes (2026-11-27)

El test de axe de `reportes.e2e.ts` era el único `@interfaz` sin `@lento`: fue a «rápidos», solo, mientras
los otros cuatro del archivo iban a «OCR y evidencias», y fallaba porque esperaba el editor que dejaban
abierto. Ya había pasado con la inactividad de la bóveda. Dos cambios:

- **Un archivo en modo serial cae entero en una parte.** La excepción es un `describe` que prepara su propio
  estado en su `beforeAll`: se declara en `GRUPOS_INDEPENDIENTES` (`scripts/e2e-partes.mjs`), con el
  motivo, y cae entero en una. Hoy hay uno: el bloque TS-05 de `contencion.e2e.ts`. El test verifica la
  regla, que cada grupo declarado existe, y tiene un control con el caso de los reportes.
- **Cada test prepara lo que necesita**, aunque su archivo sea serial: así se puede correr solo con
  `--grep`. Los archivos cuyos tests son pasos de una historia (`regresiones.e2e.ts`, numerados) son la
  excepción documentada en su encabezado.

## Lanzamientos lentos en el CI (2026-12-23)

En el CI #139 (el push del merge de la semana 10b a `develop`), el primer lanzamiento de la app en las partes 1 y 2
se pasó de los 20 s de `LIMITE_LANZAMIENTO_MS`, en Linux, y en el reintento pasó: quedaron inestables y
`failOnFlakyTests` frenó el run. El mismo código pasó en el PR (#138, unos 6 s) y en el nocturno. El registro mostraba
que Electron y Chromium habían arrancado, y después nada: la app no registraba nada al arrancar, así que no se sabía
dónde se trabó. No se relanza ni se sube el límite: se agregó diagnóstico.

- `lanzarApp` imprime cuánto tardó cada lanzamiento (`[lanzamiento] lista en N ms, primera ventana en M ms`) y, si
  falla, a los cuántos ms.
- La app registra la línea de tiempo del arranque (`main/arranque.ts`): `arranque.registro`, `.listo`,
  `.servicios`, `.ventana` y `.ventana-cargada`, solo con los milisegundos desde que arrancó el proceso. Salen por
  la salida de error, que el registro del lanzamiento ya muestra sin rutas.
- Si vuelve a pasar, con eso se ve en qué fase se trabó, y se corrige la causa.

## Verificación

- `security-tests/e2e-etiquetas.test.ts`: etiquetas, cada test en una sola parte, y las partes del CI y
  del nocturno iguales a las de `scripts/e2e-partes.mjs`.
- `security-tests/e2e-procesos.test.ts`: la vigilancia al final de cada archivo, con control positivo.
- `security-tests/cache-ci.test.ts`: una caché de Electron o de Chromium alterada hace fallar la
  verificación, con control positivo (sin alterar, pasa).
- `security-tests/acciones-ci.test.ts`: toda acción de terceros fijada por SHA; la caché, con clave exacta,
  verificada antes de usarse y guardada recién después de verificar.
- `security-tests/atestaciones-npm.test.ts`: el diagnóstico distingue una respuesta de atestaciones completa
  de una incompleta, sobre una caché con la forma de la de npm.
- Los workflows se validaron contra el esquema de GitHub Actions.

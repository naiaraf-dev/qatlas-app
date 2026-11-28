# 050 — Paquete cifrado `.qatlas-paquete`

- **Estado:** aceptada
- **Fecha:** 2026-11-28

## Contexto

La 3.9 ofrece un paquete cifrado «con contraseña de un solo uso» para compartir la evidencia completa con otra
persona que use QAtlas. ENT-01 pide procesar lo que llega en un proceso aislado, sin la clave maestra ni red;
ENT-08, verificar integridad y versión antes de descifrar e importar a un proyecto nuevo. La ADR 048 fijó la
extensión (`.qatlas-paquete`) y que «un solo uso» es una contraseña nueva por paquete.

## Decisión

### Formato y criptografía (sin criptografía nueva)

- **Cabecera** (78 bytes): `QATP`, versión, parámetros de Argon2id, salt, semilla e ID del paquete. **Cuerpo**:
  el formato de archivo STREAM de `@qatlas/crypto`, sobre un ZIP propio con `manifest.json`.
- **Clave:** Argon2id (los parámetros de la bóveda) sobre la contraseña, y HKDF con `info` propio
  (`qatlas/v1/paquete`), separada de la KEK de la bóveda. Los parámetros y el salt cambian la clave; la
  semilla y el ID (con la versión) entran en la clave del cuerpo: **cambiar cualquier campo de la cabecera
  hace que el primer bloque no se autentique**. Los parámetros se validan contra el piso y el techo antes de
  derivar. La versión se mira antes que nada.
- **Contraseña:** 128 bits al azar, en base32 y en grupos de 4 (26 caracteres). **Nueva por paquete**, se
  muestra **una sola vez** en un diálogo del proceso principal (nunca viaja a la interfaz, ninguna respuesta
  la trae) y se puede copiar como sensible (30 segundos; tal cual, sin la redacción, que la taparía). El
  diálogo pide mandarla por otro canal que el paquete. QAtlas no la guarda.

### Importar (ENT-01, ENT-06, ENT-08)

1. La contraseña tiene la forma de una de paquete, o se rechaza antes de abrir nada.
2. El proceso principal elige el archivo, mira su tamaño **antes de leerlo**, lee la cabecera y deriva la
   clave.
3. **Proceso aislado** (`utilityProcess`, entorno vacío, `--max-old-space-size=512`): recibe los bytes y la
   clave derivada, **nunca la contraseña ni la clave maestra**, y la pone en cero; el principal pone en cero
   la suya. Descifra, abre el ZIP y valida todo, y devuelve solo datos validados. No importa red, archivos,
   procesos, `electron`, la base ni Argon2id: un test estático y transitivo lo verifica.
4. **Límites:** 200 MB el paquete, 300 MB descomprimido, 2000 entradas, razón de compresión 200 por
   entrada, y por tipo (imagen 20 MB y 64 megapíxeles, JSON 10 MB, HAR 50 MB, texto 8 MB). El principal
   **corta el proceso** si pasa 2 minutos o 1 GiB de memoria (el `workingSetSize` de `app.getAppMetrics`),
   y la importación falla con ese motivo.
5. **ZIP:** solo lo que escribe QAtlas: sin comentario, campos extra, ZIP64, cifrado, descriptores ni varios
   discos; nombres cerrados y sin repetir; cabecera local igual a la central; sin solapamientos; CRC y tamaño
   verificados.
6. **Manifiesto:** esquema estricto (un campo de más lo rechaza). Cada archivo tiene que estar en el manifiesto
   con el nombre que le toca, y cada evidencia, su archivo.
7. **Cada archivo:** la imagen por su firma, **decodificada y vuelta a codificar**; el video por su contenedor y
   la firma de cada fotograma; la traza y el HAR como JSON; el texto como UTF-8 válido. Nada se ejecuta.
8. Lo que vuelve se valida otra vez con el esquema, **todo texto pasa por la redacción** (también el
   snapshot; en la traza y el HAR se cuentan las alertas sin tocar el JSON) y se guarda en un **proyecto
   nuevo, siempre** (ENT-08, actualizada), de origen «paquete», cifrado con su propia clave. Del archivo se
   guarda **solo su hash** (ENT-06).

### Lo recibido

- **Solo lectura:** el proyecto no se edita, no se autoriza, no tiene credenciales, no se escanea y su reporte
  no se edita ni se vuelve a exportar. Se puede ver y eliminar. Los servicios lo rechazan
  (`ProyectoDeSoloLectura`), aunque la interfaz no ofrezca esas acciones.
- **Todo como texto:** nada de HTML ni Markdown renderizado; las URLs no son links. Las capturas y el video,
  en un canvas, como cualquier evidencia.
- Los hallazgos recibidos **no entran a la bandeja**: su huella es un HMAC con la clave de otro proyecto. Van,
  con los detalles, cifrados en `paquete_recibido`. Las evidencias cuelgan de una ejecución de tipo
  `paquete`, que las listas no muestran.
- **No vence** mientras exista el proyecto (EVI-06).

## Consecuencias

- `packages/importers` existe: el formato, el lector de ZIP, la validación y la entrada del proceso. El PNG y
  el contenedor de video pasan a ese paquete (los usan la exportación y el importador).
- Tests: ida y vuelta; contraseña equivocada; cabecera, cuerpo y salt alterados; truncado; versión y marca;
  parámetros por debajo del piso; manifiesto con campos de más; archivos de más o de menos; firmas de
  imágenes; HAR y video inválidos; ZIP con cada forma rota; cortes por tiempo, memoria y caída. En el E2E, con
  la app real: exportar e importar por la interfaz, la contraseña solo en el diálogo, y un paquete que agota la
  memoria del proceso aislado real.
- **TS-01 sobre el PDF de verdad:** sus páginas se dibujan con el visor de PDF en una ventana **del test**
  (`plugins: true` y una sesión propia; la app nunca los usa, TS-07 lo verifica) y se leen con OCR y testigo.
  Control: un PDF con el canario a la vista sí lo muestra.

## Límites

- El proceso aislado no es un sandbox del sistema operativo: la garantía es la del motor del runner (lo que
  puede importar). Igual que el runner, queda para cuando haya aislamiento a nivel del sistema (ADR 017).
- `--max-old-space-size` no limita la memoria de los `Buffer`; por eso el principal mide la del proceso.
- Los fotogramas JPEG del video se validan por su firma, no se vuelven a codificar.

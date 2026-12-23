# 052 — GIF del README: generado en el CI, en memoria y revisado por OCR

- **Estado:** aceptada
- **Fecha:** 2026-12-23

## Contexto

El README necesita mostrar qué hace QAtlas (D13). Una grabación hecha en el equipo de la autora podría llevar su
usuario, el nombre del equipo, rutas o datos de su trabajo, y un GIF es binario: `privacidad-repo.test.ts` no lo
leía (fallaba cerrado con «formato .gif sin revisar»).

## Decisión

- **Se genera en el CI, nunca en un equipo personal:** `.github/workflows/readme-gif.yml`, solo a mano
  (`workflow_dispatch`). Arma e instala QAtlas como el job del instalador (nativos de nativos.yml, herramientas
  por hash, guardia de procesos, pruebas de lo instalado) y graba sobre la copia con la fuse de inspección
  encendida (D9). Esa copia no sale del runner: el único artefacto es el GIF.
- **Datos inventados:** el proyecto «Tienda Demo» sobre el sitio de prueba (`http://127.0.0.1:<puerto>`), con una
  contraseña maestra inventada.
- **Recorrido** (`e2e/readme.recorrido.ts`, con su configuración `playwright.recorrido.config.ts`, fuera de la suite
  E2E): el proyecto → lanzar el escaneo → progreso en vivo → resumen y hallazgos por severidad → una evidencia
  con la contraseña tapada → las conexiones bloqueadas. Unos 20 s a 8 cuadros por segundo; la espera del escaneo
  se comprime a 4 s.
- **En memoria:** los cuadros salen de `webContents.capturePage()` en el proceso principal; Playwright no graba
  traza, capturas ni video (un test lo exige). Lo único que se escribe es el GIF, con **gifenc** 1.0.3
  (dependencia de desarrollo, revisada en `docs/seguridad/dependencias.md`).
- **Control 1, OCR al generarlo:** cada cuadro que va al GIF, a resolución completa, no puede mostrar el usuario,
  el equipo, la carpeta personal, la temporal, la de datos, la del repositorio, la temporal del runner, la ruta del
  ejecutable ni «AppData». El usuario y el equipo cuentan solo si identifican algo: la misma regla que
  privacidad-repo (`scripts/valores-genericos.mjs`), porque una palabra común como «usuario» aparece en la
  interfaz; una ruta que los contenga se sigue buscando entera. **Testigo:** cada cuadro tiene que mostrar
  «Privacidad y conexiones» (la barra lateral); si no, «no se pudo comprobar». **Control positivo:** un cuadro
  aparte con la carpeta personal y la de datos escritas en la interfaz tiene que dar «secreto visible». Si algo
  falla, no se escribe el GIF.
- **Control 2, privacidad-repo:** `metadatosDe(…, '.gif')` recorre los bloques del GIF y solo admite imágenes, su
  control gráfico y el bucle de NETSCAPE2.0 (comentarios, texto plano, XMP, otras extensiones, datos después del
  final o un GIF truncado fallan). Además revisa con todas sus reglas lo que no son píxeles, y el archivo entero
  con los valores de la máquina. Los píxeles van comprimidos con LZW: un texto dibujado no queda legible en los
  bytes, por eso lo cubre el OCR.
- **Procedencia:** un job aparte, el único con `id-token` y `attestations: write`, atestigua el GIF. La autora lo
  baja y Claude lo verifica con `gh attestation verify` antes de commitearlo como `docs/recorrido.gif`.

## Lo que encontraron las pruebas

- La primera versión del control positivo pasaba por la razón equivocada: el aviso inyectado todavía no estaba
  dibujado cuando se capturaba, y el OCR solo encontraba el nombre de usuario (una palabra común que también
  aparece en el sitio de prueba). Ahora se espera a que se vea y a dos cuadros de animación, y el usuario genérico
  no cuenta: el control pasa porque lee las rutas.
- El primer run en el CI (GIF del README #1) falló cerrado por un falso positivo: la carpeta temporal del runner de
  Windows, normalizada sin separadores, queda en 6 caracteres, y con la tolerancia de 2 «Tienda Demo» la contenía.
  Ahora una ruta que normalizada tiene menos de `LARGO_RUTA_CORTA` (16) caracteres se compara solo conservando sus
  separadores, y «#» (la barra) y «1» (una barra leída como l, I o 1) cuentan como iguales. Una ruta larga se compara
  como antes y, además, con sus separadores: así se encuentra aunque el OCR lea cada barra como l, que antes eran
  caracteres de más. Ninguna ruta sale de la lista ni se sube el largo mínimo.
  - **El corte, medido:** rutas armadas con palabras comunes de rutas, contra los textos de la interfaz. La comparación
    de antes dio falsos positivos hasta 13 caracteres (de 15 de 15 rutas con 6 a 1 de 1612 con 13) y ninguno de 14 en
    adelante en la muestra (80 por largo, hasta 20). 16 es 13 más un margen. Con separadores, quedó un caso con 6
    caracteres (1 de 15), al juntar textos de varias pantallas.
  - Controles en `security-tests/ocr-rutas.test.ts`: «Tienda Demo» se marcaba con la comparación de antes y ahora no;
    una ruta corta y una larga se siguen encontrando con las barras leídas como |, l, 1 o I, con la otra barra, con
    dos letras mal leídas y sin un separador.

## Consecuencias

- El GIF se regenera solo cuando la autora lanza el workflow (por ejemplo, si cambia la interfaz).
- gifenc no se mantiene desde 2022; si hiciera falta, se reemplaza por un codificador propio (LZW y paleta fija).

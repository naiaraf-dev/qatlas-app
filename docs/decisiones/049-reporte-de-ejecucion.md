# 049 — Reporte de ejecución, paleta de los documentos, traza y HAR

- **Estado:** aceptada
- **Fecha:** 2026-11-28

## Contexto

La 6.5.1 pide un reporte de ejecución en PDF y en un «HTML interactivo de un solo archivo», con métricas y
gráficos. EXP-04 pide que el HTML se abra sin conexión y no haga pedidos. EXP-05 dejó para esta semana cómo
salen la traza y el HAR. La ADR 048 dejó los colores del HTML sueltos en hexadecimal.

## Decisión

### El reporte de ejecución

- **Un solo HTML, sin JavaScript** (`script-src 'none'`): «interactivo sin JavaScript», con `<details>` para
  las listas y anclas para las secciones. Con JavaScript habría que permitir un script por hash, y el archivo
  viaja fuera de QAtlas.
- **Nada de afuera:** CSP `default-src 'none'`, fuentes incrustadas (Inter y JetBrains Mono, como `data:`),
  sin imágenes. Las URLs del sitio probado van **como texto, nunca como link**: el único `href` es un ancla.
- **Modo claro u oscuro** por `prefers-color-scheme`. El PDF es el mismo HTML, en claro y con los
  `<details>` abiertos (uno cerrado no se imprime), por la misma `renderizarPdf` de la ADR 048.
- **Contenido:** estado, inicio, duración, páginas, hallazgos por severidad, por tipo y por aparición
  (nuevos, recurrentes, regresiones), páginas por estado HTTP, las diez páginas con más hallazgos, la lista
  de páginas, la cobertura no alcanzada (por qué se detuvo, solo lectura, exclusiones, WebGL, conexiones
  bloqueadas) y la comparación con el escaneo anterior del proyecto.
- **Menos datos del sitio:** títulos, tipos, severidades y URLs, ya redactados. **Nunca el detalle de una
  aparición**: eso va en el reporte de bug. Si la ejecución redactó secretos, exportar pide confirmación,
  como RN-REP-03.
- Solo escaneos terminados. La exportación se registra en `exportacion` con `ejecucion_id` (migración 12: una
  exportación es de un reporte o de una ejecución, nunca de las dos).

### Gráficos propios en SVG

- Barras horizontales, sin librerías. Cada gráfico: `role="img"` con su `<title>` y una `<desc>` con todos
  los valores, el valor de cada barra en texto (el color nunca comunica solo) y la **tabla equivalente** en un
  `<details>`.
- Las barras usan los colores de texto de cada severidad, que contrastan 3:1 con el fondo; los fondos pastel
  no llegaban.

### Paleta de los documentos

- `main/reportes/paleta.ts`: los colores del PDF y del HTML, en claro y en oscuro, cada uno con su token
  `--qa-*`. Un test los compara con `styles.css` y falla si un token cambia. Las plantillas usan solo
  `var(--r-*)`: otro test verifica que ninguna tenga un color suelto.

### Traza y HAR (EXP-05) y video (EXP-02)

- Cada evidencia de un reporte dice por dónde puede salir: captura y detalle, en todo; **traza y HAR, solo en
  el ZIP y en el paquete**, sin marcar y como «para desarrollo»; **video y snapshot, solo en el paquete**,
  nunca por defecto. Un formato que no admite una evidencia la rechaza (`formato-no-admite`).
- En el ZIP, el HAR redactado va como `.har` (HAR 1.2, sin cuerpos, ADR 037) y la traza en el formato de
  QAtlas, con nombres por ID; el Markdown los lista aparte.

## Consecuencias

- `e2e/reportes-ejecucion.e2e.ts` abre el HTML en un Chromium sin red: no pide nada fuera del archivo, no
  viola su CSP, no tiene scripts, usa sus fuentes y funciona con anclas y `<details>`. Control: el mismo
  documento con una imagen de afuera sí la pide.
- El PDF del reporte de ejecución pasa el mismo TS-14 que el de bug.
- Los nombres de los tipos y las severidades pasan a `@qatlas/shared`: la interfaz y los reportes dicen lo
  mismo.

# Política de seguridad

QAtlas maneja información sensible por naturaleza: URLs de sistemas internos, credenciales de
prueba, capturas y tráfico de red de las aplicaciones probadas. La seguridad es el requisito
central del proyecto.

## Principios

- **Local-first:** todo se procesa y guarda en el equipo del usuario.
- **Cero telemetría:** sin analíticas ni envío automático de errores, y sin actualizaciones automáticas.
- **Denegar por defecto:** ninguna conexión está permitida salvo las autorizadas.
- **Cifrado siempre:** ningún dato del usuario se escribe en disco sin cifrar.
- **Verificable:** cada control tiene un test automatizado (suite `security-tests/`, E2E y pruebas del
  instalado), con su control positivo.

Detalle completo: sección 3 de [la especificación](docs/especificacion-qatlas.md),
[modelo de amenazas](docs/modelo-de-amenazas.md) y la tabla de controles del [README](README.md#seguridad-primero).

## Versiones con soporte

| Versión | Plataforma  | Soporte                                   |
| ------- | ----------- | ----------------------------------------- |
| 0.1.x   | Windows x64 | Sí: correcciones de seguridad en la 0.1.x |
| < 0.1   | —           | No hubo versiones publicadas              |

El proyecto está en la versión 0.x: solo la última versión publicada recibe correcciones de seguridad. La app no
se actualiza sola ni avisa que hay una versión nueva; las correcciones se publican como una versión nueva en
Releases, con su aviso de seguridad.

## Verificar lo que instalás

El instalador **no está firmado** (no hay certificado de firma de código), así que Windows muestra el aviso de
SmartScreen y «Editor: desconocido». Antes de ejecutarlo, comprobá su suma y su atestación de procedencia:

```bash
sha256sum --check --ignore-missing SHA256SUMS
gh attestation verify QAtlas-0.1.0-instalador-x64.exe \
  --repo naiaraf-dev/qatlas-app \
  --signer-workflow naiaraf-dev/qatlas-app/.github/workflows/version.yml \
  --source-ref refs/tags/v0.1.0 \
  --deny-self-hosted-runners
```

Un instalador que no pasa las dos comprobaciones no salió de este repositorio: no lo ejecutes y avisá por el canal
de abajo. El detalle está en [el README](README.md#verificar-el-instalador) y en las
[notas de la versión](docs/versiones/0.1.0.md).

## Cómo reportar una vulnerabilidad

**No abras un issue público.** Usá el reporte privado de vulnerabilidades de GitHub
(pestaña _Security_ → _Report a vulnerability_) e incluí:

- descripción del problema y su impacto;
- pasos para reproducirlo;
- versión de QAtlas y sistema operativo.

Compromiso de respuesta: acuse de recibo en 7 días y evaluación inicial en 14 días. Se publica un
aviso y se reconoce a quien reportó, si así lo desea, una vez disponible la corrección.

## Alcance

**Dentro del alcance:**

- fugas de datos fuera del equipo y saltos de la contención de red (el proxy de salida, el navegador de pruebas);
- lectura de datos de la bóveda sin la contraseña maestra;
- ejecución de código desde contenido de sitios probados o archivos importados (un paquete recibido);
- escalamiento desde la interfaz al sistema, o desde el runner y el navegador de pruebas al proceso principal;
- un instalador o una versión publicada que no coincida con su suma o su atestación, y lo que permita modificar
  la app instalada sin permisos de administrador.

**Fuera del alcance:**

- ataques que requieren control total del equipo mientras la bóveda está desbloqueada (malware con privilegios
  de administrador);
- vulnerabilidades en los sistemas que el usuario prueba con QAtlas;
- los límites conocidos de la 0.1.0, ya documentados con su seguimiento en las
  [notas de la versión](docs/versiones/0.1.0.md#límites-conocidos) y en [la fase 2](docs/fase-2.md): el
  instalador sin firma, el socket UDP de WebRTC del navegador de pruebas y la autenticación básica (deshabilitada).

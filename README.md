<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/marca/logo-oscuro.svg">
    <img src="docs/marca/logo-claro.svg" alt="QAtlas" width="320">
  </picture>
</p>

# QAtlas

**Aplicación de escritorio para testing de aplicaciones web — local-first, cifrada y sin telemetría.**

QAtlas permite escanear una aplicación web autorizada, importar casos de prueba y scripts de UAT desde
Excel, ejecutarlos de forma manual o automatizada y generar reportes de bugs con evidencia, sin que
ningún dato salga del equipo salvo por una acción explícita del usuario.

| Modo claro                                      | Modo oscuro                                       |
| ----------------------------------------------- | ------------------------------------------------- |
| ![QAtlas en modo claro](docs/captura-claro.png) | ![QAtlas en modo oscuro](docs/captura-oscuro.png) |

> **Estado:** fase 1, semana 7 — estructura base endurecida, bóveda cifrada, proyectos con autorización, runner aislado detrás de un proxy de salida, escaneo automático con su oráculo, escaneo autenticado con cuatro formas de login y roles (la autenticación básica, en la fase 2), redacción y detector de secretos en todo lo que se guarda o se muestra, con logs solo técnicos, y evidencias (capturas enmascaradas, video de las páginas con fallas, traza y HAR) cifradas sin pasar nunca en claro por el disco. Ver el [plan por fases](docs/especificacion-qatlas.md).

## Por qué

- Los casos de prueba y los scripts de UAT viven en Excel, desconectados de la automatización.
- Las herramientas de testing en la nube obligan a subir URLs, credenciales y capturas de sistemas
  internos a servidores de terceros.
- Arreglar un bug y romper otra cosa es habitual cuando no hay una regresión repetible.

## Seguridad primero

La seguridad no se agrega al final: es lo primero que se construye y se verifica en cada versión.

| Control                                                                                                              | Estado     |
| -------------------------------------------------------------------------------------------------------------------- | ---------- |
| Interfaz en sandbox, sin Node, con aislamiento de contexto                                                           | ✅         |
| Content Security Policy estricta (`connect-src 'none'`)                                                              | ✅         |
| Red de la interfaz: denegar por defecto, con registro                                                                | ✅         |
| Protocolo propio `app://` (sin `file://`), protegido contra path traversal                                           | ✅         |
| IPC tipado: valida origen, entrada **y salida**                                                                      | ✅         |
| Sin permisos del navegador, sin ventanas nuevas, sin `<webview>`                                                     | ✅         |
| Datos fuera de carpetas sincronizadas (OneDrive, Dropbox…)                                                           | ✅         |
| Scripts de instalación bloqueados (`ignore-scripts`) con lista permitida                                             | ✅         |
| Esquema de claves y cifrado (Argon2id, AES-256-GCM, HKDF): paquete crypto                                            | ✅         |
| Bóveda en la app: SQLCipher, primer inicio y desbloqueo con freno                                                    | ✅         |
| Bloqueo manual, por inactividad, al suspender, al bloquear el sistema y al cerrar                                    | ✅         |
| Canales IPC rechazados por defecto con la bóveda bloqueada                                                           | ✅         |
| Copia de seguridad cifrada y restauración, con ruta elegida en el proceso principal                                  | ✅         |
| Borrado criptográfico de proyectos: clave, `secure_delete`, lápidas (una copia conserva el proyecto)                 | ✅ parcial |
| Autorización versionada; sin autorización vigente el chequeo falla cerrado                                           | ✅         |
| Dominios permitidos: sin comodines amplios ni IPs, con opciones explícitas y auditadas                               | ✅         |
| Credenciales con cifrado de campo; ningún canal devuelve el secreto                                                  | ✅         |
| Auditoría local, con solo IDs y nombres de campos                                                                    | ✅         |
| Integridad de los módulos nativos (completa con fuses y firma, semana 10)                                            | ✅ parcial |
| Test de datos personales en el repositorio                                                                           | ✅         |
| Proxy de salida: solo dominios y puertos del proyecto, DNS rebinding, sin interceptar TLS                            | ✅         |
| Runner en su proceso, sin claves, con entorno cerrado (no es un sandbox del sistema operativo)                       | ✅ parcial |
| Navegador de pruebas con su sandbox encendido, perfil en memoria y segunda capa de bloqueo                           | ✅         |
| Monitor de conexiones: cada una, permitida o bloqueada, con su regla, sin rutas                                      | ✅         |
| Solo lectura y exclusiones: escrituras HTTP, WebSocket salientes, links y botones (TS-05)                            | ✅         |
| Escaneo: el sitio probado no ve ni puede alterar los chequeos (mundo aislado)                                        | ✅         |
| Detalle de los hallazgos cifrado con la clave del proyecto, hasta la redacción                                       | ✅         |
| Login en un contexto aparte, detrás de un proxy de login, sin grabar nada (TS-06)                                    | ✅         |
| Estado de sesión solo en memoria, cifrado, sin secretos ni dominios de autenticación                                 | ✅         |
| Sesión vencida: se confirma antes de actuar, y como mucho 3 logins por ejecución                                     | ✅         |
| Redacción y detector de secretos; test del secreto canario                                                           | ✅         |
| Evidencias en memoria y cifradas: nada en claro en disco, tampoco temporales                                         | ✅         |
| Capturas con contraseñas, selectores sensibles y secretos a la vista tapados                                         | ✅         |
| Borrado criptográfico por evidencia, retención y modo datos sensibles                                                | ✅         |
| Visor sin renderizar el sitio: imágenes en un canvas, CSP sin `data:` ni `blob:`                                     | ✅         |
| Huella de cada hallazgo con HMAC del proyecto, sin texto de la página en claro                                       | ✅         |
| «Posiblemente resuelto» solo si la ejecución recorrió su página, con el mismo contexto                               | ✅         |
| Motivo de descarte cifrado; decisiones auditadas solo con IDs y nombres de campos                                    | ✅         |
| Reportes de bug cifrados; exportación guiada con vista previa, revisión de alertas y destino en el proceso principal | ✅         |
| PDF, PNG y ZIP exportados sin metadatos ni software de origen (TS-14); tapar destruye                                | ✅         |
| Portapapeles por el proceso principal, redactado; lo sensible se limpia a los 30 segundos                            | ✅         |
| Reporte de ejecución en HTML de un solo archivo, sin JavaScript ni pedidos al abrirse                                | ✅         |
| Paquete cifrado: contraseña nueva por paquete que nunca llega a la interfaz                                          | ✅         |
| Importación en un proceso aislado, con límites, tiempo y memoria; lo recibido, de solo lectura                       | ✅ parcial |

Detalle: [SECURITY.md](SECURITY.md) · [modelo de amenazas](docs/modelo-de-amenazas.md) ·
[especificación, sección 3](docs/especificacion-qatlas.md).

## Stack

Electron · React 19 + TypeScript · Vite · Tailwind CSS (tokens propios, Inter y JetBrains Mono empaquetadas) · Zod · SQLite + SQLCipher · Drizzle · Vitest · Playwright ·
(próximamente) ExcelJS, FFmpeg.

## Estructura

```
apps/
  desktop/          App Electron: main (seguridad, IPC), preload (puente mínimo), renderer (React)
  sandbox-site/     App de prueba con errores y trampas plantadas (nunca se empaqueta)
packages/
  shared/           Contrato IPC con Zod, compartido por todos los procesos
  crypto/           Esquema de claves, cifrado de archivos y de campos
  db/               SQLCipher, esquema, migraciones, archivo sellado y copia de seguridad
  runner/ redaction/ importers/ exporters/   (se implementan por fases)
security-tests/     Suite de seguridad TS-01 a TS-14 (obligatoria en CI)
e2e/                QAtlas probándose a sí misma con Playwright
docs/               Especificación, modelo de amenazas, decisiones técnicas
```

## Requisitos

- Node.js 22 o superior
- Git
- Windows 10/11 x64 (por ahora; ver las [limitaciones de plataforma](packages/crypto/README.md#plataformas))

## Cómo empezar

```bash
npm run setup        # npm ci + scripts de instalación permitidos (binario de Electron)
npm run dev          # app en modo desarrollo con recarga en caliente
```

## Comandos

| Comando                        | Qué hace                                                                 |
| ------------------------------ | ------------------------------------------------------------------------ |
| `npm run check`                | Lint, tipos, tests, cobertura y Electronegativity                        |
| `npm test`                     | Tests unitarios y suite de seguridad                                     |
| `npm run test:security`        | Solo la suite de seguridad                                               |
| `npm run test:coverage`        | Crypto, base, dominios, bóveda y proyectos con cobertura (mínimo 80 %)   |
| `npm run build`                | Compila la app                                                           |
| `npm run test:e2e`             | Prueba la app compilada y corre crypto y base en Electron (tras `build`) |
| `npm run test:crypto:electron` | Solo crypto, base, proyectos y sus tests de seguridad, en Electron       |
| `npm run audit:deps`           | Auditoría de dependencias                                                |
| `npm run audit:electron`       | Análisis estático de seguridad de Electron                               |

## Documentación

- [Especificación funcional, técnica y de seguridad](docs/especificacion-qatlas.md)
- [Modelo de amenazas](docs/modelo-de-amenazas.md)
- [Sistema de diseño](docs/diseno/sistema-de-diseno.md)
- [Decisiones técnicas](docs/decisiones/)
- [Triage de Electronegativity](docs/seguridad/electronegativity.md)
- [Cómo contribuir](CONTRIBUTING.md)

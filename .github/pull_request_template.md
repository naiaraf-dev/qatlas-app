## Qué cambia

<!-- Descripción breve y sección de la especificación que implementa. -->

## Checklist

- [ ] `npm run check` pasa (lint, tipos, tests, Electronegativity)
- [ ] `npm run build && npm run test:e2e` pasa
- [ ] Los controles de seguridad nuevos tienen su test en `security-tests/`
- [ ] Sin dependencias nuevas, o están justificadas abajo
- [ ] Si cambió `scripts/nativos-revisados.json`, revisé cada entrada nueva (ver el resumen del job «calidad»)
- [ ] Sin conexiones de red nuevas, o están en la lista permitida y documentadas
- [ ] Ningún secreto, credencial ni dato real en el código, tests o fixtures
- [ ] Documentación actualizada (especificación, modelo de amenazas, CLAUDE.md si aplica)

## Dependencias nuevas (si hay)

| Paquete | Para qué | Alternativas evaluadas | ¿Script de instalación? |
| ------- | -------- | ---------------------- | ----------------------- |

/**
 * Verifica las fuses de un ejecutable de QAtlas ya construido o instalado (ADR 051). Lo corren el build del
 * instalador, el job de Windows del CI sobre lo instalado y el workflow de versión sobre lo publicado.
 *
 *   node scripts/verificar-fuses.mjs <QAtlas.exe>
 *
 * Sale con 1 si alguna fuse no es la esperada. Los mensajes no llevan la ruta.
 */
import { readFileSync } from 'node:fs';
import { problemasDeFuses } from './fuses.mjs';

const [ejecutable] = process.argv.slice(2);
if (!ejecutable) {
  console.error('[fuses] Uso: node scripts/verificar-fuses.mjs <ejecutable>');
  process.exit(1);
}
let problemas;
try {
  problemas = problemasDeFuses(readFileSync(ejecutable));
} catch {
  problemas = ['no se pudo leer el ejecutable'];
}
if (problemas.length > 0) {
  console.error('[fuses] Las fuses no son las esperadas:');
  for (const problema of problemas) console.error(`[fuses] - ${problema}`);
  process.exit(1);
}
console.log('[fuses] Todas las fuses son las esperadas.');

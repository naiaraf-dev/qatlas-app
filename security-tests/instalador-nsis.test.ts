/**
 * El script propio del instalador (`apps/desktop/instalador/instalador.nsh`, ADR 051, D6 y D7):
 *
 * - La regla de firewall bloquea la entrada al chrome.exe empaquetado, en todos los perfiles y protocolos,
 *   con netsh por ruta absoluta, y se crea antes de copiar archivos: si falla, el instalador sale (Quit).
 * - Desinstalar saca la regla, salvo en una actualización.
 * - Los datos se borran solo con la casilla marcada (viene sin marcar) y con %LOCALAPPDATA% resuelto.
 * - Ningún plugin de red de NSIS.
 *
 * Es una revisión del texto; la prueba de verdad (instalar, leer la regla, desinstalar) la hace el job de
 * Windows del CI. Cada regla tiene su control con el script alterado.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const RAIZ = path.resolve(import.meta.dirname, '..');
const SCRIPT = readFileSync(path.join(RAIZ, 'apps/desktop/instalador/instalador.nsh'), 'utf8');

/** El cuerpo de una macro (`!macro nombre` … `!macroend`), sin comentarios. */
function macro(texto: string, nombre: string): string {
  const inicio = texto.indexOf(`!macro ${nombre}\n`);
  if (inicio === -1) return '';
  const fin = texto.indexOf('!macroend', inicio);
  return texto
    .slice(inicio, fin)
    .split('\n')
    .filter((l) => !/^\s*;/.test(l))
    .join('\n');
}

/** Lo que no cumple el script. Vacío: está bien. */
function problemasDelScript(texto: string): string[] {
  const problemas: string[] = [];
  const init = macro(texto, 'customInit');
  const agregar = init.split('\n').find((l) => l.includes('advfirewall firewall add rule'));
  if (!agregar) problemas.push('customInit no crea la regla');
  else {
    for (const parte of [
      '"$SYSDIR\\netsh.exe"',
      'dir=in',
      'action=block',
      'enable=yes',
      'profile=any',
      'protocol=any',
      'program="$INSTDIR\\${QATLAS_CHROME_RELATIVO}"',
    ]) {
      if (!agregar.includes(parte)) problemas.push(`la regla no lleva ${parte}`);
    }
  }
  const despues = agregar ? init.slice(init.indexOf(agregar)) : '';
  if (!/\$\{If\} \$0 != 0[\s\S]*?\n\s*Quit\n[\s\S]*?\$\{EndIf\}/.test(despues)) {
    problemas.push('si netsh falla, el instalador no sale');
  }
  const desinstalar = macro(texto, 'customUnInstall');
  if (!/^\s*\$\{IfNot\} \$\{isUpdated\}/m.test(desinstalar)) {
    problemas.push('desinstalar no distingue una actualización');
  }
  const conGuardia = desinstalar.slice(desinstalar.indexOf('${IfNot} ${isUpdated}'));
  if (!conGuardia.includes('!insertmacro qatlasSacarRegla')) {
    problemas.push('desinstalar no saca la regla (o la saca también al actualizar)');
  }
  const borrar = desinstalar.indexOf('RMDir /r');
  const casilla = desinstalar.indexOf('${If} $QatlasBorrarDatos == ${BST_CHECKED}');
  const ruta = desinstalar.indexOf('${If} $LOCALAPPDATA != ""');
  if (borrar !== -1 && (casilla === -1 || casilla > borrar || ruta === -1 || ruta > borrar)) {
    problemas.push('los datos se borran sin la casilla o sin %LOCALAPPDATA% resuelto');
  }
  if (borrar !== -1 && !/RMDir \/r "\$LOCALAPPDATA\\QAtlas"/.test(desinstalar)) {
    problemas.push('se borra otra carpeta que la de datos de QAtlas');
  }
  if (
    borrar !== -1 &&
    casilla !== -1 &&
    desinstalar.lastIndexOf('${IfNot} ${isUpdated}', casilla) === -1
  ) {
    problemas.push('los datos se pueden borrar en una actualización');
  }
  if (/NSD_Check\b|NSD_SetState/.test(texto)) problemas.push('la casilla viene marcada');
  if (/\b(INetC|NSISdl|inetc|nsisunz)::/i.test(texto)) problemas.push('usa un plugin de red');
  return problemas;
}

describe('Script NSIS del instalador', () => {
  it('control positivo: el script del repo cumple todo', () => {
    expect(problemasDelScript(SCRIPT)).toEqual([]);
  });

  it('es UTF-8 con BOM (NSIS lee sin BOM como ANSI, y el texto tiene acentos)', () => {
    expect(
      readFileSync(path.join(RAIZ, 'apps/desktop/instalador/instalador.nsh')).subarray(0, 3),
    ).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
  });

  it.each([
    ['una regla que permite', ['action=block', 'action=allow'], /action=block/],
    ['una regla de salida', ['dir=in', 'dir=out'], /dir=in/],
    ['solo el perfil público', ['profile=any', 'profile=public'], /profile=any/],
    [
      'netsh sin ruta absoluta',
      ['"$SYSDIR\\netsh.exe" advfirewall firewall add', 'netsh advfirewall firewall add'],
      /SYSDIR/,
    ],
    ['otro programa', ['$INSTDIR\\${QATLAS_CHROME_RELATIVO}', '$INSTDIR\\QAtlas.exe'], /program=/],
    ['sin salir si netsh falla', ['    Quit\n', '    DetailPrint "sigue"\n'], /no sale/],
    [
      'sin distinguir la actualización',
      ['  ${IfNot} ${isUpdated}\n', '  ${If} 1 == 1\n'],
      /actualización/,
    ],
    [
      'la casilla marcada',
      ['    Pop $QatlasCasilla\n', '    Pop $QatlasCasilla\n    ${NSD_Check} $QatlasCasilla\n'],
      /marcada/,
    ],
    [
      'sin la casilla',
      ['${If} $QatlasBorrarDatos == ${BST_CHECKED}', '${If} 1 == 1'],
      /sin la casilla/,
    ],
    ['sin %LOCALAPPDATA% resuelto', ['${If} $LOCALAPPDATA != ""', '${If} 1 == 1'], /LOCALAPPDATA/],
    [
      'otra carpeta',
      ['RMDir /r "$LOCALAPPDATA\\QAtlas"', 'RMDir /r "$LOCALAPPDATA"'],
      /otra carpeta/,
    ],
    [
      'un plugin de red',
      ['nsDialogs::Show', 'nsDialogs::Show\n    INetC::get "https://example.com" "$TEMP\\x"'],
      /plugin de red/,
    ],
  ] as const)('detecta %s', (_, [original, cambiado], esperado) => {
    expect(SCRIPT.includes(original), `el script tiene que contener: ${original}`).toBe(true);
    expect(problemasDelScript(SCRIPT.replace(original, cambiado)).join(' | ')).toMatch(esperado);
  });

  it('construir-instalador define la ruta del chrome.exe empaquetado e incluye el script', () => {
    const construir = readFileSync(path.join(RAIZ, 'scripts/construir-instalador.mjs'), 'utf8');
    expect(construir).toContain(
      'resources\\\\navegadores\\\\${revision}\\\\chrome-win64\\\\chrome.exe',
    );
    expect(construir).toContain('instalador/instalador.nsh');
  });
});

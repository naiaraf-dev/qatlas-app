/**
 * Las fuses de Electron del ejecutable de QAtlas (especificación 3.6, ADR 051). Una sola fuente: la usan la
 * configuración del instalador, el test y la verificación sobre lo instalado.
 *
 * El lector es propio (sin @electron/fuses): busca el centinela, que tiene que aparecer una sola vez, y
 * lee la versión, el largo y un byte por fuse ('0' apagada, '1' encendida, 'r' quitada). Falla cerrado si el
 * cable tiene otro largo: una versión de Electron con una fuse nueva se revisa antes de empaquetarla.
 */

/** El centinela que precede al cable de fuses en el binario de Electron. */
export const CENTINELA = 'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX';

/** Fuses de Electron 45, en orden, con el valor que tiene que tener QAtlas. */
export const FUSES = [
  // Nadie puede usar QAtlas.exe como un Node con ELECTRON_RUN_AS_NODE.
  { nombre: 'RunAsNode', clave: 'runAsNode', valor: false },
  { nombre: 'EnableCookieEncryption', clave: 'enableCookieEncryption', valor: true },
  // Sin NODE_OPTIONS ni --inspect: no se puede inyectar código ni abrir el depurador de Node.
  {
    nombre: 'EnableNodeOptionsEnvironmentVariable',
    clave: 'enableNodeOptionsEnvironmentVariable',
    valor: false,
  },
  { nombre: 'EnableNodeCliInspectArguments', clave: 'enableNodeCliInspectArguments', valor: false },
  // El asar se valida contra el hash que electron-builder escribe en el ejecutable, y solo se carga el asar.
  {
    nombre: 'EnableEmbeddedAsarIntegrityValidation',
    clave: 'enableEmbeddedAsarIntegrityValidation',
    valor: true,
  },
  { nombre: 'OnlyLoadAppFromAsar', clave: 'onlyLoadAppFromAsar', valor: true },
  {
    nombre: 'LoadBrowserProcessSpecificV8Snapshot',
    clave: 'loadBrowserProcessSpecificV8Snapshot',
    valor: false,
  },
  // La app usa su protocolo app://, nunca file://.
  {
    nombre: 'GrantFileProtocolExtraPrivileges',
    clave: 'grantFileProtocolExtraPrivileges',
    valor: false,
  },
  // Como viene en Electron: @electron/fuses 1.8 no la conoce, así que no se toca.
  { nombre: 'WasmTrapHandlers', clave: null, valor: true },
];

/** Para electron-builder (`electronFuses`): las que conoce, con su valor. */
export const fusesDeElectronBuilder = () =>
  Object.fromEntries(FUSES.filter((f) => f.clave).map((f) => [f.clave, f.valor]));

/** El cable de un ejecutable: `{ version, valores }` con un carácter por fuse. */
export function leerFuses(binario) {
  const centinela = Buffer.from(CENTINELA, 'latin1');
  const posicion = binario.indexOf(centinela);
  if (posicion === -1) throw new Error('no se encontró el cable de fuses');
  if (binario.indexOf(centinela, posicion + 1) !== -1) {
    throw new Error('el centinela de las fuses aparece más de una vez');
  }
  const inicio = posicion + centinela.length;
  const version = binario[inicio];
  const largo = binario[inicio + 1];
  if (version === undefined || largo === undefined || inicio + 2 + largo > binario.length) {
    throw new Error('cable de fuses truncado');
  }
  const valores = binario.subarray(inicio + 2, inicio + 2 + largo).toString('latin1');
  return { version, valores, desplazamiento: inicio + 2 };
}

/** Lo que no coincide con `FUSES`, sin rutas. Vacío: el ejecutable está bien. */
export function problemasDeFuses(binario) {
  let cable;
  try {
    cable = leerFuses(binario);
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)];
  }
  const problemas = [];
  if (cable.version !== 1) problemas.push(`versión de cable desconocida: ${String(cable.version)}`);
  if (cable.valores.length !== FUSES.length) {
    problemas.push(
      `el cable tiene ${String(cable.valores.length)} fuses y se esperaban ${String(FUSES.length)}: revisar la versión de Electron`,
    );
    return problemas;
  }
  FUSES.forEach((fuse, i) => {
    const esperado = fuse.valor ? '1' : '0';
    const actual = cable.valores[i];
    if (actual !== esperado) {
      problemas.push(
        `${fuse.nombre}: ${actual === 'r' ? 'quitada' : actual === '1' ? 'encendida' : 'apagada'}, se esperaba ${fuse.valor ? 'encendida' : 'apagada'}`,
      );
    }
  });
  return problemas;
}

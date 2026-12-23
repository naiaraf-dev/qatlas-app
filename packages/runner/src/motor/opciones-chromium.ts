/**
 * Cómo se lanza el navegador de pruebas (especificación 3.5, ADR 016, 020 y 041). Es la única forma: la
 * usan el runner, la ventana del login asistido y todos los tests. `security-tests/navegador-verificado`
 * lo exige en cada `launch`.
 *
 * Sin `electron` ni red: se prueba con Vitest.
 */

/**
 * Las funciones de Chromium que Playwright 1.66.1 apaga con su propio `--disable-features`
 * (`chromiumSwitches.ts`). Chromium se queda solo con el **último** `--disable-features` de la línea de
 * comando: si QAtlas pasa el suyo, el de Playwright deja de valer. Hasta el 2026-11-25 pasaba eso, y se
 * volvían a encender la elegibilidad de AI Mode (`www.google.com/async/folae`), la hora de red
 * (`clients2.google.com`), las sugerencias de optimización, la traducción y `HttpsUpgrades`, entre otras.
 * Por eso se repiten acá. `e2e/navegador-ruido.e2e.ts` compara esta lista con la que Playwright pone de
 * verdad: al subir Playwright, si agrega una, el test falla hasta sumarla.
 */
export const FUNCIONES_APAGADAS_POR_PLAYWRIGHT = [
  'AvoidUnnecessaryBeforeUnloadCheckSync',
  'DestroyProfileOnBrowserClose',
  'HttpsUpgrades',
  'HttpsFirstBalancedModeAutoEnable',
  'LensOverlay',
  'MediaRouter',
  'PaintHolding',
  'SuppressFullscreenFromUnfocusedView',
  'ThirdPartyStoragePartitioning',
  'AvoidCorsURLLoaderRestartOnRedirect',
  'TcpPortRandomizationWin',
  'OptimizationHints',
  'NetworkTimeServiceQuerying',
  'AimEnabled',
  'PreconnectToSearch',
  'msForceBrowserSignIn',
  'msEdgeUpdateLaunchServicesPreferredVersion',
] as const;

/**
 * Las que QAtlas apaga además. Chromium se conecta solo a estos servicios: el proxy los bloquea igual,
 * pero llenarían el monitor con destinos que el sitio nunca pidió.
 * - `PreconnectToSearch`: su buscador por defecto. Playwright 1.65 también la apaga; queda acá por si
 *   la vuelve a sacar.
 * - `AutofillServerCommunication`: el servicio de autocompletar, al ver un formulario.
 * - `Translate`: el servicio de traducción. Playwright la apagaba hasta 1.64.
 * - `DialMediaRouteProvider`: busca televisores y parlantes en la red local, por UDP, que el proxy no
 *   ve. Playwright la apagaba hasta 1.64; `MediaRouter`, que la contiene, sigue apagada.
 * - `WebRtcHideLocalIpsWithMdns`: oculta las IP locales de WebRTC detrás de un nombre `.local`, y para
 *   eso abre un responder mDNS en el puerto 5353 de todas las interfaces: acepta paquetes de la red
 *   (ADR 045). No hace falta: con `disable_non_proxied_udp`, WebRTC no da candidatos ni direcciones, y un
 *   E2E lo prueba sin la ocultación.
 */
export const FUNCIONES_APAGADAS_POR_QATLAS = [
  'PreconnectToSearch',
  'AutofillServerCommunication',
  'Translate',
  'DialMediaRouteProvider',
  'WebRtcHideLocalIpsWithMdns',
] as const;

export const FUNCIONES_APAGADAS: readonly string[] = [
  ...new Set<string>([...FUNCIONES_APAGADAS_POR_PLAYWRIGHT, ...FUNCIONES_APAGADAS_POR_QATLAS]),
];

/**
 * Lo que el proxy no ve, apagado:
 * - `<-loopback>`: sin esto, Chromium se saltea el proxy para localhost.
 * - WebRTC y QUIC usan UDP. El nombre importa: la variante `--force-` de este flag no hace nada en esta
 *   versión, y sin decir nada. Por eso hay un control positivo en los E2E.
 * - No se pasa `--host-resolver-rules`: con proxy, Chromium le manda el nombre sin resolverlo.
 * - `WebRTC-IPv6Default/Disabled/`: sin esto, WebRTC liga un socket UDP en `::` para averiguar su
 *   dirección IPv6 por defecto, aunque no la use (ADR 045). Es un solo `--force-fieldtrials`: como con
 *   `--disable-features`, Chromium se queda con el último, y por eso no se acepta como argumento suelto.
 */
export const ARGUMENTOS_DE_RED = [
  '--proxy-bypass-list=<-loopback>',
  '--webrtc-ip-handling-policy=disable_non_proxied_udp',
  '--disable-quic',
  '--force-fieldtrials=WebRTC-IPv6Default/Disabled/',
] as const;

export const ARGUMENTOS_CHROMIUM: readonly string[] = [
  ...ARGUMENTOS_DE_RED,
  '--disable-background-networking',
  '--disable-sync',
  '--no-first-run',
  // La detección de phishing del navegador baja modelos de Google. Playwright lo pasaba hasta 1.64.
  '--disable-client-side-phishing-detection',
  `--disable-features=${FUNCIONES_APAGADAS.join(',')}`,
];

/**
 * Lo que Playwright pasa y QAtlas saca (ADR 041):
 * - `--enable-unsafe-swiftshader`: WebGL por software. Chromium lo considera inseguro con contenido no
 *   confiable, y el sitio probado lo es. Sin él, una página que necesita WebGL en un equipo sin GPU
 *   falla, y el resumen lo informa como cobertura no alcanzada, no como hallazgo.
 */
export const ARGUMENTOS_SACADOS: readonly string[] = ['--enable-unsafe-swiftshader'];

export interface ProxyDelNavegador {
  servidor: string;
  usuario: string;
  clave: string;
}

export interface OpcionesChromium {
  proxy?: ProxyDelNavegador;
  /** Por defecto, sin ventana. Solo el login asistido la abre. */
  headless?: boolean;
  /** Más funciones para apagar: van en el mismo y único `--disable-features`. */
  funcionesApagadas?: readonly string[];
  /** Argumentos de más. Nunca `--disable-features` ni `--enable-features`: pisarían la lista. */
  argumentos?: readonly string[];
  /**
   * Solo para los controles positivos de los tests: sacar un freno para mostrar que hace falta. Nunca en
   * la app (`security-tests/navegador-verificado` lo verifica).
   */
  control?: {
    sinSandbox?: boolean;
    sinArgumentosDeRed?: boolean;
    funcionesEncendidas?: readonly string[];
    /** Sin WebGL en ningún equipo (`--disable-3d-apis`): un equipo sin GPU, para el caso del sandbox. */
    sinWebGL?: boolean;
    /**
     * Con WebGL por software, encendido a propósito: los argumentos de `ARGUMENTOS_SACADOS` y
     * `--use-angle=swiftshader`. Da WebGL igual con GPU y sin ella (el CI no tiene), para el control
     * positivo de WebGL, y muestra que Playwright pasa el flag. Nunca en la app.
     */
    conSwiftshader?: boolean;
  };
}

export interface OpcionesDeLanzamiento {
  channel: 'chromium';
  headless: boolean;
  chromiumSandbox: boolean;
  args: string[];
  ignoreDefaultArgs: string[];
  proxy?: { server: string; username: string; password: string };
}

const PISA_FUNCIONES = /^--(disable|enable)-features(=|$)/;
const PISA_PRUEBAS_DE_CAMPO = /^--force-fieldtrials(=|$)/;

/**
 * Las opciones de `launch` y `launchPersistentContext`:
 * - `channel: 'chromium'`: el Chromium completo, verificado por su hash (ADR 020); nunca el headless shell.
 * - `chromiumSandbox`: Playwright lo trae apagado, y el sitio probado es hostil por defecto.
 * - Un solo `--disable-features`, con lo de Playwright y lo de QAtlas.
 * - Sin los argumentos de Playwright de `ARGUMENTOS_SACADOS`.
 */
export function opcionesChromium(opciones: OpcionesChromium = {}): OpcionesDeLanzamiento {
  const {
    proxy,
    headless = true,
    funcionesApagadas = [],
    argumentos = [],
    control = {},
  } = opciones;
  for (const argumento of argumentos) {
    if (PISA_PRUEBAS_DE_CAMPO.test(argumento)) {
      throw new Error('opcionesChromium: --force-fieldtrials pisaría el de ARGUMENTOS_DE_RED');
    }
    if (PISA_FUNCIONES.test(argumento)) {
      throw new Error(
        'opcionesChromium: las funciones van en funcionesApagadas, nunca como argumento',
      );
    }
  }
  const encendidas = new Set(control.funcionesEncendidas ?? []);
  const funciones = [...new Set([...FUNCIONES_APAGADAS, ...funcionesApagadas])].filter(
    (f) => !encendidas.has(f),
  );
  const base = ARGUMENTOS_CHROMIUM.filter(
    (a) =>
      !PISA_FUNCIONES.test(a) &&
      !(control.sinArgumentosDeRed && (ARGUMENTOS_DE_RED as readonly string[]).includes(a)),
  );
  return {
    channel: 'chromium',
    headless,
    chromiumSandbox: control.sinSandbox !== true,
    args: [
      ...base,
      ...argumentos,
      ...(control.sinWebGL ? ['--disable-3d-apis'] : []),
      ...(control.conSwiftshader ? ['--use-angle=swiftshader'] : []),
      `--disable-features=${funciones.join(',')}`,
    ],
    ignoreDefaultArgs: control.conSwiftshader ? [] : [...ARGUMENTOS_SACADOS],
    ...(proxy
      ? { proxy: { server: proxy.servidor, username: proxy.usuario, password: proxy.clave } }
      : {}),
  };
}

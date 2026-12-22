/**
 * TS-08 — IPC (especificación 3.6 y 3.15).
 *
 * Mensajes malformados, con campos de más o desde orígenes no esperados se
 * rechazan, y un handler nunca puede devolver datos no declarados.
 */
import { describe, expect, it } from 'vitest';
import {
  CANALES_SIN_BOVEDA,
  HallazgoVista,
  IPC_CHANNELS,
  ipcContract,
  ipcEventos,
  type IpcChannel,
} from '@qatlas/shared';
import { createIpcHandler, makeSenderCheck } from '../apps/desktop/src/main/ipc/create-handler';

const APP = 'app://qatlas';
const isAllowedSender = makeSenderCheck([APP]);
const fromApp = { senderFrame: { url: `${APP}/index.html` } };

const sampleConnections = [
  {
    id: 1,
    timestamp: '2026-10-28T12:00:00.000Z',
    origin: 'interfaz' as const,
    destination: 'https://example.com/',
    allowed: false,
    rule: 'denegar-por-defecto',
  },
];

describe('TS-08 · Origen del mensaje', () => {
  const handler = createIpcHandler('privacy:listConnections', () => sampleConnections, {
    isAllowedSender,
  });

  it('acepta mensajes de la interfaz de QAtlas', async () => {
    const res = await handler(fromApp, { limit: 10 });
    expect(res).toEqual({ ok: true, data: sampleConnections });
  });

  it.each([
    ['sin frame', {}],
    ['frame nulo', { senderFrame: null }],
    ['file://', { senderFrame: { url: 'file:///C:/app/index.html' } }],
    ['sitio externo', { senderFrame: { url: 'https://evil.example/' } }],
    ['host parecido', { senderFrame: { url: 'app://qatlas.evil/index.html' } }],
    ['otro host del esquema', { senderFrame: { url: 'app://otro/index.html' } }],
    ['localhost en producción', { senderFrame: { url: 'http://localhost:5173/' } }],
  ])('rechaza: %s', async (_label, event) => {
    const res = await handler(event, { limit: 10 });
    expect(res).toEqual({ ok: false, error: 'ORIGEN_NO_PERMITIDO' });
  });

  it('en desarrollo acepta solo el origen exacto del servidor de Vite', () => {
    const devCheck = makeSenderCheck([APP, 'http://localhost:5173']);
    expect(devCheck('http://localhost:5173/')).toBe(true);
    expect(devCheck('http://localhost:51730/')).toBe(false);
    expect(devCheck('http://127.0.0.1:5173/')).toBe(false);
    expect(devCheck('https://localhost:5173/')).toBe(false);
  });
});

describe('TS-08 · Validación de la entrada', () => {
  const handler = createIpcHandler('privacy:listConnections', () => [], { isAllowedSender });

  it.each([
    ['sin datos', undefined],
    ['tipo incorrecto', { limit: 'diez' }],
    ['fuera de rango', { limit: 100000 }],
    ['negativo', { limit: -1 }],
    ['campo extra', { limit: 10, path: 'C:\\Windows\\System32' }],
    ['prototipo contaminado', JSON.parse('{"limit":10,"__proto__":{"admin":true}}') as unknown],
  ])('rechaza: %s', async (_label, payload) => {
    const res = await handler(fromApp, payload);
    expect(res).toEqual({ ok: false, error: 'ENTRADA_INVALIDA' });
  });

  it('un canal sin parámetros rechaza datos inesperados', async () => {
    const info = createIpcHandler(
      'app:getInfo',
      () => ({
        name: 'QAtlas',
        version: '0.1.0',
        platform: 'win32' as const,
        electron: '45',
        chrome: '140',
        isPackaged: false,
      }),
      { isAllowedSender },
    );
    expect(await info(fromApp, { extra: true })).toEqual({ ok: false, error: 'ENTRADA_INVALIDA' });
  });
});

describe('TS-08 · Validación de la salida', () => {
  it('los avisos de terceros (D11): sin parámetros, y nada fuera de lo declarado', async () => {
    const avisos = createIpcHandler(
      'app:avisosDeTerceros',
      () => ({ disponible: true as const, texto: 'avisos' }),
      { isAllowedSender },
    );
    expect(await avisos(fromApp, undefined)).toEqual({
      ok: true,
      data: { disponible: true, texto: 'avisos' },
    });
    expect(await avisos(fromApp, { ruta: 'C:\\Windows\\win.ini' })).toEqual({
      ok: false,
      error: 'ENTRADA_INVALIDA',
    });
    const conRuta = createIpcHandler(
      'app:avisosDeTerceros',
      () =>
        ({ disponible: true, texto: 'avisos', ruta: 'C:\\Users\\ana' }) as unknown as {
          disponible: true;
          texto: string;
        },
      { isAllowedSender },
    );
    expect((await conRuta(fromApp, undefined)).ok).toBe(false);
  });

  it('el firewall (D7 a): sin parámetros, solo los estados declarados, y nunca una ruta ni la salida de reg.exe', async () => {
    let llamadas = 0;
    const firewall = createIpcHandler(
      'security:firewall',
      () => {
        llamadas++;
        return { estado: 'apagado' as const, perfiles: ['publico' as const] };
      },
      { isAllowedSender },
    );
    expect(await firewall(fromApp, undefined)).toEqual({
      ok: true,
      data: { estado: 'apagado', perfiles: ['publico'] },
    });
    // Nada de la interfaz llega al handler (ni, por él, a reg.exe).
    for (const pedido of [{ clave: 'HKCU\\x' }, { argumentos: ['/s'] }, 'HKLM']) {
      expect(await firewall(fromApp, pedido)).toEqual({ ok: false, error: 'ENTRADA_INVALIDA' });
    }
    expect(llamadas).toBe(1);
    for (const respuesta of [
      { estado: 'encendido', salida: 'HKEY_LOCAL_MACHINE\\SYSTEM' },
      { estado: 'apagado', perfiles: [] },
      { estado: 'apagado', perfiles: ['otro'] },
      { estado: 'otro' },
    ]) {
      const fuga = createIpcHandler(
        'security:firewall',
        () => respuesta as unknown as { estado: 'encendido' },
        { isAllowedSender },
      );
      expect((await fuga(fromApp, undefined)).ok, JSON.stringify(respuesta)).toBe(false);
    }
  });

  it('si un handler devuelve un campo no declarado (por ejemplo, un secreto), se bloquea', async () => {
    const leaky = createIpcHandler(
      'privacy:listConnections',
      // Simula un error de programación: el handler devuelve un campo extra.
      () =>
        [
          { ...sampleConnections[0], secret: 'CANARIO-no-debe-salir' },
        ] as unknown as typeof sampleConnections,
      { isAllowedSender },
    );
    const res = await leaky(fromApp, { limit: 10 });
    expect(res).toEqual({ ok: false, error: 'ERROR_INTERNO' });
    expect(JSON.stringify(res)).not.toContain('CANARIO');
  });

  it('los errores internos no envían detalles a la interfaz', async () => {
    const failing = createIpcHandler(
      'privacy:listConnections',
      () => {
        throw new Error(
          'fallo en C:\\Users\\ana\\AppData\\Local\\QAtlas\\boveda.db con clave abc123',
        );
      },
      { isAllowedSender },
    );
    const res = await failing(fromApp, { limit: 10 });
    expect(res).toEqual({ ok: false, error: 'ERROR_INTERNO' });
    expect(JSON.stringify(res)).not.toMatch(/Users|abc123/);
  });

  it('informa cada rechazo con canal y motivo, sin el contenido del mensaje', async () => {
    const rejections: string[] = [];
    const handler = createIpcHandler('privacy:listConnections', () => [], {
      isAllowedSender,
      onRejected: (channel, code) => rejections.push(`${channel}:${code}`),
    });
    await handler(fromApp, { limit: 10, token: 'secreto' });
    expect(rejections).toEqual(['privacy:listConnections:ENTRADA_INVALIDA']);
  });
});

describe('TS-08 · Canales de la bóveda', () => {
  const entrada = (canal: IpcChannel) => ipcContract[canal].request;
  const salida = (canal: IpcChannel) => ipcContract[canal].response;
  const CREAR = { contrasena: 'x'.repeat(16), confirmacion: 'x'.repeat(16) };

  it.each<[string, IpcChannel, unknown]>([
    ['crear sin confirmar que no hay recuperación', 'vault:create', CREAR],
    [
      'crear con la confirmación en false',
      'vault:create',
      { ...CREAR, entiendeSinRecuperacion: false },
    ],
    [
      'crear con un campo extra',
      'vault:create',
      { ...CREAR, entiendeSinRecuperacion: true, ruta: 'C:\\Windows' },
    ],
    ['desbloquear sin contraseña', 'vault:unlock', {}],
    ['desbloquear con contraseña vacía', 'vault:unlock', { contrasena: '' }],
    ['desbloquear con contraseña enorme', 'vault:unlock', { contrasena: 'x'.repeat(1025) }],
    ['desbloquear con otro tipo', 'vault:unlock', { contrasena: 123 }],
    ['desbloquear con un campo extra', 'vault:unlock', { contrasena: 'x', clave: 'y' }],
    ['bloquear con datos', 'vault:lock', { motivo: 'x' }],
    ['configurar 0 minutos', 'vault:setSettings', { bloqueoMinutos: 0 }],
    ['configurar demasiados minutos', 'vault:setSettings', { bloqueoMinutos: 241 }],
    ['configurar minutos no enteros', 'vault:setSettings', { bloqueoMinutos: 1.5 }],
    ['configurar un campo extra', 'vault:setSettings', { bloqueoMinutos: 5, tema: 'dark' }],
    ['copia con una ruta desde la interfaz', 'vault:createBackup', { ruta: 'C:\\copia.qatlas' }],
    [
      'restaurar con una ruta desde la interfaz',
      'vault:restoreBackup',
      { contrasena: 'x', ruta: 'C:\\copia.qatlas' },
    ],
  ])('rechaza: %s', (_nombre, canal, datos) => {
    expect(entrada(canal).safeParse(datos).success).toBe(false);
  });

  it.each<[string, IpcChannel, unknown]>([
    ['crear', 'vault:create', { ...CREAR, entiendeSinRecuperacion: true }],
    ['desbloquear', 'vault:unlock', { contrasena: 'x' }],
    ['bloquear', 'vault:lock', undefined],
    ['configurar', 'vault:setSettings', { bloqueoMinutos: 15, retencionDias: 90 }],
    ['copia', 'vault:createBackup', undefined],
    ['restaurar', 'vault:restoreBackup', { contrasena: 'x' }],
  ])('acepta: %s', (_nombre, canal, datos) => {
    expect(entrada(canal).safeParse(datos).success).toBe(true);
  });

  it.each<[string, IpcChannel, unknown]>([
    [
      'estado con una clave',
      'vault:getStatus',
      { estado: 'bloqueada', esperaSegundos: 0, clave: 'x' },
    ],
    ['estado desconocido', 'vault:getStatus', { estado: 'otro', esperaSegundos: 0 }],
    ['desbloqueo con la maestra', 'vault:unlock', { resultado: 'desbloqueada', maestra: 'x' }],
    [
      'rechazo con un detalle interno',
      'vault:unlock',
      { resultado: 'rechazada', esperaSegundos: 0, error: 'x' },
    ],
    ['creación con la contraseña', 'vault:create', { resultado: 'creada', contrasena: 'x' }],
    ['copia con la ruta', 'vault:createBackup', { resultado: 'creada', ruta: 'C:\\x' }],
    ['restauración con la ruta', 'vault:restoreBackup', { resultado: 'restaurada', ruta: 'C:\\x' }],
  ])('la salida no deja pasar: %s', (_nombre, canal, datos) => {
    expect(salida(canal).safeParse(datos).success).toBe(false);
  });

  it('un handler que filtra la contraseña se bloquea', async () => {
    const handler = createIpcHandler(
      'vault:unlock',
      () => ({ resultado: 'desbloqueada', contrasena: 'CANARIO' }) as never,
      { isAllowedSender },
    );
    const res = await handler(fromApp, { contrasena: 'x' });
    expect(res).toEqual({ ok: false, error: 'ERROR_INTERNO' });
    expect(JSON.stringify(res)).not.toContain('CANARIO');
  });

  it('un mensaje de otro origen no llega al handler de desbloqueo', async () => {
    let ejecutado = false;
    const handler = createIpcHandler(
      'vault:unlock',
      () => {
        ejecutado = true;
        return { resultado: 'desbloqueada' };
      },
      { isAllowedSender },
    );
    const res = await handler(
      { senderFrame: { url: 'https://evil.example/' } },
      { contrasena: 'x' },
    );
    expect(res).toEqual({ ok: false, error: 'ORIGEN_NO_PERMITIDO' });
    expect(ejecutado).toBe(false);
  });

  it('informa el rechazo sin el contenido: nunca la contraseña', async () => {
    const rechazos: string[] = [];
    const handler = createIpcHandler('vault:unlock', () => ({ resultado: 'desbloqueada' }), {
      isAllowedSender,
      onRejected: (canal, codigo) => rechazos.push(`${canal}:${codigo}`),
    });
    await handler(fromApp, { contrasena: 'CANARIO', extra: true });
    expect(rechazos).toEqual(['vault:unlock:ENTRADA_INVALIDA']);
  });

  it('el tema se rechaza con la bóveda bloqueada, porque se guarda cifrado', async () => {
    const handler = createIpcHandler(
      'appearance:setTheme',
      ({ preference }) => ({
        preference,
        effective: 'dark' as const,
        barraLateral: 'expandida' as const,
      }),
      { isAllowedSender, isVaultLocked: () => true },
    );
    expect(await handler(fromApp, { preference: 'dark' })).toEqual({
      ok: false,
      error: 'BOVEDA_BLOQUEADA',
    });
  });
});

describe('TS-08 · Canales de proyectos y credenciales', () => {
  const ID = '6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b';
  const OTRO_ID = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
  const PROYECTO = {
    nombre: 'Tienda Demo',
    descripcion: '',
    urlBase: 'https://app.tienda-demo.test/',
    dominios: ['app.tienda-demo.test'],
    maxRps: 2,
    maxPaginas: 200,
    maxProfundidad: 5,
    timeoutPaginaSegundos: 30,
    maxMinutos: 30,
    soloLectura: true,
    exclusiones: ['logout'],
    modoDatosSensibles: false,
    selectoresSensibles: [],
    dominiosAutenticacion: [],
    sesionMaxMinutos: null,
    sistemaInterno: false,
    puertosLocales: [],
    permitirLoginHttp: false,
  };
  const ACEPTACION = { aceptada: true, version: 1, texto: 'x' };
  const CREDENCIAL = {
    proyectoId: ID,
    nombre: 'Prueba',
    rol: 'admin',
    estrategia: 'formulario',
    usuario: 'ana@example.com',
    urlLogin: 'https://app.tienda-demo.test/login',
    pasosLogin: [{ accion: 'click', selector: 'button' }],
  };
  const RESUMEN_CREDENCIAL = {
    id: OTRO_ID,
    nombre: 'Prueba',
    rol: 'admin',
    estrategia: 'formulario',
    usuario: 'ana@example.com',
    urlLogin: 'https://app.tienda-demo.test/login',
    pasosLogin: [],
    indicadorExito: null,
    secretoConfigurado: true,
    secretoActualizadoEn: '2026-10-30T12:00:00.000Z',
    requiereRevision: false,
  };
  const DETALLE = {
    ...PROYECTO,
    id: ID,
    autorizacion: { vigente: true },
    aceptadaEn: '2026-10-30T12:00:00.000Z',
    declaracion: { version: 1, texto: 'x' },
    credenciales: [RESUMEN_CREDENCIAL],
  };

  const entrada = (canal: IpcChannel, datos: unknown) =>
    ipcContract[canal].request.safeParse(datos).success;
  const salida = (canal: IpcChannel, datos: unknown) =>
    ipcContract[canal].response.safeParse(datos).success;

  it.each<[string, IpcChannel, unknown]>([
    ['listar', 'proyectos:listar', undefined],
    ['obtener', 'proyectos:obtener', { id: ID }],
    ['validar', 'proyectos:validar', { proyecto: PROYECTO }],
    ['validar una edición', 'proyectos:validar', { proyecto: PROYECTO, id: ID }],
    ['crear', 'proyectos:crear', { proyecto: PROYECTO, aceptacion: ACEPTACION }],
    ['actualizar', 'proyectos:actualizar', { id: ID, proyecto: PROYECTO }],
    ['eliminar', 'proyectos:eliminar', { id: ID, nombreConfirmacion: 'Tienda Demo' }],
    ['aceptar', 'proyectos:aceptarAutorizacion', { id: ID, aceptacion: ACEPTACION }],
    ['credencial nueva', 'credenciales:guardar', { ...CREDENCIAL, secreto: 'x' }],
    ['editar credencial', 'credenciales:guardar', { ...CREDENCIAL, credencialId: OTRO_ID }],
    // El esquema la deja pasar para el login asistido; el servicio la rechaza en las demás.
    [
      'credencial sin secreto',
      'credenciales:guardar',
      { ...CREDENCIAL, estrategia: 'asistido', usuario: '' },
    ],
    [
      'reemplazar',
      'credenciales:reemplazarSecreto',
      { proyectoId: ID, credencialId: OTRO_ID, secreto: 'x' },
    ],
    ['eliminar credencial', 'credenciales:eliminar', { proyectoId: ID, credencialId: OTRO_ID }],
  ])('acepta: %s', (_nombre, canal, datos) => {
    expect(entrada(canal, datos)).toBe(true);
  });

  it.each<[string, IpcChannel, unknown]>([
    ['listar con datos', 'proyectos:listar', { filtro: 'x' }],
    ['obtener con un ID que no es UUID', 'proyectos:obtener', { id: "1' OR '1'='1" }],
    ['obtener con una ruta', 'proyectos:obtener', { id: ID, ruta: 'C:\\x' }],
    ['crear sin aceptación', 'proyectos:crear', { proyecto: PROYECTO }],
    [
      'crear con la aceptación en false',
      'proyectos:crear',
      { proyecto: PROYECTO, aceptacion: { ...ACEPTACION, aceptada: false } },
    ],
    [
      'crear con un campo extra',
      'proyectos:crear',
      { proyecto: { ...PROYECTO, ruta: 'C:\\x' }, aceptacion: ACEPTACION },
    ],
    [
      'crear con una clave de proyecto',
      'proyectos:crear',
      { proyecto: { ...PROYECTO, claveProyectoCifrada: 'x' }, aceptacion: ACEPTACION },
    ],
    ['nombre vacío', 'proyectos:validar', { proyecto: { ...PROYECTO, nombre: '   ' } }],
    ['nombre enorme', 'proyectos:validar', { proyecto: { ...PROYECTO, nombre: 'x'.repeat(121) } }],
    ['0 rps', 'proyectos:validar', { proyecto: { ...PROYECTO, maxRps: 0 } }],
    ['demasiados rps', 'proyectos:validar', { proyecto: { ...PROYECTO, maxRps: 51 } }],
    ['páginas no enteras', 'proyectos:validar', { proyecto: { ...PROYECTO, maxPaginas: 1.5 } }],
    ['timeout de 0', 'proyectos:validar', { proyecto: { ...PROYECTO, timeoutPaginaSegundos: 0 } }],
    [
      'solo lectura de otro tipo',
      'proyectos:validar',
      { proyecto: { ...PROYECTO, soloLectura: 1 } },
    ],
    [
      'demasiados dominios',
      'proyectos:validar',
      {
        proyecto: { ...PROYECTO, dominios: Array<string>(51).fill('a.test') },
      },
    ],
    ['eliminar sin confirmación', 'proyectos:eliminar', { id: ID }],
    [
      'aceptar sin versión',
      'proyectos:aceptarAutorizacion',
      {
        id: ID,
        aceptacion: { aceptada: true, texto: 'x' },
      },
    ],
    [
      'una estrategia que no existe',
      'credenciales:guardar',
      { ...CREDENCIAL, estrategia: 'cookie', secreto: 'x' },
    ],
    ['una credencial sin rol', 'credenciales:guardar', { ...CREDENCIAL, rol: ' ', secreto: 'x' }],
    ['credencial con secreto vacío', 'credenciales:guardar', { ...CREDENCIAL, secreto: '' }],
    [
      'editar y mandar el secreto a la vez',
      'credenciales:guardar',
      { ...CREDENCIAL, credencialId: OTRO_ID, secreto: 'x' },
    ],
    [
      'un paso con un valor escrito a mano',
      'credenciales:guardar',
      {
        ...CREDENCIAL,
        secreto: 'x',
        pasosLogin: [{ accion: 'rellenar', selector: '#c', origen: 'secreto', valor: 'clave' }],
      },
    ],
    [
      'un paso con otra acción',
      'credenciales:guardar',
      { ...CREDENCIAL, secreto: 'x', pasosLogin: [{ accion: 'evaluar', selector: 'x' }] },
    ],
    [
      'un paso con otro origen',
      'credenciales:guardar',
      {
        ...CREDENCIAL,
        secreto: 'x',
        pasosLogin: [{ accion: 'rellenar', selector: '#c', origen: 'clave' }],
      },
    ],
    [
      'reemplazar sin secreto',
      'credenciales:reemplazarSecreto',
      {
        proyectoId: ID,
        credencialId: OTRO_ID,
      },
    ],
    [
      'reemplazar con un secreto enorme',
      'credenciales:reemplazarSecreto',
      { proyectoId: ID, credencialId: OTRO_ID, secreto: 'x'.repeat(4097) },
    ],
    [
      'eliminar con un campo extra',
      'credenciales:eliminar',
      {
        proyectoId: ID,
        credencialId: OTRO_ID,
        forzar: true,
      },
    ],
  ])('rechaza: %s', (_nombre, canal, datos) => {
    expect(entrada(canal, datos)).toBe(false);
  });

  it('el detalle válido pasa', () => {
    expect(salida('proyectos:obtener', DETALLE)).toBe(true);
    expect(salida('proyectos:obtener', null)).toBe(true);
  });

  it.each<[string, IpcChannel, unknown]>([
    [
      'detalle con la clave del proyecto',
      'proyectos:obtener',
      { ...DETALLE, claveProyectoCifrada: 'x' },
    ],
    [
      'credencial con el secreto',
      'proyectos:obtener',
      { ...DETALLE, credenciales: [{ ...RESUMEN_CREDENCIAL, secreto: 'x' }] },
    ],
    [
      'credencial con un indicio',
      'proyectos:obtener',
      { ...DETALLE, credenciales: [{ ...RESUMEN_CREDENCIAL, ultimos4: '1234' }] },
    ],
    [
      'credencial con el secreto adentro',
      'proyectos:obtener',
      { ...DETALLE, credenciales: [{ ...RESUMEN_CREDENCIAL, secreto: 'x' }] },
    ],
    [
      'resumen con un campo extra',
      'proyectos:listar',
      [
        {
          id: ID,
          nombre: 'x',
          urlBase: 'https://x.test/',
          autorizacion: { vigente: true },
          credenciales: 0,
          clave: 'x',
        },
      ],
    ],
    [
      'guardar con el secreto',
      'credenciales:guardar',
      {
        resultado: 'guardada',
        credencialId: ID,
        secreto: 'x',
      },
    ],
    [
      'reemplazar con el secreto',
      'credenciales:reemplazarSecreto',
      {
        resultado: 'reemplazado',
        secreto: 'x',
      },
    ],
    [
      'rechazo con un detalle',
      'proyectos:crear',
      {
        resultado: 'rechazado',
        errores: [{ campo: 'nombre', motivo: 'nombre-repetido', valor: 'x' }],
      },
    ],
  ])('la salida no deja pasar: %s', (_nombre, canal, datos) => {
    expect(salida(canal, datos)).toBe(false);
  });

  it('un handler que filtra el secreto se bloquea', async () => {
    const handler = createIpcHandler(
      'proyectos:obtener',
      () =>
        ({
          ...DETALLE,
          credenciales: [{ ...RESUMEN_CREDENCIAL, secreto: 'CANARIO' }],
        }) as never,
      { isAllowedSender },
    );
    const res = await handler(fromApp, { id: ID });
    expect(res).toEqual({ ok: false, error: 'ERROR_INTERNO' });
    expect(JSON.stringify(res)).not.toContain('CANARIO');
  });

  it('todos los canales nuevos quedan bloqueados con la bóveda bloqueada', () => {
    const nuevos = IPC_CHANNELS.filter(
      (canal) => canal.startsWith('proyectos:') || canal.startsWith('credenciales:'),
    );
    expect(nuevos).toHaveLength(11);
    for (const canal of nuevos) expect(CANALES_SIN_BOVEDA.has(canal)).toBe(false);
  });

  it('con la bóveda bloqueada el handler no se ejecuta', async () => {
    let ejecutado = false;
    const handler = createIpcHandler(
      'credenciales:reemplazarSecreto',
      () => {
        ejecutado = true;
        return { resultado: 'reemplazado' };
      },
      { isAllowedSender, isVaultLocked: () => true },
    );
    const res = await handler(fromApp, { proyectoId: ID, credencialId: OTRO_ID, secreto: 'x' });
    expect(res).toEqual({ ok: false, error: 'BOVEDA_BLOQUEADA' });
    expect(ejecutado).toBe(false);
  });

  it('el rechazo se informa sin el secreto', async () => {
    const rechazos: string[] = [];
    const handler = createIpcHandler(
      'credenciales:reemplazarSecreto',
      () => ({ resultado: 'reemplazado' }),
      { isAllowedSender, onRejected: (canal, codigo) => rechazos.push(`${canal}:${codigo}`) },
    );
    await handler(fromApp, { proyectoId: 'no', credencialId: OTRO_ID, secreto: 'CANARIO' });
    expect(rechazos).toEqual(['credenciales:reemplazarSecreto:ENTRADA_INVALIDA']);
  });
});

describe('TS-08 · Canal de apariencia', () => {
  const handler = createIpcHandler(
    'appearance:setTheme',
    ({ preference }) => ({
      preference,
      effective: 'dark' as const,
      barraLateral: 'expandida' as const,
    }),
    { isAllowedSender },
  );

  it.each(['system', 'light', 'dark'])('acepta el tema "%s"', async (preference) => {
    const res = await handler(fromApp, { preference });
    expect(res.ok).toBe(true);
  });

  it.each([
    ['valor fuera de la lista', { preference: 'rosa' }],
    ['inyección de CSS', { preference: 'dark; background:url(https://evil.example)' }],
    ['campo extra', { preference: 'dark', css: 'body{}' }],
    ['tipo incorrecto', { preference: 1 }],
  ])('rechaza: %s', async (_label, payload) => {
    expect(await handler(fromApp, payload)).toEqual({ ok: false, error: 'ENTRADA_INVALIDA' });
  });
});

describe('TS-08 · Barra lateral', () => {
  const responder = ({ estado }: { estado: 'expandida' | 'colapsada' }) => ({
    preference: 'system' as const,
    effective: 'light' as const,
    barraLateral: estado,
  });

  it.each(['expandida', 'colapsada'])('acepta "%s"', async (estado) => {
    const handler = createIpcHandler('appearance:setBarraLateral', responder, { isAllowedSender });
    expect((await handler(fromApp, { estado })).ok).toBe(true);
  });

  it.each([
    ['valor fuera de la lista', { estado: 'oculta' }],
    ['campo extra', { estado: 'colapsada', ancho: 9999 }],
    ['tipo incorrecto', { estado: true }],
    ['sin estado', {}],
  ])('rechaza: %s', async (_label, payload) => {
    const handler = createIpcHandler('appearance:setBarraLateral', responder, { isAllowedSender });
    expect(await handler(fromApp, payload)).toEqual({ ok: false, error: 'ENTRADA_INVALIDA' });
  });

  it('se rechaza con la bóveda bloqueada, porque se guarda cifrada', async () => {
    const handler = createIpcHandler('appearance:setBarraLateral', responder, {
      isAllowedSender,
      isVaultLocked: () => true,
    });
    expect(await handler(fromApp, { estado: 'colapsada' })).toEqual({
      ok: false,
      error: 'BOVEDA_BLOQUEADA',
    });
  });

  it('la respuesta no puede traer otro valor', async () => {
    const handler = createIpcHandler(
      'appearance:setBarraLateral',
      () => ({ preference: 'system', effective: 'light', barraLateral: 'gigante' }) as never,
      { isAllowedSender },
    );
    expect((await handler(fromApp, { estado: 'colapsada' })).ok).toBe(false);
  });
});

describe('TS-08 · Ejecuciones y prueba de login', () => {
  const ID_VALIDO = '00000000-0000-4000-8000-000000000001';
  const entrada = (canal: IpcChannel) => ipcContract[canal].request;

  it.each([
    'credenciales:probarLogin',
    'ejecuciones:lanzarEscaneo',
    'ejecuciones:cancelar',
    'ejecuciones:listar',
    'ejecuciones:detalle',
    'ejecuciones:reanudar',
  ] as const)('%s queda bloqueado con la bóveda bloqueada', (canal) => {
    expect(CANALES_SIN_BOVEDA.has(canal)).toBe(false);
  });

  it('ningún canal acepta una ruta ni una URL de destino', () => {
    expect(
      entrada('ejecuciones:lanzarEscaneo').safeParse({
        proyectoId: ID_VALIDO,
        urlBase: 'https://evil.example/',
      }).success,
    ).toBe(false);
    expect(
      entrada('credenciales:probarLogin').safeParse({
        proyectoId: ID_VALIDO,
        credencialId: ID_VALIDO,
        secreto: 'x',
      }).success,
    ).toBe(false);
    expect(entrada('ejecuciones:cancelar').safeParse({ ejecucionId: 'no-uuid' }).success).toBe(
      false,
    );
  });

  it('lanzar elige la credencial por su ID, o ninguna; nunca recibe datos de login', () => {
    const lanzar = entrada('ejecuciones:lanzarEscaneo');
    expect(lanzar.safeParse({ proyectoId: ID_VALIDO, credencialId: null }).success).toBe(true);
    expect(lanzar.safeParse({ proyectoId: ID_VALIDO, credencialId: ID_VALIDO }).success).toBe(true);
    // Sin decirlo, no hay un valor por defecto que elija por la persona.
    expect(lanzar.safeParse({ proyectoId: ID_VALIDO }).success).toBe(false);
    for (const extra of [{ secreto: 'x' }, { estado: '{}' }, { rol: 'admin' }]) {
      expect(
        lanzar.safeParse({ proyectoId: ID_VALIDO, credencialId: null, ...extra }).success,
      ).toBe(false);
    }
  });

  it('reanudar recibe solo el ID; un enlace nuevo se carga en la credencial, no acá', () => {
    const reanudar = entrada('ejecuciones:reanudar');
    expect(reanudar.safeParse({ ejecucionId: ID_VALIDO }).success).toBe(true);
    expect(reanudar.safeParse({ ejecucionId: ID_VALIDO, secreto: 'x' }).success).toBe(false);
    expect(
      reanudar.safeParse({ ejecucionId: ID_VALIDO, enlace: 'https://x.test/?t=1' }).success,
    ).toBe(false);
    const salida = ipcContract['ejecuciones:reanudar'].response;
    expect(salida.safeParse({ resultado: 'reanudada', estado: {} }).success).toBe(false);
  });

  it('probar login devuelve solo un resultado: ningún contenido de la página', () => {
    const salida = ipcContract['credenciales:probarLogin'].response;
    expect(salida.safeParse({ resultado: 'funciono' }).success).toBe(true);
    expect(salida.safeParse({ resultado: 'fallo', motivo: 'no-confirmado' }).success).toBe(true);
    expect(salida.safeParse({ resultado: 'limite', esperaSegundos: 60 }).success).toBe(true);
    expect(salida.safeParse({ resultado: 'limite', esperaSegundos: 0 }).success).toBe(false);
    expect(salida.safeParse({ resultado: 'funciono', titulo: 'Panel' }).success).toBe(false);
    expect(salida.safeParse({ resultado: 'fallo', motivo: 'la página decía esto' }).success).toBe(
      false,
    );
    expect(
      salida.safeParse({ resultado: 'fallo', motivo: 'no-confirmado', html: '<p>' }).success,
    ).toBe(false);
  });

  it('una conexión en el detalle no lleva más que host y puerto: no hay campo de ruta', () => {
    const salida = ipcContract['ejecuciones:detalle'].response;
    const ejecucion = {
      id: ID_VALIDO,
      tipo: 'escaneo',
      estado: 'finalizada',
      inicio: null,
      fin: null,
      resumen: {
        paginasVisitadas: 0,
        linksExcluidos: 0,
        conexionesPermitidas: 0,
        conexionesBloqueadas: 0,
        motivo: null,
        hallazgos: 0,
        detenido: null,
        noRecorridosSoloLectura: 0,
        noRecorridosExclusiones: 0,
        noRecorridosSinWebGL: 0,
        urlsDescartadas: 0,
        hallazgosNuevos: 0,
        regresiones: 0,
        posiblementeResueltos: 0,
        websocketDescartados: 0,
        logins: 0,
        loginsInesperados: 0,
        renovaciones: 0,
        secretosRedactados: 0,
        diagnostico: null,
        capturas: 0,
        videos: 0,
        fotogramasPerdidos: 0,
        topesAlcanzados: [],
        capturasOmitidas: 0,
      },
      rol: null,
    };
    const conexion = {
      fecha: 'x',
      proceso: 'proxy',
      destino: 'evil.example:443',
      permitida: false,
      regla: 'fuera-de-dominios',
    };
    const vacios = { hallazgos: [], paginas: [] };
    expect(salida.safeParse({ ejecucion, conexiones: [conexion], ...vacios }).success).toBe(true);
    expect(
      salida.safeParse({
        ejecucion,
        conexiones: [{ ...conexion, ruta: '/x?token=abc' }],
        ...vacios,
      }).success,
    ).toBe(false);
  });

  it('el indicador de éxito es una de tres formas, sin código', () => {
    const guardar = entrada('credenciales:guardar');
    const base = {
      proyectoId: ID_VALIDO,
      nombre: 'Prueba',
      rol: 'admin',
      estrategia: 'formulario',
      usuario: 'ana@example.com',
      urlLogin: 'https://app.tienda-demo.test/login',
      pasosLogin: [],
      secreto: 'x',
    };
    expect(
      guardar.safeParse({ ...base, indicadorExito: { tipo: 'aparece', selector: '#a' } }).success,
    ).toBe(true);
    expect(guardar.safeParse(base).success).toBe(true);
    expect(
      guardar.safeParse({ ...base, indicadorExito: { tipo: 'evaluar', codigo: 'x' } }).success,
    ).toBe(false);
    expect(
      guardar.safeParse({ ...base, indicadorExito: { tipo: 'url', patron: '' } }).success,
    ).toBe(false);
  });

  it('los puertos locales son enteros de 1 a 65535', () => {
    const validar = entrada('proyectos:validar');
    const proyecto = {
      nombre: 'x',
      descripcion: '',
      urlBase: 'http://localhost:1/',
      dominios: ['localhost'],
      maxRps: 2,
      maxPaginas: 1,
      maxProfundidad: 1,
      timeoutPaginaSegundos: 1,
      maxMinutos: 30,
      soloLectura: true,
      exclusiones: [],
      modoDatosSensibles: false,
      selectoresSensibles: [],
      dominiosAutenticacion: [],
      sesionMaxMinutos: null,
      sistemaInterno: false,
      permitirLoginHttp: false,
    };
    expect(validar.safeParse({ proyecto: { ...proyecto, puertosLocales: [3000] } }).success).toBe(
      true,
    );
    for (const puertosLocales of [[0], [65536], [1.5], ['3000'], [-1]]) {
      expect(validar.safeParse({ proyecto: { ...proyecto, puertosLocales } }).success).toBe(false);
    }
  });
});

describe('TS-08 · Escaneo: hallazgos y progreso', () => {
  const HALLAZGO = {
    id: '00000000-0000-4000-8000-000000000001',
    tipo: 'accesibilidad',
    severidad: 'alta',
    titulo: 'Accesibilidad: imagen sin texto alternativo',
    url: 'https://app.tienda-demo.test/x',
    urlOrigen: null,
    detalle: 'img.logo',
    secretosRedactados: 0,
    paginaId: null,
  };

  it('un hallazgo tiene una forma cerrada: tipo y severidad de una lista', () => {
    expect(HallazgoVista.safeParse(HALLAZGO).success).toBe(true);
    expect(HallazgoVista.safeParse({ ...HALLAZGO, html: '<p>' }).success).toBe(false);
    expect(HallazgoVista.safeParse({ ...HALLAZGO, tipo: 'otro' }).success).toBe(false);
    expect(HallazgoVista.safeParse({ ...HALLAZGO, severidad: 'urgente' }).success).toBe(false);
    expect(HallazgoVista.safeParse({ ...HALLAZGO, detalle: 'x'.repeat(2001) }).success).toBe(false);
    // El aviso de secretos redactados es una cantidad, nunca el valor (EVI-04).
    expect(HallazgoVista.safeParse({ ...HALLAZGO, secretosRedactados: -1 }).success).toBe(false);
    expect(
      HallazgoVista.safeParse({ ...HALLAZGO, secretosRedactados: '[REDACTADO]' }).success,
    ).toBe(false);
  });

  it('el evento de progreso solo lleva lo que la pantalla muestra', () => {
    const progreso = ipcEventos['ejecuciones:progreso'];
    const valido = {
      ejecucionId: '00000000-0000-4000-8000-000000000001',
      estado: 'en-curso',
      paginaActual: 'https://app.tienda-demo.test/x',
      paginasVisitadas: 1,
      hallazgos: 0,
      conexionesBloqueadas: 0,
      espera: null,
    };
    expect(progreso.safeParse(valido).success).toBe(true);
    expect(progreso.safeParse({ ...valido, espera: 'contrasena' }).success).toBe(false);
    expect(progreso.safeParse({ ...valido, detalle: 'x' }).success).toBe(false);
    expect(progreso.safeParse({ ...valido, hallazgos: -1 }).success).toBe(false);
  });

  it('el tiempo máximo del proyecto va de 1 a 240 minutos', () => {
    const validar = ipcContract['proyectos:validar'].request;
    const proyecto = {
      nombre: 'x',
      descripcion: '',
      urlBase: 'http://localhost:1/',
      dominios: ['localhost'],
      puertosLocales: [],
      maxRps: 2,
      maxPaginas: 1,
      maxProfundidad: 1,
      timeoutPaginaSegundos: 1,
      soloLectura: true,
      exclusiones: [],
      modoDatosSensibles: false,
      selectoresSensibles: [],
      dominiosAutenticacion: [],
      sesionMaxMinutos: null,
      sistemaInterno: false,
      permitirLoginHttp: false,
    };
    expect(validar.safeParse({ proyecto: { ...proyecto, maxMinutos: 30 } }).success).toBe(true);
    for (const maxMinutos of [0, 241, 1.5]) {
      expect(validar.safeParse({ proyecto: { ...proyecto, maxMinutos } }).success).toBe(false);
    }
  });
});

describe('TS-08 · Evidencias (semana 7b)', () => {
  const entrada = (canal: IpcChannel) => ipcContract[canal].request;
  const salida = (canal: IpcChannel) => ipcContract[canal].response;
  const ID = '00000000-0000-4000-8000-000000000009';
  const EVIDENCIA = {
    id: ID,
    tipo: 'captura',
    paginaId: null,
    creadaEn: '2026-11-08T00:00:00.000Z',
    tamano: 10,
    secretosRedactados: 0,
    revisionPendiente: false,
    puedeTenerDatosSensibles: false,
    ancho: 1280,
    alto: 720,
    duracionMs: null,
    fotogramas: null,
    fotogramasPerdidos: 0,
    enmascarados: 2,
    entradas: null,
    modoSensible: false,
    reducido: null,
  };

  it('ningún canal acepta una ruta de archivo ni un nombre de archivo', () => {
    expect(entrada('evidencias:obtenerVista').safeParse({ evidenciaId: ID }).success).toBe(true);
    for (const pedido of [
      { evidenciaId: ID, ruta: 'C:\\Users\\ana\\x.qev' },
      { evidenciaId: ID, archivo: '0123456789abcdef0123456789abcdef.qev' },
      { evidenciaId: '../../boveda.db' },
    ]) {
      expect(entrada('evidencias:obtenerVista').safeParse(pedido).success).toBe(false);
    }
  });

  it('un fotograma se pide por índice acotado', () => {
    const canal = entrada('evidencias:obtenerFotograma');
    expect(canal.safeParse({ evidenciaId: ID, indice: 0 }).success).toBe(true);
    expect(canal.safeParse({ evidenciaId: ID, indice: -1 }).success).toBe(false);
    expect(canal.safeParse({ evidenciaId: ID, indice: 1.5 }).success).toBe(false);
    expect(canal.safeParse({ evidenciaId: ID, indice: 100_000 }).success).toBe(false);
  });

  it('la lista nunca devuelve la semilla ni el nombre del archivo', () => {
    const canal = salida('evidencias:listar');
    expect(canal.safeParse([EVIDENCIA]).success).toBe(true);
    expect(canal.safeParse([{ ...EVIDENCIA, semilla: 'AAAA' }]).success).toBe(false);
    expect(canal.safeParse([{ ...EVIDENCIA, archivo: 'x.qev' }]).success).toBe(false);
    // La reducción de un video recibido (ADR 050): solo cantidades.
    const reducido = { original: 701, conservados: 599, unoDeCada: 2 };
    expect(canal.safeParse([{ ...EVIDENCIA, reducido }]).success).toBe(true);
    expect(canal.safeParse([{ ...EVIDENCIA, reducido: { ...reducido, ruta: 'x' } }]).success).toBe(
      false,
    );
  });

  it('una imagen viaja en bytes, nunca como URL ni como ruta', () => {
    const canal = salida('evidencias:obtenerVista');
    const imagen = { tipo: 'imagen', formato: 'image/png', datos: new Uint8Array([1, 2, 3]) };
    expect(canal.safeParse(imagen).success).toBe(true);
    expect(canal.safeParse({ ...imagen, datos: 'data:image/png;base64,AAAA' }).success).toBe(false);
    expect(canal.safeParse({ ...imagen, formato: 'image/svg+xml' }).success).toBe(false);
    expect(canal.safeParse({ ...imagen, datos: new Uint8Array(0) }).success).toBe(false);
    expect(canal.safeParse({ ...imagen, ruta: 'C:\\x.png' }).success).toBe(false);
  });

  it('el modo datos sensibles solo admite eliminar o conservar', () => {
    const canal = entrada('evidencias:resolverModoSensible');
    expect(canal.safeParse({ proyectoId: ID, accion: 'eliminar' }).success).toBe(true);
    expect(canal.safeParse({ proyectoId: ID, accion: 'conservar' }).success).toBe(true);
    expect(canal.safeParse({ proyectoId: ID, accion: 'mover' }).success).toBe(false);
    expect(canal.safeParse({ proyectoId: ID, accion: 'eliminar', ids: [ID] }).success).toBe(false);
  });

  it('la retención tiene un mínimo y un máximo', () => {
    const canal = entrada('vault:setSettings');
    expect(canal.safeParse({ bloqueoMinutos: 15, retencionDias: 0 }).success).toBe(false);
    expect(canal.safeParse({ bloqueoMinutos: 15, retencionDias: 3651 }).success).toBe(false);
    expect(canal.safeParse({ bloqueoMinutos: 15, retencionDias: 1 }).success).toBe(true);
  });

  it('con la bóveda bloqueada, los canales de evidencias se rechazan', () => {
    for (const canal of [
      'evidencias:listar',
      'evidencias:obtenerVista',
      'evidencias:obtenerFotograma',
      'evidencias:noCumplenModoSensible',
      'evidencias:resolverModoSensible',
    ]) {
      expect(CANALES_SIN_BOVEDA.has(canal)).toBe(false);
    }
  });
});

describe('TS-08 · Hallazgos y comparación (semana 8)', () => {
  const entrada = (canal: IpcChannel) => ipcContract[canal].request;
  const salida = (canal: IpcChannel) => ipcContract[canal].response;
  const ID = '00000000-0000-4000-8000-000000000008';
  const OTRO = '00000000-0000-4000-8000-000000000007';
  const FILTROS = {
    proyectoId: null,
    estados: [],
    severidades: [],
    tipos: [],
    soloRegresiones: false,
    incluirDescartados: false,
    soloSinCobertura: false,
  };
  const FILA = {
    id: ID,
    proyectoId: OTRO,
    proyectoNombre: 'Tienda Demo',
    tipo: 'accesibilidad',
    severidad: 'baja',
    severidadManual: false,
    titulo: 'Un problema',
    url: 'https://example.test/a',
    alcance: 'https://example.test/a',
    grupo: '0123456789abcdef',
    estado: 'nuevo',
    primeraVezEn: '2026-11-27T00:00:00.000Z',
    ultimaVezEn: '2026-11-27T00:00:00.000Z',
    cubiertoEn: null,
    ocurrencias: 1,
    paginas: 1,
    ultimaAparicion: 'nueva',
    sinCobertura: false,
  };

  it('los filtros de la bandeja son una lista cerrada: nada de SQL ni de campos de más', () => {
    const canal = entrada('hallazgos:listar');
    expect(canal.safeParse(FILTROS).success).toBe(true);
    expect(canal.safeParse({ ...FILTROS, estados: ['nuevo', 'regresion'] }).success).toBe(true);
    expect(canal.safeParse({ ...FILTROS, estados: ["nuevo' OR 1=1 --"] }).success).toBe(false);
    expect(canal.safeParse({ ...FILTROS, orden: 'rowid' }).success).toBe(false);
    expect(canal.safeParse({ ...FILTROS, proyectoId: '../x' }).success).toBe(false);
  });

  it('la bandeja nunca devuelve la huella, la clave, el detalle ni el motivo', () => {
    const canal = salida('hallazgos:listar');
    expect(canal.safeParse([FILA]).success).toBe(true);
    for (const campo of ['huella', 'clave', 'detalle', 'motivoDescarte']) {
      expect(canal.safeParse([{ ...FILA, [campo]: 'x' }]).success, campo).toBe(false);
    }
    // El grupo es un hash corto, nunca la clave.
    expect(canal.safeParse([{ ...FILA, grupo: 'msj:abc' }]).success).toBe(false);
  });

  it('descartar exige un motivo acotado; las demás acciones no aceptan uno', () => {
    const canal = entrada('hallazgos:decidir');
    expect(
      canal.safeParse({ accion: 'descartar', hallazgoId: ID, motivo: 'Falso positivo' }).success,
    ).toBe(true);
    expect(canal.safeParse({ accion: 'descartar', hallazgoId: ID }).success).toBe(false);
    expect(canal.safeParse({ accion: 'descartar', hallazgoId: ID, motivo: '   ' }).success).toBe(
      false,
    );
    expect(
      canal.safeParse({ accion: 'descartar', hallazgoId: ID, motivo: 'x'.repeat(501) }).success,
    ).toBe(false);
    expect(canal.safeParse({ accion: 'confirmar', hallazgoId: ID, motivo: 'x' }).success).toBe(
      false,
    );
    // Un estado no se elige libremente: solo acciones.
    expect(canal.safeParse({ accion: 'regresion', hallazgoId: ID }).success).toBe(false);
    expect(canal.safeParse({ estado: 'resuelto', hallazgoId: ID }).success).toBe(false);
  });

  it('resolver en lote: entre 1 y 500 IDs', () => {
    const canal = entrada('hallazgos:resolverEnLote');
    expect(canal.safeParse({ hallazgoIds: [ID] }).success).toBe(true);
    expect(canal.safeParse({ hallazgoIds: [] }).success).toBe(false);
    expect(canal.safeParse({ hallazgoIds: Array.from({ length: 501 }, () => ID) }).success).toBe(
      false,
    );
  });

  it('comparar recibe dos IDs y nada más', () => {
    const canal = entrada('ejecuciones:comparar');
    expect(canal.safeParse({ anteriorId: ID, posteriorId: OTRO }).success).toBe(true);
    expect(canal.safeParse({ anteriorId: ID, posteriorId: OTRO, proyectoId: ID }).success).toBe(
      false,
    );
  });

  it('el detalle devuelve historial y motivo, sin el detalle de la página ni rutas', () => {
    const canal = salida('hallazgos:detalle');
    const historial = [
      {
        ejecucionId: ID,
        fecha: '2026-11-27T00:00:00.000Z',
        url: 'https://example.test/a',
        aparicion: 'regresion',
        secretosRedactados: 0,
      },
    ];
    expect(canal.safeParse({ historial, motivoDescarte: null }).success).toBe(true);
    expect(
      canal.safeParse({ historial: [{ ...historial[0], detalle: 'x' }], motivoDescarte: null })
        .success,
    ).toBe(false);
    expect(
      canal.safeParse({ historial, motivoDescarte: null, ruta: 'C:/Users/ana/x' }).success,
    ).toBe(false);
  });

  it('con la bóveda bloqueada, los canales de hallazgos y comparación se rechazan', () => {
    for (const canal of [
      'hallazgos:listar',
      'hallazgos:detalle',
      'hallazgos:decidir',
      'hallazgos:cambiarSeveridad',
      'hallazgos:resolverEnLote',
      'ejecuciones:listarTodas',
      'ejecuciones:comparar',
    ]) {
      expect(CANALES_SIN_BOVEDA.has(canal)).toBe(false);
    }
  });
});

describe('TS-08 · Reportes y portapapeles (semana 9a)', () => {
  const entrada = (canal: IpcChannel) => ipcContract[canal].request;
  const salida = (canal: IpcChannel) => ipcContract[canal].response;
  const ID = '00000000-0000-4000-8000-000000000009';
  const CONTENIDO = {
    titulo: 'Un bug',
    pasos: ['Abrir https://example.test/a'],
    esperado: 'Que cargue',
    obtenido: 'No carga',
    entorno: {
      url: 'https://example.test/a',
      navegador: 'Chromium',
      viewport: '1280 × 720',
      fecha: '2026-11-27',
      ejecucionId: ID,
    },
  };
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

  it('ningún canal de reportes acepta una ruta, un nombre de archivo ni un destino', () => {
    const exportar = entrada('reportes:exportar');
    const base = { reporteId: ID, formato: 'pdf', evidenciaIds: [ID], confirmaAlertas: false };
    expect(exportar.safeParse(base).success).toBe(true);
    for (const campo of ['ruta', 'destino', 'archivo', 'nombre', 'carpeta']) {
      expect(
        exportar.safeParse({
          ...base,
          [campo]: ['C:', 'Users', 'ana', 'Desktop', 'reporte.pdf'].join(String.fromCharCode(92)),
        }).success,
        campo,
      ).toBe(false);
    }
    const captura = entrada('reportes:exportarCaptura');
    const conImagen = { reporteId: ID, evidenciaId: ID, imagen: PNG, tapados: [] };
    expect(captura.safeParse(conImagen).success).toBe(true);
    expect(captura.safeParse({ ...conImagen, ruta: 'captura.png' }).success).toBe(false);
  });

  it('el formato es una lista cerrada; el paquete cifrado todavía no existe', () => {
    const vista = entrada('reportes:vistaPrevia');
    for (const formato of ['pdf', 'markdown', 'zip']) {
      expect(vista.safeParse({ reporteId: ID, formato, evidenciaIds: [] }).success).toBe(true);
    }
    for (const formato of ['qatlas-paquete', 'html', 'mp4', '../../x']) {
      expect(vista.safeParse({ reporteId: ID, formato, evidenciaIds: [] }).success, formato).toBe(
        false,
      );
    }
  });

  it('la vista previa de un ZIP nunca dice que está cifrado', () => {
    const lista = {
      resultado: 'lista',
      texto: '# Un bug',
      archivos: ['reporte.md'],
      cifrado: false,
      capturas: 0,
      alertasSinRevisar: 0,
    };
    expect(salida('reportes:vistaPrevia').safeParse(lista).success).toBe(true);
    expect(salida('reportes:vistaPrevia').safeParse({ ...lista, cifrado: true }).success).toBe(
      false,
    );
  });

  it('la imagen anotada viaja en bytes, nunca como URL; los recuadros son enteros acotados', () => {
    const captura = entrada('reportes:exportarCaptura');
    const base = { reporteId: ID, evidenciaId: ID, tapados: [] };
    expect(captura.safeParse({ ...base, imagen: 'data:image/png;base64,AAAA' }).success).toBe(
      false,
    );
    expect(captura.safeParse({ ...base, imagen: new Uint8Array(0) }).success).toBe(false);
    const recuadro = { x: 0, y: 0, ancho: 10, alto: 10 };
    expect(captura.safeParse({ ...base, imagen: PNG, tapados: [recuadro] }).success).toBe(true);
    for (const malo of [
      { ...recuadro, x: -1 },
      { ...recuadro, ancho: 0 },
      { ...recuadro, alto: 1.5 },
      { ...recuadro, color: 'red' },
    ]) {
      expect(captura.safeParse({ ...base, imagen: PNG, tapados: [malo] }).success).toBe(false);
    }
  });

  it('guardar acepta solo el contenido del reporte, sin campos de más', () => {
    const guardar = entrada('reportes:guardar');
    const base = { reporteId: ID, severidad: 'alta', contenido: CONTENIDO };
    expect(guardar.safeParse(base).success).toBe(true);
    expect(guardar.safeParse({ ...base, estado: 'exportado' }).success).toBe(false);
    expect(
      guardar.safeParse({ ...base, contenido: { ...CONTENIDO, html: '<script></script>' } })
        .success,
    ).toBe(false);
    expect(
      guardar.safeParse({ ...base, contenido: { ...CONTENIDO, titulo: 'x'.repeat(301) } }).success,
    ).toBe(false);
  });

  it('crear recibe solo IDs de hallazgos, de 1 a 50', () => {
    const crear = entrada('reportes:crear');
    expect(crear.safeParse({ hallazgoIds: [ID] }).success).toBe(true);
    expect(crear.safeParse({ hallazgoIds: [] }).success).toBe(false);
    expect(crear.safeParse({ hallazgoIds: Array.from({ length: 51 }, () => ID) }).success).toBe(
      false,
    );
    expect(crear.safeParse({ hallazgoIds: [ID], contenido: CONTENIDO }).success).toBe(false);
  });

  it('el portapapeles no devuelve lo copiado: solo cuándo se limpia', () => {
    expect(salida('portapapeles:copiar').safeParse({ limpiaEnMs: 30_000 }).success).toBe(true);
    expect(
      salida('portapapeles:copiar').safeParse({ limpiaEnMs: null, texto: 'secreto' }).success,
    ).toBe(false);
  });

  it('con la bóveda bloqueada, los canales de reportes y el portapapeles se rechazan', () => {
    for (const canal of [
      'reportes:crear',
      'reportes:obtener',
      'reportes:listar',
      'reportes:guardar',
      'reportes:vistaPrevia',
      'reportes:exportar',
      'reportes:exportarCaptura',
      'portapapeles:copiar',
    ]) {
      expect(CANALES_SIN_BOVEDA.has(canal)).toBe(false);
    }
  });
});

describe('TS-08 · Reporte de ejecución (semana 9b)', () => {
  const ID = '00000000-0000-4000-8000-000000000049';
  const exportar = ipcContract['informes:exportar'].request;

  it('recibe la ejecución por ID, un formato de una lista cerrada y nada de rutas', () => {
    const base = { ejecucionId: ID, formato: 'html', confirmaAlertas: false };
    expect(exportar.safeParse(base).success).toBe(true);
    expect(exportar.safeParse({ ...base, formato: 'pdf' }).success).toBe(true);
    for (const formato of ['zip', 'xlsx', '../x']) {
      expect(exportar.safeParse({ ...base, formato }).success, formato).toBe(false);
    }
    for (const campo of ['ruta', 'destino', 'archivo', 'html']) {
      expect(exportar.safeParse({ ...base, [campo]: 'x' }).success, campo).toBe(false);
    }
  });

  it('la vista previa nunca dice que el archivo está cifrado', () => {
    const salida = ipcContract['informes:vistaPrevia'].response;
    const lista = { resultado: 'lista', contenido: ['x'], cifrado: false, alertasSinRevisar: 0 };
    expect(salida.safeParse(lista).success).toBe(true);
    expect(salida.safeParse({ ...lista, cifrado: true }).success).toBe(false);
  });

  it('con la bóveda bloqueada, se rechazan', () => {
    for (const canal of ['informes:vistaPrevia', 'informes:exportar']) {
      expect(CANALES_SIN_BOVEDA.has(canal)).toBe(false);
    }
  });
});

describe('TS-08 · Paquete cifrado (semana 9b)', () => {
  const ID = '00000000-0000-4000-8000-000000000050';

  it('exportar: ninguna respuesta trae la contraseña (la muestra el proceso principal)', () => {
    const salida = ipcContract['paquetes:exportar'].response;
    expect(salida.safeParse({ resultado: 'exportado' }).success).toBe(true);
    expect(
      salida.safeParse({ resultado: 'exportado', contrasena: 'ABCD-EFGH-IJKL-MNOP-QRST-UVWX-YZ' })
        .success,
    ).toBe(false);
    const entrada = ipcContract['paquetes:exportar'].request;
    const base = { reporteId: ID, evidenciaIds: [ID], confirmaAlertas: false };
    expect(entrada.safeParse(base).success).toBe(true);
    for (const campo of ['ruta', 'destino', 'contrasena']) {
      expect(entrada.safeParse({ ...base, [campo]: 'x' }).success, campo).toBe(false);
    }
  });

  it('importar: solo la contraseña, acotada; nunca una ruta. La respuesta, solo IDs o un motivo', () => {
    const entrada = ipcContract['paquetes:importar'].request;
    expect(entrada.safeParse({ contrasena: 'ABCD-EFGH-IJKL-MNOP-QRST-UVWX-YZ' }).success).toBe(
      true,
    );
    expect(entrada.safeParse({ contrasena: 'x'.repeat(65) }).success).toBe(false);
    expect(entrada.safeParse({ contrasena: 'x', ruta: 'C:/x.qatlas-paquete' }).success).toBe(false);
    const salida = ipcContract['paquetes:importar'].response;
    expect(
      salida.safeParse({ resultado: 'importado', proyectoId: ID, reporteId: ID }).success,
    ).toBe(true);
    expect(
      salida.safeParse({ resultado: 'importado', proyectoId: ID, reporteId: ID, manifiesto: {} })
        .success,
    ).toBe(false);
  });

  it('con la bóveda bloqueada, se rechazan', () => {
    for (const canal of ['paquetes:exportar', 'paquetes:importar']) {
      expect(CANALES_SIN_BOVEDA.has(canal)).toBe(false);
    }
  });
});

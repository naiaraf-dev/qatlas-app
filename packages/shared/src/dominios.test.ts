import { describe, expect, it } from 'vitest';
import {
  hostPertenece,
  proponerDominio,
  validarAlcance,
  validarDominio,
  validarUrlBase,
  validarUrlLogin,
} from './dominios';

const INTERNO = { sistemaInterno: true };

describe('validarDominio: normalización', () => {
  it.each([
    ['tienda-demo.test', 'tienda-demo.test'],
    ['  tienda-demo.test  ', 'tienda-demo.test'],
    ['TIENDA-DEMO.Test', 'tienda-demo.test'],
    ['tienda-demo.test.', 'tienda-demo.test'],
    ['tienda-demo.test:8443', 'tienda-demo.test'],
    ['tienda-demo.test/ruta/profunda?a=1#b', 'tienda-demo.test'],
    ['https://Tienda-Demo.test:8443/ruta', 'tienda-demo.test'],
    ['HTTP://tienda-demo.test', 'tienda-demo.test'],
    ['app.tienda-demo.test', 'app.tienda-demo.test'],
    ['*.tienda-demo.test', '*.tienda-demo.test'],
    ['*.TIENDA-DEMO.test.', '*.tienda-demo.test'],
    ['https://*.tienda-demo.test/', '*.tienda-demo.test'],
    ['münchen.test', 'xn--mnchen-3ya.test'],
    ['*.münchen.test', '*.xn--mnchen-3ya.test'],
    ['xn--mnchen-3ya.test', 'xn--mnchen-3ya.test'],
    ['ａｎａ.test', 'ana.test'],
    ['tienda-demo。test', 'tienda-demo.test'],
    ['example.co.uk', 'example.co.uk'],
    ['*.example.co.uk', '*.example.co.uk'],
    ['ana.github.io', 'ana.github.io'],
    ['*.ana.github.io', '*.ana.github.io'],
    ['intranet.local', 'intranet.local'],
    ['tienda-demo.test.evil.com', 'tienda-demo.test.evil.com'],
    ['localhost', 'localhost'],
    ['LOCALHOST', 'localhost'],
    ['localhost:3000', 'localhost'],
    ['127.0.0.1', '127.0.0.1'],
    ['127.0.0.1:43180', '127.0.0.1'],
    ['http://127.0.0.1:43180/panel', '127.0.0.1'],
  ])('%s → %s', (entrada, esperado) => {
    expect(validarDominio(entrada)).toEqual({ ok: true, valor: esperado });
  });

  it('un homógrafo en cirílico no se confunde con el dominio en ASCII', () => {
    const resultado = validarDominio('lеxora.test'); // la "е" es cirílica
    expect(resultado.ok && resultado.valor).toMatch(/^xn--/);
    expect(resultado.ok && resultado.valor).not.toBe('tienda-demo.test');
  });
});

describe('validarDominio: comodines (RN-PRY-05)', () => {
  it.each([
    ['*', 'comodin-amplio'],
    ['*.', 'comodin-amplio'],
    ['*.com', 'comodin-amplio'],
    ['*.COM', 'comodin-amplio'],
    ['*.co.uk', 'comodin-amplio'],
    ['*.com.ar', 'comodin-amplio'],
    ['*.test', 'comodin-amplio'],
    ['*.local', 'comodin-amplio'],
    ['*.github.io', 'comodin-amplio'],
    ['*.vercel.app', 'comodin-amplio'],
    ['*.s3.amazonaws.com', 'comodin-amplio'],
    ['*.intranet', 'comodin-amplio'],
    ['*.localhost', 'comodin-amplio'],
    ['*.127.0.0.1', 'comodin-amplio'],
    ['*.*.tienda-demo.test', 'comodin-invalido'],
    ['*tienda-demo.test', 'comodin-invalido'],
    ['tienda-demo*.test', 'comodin-invalido'],
    ['app.*.test', 'comodin-invalido'],
    ['tienda-demo.test*', 'comodin-invalido'],
  ])('%s se rechaza: %s', (entrada, motivo) => {
    expect(validarDominio(entrada)).toEqual({ ok: false, motivo });
  });

  it.each(['*.intranet', '*.10.0.0.1', '*.192.168.0.1', '*.com', '*'])(
    'Sistema interno no habilita el comodín %s',
    (entrada) => {
      expect(validarDominio(entrada, INTERNO).ok).toBe(false);
    },
  );
});

describe('validarDominio: sufijos públicos', () => {
  it.each(['com', 'co.uk', 'com.ar', 'test', 'local', 'example', 'github.io', 'vercel.app'])(
    '%s no es un dominio concreto',
    (entrada) => {
      expect(validarDominio(entrada)).toEqual({ ok: false, motivo: 'sufijo-publico' });
    },
  );

  it.each(['com', 'test', 'local', 'uk', 'onion', 'invalid'])(
    'Sistema interno tampoco admite %s como host',
    (entrada) => {
      expect(validarDominio(entrada, INTERNO)).toEqual({ ok: false, motivo: 'sufijo-publico' });
    },
  );
});

describe('validarDominio: entradas inválidas', () => {
  it.each([
    ['', 'vacio'],
    ['   ', 'vacio'],
    ['ftp://tienda-demo.test', 'esquema-no-permitido'],
    ['file:///C:/x', 'esquema-no-permitido'],
    ['ws://tienda-demo.test', 'esquema-no-permitido'],
    ['javascript://tienda-demo.test', 'esquema-no-permitido'],
    ['ana:clave@example.test', 'credenciales-en-url'],
    ['https://ana@example.test', 'credenciales-en-url'],
    ['evil.com@example.test', 'credenciales-en-url'],
    ['tienda-demo.test\\evil.com', 'invalido'],
    ['tienda-demo test', 'invalido'],
    ['tienda-demo\t.test', 'invalido'],
    ['tienda-demo.test..', 'invalido'],
    ['.tienda-demo.test', 'invalido'],
    ['tienda-demo..test', 'invalido'],
    ['tienda-demo.test:puerto', 'invalido'],
    ['javascript:alert(1)', 'invalido'],
    ['data:text/html,x', 'invalido'],
    [`${'a'.repeat(250)}.test`, 'invalido'],
    ['x'.repeat(3000), 'invalido'],
  ])('%j se rechaza: %s', (entrada, motivo) => {
    expect(validarDominio(entrada)).toEqual({ ok: false, motivo });
  });

  it.each(['foo.localhost', 'a.b.localhost'])('%s se rechaza: solo localhost exacto', (entrada) => {
    expect(validarDominio(entrada)).toEqual({ ok: false, motivo: 'localhost-no-exacto' });
    expect(validarDominio(entrada, INTERNO)).toEqual({ ok: false, motivo: 'localhost-no-exacto' });
  });
});

describe('validarDominio: IPs', () => {
  it.each([
    ['10.0.0.0'],
    ['10.0.0.1'],
    ['10.255.255.255'],
    ['172.16.0.0'],
    ['172.16.0.1'],
    ['172.31.255.255'],
    ['192.168.0.0'],
    ['192.168.1.20'],
    ['192.168.255.255'],
  ])('privada %s: con Sistema interno sí; sin la opción, no', (ip) => {
    expect(validarDominio(ip)).toEqual({ ok: false, motivo: 'requiere-sistema-interno' });
    expect(validarDominio(ip, INTERNO)).toEqual({ ok: true, valor: ip });
  });

  it.each([
    ['borde bajo de 10/8', '9.255.255.255'],
    ['borde alto de 10/8', '11.0.0.0'],
    ['borde bajo de 172.16/12', '172.15.255.255'],
    ['borde alto de 172.16/12', '172.32.0.0'],
    ['borde bajo de 192.168/16', '192.167.255.255'],
    ['borde alto de 192.168/16', '192.169.0.0'],
    ['sin especificar', '0.0.0.0'],
    ['0/8', '0.1.2.3'],
    ['enlace local, inicio', '169.254.0.0'],
    ['enlace local, metadatos', '169.254.169.254'],
    ['enlace local, fin', '169.254.255.255'],
    ['multicast, inicio', '224.0.0.0'],
    ['multicast, fin', '239.255.255.255'],
    ['reservada', '240.0.0.1'],
    ['broadcast', '255.255.255.255'],
    ['otro loopback', '127.0.0.2'],
    ['CGNAT', '100.64.0.1'],
    ['pública', '8.8.8.8'],
    ['pública', '203.0.113.10'],
  ])('%s (%s) se rechaza siempre', (_nombre, ip) => {
    expect(validarDominio(ip)).toEqual({ ok: false, motivo: 'ip-no-permitida' });
    expect(validarDominio(ip, INTERNO)).toEqual({ ok: false, motivo: 'ip-no-permitida' });
  });

  it.each([
    ['decimal', '2130706433'],
    ['hexadecimal', '0x7f.0.0.1'],
    ['hexadecimal corta', '0x7f.1'],
    ['abreviada', '127.1'],
    ['octal', '010.0.0.1'],
    ['con ceros', '192.168.001.001'],
    ['con punto final', '127.0.0.1.'],
    ['de ancho completo', '１２７.0.0.1'],
  ])('forma %s (%s) se rechaza siempre: solo decimal con puntos', (_nombre, ip) => {
    expect(validarDominio(ip)).toEqual({ ok: false, motivo: 'ip-no-canonica' });
    expect(validarDominio(ip, INTERNO)).toEqual({ ok: false, motivo: 'ip-no-canonica' });
  });

  it.each(['[::1]', '[fe80::1]', '[::ffff:10.0.0.1]', 'http://[2001:db8::1]/'])(
    'IPv6 %s se rechaza siempre',
    (ip) => {
      expect(validarDominio(ip, INTERNO)).toEqual({ ok: false, motivo: 'ip-no-permitida' });
    },
  );
});

describe('validarDominio: nombres de una etiqueta', () => {
  it('solo con Sistema interno, como host exacto', () => {
    expect(validarDominio('intranet')).toEqual({ ok: false, motivo: 'requiere-sistema-interno' });
    expect(validarDominio('INTRANET', INTERNO)).toEqual({ ok: true, valor: 'intranet' });
    expect(validarDominio('http://intranet:8080/x', INTERNO)).toEqual({
      ok: true,
      valor: 'intranet',
    });
  });
});

describe('validarUrlBase', () => {
  it.each([
    ['https://tienda-demo.test', 'https://tienda-demo.test/', 'tienda-demo.test'],
    [
      'HTTPS://TIENDA-DEMO.test/App?x=1#frag',
      'https://tienda-demo.test/App?x=1',
      'tienda-demo.test',
    ],
    ['https://tienda-demo.test./a', 'https://tienda-demo.test/a', 'tienda-demo.test'],
    ['http://127.0.0.1:43180/', 'http://127.0.0.1:43180/', '127.0.0.1'],
    ['http://localhost:3000', 'http://localhost:3000/', 'localhost'],
    ['https://münchen.test', 'https://xn--mnchen-3ya.test/', 'xn--mnchen-3ya.test'],
  ])('%s', (entrada, url, host) => {
    expect(validarUrlBase(entrada)).toEqual({ ok: true, url, host });
  });

  it.each([
    ['', 'vacio'],
    ['tienda-demo.test', 'invalido'],
    ['//tienda-demo.test', 'invalido'],
    ['ftp://tienda-demo.test', 'esquema-no-permitido'],
    ['file:///C:/x', 'esquema-no-permitido'],
    ['javascript:alert(1)', 'esquema-no-permitido'],
    ['data:text/html,x', 'esquema-no-permitido'],
    ['https://ana:clave@example.test', 'credenciales-en-url'],
    ['https://tienda-demo.test@example.test', 'credenciales-en-url'],
    ['https://tienda-demo.test\\evil.example', 'invalido'],
    ['https://tienda-demo .test', 'invalido'],
    ['https://', 'invalido'],
    ['https://co.uk', 'sufijo-publico'],
    ['https://*.tienda-demo.test', 'invalido'],
    ['http://8.8.8.8/', 'ip-no-permitida'],
    ['http://169.254.169.254/latest', 'ip-no-permitida'],
    ['http://0.0.0.0:3000/', 'ip-no-permitida'],
    ['http://[::1]/', 'ip-no-permitida'],
    ['http://2130706433/', 'ip-no-canonica'],
    ['http://0x7f.1/', 'ip-no-canonica'],
    ['http://192.168.1.20/', 'requiere-sistema-interno'],
    ['http://intranet/', 'requiere-sistema-interno'],
    ['https://foo.localhost', 'localhost-no-exacto'],
    [`https://x.test/${'a'.repeat(2100)}`, 'invalido'],
  ])('%j se rechaza: %s', (entrada, motivo) => {
    expect(validarUrlBase(entrada)).toEqual({ ok: false, motivo });
  });

  it('con Sistema interno admite IPs privadas y nombres de una etiqueta', () => {
    expect(validarUrlBase('http://192.168.1.20:8080/app', INTERNO)).toEqual({
      ok: true,
      url: 'http://192.168.1.20:8080/app',
      host: '192.168.1.20',
    });
    expect(validarUrlBase('http://intranet/', INTERNO).ok).toBe(true);
  });
});

describe('hostPertenece', () => {
  it.each([
    ['tienda-demo.test', ['tienda-demo.test'], true],
    ['app.tienda-demo.test', ['*.tienda-demo.test'], true],
    ['a.b.tienda-demo.test', ['*.tienda-demo.test'], true],
    ['tienda-demo.test', ['*.tienda-demo.test'], false],
    ['app.tienda-demo.test', ['tienda-demo.test'], false],
    ['tienda-demo.test.evil.com', ['tienda-demo.test'], false],
    ['tienda-demo.test.evil.com', ['*.tienda-demo.test'], false],
    ['eviltienda-demo.test', ['tienda-demo.test'], false],
    ['eviltienda-demo.test', ['*.tienda-demo.test'], false],
    ['tienda-demo.test', [], false],
    ['b.test', ['a.test', 'b.test'], true],
  ])('%s en %j: %s', (host, patrones, esperado) => {
    expect(hostPertenece(host, patrones)).toBe(esperado);
  });
});

describe('proponerDominio', () => {
  it('propone el host exacto, no todo el dominio registrable', () => {
    expect(proponerDominio('https://app.tienda-demo.test:8443/x')).toBe('app.tienda-demo.test');
  });

  it('no propone nada si la URL no vale', () => {
    expect(proponerDominio('ftp://tienda-demo.test')).toBeNull();
    expect(proponerDominio('http://10.0.0.1/')).toBeNull();
    expect(proponerDominio('http://10.0.0.1/', INTERNO)).toBe('10.0.0.1');
  });
});

describe('validarAlcance (RN-PRY-02)', () => {
  const base = {
    urlBase: 'https://app.tienda-demo.test/',
    dominios: ['app.tienda-demo.test'],
    sistemaInterno: false,
  };

  it('normaliza la URL y los dominios y quita los repetidos', () => {
    expect(
      validarAlcance({
        puertosLocales: [],
        ...base,
        urlBase: 'HTTPS://APP.tienda-demo.test',
        dominios: [
          'APP.tienda-demo.test',
          'app.tienda-demo.test.',
          'https://app.tienda-demo.test/x',
        ],
      }),
    ).toEqual({
      ok: true,
      urlBase: 'https://app.tienda-demo.test/',
      dominios: ['app.tienda-demo.test'],
      puertosLocales: [],
      dominiosAutenticacion: [],
    });
  });

  it('acepta una URL cubierta por un comodín', () => {
    expect(
      validarAlcance({ puertosLocales: [], ...base, dominios: ['*.tienda-demo.test'] }).ok,
    ).toBe(true);
  });

  it('rechaza una URL fuera de los dominios', () => {
    expect(validarAlcance({ puertosLocales: [], ...base, dominios: ['tienda-demo.test'] })).toEqual(
      {
        ok: false,
        errores: [{ campo: 'urlBase', motivo: 'url-fuera-de-dominios' }],
      },
    );
  });

  it('rechaza un dominio parecido', () => {
    expect(
      validarAlcance({
        puertosLocales: [],
        urlBase: 'https://tienda-demo.test.evil.com/',
        dominios: ['tienda-demo.test'],
        sistemaInterno: false,
      }).ok,
    ).toBe(false);
  });

  it('rechaza una lista vacía', () => {
    expect(validarAlcance({ puertosLocales: [], ...base, dominios: [] })).toEqual({
      ok: false,
      errores: [{ campo: 'dominios', motivo: 'sin-dominios' }],
    });
  });

  it('informa todos los errores juntos', () => {
    expect(
      validarAlcance({
        puertosLocales: [],
        urlBase: 'ftp://x.test',
        dominios: ['*.com'],
        sistemaInterno: false,
      }),
    ).toEqual({
      ok: false,
      errores: [
        { campo: 'urlBase', motivo: 'esquema-no-permitido' },
        { campo: 'dominios', motivo: 'comodin-amplio' },
      ],
    });
  });

  it('la opción Sistema interno decide si una IP privada entra', () => {
    const interno = { urlBase: 'http://10.0.0.5/', dominios: ['10.0.0.5'] };
    expect(validarAlcance({ puertosLocales: [], ...interno, sistemaInterno: false }).ok).toBe(
      false,
    );
    expect(validarAlcance({ puertosLocales: [], ...interno, sistemaInterno: true }).ok).toBe(true);
  });
});

describe('validarUrlLogin', () => {
  const opciones = {
    dominios: ['tienda-demo.test', '*.tienda-demo.test'],
    permitirLoginHttp: false,
  };
  const publico = { dominios: ['portal.example'], permitirLoginHttp: false };

  it('normaliza una URL dentro de los dominios', () => {
    expect(validarUrlLogin('HTTPS://app.tienda-demo.test/login#x', opciones)).toEqual({
      ok: true,
      url: 'https://app.tienda-demo.test/login',
    });
  });

  it.each([
    ['https://evil.example/login', 'login-fuera-de-dominios'],
    ['https://tienda-demo.test.evil.com/login', 'login-fuera-de-dominios'],
    ['https://eviltienda-demo.test/login', 'login-fuera-de-dominios'],
    ['https://ana:clave@example.test/', 'credenciales-en-url'],
    ['ftp://tienda-demo.test/', 'esquema-no-permitido'],
    ['http://2130706433/', 'ip-no-canonica'],
    ['', 'vacio'],
  ])('%j se rechaza: %s', (entrada, motivo) => {
    expect(validarUrlLogin(entrada, opciones)).toEqual({ ok: false, motivo });
  });

  it.each([
    ['http://tienda-demo.test/login', ['tienda-demo.test']],
    ['http://app.tienda-demo.test/login', ['*.tienda-demo.test']],
    ['http://localhost:3000/login', ['localhost']],
    ['http://127.0.0.1:43180/login', ['127.0.0.1']],
  ])('%s en http se admite sin la opción', (url, dominios) => {
    expect(validarUrlLogin(url, { dominios, permitirLoginHttp: false }).ok).toBe(true);
  });

  it.each([
    ['http://portal.example/login', ['portal.example']],
    ['http://192.168.1.20/login', ['192.168.1.20']],
    ['http://intranet/login', ['intranet']],
    ['http://test.example/login', ['test.example']],
  ])('%s en http necesita la opción', (url, dominios) => {
    expect(validarUrlLogin(url, { dominios, permitirLoginHttp: false })).toEqual({
      ok: false,
      motivo: 'login-sin-cifrar',
    });
    expect(validarUrlLogin(url, { dominios, permitirLoginHttp: true }).ok).toBe(true);
  });

  it('en https no hace falta la opción', () => {
    expect(validarUrlLogin('https://portal.example/login', publico).ok).toBe(true);
  });

  it('la opción no saca la URL de los dominios permitidos', () => {
    expect(
      validarUrlLogin('http://evil.example/', { ...publico, permitirLoginHttp: true }),
    ).toEqual({ ok: false, motivo: 'login-fuera-de-dominios' });
  });
});

describe('Puertos locales en el alcance', () => {
  const local = {
    urlBase: 'http://localhost:5173/',
    dominios: ['localhost'],
    sistemaInterno: false,
  };

  it('se ordenan y se quitan los repetidos', () => {
    expect(validarAlcance({ ...local, puertosLocales: [8080, 3000, 8080] })).toMatchObject({
      ok: true,
      puertosLocales: [3000, 8080],
    });
  });

  it.each(['localhost', '127.0.0.1', 'tienda-demo.test'])('valen con %s en la lista', (dominio) => {
    const urlBase = `http://${dominio}:5173/`;
    expect(
      validarAlcance({ ...local, urlBase, dominios: [dominio], puertosLocales: [3000] }).ok,
    ).toBe(true);
  });

  it('sin un host local en la lista, se rechazan', () => {
    const resultado = validarAlcance({
      urlBase: 'https://app.example.com/',
      dominios: ['app.example.com'],
      sistemaInterno: false,
      puertosLocales: [3000],
    });
    expect(resultado).toEqual({
      ok: false,
      errores: [{ campo: 'puertosLocales', motivo: 'puertos-sin-host-local' }],
    });
  });

  it('un comodín .test no cuenta como host local: no apuntaría a un host concreto', () => {
    const resultado = validarAlcance({
      urlBase: 'http://app.tienda-demo.test:5173/',
      dominios: ['*.tienda-demo.test'],
      sistemaInterno: false,
      puertosLocales: [3000],
    });
    expect(resultado.ok).toBe(false);
  });
});

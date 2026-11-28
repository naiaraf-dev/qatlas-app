/**
 * TS-07 — Configuración de Electron (especificación 3.6 y 3.15).
 *
 * Verifica la configuración declarada y, con análisis estático del código, que
 * nadie la saltee: ventanas creadas sin las preferencias seguras, Node
 * habilitado, ipcRenderer expuesto entero, etc.
 * Complemento: Electronegativity corre en CI sobre el mismo código.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ipcEventos } from '@qatlas/shared';
import {
  REQUIRED_PREFERENCE_VALUES,
  SECURE_WEB_PREFERENCES,
} from '../apps/desktop/src/main/security/web-preferences';
import { buildCsp } from '../apps/desktop/src/main/security/csp';
import {
  menuDeLaAplicacion,
  ROLES_PROHIBIDOS,
  rolesDe,
} from '../apps/desktop/src/main/security/menu';

const DESKTOP_SRC = path.resolve(import.meta.dirname, '../apps/desktop/src');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx|html|css)$/.test(name) && !name.endsWith('.test.ts') ? [full] : [];
  });
}

const files = sourceFiles(DESKTOP_SRC).map((file) => ({
  file: path.relative(DESKTOP_SRC, file),
  code: readFileSync(file, 'utf8'),
}));

const PLUGINS = /plugins\s*:\s*true/;

describe('TS-07 · Preferencias de las ventanas', () => {
  it.each(Object.entries(REQUIRED_PREFERENCE_VALUES))('%s = %s', (key, value) => {
    expect((SECURE_WEB_PREFERENCES as Record<string, unknown>)[key]).toBe(value);
  });

  it('el corrector ortográfico está desactivado (descargaría diccionarios de internet)', () => {
    expect(SECURE_WEB_PREFERENCES.spellcheck).toBe(false);
  });

  it('toda ventana se crea con SECURE_WEB_PREFERENCES', () => {
    const creators = files.filter((f) => f.code.includes('new BrowserWindow('));
    expect(creators.length).toBeGreaterThan(0);
    for (const { file, code } of creators) {
      expect(code, file).toContain('SECURE_WEB_PREFERENCES');
    }
  });

  it('ningún archivo habilita Node, desactiva el aislamiento o el sandbox', () => {
    const forbidden = [
      /nodeIntegration\s*:\s*true/,
      /nodeIntegrationInWorker\s*:\s*true/,
      /contextIsolation\s*:\s*false/,
      /sandbox\s*:\s*false/,
      /webSecurity\s*:\s*false/,
      /allowRunningInsecureContent\s*:\s*true/,
      /webviewTag\s*:\s*true/,
      /enableRemoteModule/,
      PLUGINS,
    ];
    for (const { file, code } of files) {
      for (const pattern of forbidden) expect(code, `${file}: ${pattern}`).not.toMatch(pattern);
    }
  });

  it('la app nunca habilita plugins (el visor de PDF); control: el test que lee el PDF sí, y el patrón lo ve', () => {
    expect(files.length).toBeGreaterThan(10);
    expect(files.some(({ code }) => PLUGINS.test(code))).toBe(false);
    const prueba = readFileSync(
      path.resolve(import.meta.dirname, '../e2e/paquetes.e2e.ts'),
      'utf8',
    );
    expect(prueba).toMatch(PLUGINS);
  });

  it('el sandbox se fuerza globalmente con app.enableSandbox()', () => {
    const main = files.find((f) => f.file === path.join('main', 'index.ts'));
    expect(main?.code).toContain('app.enableSandbox()');
  });
});

describe('TS-07 · Preload', () => {
  const preload = files.find((f) => f.file === path.join('preload', 'index.ts'));

  it('no expone ipcRenderer completo', () => {
    expect(preload?.code).toBeDefined();
    expect(preload?.code).not.toMatch(/exposeInMainWorld\([^)]*ipcRenderer\s*[,)]/);
    expect(preload?.code).not.toMatch(/ipcRenderer\.(send|sendSync)\(/);
  });

  it('solo escucha los eventos declarados, y le pasa a la interfaz los datos, no el evento', () => {
    const escuchas = [
      ...(preload?.code ?? '').matchAll(/ipcRenderer\.(on|removeListener)\('([^']+)'/g),
    ];
    expect(escuchas.length).toBeGreaterThan(0);
    for (const [, , canal] of escuchas) expect(Object.keys(ipcEventos)).toContain(canal);
    // Ningún `on` con un nombre que no sea un literal: no hay forma de escuchar cualquier canal.
    expect(preload?.code).not.toMatch(/ipcRenderer\.on\((?!')/);
    expect(preload?.code).toMatch(/oyente\(progreso as never\)/);
  });

  it('solo importa tipos de @qatlas/shared (sin código en tiempo de ejecución)', () => {
    expect(preload?.code).toMatch(/import type \{[^}]*\} from '@qatlas\/shared'/);
    expect(preload?.code).not.toMatch(/import \{[^}]*\} from '@qatlas\/shared'/);
  });
});

describe('TS-07 · Content Security Policy de producción', () => {
  const csp = buildCsp({ dev: false });
  const directives = new Map(
    csp.split(';').map((d) => {
      const [name = '', ...values] = d.trim().split(/\s+/);
      return [name, values] as const;
    }),
  );

  it('deniega todo por defecto', () => {
    expect(directives.get('default-src')).toEqual(["'none'"]);
  });

  it('la interfaz no puede abrir conexiones', () => {
    expect(directives.get('connect-src')).toEqual(["'none'"]);
  });

  it('no permite scripts inline ni eval', () => {
    expect(csp).not.toContain("'unsafe-inline'");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(directives.get('script-src')).toEqual(["'self'"]);
  });

  it('no carga nada de http(s) externo', () => {
    expect(csp).not.toMatch(/https?:\/\//);
  });

  it('las imágenes solo vienen de la app: sin data: ni blob: (las evidencias se dibujan en un canvas)', () => {
    expect(directives.get('img-src')).toEqual(["'self'"]);
    expect(csp).not.toContain('data:');
    expect(csp).not.toContain('blob:');
  });

  it('media-src está en none: el video de una evidencia son fotogramas en un canvas', () => {
    expect(directives.get('media-src')).toEqual(["'none'"]);
  });

  it.each(['object-src', 'frame-src', 'base-uri', 'form-action', 'frame-ancestors'])(
    '%s está en none',
    (name) => {
      expect(directives.get(name)).toEqual(["'none'"]);
    },
  );
});

describe('TS-07 · Interfaz sin recursos remotos', () => {
  it('ningún archivo de la interfaz referencia URLs http(s) para cargar recursos', () => {
    const renderer = files.filter((f) => f.file.startsWith('renderer'));
    for (const { file, code } of renderer) {
      // Se permiten URLs dentro de la prueba de contención (que deben fallar).
      const withoutContainmentTest = code.replace(/example\.com/g, '');
      expect(withoutContainmentTest, file).not.toMatch(/(src|href)=["']https?:\/\//);
      expect(withoutContainmentTest, file).not.toMatch(/@import\s+url\(["']?https?:/);
    }
  });

  it('las tipografías vienen empaquetadas, no de Google Fonts ni de un CDN', () => {
    const styles = files.find((f) => f.file === path.join('renderer', 'src', 'styles.css'));
    expect(styles?.code).toContain("@import '@fontsource-variable/inter'");
    expect(styles?.code).not.toMatch(/fonts\.googleapis|fonts\.gstatic|https?:\/\//);
  });

  it('no se usa shell.openExternal sin el canal con confirmación (pendiente)', () => {
    for (const { file, code } of files) expect(code, file).not.toContain('openExternal');
  });
});

describe('TS-07 · Herramientas de desarrollo y menú en producción (3.6)', () => {
  const main = () => files.find((f) => f.file === path.join('main', 'index.ts'))?.code ?? '';

  it('las herramientas de desarrollo dependen del modo del build, no de si la app está empaquetada', () => {
    const codigo = main();
    expect(codigo.match(/devTools: __QATLAS_DESARROLLO__/g)).toHaveLength(2);
    for (const { file, code } of files) {
      expect(code, file).not.toMatch(/devTools\s*:\s*(?:true|!app\.isPackaged)/);
      expect(code, file).not.toContain('openDevTools(');
    }
    const config = readFileSync(
      path.resolve(import.meta.dirname, '../apps/desktop/electron.vite.config.ts'),
      'utf8',
    );
    expect(config).toContain("__QATLAS_DESARROLLO__: JSON.stringify(mode === 'development')");
  });

  it('en producción, si algo abriera las herramientas de desarrollo, se cierran', () => {
    expect(main()).toMatch(
      /if \(!__QATLAS_DESARROLLO__\) \{[\s\S]*?'devtools-opened'[\s\S]*?closeDevTools\(\)/,
    );
  });

  it('en producción no está el menú por defecto: ninguno, o uno mínimo en macOS', () => {
    expect(menuDeLaAplicacion({ desarrollo: false, plataforma: 'win32' })).toEqual({
      tipo: 'ninguno',
    });
    expect(menuDeLaAplicacion({ desarrollo: false, plataforma: 'linux' })).toEqual({
      tipo: 'ninguno',
    });
    expect(menuDeLaAplicacion({ desarrollo: true, plataforma: 'win32' })).toEqual({
      tipo: 'por-defecto',
    });
    const mac = menuDeLaAplicacion({ desarrollo: false, plataforma: 'darwin' });
    if (mac.tipo !== 'plantilla') throw new Error('macOS lleva un menú mínimo');
    const roles = rolesDe(mac.plantilla);
    // Sin recargar ni herramientas de desarrollo, y con los atajos de edición.
    expect(roles.filter((rol) => ROLES_PROHIBIDOS.has(rol))).toEqual([]);
    expect(roles).toEqual(
      expect.arrayContaining(['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll']),
    );
  });

  it('el menú se decide solo con menuDeLaAplicacion', () => {
    const codigo = main();
    expect(codigo).toContain('menuDeLaAplicacion({');
    expect(codigo.match(/Menu\.setApplicationMenu\(/g)).toHaveLength(2);
    for (const { file, code } of files) {
      if (file === path.join('main', 'index.ts')) continue;
      expect(code, file).not.toMatch(/setApplicationMenu|Menu\.buildFromTemplate/);
    }
  });
});

describe('TS-07 · Nada incrustado como data: en el build de la interfaz', () => {
  it('Vite no incrusta archivos chicos (fuentes, imágenes) como data:, que la CSP bloquea', () => {
    const configuracion = readFileSync(
      path.resolve(import.meta.dirname, '../apps/desktop/electron.vite.config.ts'),
      'utf8',
    );
    expect(configuracion).toMatch(/assetsInlineLimit: 0/);
  });
});

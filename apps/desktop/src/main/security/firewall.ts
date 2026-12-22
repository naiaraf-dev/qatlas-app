import { execFile } from 'node:child_process';

/**
 * Estado del firewall de Windows (ADR 051, D7 a). La regla de entrada que crea el instalador para el
 * navegador de pruebas solo sirve con el firewall encendido: si algún perfil está apagado, la app avisa.
 *
 * Ni Node ni Electron leen el registro, así que se lee con `reg.exe`. Es el ÚNICO proceso que lanza el
 * proceso principal (un test lo exige), y solo lee:
 * - **Ruta fija:** `%SystemRoot%\System32\reg.exe`, nunca de PATH. `SystemRoot` tiene que tener la forma
 *   `X:\Windows`; si no, «no se pudo comprobar».
 * - **Argumentos constantes** (`CONSULTAS`): nada viene de la interfaz ni del usuario. El canal IPC no
 *   recibe parámetros.
 * - **Entorno mínimo y fijo** (solo `SystemRoot`), sin shell, con `windowsHide`, límite de tiempo y de salida.
 * - **Fallar cerrado:** si algo no se puede leer o no tiene la forma esperada, el estado es «no se pudo
 *   comprobar», nunca «encendido».
 *
 * Las directivas de grupo (`SOFTWARE\Policies`) mandan sobre la configuración local. No se sabe qué perfil
 * está activo (necesitaría otra API): se avisa si cualquiera de los tres está apagado.
 */

export type Perfil = 'dominio' | 'privado' | 'publico';
export type EstadoFirewall =
  | { estado: 'encendido' }
  | { estado: 'apagado'; perfiles: Perfil[] }
  | { estado: 'no-se-pudo' }
  | { estado: 'no-aplica' };

const HKLM = 'HKEY_LOCAL_MACHINE';
const DIRECTIVAS = `${HKLM}\\SOFTWARE\\Policies`;
const DIRECTIVAS_MICROSOFT = `${DIRECTIVAS}\\Microsoft`;
const DIRECTIVAS_FIREWALL = `${DIRECTIVAS_MICROSOFT}\\WindowsFirewall`;
const LOCAL = `${HKLM}\\SYSTEM\\CurrentControlSet\\Services\\SharedAccess\\Parameters\\FirewallPolicy`;

/** Cada perfil: su subclave en las directivas y en la configuración local (el privado se llama distinto). */
export const PERFILES: readonly { perfil: Perfil; directiva: string; local: string }[] = [
  { perfil: 'dominio', directiva: 'DomainProfile', local: 'DomainProfile' },
  { perfil: 'privado', directiva: 'PrivateProfile', local: 'StandardProfile' },
  { perfil: 'publico', directiva: 'PublicProfile', local: 'PublicProfile' },
];

/** Todas las consultas posibles: los únicos argumentos que puede recibir `reg.exe`. */
export const CONSULTAS: readonly (readonly string[])[] = Object.freeze(
  [
    ['query', DIRECTIVAS],
    ['query', DIRECTIVAS_MICROSOFT],
    ['query', DIRECTIVAS_FIREWALL],
    ...PERFILES.map(({ directiva }) => ['query', `${DIRECTIVAS_FIREWALL}\\${directiva}`]),
    ...PERFILES.map(({ local }) => ['query', `${LOCAL}\\${local}`]),
  ].map((c) => Object.freeze(c)),
);

/** `X:\Windows\System32\reg.exe`, o null si `SystemRoot` no tiene la forma esperada. */
export function rutaRegExe(systemRoot: string | undefined): string | null {
  if (systemRoot === undefined || !/^[A-Za-z]:\\Windows$/i.test(systemRoot)) return null;
  return `${systemRoot}\\System32\\reg.exe`;
}

/** Las subclaves que lista `reg query <clave>` (líneas que empiezan con la clave y una barra). */
export function subclaves(salida: string, clave: string): string[] {
  const prefijo = `${clave.toUpperCase()}\\`;
  return salida
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.toUpperCase().startsWith(prefijo) && !l.slice(prefijo.length).includes('\\'))
    .map((l) => l.slice(prefijo.length));
}

/**
 * `EnableFirewall` de la salida de `reg query <clave>`: true, false, null si no está, o 'invalido' si
 * aparece con otra forma (otro tipo, otro valor, repetido).
 */
export function valorEnableFirewall(salida: string): boolean | null | 'invalido' {
  const lineas = salida.split(/\r?\n/).filter((l) => /^\s+EnableFirewall\s/i.test(l));
  if (lineas.length === 0) return null;
  if (lineas.length > 1) return 'invalido';
  const coincidencia = /^\s+EnableFirewall\s+REG_DWORD\s+0x([01])\s*$/i.exec(lineas[0] ?? '');
  if (!coincidencia) return 'invalido';
  return coincidencia[1] === '1';
}

export interface ResultadoReg {
  codigo: number;
  salida: string;
}
/** Lanza reg.exe: el único punto que toca `child_process`. Los tests lo reemplazan. */
export type EjecutarReg = (ruta: string, argumentos: readonly string[]) => Promise<ResultadoReg>;

const LIMITE_SALIDA = 64 * 1024;

/** La ejecución real: sin shell, oculta, con entorno mínimo y fijo, límite de tiempo y de salida. */
/** Las opciones del proceso: entorno mínimo y fijo (no hereda el de la app), sin shell, oculto. */
export const opcionesDeRegExe = (systemRoot: string) => ({
  env: { SystemRoot: systemRoot },
  shell: false,
  windowsHide: true,
  timeout: 5_000,
  maxBuffer: LIMITE_SALIDA,
  encoding: 'utf8' as const,
});

export function ejecutarRegExe(
  systemRoot: string,
  lanzar: typeof execFile = execFile,
): EjecutarReg {
  return (ruta, argumentos) =>
    new Promise((resolver) => {
      lanzar(ruta, [...argumentos], opcionesDeRegExe(systemRoot), (error, stdout) => {
        const codigo = error === null ? 0 : typeof error.code === 'number' ? error.code : -1;
        resolver({ codigo, salida: stdout });
      });
    });
}

/**
 * Lee el estado. `consultar` solo acepta un índice de `CONSULTAS`: nunca arma argumentos.
 */
export async function leerFirewall(entorno: {
  plataforma: NodeJS.Platform;
  systemRoot: string | undefined;
  ejecutar?: EjecutarReg;
}): Promise<EstadoFirewall> {
  if (entorno.plataforma !== 'win32') return { estado: 'no-aplica' };
  const ruta = rutaRegExe(entorno.systemRoot);
  if (ruta === null || entorno.systemRoot === undefined) return { estado: 'no-se-pudo' };
  const ejecutar = entorno.ejecutar ?? ejecutarRegExe(entorno.systemRoot);
  /** Una consulta que tiene que salir bien (la clave existe): si no, null. */
  const consultar = async (indice: number): Promise<string | null> => {
    const argumentos = CONSULTAS[indice];
    if (!argumentos) return null;
    try {
      const { codigo, salida } = await ejecutar(ruta, argumentos);
      return codigo === 0 && salida.length <= LIMITE_SALIDA ? salida : null;
    } catch {
      return null;
    }
  };

  try {
    // Las directivas, bajando de a una clave que SÍ existe: un «no existe» se ve en la lista del padre,
    // nunca se deduce de un error (un error es «no se pudo comprobar»).
    const directivas = new Map<Perfil, boolean | null>();
    const raiz = await consultar(0);
    if (raiz === null) return { estado: 'no-se-pudo' };
    if (subclaves(raiz, DIRECTIVAS).some((s) => s.toUpperCase() === 'MICROSOFT')) {
      const microsoft = await consultar(1);
      if (microsoft === null) return { estado: 'no-se-pudo' };
      if (
        subclaves(microsoft, DIRECTIVAS_MICROSOFT).some(
          (s) => s.toUpperCase() === 'WINDOWSFIREWALL',
        )
      ) {
        const firewall = await consultar(2);
        if (firewall === null) return { estado: 'no-se-pudo' };
        const presentes = subclaves(firewall, DIRECTIVAS_FIREWALL).map((s) => s.toUpperCase());
        for (const [i, { perfil, directiva }] of PERFILES.entries()) {
          if (!presentes.includes(directiva.toUpperCase())) continue;
          const salida = await consultar(3 + i);
          if (salida === null) return { estado: 'no-se-pudo' };
          const valor = valorEnableFirewall(salida);
          if (valor === 'invalido') return { estado: 'no-se-pudo' };
          directivas.set(perfil, valor);
        }
      }
    }
    // La configuración local de cada perfil: tiene que estar.
    const apagados: Perfil[] = [];
    for (const [i, { perfil }] of PERFILES.entries()) {
      const directiva = directivas.get(perfil);
      let encendido: boolean;
      if (typeof directiva === 'boolean') encendido = directiva;
      else {
        const salida = await consultar(3 + PERFILES.length + i);
        if (salida === null) return { estado: 'no-se-pudo' };
        const valor = valorEnableFirewall(salida);
        if (typeof valor !== 'boolean') return { estado: 'no-se-pudo' };
        encendido = valor;
      }
      if (!encendido) apagados.push(perfil);
    }
    return apagados.length === 0
      ? { estado: 'encendido' }
      : { estado: 'apagado', perfiles: apagados };
  } catch {
    return { estado: 'no-se-pudo' };
  }
}

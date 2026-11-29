import { randomUUID } from 'node:crypto';
import {
  abrirClaveProyecto,
  borrar,
  cifrarCampo,
  crearClaveProyecto,
  descifrarCampo,
} from '@qatlas/crypto';
import {
  actualizarCredencial,
  actualizarProyecto,
  agregarAutorizacion,
  agregarCredencial,
  borrarCredencial,
  borrarFilasConLapida,
  completarBorradosPendientes,
  insertarProyecto,
  invalidarAutorizacion,
  leerCredencial,
  leerCredenciales,
  leerProyecto,
  leerProyectos,
  nombreEnUso,
  reemplazarSecretoCredencial,
  registrarAuditoria,
  registrarLapidas,
  ultimaAutorizacion,
  type BaseCifrada,
  type FilaCredencial,
  type FilaProyecto,
} from '@qatlas/db';
import {
  estrategiaDisponible,
  normalizarNombreProyecto,
  renderizarDeclaracion,
  PROYECTO_POR_DEFECTO,
  verificarAutorizacion,
  VERSION_DECLARACION,
  type CredencialResumen,
  type ErrorValidacion,
  type EstadoAutorizacion as EstadoAutorizacionContrato,
  type IndicadorExito,
  type IpcRequest,
  type IpcResponse,
  type PasoLogin,
  type ProyectoDetalle,
  type ProyectoEntrada,
  type ProyectoResumen,
} from '@qatlas/shared';
import { proponerDominio, validarAlcance, validarUrlLogin } from '@qatlas/shared/dominios';
import type { ServicioBoveda } from '../boveda/servicio';

export interface DatosDeEjecucion {
  urlBase: string;
  dominios: string[];
  sistemaInterno: boolean;
  puertosLocales: number[];
  dominiosAutenticacion: string[];
  sesionMaxMinutos: number | null;
  permitirLoginHttp: boolean;
  maxRps: number;
  maxPaginas: number;
  maxProfundidad: number;
  maxMinutos: number;
  timeoutPaginaSegundos: number;
  soloLectura: boolean;
  exclusiones: string[];
  /** EVI-05: sin video ni snapshots, y todos los campos tapados en las capturas. */
  modoDatosSensibles: boolean;
  selectoresSensibles: string[];
}

export interface Aceptacion {
  aceptada: true;
  version: number;
  texto: string;
}

export class EntidadNoEncontrada extends Error {
  constructor() {
    super('No existe.');
    this.name = 'EntidadNoEncontrada';
  }
}

/** RN-PRY-01: el runner lo recibe en lugar de ejecutar. */
export class AutorizacionNoVigente extends Error {
  constructor(readonly motivo: string) {
    super('El proyecto no tiene una autorización vigente.');
    this.name = 'AutorizacionNoVigente';
  }
}

/**
 * Un proyecto recibido en un paquete es de solo lectura (ADR 050): no se edita, no se autoriza, no tiene
 * credenciales y no se escanea. Se puede ver y eliminar.
 */
export class ProyectoDeSoloLectura extends Error {
  constructor() {
    super('El proyecto es un paquete recibido: es de solo lectura.');
    this.name = 'ProyectoDeSoloLectura';
  }
}

export class CredencialARevisar extends Error {
  constructor() {
    super('La URL de login de la credencial ya no se puede usar.');
    this.name = 'CredencialARevisar';
  }
}

// Se comparan para saber qué cambió. Solo los nombres llegan a la auditoría.
const CAMPOS_EDITABLES = [
  'nombre',
  'descripcion',
  'urlBase',
  'dominios',
  'puertosLocales',
  'dominiosAutenticacion',
  'sesionMaxMinutos',
  'maxRps',
  'maxPaginas',
  'maxProfundidad',
  'timeoutPaginaSegundos',
  'maxMinutos',
  'exclusiones',
  'selectoresSensibles',
] as const;

// Relajar un control se registra aparte, con su sentido (principio 3.3).
const OPCIONES = [
  'soloLectura',
  'modoDatosSensibles',
  'sistemaInterno',
  'permitirLoginHttp',
] as const;

/** Lo que ata el secreto a su proyecto y a su credencial (ADR 013). */
export function contextoSecreto(proyectoId: string, credencialId: string): string {
  return `credencial/${proyectoId}/${credencialId}/secreto`;
}

function aEntrada(fila: FilaProyecto): ProyectoEntrada {
  return {
    nombre: fila.nombre,
    descripcion: fila.descripcion,
    urlBase: fila.urlBase,
    dominios: fila.dominiosPermitidos,
    puertosLocales: fila.puertosLocales,
    dominiosAutenticacion: fila.dominiosAutenticacion,
    sesionMaxMinutos: fila.sesionMaxMinutos,
    maxRps: fila.maxRps,
    maxPaginas: fila.maxPaginas,
    maxProfundidad: fila.maxProfundidad,
    timeoutPaginaSegundos: fila.timeoutPaginaSegundos,
    maxMinutos: fila.maxMinutos,
    soloLectura: fila.soloLectura,
    exclusiones: fila.exclusiones,
    modoDatosSensibles: fila.modoDatosSensibles,
    selectoresSensibles: fila.selectoresSensibles,
    sistemaInterno: fila.sistemaInterno,
    permitirLoginHttp: fila.permitirLoginHttp,
  };
}

function aColumnas(
  entrada: ProyectoEntrada,
  urlBase: string,
  dominios: string[],
  puertosLocales: number[],
  dominiosAutenticacion: string[],
) {
  return {
    nombre: entrada.nombre,
    nombreNormalizado: normalizarNombreProyecto(entrada.nombre),
    descripcion: entrada.descripcion,
    urlBase,
    dominiosPermitidos: dominios,
    puertosLocales,
    dominiosAutenticacion,
    sesionMaxMinutos: entrada.sesionMaxMinutos,
    maxRps: entrada.maxRps,
    maxPaginas: entrada.maxPaginas,
    maxProfundidad: entrada.maxProfundidad,
    timeoutPaginaSegundos: entrada.timeoutPaginaSegundos,
    maxMinutos: entrada.maxMinutos,
    soloLectura: entrada.soloLectura,
    exclusiones: entrada.exclusiones,
    modoDatosSensibles: entrada.modoDatosSensibles,
    selectoresSensibles: entrada.selectoresSensibles,
    sistemaInterno: entrada.sistemaInterno,
    permitirLoginHttp: entrada.permitirLoginHttp,
  };
}

const iguales = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

function estadoDe(base: BaseCifrada, fila: FilaProyecto) {
  const aceptada = ultimaAutorizacion(base, fila.id);
  return verificarAutorizacion(
    {
      urlBase: fila.urlBase,
      dominios: fila.dominiosPermitidos,
      sistemaInterno: fila.sistemaInterno,
      puertosLocales: fila.puertosLocales,
      dominiosAutenticacion: fila.dominiosAutenticacion,
    },
    aceptada && {
      urlBase: aceptada.urlBaseAceptada,
      dominios: aceptada.dominiosAceptados,
      sistemaInterno: aceptada.sistemaInternoAceptado,
      puertosLocales: aceptada.puertosAceptados,
      dominiosAutenticacion: aceptada.dominiosAutenticacionAceptados,
      version: aceptada.versionTexto,
      invalidada: aceptada.invalidadaEn !== null,
    },
  );
}

/** El login puede pasar por un dominio de autenticación: ahí está el proveedor de identidad. */
function loginValido(fila: FilaProyecto, urlLogin: string): boolean {
  return validarUrlLogin(urlLogin, {
    dominios: [...fila.dominiosPermitidos, ...fila.dominiosAutenticacion],
    permitirLoginHttp: fila.permitirLoginHttp,
  }).ok;
}

function aResumenCredencial(proyecto: FilaProyecto, fila: FilaCredencial): CredencialResumen {
  // Lista explícita de campos: la fila tiene el secreto cifrado y acá nunca se copia.
  return {
    id: fila.id,
    nombre: fila.nombre,
    usuario: fila.usuario,
    urlLogin: fila.urlLogin,
    pasosLogin: fila.pasosLogin as PasoLogin[],
    indicadorExito: (fila.indicadorExito ?? null) as IndicadorExito | null,
    rol: fila.rol,
    estrategia: fila.estrategia,
    secretoConfigurado: fila.secreto !== null,
    secretoActualizadoEn: fila.secretoActualizadoEn,
    requiereRevision: !loginValido(proyecto, fila.urlLogin),
  };
}

/**
 * Proyectos, autorización y credenciales (sección 6.2). Sin Electron: se prueba con Vitest.
 *
 * - La clave de un proyecto se abre solo para una operación y se borra enseguida.
 * - Cada acción y su auditoría van en la misma transacción.
 */
export class ServicioProyectos {
  /**
   * `alCambiarCredencial` avisa que una credencial o el alcance cambiaron: la sesión guardada de ese
   * proyecto deja de valer (ADR 026).
   */
  constructor(
    private readonly boveda: ServicioBoveda,
    private readonly alCambiarCredencial?: (proyectoId: string) => void,
  ) {}

  listar(): ProyectoResumen[] {
    return this.boveda.conAcceso((base) =>
      leerProyectos(base).map((fila) => ({
        id: fila.id,
        nombre: fila.nombre,
        urlBase: fila.urlBase,
        autorizacion: estadoDe(base, fila),
        credenciales: leerCredenciales(base, fila.id).length,
      })),
    );
  }

  obtener(id: string): ProyectoDetalle | null {
    return this.boveda.conAcceso((base) => {
      const fila = leerProyecto(base, id);
      if (!fila) return null;
      const aceptada = ultimaAutorizacion(base, id);
      return {
        ...aEntrada(fila),
        id: fila.id,
        autorizacion: estadoDe(base, fila),
        aceptadaEn: aceptada?.fecha ?? null,
        declaracion: {
          version: VERSION_DECLARACION,
          texto: renderizarDeclaracion({
            urlBase: fila.urlBase,
            dominios: fila.dominiosPermitidos,
            puertosLocales: fila.puertosLocales,
            dominiosAutenticacion: fila.dominiosAutenticacion,
          }),
        },
        credenciales: leerCredenciales(base, id).map((c) => aResumenCredencial(fila, c)),
      };
    });
  }

  private evaluar(base: BaseCifrada, entrada: ProyectoEntrada, excepto?: string) {
    const alcance = validarAlcance(entrada);
    const errores: ErrorValidacion[] = alcance.ok ? [] : [...alcance.errores];
    if (nombreEnUso(base, normalizarNombreProyecto(entrada.nombre), excepto)) {
      errores.unshift({ campo: 'nombre', motivo: 'nombre-repetido' });
    }
    return { errores, alcance };
  }

  validar(entrada: ProyectoEntrada, id?: string): IpcResponse<'proyectos:validar'> {
    return this.boveda.conAcceso((base) => {
      const { errores, alcance } = this.evaluar(base, entrada, id);
      return {
        errores,
        dominioPropuesto: proponerDominio(entrada.urlBase, entrada),
        declaracion: alcance.ok
          ? { version: VERSION_DECLARACION, texto: renderizarDeclaracion(alcance) }
          : null,
      };
    });
  }

  crear(entrada: ProyectoEntrada, aceptacion: Aceptacion): IpcResponse<'proyectos:crear'> {
    return this.boveda.conAcceso((base, maestra) => {
      const { errores, alcance } = this.evaluar(base, entrada);
      if (errores.length > 0 || !alcance.ok) return { resultado: 'rechazado', errores };

      const texto = renderizarDeclaracion(alcance);
      if (!this.aceptacionValida(aceptacion, texto)) {
        return {
          resultado: 'rechazado',
          errores: [{ campo: 'declaracion', motivo: 'declaracion-distinta' }],
        };
      }

      const id = randomUUID();
      const { clave, envuelta } = crearClaveProyecto(maestra, id);
      borrar(clave);
      base.transaction(() => {
        insertarProyecto(base, {
          id,
          ...aColumnas(
            entrada,
            alcance.urlBase,
            alcance.dominios,
            alcance.puertosLocales,
            alcance.dominiosAutenticacion,
          ),
          claveProyectoCifrada: envuelta,
        });
        this.registrarAceptacion(base, id, texto, {
          urlBase: alcance.urlBase,
          dominios: alcance.dominios,
          sistemaInterno: entrada.sistemaInterno,
          puertosLocales: alcance.puertosLocales,
          dominiosAutenticacion: alcance.dominiosAutenticacion,
        });
        registrarAuditoria(base, { accion: 'proyecto.crear', entidad: 'proyecto', entidadId: id });
      })();
      return { resultado: 'creado', id };
    });
  }

  actualizar(id: string, entrada: ProyectoEntrada): IpcResponse<'proyectos:actualizar'> {
    return this.boveda.conAcceso((base) => {
      const fila = this.proyectoModificable(base, id);
      const { errores, alcance } = this.evaluar(base, entrada, id);
      if (errores.length > 0 || !alcance.ok) return { resultado: 'rechazado', errores };

      const anterior = aEntrada(fila);
      const nueva: ProyectoEntrada = {
        ...entrada,
        urlBase: alcance.urlBase,
        dominios: alcance.dominios,
        puertosLocales: alcance.puertosLocales,
        dominiosAutenticacion: alcance.dominiosAutenticacion,
      };
      const cambio = (campo: keyof ProyectoEntrada) => !iguales(anterior[campo], nueva[campo]);
      const campos = CAMPOS_EDITABLES.filter(cambio);
      const opciones = OPCIONES.filter(cambio);
      // RN-PRY-03. "Sistema interno" cambia a qué se puede llegar; el login en http, no.
      const camposDeAlcance = (
        [
          'urlBase',
          'dominios',
          'sistemaInterno',
          'puertosLocales',
          'dominiosAutenticacion',
        ] as const
      ).filter(cambio);

      base.transaction(() => {
        actualizarProyecto(
          base,
          id,
          aColumnas(
            entrada,
            alcance.urlBase,
            alcance.dominios,
            alcance.puertosLocales,
            alcance.dominiosAutenticacion,
          ),
        );
        if (campos.length > 0) {
          registrarAuditoria(base, {
            accion: 'proyecto.editar',
            entidad: 'proyecto',
            entidadId: id,
            detalle: { campos },
          });
        }
        for (const opcion of opciones) {
          registrarAuditoria(base, {
            accion: nueva[opcion] ? 'opcion.activar' : 'opcion.desactivar',
            entidad: 'proyecto',
            entidadId: id,
            detalle: { campos: [opcion] },
          });
        }
        const aceptada = ultimaAutorizacion(base, id);
        if (camposDeAlcance.length > 0 && aceptada && aceptada.invalidadaEn === null) {
          invalidarAutorizacion(base, aceptada.id);
          registrarAuditoria(base, {
            accion: 'autorizacion.invalidar',
            entidad: 'autorizacion',
            entidadId: aceptada.id,
            detalle: { proyectoId: id, campos: camposDeAlcance },
          });
        }
      })();
      if (camposDeAlcance.length > 0) this.alCambiarCredencial?.(id);
      return {
        resultado: 'actualizado',
        autorizacion: estadoDe(base, this.proyectoExistente(base, id)),
      };
    });
  }

  /**
   * Borrado criptográfico (ADR 009): la clave envuelta se borra con `secure_delete`, y las páginas
   * libres se descartan con VACUUM. Si VACUUM falla, las filas ya no están y se reintenta al abrir.
   */
  eliminar(id: string, nombreConfirmacion: string): IpcResponse<'proyectos:eliminar'> {
    return this.boveda.conAcceso((base) => {
      const fila = this.proyectoExistente(base, id);
      if (nombreConfirmacion !== fila.nombre) return { resultado: 'nombre-no-coincide' };
      base.transaction(() => {
        registrarLapidas(base, [{ proyectoId: id, eliminadoEn: new Date().toISOString() }]);
        borrarFilasConLapida(base);
        registrarAuditoria(base, {
          accion: 'proyecto.eliminar',
          entidad: 'proyecto',
          entidadId: id,
        });
      })();
      try {
        completarBorradosPendientes(base);
      } catch {
        // Se completa al abrir la base.
      }
      this.alCambiarCredencial?.(id);
      return { resultado: 'eliminado' };
    });
  }

  aceptarAutorizacion(
    id: string,
    aceptacion: Aceptacion,
  ): IpcResponse<'proyectos:aceptarAutorizacion'> {
    return this.boveda.conAcceso((base) => {
      const fila = this.proyectoModificable(base, id);
      const texto = renderizarDeclaracion({
        urlBase: fila.urlBase,
        dominios: fila.dominiosPermitidos,
        puertosLocales: fila.puertosLocales,
        dominiosAutenticacion: fila.dominiosAutenticacion,
      });
      if (!this.aceptacionValida(aceptacion, texto)) return { resultado: 'declaracion-distinta' };
      base.transaction(() => {
        this.registrarAceptacion(base, id, texto, {
          urlBase: fila.urlBase,
          dominios: fila.dominiosPermitidos,
          sistemaInterno: fila.sistemaInterno,
          puertosLocales: fila.puertosLocales,
          dominiosAutenticacion: fila.dominiosAutenticacion,
        });
      })();
      return { resultado: 'aceptada' };
    });
  }

  /** El texto aceptado es el que corresponde al alcance que se guarda, no otro. */
  private aceptacionValida(aceptacion: Aceptacion, texto: string): boolean {
    return aceptacion.version === VERSION_DECLARACION && aceptacion.texto === texto;
  }

  private registrarAceptacion(
    base: BaseCifrada,
    proyectoId: string,
    texto: string,
    alcance: {
      urlBase: string;
      dominios: string[];
      sistemaInterno: boolean;
      puertosLocales: number[];
      dominiosAutenticacion: string[];
    },
  ): void {
    agregarAutorizacion(base, {
      proyectoId,
      textoAceptado: texto,
      versionTexto: VERSION_DECLARACION,
      urlBaseAceptada: alcance.urlBase,
      dominiosAceptados: alcance.dominios,
      sistemaInternoAceptado: alcance.sistemaInterno,
      puertosAceptados: alcance.puertosLocales,
      dominiosAutenticacionAceptados: alcance.dominiosAutenticacion,
    });
    registrarAuditoria(base, {
      accion: 'autorizacion.aceptar',
      entidad: 'proyecto',
      entidadId: proyectoId,
    });
  }

  /** RN-PRY-01, para el runner de la semana 5. Un proyecto inexistente tampoco está autorizado. */
  estadoAutorizacion(id: string): EstadoAutorizacionContrato {
    return this.boveda.conAcceso((base) => {
      const fila = leerProyecto(base, id);
      return fila ? estadoDe(base, fila) : { vigente: false, motivo: 'sin-aceptar' };
    });
  }

  exigirAutorizacion(id: string): void {
    // Un paquete recibido nunca se escanea, aunque alguien le agregara una autorización.
    if (this.esDeSoloLectura(id)) throw new ProyectoDeSoloLectura();
    const estado = this.estadoAutorizacion(id);
    if (!estado.vigente) throw new AutorizacionNoVigente(estado.motivo);
  }

  /**
   * Una credencial por estrategia (ADR 025). Lo que cada una exige se valida acá: el contrato no sabe de
   * estrategias para no abrir un campo libre donde quede un valor secreto.
   */
  guardarCredencial(
    solicitud: IpcRequest<'credenciales:guardar'>,
  ): IpcResponse<'credenciales:guardar'> {
    return this.boveda.conAcceso((base, maestra) => {
      const { proyectoId, nombre, rol, estrategia, usuario, urlLogin, pasosLogin } = solicitud;
      const indicadorExito = solicitud.indicadorExito ?? null;
      const proyecto = this.proyectoModificable(base, proyectoId);
      const credencialId = 'credencialId' in solicitud ? solicitud.credencialId : undefined;
      const secretoNuevo = 'secreto' in solicitud ? solicitud.secreto : undefined;
      const rechazar = (campo: ErrorValidacion['campo'], motivo: ErrorValidacion['motivo']) => ({
        resultado: 'rechazado' as const,
        errores: [{ campo, motivo }],
      });

      const rolLimpio = rol.trim();
      const repetido = leerCredenciales(base, proyectoId).some(
        (c) =>
          c.id !== credencialId &&
          c.rol.toLocaleLowerCase('es') === rolLimpio.toLocaleLowerCase('es'),
      );
      if (repetido) return rechazar('rol', 'rol-repetido');

      const conUsuario =
        estrategia === 'formulario' || estrategia === 'sso' || estrategia === 'basica';
      if (conUsuario && !usuario) return rechazar('usuario', 'usuario-requerido');
      const anterior = credencialId
        ? this.credencialExistente(base, proyectoId, credencialId)
        : undefined;
      // La estrategia no cambia: el secreto guardado es de otra forma (una contraseña no es un enlace).
      if (anterior && anterior.estrategia !== estrategia) {
        return rechazar('estrategia', 'estrategia-fija');
      }
      // Una forma pendiente no se crea; la que ya existe se puede editar, pero no se usa.
      if (!anterior && !estrategiaDisponible(estrategia)) {
        return rechazar('estrategia', 'estrategia-no-disponible');
      }
      if (estrategia === 'asistido' && secretoNuevo !== undefined) {
        return rechazar('secreto', 'secreto-no-corresponde');
      }
      if (!anterior && estrategia !== 'asistido' && secretoNuevo === undefined) {
        return rechazar('secreto', 'secreto-requerido');
      }

      const dominiosDeLogin = [...proyecto.dominiosPermitidos, ...proyecto.dominiosAutenticacion];
      // El token en la URL: el secreto es la URL de entrada, y tiene que estar en el alcance.
      let urlDeEntrada = urlLogin;
      if (estrategia === 'token-url' && secretoNuevo !== undefined) {
        const entrada = validarUrlLogin(secretoNuevo, {
          dominios: dominiosDeLogin,
          permitirLoginHttp: proyecto.permitirLoginHttp,
        });
        if (!entrada.ok) return rechazar('secreto', entrada.motivo);
        const url = new URL(entrada.url);
        urlDeEntrada = url.origin + url.pathname;
      }
      const login = validarUrlLogin(urlDeEntrada, {
        dominios: dominiosDeLogin,
        permitirLoginHttp: proyecto.permitirLoginHttp,
      });
      if (!login.ok) return rechazar('urlLogin', login.motivo);
      // La básica va en cada pedido, no solo en el login: sobre http hace falta la opción, también en
      // los equipos locales y en .test (el runner lo vuelve a decidir pedido por pedido).
      if (
        estrategia === 'basica' &&
        new URL(login.url).protocol === 'http:' &&
        !proyecto.permitirLoginHttp
      ) {
        return rechazar('urlLogin', 'login-sin-cifrar');
      }

      const datos = {
        nombre: nombre.trim(),
        rol: rolLimpio,
        estrategia,
        usuario: conUsuario ? usuario : '',
        urlLogin: login.url,
        pasosLogin: estrategia === 'formulario' || estrategia === 'sso' ? pasosLogin : [],
        indicadorExito,
      };

      if (!anterior) {
        const id = randomUUID();
        const secreto =
          secretoNuevo === undefined
            ? null
            : this.cifrarSecreto(maestra, proyecto, id, secretoNuevo);
        base.transaction(() => {
          agregarCredencial(base, { id, proyectoId, ...datos, secreto });
          this.auditarCredencial(base, 'credencial.guardar', id, proyectoId);
        })();
        this.alCambiarCredencial?.(proyectoId);
        return { resultado: 'guardada', credencialId: id };
      }

      base.transaction(() => {
        // En el token en la URL, la URL de login sale del enlace: solo cambia con el secreto.
        actualizarCredencial(base, anterior.id, {
          ...datos,
          urlLogin: estrategia === 'token-url' ? anterior.urlLogin : datos.urlLogin,
        });
        this.auditarCredencial(base, 'credencial.guardar', anterior.id, proyectoId);
      })();
      this.alCambiarCredencial?.(proyectoId);
      return { resultado: 'guardada', credencialId: anterior.id };
    });
  }

  reemplazarSecreto(
    proyectoId: string,
    credencialId: string,
    secreto: string,
  ): IpcResponse<'credenciales:reemplazarSecreto'> {
    return this.boveda.conAcceso((base, maestra) => {
      const proyecto = this.proyectoModificable(base, proyectoId);
      const actual = this.credencialExistente(base, proyectoId, credencialId);
      if (actual.estrategia === 'asistido') {
        return {
          resultado: 'rechazado',
          errores: [{ campo: 'secreto', motivo: 'secreto-no-corresponde' }],
        };
      }
      let urlLogin: string | undefined;
      if (actual.estrategia === 'token-url') {
        const entrada = validarUrlLogin(secreto, {
          dominios: [...proyecto.dominiosPermitidos, ...proyecto.dominiosAutenticacion],
          permitirLoginHttp: proyecto.permitirLoginHttp,
        });
        if (!entrada.ok) {
          return {
            resultado: 'rechazado',
            errores: [{ campo: 'secreto', motivo: entrada.motivo }],
          };
        }
        const url = new URL(entrada.url);
        urlLogin = url.origin + url.pathname;
      }
      const cifrado = this.cifrarSecreto(maestra, proyecto, credencialId, secreto);
      base.transaction(() => {
        reemplazarSecretoCredencial(base, credencialId, cifrado, urlLogin);
        this.auditarCredencial(base, 'credencial.reemplazar_secreto', credencialId, proyectoId);
      })();
      this.alCambiarCredencial?.(proyectoId);
      return { resultado: 'reemplazado' };
    });
  }

  eliminarCredencial(
    proyectoId: string,
    credencialId: string,
  ): IpcResponse<'credenciales:eliminar'> {
    return this.boveda.conAcceso((base) => {
      this.proyectoModificable(base, proyectoId);
      this.credencialExistente(base, proyectoId, credencialId);
      base.transaction(() => {
        borrarCredencial(base, credencialId);
        this.auditarCredencial(base, 'credencial.eliminar', credencialId, proyectoId);
      })();
      this.alCambiarCredencial?.(proyectoId);
      return { resultado: 'eliminada' };
    });
  }

  /**
   * El único lugar donde se descifra un secreto, y ningún canal IPC llega acá. Lo usa el runner en
   * el momento del login. Exige autorización vigente y una URL de login admitida.
   */
  async usarSecreto<T>(
    proyectoId: string,
    credencialId: string,
    uso: (secreto: Buffer) => T | Promise<T>,
  ): Promise<T> {
    const secreto = this.boveda.conAcceso((base, maestra) => {
      const proyecto = this.proyectoExistente(base, proyectoId);
      const estado = estadoDe(base, proyecto);
      if (!estado.vigente) throw new AutorizacionNoVigente(estado.motivo);
      const credencial = this.credencialExistente(base, proyectoId, credencialId);
      if (!loginValido(proyecto, credencial.urlLogin)) throw new CredencialARevisar();
      if (credencial.secreto === null) throw new EntidadNoEncontrada();

      const clave = abrirClaveProyecto(maestra, proyectoId, proyecto.claveProyectoCifrada);
      try {
        return descifrarCampo(clave, contextoSecreto(proyectoId, credencialId), credencial.secreto);
      } finally {
        borrar(clave);
      }
    });
    try {
      return await uso(secreto);
    } finally {
      borrar(secreto);
    }
  }

  /** Lo que una ejecución necesita saber del proyecto. Nada de claves ni secretos. */
  datosDeEjecucion(id: string): DatosDeEjecucion | null {
    return this.boveda.conAcceso((base) => {
      const fila = leerProyecto(base, id);
      if (!fila) return null;
      return {
        urlBase: fila.urlBase,
        dominios: fila.dominiosPermitidos,
        sistemaInterno: fila.sistemaInterno,
        puertosLocales: fila.puertosLocales,
        dominiosAutenticacion: fila.dominiosAutenticacion,
        sesionMaxMinutos: fila.sesionMaxMinutos,
        permitirLoginHttp: fila.permitirLoginHttp,
        maxRps: fila.maxRps,
        maxPaginas: fila.maxPaginas,
        maxProfundidad: fila.maxProfundidad,
        maxMinutos: fila.maxMinutos,
        timeoutPaginaSegundos: fila.timeoutPaginaSegundos,
        soloLectura: fila.soloLectura,
        exclusiones: fila.exclusiones,
        modoDatosSensibles: fila.modoDatosSensibles,
        selectoresSensibles: fila.selectoresSensibles,
      };
    });
  }

  /**
   * La clave del proyecto, solo durante `uso` y de forma síncrona: después se borra. Para crear el
   * cifrador o el descifrador de una evidencia, que derivan lo suyo al crearse (ADR 035).
   */
  conClaveProyecto<T>(proyectoId: string, uso: (clave: Buffer) => T): T {
    return this.boveda.conAcceso((base, maestra) => {
      const proyecto = this.proyectoExistente(base, proyectoId);
      const clave = abrirClaveProyecto(maestra, proyectoId, proyecto.claveProyectoCifrada);
      try {
        return uso(clave);
      } finally {
        borrar(clave);
      }
    });
  }

  /** Lo que una prueba de login necesita de la credencial, sin el secreto. */
  datosDeLogin(proyectoId: string, credencialId: string): CredencialResumen | null {
    return this.boveda.conAcceso((base) => {
      const proyecto = leerProyecto(base, proyectoId);
      const fila = leerCredencial(base, proyectoId, credencialId);
      return proyecto && fila ? aResumenCredencial(proyecto, fila) : null;
    });
  }

  /**
   * Cifra un dato de una ejecución con la clave del proyecto: si el proyecto se elimina, queda ilegible
   * (ADR 009). Para lo que puede traer contenido de la página, hasta la redacción de la semana 7.
   */
  cifrarDato(proyectoId: string, contexto: string, texto: string): Buffer {
    return this.boveda.conAcceso((base, maestra) => {
      const proyecto = this.proyectoExistente(base, proyectoId);
      const clave = abrirClaveProyecto(maestra, proyectoId, proyecto.claveProyectoCifrada);
      const bytes = Buffer.alloc(Buffer.byteLength(texto, 'utf8'));
      bytes.write(texto, 'utf8');
      try {
        return cifrarCampo(clave, contexto, bytes);
      } finally {
        borrar(clave, bytes);
      }
    });
  }

  descifrarDatos(
    proyectoId: string,
    datos: readonly { contexto: string; sellado: Buffer }[],
  ): string[] {
    return this.boveda.conAcceso((base, maestra) => {
      const proyecto = this.proyectoExistente(base, proyectoId);
      const clave = abrirClaveProyecto(maestra, proyectoId, proyecto.claveProyectoCifrada);
      try {
        return datos.map(({ contexto, sellado }) => {
          const bytes = descifrarCampo(clave, contexto, sellado);
          try {
            return bytes.toString('utf8');
          } finally {
            borrar(bytes);
          }
        });
      } finally {
        borrar(clave);
      }
    });
  }

  private cifrarSecreto(
    maestra: Buffer,
    proyecto: FilaProyecto,
    credencialId: string,
    secreto: string,
  ): Buffer {
    const clave = abrirClaveProyecto(maestra, proyecto.id, proyecto.claveProyectoCifrada);
    // Buffer.alloc: Buffer.from(string) puede usar el pool compartido, que no se puede borrar.
    const bytes = Buffer.alloc(Buffer.byteLength(secreto, 'utf8'));
    bytes.write(secreto, 'utf8');
    try {
      return cifrarCampo(clave, contextoSecreto(proyecto.id, credencialId), bytes);
    } finally {
      borrar(clave, bytes);
    }
  }

  private auditarCredencial(
    base: BaseCifrada,
    accion: 'credencial.guardar' | 'credencial.reemplazar_secreto' | 'credencial.eliminar',
    credencialId: string,
    proyectoId: string,
  ): void {
    registrarAuditoria(base, {
      accion,
      entidad: 'credencial',
      entidadId: credencialId,
      detalle: { proyectoId },
    });
  }

  private proyectoExistente(base: BaseCifrada, id: string): FilaProyecto {
    const fila = leerProyecto(base, id);
    if (!fila) throw new EntidadNoEncontrada();
    return fila;
  }

  /** Para todo lo que cambia un proyecto: uno recibido en un paquete no se toca. */
  private proyectoModificable(base: BaseCifrada, id: string): FilaProyecto {
    const fila = this.proyectoExistente(base, id);
    if (fila.origen === 'paquete') throw new ProyectoDeSoloLectura();
    return fila;
  }

  /** Si una importación falla a mitad de camino: borra el proyecto recibido que quedó a medias. */
  eliminarRecibido(id: string): void {
    const fila = this.boveda.conAcceso((base) => leerProyecto(base, id));
    if (fila?.origen === 'paquete') this.eliminar(id, fila.nombre);
  }

  esDeSoloLectura(id: string): boolean {
    return this.boveda.conAcceso((base) => leerProyecto(base, id)?.origen === 'paquete');
  }

  /**
   * El proyecto donde se guarda un paquete recibido (ADR 050): nuevo, de solo lectura y sin autorización,
   * así que no se puede escanear. El nombre dice qué es y cuándo llegó; si ya existe, lleva un número.
   */
  crearRecibido(): string {
    return this.boveda.conAcceso((base, maestra) => {
      const fecha = new Date().toISOString().slice(0, 16).replace('T', ' ');
      let nombre = `Paquete recibido ${fecha}`;
      for (let n = 2; nombreEnUso(base, normalizarNombreProyecto(nombre)); n++) {
        nombre = `Paquete recibido ${fecha} (${String(n)})`;
      }
      const id = randomUUID();
      const { clave, envuelta } = crearClaveProyecto(maestra, id);
      borrar(clave);
      base.transaction(() => {
        insertarProyecto(base, {
          id,
          nombre,
          nombreNormalizado: normalizarNombreProyecto(nombre),
          descripcion: 'Un reporte de bug recibido en un paquete cifrado. Es de solo lectura.',
          urlBase: '',
          dominiosPermitidos: [],
          puertosLocales: [],
          dominiosAutenticacion: [],
          ...PROYECTO_POR_DEFECTO,
          exclusiones: [],
          selectoresSensibles: [],
          claveProyectoCifrada: envuelta,
          origen: 'paquete',
        });
        registrarAuditoria(base, { accion: 'proyecto.crear', entidad: 'proyecto', entidadId: id });
      })();
      return id;
    });
  }

  private credencialExistente(base: BaseCifrada, proyectoId: string, id: string): FilaCredencial {
    const fila = leerCredencial(base, proyectoId, id);
    if (!fila) throw new EntidadNoEncontrada();
    return fila;
  }
}

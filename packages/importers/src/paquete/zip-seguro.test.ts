/**
 * El lector de ZIP para lo que llega de afuera (ENT-03, ADR 050): cada forma rota o maliciosa se rechaza
 * antes de usar nada. Los ZIP se arman a mano, campo por campo, para poder romper cada uno.
 */
import { crc32, deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { leerZipSeguro, type LimitesZip } from './zip-seguro';

interface Entrada {
  nombre: string;
  datos: Buffer;
  /** Para romper el ZIP: lo que dice la cabecera, distinto de lo que hay. */
  metodo?: number;
  banderas?: number;
  extra?: Buffer;
  crc?: number;
  tamano?: number;
  nombreLocal?: string;
}

/** Un ZIP como el de QAtlas, con la posibilidad de romper cada campo. */
function zip(
  entradas: Entrada[],
  opciones: { comentario?: string; desplazarLocal?: number } = {},
): Buffer {
  const locales: Buffer[] = [];
  const centrales: Buffer[] = [];
  let desplazamiento = 0;
  for (const e of entradas) {
    const metodo = e.metodo ?? 8;
    const comprimido = metodo === 8 ? deflateRawSync(e.datos) : e.datos;
    const nombre = Buffer.from(e.nombre, 'utf8');
    const nombreLocal = Buffer.from(e.nombreLocal ?? e.nombre, 'utf8');
    const extra = e.extra ?? Buffer.alloc(0);
    const crc = e.crc ?? crc32(e.datos);
    const tamano = e.tamano ?? e.datos.length;
    const banderas = e.banderas ?? 0x0800;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(banderas, 6);
    local.writeUInt16LE(metodo, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comprimido.length, 18);
    local.writeUInt32LE(tamano, 22);
    local.writeUInt16LE(nombreLocal.length, 26);
    local.writeUInt16LE(extra.length, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(banderas, 8);
    central.writeUInt16LE(metodo, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x21, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(comprimido.length, 20);
    central.writeUInt32LE(tamano, 24);
    central.writeUInt16LE(nombre.length, 28);
    central.writeUInt16LE(extra.length, 30);
    central.writeUInt32LE(desplazamiento + (opciones.desplazarLocal ?? 0), 42);
    const bloque = Buffer.concat([local, nombreLocal, extra, comprimido]);
    locales.push(bloque);
    centrales.push(Buffer.concat([central, nombre, extra]));
    desplazamiento += bloque.length;
  }
  const directorio = Buffer.concat(centrales);
  const comentario = Buffer.from(opciones.comentario ?? '', 'utf8');
  const fin = Buffer.alloc(22);
  fin.writeUInt32LE(0x06054b50, 0);
  fin.writeUInt16LE(entradas.length, 8);
  fin.writeUInt16LE(entradas.length, 10);
  fin.writeUInt32LE(directorio.length, 12);
  fin.writeUInt32LE(desplazamiento, 16);
  fin.writeUInt16LE(comentario.length, 20);
  return Buffer.concat([...locales, directorio, fin, comentario]);
}

const LIMITES: LimitesZip = {
  entradas: 10,
  bytesDescomprimidos: 10_000,
  razonCompresion: 50,
  maximoDe: () => 5_000,
};

const bien = (nombre = 'manifest.json', datos = Buffer.from('{"a":1}')) => ({ nombre, datos });

describe('ZIP de afuera: lo que se acepta', () => {
  it('control: un ZIP como el de QAtlas se lee, con su contenido exacto', () => {
    const leido = leerZipSeguro(
      zip([bien(), { nombre: 'evidencias/a1.png', datos: Buffer.from('x'), metodo: 0 }]),
      LIMITES,
    );
    expect([...leido.keys()]).toEqual(['manifest.json', 'evidencias/a1.png']);
    expect(leido.get('manifest.json')?.toString()).toBe('{"a":1}');
  });
});

describe('ZIP de afuera: lo que se rechaza', () => {
  const formato = { motivo: 'formato' };
  const limite = { motivo: 'limite' };
  const casos: [string, Buffer, { motivo: string }][] = [
    ['con comentario', zip([bien()], { comentario: 'hola' }), formato],
    ['con un campo extra', zip([{ ...bien(), extra: Buffer.from([1, 0, 0, 0]) }]), formato],
    ['cifrado (bandera 0)', zip([{ ...bien(), banderas: 0x0801 }]), formato],
    ['con descriptor de datos (bandera 3)', zip([{ ...bien(), banderas: 0x0808 }]), formato],
    ['con otro método de compresión', zip([{ ...bien(), metodo: 12 }]), formato],
    ['ZIP64', zip([{ ...bien(), tamano: 0xffffffff }]), formato],
    ['una ruta que sale de la carpeta', zip([bien('../fuera.txt')]), formato],
    ['una ruta absoluta', zip([bien('/etc/passwd.txt')]), formato],
    ['una barra invertida', zip([bien('a\\b.txt')]), formato],
    ['mayúsculas o espacios en el nombre', zip([bien('Reporte Final.txt')]), formato],
    ['nombres repetidos', zip([bien(), bien()]), formato],
    ['CRC que no coincide', zip([{ ...bien(), crc: 1 }]), formato],
    ['tamaño declarado que no coincide', zip([{ ...bien(), tamano: 3 }]), formato],
    ['cabecera local con otro nombre', zip([{ ...bien(), nombreLocal: 'otro.json' }]), formato],
    ['una entrada que apunta a otro lugar', zip([bien()], { desplazarLocal: 7 }), formato],
    ['vacío', zip([]), formato],
    ['truncado', zip([bien()]).subarray(0, 30), formato],
    [
      'más entradas que el límite',
      zip(Array.from({ length: 11 }, (_, i) => bien(`a${String(i)}.txt`))),
      limite,
    ],
    [
      'una bomba: mucho más grande descomprimido',
      zip([{ nombre: 'a.txt', datos: Buffer.alloc(4_000, 0) }]),
      limite,
    ],
    [
      'una entrada más grande que su límite',
      zip([{ nombre: 'a.txt', datos: Buffer.alloc(6_000, 7), metodo: 0 }]),
      limite,
    ],
    [
      'el total descomprimido supera el límite',
      zip(
        Array.from({ length: 3 }, (_, i) => ({
          nombre: `a${String(i)}.txt`,
          datos: Buffer.alloc(4_000, 7),
          metodo: 0,
        })),
      ),
      limite,
    ],
  ];

  for (const [caso, datos, motivo] of casos) {
    it(caso, () => {
      expect(() => leerZipSeguro(datos, LIMITES)).toThrow(expect.objectContaining(motivo));
    });
  }
});

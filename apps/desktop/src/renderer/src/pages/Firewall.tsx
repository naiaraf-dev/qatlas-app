import { useEffect, useState } from 'react';
import type { IpcResponse } from '@qatlas/shared';
import { Button, Card, CheckItem } from '../ui/components';
import { Aviso } from './proyectos/comunes';

type Estado = IpcResponse<'security:firewall'>;

const NOMBRES = { dominio: 'dominio', privado: 'privado', publico: 'público' } as const;

/** «público», «privado y público», «dominio, privado y público». */
function listaDePerfiles(perfiles: readonly (keyof typeof NOMBRES)[]): string {
  const nombres = perfiles.map((p) => NOMBRES[p]);
  return nombres.length <= 1
    ? (nombres[0] ?? '')
    : `${nombres.slice(0, -1).join(', ')} y ${nombres.at(-1) ?? ''}`;
}

const POR_QUE =
  'La regla de QAtlas que bloquea las conexiones entrantes al navegador de pruebas solo funciona con el firewall encendido.';

/** Lee el estado una vez (lo lee el proceso principal, D7 a); `actualizar` lo vuelve a leer. */
export function useFirewall() {
  const [estado, setEstado] = useState<Estado | 'cargando'>('cargando');
  const leer = () =>
    window.qatlas.security.firewall().then((res) => {
      setEstado(res.ok ? res.data : { estado: 'no-se-pudo' });
    });
  const actualizar = async () => {
    setEstado('cargando');
    await leer();
  };
  useEffect(() => {
    void leer();
  }, []);
  return { estado, actualizar };
}

/** El texto del aviso, o null si no hay nada que avisar. */
function textoDelAviso(estado: Estado | 'cargando'): string | null {
  if (estado === 'cargando') return null;
  if (estado.estado === 'apagado') {
    const plural = estado.perfiles.length > 1;
    return `El firewall de Windows está apagado en ${plural ? 'los perfiles' : 'el perfil'} ${listaDePerfiles(estado.perfiles)}. ${POR_QUE} Encendelo desde Seguridad de Windows.`;
  }
  if (estado.estado === 'no-se-pudo')
    return `No se pudo comprobar el estado del firewall de Windows. ${POR_QUE}`;
  return null;
}

/** Inicio: solo si hay algo que avisar. */
export function AvisoFirewall() {
  const { estado } = useFirewall();
  const texto = textoDelAviso(estado);
  return texto === null ? null : (
    <div className="mb-4">
      <Aviso>{texto}</Aviso>
    </div>
  );
}

/** Privacidad y conexiones: el estado, siempre con texto. */
export function TarjetaFirewall() {
  const { estado, actualizar } = useFirewall();
  const texto = textoDelAviso(estado);
  return (
    <Card
      title="Firewall de Windows"
      action={
        <Button disabled={estado === 'cargando'} onClick={() => void actualizar()}>
          Volver a comprobar
        </Button>
      }
    >
      {estado === 'cargando' ? (
        <p className="text-muted">Comprobando…</p>
      ) : estado.estado === 'encendido' ? (
        <ul>
          <CheckItem ok>Encendido en los perfiles dominio, privado y público</CheckItem>
        </ul>
      ) : estado.estado === 'no-aplica' ? (
        <p className="text-muted">Esta comprobación es solo para Windows.</p>
      ) : (
        <Aviso>{texto}</Aviso>
      )}
    </Card>
  );
}

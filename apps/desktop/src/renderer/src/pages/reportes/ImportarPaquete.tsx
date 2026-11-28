import { useId, useState } from 'react';
import { Button, Card } from '../../ui/components';
import { EntradaSensible, useCampoSensible } from '../../ui/EntradaSensible';

/**
 * Importar un paquete recibido (ENT-01, ENT-08, ADR 050). La contraseña va al proceso principal y nunca
 * vuelve; el archivo lo elige el principal. Lo que llega se abre en un proceso aislado y se guarda en un
 * proyecto nuevo, de solo lectura.
 */

const MOTIVOS: Record<string, string> = {
  'contrasena-invalida':
    'Eso no parece una contraseña de paquete: son 26 letras y números, en grupos de 4.',
  'demasiado-grande': 'El paquete es más grande de lo que QAtlas acepta (200 MB).',
  tamano: 'El paquete es más grande de lo que QAtlas acepta (200 MB).',
  version: 'El paquete es de una versión de QAtlas que esta no sabe abrir.',
  formato: 'El archivo no es un paquete de QAtlas.',
  'contrasena-o-alterado':
    'La contraseña no es la de este paquete, o el paquete se alteró. No se importó nada.',
  limite:
    'El paquete supera los límites de QAtlas (tamaño o cantidad de archivos). No se importó nada.',
  manifiesto: 'El contenido del paquete no es válido. No se importó nada.',
  'archivo-invalido': 'Un archivo del paquete no es válido. No se importó nada.',
  'tiempo-agotado': 'Abrir el paquete tardó demasiado y se cortó. No se importó nada.',
  'memoria-agotada': 'Abrir el paquete usó demasiada memoria y se cortó. No se importó nada.',
  'proceso-fallo': 'El proceso que abre el paquete falló. No se importó nada.',
  'no-se-pudo-guardar': 'No se pudo guardar lo recibido. No quedó nada a medias.',
};

export function ImportarPaquete({ alImportar }: { alImportar: (reporteId: string) => void }) {
  const campo = useCampoSensible();
  const id = useId();
  const [ocupado, setOcupado] = useState(false);
  const [mensaje, setMensaje] = useState('');

  const importar = async () => {
    if (!campo.tieneTexto || ocupado) return;
    setOcupado(true);
    setMensaje('Abriendo el paquete en un proceso aparte…');
    const res = await window.qatlas.paquetes.importar({ contrasena: campo.tomar() });
    setOcupado(false);
    if (!res.ok) {
      setMensaje('No se pudo importar el paquete.');
    } else if (res.data.resultado === 'importado') {
      setMensaje('');
      alImportar(res.data.reporteId);
    } else if (res.data.resultado === 'cancelado') {
      setMensaje('Se canceló: no se importó nada.');
    } else {
      setMensaje(MOTIVOS[res.data.motivo] ?? 'No se pudo importar el paquete.');
    }
  };

  return (
    <Card title="Importar un paquete recibido">
      <div className="flex flex-col gap-3">
        <p className="text-[13.5px] text-text-2">
          Un reporte de bug con su evidencia, en un archivo .qatlas-paquete. Se abre en un proceso
          aparte, sin red y sin acceso a tus datos, y se guarda en un proyecto nuevo de solo
          lectura.
        </p>
        <div className="flex max-w-md flex-col gap-1.5">
          <label htmlFor={id} className="font-medium">
            Contraseña del paquete
          </label>
          <EntradaSensible id={id} campo={campo} autocompletar="current-password" />
        </div>
        <div>
          <Button disabled={!campo.tieneTexto || ocupado} onClick={() => void importar()}>
            Elegir el paquete e importar…
          </Button>
        </div>
        <p role="status" className="text-[13.5px] text-text-2">
          {mensaje}
        </p>
      </div>
    </Card>
  );
}

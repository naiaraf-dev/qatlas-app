import { useEffect, useState } from 'react';
import type { IpcResponse } from '@qatlas/shared';
import { Button, Card } from '../../ui/components';
import { Casilla, Selector } from '../../ui/controles';
import { Aviso } from '../proyectos/comunes';
import { fecha, NOMBRE_ESTADO_EJECUCION } from '../hallazgos/textos';

/**
 * El reporte de ejecución (6.5.1, EXP-04, ADR 049): métricas y gráficos de un escaneo terminado, en PDF o en
 * un HTML de un solo archivo. Por la exportación guiada: qué incluye, «no está cifrado», confirmación si la
 * ejecución redactó secretos, y el destino lo elige el proceso principal.
 */

type Ejecucion = IpcResponse<'ejecuciones:listarTodas'>[number];
type Vista = Extract<IpcResponse<'informes:vistaPrevia'>, { resultado: 'lista' }>;
type Formato = 'pdf' | 'html';

const TERMINADAS = new Set(['finalizada', 'fallida', 'cancelada']);

const RECHAZOS: Record<string, string> = {
  'no-existe': 'La ejecución ya no existe.',
  'no-terminada': 'La ejecución todavía no terminó.',
  'requiere-confirmacion': 'La ejecución redactó secretos: confirmá que lo revisaste.',
  'no-se-pudo-generar':
    'No se pudo generar el archivo de forma segura, así que no se exportó nada.',
};

export function ReporteEjecucion() {
  const [ejecuciones, setEjecuciones] = useState<Ejecucion[] | null>(null);
  const [elegida, setElegida] = useState<string>('');
  const [formato, setFormato] = useState<Formato>('html');
  const [vista, setVista] = useState<Vista | null>(null);
  const [revisada, setRevisada] = useState(false);
  const [resultado, setResultado] = useState('');

  useEffect(() => {
    void window.qatlas.ejecuciones.listarTodas({ proyectoId: null }).then((res) => {
      const lista = res.ok
        ? res.data.filter((e) => e.tipo === 'escaneo' && TERMINADAS.has(e.estado))
        : [];
      setEjecuciones(lista);
      setElegida(lista[0]?.id ?? '');
    });
  }, []);

  const invalidar = () => {
    setVista(null);
    setRevisada(false);
    setResultado('');
  };

  const pedirVista = async () => {
    const res = await window.qatlas.informes.vistaPrevia({ ejecucionId: elegida });
    if (res.ok && res.data.resultado === 'lista') {
      setVista(res.data);
      setResultado('');
    } else {
      setVista(null);
      setResultado(
        res.ok && res.data.resultado === 'rechazada'
          ? (RECHAZOS[res.data.motivo] ?? '')
          : 'No se pudo armar la vista previa.',
      );
    }
  };

  const exportar = async () => {
    const res = await window.qatlas.informes.exportar({
      ejecucionId: elegida,
      formato,
      confirmaAlertas: revisada,
    });
    if (!res.ok) setResultado('No se pudo exportar.');
    else if (res.data.resultado === 'exportado')
      setResultado('Se exportó el reporte de ejecución. Quedó registrado en la auditoría.');
    else if (res.data.resultado === 'cancelado')
      setResultado('Se canceló: no se guardó ningún archivo.');
    else setResultado(RECHAZOS[res.data.motivo] ?? 'No se pudo exportar.');
  };

  return (
    <Card title="Reporte de ejecución">
      <div className="flex flex-col gap-4">
        <p className="text-[13.5px] text-text-2">
          Las métricas y los gráficos de un escaneo terminado, para compartir con el equipo. En PDF,
          o en un HTML de un solo archivo que se abre sin conexión y sin JavaScript.
        </p>
        {ejecuciones !== null && ejecuciones.length === 0 && (
          <p className="text-muted">Todavía no hay escaneos terminados.</p>
        )}
        {ejecuciones !== null && ejecuciones.length > 0 && (
          <>
            <div className="grid gap-4 md:grid-cols-2">
              <Selector
                etiqueta="Ejecución"
                valor={elegida}
                opciones={ejecuciones.map((e) => ({
                  valor: e.id,
                  texto: `${e.proyectoNombre} · ${fecha(e.inicio)} · ${NOMBRE_ESTADO_EJECUCION[e.estado]}`,
                }))}
                alCambiar={(id) => {
                  setElegida(id);
                  invalidar();
                }}
              />
              <Selector<Formato>
                etiqueta="Formato del reporte de ejecución"
                valor={formato}
                opciones={[
                  { valor: 'html', texto: 'HTML de un solo archivo' },
                  { valor: 'pdf', texto: 'PDF' },
                ]}
                alCambiar={(f) => {
                  setFormato(f);
                  invalidar();
                }}
              />
            </div>
            <div>
              <Button onClick={() => void pedirVista()}>Ver qué incluye</Button>
            </div>
          </>
        )}
        {vista && (
          <section aria-label="Qué incluye el reporte de ejecución" className="flex flex-col gap-3">
            <Aviso>
              <p className="font-semibold">Este archivo no está cifrado.</p>
              <p>Cualquiera que lo tenga lo puede leer.</p>
            </Aviso>
            <ul className="flex list-disc flex-col gap-1 pl-5 text-[13.5px]">
              {vista.contenido.map((linea) => (
                <li key={linea}>{linea}</li>
              ))}
            </ul>
            {vista.alertasSinRevisar > 0 && (
              <div className="flex flex-col gap-2">
                <Aviso>
                  La ejecución redactó {vista.alertasSinRevisar} secretos. Lo redactado sale tapado,
                  pero revisalo antes de compartir.
                </Aviso>
                <Casilla
                  etiqueta="Revisé lo redactado y quiero exportar igual"
                  marcada={revisada}
                  onChange={setRevisada}
                />
              </div>
            )}
            <div>
              <Button
                variant="primary"
                disabled={vista.alertasSinRevisar > 0 && !revisada}
                onClick={() => void exportar()}
              >
                Exportar el reporte de ejecución…
              </Button>
            </div>
          </section>
        )}
        <p role="status" className="text-[13.5px] text-text-2">
          {resultado}
        </p>
      </div>
    </Card>
  );
}

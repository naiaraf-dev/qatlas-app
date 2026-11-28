import { useEffect, useState } from 'react';
import type { EvidenciaVista, ReporteVista } from '@qatlas/shared';
import { Button, Card, PageHeader, SeverityBadge } from '../../ui/components';
import { fecha, NOMBRE_SEVERIDAD, NOMBRE_TIPO } from '../hallazgos/textos';
import { Aviso } from '../proyectos/comunes';
import { VisorDeEvidencia } from '../proyectos/Evidencias';

/**
 * Un reporte recibido en un paquete (ADR 050): de solo lectura. Todo se muestra como texto plano (ENT-05):
 * nada de HTML ni Markdown renderizado, y las URLs no son links. Las capturas y el video, en un canvas,
 * como cualquier evidencia.
 */
export function ReporteRecibido({
  reporte,
  alVolver,
}: {
  reporte: ReporteVista;
  alVolver: () => void;
}) {
  const [evidencias, setEvidencias] = useState<EvidenciaVista[] | null>(null);
  const ejecucionId = reporte.recibido?.ejecucionId;

  useEffect(() => {
    if (!ejecucionId) return;
    void window.qatlas.evidencias.listar({ ejecucionId }).then((res) => {
      setEvidencias(res.ok ? res.data : []);
    });
  }, [ejecucionId]);

  const { contenido } = reporte;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Reporte recibido"
        description="Llegó en un paquete cifrado. Es de solo lectura: no se edita, no se escanea y no se vuelve a exportar. Todo se muestra como texto."
      />
      <div>
        <Button onClick={alVolver}>Volver a los reportes</Button>
      </div>
      <Aviso>
        Lo recibido viene de otra persona. Se redactó otra vez al importarlo, pero no confíes en lo
        que dice sin verificarlo: las URLs se muestran como texto y no se abren.
      </Aviso>

      <Card title="Contenido">
        <dl className="grid gap-x-4 gap-y-3 text-[13.5px] sm:grid-cols-[max-content_1fr]">
          <dt className="font-medium">Título</dt>
          <dd className="whitespace-pre-wrap break-words">{contenido.titulo}</dd>
          <dt className="font-medium">Severidad</dt>
          <dd>
            <SeverityBadge severity={reporte.severidad} /> {NOMBRE_SEVERIDAD[reporte.severidad]}
          </dd>
          <dt className="font-medium">Pasos para reproducir</dt>
          <dd>
            <ol className="list-decimal pl-5">
              {contenido.pasos.map((paso, i) => (
                <li key={`${String(i)}-${paso}`} className="break-words">
                  {paso}
                </li>
              ))}
            </ol>
          </dd>
          <dt className="font-medium">Resultado esperado</dt>
          <dd className="whitespace-pre-wrap break-words">{contenido.esperado}</dd>
          <dt className="font-medium">Resultado obtenido</dt>
          <dd className="whitespace-pre-wrap break-words">{contenido.obtenido}</dd>
          <dt className="font-medium">Entorno</dt>
          <dd className="font-mono text-[12.5px] break-all">{contenido.entorno.url}</dd>
          <dt className="font-medium">Recibido</dt>
          <dd>{fecha(reporte.recibido?.recibidoEn ?? null)}</dd>
        </dl>
      </Card>

      <Card title="Hallazgos del reporte">
        <ul aria-label="Hallazgos recibidos" className="flex flex-col gap-2 text-[13.5px]">
          {reporte.hallazgos.map((h) => (
            <li key={h.id} className="flex flex-wrap items-center gap-2.5">
              <span className="font-medium break-words">{h.titulo}</span>
              <SeverityBadge severity={h.severidad} />
              <span className="font-mono text-[12.5px] break-all text-text-2">
                {NOMBRE_TIPO[h.tipo]} · {h.url}
              </span>
            </li>
          ))}
        </ul>
      </Card>

      <Card title="Evidencia recibida">
        <div className="flex flex-col gap-4">
          {(reporte.recibido?.detalles ?? []).map((d) => (
            <figure key={d.id} className="flex flex-col gap-1">
              <figcaption className="text-[13.5px] text-muted">
                Detalle de una aparición
                {d.secretosRedactados > 0 &&
                  ` · se redactaron ${String(d.secretosRedactados)} secretos`}
              </figcaption>
              <pre className="max-h-80 overflow-auto rounded-lg border border-border bg-surface-2 p-3 font-mono text-[12.5px] whitespace-pre-wrap break-words">
                {d.texto}
              </pre>
            </figure>
          ))}
          {evidencias === null && ejecucionId && <p className="text-muted">Cargando…</p>}
          {evidencias?.map((e) => (
            <VisorDeEvidencia key={e.id} evidencia={e} />
          ))}
        </div>
      </Card>
    </div>
  );
}

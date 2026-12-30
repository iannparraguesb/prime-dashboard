import { Fragment, useState } from "react";
import { Badge, NADA, fechaCorta } from "../ui";
import { totales, type VentaManual } from "../../lib/ventas";

const usd = (v: number | null) => (v === null ? NADA : `US$${Math.round(v).toLocaleString("es-CL")}`);

/** Ventas registradas a mano. Viven solo en este navegador, así que quitar una es
 *  definitivo: se pregunta antes, en la misma fila. */
export function VentasAMano({ ventas, alEditar, alBorrar, anunciar }: {
  ventas: VentaManual[];
  alEditar: (v: VentaManual) => void;
  alBorrar: (id: string) => void;
  anunciar: (texto: string) => void;
}) {
  const [porQuitar, setPorQuitar] = useState<string | null>(null);
  const t = totales(ventas);
  if (!ventas.length) return null;

  const enfocar = (id: string) => window.requestAnimationFrame(() => document.getElementById(id)?.focus());
  const cancelar = (id: string) => {
    setPorQuitar(null);
    enfocar(`quitar-${id}`);
  };
  const quitar = (v: VentaManual) => {
    // El foco pasa a la venta que queda en su lugar; si era la última, al título del pipeline.
    const k = ventas.findIndex((x) => x.id === v.id);
    const vecina = ventas[k + 1] ?? ventas[k - 1];
    setPorQuitar(null);
    alBorrar(v.id);
    anunciar(`Se quitó la venta de ${v.cliente}.`);
    enfocar(vecina ? `quitar-${vecina.id}` : "pipeline-titulo");
  };

  return (
    <div className="ventas-mano">
      <div className="ventas-mano-cabecera">
        <h3>
          Cargadas a mano <span className="num">{t.ventas}</span> · {usd(t.usd)}
          {t.sinMonto ? <small> + {t.sinMonto} sin monto</small> : null}
        </h3>
        {t.sinUtm ? <Badge tono="mal">{t.sinUtm} sin origen</Badge> : <Badge tono="bien">todas con origen</Badge>}
      </div>
      <p className="ventas-mano-nota">Están solo en este navegador: el resto del equipo no las ve y no suman a la facturación de arriba.</p>
      <div className="tabla-caja">
        <table className="tabla-mano">
          <thead>
            <tr>
              <th>Fecha</th>
              <th>Cliente</th>
              <th>Plan</th>
              <th>De dónde vino</th>
              <th className="n">Monto</th>
              <th aria-label="Acciones" />
            </tr>
          </thead>
          <tbody>
            {ventas.map((v) => {
              const abierta = porQuitar === v.id;
              return (
                <Fragment key={v.id}>
                  <tr data-abierta={abierta || undefined}>
                    <td>{fechaCorta(v.fecha)}</td>
                    <td className="tabla-mano-cliente">{v.cliente}</td>
                    <td>{v.plan || NADA}</td>
                    <td>
                      {v.utm_source ? (
                        <span>
                          {v.utm_source}
                          {v.utm_medium ? <span className="pipe-tenue"> / {v.utm_medium}</span> : null}
                          {v.utm_campaign ? <span className="pipe-tenue"> · {v.utm_campaign}</span> : null}
                        </span>
                      ) : (
                        <span className="pipe-tenue">sin origen</span>
                      )}
                    </td>
                    <td className="n">{v.monto_usd === null ? <span className="pipe-tenue">sin monto</span> : usd(v.monto_usd)}</td>
                    <td className="pipe-acciones-celda">
                      <button className="btn btn-mini" onClick={() => alEditar(v)} aria-label={`Editar la venta de ${v.cliente}`}>Editar</button>
                      <button id={`quitar-${v.id}`} className="btn btn-mini" aria-expanded={abierta} onClick={() => setPorQuitar(v.id)} aria-label={`Quitar la venta de ${v.cliente}`}>Quitar</button>
                    </td>
                  </tr>
                  {abierta ? (
                    <tr className="tabla-mano-confirmar">
                      <td colSpan={6}>
                        <div
                          role="group"
                          aria-labelledby={`pregunta-${v.id}`}
                          onKeyDown={(ev) => { if (ev.key === "Escape") cancelar(v.id); }}
                        >
                          <p id={`pregunta-${v.id}`}>
                            <strong>¿Quitar la venta de {v.cliente}?</strong> Solo está guardada en este navegador: si la quitas, no se puede recuperar.
                          </p>
                          <div className="ig-acciones">
                            <button className="btn" data-tono="mal" onClick={() => quitar(v)}>Sí, quitar</button>
                            {/* El foco va a la opción segura; al cancelar vuelve a "Quitar". */}
                            <button className="btn" autoFocus onClick={() => cancelar(v.id)}>No, dejarla</button>
                          </div>
                        </div>
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

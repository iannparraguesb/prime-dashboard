import { Badge } from "../ui";
import { Icono } from "../icons";
import { porUtm, totales, type VentaManual } from "../../lib/ventas";

const ES = "es-CL";
const usd = (v: number) => `US$${Math.round(v).toLocaleString(ES)}`;

/** El origen de una venta es su `utm_source`; en pantalla se dice "origen".
 *  Las ventas cargadas a mano son las únicas que hoy lo traen por
 *  venta. Las del setter traen una fuente escrita a mano, que es otra cosa y
 *  se muestra en "Qué contenido vendió". No se mezclan: son dos taxonomías. */
export function Utm({ ventas, alCompletar }: { ventas: VentaManual[]; alCompletar: (v: VentaManual) => void }) {
  const filas = porUtm(ventas);
  const t = totales(ventas);
  const conUtm = filas.filter((f) => f.fuente !== "Sin UTM");
  const sinUtm = ventas.filter((v) => !v.utm_source?.trim());
  // Una sola escala: dólares si hay montos, cantidad de ventas si no hay ninguno.
  const enUsd = conUtm.some((f) => f.usd > 0);
  const valor = (f: { usd: number; ventas: number }) => (enUsd ? f.usd : f.ventas);
  const techo = Math.max(1, ...conUtm.map(valor));

  // Sin ventas cargadas a mano no hay nada que mostrar: la entrada es
  // "Registrar venta" en el pipeline, no una explicación acá.
  if (!ventas.length) return null;

  return (
    <section id="utm">
      <div className="utm-cabecera">
        <h2 className="sec-titulo">Origen de las ventas cargadas a mano</h2>
      </div>

      <div className="utm-grilla">
        <div className="card utm-caja">
          {conUtm.length ? (
            <ul className="utm-lista">
              {conUtm.map((f) => (
                <li key={`${f.fuente}-${f.medio ?? ""}`}>
                  <div className="utm-fila">
                    <span className="utm-fuente">
                      {f.fuente}
                      {f.medio ? <span className="pipe-tenue"> / {f.medio}</span> : null}
                    </span>
                    <span className="utm-cifras num">
                      {f.ventas} {f.ventas === 1 ? "venta" : "ventas"}
                      {f.usd > 0 ? <> · {usd(f.usd)}</> : null}
                      {f.sinMonto ? <span className="pipe-tenue"> · {f.sinMonto} sin monto</span> : null}
                    </span>
                  </div>
                  <div className="utm-barra" aria-hidden="true">
                    {valor(f) ? <span style={{ width: `${(valor(f) / techo) * 100}%` }} /> : null}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="pipe-tenue">Ninguna venta cargada a mano tiene origen todavía.</p>
          )}
        </div>

        <div className="card utm-deuda">
          <div className="utm-deuda-cabecera">
            <span className="kpi-lbl"><Icono nombre="aviso" size={14} /> Por completar</span>
            {sinUtm.length ? <Badge tono="mal">{sinUtm.length} sin origen</Badge> : <Badge tono="bien">completo</Badge>}
          </div>
          <p>
            {sinUtm.length
              ? `${sinUtm.length} de ${t.ventas} ${t.ventas === 1 ? "venta cargada" : "ventas cargadas"} ${sinUtm.length === 1 ? "no tiene" : "no tienen"} origen anotado.`
              : t.ventas === 1 ? "La venta cargada a mano tiene su origen anotado." : `Las ${t.ventas} ventas cargadas a mano tienen su origen anotado.`}
          </p>
          {sinUtm.length ? (
            <ul className="utm-pendientes">
              {sinUtm.slice(0, 4).map((v) => (
                <li key={v.id}>
                  <span>{v.cliente}</span>
                  <button className="btn btn-mini" onClick={() => alCompletar(v)} aria-label={`Agregar el origen de la venta de ${v.cliente}`}>Agregar origen</button>
                </li>
              ))}
            </ul>
          ) : null}
          {sinUtm.length > 4 ? <p className="pipe-tenue">y {sinUtm.length - 4} más en “Cargadas a mano”.</p> : null}
        </div>
      </div>

      <p className="base">Las ventas del sheet se ven en “Qué contenido vendió”.</p>
    </section>
  );
}

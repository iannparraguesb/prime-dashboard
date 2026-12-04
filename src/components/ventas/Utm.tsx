import { Badge } from "../ui";
import { Icono } from "../icons";
import { porUtm, totales, type VentaManual } from "../../lib/ventas";

const ES = "es-CL";
const usd = (v: number) => `US$${Math.round(v).toLocaleString(ES)}`;

/** Las ventas cargadas a mano son las únicas que hoy traen utm_source por
 *  venta. Las del setter traen una fuente escrita a mano, que es otra cosa y
 *  se muestra en "Qué contenido vendió". No se mezclan: son dos taxonomías. */
export function Utm({ ventas, alCompletar }: { ventas: VentaManual[]; alCompletar: (v: VentaManual) => void }) {
  const filas = porUtm(ventas);
  const t = totales(ventas);
  const conUtm = filas.filter((f) => f.fuente !== "Sin UTM");
  const sinUtm = ventas.filter((v) => !v.utm_source?.trim());
  const techo = Math.max(1, ...conUtm.map((f) => f.usd || f.ventas));

  // Sin ventas cargadas a mano no hay nada que mostrar: la entrada es
  // "Registrar venta" en el pipeline, no una explicación acá.
  if (!ventas.length) return null;

  return (
    <section id="utm">
      <div className="utm-cabecera">
        <h2 className="sec-titulo">De dónde vienen las ventas</h2>
        <span className="pipe-tenue">utm_source de las ventas cargadas a mano</span>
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
                    <span style={{ width: `${Math.max(4, ((f.usd || f.ventas) / techo) * 100)}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="pipe-tenue">Ninguna venta cargada a mano tiene UTM todavía.</p>
          )}
        </div>

        <div className="card utm-deuda">
          <div className="utm-deuda-cabecera">
            <span className="kpi-lbl"><Icono nombre="aviso" size={14} /> Calidad del dato</span>
            {sinUtm.length ? <Badge tono="mal">{sinUtm.length} sin UTM</Badge> : <Badge tono="bien">completo</Badge>}
          </div>
          <p>
            {sinUtm.length
              ? `${sinUtm.length} de ${t.ventas} ventas cargadas ${sinUtm.length === 1 ? "no tiene" : "no tienen"} origen anotado.`
              : `Las ${t.ventas} ventas cargadas a mano tienen utm_source.`}
          </p>
          {sinUtm.length ? (
            <ul className="utm-pendientes">
              {sinUtm.slice(0, 4).map((v) => (
                <li key={v.id}>
                  <span>{v.cliente}</span>
                  <button className="btn btn-mini" onClick={() => alCompletar(v)}>Agregar UTM</button>
                </li>
              ))}
            </ul>
          ) : null}
          {sinUtm.length > 4 ? <p className="pipe-tenue">y {sinUtm.length - 4} más en la tabla de arriba.</p> : null}
        </div>
      </div>

      <p className="base">Solo ventas cargadas a mano. Las del sheet se ven en "Qué contenido vendió".</p>
    </section>
  );
}

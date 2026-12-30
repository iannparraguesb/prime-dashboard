import { useEffect, useMemo, useState } from "react";
import { SinDatosSeccion } from "../components/states";
import { Base, Badge, num, pct, compacto, NADA } from "../components/ui";
import { Icono } from "../components/icons";
import { MINIMO_CONVERSACIONES, nombreEstado, ordenarAnuncios, pocaMuestra, type OrdenAnuncio } from "../lib/anuncios";
import type { Analisis, FilaAnuncio } from "../tipos";

type Modo = "tarjetas" | "eficiencia" | "tabla";
type Filtro = "todos" | "ACTIVE" | "pausados";

const ORDENES: { v: OrdenAnuncio; t: string }[] = [
  { v: "costo_por_conversacion", t: "Conversación más barata" },
  { v: "conversaciones", t: "Más conversaciones" },
  { v: "gasto", t: "Más gasto" },
  { v: "ctr", t: "Más clics (CTR)" },
  { v: "retencion_video", t: "Más gente ve el video completo" },
];

/** La cuenta acumula cientos de anuncios: se muestran por tandas. */
const PASO = 24;
const CAMPANAS_VISIBLES = 8;

/** El dinero lleva su moneda pegada, siempre. La cuenta factura en CLP y el
 *  ticket del programa es en USD: un monto sin moneda invita a compararlos. */
function money(v: number | null, moneda: string | null): string {
  if (v === null) return NADA;
  return `${v.toLocaleString("es-CL", { maximumFractionDigits: 0 })} ${moneda ?? ""}`.trim();
}

/** Monto grande con la moneda al lado, mas chica: junta se salia de la tarjeta. */
function Monto({ v, moneda }: { v: number; moneda: string | null }) {
  return <>{num(Math.round(v))}{moneda ? <span className="kpi-moneda"> {moneda}</span> : null}</>;
}

export function Anuncios({ d }: { d: Analisis }) {
  const datos = d.anuncios;
  const [orden, setOrden] = useState<OrdenAnuncio>("costo_por_conversacion");
  const [filtro, setFiltro] = useState<Filtro>("todos");
  const [modo, setModo] = useState<Modo>("tarjetas");
  const [cuantos, setCuantos] = useState(PASO);
  const [todasLasCampanas, setTodas] = useState(false);
  useEffect(() => setCuantos(PASO), [orden, filtro, modo]);

  const filas = useMemo(() => {
    const base = (datos?.filas ?? []).filter((a) =>
      filtro === "todos" ? true : filtro === "ACTIVE" ? a.estado === "ACTIVE" : a.estado !== "ACTIVE"
    );
    return ordenarAnuncios(base, orden);
  }, [datos, orden, filtro]);

  const monedas = useMemo(() => {
    const salida: Record<string, { gasto: number; conversaciones: number; anuncios: number }> = {};
    for (const a of datos?.filas ?? []) {
      const moneda = a.moneda ?? "Sin moneda";
      const grupo = salida[moneda] ??= { gasto: 0, conversaciones: 0, anuncios: 0 };
      grupo.gasto += a.gasto ?? 0;
      grupo.conversaciones += a.conversaciones ?? 0;
      grupo.anuncios += 1;
    }
    return salida;
  }, [datos]);

  if (!datos || !datos.filas.length) {
    return (
      <SinDatosSeccion
        titulo="Todavía no hay anuncios cargados"
        porque="Aparecen aquí después de la próxima sincronización con Meta. Si ya tienes campañas corriendo y esto sigue vacío, avisa al equipo técnico."
      />
    );
  }

  const moneda = datos.monedas.length === 1 ? datos.monedas[0] : null;
  const activos = datos.filas.filter((a) => a.estado === "ACTIVE");
  const conConv = datos.filas.filter((a) => (a.conversaciones ?? 0) > 0);
  const totales = Object.entries(monedas);
  const grupoPrincipal = totales.length === 1 ? totales[0] : null;
  const gasto = grupoPrincipal?.[1].gasto ?? 0;
  const conv = grupoPrincipal?.[1].conversaciones ?? 0;
  const listados = modo === "eficiencia" ? filas.filter((a) => a.costo_por_conversacion !== null).length : filas.length;
  const dark = datos.filas.filter((a) => a.es_dark_post === true).length;

  const cuenta = (f: Filtro) =>
    (datos.filas ?? []).filter((a) =>
      f === "todos" ? true : f === "ACTIVE" ? a.estado === "ACTIVE" : a.estado !== "ACTIVE"
    ).length;

  return (
    <div className="lista" style={{ gap: "var(--e5)" }}>
      <div className="kpis">
        <div className="card kpi">
          <div className="kpi-lbl"><Icono nombre="dinero" size={13} /> Gasto total</div>
          <div className="kpi-val num" data-largo>{grupoPrincipal ? <Monto v={gasto} moneda={moneda} /> : NADA}</div>
          <div className="kpi-pie">{grupoPrincipal ? "desde el primer anuncio" : "varias monedas: ver desglose"}</div>
        </div>
        <div className="card kpi">
          <div className="kpi-lbl"><Icono nombre="comentario" size={13} /> Conversaciones</div>
          <div className="kpi-val num">{grupoPrincipal ? num(conv) : NADA}</div>
          <div className="kpi-pie">{grupoPrincipal ? `en ${num(conConv.length)} de ${num(datos.filas.length)} anuncios` : "no se suman entre monedas"}</div>
        </div>
        <div className="card kpi">
          <div className="kpi-lbl"><Icono nombre="etiqueta" size={13} /> Costo por conversación</div>
          <div className="kpi-val num">{grupoPrincipal && conv ? <Monto v={Math.round(gasto / conv)} moneda={moneda} /> : NADA}</div>
          <div className="kpi-pie">{grupoPrincipal ? "promedio de toda la cuenta" : "se calcula por moneda"}</div>
        </div>
        <div className="card kpi">
          <div className="kpi-lbl"><Icono nombre="megafono" size={13} /> Anuncios activos</div>
          <div className="kpi-val num">{num(activos.length)}</div>
          <div className="kpi-pie">de {num(datos.filas.length)} en la cuenta</div>
        </div>
      </div>

      {totales.length > 1 ? (
        <section>
          <h2 className="sec-titulo">Totales por moneda</h2>
          <div className="kpis">
            {totales.map(([codigo, total]) => (
              <div className="card kpi" key={codigo}>
                <div className="kpi-lbl">{codigo}</div>
                <div className="kpi-val num">{money(total.gasto, codigo)}</div>
                <div className="kpi-pie">{num(total.conversaciones)} conversaciones · {num(total.anuncios)} anuncios · {total.conversaciones ? money(Math.round(total.gasto / total.conversaciones), codigo) : NADA} / conversación</div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <section>
        <h2 className="sec-titulo">Por campaña <span className="sec-alcance">de mayor a menor gasto</span></h2>
        <div className="tabla-caja">
          <table>
            <thead>
              <tr>
                <th>Campaña</th>
                <th className="n">Anuncios</th>
                <th className="n">Activos</th>
                <th className="n">Gasto{moneda ? ` (${moneda})` : ""}</th>
                <th className="n">Conversaciones</th>
                <th className="n">Por conversación{moneda ? ` (${moneda})` : ""}</th>
                <th className="n">CTR</th>
              </tr>
            </thead>
            <tbody>
              {[...datos.campanas]
                .sort((a, b) => (b.gasto ?? 0) - (a.gasto ?? 0))
                .slice(0, todasLasCampanas ? undefined : CAMPANAS_VISIBLES)
                .map((c) => (
                  <tr key={`${c.campana}-${c.moneda}`}>
                    <td style={{ whiteSpace: "normal", minWidth: 160 }}>{c.campana ?? NADA}</td>
                    <td className="n">{num(c.anuncios)}</td>
                    <td className="n">{c.activos ? <Badge tono="bien">{num(c.activos)}</Badge> : num(c.activos)}</td>
                    <td className="n">{money(c.gasto, moneda ? null : c.moneda)}</td>
                    <td className="n">{num(c.conversaciones)}</td>
                    <td className="n">{money(c.costo_por_conversacion, moneda ? null : c.moneda)}</td>
                    <td className="n">{pct(c.ctr_mediano, 2)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
        {datos.campanas.length > CAMPANAS_VISIBLES ? (
          <div className="ver-mas">
            <button className="btn" aria-expanded={todasLasCampanas} onClick={() => setTodas((v) => !v)}>
              {todasLasCampanas ? "Ver solo las que más gastaron" : `Ver las ${num(datos.campanas.length)} campañas`}
            </button>
          </div>
        ) : null}
      </section>

      <section>
        <h2 className="sec-titulo">Qué creativo trae las conversaciones</h2>
        <div className="card filtros">
          <div className="filtro-grupo">
            <span className="filtro-lbl">Estado</span>
            <div className="chips" role="group" aria-label="Estado">
              {([["todos", "Todos"], ["ACTIVE", "Activos"], ["pausados", "Detenidos"]] as [Filtro, string][]).map(
                ([v, t]) => (
                  <button key={v} className="chip" aria-pressed={filtro === v} onClick={() => setFiltro(v)}>
                    {t}<span className="chip-n">{cuenta(v)}</span>
                  </button>
                )
              )}
            </div>
          </div>
          <div className="filtro-grupo">
            <span className="filtro-lbl">Vista</span>
            <div className="chips" role="group" aria-label="Vista">
              {([["tarjetas", "Tarjetas"], ["eficiencia", "Eficiencia"], ["tabla", "Tabla"]] as [Modo, string][]).map(
                ([v, t]) => (
                  <button key={v} className="chip" aria-pressed={modo === v} onClick={() => setModo(v)}>
                    {t}
                  </button>
                )
              )}
            </div>
          </div>
          <div className="filtro-grupo">
            <span className="filtro-lbl">Ordenar por</span>
            <select className="control" value={orden} onChange={(e) => setOrden(e.target.value as OrdenAnuncio)} aria-label="Ordenar por">
              {ORDENES.map((o) => <option key={o.v} value={o.v}>{o.t}</option>)}
            </select>
          </div>
        </div>

        {modo === "tarjetas" ? (
          <div className="ads-grilla">
            {filas.slice(0, cuantos).map((a, i) => {
              const gastoMoneda = monedas[a.moneda ?? "Sin moneda"]?.gasto ?? 0;
              const parte = gastoMoneda > 0 ? ((a.gasto ?? 0) / gastoMoneda) * 100 : 0;
              const activo = a.estado === "ACTIVE";
              return (
                <article className="ads-card" key={a.id} data-activo={activo || undefined}>
                  <div className="ads-card-top">
                    <span className="ads-rango">{i + 1}</span>
                    {activo ? <Badge tono="oro">Activo</Badge> : <Badge>{nombreEstado(a.estado)}</Badge>}
                  </div>
                  <h3 className="ads-nombre">{a.nombre ?? NADA}</h3>
                  <div className="ads-conjunto">{a.conjunto ?? ""}</div>

                  {/* El numero grande es el costo por conversacion: es la metrica
                      con la que se decide apagar o escalar un anuncio. */}
                  <div className="ads-grande">
                    {a.costo_por_conversacion === null ? (
                      <span className="ads-sin">{NADA}</span>
                    ) : (
                      money(a.costo_por_conversacion, a.moneda)
                    )}
                    <small>
                      {a.costo_por_conversacion === null
                        ? "sin conversaciones: costo indefinido"
                        : `por conversación${pocaMuestra(a) ? " · poca muestra" : ""}`}
                    </small>
                  </div>

                  <div className="ads-mets">
                    <span><Icono nombre="comentario" size={12} /> {num(a.conversaciones)} {a.conversaciones === 1 ? "conversación" : "conversaciones"}</span>
                    <span><Icono nombre="alcance" size={12} /> {compacto(a.alcance)} alcance</span>
                    <span><Icono nombre="externo" size={12} /> {pct(a.ctr, 2)} CTR</span>
                    <span><Icono nombre="vista" size={12} /> {a.retencion_video === null ? "sin video" : `${pct(a.retencion_video, 0)} lo termina`}</span>
                  </div>

                  {/* Cuota del gasto: hace visible donde se esta yendo el dinero. */}
                  <div className="ads-gasto">
                    <div className="barra">
                      <span style={{ width: `${Math.min(parte, 100)}%`,
                        background: "#c67c0e" }} />
                    </div>
                    <span>{money(a.gasto, a.moneda)} · {pct(parte, 1)} del gasto</span>
                  </div>
                </article>
              );
            })}
          </div>
        ) : modo === "eficiencia" ? (
          <div className="card" style={{ padding: "var(--e4)" }}>
            {/* Barras horizontales: el largo es el costo por conversacion. Un costo
                bajo con 1 sola conversacion no es una victoria: van rayadas y al final. */}
            {(() => {
              const conCosto = filas.filter((a) => a.costo_por_conversacion !== null);
              const enPantalla = conCosto.slice(0, cuantos);
              // La escala es la de lo que se ve: con el mas caro de 158, todas las barras eran un hilo.
              const maxCosto = Math.max(...enPantalla.map((a) => a.costo_por_conversacion ?? 0), 1);
              const sinCosto = filas.length - conCosto.length;
              return (
                <>
                  {enPantalla.map((a) => (
                    <div className="ads-fila" key={a.id}>
                      <div className="ads-fila-nombre" title={a.nombre ?? ""}>
                        {a.nombre ?? NADA}
                        <em>{num(a.conversaciones)} {a.conversaciones === 1 ? "conversación" : "conversaciones"}</em>
                      </div>
                      <div className="ads-fila-barra">
                        <span
                          style={{ width: `${((a.costo_por_conversacion ?? 0) / maxCosto) * 100}%` }}
                          data-pocas={pocaMuestra(a) || undefined}
                        />
                      </div>
                      <div className="ads-fila-valor">{money(a.costo_por_conversacion, a.moneda)}</div>
                    </div>
                  ))}
                  <Base>
                    Rayada = menos de {MINIMO_CONVERSACIONES} conversaciones: el costo puede verse excelente y ser casualidad.
                    {sinCosto > 0 ? ` ${num(sinCosto)} anuncios no aparecen porque no trajeron ninguna.` : ""}
                  </Base>
                </>
              );
            })()}
          </div>
        ) : (
        <div className="tabla-caja">
          <table>
            <thead>
              <tr>
                <th>Anuncio</th>
                <th>Estado</th>
                <th className="n">Gasto{moneda ? ` (${moneda})` : ""}</th>
                <th className="n">Conversaciones</th>
                <th className="n">Por conversación</th>
                <th className="n">CTR</th>
                <th className="n">Termina el video</th>
                <th className="n">Alcance</th>
                <th className="n">Frecuencia</th>
              </tr>
            </thead>
            <tbody>
              {filas.slice(0, cuantos).map((a: FilaAnuncio) => (
                <tr key={a.id}>
                  <td style={{ whiteSpace: "normal", minWidth: 200, maxWidth: 320 }}>
                    {a.nombre ?? NADA}
                    <div style={{ fontSize: 11, color: "var(--texto-3)" }}>{a.conjunto ?? ""}</div>
                  </td>
                  <td>
                    {a.estado === "ACTIVE" ? <Badge tono="oro">Activo</Badge> : <Badge>{nombreEstado(a.estado)}</Badge>}
                  </td>
                  <td className="n">{money(a.gasto, moneda ? null : a.moneda)}</td>
                  <td className="n">{num(a.conversaciones)}</td>
                  <td className="n">{money(a.costo_por_conversacion, moneda ? null : a.moneda)}</td>
                  <td className="n">{pct(a.ctr, 2)}</td>
                  <td className="n">{pct(a.retencion_video, 1)}</td>
                  <td className="n">{compacto(a.alcance)}</td>
                  <td className="n">{a.frecuencia === null ? NADA : a.frecuencia.toLocaleString("es-CL", { maximumFractionDigits: 1 })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        )}

        {listados > cuantos ? (
          <div className="ver-mas">
            <button className="btn" onClick={() => setCuantos((n) => n + PASO)}>Ver más anuncios ({num(listados - cuantos)})</button>
          </div>
        ) : null}
      </section>

      <details className="neg-plegable">
        <summary>
          <span className="neg-plegable-titulo">Cómo leer estos números</span>
          <Icono nombre="chevron" size={16} />
        </summary>
        <ul className="sec-notas">
          <li>Un guion en «por conversación» no es cero: ese anuncio no trajo ninguna conversación y su costo no se puede calcular.</li>
          <li>Al ordenar por costo, los anuncios con menos de {MINIMO_CONVERSACIONES} conversaciones van después: con tan pocas, el costo es casualidad.</li>
          <li>CTR es el porcentaje de veces que alguien hizo clic al ver el anuncio. El de cada campaña es el valor típico (mediana) de sus anuncios.</li>
          <li>«Termina el video» son quienes lo vieron completo entre los que pasaron el primer cuarto.</li>
          {moneda ? <li>Los montos están en {moneda}, la moneda con que factura la cuenta de Meta. No se convierten a dólares.</li> : <li>Cada monto lleva su moneda y ningún total mezcla monedas distintas.</li>}
          {dark > 0 ? <li>{num(dark)} de los {num(datos.filas.length)} anuncios existen solo como publicidad y nunca salieron en el feed: sus números no se mezclan con los de tus publicaciones.</li> : null}
        </ul>
      </details>
    </div>
  );
}

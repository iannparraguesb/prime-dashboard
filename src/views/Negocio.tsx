import { useEffect, useRef, useState, type ReactNode } from "react";
import { SinDatosSeccion } from "../components/states";
import { Badge, Base, Delta, NOMBRE_FORMATO, num, pct, NADA, haceCuanto } from "../components/ui";
import { GraficoBarras } from "../components/GraficoBarras";
import { Icono } from "../components/icons";
import { METRICAS_META, ritmoMeta, enviarMeta, type Meta, type MetricaMeta } from "../lib/metas";
import { enviarIdea } from "../lib/ideas";
import { useVentasLocales, type VentaManual } from "../lib/ventas";
import { useClientes } from "../lib/clientes";
import { Frescura } from "../components/ventas/Frescura";
import { Pipeline } from "../components/ventas/Pipeline";
import { Utm } from "../components/ventas/Utm";
import { VentaManualForm } from "../components/ventas/VentaManualForm";
import type { Analisis, AtribucionVentas, Negocio as DatosNegocio, PeriodoNegocio, Numerico } from "../tipos";

const ES = "es-CL";
const usd = (v: Numerico | undefined) =>
  v === null || v === undefined ? NADA : `US$${Math.round(v).toLocaleString(ES)}`;
const usdCorto = (v: number) => (v >= 1000 ? `$${(v / 1000).toLocaleString(ES, { maximumFractionDigits: 1 })}K` : `$${Math.round(v)}`);
const clp = (v: Numerico | undefined) =>
  v === null || v === undefined ? NADA : `$${Math.round(v).toLocaleString(ES)} CLP`;

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const MES_CORTO = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const nombreMes = (iso: string) => MESES[Number(iso.slice(5, 7)) - 1];
const diaMes = (iso: string) => `${Number(iso.slice(8, 10))} ${MES_CORTO[Number(iso.slice(5, 7)) - 1]}`;

// Validados con el script de dataviz contra la superficie oscura (#100c07).
const COLOR_GASTO = "#5a8fd6";
const COLOR_VENTA = "#c67c0e";

/** Una cantidad con su palabra: "1 venta", "3 ventas". */
const cuantas = (n: number, una: string, varias: string) => `${num(n)} ${n === 1 ? una : varias}`;

export function Negocio({ d, jwt, comprobado = null, recargar }: {
  d: Analisis; jwt: string | null; recargar: () => void;
  /** Última vez que se comprobó que estos datos son los más nuevos. */
  comprobado?: Date | null;
}) {
  const n = d.negocio;
  const [mesSel, setMesSel] = useState<string | null>(null);
  const ventasLocales = useVentasLocales();
  const clientes = useClientes(n?.clientes ?? null, jwt);
  const [form, setForm] = useState<{ abierto: boolean; inicial: VentaManual | null }>({ abierto: false, inicial: null });

  const abrirForm = (inicial: VentaManual | null = null) => setForm({ abierto: true, inicial });
  const cerrarForm = () => setForm((f) => ({ ...f, abierto: false }));
  const [anuncio, setAnuncio] = useState<{ texto: string } | null>(null);

  if (!n || !n.meses.length) {
    return <SinDatosSeccion titulo="Todavía no hay datos del negocio" porque="Aparecerán apenas se carguen las ventas, las agendas y la inversión en anuncios." />;
  }

  const i = Math.max(0, n.meses.findIndex((m) => m.inicio === mesSel));
  const idx = mesSel ? i : n.meses.length - 1;
  const mes = n.meses[idx];
  const previo = idx > 0 ? n.meses[idx - 1] : null;

  return (
    <div className="lista" style={{ gap: "var(--e5)" }}>
      <div className="neg-cabecera">
        <div className="chips" role="group" aria-label="Mes">
          {n.meses.map((m) => (
            <button key={m.inicio} className="chip" aria-pressed={m.inicio === mes.inicio} onClick={() => setMesSel(m.inicio)}>
              <span style={{ textTransform: "capitalize" }}>{nombreMes(m.inicio)}</span>
            </button>
          ))}
        </div>
      </div>
      <Frescura cobertura={n.cobertura} comprobado={comprobado} recargar={recargar} />

      <Kpis m={mes} previo={previo} />
      <Pendientes n={n} />
      <Pipeline
        n={n}
        mes={{ inicio: mes.inicio, fin: mes.fin, nombre: nombreMes(mes.inicio) }}
        ventas={ventasLocales.ventas}
        etapas={ventasLocales.etapas}
        bases={ventasLocales.bases}
        clientes={clientes}
        editable={!!jwt}
        anuncio={anuncio}
        alMover={ventasLocales.mover}
        alRegistrar={() => abrirForm()}
        alEditar={(v) => abrirForm(v)}
        alBorrar={ventasLocales.borrarVenta}
      />
      <Metas n={n} m={mes} jwt={jwt} recargar={recargar} />

      <section>
        <h2 className="sec-titulo">Inversión vs. ventas, semana a semana</h2>
        <div className="card" style={{ padding: "var(--e4)" }}>
          <GraficoBarras
            etiquetas={n.semanas.map((s) => diaMes(s.inicio))}
            series={[
              { nombre: "Invertido en anuncios", color: COLOR_GASTO, valores: n.semanas.map((s) => s.gasto_usd) },
              { nombre: "Vendido", color: COLOR_VENTA, valores: n.semanas.map((s) => s.ingresos_usd) },
            ]}
            formato={usdCorto}
            detalle={(k) => (
              <>
                <div>Agendas <span>{num(n.semanas[k].agendas)}</span></div>
                <div>Ventas <span>{n.semanas[k].ventas === null ? NADA : num(n.semanas[k].ventas)}</span></div>
              </>
            )}
          />
        </div>
      </section>

      <Embudo m={mes} />
      {n.atribucion ? <Atribucion a={n.atribucion} desde={n.cobertura.setter?.desde ?? null} jwt={jwt} /> : null}

      <Utm ventas={ventasLocales.ventas} alCompletar={(v) => abrirForm(v)} />
      {form.abierto ? (
        <VentaManualForm
          inicial={form.inicial}
          dolar={n.dolar}
          alCerrar={cerrarForm}
          alGuardar={(v) => {
            ventasLocales.guardarVenta(v);
            cerrarForm();
            setAnuncio({ texto: `Venta de ${v.cliente} guardada en este navegador.` });
          }}
        />
      ) : null}

      <Semanas semanas={n.semanas} />
      <Conciliacion n={n} />
      <SinResultado c={n.citas} />
      <Llamadas n={n} m={mes} />
      <Agendas n={n} />
    </div>
  );
}

function Kpis({ m, previo }: { m: PeriodoNegocio; previo: PeriodoNegocio | null }) {
  const ticket = m.ventas ? (m.ingresos_usd ?? 0) / m.ventas : null;
  return (
    <div className="kpis">
      <div className="card kpi">
        <div className="kpi-lbl"><Icono nombre="dinero" size={18} /> Facturación</div>
        <div className="kpi-val num">{usd(m.ingresos_usd)}</div>
        <div className="kpi-pie">{m.ingresos_usd === null ? "sin registro este mes" : `${usd(m.ingresos_neto_usd)} neto de Mercado Pago`}</div>
      </div>
      <div className="card kpi">
        <div className="kpi-lbl"><Icono nombre="perfil" size={18} /> Clientes nuevos</div>
        <div className="kpi-val num">{num(m.ventas)}</div>
        <div className="kpi-pie">{ticket ? `${usd(ticket)} por cliente` : NADA}</div>
      </div>
      <div className="card kpi">
        <div className="kpi-lbl"><Icono nombre="megafono" size={18} /> Invertido en anuncios</div>
        <div className="kpi-val num">{usd(m.gasto_usd)}</div>
        <div className="kpi-pie">{clp(m.gasto_clp)} {/* Un mes en curso contra uno completo no es comparable. */}
          {!m.en_curso ? <Delta actual={m.gasto_usd} previo={previo?.gasto_usd} texto="vs. mes anterior" /> : null}</div>
      </div>
      <div className="card kpi">
        <div className="kpi-lbl"><Icono nombre="alcance" size={18} /> Vendido por US$1 en anuncios</div>
        <div className="kpi-val num">{m.roas_total === null ? NADA : `US$${m.roas_total.toLocaleString(ES, { maximumFractionDigits: 1 })}`}</div>
        <div className="kpi-pie">{m.roas_anuncio === null ? NADA : `US$${m.roas_anuncio.toLocaleString(ES, { maximumFractionDigits: 1 })} contando solo clientes de anuncios`}</div>
      </div>
      <div className="card kpi">
        <div className="kpi-lbl"><Icono nombre="calendario" size={18} /> Costo por agenda</div>
        <div className="kpi-val num">{usd(m.costo_agenda_usd)}</div>
        <div className="kpi-pie">{num(m.agendas)} agendas</div>
      </div>
    </div>
  );
}

const METRICAS = Object.keys(METRICAS_META) as MetricaMeta[];
const decimal = (v: number) => v.toLocaleString(ES, { maximumFractionDigits: 1 });
const valorMeta = (k: MetricaMeta, v: number) => (METRICAS_META[k].usd ? usd(v) : decimal(v));

function Metas({ n, m, jwt, recargar }: { n: DatosNegocio; m: PeriodoNegocio; jwt: string | null; recargar: () => void }) {
  const [editando, setEditando] = useState(false);
  if (n.metas === null) {
    return <Base>Las metas mensuales todavía no están habilitadas en este panel. Avísale a quien lo mantiene.</Base>;
  }
  const delMes = n.metas.filter((x) => x.mes === m.inicio).sort((a, b) => METRICAS.indexOf(a.metrica) - METRICAS.indexOf(b.metrica));
  const { dia, dias, cerrado } = ritmoMeta(0, 1, m.inicio, n.hoy);
  const editor = editando ? (
    <EditorMetas mes={m.inicio} metas={delMes} jwt={jwt} alGuardar={() => { setEditando(false); recargar(); }} alCancelar={() => setEditando(false)} />
  ) : null;

  // Con o sin metas, el editor ocupa el mismo lugar del árbol: si llegan las primeras del mes
  // desde otra sesión, no se vuelve a montar ni pierde lo escrito.
  return (
    <section id="metas">
      {delMes.length ? (
        <div className="metas-cabecera">
          <h2 className="sec-titulo">Metas de {nombreMes(m.inicio)}</h2>
          <span className="metas-dia">{cerrado ? "Mes cerrado" : `Día ${dia} de ${dias} · ${pct((dia / dias) * 100, 0)} del mes`}</span>
          {!editando ? <button className="btn" onClick={() => setEditando(true)}>Editar metas</button> : null}
        </div>
      ) : null}
      {editor}
      {delMes.length ? (
        <div className="metas-grilla">
          {delMes.map((meta) => <MetaItem key={meta.metrica} meta={meta} actual={m[meta.metrica]} hoy={n.hoy} />)}
        </div>
      ) : !editando ? (
        <div className="card metas-vacio">
          <span>Sin metas para {nombreMes(m.inicio)}.</span>
          <button className="btn" onClick={() => setEditando(true)}>Definir metas</button>
        </div>
      ) : null}
    </section>
  );
}

const ESTADO_META = {
  cumplida: { t: "Cumplida", tono: "bien" },
  adelante: { t: "Adelante del ritmo", tono: "bien" },
  atras: { t: "Por detrás del ritmo", tono: "mal" },
  no_cumplida: { t: "No se cumplió", tono: "mal" },
  sin_dato: { t: "Sin dato", tono: undefined },
} as const;

function MetaItem({ meta, actual, hoy }: { meta: Meta; actual: Numerico; hoy: string }) {
  const k = meta.metrica;
  const r = ritmoMeta(actual, meta.objetivo, meta.mes, hoy);
  const e = ESTADO_META[r.estado];
  let pie: string;
  if (r.estado === "sin_dato") pie = "La fuente todavía no cubre este mes.";
  else if (r.estado === "cumplida") pie = `Objetivo de ${valorMeta(k, meta.objetivo)} alcanzado.`;
  else if (r.cerrado) pie = `Faltaron ${valorMeta(k, r.faltan ?? 0)}.`;
  else pie = `Faltan ${valorMeta(k, r.faltan ?? 0)}${r.por_dia ? ` · ${valorMeta(k, r.por_dia)} por día` : ""} · a hoy tocaba ${valorMeta(k, r.esperado)}`;
  return (
    <div className="card meta-item">
      <div className="meta-top">
        <span className="kpi-lbl">{METRICAS_META[k].nombre}</span>
        <Badge tono={e.tono}>{e.t}</Badge>
      </div>
      <div className="meta-valor num">
        {actual === null ? NADA : valorMeta(k, actual)} <small>/ {valorMeta(k, meta.objetivo)}</small>
      </div>
      <div className="neg-meta-barra meta-barra" role="img" aria-label={`${pct(r.logrado, 0)} de la meta`}>
        {r.logrado !== null ? <span style={{ width: `${Math.min(r.logrado, 100)}%` }} /> : null}
        {!r.cerrado && r.estado !== "cumplida" ? <i className="meta-ritmo" style={{ left: `${Math.min((r.esperado / meta.objetivo) * 100, 100)}%` }} title="Donde deberías ir a hoy" /> : null}
      </div>
      <div className="kpi-pie">{pie}</div>
    </div>
  );
}

function EditorMetas({ mes, metas, jwt, alGuardar, alCancelar }: {
  mes: string; metas: Meta[]; jwt: string | null; alGuardar: () => void; alCancelar: () => void;
}) {
  const guardadas = Object.fromEntries(METRICAS.map((k) => [k, String(metas.find((x) => x.metrica === k)?.objetivo ?? "")])) as Record<MetricaMeta, string>;
  const [valores, setValores] = useState(guardadas);
  // Si las metas cambian por fuera, los campos sin tocar toman el valor nuevo: vacíos, "Guardar"
  // borraría la meta que otra persona acaba de poner. Lo que se está escribiendo se queda.
  const base = useRef(guardadas);
  const firma = JSON.stringify(guardadas);
  useEffect(() => {
    const antes = base.current, ahora = JSON.parse(firma) as Record<MetricaMeta, string>;
    base.current = ahora;
    setValores((v) => Object.fromEntries(METRICAS.map((k) => [k, v[k] === antes[k] ? ahora[k] : v[k]])) as Record<MetricaMeta, string>);
  }, [firma]);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const guardar = async () => {
    setOcupado(true);
    setError(null);
    try {
      for (const k of METRICAS) {
        const texto = valores[k].trim();
        const previa = metas.find((x) => x.metrica === k);
        // Vaciar el campo quita la meta: una meta en cero no existe.
        if (!texto) {
          if (previa) await enviarMeta(jwt, "DELETE", { mes, metrica: k });
          continue;
        }
        const v = Number(texto);
        if (!Number.isFinite(v) || v <= 0) throw new Error(`${METRICAS_META[k].nombre}: el objetivo tiene que ser mayor que cero.`);
        if (previa?.objetivo !== v) await enviarMeta(jwt, "POST", { mes, metrica: k, objetivo: v });
      }
      alGuardar();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudieron guardar las metas.");
    } finally {
      setOcupado(false);
    }
  };

  return (
    <div className="card metas-editor">
      <span className="kpi-lbl">Metas de {nombreMes(mes)} · deja vacío lo que no quieras medir</span>
      {METRICAS.map((k) => (
        <label key={k} className="metas-campo">
          <span>{METRICAS_META[k].nombre}{METRICAS_META[k].usd ? " (US$)" : ""}</span>
          <input
            className="control"
            type="number"
            inputMode="decimal"
            min={0}
            step="any"
            value={valores[k]}
            onChange={(e) => setValores((v) => ({ ...v, [k]: e.target.value }))}
            disabled={ocupado}
          />
        </label>
      ))}
      {error ? <p className="login-error" role="alert">{error}</p> : null}
      <div className="metas-acciones">
        <button className="btn btn-primario" disabled={ocupado} onClick={() => void guardar()}>{ocupado ? "Guardando…" : "Guardar metas"}</button>
        <button className="btn" disabled={ocupado} onClick={alCancelar}>Cancelar</button>
      </div>
    </div>
  );
}

function Pendientes({ n }: { n: DatosNegocio }) {
  // Sin el sheet no hay contra qué comparar: todas las de GHL saldrían como "no cuadran".
  const conflictos = n.cobertura.setter ? n.conciliacion.filter((c) => !c.ok).length : 0;
  const total = n.origen_agendas.reduce((s, o) => s + o.n, 0);
  const sinOrigen = n.origen_agendas.find((o) => o.nombre === "Sin UTM")?.n ?? 0;
  const sinFuente = n.llamadas.filter((l) => !l.fuente).length;
  const sinPieza = n.atribucion ? n.atribucion.cobertura.ventas - n.atribucion.cobertura.con_pieza : 0;
  const sinResultado = n.citas?.sin_resultado.length ?? 0;
  const items = [
    sinResultado ? { n: sinResultado, t: sinResultado === 1 ? "llamada pasó y nadie anotó el resultado" : "llamadas pasaron y nadie anotó el resultado", a: "#sin-resultado" } : null,
    conflictos ? { n: conflictos, t: `${conflictos === 1 ? "venta no cuadra" : "ventas no cuadran"} entre GHL y el sheet`, a: "#conciliacion" } : null,
    sinPieza ? { n: sinPieza, t: sinPieza === 1 ? "venta sin link de la pieza que la trajo" : "ventas sin link de la pieza que las trajo", a: "#atribucion" } : null,
    sinFuente ? { n: sinFuente, t: `${sinFuente === 1 ? "llamada" : "llamadas"} sin fuente anotada`, a: "#llamadas" } : null,
    total && sinOrigen / total > 0.3 ? { n: sinOrigen, t: `de ${num(total)} agendas sin origen`, a: "#agendas" } : null,
  ].filter(Boolean) as { n: number; t: string; a: string }[];
  if (!items.length) return null;
  return (
    <div className="neg-pendientes" role="group" aria-label="Datos por completar">
      <span className="neg-pendientes-lbl"><Icono nombre="aviso" size={14} /> Por completar</span>
      {items.map((x) => (
        <a key={x.a} href={x.a} onClick={(e) => { e.preventDefault(); irA(x.a); }}>
          <strong className="num">{num(x.n)}</strong> {x.t}
        </a>
      ))}
    </div>
  );
}

/** Lleva a una sección; si es un plegable cerrado, lo abre primero. */
function irA(selector: string) {
  const el = document.querySelector<HTMLElement>(selector);
  if (!el) return;
  if (el instanceof HTMLDetailsElement) el.open = true;
  const quieto = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView({ behavior: quieto ? "auto" : "smooth", block: "start" });
  // El teclado sigue desde la sección, no desde el enlace que quedó arriba.
  const destino = el.querySelector<HTMLElement>("summary") ?? el;
  if (destino === el) el.tabIndex = -1;
  destino.focus({ preventScroll: true });
}

/** Monto con los que faltan anotados al lado: un monto vacio no suma cero. */
function facturado(ingresos: number, sinMonto: number) {
  return `${usd(ingresos)}${sinMonto ? ` + ${sinMonto} sin monto` : ""}`;
}

function Atribucion({ a, desde, jwt }: { a: AtribucionVentas; desde: string | null; jwt: string | null }) {
  const c = a.cobertura;
  if (!c.ventas) return null;
  const faltan = [
    c.sin_detalle ? `${c.sin_detalle} sin detalle` : null,
    c.sin_link ? `${c.sin_link} sin link de Instagram` : null,
    c.link_sin_pieza ? `${c.link_sin_pieza} con link a otra cuenta o pieza no capturada` : null,
  ].filter(Boolean);
  const max = Math.max(1, ...a.por_fuente.map((f) => f.ingresos_usd));
  return (
    <section id="atribucion">
      <h2 className="sec-titulo">Qué contenido vendió {desde ? <span className="sec-alcance">desde el {diaMes(desde)}</span> : null}</h2>
      {a.por_pieza.length ? (
        <div className="top-grilla">
          {a.por_pieza.map((x, k) => <TarjetaVenta key={x.pieza.id} x={x} rango={k + 1} jwt={jwt} />)}
        </div>
      ) : (
        <p className="neg-aviso">
          Ninguna venta tiene todavía el link de la pieza que la trajo. Pega el link del reel o la historia en
          “Detalle de la fuente” del sheet y aparece acá.
        </p>
      )}

      <div className="tabla-caja" style={{ marginTop: "var(--e3)" }}>
        <table>
          <thead>
            <tr>
              <th>Fuente de la venta</th>
              <th className="n">Ventas</th>
              <th className="n">Facturado</th>
            </tr>
          </thead>
          <tbody>
            {a.por_fuente.map((f) => (
              <tr key={f.fuente}>
                <td>{f.fuente === "Sin anotar" ? <span style={{ color: "var(--texto-3)" }}>sin anotar</span> : f.fuente}</td>
                <td className="n">{num(f.ventas)}</td>
                <td className="n neg-celda-barra">
                  <span className="neg-mini-barra" aria-hidden="true"><span style={{ width: `${(f.ingresos_usd / max) * 100}%` }} /></span>
                  {facturado(f.ingresos_usd, f.sin_monto)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Base>
        {num(c.con_pieza)} de {num(c.ventas)} ventas con la pieza identificada{faltan.length ? ` · ${faltan.join(" · ")}` : ""}.
      </Base>
    </section>
  );
}

/** Formato de la pieza -> formato del banco de ideas. La historia no es una
 *  pieza del calendario, pero se replica igual y el banco la acepta. */
const FORMATO_IDEA: Record<string, "historia" | "carrusel" | "reel" | "post"> = {
  REEL: "reel",
  VIDEO: "reel",
  CARRUSEL: "carrusel",
  CAROUSEL_ALBUM: "carrusel",
  IMAGEN: "post",
  IMAGE: "post",
};

function TarjetaVenta({ x, rango, jwt }: { x: AtribucionVentas["por_pieza"][number]; rango: number; jwt: string | null }) {
  const p = x.pieza;
  const historia = p.tipo === "historia";
  const [estado, setEstado] = useState<{ tipo: "quieto" | "guardando" | "guardada" | "error"; texto?: string }>({ tipo: "quieto" });

  const titulo = historia
    ? `Replicar historia del ${p.fecha ? diaMes(p.fecha.slice(0, 10)) : "día sin fecha"}`
    : `Replicar: ${p.titulo || "pieza que vendió"}`;

  const replicar = async () => {
    setEstado({ tipo: "guardando" });
    try {
      await enviarIdea(jwt, "POST", {
        titulo: titulo.slice(0, 200),
        formato: historia ? "historia" : FORMATO_IDEA[p.formato ?? ""] ?? "reel",
        hook: p.titulo ? p.titulo.slice(0, 300) : null,
        motivo: `Vendió ${x.ventas === 1 ? "1 venta" : `${num(x.ventas)} ventas`} (${facturado(x.ingresos_usd, x.sin_monto)}). Repetir el ángulo, no la pieza igual.`.slice(0, 500),
        origen: "propia",
        referencia_url: p.permalink,
        referencia_thumb: p.thumb,
      });
      setEstado({ tipo: "guardada" });
    } catch (e) {
      setEstado({ tipo: "error", texto: e instanceof Error ? e.message : "No se pudo guardar." });
    }
  };

  return (
    <article className="top-item">
      <a className="top-pieza" href={p.permalink} target="_blank" rel="noreferrer">
        <div className="top-media">
          {p.thumb ? <img src={p.thumb} alt="" loading="lazy" /> : <span className="cal-sin-img" />}
          <span className="top-rango">{rango}</span>
          <span className="top-formato">{historia ? "Historia" : NOMBRE_FORMATO[p.formato ?? ""] ?? p.formato ?? ""}</span>
        </div>
        <div className="top-cuerpo">
          <p>{historia ? `Historia del ${p.fecha ? diaMes(p.fecha.slice(0, 10)) : "día sin fecha"}` : p.titulo || "Sin texto"}</p>
          <div className="top-mets">
            <span title="Facturado"><Icono nombre="dinero" size={12} /> {facturado(x.ingresos_usd, x.sin_monto)}</span>
            <span title="Ventas"><Icono nombre="perfil" size={12} /> {x.ventas === 1 ? "1 venta" : `${num(x.ventas)} ventas`}</span>
          </div>
          {!historia && p.fecha ? <small>{diaMes(p.fecha.slice(0, 10))}</small> : null}
        </div>
      </a>
      <div className="top-acciones">
        <button
          className="btn btn-mini"
          onClick={() => void replicar()}
          disabled={estado.tipo === "guardando" || estado.tipo === "guardada" || !jwt}
          title={!jwt ? "Necesita sesión" : "Crea una idea en Mesa de trabajo con el ángulo que vendió"}
        >
          <Icono nombre="idea" size={13} />
          {estado.tipo === "guardando" ? "Guardando…" : estado.tipo === "guardada" ? "Está en Mesa de trabajo" : "Replicar"}
        </button>
        {estado.tipo === "error" ? <span className="top-error" role="alert">{estado.texto}</span> : null}
      </div>
    </article>
  );
}

/** Solo pasos del sheet: comparten registro, así que comparten escala. Las agendas las cuenta
 *  GHL (oportunidades nuevas del mes) y van aparte: juntas parecían el 100 % del embudo. */
function Embudo({ m }: { m: PeriodoNegocio }) {
  const pasos = [
    // Solo las que tienen asistencia anotada: una llamada de mañana, o una sin
    // anotar, todavía no es una llamada hecha ni una inasistencia.
    { nombre: "Llamadas con resultado", v: m.llamadas_con_resultado },
    { nombre: "Se presentaron", v: m.asistieron },
    { nombre: "Compraron", v: m.ventas },
  ];
  const max = Math.max(...pasos.map((p) => p.v ?? 0), 1);
  const pendientes = m.llamadas !== null && m.llamadas_con_resultado !== null ? m.llamadas - m.llamadas_con_resultado : 0;
  return (
    <section>
      <h2 className="sec-titulo">De la llamada a la venta · {nombreMes(m.inicio)}</h2>
      <div className="card neg-embudo">
        {m.llamadas === null ? (
          <p className="neg-embudo-nota">El sheet del setter no tiene datos de este mes.</p>
        ) : pasos.map((p, k) => {
          const prev = k > 0 ? pasos[k - 1].v : null;
          const tasa = p.v !== null && prev ? (p.v / prev) * 100 : null;
          return (
            <div className="neg-paso" key={p.nombre}>
              <div className="neg-paso-nombre">{p.nombre}</div>
              <div className="neg-paso-barra">{p.v ? <span style={{ width: `${(p.v / max) * 100}%` }} /> : null}</div>
              <div className="neg-paso-valor">
                {p.v === null ? NADA : num(p.v)}
                {tasa !== null ? <small>{pct(tasa, 0)}</small> : null}
              </div>
            </div>
          );
        })}
        {m.agendas !== null ? (
          <p className="neg-embudo-nota neg-embudo-aparte">
            <strong className="num">{num(m.agendas)}</strong> {m.agendas === 1 ? "agenda nueva" : "agendas nuevas"} en GHL este mes. Van aparte: una
            agenda puede tener su llamada otro mes, o ninguna.
          </p>
        ) : null}
      </div>
      {m.llamadas !== null ? (
        <Base>
          Según el sheet del setter. Cada porcentaje es sobre el paso anterior.
          {pendientes > 0 ? ` ${pendientes === 1 ? "1 llamada más está agendada" : `${num(pendientes)} llamadas más están agendadas`} o sin asistencia anotada.` : ""}
        </Base>
      ) : null}
    </section>
  );
}

function Semanas({ semanas }: { semanas: PeriodoNegocio[] }) {
  const filas = [...semanas].reverse();
  const dash = <span style={{ color: "var(--texto-3)" }}>{NADA}</span>;
  const v = (x: Numerico, f: (y: number) => string) => (x === null ? dash : f(x));
  return (
    <Plegable id="semanas" titulo="Semana a semana" resumen={`${num(semanas.length)} semanas · inversión, agendas y ventas`}>
      <div className="tabla-caja">
        <table>
          <thead>
            <tr>
              <th>Semana</th>
              <th className="n">Invertido</th>
              <th className="n">Agendas</th>
              <th className="n">Costo por agenda</th>
              <th className="n">Llamadas</th>
              <th className="n">Se presentaron</th>
              <th className="n">Ventas</th>
              <th className="n">Vendido</th>
            </tr>
          </thead>
          <tbody>
            {filas.map((s) => (
              <tr key={s.inicio}>
                <td>{diaMes(s.inicio)} – {diaMes(s.fin)} {s.en_curso ? <Badge>esta semana</Badge> : null}</td>
                <td className="n" title={clp(s.gasto_clp)}>{v(s.gasto_usd, usd)}</td>
                <td className="n">{v(s.agendas, num)}</td>
                <td className="n">{v(s.costo_agenda_usd, usd)}</td>
                <td className="n">{v(s.llamadas, num)}</td>
                <td className="n">{v(s.asistieron, num)}</td>
                <td className="n">{v(s.ventas, num)}</td>
                <td className="n">{v(s.ingresos_usd, usd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Plegable>
  );
}

function Conciliacion({ n }: { n: DatosNegocio }) {
  const revisar = n.conciliacion.filter((c) => !c.ok);
  const ok = n.conciliacion.length - revisar.length;
  if (!n.conciliacion.length || !n.cobertura.setter) return null;
  if (!revisar.length) {
    return (
      <section id="conciliacion">
        <h2 className="sec-titulo">Ventas por confirmar</h2>
        <p className="neg-aviso">{ok === 1 ? "La única venta coincide" : `Las ${num(ok)} ventas coinciden`} entre GHL y el sheet.</p>
      </section>
    );
  }
  const acciones = new Map<string, number>();
  for (const c of revisar) acciones.set(textoAccion(c.estado), (acciones.get(textoAccion(c.estado)) ?? 0) + 1);
  const resumen = [...acciones].sort((x, y) => y[1] - x[1]).map(([t, k]) => `${t}: ${num(k)}`).join(" · ");
  return (
    <Plegable id="conciliacion" titulo={`${cuantas(revisar.length, "venta", "ventas")} por confirmar`} resumen={resumen}>
      <div className="tabla-caja">
        <table>
          <thead>
            <tr>
              <th>Cliente</th>
              <th>En GHL</th>
              <th>En el sheet</th>
              <th>Qué hacer</th>
            </tr>
          </thead>
          <tbody>
            {revisar.map((c) => (
              <tr key={c.prospecto}>
                <td>{c.prospecto}</td>
                <td>{c.ghl_etapa ? `Cerrada${c.ghl_valor ? (c.ghl_moneda === "CLP" ? ` · CLP ${c.ghl_valor.toLocaleString(ES)} (≈ ${usd(c.ghl_valor_usd)})` : ` · ${usd(c.ghl_valor)}`) : ""}` : NADA}</td>
                <td>{c.setter_resultado === "Cerró" ? `Compró · ${usd(c.setter_monto_usd)}` : c.setter_asistio === "No" ? "No se presentó" : c.setter_resultado ?? "No aparece"}</td>
                <td style={{ whiteSpace: "normal" }}>{textoAccion(c.estado)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {ok ? <Base>{cuantas(ok, "venta ya coincide", "ventas ya coinciden")} entre GHL y el sheet.</Base> : null}
    </Plegable>
  );
}

function textoAccion(estado: string) {
  if (estado.startsWith("Monto distinto")) return "Corregir el monto en GHL";
  if (estado.startsWith("Solo en GHL")) return "Anotarla en el sheet";
  if (estado.startsWith("Solo en el setter")) return "Moverla a Cerrada en GHL";
  return "Confirmar con Leo si compró";
}

function Llamadas({ n, m }: { n: DatosNegocio; m: PeriodoNegocio }) {
  const delMes = n.llamadas.filter((l) => l.fecha >= m.inicio && l.fecha <= m.fin);
  if (!delMes.length) return null;
  const gris = (t: string) => <span style={{ color: "var(--texto-3)" }}>{t}</span>;
  const compraron = delMes.filter((l) => l.resultado === "Cerró").length;
  const conSeguimiento = delMes.some((l) => l.seguimiento);
  return (
    <Plegable
      id="llamadas"
      titulo={`Llamadas de ${nombreMes(m.inicio)}`}
      resumen={`${cuantas(delMes.length, "llamada", "llamadas")} · ${cuantas(compraron, "compró", "compraron")}`}
    >
      <div className="tabla-caja">
        <table>
          <thead>
            <tr>
              <th>Fecha</th>
              <th>Persona</th>
              <th>De dónde vino</th>
              <th>Se presentó</th>
              <th>Resultado</th>
              <th className="n">Monto</th>
              {conSeguimiento ? <th>Seguimiento</th> : null}
            </tr>
          </thead>
          <tbody>
            {delMes.map((l, k) => (
              <tr key={`${l.fecha}-${l.prospecto}-${k}`}>
                <td>{diaMes(l.fecha)}</td>
                <td>{l.prospecto}</td>
                <td>{l.fuente ?? gris("sin anotar")}</td>
                <td>{l.asistio ?? gris(l.fecha > n.hoy ? "agendada" : "por confirmar")}</td>
                <td>{l.resultado === "Cerró" ? <Badge tono="bien">Compró</Badge> : l.resultado ?? NADA}</td>
                <td className="n">{l.monto_usd === null ? "" : usd(l.monto_usd)}</td>
                {conSeguimiento ? <td>{l.seguimiento ?? ""}</td> : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Plegable>
  );
}

const HORA_CHILE = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Santiago", dateStyle: "short", timeStyle: "short" });

/** Llamadas del calendario que ya terminaron y no tienen resultado en el sheet ni en GHL. */
function SinResultado({ c }: { c: DatosNegocio["citas"] }) {
  if (!c?.sin_resultado.length) return null;
  return (
    <Plegable id="sin-resultado" titulo="Llamadas sin resultado" resumen={`${num(c.sin_resultado.length)} por anotar · calendario revisado ${haceCuanto(c.revisada_en)}`}>
      <div className="tabla-caja">
        <table>
          <thead>
            <tr>
              <th>Llamada</th>
              <th>Persona</th>
              <th>Calendario</th>
              <th>Qué falta</th>
            </tr>
          </thead>
          <tbody>
            {c.sin_resultado.map((x) => {
              const [dia, hora] = HORA_CHILE.format(new Date(x.inicio)).split(" ");
              return (
                <tr key={x.id}>
                  <td>{diaMes(dia)}, {hora}</td>
                  <td>{x.nombre ?? NADA}</td>
                  <td>{x.calendario}</td>
                  <td>{x.motivo ?? NADA}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Base>Anota el resultado en el sheet o mueve la persona de etapa en GHL: sale de esta lista en la próxima revisión.</Base>
    </Plegable>
  );
}

/** Sección de detalle que arranca cerrada: el resumen ya dice cuánto hay. */
function Plegable({ id, titulo, resumen, children }: { id: string; titulo: string; resumen: string; children: ReactNode }) {
  return (
    <details className="neg-plegable" id={id}>
      <summary>
        <span className="neg-plegable-titulo">{titulo}</span>
        <span className="neg-plegable-resumen">{resumen}</span>
        <Icono nombre="chevron" size={16} />
      </summary>
      {children}
    </details>
  );
}

/** Filas de la tabla. La lista completa la usa el pipeline; aquí se miran las últimas. */
const TOPE_AGENDAS = 40;

function Agendas({ n }: { n: DatosNegocio }) {
  const total = n.agendas_recientes.length;
  const ultimas = n.agendas_recientes.slice(0, TOPE_AGENDAS);
  return (
    <Plegable id="agendas" titulo="Últimas agendas" resumen={total > ultimas.length ? `${num(ultimas.length)} más recientes de ${num(total)} en GHL` : `${num(total)} en GHL`}>
      <div className="tabla-caja">
        <table>
          <thead>
            <tr>
              <th>Fecha</th>
              <th>Persona</th>
              <th>Cómo agendó</th>
              <th>De dónde vino</th>
              <th>Estado</th>
            </tr>
          </thead>
          <tbody>
            {ultimas.map((a, k) => (
              <tr key={`${a.creado}-${k}`}>
                <td>{diaMes(a.creado)}</td>
                <td>{a.nombre ?? NADA}</td>
                <td>{a.fuente_ghl || NADA}</td>
                <td>{a.origen === "Sin UTM" ? <span style={{ color: "var(--texto-3)" }}>sin dato</span> : a.origen}</td>
                <td>{a.etapa === "Cerrada" ? <Badge tono="bien">Compró</Badge> : a.etapa ?? NADA}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Plegable>
  );
}

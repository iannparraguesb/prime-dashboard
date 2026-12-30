import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Icono } from "../icons";
import { NADA } from "../ui";
import { ETAPAS, normalizar, type Cliente, type Etapa } from "../../lib/ventas";
import { FORMAS_PAGO, TIPOS_NOTA, type CambiosFicha, type Clientes } from "../../lib/clientes";
import type { Negocio as DatosNegocio, TipoNota } from "../../tipos";

const ES = "es-CL";
const MES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const dia = (iso: string) => `${Number(iso.slice(8, 10))} ${MES[Number(iso.slice(5, 7)) - 1]}`;
const usd = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? `US$${Math.round(v).toLocaleString(ES)}` : NADA);
const hace = (iso: string) => {
  const d = new Date(iso);
  return `${dia(iso.slice(0, 10))} · ${d.toLocaleTimeString(ES, { hour: "2-digit", minute: "2-digit" })}`;
};

interface Borrador {
  plan: string;
  fecha_cierre: string;
  forma_pago: string;
  cuotas: string;
  pagado_usd: string;
  proximo_paso: string;
  proximo_fecha: string;
}

const VACIO: Borrador = { plan: "", fecha_cierre: "", forma_pago: "", cuotas: "", pagado_usd: "", proximo_paso: "", proximo_fecha: "" };

function aCambios(b: Borrador): CambiosFicha {
  const n = (t: string) => (t.trim() === "" ? null : Number(t.replace(",", ".")));
  return {
    plan: b.plan.trim() || null,
    fecha_cierre: b.fecha_cierre || null,
    forma_pago: (b.forma_pago || null) as CambiosFicha["forma_pago"],
    cuotas: n(b.cuotas),
    pagado_usd: n(b.pagado_usd),
    proximo_paso: b.proximo_paso.trim() || null,
    proximo_fecha: b.proximo_fecha || null,
  };
}

/** Ficha lateral de un cliente del pipeline. El monto y el historial vienen del
 *  sheet y de GHL y no se editan acá; lo que se guarda es lo que esas fuentes no
 *  tienen: cómo pagó, cuánto lleva, el próximo paso y la bitácora. */
export function FichaCliente({
  c, n, clientes, editable, alMover, alCerrar,
}: {
  c: Cliente;
  n: DatosNegocio;
  clientes: Clientes;
  editable: boolean;
  alMover: (id: string, etapa: Etapa) => void;
  alCerrar: () => void;
}) {
  const panel = useRef<HTMLDivElement | null>(null);
  const ficha = clientes.fichas[c.id] ?? null;
  const inicial = useMemo<Borrador>(() => (ficha ? {
    plan: ficha.plan ?? "",
    fecha_cierre: ficha.fecha_cierre ?? "",
    forma_pago: ficha.forma_pago ?? "",
    cuotas: ficha.cuotas === null ? "" : String(ficha.cuotas),
    pagado_usd: ficha.pagado_usd === null ? "" : String(ficha.pagado_usd),
    proximo_paso: ficha.proximo_paso ?? "",
    proximo_fecha: ficha.proximo_fecha ?? "",
  } : VACIO), [ficha]);
  const [b, setB] = useState<Borrador>(inicial);
  const [estado, setEstado] = useState<{ t: "quieto" | "guardando" | "guardado" | "error"; msg?: string }>({ t: "quieto" });
  const [avisoSalir, setAvisoSalir] = useState(false);
  const sucio = (Object.keys(b) as (keyof Borrador)[]).some((k) => b[k] !== inicial[k]);
  const puede = editable && clientes.disponible;

  // Si la ficha cambia por fuera (otra persona, o el refresco automatico de Ventas), se
  // actualizan los campos sin tocar; lo que se esta escribiendo se queda. Al guardar, la
  // version del servidor manda en todos.
  const base = useRef(inicial);
  const guardando = useRef(false);
  useEffect(() => {
    const antes = base.current;
    base.current = inicial;
    const guardada = guardando.current;
    guardando.current = false;
    setB((x) => (guardada ? inicial : Object.fromEntries((Object.keys(x) as (keyof Borrador)[])
      .map((k) => [k, x[k] === antes[k] ? inicial[k] : x[k]])) as unknown as Borrador));
  }, [inicial]);

  // Historial de esta persona en el sheet y en GHL, del más nuevo al más viejo.
  const historial = useMemo(() => {
    const llamadas = n.llamadas.filter((l) => normalizar(l.prospecto) === c.id).map((l) => ({ tipo: "llamada" as const, fecha: l.fecha, l }));
    const agendas = n.agendas_recientes.filter((a) => a.nombre && normalizar(a.nombre) === c.id).map((a) => ({ tipo: "agenda" as const, fecha: a.creado, a }));
    return [...llamadas, ...agendas].sort((x, y) => y.fecha.localeCompare(x.fecha));
  }, [n, c.id]);

  const cerrar = () => {
    if (sucio && puede) {
      setAvisoSalir(true);
      return;
    }
    alCerrar();
  };

  // Foco: entra al panel, Tab no se escapa, Escape cierra, y al salir vuelve
  // a la tarjeta que lo abrió.
  useEffect(() => {
    const previo = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLElement>("[data-foco-inicial]")?.focus();
    return () => previo?.focus?.();
  }, []);
  useEffect(() => {
    const tecla = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        cerrar();
      }
      if (ev.key !== "Tab" || !panel.current) return;
      const focos = [...panel.current.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href]")];
      if (!focos.length) return;
      const [primero, ultimo] = [focos[0], focos[focos.length - 1]];
      if (ev.shiftKey && document.activeElement === primero) { ev.preventDefault(); ultimo.focus(); }
      else if (!ev.shiftKey && document.activeElement === ultimo) { ev.preventDefault(); primero.focus(); }
    };
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  });
  useEffect(() => {
    const anterior = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = anterior; };
  }, []);

  const cambios = aCambios(b);
  const errores: Partial<Record<keyof Borrador, string>> = {};
  if (cambios.cuotas !== null && (!Number.isInteger(cambios.cuotas) || cambios.cuotas < 1 || cambios.cuotas > 36)) errores.cuotas = "Entre 1 y 36";
  if (cambios.pagado_usd !== null && (!Number.isFinite(cambios.pagado_usd) || cambios.pagado_usd < 0)) errores.pagado_usd = "Monto no válido";

  const guardar = async (ev?: FormEvent) => {
    ev?.preventDefault();
    if (!puede || !sucio || Object.keys(errores).length) return;
    setEstado({ t: "guardando" });
    guardando.current = true;
    try {
      await clientes.guardarFicha(c.id, c.nombre, cambios);
      setEstado({ t: "guardado" });
      setAvisoSalir(false);
    } catch (e) {
      setEstado({ t: "error", msg: e instanceof Error ? e.message : "No se pudo guardar." });
      guardando.current = false;
    }
  };

  const venta = c.monto_usd;
  const pagado = ficha?.pagado_usd ?? null;
  const saldo = venta !== null && pagado !== null ? Math.max(venta - pagado, 0) : null;
  const etapa = ETAPAS.find((e) => e.v === c.etapa);
  const campo = (k: keyof Borrador) => ({
    value: b[k],
    disabled: !puede,
    onChange: (ev: { target: { value: string } }) => { guardando.current = false; setB((x) => ({ ...x, [k]: ev.target.value })); setEstado({ t: "quieto" }); },
  });

  return (
    <div className="ficha-fondo" onMouseDown={(ev) => { if (ev.target === ev.currentTarget) cerrar(); }}>
      <div ref={panel} className="ficha" role="dialog" aria-modal="true" aria-labelledby="ficha-nombre">
        <header className="ficha-cabecera">
          <div className="ficha-titulo">
            <h2 id="ficha-nombre">{c.nombre}</h2>
            <div className="ficha-sub">
              {c.origen ? <span>{c.origen}</span> : null}
              {c.fecha ? <span>{c.fecha > n.hoy ? "Llamada agendada para el" : "Último contacto"} {dia(c.fecha)}</span> : null}
            </div>
          </div>
          <button className="ficha-cerrar" onClick={cerrar} aria-label="Cerrar ficha" data-foco-inicial>
            <Icono nombre="cerrar" size={18} />
          </button>
        </header>

        <div className="ficha-cuerpo">
          <div className="ficha-etapa">
            <label>
              <span>Etapa</span>
              <select value={c.etapa} data-etapa={c.etapa} onChange={(ev) => alMover(c.id, ev.target.value as Etapa)}>
                {ETAPAS.map((e) => <option key={e.v} value={e.v}>{e.t}</option>)}
              </select>
            </label>
            {etapa && c.detalle ? <p>{c.detalle}</p> : null}
            <p>Cambiar la etapa queda solo en este navegador.{c.etapa !== c.etapa_fuente ? ` En el sheet o GHL: ${ETAPAS.find((e) => e.v === c.etapa_fuente)?.t}.` : ""}</p>
          </div>

          <dl className="ficha-cifras">
            <div><dt>Venta</dt><dd className="num">{usd(venta)}</dd></div>
            <div><dt>Pagado</dt><dd className="num">{usd(pagado)}</dd></div>
            <div data-pendiente={saldo !== null && saldo > 0}><dt>Saldo</dt><dd className="num">{usd(saldo)}</dd></div>
          </dl>

          <form className="ficha-seccion" onSubmit={(ev) => void guardar(ev)}>
            <h3>Detalle de la venta</h3>
            {!clientes.disponible ? (
              <p className="ficha-aviso">Para guardar la ficha falta aplicar la migración 0019 en Supabase. El historial ya se ve abajo.</p>
            ) : null}
            <div className="ficha-campos">
              <label className="ficha-campo"><span>Plan</span><input {...campo("plan")} maxLength={80} placeholder="Recomendado" /></label>
              <label className="ficha-campo"><span>Fecha de cierre</span><input type="date" {...campo("fecha_cierre")} /></label>
              <label className="ficha-campo">
                <span>Forma de pago</span>
                <select {...campo("forma_pago")}>
                  <option value="">Sin anotar</option>
                  {FORMAS_PAGO.map((f) => <option key={f.v} value={f.v}>{f.t}</option>)}
                </select>
              </label>
              <label className="ficha-campo" data-error={!!errores.cuotas}>
                <span>Cuotas</span>
                <input type="number" inputMode="numeric" min={1} max={36} step={1} {...campo("cuotas")} placeholder="1" />
                {errores.cuotas ? <small>{errores.cuotas}</small> : null}
              </label>
              <label className="ficha-campo ficha-ancho" data-error={!!errores.pagado_usd}>
                <span>Pagado a la fecha (US$)</span>
                <input type="number" inputMode="decimal" min={0} step="any" {...campo("pagado_usd")} placeholder={venta !== null ? String(Math.round(venta)) : "0"} />
                {errores.pagado_usd ? <small>{errores.pagado_usd}</small> : null}
              </label>
              <div className="ficha-ancho ficha-proximo">
                <label className="ficha-campo"><span>Próximo paso</span><input {...campo("proximo_paso")} maxLength={300} placeholder="Enviar acceso a la plataforma" /></label>
                <label className="ficha-campo"><span>Para el</span><input type="date" {...campo("proximo_fecha")} /></label>
              </div>
            </div>
            {puede ? (
              <div className="ficha-acciones">
                <button type="submit" className="btn btn-primario" disabled={!sucio || estado.t === "guardando" || !!Object.keys(errores).length}>
                  {estado.t === "guardando" ? "Guardando…" : "Guardar"}
                </button>
                {sucio ? <button type="button" className="btn" onClick={() => { setB(inicial); setAvisoSalir(false); }}>Descartar</button> : null}
                <span className="ficha-estado" role="status">
                  {estado.t === "guardado" && !sucio ? "Guardado" : estado.t === "error" ? estado.msg : ""}
                </span>
              </div>
            ) : null}
            {avisoSalir ? (
              <p className="ficha-aviso" role="alert">Tienes cambios sin guardar. Guárdalos o descártalos antes de cerrar.</p>
            ) : null}
          </form>

          <Notas c={c} clientes={clientes} puede={puede} />

          <section className="ficha-seccion">
            <h3>Historial</h3>
            {historial.length ? (
              <ol className="ficha-historial">
                {historial.map((h, k) => h.tipo === "llamada" ? (
                  <li key={`l${k}`}>
                    <time>{dia(h.fecha)}</time>
                    <div>
                      <strong>Llamada · {h.l.resultado === "Cerró" ? "compró" : h.l.resultado?.toLowerCase() ?? (h.fecha > n.hoy ? "agendada" : "sin resultado")}</strong>
                      <span>
                        {[h.l.fuente, h.l.asistio === "Sí" ? "se presentó" : h.l.asistio === "No" ? "no se presentó" : null,
                          h.l.monto_usd !== null ? usd(h.l.monto_usd) : null, h.l.plan].filter(Boolean).join(" · ")}
                      </span>
                      {h.l.objecion ? <span>Objeción: {h.l.objecion}</span> : null}
                      {h.l.seguimiento ? <span>Seguimiento: {h.l.seguimiento}</span> : null}
                    </div>
                  </li>
                ) : (
                  <li key={`a${k}`}>
                    <time>{dia(h.fecha)}</time>
                    <div>
                      <strong>Agendó en GHL{h.a.etapa ? ` · ${h.a.etapa}` : ""}</strong>
                      {h.a.fuente_ghl || h.a.origen !== "Sin UTM" ? (
                        <span>{[h.a.fuente_ghl, h.a.origen !== "Sin UTM" ? h.a.origen : null].filter(Boolean).join(" · ")}</span>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="ficha-vacio">Sin llamadas ni agendas con este nombre.</p>
            )}
            <p className="ficha-fuente">Del sheet del setter y de las agendas de GHL. Se corrige en la fuente.</p>
          </section>
        </div>
      </div>
    </div>
  );
}

function Notas({ c, clientes, puede }: { c: Cliente; clientes: Clientes; puede: boolean }) {
  const [tipo, setTipo] = useState<TipoNota>("nota");
  const [texto, setTexto] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [porQuitar, setPorQuitar] = useState<string | null>(null);
  const notas = clientes.notasDe(c.id);

  const agregar = async (ev?: FormEvent) => {
    ev?.preventDefault();
    if (!texto.trim() || ocupado) return;
    setOcupado(true);
    setError(null);
    try {
      await clientes.agregarNota(c.id, tipo, texto.trim());
      setTexto("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo guardar la nota.");
    } finally {
      setOcupado(false);
    }
  };

  const quitar = async (id: string) => {
    try {
      await clientes.quitarNota(id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo quitar la nota.");
    } finally {
      setPorQuitar(null);
    }
  };

  return (
    <section className="ficha-seccion">
      <h3>Notas {notas.length ? <span className="num">{notas.length}</span> : null}</h3>
      {puede ? (
        <form className="ficha-nota-nueva" onSubmit={(ev) => void agregar(ev)}>
          <div className="ficha-tipos" role="radiogroup" aria-label="Tipo de nota">
            {TIPOS_NOTA.map((t) => (
              <button key={t.v} type="button" role="radio" aria-checked={tipo === t.v} data-tipo={t.v} onClick={() => setTipo(t.v)}>
                {t.t}
              </button>
            ))}
          </div>
          <textarea
            value={texto}
            onChange={(ev) => setTexto(ev.target.value)}
            onKeyDown={(ev) => { if (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey)) void agregar(); }}
            maxLength={2000}
            rows={3}
            placeholder="Qué pasó, qué se acordó, qué falta"
            aria-label="Nueva nota"
          />
          <div className="ficha-acciones">
            <button type="submit" className="btn" disabled={!texto.trim() || ocupado}>{ocupado ? "Guardando…" : "Agregar nota"}</button>
            <span className="ficha-atajo">⌘ + Enter</span>
          </div>
          {error ? <p className="ficha-aviso" role="alert">{error}</p> : null}
        </form>
      ) : null}
      {notas.length ? (
        <ul className="ficha-notas">
          {notas.map((x) => (
            <li key={x.id} data-tipo={x.tipo}>
              <div className="ficha-nota-meta">
                <span className="ficha-nota-tipo">{TIPOS_NOTA.find((t) => t.v === x.tipo)?.t ?? x.tipo}</span>
                <time dateTime={x.creado_en}>{hace(x.creado_en)}</time>
                {x.autor ? <span>{x.autor.split("@")[0]}</span> : null}
                {puede ? (
                  porQuitar === x.id ? (
                    <span className="ficha-quitar">
                      <button type="button" onClick={() => void quitar(x.id)}>Quitar</button>
                      {/* El foco va a la opción segura y, al cancelar, vuelve al botón (NCE-063). */}
                      <button type="button" autoFocus onClick={() => { setPorQuitar(null); window.requestAnimationFrame(() => document.getElementById(`quitar-nota-${x.id}`)?.focus()); }}>No</button>
                    </span>
                  ) : (
                    <button type="button" id={`quitar-nota-${x.id}`} className="ficha-quitar-btn" onClick={() => setPorQuitar(x.id)} aria-label="Quitar nota">Quitar</button>
                  )
                ) : null}
              </div>
              <p>{x.texto}</p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="ficha-vacio">Sin notas todavía.</p>
      )}
    </section>
  );
}

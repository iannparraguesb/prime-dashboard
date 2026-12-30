import { useEffect, useState } from "react";
import { NADA, fechaCorta } from "../ui";
import { Icono } from "../icons";
import type { Negocio as DatosNegocio, Numerico } from "../../tipos";
import { ETAPAS, clientesDe, delMes, type Cliente, type Etapa, type VentaManual } from "../../lib/ventas";
import type { Clientes } from "../../lib/clientes";
import { FichaCliente } from "./FichaCliente";
import { VentasAMano } from "./VentasAMano";

const ES = "es-CL";
const usd = (v: number | null | undefined) =>
  v === null || v === undefined || Number.isNaN(v) ? NADA : `US$${Math.round(v).toLocaleString(ES)}`;
const monto = (v: Numerico | undefined) =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

/** Tarjetas visibles por columna antes de "Ver más". */
const TOPE = 6;

/** En el celular se ve una etapa a la vez: abre la primera con gente, en este orden.
 *  "Llegó" va al final porque el sheet y GHL casi nunca dejan a alguien ahí. */
const ORDEN_CELULAR: Etapa[] = ["agendado", "llamada", "cerro", "perdido", "lead"];
const nombreEtapa = (v: Etapa) => ETAPAS.find((e) => e.v === v)!.t;

interface Aviso { texto: string; deshacer?: () => void }

/** El tablero de clientes del mes elegido. Se arrastra una tarjeta para
 *  cambiarla de etapa; el selector de la tarjeta hace lo mismo con teclado,
 *  que es como se mueve sin mouse. Mover una tarjeta solo cambia este navegador, y
 *  se dice en el momento en que pasa. */
export function Pipeline({
  n, mes, ventas, etapas, bases, clientes: datos, editable, anuncio, alMover, alRegistrar, alEditar, alBorrar,
}: {
  n: DatosNegocio;
  /** Mes elegido arriba: solo entran las personas con actividad en ese rango. */
  mes: { inicio: string; fin: string; nombre: string };
  ventas: VentaManual[];
  etapas: Record<string, Etapa>;
  /** Etapa que tenía cada una en la fuente cuando se movió. */
  bases: Record<string, Etapa>;
  /** Fichas y notas guardadas en Supabase. */
  clientes: Clientes;
  editable: boolean;
  /** Algo que pasó fuera del tablero (se guardó una venta) y se dice en la misma región. */
  anuncio: { texto: string } | null;
  alMover: (id: string, etapa: Etapa, fuente: Etapa) => void;
  alRegistrar: () => void;
  alEditar: (v: VentaManual) => void;
  alBorrar: (id: string) => void;
}) {
  const [arrastrando, setArrastrando] = useState<string | null>(null);
  const [sobre, setSobre] = useState<Etapa | null>(null);
  const [abiertas, setAbiertas] = useState<Partial<Record<Etapa, boolean>>>({});
  const [elegido, setElegido] = useState<string | null>(null);
  const [etapaCelular, setEtapaCelular] = useState<Etapa | null>(null);
  const [aviso, setAviso] = useState<Aviso | null>(null);
  const clientes = delMes(clientesDe(n, ventas, etapas, bases), mes, n.hoy);
  const cuantos = (v: Etapa) => clientes.filter((c) => c.etapa === v).length;
  const cerrados = cuantos("cerro");
  const movidas = clientes.filter((c) => c.etapa !== c.etapa_fuente).length;
  const enFicha = elegido ? clientes.find((c) => c.id === elegido) ?? null : null;
  const visible = etapaCelular ?? ORDEN_CELULAR.find(cuantos) ?? "agendado";

  // Vaciar y reescribir: un aviso igual al anterior no se vuelve a anunciar (NCE-063).
  const avisar = (a: Aviso) => {
    setAviso(null);
    window.requestAnimationFrame(() => setAviso(a));
  };
  useEffect(() => { if (anuncio) avisar(anuncio); }, [anuncio]);
  const mover = (id: string, etapa: Etapa, conFoco = false) => {
    const c = clientes.find((x) => x.id === id);
    if (!c || c.etapa === etapa) return;
    const previa = c.etapa;
    alMover(id, etapa, c.etapa_fuente);
    avisar({
      texto: etapa === c.etapa_fuente
        ? `${c.nombre} volvió a “${nombreEtapa(etapa)}”, como en el sheet y GHL.`
        : `${c.nombre} pasó a “${nombreEtapa(etapa)}” solo en este navegador. Para que lo vea el equipo, muévela también en GHL.`,
      deshacer: () => {
        alMover(id, previa, c.etapa_fuente);
        avisar({ texto: `${c.nombre} volvió a “${nombreEtapa(previa)}”.` });
        window.requestAnimationFrame(() => document.getElementById("pipeline-titulo")?.focus({ preventScroll: true }));
      },
    });
    // La tarjeta cambia de columna y con ella se va el selector que tenía el foco: sigue a la
    // tarjeta si quedó a la vista y, si no, va al aviso.
    if (conFoco) window.setTimeout(() => {
      const selector = document.getElementById(`mover-${id}`);
      (selector?.offsetParent ? selector : document.getElementById("pipe-aviso"))?.focus({ preventScroll: true });
    }, 50);
  };

  return (
    <section id="pipeline">
      <div className="pipe-cabecera">
        <h2 className="sec-titulo" id="pipeline-titulo" tabIndex={-1}>Pipeline de {mes.nombre}</h2>
        <div className="pipe-resumen">
          <span><strong className="num">{clientes.length}</strong> {clientes.length === 1 ? "persona" : "personas"}</span>
          <span className="pipe-punto" aria-hidden="true">·</span>
          <span><strong className="num">{cerrados}</strong> {cerrados === 1 ? "compró" : "compraron"}</span>
          <button className="btn btn-primario" onClick={alRegistrar}>
            <Icono nombre="dinero" size={15} /> Registrar venta
          </button>
        </div>
      </div>

      <p className="pipe-local">
        <Icono nombre="info" size={14} />
        <span>
          Mover una tarjeta o registrar una venta queda solo en este navegador: el resto del equipo no lo ve.
          {movidas ? <strong> {movidas === 1 ? "Hay 1 tarjeta movida" : `Hay ${movidas} tarjetas movidas`} aquí.</strong> : null}
        </span>
      </p>

      <div className="chips pipe-etapas" role="group" aria-label="Etapa que se muestra">
        {ETAPAS.map((e) => (
          <button key={e.v} className="chip" aria-pressed={visible === e.v} onClick={() => setEtapaCelular(e.v)}>
            {e.t} <span className="chip-n">{cuantos(e.v)}</span>
          </button>
        ))}
      </div>

      <div className="pipe-tablero">
        {ETAPAS.map((e) => {
          const enColumna = clientes.filter((c) => c.etapa === e.v);
          const plata = enColumna.reduce((s, c) => s + (c.monto_usd ?? 0), 0);
          const abierta = abiertas[e.v] ?? false;
          const visibles = abierta ? enColumna : enColumna.slice(0, TOPE);
          const ocultas = enColumna.length - visibles.length;
          return (
            <div
              key={e.v}
              className="pipe-col"
              data-etapa={e.v}
              data-sobre={sobre === e.v}
              data-visible={visible === e.v}
              onDragOver={(ev) => { ev.preventDefault(); ev.dataTransfer.dropEffect = "move"; setSobre(e.v); }}
              onDragLeave={() => setSobre((s) => (s === e.v ? null : s))}
              onDrop={(ev) => {
                ev.preventDefault();
                const id = ev.dataTransfer.getData("text/plain") || arrastrando;
                if (id) mover(id, e.v);
                setArrastrando(null);
                setSobre(null);
              }}
            >
              <div className="pipe-col-cabecera">
                <span className="pipe-col-titulo">{e.t}</span>
                <span className="pipe-col-n num">{enColumna.length}</span>
              </div>
              {e.v === "cerro" && plata ? <div className="pipe-col-plata num">{usd(plata)}</div> : null}

              <div className="pipe-col-cuerpo">
                {visibles.map((c) => (
                  <Tarjeta
                    key={c.id}
                    c={c}
                    arrastrando={arrastrando === c.id}
                    alEmpezar={() => setArrastrando(c.id)}
                    alTerminar={() => { setArrastrando(null); setSobre(null); }}
                    alMover={mover}
                    alAbrir={() => setElegido(c.id)}
                    notas={datos.cuantasNotas(c.id)}
                    proximo={datos.fichas[c.id]?.proximo_fecha ?? null}
                    saldo={saldoDe(c, datos.fichas[c.id]?.pagado_usd)}
                  />
                ))}
                {!enColumna.length ? <p className="pipe-vacio">Nadie en esta etapa</p> : null}
                {ocultas > 0 || (abierta && enColumna.length > TOPE) ? (
                  <button
                    className="pipe-mas"
                    aria-expanded={abierta}
                    onClick={() => setAbiertas((a) => ({ ...a, [e.v]: !abierta }))}
                  >
                    {abierta ? "Ver menos" : `Ver ${ocultas} más`}
                  </button>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>

      <p className="base">
        Abre una tarjeta para anotar el pago, el próximo paso y notas: eso sí lo ve el equipo. Cada persona aparece en
        el mes de su último contacto.
      </p>

      {/* La región está siempre montada para que el lector de pantalla anuncie lo que entra. */}
      <div className="pipe-aviso-zona" data-visible={!!aviso}>
        <span id="pipe-aviso" tabIndex={-1} role="status">{aviso?.texto ?? ""}</span>
        {aviso?.deshacer ? <button className="btn btn-mini" onClick={aviso.deshacer}>Deshacer</button> : null}
        {aviso ? <button className="btn btn-mini" onClick={() => { setAviso(null); document.getElementById("pipeline-titulo")?.focus({ preventScroll: true }); }} aria-label="Cerrar aviso"><Icono nombre="cerrar" size={13} /></button> : null}
      </div>

      {enFicha ? (
        <FichaCliente c={enFicha} n={n} clientes={datos} editable={editable} alMover={mover} alCerrar={() => setElegido(null)} />
      ) : null}

      <VentasAMano ventas={ventas} alEditar={alEditar} alBorrar={alBorrar} anunciar={(texto) => avisar({ texto })} />
    </section>
  );
}

function saldoDe(c: Cliente, pagado: number | null | undefined) {
  if (c.etapa !== "cerro" || c.monto_usd === null || pagado === null || pagado === undefined) return null;
  const s = c.monto_usd - pagado;
  return s > 0.5 ? s : null;
}

const MES_CORTO = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const diaMes = (iso: string) => `${Number(iso.slice(8, 10))} ${MES_CORTO[Number(iso.slice(5, 7)) - 1]}`;

function Tarjeta({
  c, arrastrando, alEmpezar, alTerminar, alMover, alAbrir, notas, proximo, saldo,
}: {
  c: Cliente;
  arrastrando: boolean;
  alEmpezar: () => void;
  alTerminar: () => void;
  alMover: (id: string, etapa: Etapa, conFoco?: boolean) => void;
  alAbrir: () => void;
  notas: number;
  proximo: string | null;
  saldo: number | null;
}) {
  const montoC = monto(c.monto_usd);
  return (
    <article
      className="pipe-tarjeta"
      draggable
      data-arrastrando={arrastrando}
      data-manual={c.manual}
      onClick={(ev) => {
        // El selector de etapa y el botón del nombre manejan su propio clic.
        if ((ev.target as HTMLElement).closest("select, label, button")) return;
        alAbrir();
      }}
      onDragStart={(ev) => {
        ev.dataTransfer.setData("text/plain", c.id);
        ev.dataTransfer.effectAllowed = "move";
        alEmpezar();
      }}
      onDragEnd={alTerminar}
    >
      <div className="pipe-tarjeta-nombre">
        <button type="button" className="pipe-abrir" onClick={alAbrir} aria-haspopup="dialog">{c.nombre}</button>
        {c.manual ? <span className="pipe-mano" title="Cargada a mano">manual</span> : null}
      </div>
      <div className="pipe-tarjeta-meta">
        {c.fecha ? <span>{fechaCorta(c.fecha)}</span> : null}
        {c.origen ? <span className="pipe-origen"><Icono nombre="etiqueta" size={11} /> {c.origen}</span> : null}
        {montoC !== null ? <span className="pipe-monto num">{usd(montoC)}</span> : null}
      </div>
      {c.detalle ? <p className="pipe-detalle">{c.detalle}</p> : null}
      {notas || proximo || saldo !== null ? (
        <div className="pipe-senales">
          {saldo !== null ? <span className="pipe-saldo num">Debe {usd(saldo)}</span> : null}
          {proximo ? <span><Icono nombre="reloj" size={11} /> {diaMes(proximo)}</span> : null}
          {notas ? <span aria-label={`${notas} notas`}><Icono nombre="comentario" size={11} /> {notas}</span> : null}
        </div>
      ) : null}
      {c.etapa !== c.etapa_fuente ? (
        <p className="pipe-movida">Movida solo aquí. En {c.manual ? "tu registro" : "el sheet o GHL"}: {nombreEtapa(c.etapa_fuente)}</p>
      ) : null}
      <label className="pipe-mover">
        <span className="pipe-sr">Mover a {c.nombre} a otra etapa</span>
        <select id={`mover-${c.id}`} value={c.etapa} onChange={(ev) => alMover(c.id, ev.target.value as Etapa, true)}>
          {ETAPAS.map((e) => <option key={e.v} value={e.v}>{e.corto}</option>)}
        </select>
      </label>
    </article>
  );
}

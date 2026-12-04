import { useState } from "react";
import { Badge, NADA, fechaCorta } from "../ui";
import { Icono } from "../icons";
import type { Negocio as DatosNegocio, Numerico } from "../../tipos";
import { ETAPAS, clientesDe, totales, type Cliente, type Etapa, type VentaManual } from "../../lib/ventas";

const ES = "es-CL";
const usd = (v: number | null | undefined) =>
  v === null || v === undefined || Number.isNaN(v) ? NADA : `US$${Math.round(v).toLocaleString(ES)}`;
const monto = (v: Numerico | undefined) =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

/** Tarjetas visibles por columna antes de "Ver más". */
const TOPE = 6;

/** El tablero de clientes del mes elegido. Se arrastra una tarjeta para
 *  cambiarla de etapa; el selector de la tarjeta hace lo mismo con teclado,
 *  que es como se mueve sin mouse. Las etapas forzadas viven en el borrador local. */
export function Pipeline({
  n, mes, ventas, etapas, alMover, alRegistrar, alEditar, alBorrar,
}: {
  n: DatosNegocio;
  /** Mes elegido arriba: solo entran las personas con actividad en ese rango. */
  mes: { inicio: string; fin: string; nombre: string };
  ventas: VentaManual[];
  etapas: Record<string, Etapa>;
  alMover: (id: string, etapa: Etapa) => void;
  alRegistrar: () => void;
  alEditar: (v: VentaManual) => void;
  alBorrar: (id: string) => void;
}) {
  const [arrastrando, setArrastrando] = useState<string | null>(null);
  const [sobre, setSobre] = useState<Etapa | null>(null);
  const [abiertas, setAbiertas] = useState<Partial<Record<Etapa, boolean>>>({});
  const clientes = clientesDe(n, ventas, etapas).filter((c) => c.fecha && c.fecha >= mes.inicio && c.fecha <= mes.fin);
  const t = totales(ventas);
  const cerrados = clientes.filter((c) => c.etapa === "cerro");

  return (
    <section id="pipeline">
      <div className="pipe-cabecera">
        <h2 className="sec-titulo">Pipeline de {mes.nombre}</h2>
        <div className="pipe-resumen">
          <span><strong className="num">{clientes.length}</strong> personas</span>
          <span className="pipe-punto" aria-hidden="true">·</span>
          <span><strong className="num">{cerrados.length}</strong> compraron</span>
          <button className="btn btn-primario" onClick={alRegistrar}>
            <Icono nombre="dinero" size={15} /> Registrar venta
          </button>
        </div>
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
              onDragOver={(ev) => { ev.preventDefault(); ev.dataTransfer.dropEffect = "move"; setSobre(e.v); }}
              onDragLeave={() => setSobre((s) => (s === e.v ? null : s))}
              onDrop={(ev) => {
                ev.preventDefault();
                const id = ev.dataTransfer.getData("text/plain") || arrastrando;
                if (id) alMover(id, e.v);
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
                    alMover={alMover}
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

      <p className="base">Si mueves una tarjeta, el cambio queda solo en este navegador: no se escribe en GHL ni en el sheet.</p>

      {t.ventas ? (
        <div className="ventas-mano">
          <div className="ventas-mano-cabecera">
            <h3>
              Cargadas a mano <span className="num">{t.ventas}</span> · {usd(t.usd)}
              {t.sinMonto ? <small> + {t.sinMonto} sin monto</small> : null}
            </h3>
            {t.sinUtm ? <Badge tono="mal">{t.sinUtm} sin UTM</Badge> : <Badge tono="bien">todas con UTM</Badge>}
          </div>
          <div className="tabla-caja">
            <table>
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
                {ventas.map((v) => (
                  <tr key={v.id}>
                    <td>{fechaCorta(v.fecha)}</td>
                    <td>{v.cliente}</td>
                    <td>{v.plan || NADA}</td>
                    <td>
                      {v.utm_source ? (
                        <span>
                          {v.utm_source}
                          {v.utm_medium ? <span className="pipe-tenue"> / {v.utm_medium}</span> : null}
                          {v.utm_campaign ? <span className="pipe-tenue"> · {v.utm_campaign}</span> : null}
                        </span>
                      ) : (
                        <span className="pipe-tenue">sin UTM</span>
                      )}
                    </td>
                    <td className="n">{usd(v.monto_usd)}</td>
                    <td className="pipe-acciones-celda">
                      <button className="btn btn-mini" onClick={() => alEditar(v)}>Editar</button>
                      <button className="btn btn-mini" onClick={() => alBorrar(v.id)}>Quitar</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function Tarjeta({
  c, arrastrando, alEmpezar, alTerminar, alMover,
}: {
  c: Cliente;
  arrastrando: boolean;
  alEmpezar: () => void;
  alTerminar: () => void;
  alMover: (id: string, etapa: Etapa) => void;
}) {
  const montoC = monto(c.monto_usd);
  return (
    <article
      className="pipe-tarjeta"
      draggable
      data-arrastrando={arrastrando}
      data-manual={c.manual}
      onDragStart={(ev) => {
        ev.dataTransfer.setData("text/plain", c.id);
        ev.dataTransfer.effectAllowed = "move";
        alEmpezar();
      }}
      onDragEnd={alTerminar}
    >
      <div className="pipe-tarjeta-nombre">
        {c.nombre}
        {c.manual ? <span className="pipe-mano" title="Cargada a mano">manual</span> : null}
      </div>
      <div className="pipe-tarjeta-meta">
        {c.fecha ? <span>{fechaCorta(c.fecha)}</span> : null}
        {c.origen ? <span className="pipe-origen"><Icono nombre="etiqueta" size={11} /> {c.origen}</span> : null}
        {montoC !== null ? <span className="pipe-monto num">{usd(montoC)}</span> : null}
      </div>
      {c.detalle ? <p className="pipe-detalle">{c.detalle}</p> : null}
      <label className="pipe-mover">
        <span className="pipe-sr">Mover a otra etapa</span>
        <select value={c.etapa} onChange={(ev) => alMover(c.id, ev.target.value as Etapa)}>
          {ETAPAS.map((e) => <option key={e.v} value={e.v}>{e.corto}</option>)}
        </select>
      </label>
    </article>
  );
}

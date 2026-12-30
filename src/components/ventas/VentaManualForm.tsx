import { useMemo, useRef, useState } from "react";
import { Icono } from "../icons";
import { useDialogo } from "../../hooks/useDialogo";
import { claveInstagram, hoy, nuevoId, type VentaManual } from "../../lib/ventas";

const ES = "es-CL";
const FUENTES = ["instagram", "manychat", "anuncio", "email", "referido", "organico", "whatsapp"];
const MEDIOS = ["social", "dm", "video", "email", "bio", "historia"];

const numero = (t: string) => {
  const limpio = t.replace(/[^\d,.-]/g, "").replace(/\.(?=\d{3}\b)/g, "").replace(",", ".");
  const n = Number(limpio);
  return Number.isFinite(n) ? n : null;
};

interface Campos {
  cliente: string; email: string; fecha: string; monto: string; moneda: "USD" | "CLP"; plan: string;
  fuente: string; medio: string; campana: string; contenido: string; pieza: string; notas: string;
}

const camposDe = (v: VentaManual | null): Campos => ({
  cliente: v?.cliente ?? "",
  email: v?.email ?? "",
  fecha: v?.fecha ?? hoy(),
  monto: v ? String(v.monto_clp ?? v.monto_usd ?? "") : "",
  moneda: v?.monto_clp ? "CLP" : "USD",
  plan: v?.plan ?? "",
  fuente: v?.utm_source ?? "",
  medio: v?.utm_medium ?? "",
  campana: v?.utm_campaign ?? "",
  contenido: v?.utm_content ?? "",
  pieza: v?.pieza_url ?? "",
  notas: v?.notas ?? "",
});

/** Formulario de venta cargada a mano. La moneda por defecto es USD (el ticket
 *  de Prime se piensa en dólares); si se escribe en CLP se convierte con el
 *  dólar del mes de la venta, el mismo que usa el resto del tablero.
 *  Se monta al abrirse: el padre no lo deja puesto cerrado. */
export function VentaManualForm({
  inicial, dolar, alCerrar, alGuardar,
}: {
  inicial: VentaManual | null;
  dolar: { mes: string; clp_por_usd: number | null }[];
  alCerrar: () => void;
  alGuardar: (v: VentaManual) => void;
}) {
  const caja = useRef<HTMLDivElement | null>(null);
  const [base] = useState(() => camposDe(inicial));
  const [c, setC] = useState(base);
  const [error, setError] = useState<string | null>(null);
  const [preguntando, setPreguntando] = useState(false);
  const volverA = useRef<HTMLElement | null>(null);
  const sucio = (Object.keys(base) as (keyof Campos)[]).some((k) => c[k] !== base[k]);
  const campo = (k: keyof Campos) => ({
    value: c[k],
    onChange: (ev: { target: { value: string } }) => { const v = ev.target.value; setC((x) => ({ ...x, [k]: v })); },
  });

  const { fecha, moneda } = c;
  const tc = useMemo(() => {
    const delMes = dolar.find((d) => d.mes.slice(0, 7) === fecha.slice(0, 7)) ?? dolar[dolar.length - 1];
    return typeof delMes?.clp_por_usd === "number" ? delMes.clp_por_usd : null;
  }, [dolar, fecha]);

  /** Escape, el fondo, la X y Cancelar: con algo escrito se pregunta antes (NCE-060). */
  const cerrar = () => {
    if (!sucio) return alCerrar();
    if (preguntando) return seguir();
    volverA.current = document.activeElement as HTMLElement | null;
    setPreguntando(true);
  };
  const seguir = () => {
    setPreguntando(false);
    const destino = volverA.current;
    window.requestAnimationFrame(() => (destino?.isConnected && destino !== document.body ? destino : caja.current?.querySelector<HTMLElement>("[data-foco-inicial]"))?.focus());
  };
  useDialogo(caja, cerrar, "pipeline-titulo");

  const monto = numero(c.monto);
  const montoUsd = monto === null ? null : moneda === "USD" ? monto : tc ? Math.round((monto / tc) * 100) / 100 : null;
  const linkPieza = c.pieza.trim();
  const piezaValida = !linkPieza || Boolean(claveInstagram(linkPieza));

  const guardar = () => {
    if (!c.cliente.trim()) return setError("Escribe el nombre del cliente.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return setError("La fecha no es válida.");
    if (c.monto.trim() && monto === null) return setError("El monto no es un número.");
    if (monto !== null && monto < 0) return setError("El monto no puede ser negativo.");
    if (moneda === "CLP" && monto !== null && !tc) return setError("No hay dólar del mes para convertir CLP. Cárgala en USD.");
    if (!piezaValida) return setError("El link de la pieza no parece de Instagram. Déjalo vacío si no lo tienes.");

    alGuardar({
      id: inicial?.id ?? nuevoId(),
      cliente: c.cliente.trim(),
      email: c.email.trim() || null,
      fecha,
      monto_usd: montoUsd,
      monto_clp: monto !== null && moneda === "CLP" ? monto : null,
      plan: c.plan.trim() || null,
      utm_source: c.fuente.trim() || null,
      utm_medium: c.medio.trim() || null,
      utm_campaign: c.campana.trim() || null,
      utm_content: c.contenido.trim() || null,
      pieza_url: linkPieza || null,
      notas: c.notas.trim() || null,
      creado_en: inicial?.creado_en ?? new Date().toISOString(),
    });
  };

  return (
    <div className="vmano-fondo" role="presentation" onMouseDown={(ev) => { if (ev.target === ev.currentTarget) { ev.preventDefault(); cerrar(); } }}>
      <div ref={caja} className="vmano-caja" role="dialog" aria-modal="true" aria-labelledby="vmano-titulo">
        <header className="vmano-cabecera">
          <div>
            <h2 id="vmano-titulo">{inicial ? "Editar venta" : "Registrar una venta"}</h2>
            <p>Para las ventas que no llegan solas al panel: cerradas por DM, por teléfono o fuera de GHL.</p>
          </div>
          <button className="vmano-cerrar" onClick={cerrar} aria-label="Cerrar">
            <Icono nombre="error" size={18} />
          </button>
        </header>

        <div className="vmano-cuerpo">
          <fieldset className="vmano-grupo">
            <legend>La venta</legend>
            <label className="vmano-campo">
              <span>Cliente *</span>
              <input data-foco-inicial {...campo("cliente")} placeholder="Nombre y apellido" />
            </label>
            <label className="vmano-campo">
              <span>Correo</span>
              <input {...campo("email")} placeholder="cliente@correo.com" inputMode="email" />
            </label>
            <label className="vmano-campo">
              <span>Fecha</span>
              <input type="date" max={hoy()} {...campo("fecha")} />
            </label>
            <div className="vmano-campo vmano-monto">
              <span>Monto</span>
              <div className="vmano-monto-fila">
                <input {...campo("monto")} placeholder="997" inputMode="decimal" aria-label="Monto" />
                <select {...campo("moneda")} aria-label="Moneda">
                  <option value="USD">USD</option>
                  <option value="CLP">CLP</option>
                </select>
              </div>
              <small>
                {moneda === "CLP"
                  ? montoUsd !== null ? `≈ US$${montoUsd.toLocaleString(ES)} con el dólar del mes (${tc?.toLocaleString(ES)} CLP)` : `Sin dólar de ${fecha.slice(0, 7)}: no se puede convertir`
                  : "Se puede dejar vacío: la venta existe, el monto queda como deuda."}
              </small>
            </div>
            <label className="vmano-campo">
              <span>Plan o producto</span>
              <input {...campo("plan")} placeholder="Prime Club, mentoría, etc." />
            </label>
          </fieldset>

          <fieldset className="vmano-grupo">
            <legend>De dónde vino</legend>
            <p className="vmano-ayuda vmano-ancho">Si el link tenía UTM, copia aquí sus valores en este orden: source, medium, campaign y content.</p>
            <label className="vmano-campo">
              <span>Fuente</span>
              <input {...campo("fuente")} list="vmano-fuentes" placeholder="instagram" />
              <datalist id="vmano-fuentes">{FUENTES.map((f) => <option key={f} value={f} />)}</datalist>
            </label>
            <label className="vmano-campo">
              <span>Medio</span>
              <input {...campo("medio")} list="vmano-medios" placeholder="dm" />
              <datalist id="vmano-medios">{MEDIOS.map((m) => <option key={m} value={m} />)}</datalist>
            </label>
            <label className="vmano-campo">
              <span>Campaña</span>
              <input {...campo("campana")} placeholder="dm-ads-ago" />
            </label>
            <label className="vmano-campo">
              <span>Anuncio o pieza</span>
              <input {...campo("contenido")} placeholder="reel-testimonio-ricardo" />
            </label>
            <label className={`vmano-campo vmano-ancho ${!piezaValida ? "vmano-error" : ""}`}>
              <span>Link de la publicación o historia</span>
              <input {...campo("pieza")} placeholder="https://www.instagram.com/reel/…" />
              <small>Queda anotado en esta venta. “Qué contenido vendió” no la cuenta: esa lista sale del sheet.</small>
            </label>
            <label className="vmano-campo vmano-ancho">
              <span>Notas</span>
              <textarea {...campo("notas")} rows={2} placeholder="Objeción, seguimiento, contexto" />
            </label>
          </fieldset>
        </div>

        {error ? <p className="login-error" role="alert">{error}</p> : null}

        {preguntando ? (
          <div className="vmano-confirmar" role="group" aria-labelledby="vmano-pregunta">
            <p id="vmano-pregunta" role="alert"><strong>¿Cerrar sin guardar?</strong> Se pierde lo que escribiste.</p>
            <div className="ig-acciones">
              <button className="btn" data-tono="mal" onClick={alCerrar}>Sí, cerrar</button>
              {/* El foco va a la opción segura; al cancelar vuelve a donde estabas. */}
              <button className="btn" autoFocus onClick={seguir}>Seguir escribiendo</button>
            </div>
          </div>
        ) : null}

        <footer className="vmano-pie">
          <span className="vmano-aviso">Se guarda solo en este navegador: el equipo no la ve y no se envía a GHL.</span>
          <button className="btn" onClick={cerrar}>Cancelar</button>
          <button className="btn btn-primario" onClick={guardar}>{inicial ? "Guardar cambios" : "Guardar venta"}</button>
        </footer>
      </div>
    </div>
  );
}

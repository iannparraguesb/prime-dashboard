import { useEffect, useMemo, useRef, useState } from "react";
import { Icono } from "../icons";
import { claveInstagram, hoy, nuevoId, type VentaManual } from "../../lib/ventas";

const ES = "es-CL";
const FUENTES = ["instagram", "manychat", "anuncio", "email", "referido", "organico", "whatsapp"];
const MEDIOS = ["social", "dm", "video", "email", "bio", "historia"];

const numero = (t: string) => {
  const limpio = t.replace(/[^\d,.-]/g, "").replace(/\.(?=\d{3}\b)/g, "").replace(",", ".");
  const n = Number(limpio);
  return Number.isFinite(n) ? n : null;
};

/** Formulario de venta cargada a mano. La moneda por defecto es USD (el ticket
 *  de Prime se piensa en dólares); si se escribe en CLP se convierte con el
 *  dólar del mes de la venta, el mismo que usa el resto del tablero. */
export function VentaManualForm({
  abierto, inicial, dolar, alCerrar, alGuardar,
}: {
  abierto: boolean;
  inicial: VentaManual | null;
  dolar: { mes: string; clp_por_usd: number | null }[];
  alCerrar: () => void;
  alGuardar: (v: VentaManual) => void;
}) {
  const primerCampo = useRef<HTMLInputElement | null>(null);
  const [cliente, setCliente] = useState("");
  const [email, setEmail] = useState("");
  const [fecha, setFecha] = useState(hoy());
  const [montoTxt, setMontoTxt] = useState("");
  const [moneda, setMoneda] = useState<"USD" | "CLP">("USD");
  const [plan, setPlan] = useState("");
  const [fuente, setFuente] = useState("");
  const [medio, setMedio] = useState("");
  const [campana, setCampana] = useState("");
  const [contenido, setContenido] = useState("");
  const [pieza, setPieza] = useState("");
  const [notas, setNotas] = useState("");
  const [error, setError] = useState<string | null>(null);

  const tc = useMemo(() => {
    const delMes = dolar.find((d) => d.mes.slice(0, 7) === fecha.slice(0, 7)) ?? dolar[dolar.length - 1];
    return typeof delMes?.clp_por_usd === "number" ? delMes.clp_por_usd : null;
  }, [dolar, fecha]);

  useEffect(() => {
    if (!abierto) return;
    setCliente(inicial?.cliente ?? "");
    setEmail(inicial?.email ?? "");
    setFecha(inicial?.fecha ?? hoy());
    setMontoTxt(
      inicial ? String(inicial.monto_clp ?? inicial.monto_usd ?? "") : "",
    );
    setMoneda(inicial?.monto_clp ? "CLP" : "USD");
    setPlan(inicial?.plan ?? "");
    setFuente(inicial?.utm_source ?? "");
    setMedio(inicial?.utm_medium ?? "");
    setCampana(inicial?.utm_campaign ?? "");
    setContenido(inicial?.utm_content ?? "");
    setPieza(inicial?.pieza_url ?? "");
    setNotas(inicial?.notas ?? "");
    setError(null);
    const t = window.setTimeout(() => primerCampo.current?.focus(), 30);
    return () => window.clearTimeout(t);
  }, [abierto, inicial]);

  useEffect(() => {
    if (!abierto) return;
    const esc = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") alCerrar();
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [abierto, alCerrar]);

  if (!abierto) return null;

  const monto = numero(montoTxt);
  const montoUsd = monto === null ? null : moneda === "USD" ? monto : tc ? Math.round((monto / tc) * 100) / 100 : null;
  const linkPieza = pieza.trim();
  const piezaValida = !linkPieza || Boolean(claveInstagram(linkPieza));

  const guardar = () => {
    if (!cliente.trim()) return setError("Escribe el nombre del cliente.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return setError("La fecha no es válida.");
    if (montoTxt.trim() && monto === null) return setError("El monto no es un número.");
    if (monto !== null && monto < 0) return setError("El monto no puede ser negativo.");
    if (moneda === "CLP" && monto !== null && !tc) return setError("No hay dólar del mes para convertir CLP. Cárgala en USD.");
    if (!piezaValida) return setError("El link de la pieza no parece de Instagram. Déjalo vacío si no lo tienes.");

    alGuardar({
      id: inicial?.id ?? nuevoId(),
      cliente: cliente.trim(),
      email: email.trim() || null,
      fecha,
      monto_usd: montoUsd,
      monto_clp: monto !== null && moneda === "CLP" ? monto : null,
      plan: plan.trim() || null,
      utm_source: fuente.trim() || null,
      utm_medium: medio.trim() || null,
      utm_campaign: campana.trim() || null,
      utm_content: contenido.trim() || null,
      pieza_url: linkPieza || null,
      notas: notas.trim() || null,
      creado_en: inicial?.creado_en ?? new Date().toISOString(),
    });
  };

  return (
    <div className="vmano-fondo" role="presentation" onMouseDown={(ev) => { if (ev.target === ev.currentTarget) alCerrar(); }}>
      <div className="vmano-caja" role="dialog" aria-modal="true" aria-labelledby="vmano-titulo">
        <header className="vmano-cabecera">
          <div>
            <h2 id="vmano-titulo">{inicial ? "Editar venta" : "Registrar una venta"}</h2>
            <p>Para las ventas que no llegan solas al panel: cerradas por DM, por teléfono o fuera de GHL.</p>
          </div>
          <button className="vmano-cerrar" onClick={alCerrar} aria-label="Cerrar">
            <Icono nombre="error" size={18} />
          </button>
        </header>

        <div className="vmano-cuerpo">
          <fieldset className="vmano-grupo">
            <legend>La venta</legend>
            <label className="vmano-campo">
              <span>Cliente *</span>
              <input ref={primerCampo} value={cliente} onChange={(e) => setCliente(e.target.value)} placeholder="Nombre y apellido" />
            </label>
            <label className="vmano-campo">
              <span>Correo</span>
              <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="cliente@correo.com" inputMode="email" />
            </label>
            <label className="vmano-campo">
              <span>Fecha</span>
              <input type="date" value={fecha} max={hoy()} onChange={(e) => setFecha(e.target.value)} />
            </label>
            <div className="vmano-campo vmano-monto">
              <span>Monto</span>
              <div className="vmano-monto-fila">
                <input value={montoTxt} onChange={(e) => setMontoTxt(e.target.value)} placeholder="997" inputMode="decimal" aria-label="Monto" />
                <select value={moneda} onChange={(e) => setMoneda(e.target.value as "USD" | "CLP")} aria-label="Moneda">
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
              <input value={plan} onChange={(e) => setPlan(e.target.value)} placeholder="Prime Club, mentoría, etc." />
            </label>
          </fieldset>

          <fieldset className="vmano-grupo">
            <legend>De dónde vino</legend>
            <p className="vmano-ayuda vmano-ancho">Si el link tenía UTM, copia aquí sus valores en este orden: source, medium, campaign y content.</p>
            <label className="vmano-campo">
              <span>Fuente</span>
              <input value={fuente} onChange={(e) => setFuente(e.target.value)} list="vmano-fuentes" placeholder="instagram" />
              <datalist id="vmano-fuentes">{FUENTES.map((f) => <option key={f} value={f} />)}</datalist>
            </label>
            <label className="vmano-campo">
              <span>Medio</span>
              <input value={medio} onChange={(e) => setMedio(e.target.value)} list="vmano-medios" placeholder="dm" />
              <datalist id="vmano-medios">{MEDIOS.map((m) => <option key={m} value={m} />)}</datalist>
            </label>
            <label className="vmano-campo">
              <span>Campaña</span>
              <input value={campana} onChange={(e) => setCampana(e.target.value)} placeholder="dm-ads-ago" />
            </label>
            <label className="vmano-campo">
              <span>Anuncio o pieza</span>
              <input value={contenido} onChange={(e) => setContenido(e.target.value)} placeholder="reel-testimonio-ricardo" />
            </label>
            <label className={`vmano-campo vmano-ancho ${!piezaValida ? "vmano-error" : ""}`}>
              <span>Link de la publicación o historia</span>
              <input value={pieza} onChange={(e) => setPieza(e.target.value)} placeholder="https://www.instagram.com/reel/…" />
              <small>Con esto la venta entra a "Qué contenido vendió" y se puede replicar.</small>
            </label>
            <label className="vmano-campo vmano-ancho">
              <span>Notas</span>
              <textarea value={notas} onChange={(e) => setNotas(e.target.value)} rows={2} placeholder="Objeción, seguimiento, contexto" />
            </label>
          </fieldset>
        </div>

        {error ? <p className="login-error" role="alert">{error}</p> : null}

        <footer className="vmano-pie">
          <span className="vmano-aviso">Se guarda solo en este navegador: el equipo no la ve y no se envía a GHL.</span>
          <button className="btn" onClick={alCerrar}>Cancelar</button>
          <button className="btn btn-primario" onClick={guardar}>{inicial ? "Guardar cambios" : "Guardar venta"}</button>
        </footer>
      </div>
    </div>
  );
}

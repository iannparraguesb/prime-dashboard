import { useEffect, useRef, useState } from "react";
import { horaCorta } from "../ui";
import { Icono } from "../icons";
import { antiguedad, frescuraDe } from "../../lib/ventas";
import { TIEMPOS } from "../../lib/tiempos";
import type { Negocio as DatosNegocio } from "../../tipos";

const MES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const diaMes = (iso: string) => `${Number(iso.slice(8, 10))} ${MES[Number(iso.slice(5, 7)) - 1]}`;

/** Cuándo se cargó cada fuente de la pestaña, por separado. Si una se atrasa se nombra
 *  y se dice qué puede faltar: el resto de las cifras no lo delata. */
export function Frescura({ cobertura, comprobado, recargar }: {
  cobertura: DatosNegocio["cobertura"];
  /** Última vez que se comprobó que esto es lo más nuevo. No es "cuándo cambió": una respuesta
   *  igual a la anterior también comprueba, y si la fuente sigue vieja, la atrasada es ella. */
  comprobado: Date | null;
  recargar: () => void;
}) {
  const [ahora, setAhora] = useState(() => Date.now());
  // La edad sigue corriendo con la pestaña abierta: "hace 5 min" no puede quedar fijo por horas.
  useEffect(() => {
    const t = window.setInterval(() => setAhora(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);
  const visto = comprobado?.getTime() ?? ahora;
  const momento = Math.max(ahora, visto);

  // El atraso se juzga a la hora de la última comprobación: si la que envejeció es esta pantalla
  // (sin conexión, o la pestaña estuvo oculta), no se culpa a la fuente.
  const fuentes = frescuraDe(cobertura, visto);
  const atrasadas = fuentes.filter((f) => f.estado === "atrasada");
  const sinCarga = fuentes.filter((f) => f.estado === "sin_carga");
  const pantallaVieja = !atrasadas.length && frescuraDe(cobertura, momento).some((f) => f.estado === "atrasada");

  // "Traer lo último" desaparece cuando funciona: el foco sigue en la sección, no en <body> (NCE-063).
  const seccion = useRef<HTMLElement>(null);
  const pedido = useRef(false);
  useEffect(() => {
    if (pantallaVieja || !pedido.current) return;
    pedido.current = false;
    if (document.activeElement === document.body) seccion.current?.focus({ preventScroll: true });
  }, [pantallaVieja]);

  return (
    <section ref={seccion} tabIndex={-1} className="neg-frescura" aria-label="Última carga de cada fuente">
      <ul>
        {fuentes.map((f) => (
          <li key={f.fuente} data-estado={f.estado}>
            {f.estado === "al_dia" ? <i className="neg-frescura-punto" aria-hidden="true" /> : <Icono nombre="aviso" size={14} />}
            <span className="neg-frescura-nombre">{f.nombre}</span>
            {f.cargado_en ? (
              <span className="neg-frescura-dato">
                {f.estado === "atrasada" ? <strong>Atrasado, </strong> : null}
                <time dateTime={f.cargado_en} title={`Cargado el ${horaCorta(f.cargado_en)}`}>{antiguedad(f.cargado_en, momento)}</time>
                {f.fuente === "meta" && f.hasta ? <>, gasto hasta el {diaMes(f.hasta)}</> : null}
              </span>
            ) : (
              <span className="neg-frescura-dato"><strong>Sin cargar</strong></span>
            )}
          </li>
        ))}
      </ul>
      {atrasadas.length || sinCarga.length ? (
        <div className="neg-frescura-aviso">
          {atrasadas.map((f) => (
            <p key={f.fuente}>
              <strong>{f.nombre}:</strong> la última carga fue {antiguedad(f.cargado_en!, momento)}. Lo que cambió después no está aquí: pueden faltar {f.trae}.
            </p>
          ))}
          {sinCarga.map((f) => (
            <p key={f.fuente}><strong>{f.nombre}:</strong> todavía no se carga. Aquí faltan {f.trae}.</p>
          ))}
          <p>{atrasadas.length ? "Es más de lo que suele tardar: avísale" : "Si sigue igual más tarde, avísale"} a quien mantiene el panel. Lo que edites en la fuente no se pierde.</p>
        </div>
      ) : pantallaVieja ? (
        <div className="neg-frescura-aviso">
          <p>Esta pantalla lleva un rato abierta y puede haber datos más nuevos.</p>
          <button className="btn btn-mini" onClick={() => { pedido.current = true; recargar(); }}>Traer lo último</button>
        </div>
      ) : (
        <p className="neg-frescura-nota">{TIEMPOS.ventas}</p>
      )}
    </section>
  );
}

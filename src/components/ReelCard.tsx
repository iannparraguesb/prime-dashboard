import { useState } from "react";
import { Icono, type NombreIcono } from "./icons";
import { Badge, compacto, fechaCorta, mult, NOMBRE_FORMATO, num, pct } from "./ui";
import type { Pieza } from "../tipos";
import type { CriterioOrden } from "./FilterBar";

/** Las miniaturas de la API son URLs firmadas que pueden caducar. La imagen
 *  necesita SU PROPIO estado: una imagen rota se ve peor que un marcador de
 *  posicion honesto. */
function Miniatura({ src, alt }: { src: string | null; alt: string }) {
  const [estado, setEstado] = useState<"cargando" | "ok" | "caida">(src ? "cargando" : "caida");
  return (
    <>
      {src && estado !== "caida" ? (
        <img
          src={src}
          alt={alt}
          loading="lazy"
          decoding="async"
          onLoad={() => setEstado("ok")}
          onError={() => setEstado("caida")}
          style={{ opacity: estado === "ok" ? 1 : 0, transition: "opacity 200ms" }}
        />
      ) : null}
      {estado === "cargando" ? <div className="esq" style={{ position: "absolute", inset: 0 }} /> : null}
      {estado === "caida" ? (
        <div className="pieza-caida">
          <Icono nombre="imagen" size={18} />
          <span>Miniatura caducada</span>
        </div>
      ) : null}
    </>
  );
}

/** La metrica destacada cambia segun POR QUE se esta ordenando. Si ordeno por
 *  guardado quiero ver el guardado grande; mostrar siempre lo mismo obliga a
 *  leer la letra chica para verificar el orden. */
function destacado(p: Pieza, orden: CriterioOrden): { valor: string; etiqueta: string } {
  switch (orden) {
    case "guardado_pct":
      return { valor: pct(p.guardado_pct), etiqueta: "guardado / alcance" };
    case "compartido_pct":
      return { valor: pct(p.compartido_pct), etiqueta: "compartido / alcance" };
    case "multiplicador":
      return { valor: mult(p.multiplicador), etiqueta: `vs. mediana ${NOMBRE_FORMATO[p.formato ?? ""] ?? "formato"}` };
    case "alcance":
      return { valor: compacto(p.alcance), etiqueta: "de alcance" };
    case "comentarios":
      return { valor: compacto(p.comentarios), etiqueta: "comentarios" };
    case "fecha":
    default:
      return { valor: compacto(p.vistas ?? p.alcance), etiqueta: p.vistas === null ? "de alcance" : "vistas" };
  }
}

/** Icono, numero y nombre. En pantallas angostas el nombre queda solo para el
 *  lector de pantalla; antes se abreviaba ("comp.", "com.") y no se entendia. */
function Metrica({ icono, valor, nombre }: { icono: NombreIcono; valor: Pieza["guardados"]; nombre: string }) {
  return (
    <span title={nombre}>
      <Icono nombre={icono} size={12} /> {compacto(valor)} <span className="met-nom">{nombre}</span>
    </span>
  );
}

export function ReelCard({
  pieza,
  orden,
  rango,
  pocaMuestra = false,
}: {
  pieza: Pieza;
  orden: CriterioOrden;
  /** Alcance bajo el piso: se ve igual, pero la tarjeta lo dice. */
  pocaMuestra?: boolean;
  /** Posicion en el ranking filtrado. Se pinta grande sobre la miniatura: la
   *  posicion se percibe sin leer, y de paso ancla la identidad visual. */
  rango?: number;
}) {
  const d = destacado(pieza, orden);
  const m = pieza.multiplicador;
  const tono = m === null ? undefined : m >= 1.5 ? "oro" : m < 0.6 ? "mal" : undefined;

  const podio = rango !== undefined && rango <= 3;

  return (
    <article className="pieza" data-podio={podio || undefined}>
      <div className="pieza-img">
        <div className="pieza-esquina" data-lado="izq">
          {/* Con poca muestra el multiplicador es ruido: no se destaca. */}
          {m !== null && !pocaMuestra ? (
            <Badge tono={tono}>{mult(m)}<span className="sr-only"> veces lo que se guarda normalmente este formato</span></Badge>
          ) : null}
          <Badge>{NOMBRE_FORMATO[pieza.formato ?? ""] ?? pieza.formato ?? "Post"}</Badge>
        </div>
        <div className="pieza-esquina" data-lado="der">
          {fechaCorta(pieza.fecha)}
        </div>
        <Miniatura src={pieza.thumb} alt={pieza.primera_linea || "Publicación sin texto"} />
        {rango !== undefined ? (
          <span className="pieza-rango" data-podio={podio || undefined} aria-hidden="true">
            {rango}
          </span>
        ) : null}
      </div>

      <div className="pieza-cuerpo">
        <div className="pieza-grande num">
          {d.valor}
          <small>{d.etiqueta}</small>
        </div>

        <div className="pieza-mets">
          <Metrica icono="guardado" valor={pieza.guardados} nombre={pieza.guardados === 1 ? "guardado" : "guardados"} />
          <Metrica icono="compartido" valor={pieza.compartidos} nombre={pieza.compartidos === 1 ? "compartido" : "compartidos"} />
          <Metrica icono="like" valor={pieza.likes} nombre="me gusta" />
          <Metrica icono="comentario" valor={pieza.comentarios} nombre={pieza.comentarios === 1 ? "comentario" : "comentarios"} />
        </div>

        <p className="pieza-nota">
          {pieza.alcance === null ? "Alcance no medido" : `${compacto(pieza.alcance)} de alcance`}
          {pocaMuestra ? " · poca muestra para comparar" : ""}
        </p>

        {pieza.primera_linea ? <p className="pieza-txt">{pieza.primera_linea}</p> : null}

        {pieza.pilares.length ? (
          <div className="pieza-pilares">
            {pieza.pilares.map((x) => (
              <Badge key={x}>{x}</Badge>
            ))}
          </div>
        ) : null}

        {pieza.metricas_faltantes.length ? (
          <p className="pieza-nota" title={pieza.metricas_faltantes.join(", ")}>
            <Icono nombre="aviso" size={11} /> {num(pieza.metricas_faltantes.length)}{" "}
            {pieza.metricas_faltantes.length === 1 ? "métrica sin medir" : "métricas sin medir"}
          </p>
        ) : null}

        {pieza.permalink ? (
          <a className="pieza-cta" href={pieza.permalink} target="_blank" rel="noreferrer">
            Ver en Instagram <Icono nombre="externo" size={12} />
          </a>
        ) : null}
      </div>
    </article>
  );
}

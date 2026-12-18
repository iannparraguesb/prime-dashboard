import { useId, useMemo, useState, type KeyboardEvent, type PointerEvent } from "react";
import { useAncho } from "../hooks/useAncho";
import { masCercano, trazado, type PuntoSerie } from "../lib/trazado";
import { NADA } from "./ui";
import "./tendencia.css";

/* ==========================================================================
   Tendencia: una serie en el tiempo (linea + area + punto final con halo).
   El eje X va por fecha real; un null corta la linea; con menos de 2 puntos se
   explica que falta, en vez de dibujar algo enganoso. La logica de trazado esta
   en src/lib/trazado.ts (pura y probada).

   Movimiento: el estado base del CSS es el final (linea visible). La animacion
   va DESDE el oculto. Con movimiento reducido, theme.css pone `animation: none`
   y queda el estado base: nunca un grafico invisible.
   ========================================================================== */

const ZONA = "America/Santiago";
const MS_DIA = 86_400_000;

/** "5 dic" para el eje. Las fechas sin hora vienen ancladas al mediodia UTC. */
const diaMes = (t: number) => new Date(t).toLocaleDateString("es-CL", { day: "numeric", month: "short", timeZone: ZONA });

/** Fecha del tooltip y del aria-label: con hora solo si el dato la trae. */
function fechaLarga(fecha: string, t: number) {
  const conHora = fecha.length > 10;
  return new Date(t).toLocaleString("es-CL", {
    day: "numeric",
    month: "short",
    year: "numeric",
    ...(conHora ? { hour: "2-digit", minute: "2-digit" } : {}),
    timeZone: ZONA,
  });
}

export interface PropsTendencia {
  puntos: PuntoSerie[];
  /** Como se escribe un valor ("1.234", "4,2%"). */
  formato: (v: number) => string;
  /** Que mide la serie. Encabeza el aria-label ("Seguidores: de … a …"). */
  etiqueta: string;
  alto?: number;
  /** Meta o mediana: linea punteada. Entra en el dominio Y. */
  referencia?: { valor: number; texto: string } | null;
  /** Sparkline: sin ejes, sin tooltip ni foco. */
  compacta?: boolean;
  /** Ancho fijo en px. Sin el, se mide el contenedor (minimo 160 px, para columnas laterales). */
  ancho?: number;
  /** Solo en compacta: el padre ya muestra el valor en texto, asi que el grafico se oculta al lector de pantalla. */
  decorativa?: boolean;
  /** Texto del vacio. Por defecto explica que faltan mediciones. */
  textoVacio?: string;
}

export function Tendencia({
  puntos,
  formato,
  etiqueta,
  alto = 160,
  referencia = null,
  compacta = false,
  ancho,
  decorativa = false,
  textoVacio = "Hacen falta al menos dos mediciones para dibujar la tendencia.",
}: PropsTendencia) {
  // Empieza angosto y con minimo bajo: en la columna lateral (~250 px utiles) un
  // minimo de 280 desbordaba la tarjeta y cortaba el foco y el tooltip.
  const [ref, medido] = useAncho<HTMLDivElement>(240, 160);
  const W = ancho ?? medido;
  const id = `tendencia-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const [activo, setActivo] = useState<number | null>(null);

  const refValor = referencia?.valor ?? null;
  const tz = useMemo(() => {
    // El eje X pide una marca cada ~120 px, entre 2 y 5.
    const ticks = Math.max(2, Math.min(5, Math.floor(W / 120)));
    const margen = compacta ? { izq: 4, der: 8, arr: 6, aba: 6 } : { izq: 8, der: 16, arr: 12, aba: 26 };
    return trazado(puntos, W, alto, { referencia: refValor, margen, ticks });
  }, [puntos, W, alto, refValor, compacta]);

  // El contenedor medido es siempre el mismo nodo: useAncho observa el elemento
  // del primer montaje, asi que cambiar de vacio a grafico no puede reemplazarlo.
  const estilo = ancho ? { width: ancho } : undefined;

  if (tz.vacio) {
    return (
      <div ref={ref} className="tendencia" data-compacta={compacta || undefined} style={estilo}>
        {compacta ? (
          <span className="tendencia-vacia-mini" aria-hidden={decorativa || undefined} title={textoVacio} style={{ height: alto }}>
            {NADA}
            {decorativa ? null : <span className="sr-only">{`${etiqueta}: ${textoVacio}`}</span>}
          </span>
        ) : (
          <div className="tendencia-vacia" role="note" style={{ minHeight: alto }}>
            <strong aria-hidden="true">{NADA}</strong>
            <p>
              <span className="sr-only">{etiqueta}: </span>
              {textoVacio}
              {tz.min !== null ? ` Por ahora hay una sola: ${formato(tz.min)}.` : ""}
            </p>
          </div>
        )}
      </div>
    );
  }

  const primero = tz.primero!;
  const ultimo = tz.ultimo!;
  const min = tz.min!;
  const max = tz.max!;
  const resumen =
    `${etiqueta}: de ${formato(primero.valor)} el ${fechaLarga(primero.fecha, primero.t)} ` +
    `a ${formato(ultimo.valor)} el ${fechaLarga(ultimo.fecha, ultimo.t)}. ` +
    `Mínimo ${formato(min)}, máximo ${formato(max)}.` +
    (referencia ? ` ${referencia.texto}: ${formato(referencia.valor)}.` : "");

  // Etiquetas del eje: sin repetir el mismo dia (un rango corto daria "5 dic" tres veces).
  const vistos = new Set<string>();
  const ticks = tz.ticksX
    .map((k) => ({ ...k, texto: diaMes(k.t) }))
    .filter((k) => (vistos.has(k.texto) ? false : (vistos.add(k.texto), true)));
  const unDia = ultimo.t - primero.t < MS_DIA;

  const sel = activo === null ? null : tz.puntos[activo] ?? null;
  const mover = (e: PointerEvent<SVGSVGElement>) => {
    const caja = e.currentTarget.getBoundingClientRect();
    setActivo(masCercano(tz.puntos, e.clientX - caja.left));
  };
  const teclado = (e: KeyboardEvent<SVGSVGElement>) => {
    const ultimoK = tz.puntos.length - 1;
    const k = activo ?? ultimoK;
    const siguiente =
      e.key === "ArrowLeft" ? Math.max(0, k - 1)
      : e.key === "ArrowRight" ? Math.min(ultimoK, k + 1)
      : e.key === "Home" ? 0
      : e.key === "End" ? ultimoK
      : e.key === "Escape" ? null
      : undefined;
    if (siguiente === undefined) return;
    e.preventDefault();
    setActivo(siguiente);
  };

  const interactiva = !compacta;
  const oculta = compacta && decorativa;

  return (
    <div ref={ref} className="tendencia" data-compacta={compacta || undefined} style={estilo}>
      <svg
        width={W}
        height={alto}
        className="tendencia-svg"
        role={oculta ? undefined : "img"}
        aria-label={oculta ? undefined : resumen}
        aria-describedby={interactiva ? `${id}-pista` : undefined}
        aria-hidden={oculta || undefined}
        tabIndex={interactiva ? 0 : undefined}
        onPointerMove={interactiva ? mover : undefined}
        onPointerDown={interactiva ? mover : undefined}
        onPointerLeave={interactiva ? (e) => e.pointerType === "mouse" && setActivo(null) : undefined}
        onBlur={interactiva ? () => setActivo(null) : undefined}
        onKeyDown={interactiva ? teclado : undefined}
      >
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" className="tendencia-stop-a" />
            <stop offset="1" className="tendencia-stop-b" />
          </linearGradient>
        </defs>

        {!compacta ? (
          <g aria-hidden="true">
            <line className="tendencia-piso" x1={tz.margen.izq} x2={W - tz.margen.der} y1={tz.yPiso} y2={tz.yPiso} />
            {ticks.map((k, i) => (
              <text
                key={k.t}
                className="tendencia-eje"
                x={k.x}
                y={alto - 8}
                textAnchor={i === 0 ? "start" : i === ticks.length - 1 && ticks.length > 1 ? "end" : "middle"}
              >
                {unDia ? fechaLarga(primero.fecha, k.t) : k.texto}
              </text>
            ))}
          </g>
        ) : null}

        {referencia && tz.yReferencia !== null ? (
          <g aria-hidden="true">
            <line className="tendencia-ref" x1={tz.margen.izq} x2={W - tz.margen.der} y1={tz.yReferencia} y2={tz.yReferencia} />
            {!compacta ? (
              <text className="tendencia-eje" x={W - tz.margen.der} y={tz.yReferencia - 5} textAnchor="end">
                {referencia.texto} · {formato(referencia.valor)}
              </text>
            ) : null}
          </g>
        ) : null}

        <g aria-hidden="true">
          {tz.areas.map((d, i) => (
            <path key={`a${i}-${d.length}`} className="tendencia-area" d={d} fill={`url(#${id})`} />
          ))}
          {tz.segmentos.map((d, i) => (
            <path key={`l${i}-${d.length}`} className="tendencia-linea" d={d} pathLength={1} />
          ))}
          {tz.aislados.map((p) => (
            <circle key={p.t} className="tendencia-punto" cx={p.x} cy={p.y} r={2.5} />
          ))}
          <circle className="tendencia-halo" cx={ultimo.x} cy={ultimo.y} r={compacta ? 6 : 8} />
          <circle className="tendencia-final" cx={ultimo.x} cy={ultimo.y} r={compacta ? 3 : 4} />
          {sel ? (
            <>
              <line className="tendencia-guia" x1={sel.x} x2={sel.x} y1={tz.margen.arr} y2={tz.yPiso} />
              <circle className="tendencia-final" cx={sel.x} cy={sel.y} r={4} />
            </>
          ) : null}
        </g>
      </svg>

      {sel && interactiva ? (
        <div className="tendencia-tip" style={{ left: Math.min(Math.max(sel.x, 80), W - 80) }} aria-hidden="true">
          <b>{fechaLarga(sel.fecha, sel.t)}</b>
          <span>{formato(sel.valor)}</span>
        </div>
      ) : null}
      {interactiva ? <span id={`${id}-pista`} className="sr-only">Usa las flechas izquierda y derecha para recorrer las mediciones.</span> : null}
      {/* Region ya montada (NCE-063): con las flechas, el lector anuncia el punto elegido. */}
      {interactiva ? (
        <p className="sr-only" aria-live="polite">
          {sel ? `${fechaLarga(sel.fecha, sel.t)}: ${formato(sel.valor)}` : ""}
        </p>
      ) : null}
    </div>
  );
}

/** Sparkline: Tendencia compacta, sin ejes. Por defecto es decorativa (aria-hidden):
 *  usala al lado de un valor que ya esta en texto. Si va sola, pasa `decorativa={false}`. */
export function Sparkline({
  ancho = 120,
  alto = 32,
  decorativa = true,
  ...resto
}: Omit<PropsTendencia, "compacta">) {
  return <Tendencia {...resto} ancho={ancho} alto={alto} decorativa={decorativa} compacta />;
}

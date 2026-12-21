/* ==========================================================================
   Trazado de una serie en el tiempo. Funcion pura: recibe puntos y medidas en
   pixeles y devuelve lo que el SVG tiene que dibujar. Sin React, para poder
   probarla sin navegador (pruebas/tendencia.test.mjs).

   Reglas que no se negocian:
   - El eje X va por FECHA REAL, no por indice. Los snapshots llegan con huecos
     (la sincronizacion corre cada 8,2 h de mediana, sin frecuencia garantizada):
     dibujarlos equiespaciados mentiria sobre el ritmo del cambio.
   - Un valor null corta la linea. Nunca se dibuja como 0.
   - Con menos de 2 puntos con valor no hay tendencia: `vacio = true`.
   - La referencia (meta o mediana), si viene, entra en el dominio Y para que la
     linea punteada nunca quede fuera del grafico.
   ========================================================================== */

export interface PuntoSerie {
  /** "AAAA-MM-DD" o un instante ISO. Una fecha sin hora se ancla al mediodia UTC. */
  fecha: string;
  valor: number | null;
}

export interface Margen {
  izq: number;
  der: number;
  arr: number;
  aba: number;
}

export interface OpcionesTrazado {
  /** Meta o mediana. Entra en el dominio Y. */
  referencia?: number | null;
  margen?: Partial<Margen>;
  /** Cuantas marcas de fecha en el eje X (minimo 2). */
  ticks?: number;
}

export interface PuntoTrazado {
  x: number;
  y: number;
  valor: number;
  fecha: string;
  /** Milisegundos desde epoch: para ordenar y para formatear la fecha. */
  t: number;
}

export interface Trazado {
  vacio: boolean;
  /** Un `d` por tramo continuo (los null cortan). Tramos de un solo punto no van aqui: ver `aislados`. */
  segmentos: string[];
  /** Un `d` cerrado contra el piso por cada tramo de 2 o mas puntos. */
  areas: string[];
  /** Puntos sin vecinos con valor: una linea de largo cero no se ve, asi que se dibujan como punto. */
  aislados: PuntoTrazado[];
  /** Todos los puntos con valor, en orden de fecha (para el tooltip). */
  puntos: PuntoTrazado[];
  primero: PuntoTrazado | null;
  ultimo: PuntoTrazado | null;
  /** Minimo y maximo de los DATOS (sin la referencia ni el relleno). */
  min: number | null;
  max: number | null;
  /** Dominio Y dibujado: datos + referencia, con aire arriba y abajo. */
  dominio: [number, number] | null;
  /** Marcas del eje X, repartidas por tiempo entre la primera y la ultima fecha. */
  ticksX: { x: number; t: number }[];
  /** Posicion Y de la referencia, si vino. */
  yReferencia: number | null;
  /** Linea del piso (para cerrar el area). */
  yPiso: number;
  margen: Margen;
}

const MARGEN_BASE: Margen = { izq: 4, der: 4, arr: 4, aba: 4 };

/** Fecha a milisegundos. NaN si no se puede leer. */
export function tiempoDe(fecha: string): number {
  if (/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return Date.parse(`${fecha}T12:00:00Z`);
  return Date.parse(fecha);
}

const r1 = (v: number) => Math.round(v * 10) / 10;

export function trazado(
  puntos: PuntoSerie[],
  ancho: number,
  alto: number,
  opciones: OpcionesTrazado = {},
): Trazado {
  const margen: Margen = { ...MARGEN_BASE, ...opciones.margen };
  const yPiso = alto - margen.aba;
  const referencia =
    typeof opciones.referencia === "number" && Number.isFinite(opciones.referencia) ? opciones.referencia : null;

  // Fechas ilegibles se descartan; el resto se ordena por tiempo real.
  const serie = puntos
    .map((p) => ({ fecha: p.fecha, t: tiempoDe(p.fecha), valor: typeof p.valor === "number" && Number.isFinite(p.valor) ? p.valor : null }))
    .filter((p) => Number.isFinite(p.t))
    .sort((a, b) => a.t - b.t);

  const conValor = serie.filter((p): p is typeof p & { valor: number } => p.valor !== null);
  const base: Trazado = {
    vacio: true,
    segmentos: [],
    areas: [],
    aislados: [],
    puntos: [],
    primero: null,
    ultimo: null,
    min: null,
    max: null,
    dominio: null,
    ticksX: [],
    yReferencia: null,
    yPiso,
    margen,
  };
  if (conValor.length < 2) {
    if (conValor.length === 1) base.min = base.max = conValor[0].valor;
    return base;
  }

  const valores = conValor.map((p) => p.valor);
  const min = Math.min(...valores);
  const max = Math.max(...valores);
  let bajo = referencia === null ? min : Math.min(min, referencia);
  let alto_ = referencia === null ? max : Math.max(max, referencia);
  if (alto_ === bajo) {
    // Serie plana: sin esto se divide por cero. El aire es relativo al valor
    // (o 1 si el valor es 0) para que la linea quede al medio.
    const aire = Math.abs(bajo) * 0.05 || 1;
    bajo -= aire;
    alto_ += aire;
  } else {
    const aire = (alto_ - bajo) * 0.1;
    bajo -= aire;
    alto_ += aire;
  }

  // El dominio X cubre todas las fechas legibles, tambien las de valor null:
  // un hueco al final se ve como hueco, no se estira la linea.
  const t0 = serie[0].t;
  const t1 = serie[serie.length - 1].t;
  const anchoUtil = Math.max(0, ancho - margen.izq - margen.der);
  const altoUtil = Math.max(0, yPiso - margen.arr);
  const xDe = (t: number) => (t1 === t0 ? margen.izq + anchoUtil / 2 : margen.izq + ((t - t0) / (t1 - t0)) * anchoUtil);
  const yDe = (v: number) => margen.arr + (1 - (v - bajo) / (alto_ - bajo)) * altoUtil;

  // Tramos continuos: un null cierra el tramo actual.
  const tramos: PuntoTrazado[][] = [];
  let actual: PuntoTrazado[] = [];
  for (const p of serie) {
    if (p.valor === null) {
      if (actual.length) tramos.push(actual);
      actual = [];
      continue;
    }
    actual.push({ x: r1(xDe(p.t)), y: r1(yDe(p.valor)), valor: p.valor, fecha: p.fecha, t: p.t });
  }
  if (actual.length) tramos.push(actual);

  const segmentos: string[] = [];
  const areas: string[] = [];
  const aislados: PuntoTrazado[] = [];
  for (const tramo of tramos) {
    if (tramo.length === 1) {
      aislados.push(tramo[0]);
      continue;
    }
    const d = tramo.map((p, k) => `${k ? "L" : "M"}${p.x},${p.y}`).join(" ");
    segmentos.push(d);
    areas.push(`${d} L${tramo[tramo.length - 1].x},${r1(yPiso)} L${tramo[0].x},${r1(yPiso)} Z`);
  }

  const todos = tramos.flat();
  const n = Math.max(2, Math.floor(opciones.ticks ?? 4));
  const ticksX =
    t1 === t0
      ? [{ x: r1(xDe(t0)), t: t0 }]
      : Array.from({ length: n }, (_, k) => {
          const t = t0 + ((t1 - t0) * k) / (n - 1);
          return { x: r1(xDe(t)), t };
        });

  return {
    vacio: false,
    segmentos,
    areas,
    aislados,
    puntos: todos,
    primero: todos[0],
    ultimo: todos[todos.length - 1],
    min,
    max,
    dominio: [bajo, alto_],
    ticksX,
    yReferencia: referencia === null ? null : r1(yDe(referencia)),
    yPiso,
    margen,
  };
}

/** Indice del punto mas cercano en X (para el tooltip). -1 si no hay puntos. */
export function masCercano(puntos: { x: number }[], x: number): number {
  let mejor = -1;
  let dist = Infinity;
  puntos.forEach((p, k) => {
    const d = Math.abs(p.x - x);
    if (d < dist) {
      dist = d;
      mejor = k;
    }
  });
  return mejor;
}

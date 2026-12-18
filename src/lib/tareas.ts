/** "Para hacer hoy": hasta 3 tareas que salen de reglas sobre los datos que el
 *  panel ya tiene. Una sola funcion pura para que las reglas, sus umbrales y sus
 *  textos vivan en un lugar (NCE-061) y se puedan probar.
 *
 *  Reglas de honestidad:
 *  - Si los datos estan viejos, eso va primero y no se calcula "dias sin publicar":
 *    con datos congelados, "llevas 6 dias sin publicar" podria ser falso.
 *  - Un dato que falta no es cero: sin fecha de publicacion, no hay tarea de publicar.
 *  - Las fechas se cuentan en America/Santiago, no en UTC.
 *  - La propuesta de reedicion no es tarea: ya tiene su tarjeta en el Resumen. */

export const UMBRALES = {
  /** Dias desde la ultima publicacion para sugerir publicar. */
  diasSinPublicar: 4,
  /** Dias de antiguedad de la ultima medicion para avisar que los datos estan viejos. */
  datosViejos: 2,
  /** Tope de tareas a la vez: mas que esto deja de ser "para hoy". */
  maximo: 3,
} as const;

export interface Tarea {
  id: "datos-viejos" | "publicar" | "metas";
  titulo: string;
  detalle: string;
  accion?: { texto: string; href: string; externo?: boolean };
  /** aviso: algo para revisar; accion: un paso concreto. */
  tono: "aviso" | "accion";
}

export interface EntradaTareas {
  /** Hoy, YYYY-MM-DD en America/Santiago (usa hoyEnChile()). */
  hoy: string;
  /** Fecha de la ultima medicion de Instagram (YYYY-MM-DD) o null si no se sabe. */
  snapshot: string | null;
  /** Fecha de la publicacion mas reciente (YYYY-MM-DD) o null si no hay. */
  ultimaPublicacion: string | null;
  equipo: boolean;
  /** Estado de las metas del mes EN CURSO (admin). Si el ultimo mes con datos no
   *  es el de hoy, quien llama pasa "desconocido": no se nombra un mes por otro. */
  metas: "cargadas" | "vacias" | "sin_migracion" | "desconocido";
  /** Nombre del mes de las metas, para el texto ("diciembre"). */
  mes: string;
}

const MES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

export function hoyEnChile(ahora: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago", year: "numeric", month: "2-digit", day: "2-digit" }).format(ahora);
}

export function nombreMes(iso: string): string {
  return MES[Number(iso.slice(5, 7)) - 1] ?? "";
}

/** Dias entre dos fechas YYYY-MM-DD, contando fechas de calendario (sin horas). */
export function diasEntre(desde: string, hasta: string): number | null {
  const a = Date.parse(`${desde}T12:00:00Z`), b = Date.parse(`${hasta}T12:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / 86_400_000);
}

export function fechaCorta(iso: string): string {
  const mes = nombreMes(iso).slice(0, 3);
  return `${Number(iso.slice(8, 10))} ${mes}`;
}

export function tareasDeHoy(e: EntradaTareas): Tarea[] {
  const tareas: Tarea[] = [];

  const antiguedad = e.snapshot ? diasEntre(e.snapshot, e.hoy) : null;
  const datosViejos = antiguedad !== null && antiguedad >= UMBRALES.datosViejos;
  if (datosViejos && e.snapshot) {
    tareas.push({
      id: "datos-viejos",
      tono: "aviso",
      titulo: `Los datos de Instagram son del ${fechaCorta(e.snapshot)}`,
      // NCE-064: dice que hacer y a quien recurrir, no solo que algo anda mal.
      detalle: e.equipo
        ? `La última medición tiene ${antiguedad} días: revisa la última corrida de la sincronización. Hasta entonces, lo de abajo puede estar atrasado.`
        : `La última medición tiene ${antiguedad} días. Si mañana sigue igual, escríbele al equipo de Prime Club.`,
      ...(e.equipo ? {} : { accion: { texto: "Ver Mi Instagram", href: "#instagram" } }),
    });
  }

  if (!datosViejos && e.ultimaPublicacion) {
    const dias = diasEntre(e.ultimaPublicacion, e.hoy);
    if (dias !== null && dias >= UMBRALES.diasSinPublicar) {
      tareas.push({
        id: "publicar",
        tono: "accion",
        titulo: `Llevas ${dias} días sin publicar`,
        detalle: `Tu última publicación fue el ${fechaCorta(e.ultimaPublicacion)}.`,
        accion: e.equipo ? { texto: "Ver ideas", href: "#mesa" } : { texto: "Ver lo que funcionó", href: "#piezas" },
      });
    }
  }

  if (e.equipo && e.metas === "vacias") {
    tareas.push({
      id: "metas",
      tono: "accion",
      titulo: `Configura las metas de ${e.mes}`,
      detalle: "Sin metas, el panel no puede decirte si vas al ritmo del mes.",
      accion: { texto: "Configurar metas", href: "#negocio" },
    });
  }

  return tareas.slice(0, UMBRALES.maximo);
}

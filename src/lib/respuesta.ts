/** Que hacer con una respuesta de la API. Una sola regla para todas las vistas.
 *
 *  "Todavia no hay" no es un error (NCE-068): el servidor lo marca con
 *  `vacio: true` y la vista muestra un estado vacio con su siguiente paso, no
 *  una tarjeta roja con "Reintentar". El servidor mantiene `error` junto al flag
 *  para que un bundle viejo en cache siga entendiendo la respuesta. */
export interface Aviso { error: string; comando?: string; detalle?: string }

export type Clasificacion<T> =
  | { tipo: "datos"; datos: T }
  | { tipo: "aviso"; aviso: Aviso }
  | { tipo: "error"; mensaje: string };

export function clasificar<T>(ok: boolean, data: unknown): Clasificacion<T> {
  const d = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const texto = typeof d.error === "string" && d.error.trim() ? d.error : null;
  if (ok && d.vacio === true) {
    return {
      tipo: "aviso",
      aviso: {
        error: texto ?? "Todavía no hay datos para mostrar.",
        ...(typeof d.comando === "string" ? { comando: d.comando } : {}),
        ...(typeof d.detalle === "string" ? { detalle: d.detalle } : {}),
      },
    };
  }
  if (!ok || texto) return { tipo: "error", mensaje: texto ?? "No pudimos completar la consulta." };
  return { tipo: "datos", datos: data as T };
}

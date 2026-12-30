import type { FilaAnuncio } from "../tipos";

export type OrdenAnuncio = "gasto" | "conversaciones" | "costo_por_conversacion" | "ctr" | "retencion_video";

/** Con menos conversaciones que esto, el costo es ruido: un anuncio con una sola
 *  conversacion de $200 no es mejor que uno con 290 a $330. */
export const MINIMO_CONVERSACIONES = 10;

export const pocaMuestra = (a: FilaAnuncio) => (a.conversaciones ?? 0) < MINIMO_CONVERSACIONES;

/** Ordenar por costo pone primero a los que tienen muestra; los de pocas
 *  conversaciones quedan despues y los que no tienen costo, al final. */
export function ordenarAnuncios(filas: FilaAnuncio[], orden: OrdenAnuncio): FilaAnuncio[] {
  const porCosto = orden === "costo_por_conversacion";
  return [...filas].sort((a, b) => {
    const va = a[orden];
    const vb = b[orden];
    // null va al final en los dos sentidos: un costo indefinido no es el mejor costo.
    if (va === null && vb === null) return 0;
    if (va === null) return 1;
    if (vb === null) return -1;
    if (porCosto && pocaMuestra(a) !== pocaMuestra(b)) return pocaMuestra(a) ? 1 : -1;
    return porCosto ? va - vb : vb - va;
  });
}

const ESTADOS: Record<string, string> = {
  ACTIVE: "Activo",
  PAUSED: "Pausado",
  ADSET_PAUSED: "Conjunto pausado",
  CAMPAIGN_PAUSED: "Campaña pausada",
  WITH_ISSUES: "Con problemas",
  DISAPPROVED: "Rechazado",
  PENDING_REVIEW: "En revisión",
  IN_PROCESS: "En proceso",
  ARCHIVED: "Archivado",
  DELETED: "Eliminado",
};

/** Un estado que Meta agregue despues se muestra tal cual: mejor crudo que oculto. */
export const nombreEstado = (e: string | null) => (e === null ? "Sin estado" : ESTADOS[e] ?? e);

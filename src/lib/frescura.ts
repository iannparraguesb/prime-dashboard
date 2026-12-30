/** Que rutas hay que volver a pedir cuando cambian las marcas de /api/frescura.
 *  `contenido`: la ingesta de Instagram. `negocio`: el sheet, GHL y el dolar (solo admin). */
export interface Marcas { contenido: string; negocio: string | null }

/** Cada cuanto se consulta la marca con la pestaña visible. Los datos llegan a la
 *  base en 1 o 2 minutos: preguntar mas seguido no los adelanta. */
export const SONDEO_MS = 45_000;
/** Volver a la ventana no repite la consulta si se hizo hace un momento. */
export const MINIMO_ENTRE_CONSULTAS_MS = 10_000;

const deNegocio = (ruta: string) => /[?&]seccion=(negocio|anuncios)\b/.test(ruta);
const deContenido = (ruta: string) => /^\/api\/(cabecera|catalogo)\b/.test(ruta) || (ruta.startsWith("/api/analisis") && !/[?&]seccion=negocio\b/.test(ruta));

/** null si no cambio nada. Sin marca previa (la primera consulta fallo) no se sabe
 *  que llego en el medio: se refresca todo. */
export function rutasQueCambiaron(antes: Marcas | null, ahora: Marcas): ((ruta: string) => boolean) | null {
  const contenido = !antes || antes.contenido !== ahora.contenido;
  const negocio = !antes || antes.negocio !== ahora.negocio;
  if (!contenido && !negocio) return null;
  return (ruta) => (contenido && deContenido(ruta)) || (negocio && deNegocio(ruta));
}

/** El token ya vencio (portatil que desperto): se espera al renovado en vez de
 *  mandar un pedido que responderia 401. */
export function vencido(jwt: string, ahora = Date.now()): boolean {
  try {
    const cuerpo = jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const exp = Number((JSON.parse(atob(cuerpo)) as { exp?: unknown }).exp);
    return Number.isFinite(exp) && exp * 1000 <= ahora + 5000;
  } catch { return false; }
}

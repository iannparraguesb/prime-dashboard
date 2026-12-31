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

/** Las rutas de los canales que se leyeron y siguen igual: lo que hay en pantalla se acaba
 *  de comprobar. `sin`: canales que el servidor no pudo leer; de esos no se sabe nada. */
export function rutasSinCambios(antes: Marcas | null, ahora: Marcas, sin: string[] = []): (ruta: string) => boolean {
  const igual = (canal: keyof Marcas) => !!antes && antes[canal] === ahora[canal] && !sin.includes(canal);
  const contenido = igual("contenido"), negocio = igual("negocio");
  return (ruta) => {
    const c = deContenido(ruta), n = deNegocio(ruta);
    return (c || n) && (!c || contenido) && (!n || negocio);
  };
}

/** Hay texto a medio escribir en ese campo: un refresco no le mueve la pantalla a la
 *  persona. Un buscador con texto no cuenta: ya se aplico, y la vista lo conserva. */
export function aMedioEscribir(campo: { tagName: string; type?: string; value?: string } | null): boolean {
  if (!campo) return false;
  if (campo.tagName === "TEXTAREA") return true;
  return campo.tagName === "INPUT" && !["checkbox", "radio", "search"].includes(campo.type ?? "") && !!campo.value;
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

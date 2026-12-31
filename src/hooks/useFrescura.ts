import { useEffect, useRef } from "react";
import { confirmar, reintentarFallidas, revalidar, usuarioDe } from "../lib/cache";
import { aMedioEscribir, MINIMO_ENTRE_CONSULTAS_MS, rutasQueCambiaron, rutasSinCambios, SONDEO_MS, vencido, type Marcas } from "../lib/frescura";

/** Hay algo a medio escribir: un refresco no le mueve la pantalla a la persona. */
const escribiendo = () => !!document.querySelector('[role="dialog"]') || aMedioEscribir(document.activeElement as HTMLInputElement | null);

/** Mantiene al dia lo que esta en pantalla sin recargar: con la pestaña visible, y al
 *  volver a ella, pregunta por la marca de frescura (barata) y solo si cambio vuelve a
 *  pedir los datos. Con la pestaña oculta no hace nada. */
export function useFrescura(jwt: string | null, activa: boolean): void {
  const marcas = useRef<{ usuario: string | null; valor: Marcas | null; intentos: number }>({ usuario: null, valor: null, intentos: 0 });
  useEffect(() => {
    if (!jwt || !activa) return;
    const usuario = usuarioDe(jwt);
    if (marcas.current.usuario !== usuario) marcas.current = { usuario, valor: null, intentos: 0 };
    const m = marcas.current;
    const ctrl = new AbortController();
    let ultima = 0, enCurso = false;
    const consultar = async () => {
      if (document.visibilityState === "hidden" || enCurso || Date.now() - ultima < MINIMO_ENTRE_CONSULTAS_MS || vencido(jwt)) return;
      enCurso = true; ultima = Date.now();
      const primera = m.intentos++ === 0;
      try {
        const r = await fetch("/api/frescura", { headers: { authorization: `Bearer ${jwt}` }, signal: ctrl.signal });
        const d = (await r.json()) as Partial<Marcas> & { sin?: string[] };
        if (!r.ok) return;
        // Un canal que el servidor no pudo leer (`sin`) conserva su marca anterior: ni
        // se da por cambiado ni frena al otro canal.
        const sin = Array.isArray(d.sin) ? d.sin : [];
        const fallo = (canal: string) => sin.includes(canal);
        const contenido = fallo("contenido") ? m.valor?.contenido : d.contenido;
        if (typeof contenido !== "string") return;
        const ahora: Marcas = { contenido, negocio: fallo("negocio") ? m.valor?.negocio ?? null : d.negocio ?? null };
        // La primera sale junto con los datos: es el punto de partida, no un cambio.
        const cumple = primera ? null : rutasQueCambiaron(m.valor, ahora);
        confirmar(jwt, rutasSinCambios(m.valor, ahora, sin));
        // Sin guardar la marca nueva, la proxima consulta vuelve a ver el cambio.
        if (cumple && escribiendo()) return;
        m.valor = ahora;
        if (cumple) revalidar(jwt, cumple);
        reintentarFallidas(jwt);
      } catch { /* sin conexion: lo intenta la proxima vuelta; lo visible no cambia */ } finally { enCurso = false; }
    };
    void consultar();
    const reloj = window.setInterval(() => void consultar(), SONDEO_MS);
    const volver = () => void consultar();
    document.addEventListener("visibilitychange", volver);
    window.addEventListener("focus", volver);
    window.addEventListener("online", volver);
    return () => {
      ctrl.abort(); window.clearInterval(reloj);
      document.removeEventListener("visibilitychange", volver);
      window.removeEventListener("focus", volver);
      window.removeEventListener("online", volver);
    };
  }, [jwt, activa]);
}

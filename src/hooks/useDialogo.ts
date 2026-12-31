import { useEffect, type RefObject } from "react";

const ENFOCABLES = "button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href]";

/** Lo que necesita un dialogo modal abierto (NCE-063): el foco entra en
 *  `[data-foco-inicial]`, Tab no se escapa, Escape avisa y la pagina de atras no se
 *  desplaza. Al cerrarse, el foco vuelve a quien lo abrio; si ese boton ya no esta, va al
 *  elemento con id `respaldo`. Usalo en un componente que solo se monta abierto. */
export function useDialogo(panel: RefObject<HTMLElement | null>, alEscape: () => void, respaldo?: string): void {
  useEffect(() => {
    const previo = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLElement>("[data-foco-inicial]")?.focus();
    return () => {
      const sirve = previo?.isConnected && previo !== document.body;
      if (sirve) previo.focus();
      else if (respaldo) document.getElementById(respaldo)?.focus({ preventScroll: true });
    };
  }, [panel, respaldo]);
  useEffect(() => {
    const tecla = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        alEscape();
      }
      if (ev.key !== "Tab" || !panel.current) return;
      const focos = [...panel.current.querySelectorAll<HTMLElement>(ENFOCABLES)];
      if (!focos.length) return;
      const [primero, ultimo] = [focos[0], focos[focos.length - 1]];
      const fuera = !panel.current.contains(document.activeElement);
      if (ev.shiftKey && (fuera || document.activeElement === primero)) { ev.preventDefault(); ultimo.focus(); }
      else if (!ev.shiftKey && (fuera || document.activeElement === ultimo)) { ev.preventDefault(); primero.focus(); }
    };
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  });
  useEffect(() => {
    const anterior = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = anterior; };
  }, []);
}

import { useCallback, useEffect, useRef, useState } from "react";
import { invalidar, revalidar, usuarioDe } from "../lib/cache";

export interface EstadoInstagram {
  estado: "pendiente" | "activa" | "vencida" | "revocada" | "error";
  username: string | null;
  ultima_sincronizacion: string | null;
  token_expira_en: string | null;
  error: string | null;
}
export interface Yo {
  email: string | null;
  tipo: "equipo" | "alumno";
  rol: string;
  instagram: EstadoInstagram | null;
}

/** Quien es la sesion actual. Decide el menu: el equipo ve todo; un alumno, su contenido. */
export function useYo(jwt: string | null) {
  const usuario = usuarioDe(jwt);
  // Lo ultimo que se supo, con su dueño: de otra identidad no se usa ni un frame.
  const [estado, setEstado] = useState<{ usuario: string | null; yo: Yo | null; error: string | null }>({ usuario: null, yo: null, error: null });
  const [revision, setRevision] = useState(0);
  const previo = useRef<{ usuario: string | null; permiso: string | null }>({ usuario: null, permiso: null });
  useEffect(() => {
    if (!jwt) { setEstado({ usuario: null, yo: null, error: null }); return; }
    const quien = usuarioDe(jwt);
    const ctrl = new AbortController();
    setEstado((e) => (e.usuario === quien ? { ...e, error: null } : { usuario: quien, yo: null, error: null }));
    let status = 0;
    fetch("/api/yo", { headers: { authorization: `Bearer ${jwt}` }, signal: ctrl.signal })
      .then(async (r) => {
        status = r.status;
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d.error) throw new Error(d.error || "No pudimos cargar tu cuenta.");
        if (ctrl.signal.aborted) return;
        const yo = d as Yo;
        // Cambio el rol o la cuenta de Instagram: lo guardado era de antes del cambio.
        const permiso = `${yo.tipo}|${yo.rol}|${yo.instagram?.username ?? ""}|${yo.instagram?.estado ?? ""}`;
        if (previo.current.usuario === quien && previo.current.permiso !== permiso) { invalidar(() => true); revalidar(jwt, () => true); }
        previo.current = { usuario: quien, permiso };
        setEstado({ usuario: quien, yo, error: null });
      })
      .catch((e) => {
        if (ctrl.signal.aborted) return;
        const error = e instanceof Error && status ? e.message : "No pudimos cargar tu cuenta. Revisa tu conexión.";
        // Al renovar el token se vuelve a preguntar. Si eso falla por la red, el panel
        // abierto se queda como esta; si el servidor dice que ya no entra, se cierra.
        setEstado((x) => (x.usuario === quien && x.yo && status !== 401 && status !== 403 ? x : { usuario: quien, yo: null, error }));
      });
    return () => ctrl.abort();
  }, [jwt, revision]);
  const recargar = useCallback(() => setRevision((v) => v + 1), []);
  const vigente = estado.usuario === usuario;
  return { yo: vigente ? estado.yo : null, error: vigente ? estado.error : null, recargar };
}

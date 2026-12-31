import { useEffect, useState } from "react";
import type { Session } from "@supabase/auth-js";
import { supabase, faltaConfig } from "../lib/supabase";
import { fijarUsuario } from "../lib/cache";

export interface EstadoSesion {
  sesion: Session | null;
  cargando: boolean;
  error: string | null;
  faltaConfig: boolean;
  entrar: (email: string, clave: string) => Promise<void>;
  salir: () => Promise<void>;
}

/** La sesion vive en localStorage y se refresca sola. `cargando` arranca en true
 *  porque al montar hay que preguntarle a Supabase si ya hay sesion: sin eso, el
 *  panel parpadea la pantalla de login en cada recarga. */
export function useSesion(): EstadoSesion {
  const [sesion, setSesion] = useState<Session | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!supabase) {
      setCargando(false);
      return;
    }
    let vivo = true;
    // Antes de pintar con la sesion nueva: si cambio el usuario, lo guardado se borra.
    const poner = (s: Session | null) => { fijarUsuario(s?.user.id ?? null); setSesion(s); };
    supabase.auth.getSession().then(({ data }) => {
      if (!vivo) return;
      poner(data.session ?? null);
      setCargando(false);
    }).catch(() => {
      if (vivo) {setError("No se pudo recuperar la sesión. Vuelve a entrar.");poner(null);setCargando(false);}
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => {
      if (vivo) poner(s ?? null);
    });
    return () => {
      vivo = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  const entrar = async (email: string, clave: string) => {
    if (!supabase) return;
    setError(null);
    setCargando(true);
    try {
    const { error: e } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password: clave,
    });
    if (e) {
      // El mensaje de Supabase viene en ingles y es generico a proposito (no
      // revela si el correo existe). Se traduce sin agregar informacion.
      // Bloqueada desde Alumnos ("Quitar acceso", migracion 0025). Supabase lo dice solo
      // despues de validar la clave, asi que no revela si el correo existe.
      const bloqueada = (e as { code?: string }).code === "user_banned" || /banned/i.test(e.message);
      setError(
        bloqueada
          ? "Tu acceso al panel está desactivado. Si crees que es un error, escríbele al equipo de Prime Club."
          : e.message.toLowerCase().includes("invalid")
            ? "Correo o clave incorrectos."
            : `No se pudo entrar: ${e.message}`
      );
    }
    } catch { setError("No se pudo conectar. Revisa tu conexión e inténtalo de nuevo."); }
    finally { setCargando(false); }
  };

  const salir = async () => {
    fijarUsuario(null);
    setSesion(null);
    try { await supabase?.auth.signOut({ scope: "local" }); } catch { setError("No se pudo cerrar la sesión remota."); }
  };

  return { sesion, cargando, error, faltaConfig, entrar, salir };
}

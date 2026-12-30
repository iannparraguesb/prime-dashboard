/** La tabla de Alumnos, sin interfaz: en que estado esta cada fila, que se puede hacer
 *  con ella y cuales se muestran. Aparte para poder probarlo (pruebas/alumnos-tabla.test.mjs). */

export interface Invitacion {
  id: string;
  nota: string;
  creado_en: string;
  expira_en: string;
  usado_en: string | null;
  revocado_en: string | null;
  /** Con que correo se creo la cuenta (null si el codigo no se uso o si la cuenta se borro). */
  correo: string | null;
  instagram_username: string | null;
  instagram_estado: "pendiente" | "activa" | "vencida" | "revocada" | "error" | null;
  ultima_sincronizacion: string | null;
  instagram_error: string | null;
  // Los tres que siguen son de la migracion 0025: mientras no este aplicada, no vienen.
  /** Desde cuando el alumno no tiene acceso. null = tiene acceso. */
  acceso_quitado_en?: string | null;
  /** Su inicio de sesion esta bloqueado en Supabase Auth. */
  entrada_bloqueada?: boolean;
  /** Cuenta creada a mano en Supabase, sin codigo de invitacion. */
  sin_codigo?: boolean;
}

export type Situacion =
  | "pendiente" | "vencido" | "revocado" // codigos sin usar
  | "con_acceso" | "sin_acceso"
  // Quitar y devolver tocan dos sistemas (la base y Supabase Auth). Si el segundo falla,
  // el alumno queda a medias y la fila tiene que decirlo y dejar terminar.
  | "quitado_a_medias" | "devuelto_a_medias"
  | "cuenta_borrada";

export function situacion(x: Invitacion, ahora = Date.now()): Situacion {
  if (x.usado_en) {
    if (!x.correo) return "cuenta_borrada";
    if (x.acceso_quitado_en) return x.entrada_bloqueada === false ? "quitado_a_medias" : "sin_acceso";
    return x.entrada_bloqueada === true ? "devuelto_a_medias" : "con_acceso";
  }
  if (x.revocado_en) return "revocado";
  return Date.parse(x.expira_en) < ahora ? "vencido" : "pendiente";
}

export type Accion = "revocar" | "quitar" | "devolver";
export interface Opcion { accion: Accion; boton: string }

/** Lo que se ofrece en cada fila. La primera es la que toca; en una baja a medias es
 *  terminar de quitar: si ahi solo quedara "Devolver acceso", reintentar lo devolveria. */
export function opciones(s: Situacion): Opcion[] {
  switch (s) {
    case "pendiente": return [{ accion: "revocar", boton: "Revocar código" }];
    case "con_acceso": return [{ accion: "quitar", boton: "Quitar acceso" }];
    case "sin_acceso": return [{ accion: "devolver", boton: "Devolver acceso" }];
    case "quitado_a_medias": return [{ accion: "quitar", boton: "Terminar de quitar" }, { accion: "devolver", boton: "Devolver acceso" }];
    case "devuelto_a_medias": return [{ accion: "devolver", boton: "Terminar de devolver" }, { accion: "quitar", boton: "Quitar acceso" }];
    case "vencido":
    case "revocado":
    case "cuenta_borrada": return [];
    default: { const nunca: never = s; return nunca; }
  }
}

/** Como queda la fila cuando el servidor confirmo la accion, aunque despues falle recargar la lista. */
export function aplicar(x: Invitacion, accion: Accion, ahora = new Date().toISOString()): Invitacion {
  if (accion === "revocar") return { ...x, revocado_en: ahora };
  if (accion === "quitar") return { ...x, acceso_quitado_en: x.acceso_quitado_en ?? ahora, entrada_bloqueada: true };
  return { ...x, acceso_quitado_en: null, entrada_bloqueada: false, instagram_estado: x.instagram_estado && "revocada" };
}

/** Sin mayusculas ni tildes: "perez" encuentra a "Pérez". */
const plano = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Busca por nombre, correo o @. "Ocultar" deja a la vista las bajas a medias: hay algo que terminar. */
export function filtrar(filas: Invitacion[], busqueda: string, ocultarSinAcceso: boolean): Invitacion[] {
  const buscado = plano(busqueda.trim().replace(/^@/, ""));
  return filas.filter((x) =>
    (!ocultarSinAcceso || situacion(x) !== "sin_acceso") &&
    (!buscado || [x.nota, x.correo, x.instagram_username].some((v) => v && plano(v).includes(buscado))));
}

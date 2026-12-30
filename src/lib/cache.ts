import { clasificar, type Aviso } from "./respuesta";

/** Lo ultimo que respondio cada ruta, en memoria, para que volver a una pestaña
 *  sea instantaneo y se refresque por detras.
 *
 *  Invariantes:
 *   1. La clave lleva el usuario (el `sub` del JWT), nunca solo la ruta: ni un
 *      frame muestra datos de otra identidad. No lleva el JWT, que rota cada hora
 *      y dejaria la pantalla en blanco con el mismo usuario adentro.
 *   2. Cerrar sesion o cambiar de usuario vacia todo, y una respuesta que venia en
 *      camino se descarta.
 *   3. Si falla un refresco, de fondo o pedido con "Volver a cargar", los datos se
 *      quedan y se avisa (`fallaFondo`). Con 401 o 403 no: ya no le corresponde verlos.
 *   4. Vive en memoria, nunca en localStorage: son datos de negocio. */
export interface Foto<T = unknown> {
  datos: T | null;
  aviso: Aviso | null;
  error: string | null;
  cargando: boolean;
  /** Ultima vez que se comprobo que esto es lo mas nuevo: llego una respuesta (aunque
   *  fuera igual) o el sondeo de frescura dijo que no hay cambios. */
  actualizado: Date | null;
  /** Por que no se pudo refrescar lo que esta en pantalla; null si esta al dia. */
  fallaFondo: string | null;
}

interface Entrada {
  foto: Foto;
  ruta: string;
  /** Cuerpo de la ultima respuesta, sin su hora de armado: si no cambio, se
   *  conserva el mismo objeto y la vista no se redibuja. */
  texto: string | null;
  pedidaEn: number;
  enCurso: AbortController | null;
  oyentes: Set<() => void>;
  /** Una escritura la dejo vieja: no se vuelve a mostrar en otra visita. */
  olvidarAlSalir: boolean;
  /** Hubo un cambio mientras venia un pedido, que pudo leer la base antes: al llegar se
   *  pide de nuevo. */
  repetir: boolean;
}

export const LIMITE_MS = 25_000;
/** Volver a una pestaña dentro de este plazo no repite el pedido. */
export const RECIENTE_MS = 15_000;
const MAXIMO = 40;

const INICIAL: Foto = { datos: null, aviso: null, error: null, cargando: true, actualizado: null, fallaFondo: null };
export const SIN_PEDIR: Foto = { ...INICIAL, cargando: false };
const entradas = new Map<string, Entrada>();
let duenoActual: string | null = null;

/** Usuario de un JWT. Solo para separar datos en memoria: quien decide permisos es el servidor. */
export function usuarioDe(jwt: string | null | undefined): string | null {
  if (!jwt) return null;
  try {
    const cuerpo = jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const sub = (JSON.parse(atob(cuerpo)) as { sub?: unknown }).sub;
    return typeof sub === "string" && sub ? sub : jwt;
  } catch { return jwt; }
}

export const claveDe = (jwt: string | null | undefined, ruta: string) => `${usuarioDe(jwt) ?? ""}:${ruta}`;

/** Cierre de sesion o cambio de usuario. */
export function vaciar(): void {
  for (const e of entradas.values()) { e.enCurso?.abort(); e.enCurso = null; }
  const viejas = [...entradas.values()];
  entradas.clear();
  for (const e of viejas) for (const f of [...e.oyentes]) f();
}

/** Avisa quien tiene la sesion. Si cambio, no queda nada del anterior. */
export function fijarUsuario(usuario: string | null): void {
  if (usuario === duenoActual) return;
  duenoActual = usuario;
  vaciar();
}

export const leer = (clave: string): Foto => entradas.get(clave)?.foto ?? INICIAL;

export function suscribir(clave: string, ruta: string, oyente: () => void): () => void {
  const e = entrada(clave, ruta);
  e.oyentes.add(oyente);
  return () => {
    e.oyentes.delete(oyente);
    if (!e.oyentes.size && e.olvidarAlSalir && entradas.get(clave) === e) borrar(clave, e);
  };
}

function entrada(clave: string, ruta: string): Entrada {
  let e = entradas.get(clave);
  if (e) { entradas.delete(clave); } // reinsertar la deja como la mas nueva
  else e = { foto: INICIAL, ruta, texto: null, pedidaEn: 0, enCurso: null, oyentes: new Set(), olvidarAlSalir: false, repetir: false };
  entradas.set(clave, e);
  // Las busquedas de Publicaciones crean una ruta por filtro: se sueltan las mas viejas sin uso.
  if (entradas.size > MAXIMO) for (const [k, v] of entradas) {
    if (entradas.size <= MAXIMO) break;
    if (v !== e && !v.oyentes.size) borrar(k, v);
  }
  return e;
}

function borrar(clave: string, e: Entrada) {
  e.enCurso?.abort(); e.enCurso = null;
  entradas.delete(clave);
}

function poner(e: Entrada, cambio: Partial<Foto>) {
  e.foto = { ...e.foto, ...cambio };
  for (const f of [...e.oyentes]) f();
}

/** Visita de una vista (o adelanto del arranque): muestra lo que haya y lo refresca
 *  si no es de hace un momento. No duplica un pedido en curso. */
export function visitar(clave: string, ruta: string, jwt: string, ahora = Date.now()): void {
  const e = entrada(clave, ruta);
  if (e.enCurso) return;
  const hay = e.foto.datos !== null || e.foto.aviso !== null;
  if (hay && !e.foto.fallaFondo && ahora - e.pedidaEn < RECIENTE_MS) return;
  void pedir(clave, e, jwt, hay);
}

/** "Volver a cargar", o despues de guardar. Siempre pide de nuevo: un pedido en
 *  curso puede haber leido la base antes de lo que se acaba de guardar. Si falla y ya
 *  habia datos, se quedan con el aviso: cambiarlos por el error cerraria lo que la
 *  persona tiene a medio escribir. Sin datos que cuidar, se muestra el error. */
export function recargar(clave: string, ruta: string, jwt: string): void {
  const e = entrada(clave, ruta);
  // El aviso anterior se vacia: si vuelve a fallar, se anuncia de nuevo (NCE-063).
  if (e.foto.fallaFondo) poner(e, { fallaFondo: null });
  void pedir(clave, e, jwt, e.foto.datos !== null);
}

/** Refresco de fondo de lo que esta en pantalla y cumple el filtro. */
export function revalidar(jwt: string, cumple: (ruta: string) => boolean): void {
  const mias = `${usuarioDe(jwt)}:`;
  for (const [clave, e] of [...entradas]) {
    if (!clave.startsWith(mias) || !cumple(e.ruta)) continue;
    if (!e.oyentes.size) e.pedidaEn = 0; // la proxima visita la refresca aunque sea reciente
    else if (e.enCurso) e.repetir = true;
    else void pedir(clave, e, jwt, e.foto.datos !== null || e.foto.aviso !== null);
  }
}

/** El sondeo dijo que estas rutas no cambiaron: lo que hay sigue siendo lo mas nuevo. No
 *  vale para lo que quedo viejo (`pedidaEn` en 0), fallo o viene en camino. */
export function confirmar(jwt: string, cumple: (ruta: string) => boolean): void {
  const mias = `${usuarioDe(jwt)}:`;
  for (const [clave, e] of [...entradas]) {
    if (!clave.startsWith(mias) || !cumple(e.ruta) || !e.foto.actualizado) continue;
    if (e.pedidaEn && !e.enCurso && !e.foto.fallaFondo) poner(e, { actualizado: new Date() });
  }
}

/** Lo que esta en pantalla y no se pudo refrescar la ultima vez. */
export function reintentarFallidas(jwt: string): void {
  const mias = `${usuarioDe(jwt)}:`;
  for (const [clave, e] of [...entradas]) {
    if (clave.startsWith(mias) && e.oyentes.size && e.foto.fallaFondo && !e.enCurso) void pedir(clave, e, jwt, true);
  }
}

/** Se guardo algo que esta ruta muestra. La vista abierta ya aplico el cambio; lo que
 *  venia en camino pudo leerse antes de guardar: se descarta y, con `jwt`, se pide de
 *  nuevo (ese pedido traia un cambio que nadie mas iba a volver a buscar). Al salir se
 *  suelta para que la proxima visita no parta con el dato viejo. */
export function invalidar(cumple: (ruta: string) => boolean, jwt?: string | null): void {
  for (const [clave, e] of [...entradas]) {
    if (!cumple(e.ruta)) continue;
    if (!e.oyentes.size) { borrar(clave, e); continue; }
    e.olvidarAlSalir = true;
    if (e.enCurso && (e.foto.datos !== null || e.foto.aviso !== null)) {
      e.enCurso.abort(); e.enCurso = null;
      if (jwt) void pedir(clave, e, jwt, true);
      else poner(e, { cargando: false });
    }
  }
}

async function pedir(clave: string, e: Entrada, jwt: string, deFondo: boolean): Promise<void> {
  e.enCurso?.abort();
  const control = new AbortController();
  e.enCurso = control;
  e.pedidaEn = Date.now();
  e.repetir = false;
  const vigente = () => e.enCurso === control && entradas.get(clave) === e;
  poner(e, deFondo ? { cargando: true } : { cargando: true, error: null });
  let vencio = false;
  const timer = setTimeout(() => { vencio = true; control.abort(); }, LIMITE_MS);
  let estado = 0;
  try {
    const r = await fetch(e.ruta, { headers: { accept: "application/json", authorization: `Bearer ${jwt}` }, signal: control.signal });
    estado = r.status;
    const cuerpo = await r.text();
    let data: unknown;
    try { data = JSON.parse(cuerpo); } catch { throw new Error("No pudimos leer la respuesta del servicio."); }
    const c = clasificar<unknown>(r.ok, data);
    if (c.tipo === "error") throw new Error(c.mensaje);
    if (!vigente()) return;
    e.enCurso = null;
    e.olvidarAlSalir = false;
    const texto = cuerpo.replace(/"generado":"[^"]*"/, "");
    const datos = c.tipo === "datos" ? (texto === e.texto && e.foto.datos !== null ? e.foto.datos : c.datos) : null;
    e.texto = texto;
    poner(e, { datos, aviso: c.tipo === "aviso" ? c.aviso : null, error: null, cargando: false, actualizado: new Date(), fallaFondo: null });
    if (e.repetir && e.oyentes.size) void pedir(clave, e, jwt, true);
  } catch (x) {
    if (!vigente()) return;
    e.enCurso = null;
    const mensaje = vencio ? "La consulta tardó demasiado. Inténtalo de nuevo."
      : x instanceof TypeError || !(x instanceof Error) ? "Revisa tu conexión e inténtalo de nuevo." : x.message;
    if (deFondo && estado !== 401 && estado !== 403) poner(e, { cargando: false, fallaFondo: mensaje });
    else { e.texto = null; poner(e, { ...SIN_PEDIR, error: mensaje }); }
  } finally { clearTimeout(timer); }
}

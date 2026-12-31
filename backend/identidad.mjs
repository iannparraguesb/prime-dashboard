/** Memoria corta de "quien es este JWT", para no repetir tres viajes a Supabase
 *  en cada request de la misma sesion.
 *
 *  Que protege a los datos mientras una entrada vive:
 *   - Los datos siguen saliendo por PostgREST con el JWT del usuario: RLS se
 *     evalua en cada consulta con el estado real de la base. A quien se le quito
 *     el acceso, la base ya no le devuelve filas aunque esto lo recuerde.
 *   - VIGENCIA es de segundos: lo que puede quedar viejo es solo la decision de
 *     ruta (tipo, rol, cuenta), y como mucho ese tiempo.
 *   - Solo la usan las lecturas de la lista blanca del servidor. Escribir,
 *     conectar Instagram, administrar alumnos y /api/yo preguntan siempre.
 *   - La clave es un hash del JWT. El JWT nunca queda en el mapa ni en un log:
 *     el usuario se guarda sin su `jwt` y se le vuelve a poner el del request.
 *   - Un token sin `exp` legible, o vencido, no se recuerda.
 *
 *  La memoria es de cada instancia de la funcion: no hay invalidacion entre
 *  instancias, y por eso la vigencia es corta en vez de confiar en borrar. */
import { createHash } from 'node:crypto';

export const VIGENCIA_IDENTIDAD_MS = 20_000;
const MAXIMO = 500;
const recordadas = new Map(); // hash -> { promesa, usuario, vence }

/** Lee el cuerpo del JWT SIN verificarlo. Sirve para adelantar una consulta
 *  (PostgREST verifica la firma) o para saber cuando vence; nunca para decidir
 *  un permiso ni para contar cuota contra un usuario. */
export function leerJwt(jwt) {
  try {
    const d = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8'));
    return d && typeof d === 'object' ? d : null;
  } catch { return null; }
}

const claveDe = (jwt) => createHash('sha256').update(jwt).digest('hex');

/** `{ usuario }` si ya se sabe quien es, `{ promesa }` si se esta averiguando en
 *  otro request de la misma sesion, null si no hay nada vigente. */
export function identidadRecordada(jwt, ahora = Date.now()) {
  const clave = claveDe(jwt);
  const e = recordadas.get(clave);
  if (!e) return null;
  if (e.vence > ahora) return { usuario: e.usuario ? { ...e.usuario, jwt } : null, promesa: e.promesa };
  recordadas.delete(clave);
  return null;
}

/** Guarda la promesa, no el resultado: los requests del arranque llegan juntos y
 *  comparten una sola averiguacion. `recordable(user)` decide si el resultado se
 *  queda; un error nunca se queda. */
export function recordarIdentidad(jwt, promesa, recordable = () => true, ahora = Date.now()) {
  const exp = Number(leerJwt(jwt)?.exp) * 1000;
  if (!Number.isFinite(exp) || exp <= ahora) return promesa;
  const clave = claveDe(jwt);
  const entrada = { promesa, usuario: null, vence: Math.min(ahora + VIGENCIA_IDENTIDAD_MS, exp) };
  // Las vencidas se van al insertar: sin esto quedaban hasta que alguien las releyera.
  for (const [k, e] of recordadas) if (e.vence <= ahora) recordadas.delete(k);
  recordadas.delete(clave); // reinsertar la deja como la mas nueva
  recordadas.set(clave, entrada);
  while (recordadas.size > MAXIMO) recordadas.delete(recordadas.keys().next().value);
  const olvidar = () => { if (recordadas.get(clave) === entrada) recordadas.delete(clave); };
  promesa.then((u) => {
    if (!recordable(u)) return olvidar();
    const { jwt: _jwt, ...sinJwt } = u; // el token no se guarda: lo trae cada request
    entrada.usuario = sinJwt;
  }, olvidar);
  return promesa;
}

/** Despues de escribir, lo recordado puede describir el estado anterior (p. ej. una
 *  cuenta de Instagram recien desconectada): la siguiente lectura vuelve a preguntar. */
export function olvidarIdentidad(jwt) { if (jwt) recordadas.delete(claveDe(jwt)); }
export function olvidarIdentidades() { recordadas.clear(); }
export const cuantasIdentidades = () => recordadas.size;

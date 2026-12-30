/**
 * Autoregistro de alumnos con codigo de invitacion.
 *
 *   POST /api/registro        <- { email, clave, codigo }   publico, con cuota por IP
 *   GET  /api/invitaciones    -> { filas }                  admin; codigo, cuenta e Instagram de cada uno
 *   POST /api/invitaciones    <- { nota }  -> { codigo }    admin; el codigo se muestra una sola vez
 *   POST /api/invitaciones    <- { notas: [...] } -> { invitaciones }   admin; hasta 50, todos o ninguno
 *   DELETE /api/invitaciones  <- { id }                     admin; revoca si no se uso
 *   PATCH /api/invitaciones   <- { id, acceso: "quitar" | "devolver" }  admin; acceso de quien ya creo su cuenta
 *
 * Reglas:
 *  - El registro abierto de Supabase Auth sigue desactivado. La cuenta la crea
 *    este servidor con service_role, solo despues de reservar un codigo valido.
 *  - En la base se guarda el hash del codigo, nunca el codigo.
 *  - Un codigo invalido, usado, vencido o revocado da el mismo error: no se
 *    revela cual de las cuatro cosas paso.
 */
import crypto from "node:crypto";
import { HttpError, json, readBody, textField, uuid } from "./security.mjs";

// Crockford base32: sin I, L, O ni U, para que no se confundan al dictarlo.
const ALFABETO = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const LARGO = 10; // 50 bits
const VIGENCIA_DIAS = 14;
const TOPE_LOTE = 50; // el mismo tope que crear_invitaciones_alumnos (0021)
const CODIGO_INVALIDO = "El código no es válido, venció o ya se usó. Pídele uno nuevo al equipo de Prime Club.";

export function generarCodigo() {
  const bytes = crypto.randomBytes(LARGO);
  const c = [...bytes].map((b) => ALFABETO[b % 32]).join("");
  return `${c.slice(0, 5)}-${c.slice(5)}`;
}

/** Acepta minusculas, espacios y guiones, y las letras que se confunden con
 *  digitos. Devuelve null si no es un codigo posible. */
export function normalizarCodigo(entrada) {
  if (typeof entrada !== "string" || entrada.length > 40) return null;
  const c = entrada.toUpperCase().replace(/[^0-9A-Z]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  return c.length === LARGO && [...c].every((x) => ALFABETO.includes(x)) ? c : null;
}

export const hashCodigo = (codigoNormalizado) => crypto.createHash("sha256").update(codigoNormalizado).digest("hex");

function config(env) {
  const c = {
    supabase: (env.SUPABASE_URL || "").replace(/\/+$/, ""), anon: env.SUPABASE_ANON_KEY, servicio: env.SUPABASE_SERVICE_KEY,
  };
  if (!c.supabase || !c.anon || !c.servicio) throw new HttpError(503, "El registro de alumnos todavía no está habilitado.");
  return c;
}

async function llamar(c, ruta, { metodo = "POST", cuerpo, jwt = null, servicio = false } = {}) {
  const r = await fetch(`${c.supabase}${ruta}`, {
    method: metodo,
    signal: AbortSignal.timeout(10000),
    headers: {
      apikey: servicio ? c.servicio : c.anon,
      authorization: `Bearer ${servicio ? c.servicio : jwt}`,
      "content-type": "application/json",
    },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  });
  const texto = await r.text();
  let datos = null;
  try { datos = texto ? JSON.parse(texto) : null; } catch { /* sin cuerpo */ }
  return { ok: r.ok, estado: r.status, datos, texto };
}

// Si la base pudo guardar los codigos pero la respuesta no llego (timeout, conexion
// cortada), existen y nadie los conoce: hay que mandar a revisar, no a reintentar (NCE-003).
const REVISAR = "No sabemos si se crearon los códigos. Revisa la tabla «Alumnos y códigos»: si aparecen estos nombres como «Código pendiente», revócalos antes de reintentar.";
async function crearSinPerder(c, ruta, opciones) {
  try {
    return await llamar(c, ruta, opciones);
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(504, REVISAR);
  }
}

function falla(r, mensaje = "No se pudo completar la acción. Inténtalo de nuevo.") {
  if (r.texto.includes("sin_permiso") || r.estado === 401 || r.estado === 403) throw new HttpError(403, "No tienes permiso para esta acción.");
  if (r.texto.includes("PGRST202") || r.texto.includes("PGRST205") || r.texto.includes("42883")) {
    throw new HttpError(503, "Esta función necesita completar la configuración de la base de datos.");
  }
  // Validaciones de la base (0016/0021). El servidor valida antes, pero si los topes de
  // JS y SQL se desalinean, "inténtalo de nuevo" seria un reintento que nunca funciona.
  if (r.texto.includes("lote_invalido")) throw new HttpError(400, "La lista no es válida: revisa que tenga entre 1 y 50 nombres.");
  // El hash y la vigencia los pone el servidor: si la base los rechaza, es un desajuste de
  // configuracion, no algo que el admin pueda corregir reintentando.
  if (/codigo_invalido|vigencia_invalida/.test(r.texto)) {
    throw new HttpError(500, "El servidor y la base de datos no están alineados. Avísale a quien mantiene el panel.");
  }
  if (r.texto.includes("23505")) throw new HttpError(409, "Uno de los códigos chocó con uno existente. Inténtalo de nuevo.");
  throw new HttpError(502, mensaje);
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function registrarAlumno(req, res, env) {
  const c = config(env);
  const b = await readBody(req);
  const email = typeof b.email === "string" ? b.email.trim().toLowerCase() : "";
  if (!EMAIL.test(email) || email.length > 254) throw new HttpError(400, "Escribe un correo válido.");
  // 72 bytes es el tope de bcrypt: lo que pase de ahi se ignoraria en silencio.
  if (typeof b.clave !== "string" || b.clave.length < 10 || Buffer.byteLength(b.clave) > 72) {
    throw new HttpError(400, "La clave tiene que tener entre 10 y 72 caracteres.");
  }
  const codigo = normalizarCodigo(b.codigo);
  if (!codigo) throw new HttpError(400, CODIGO_INVALIDO);

  const reserva = await llamar(c, "/rest/v1/rpc/reservar_invitacion_alumno", { cuerpo: { p_hash: hashCodigo(codigo) }, servicio: true });
  if (!reserva.ok) falla(reserva);
  const invitacion = reserva.datos;
  if (!invitacion) throw new HttpError(400, CODIGO_INVALIDO);

  const alta = await llamar(c, "/auth/v1/admin/users", { cuerpo: { email, password: b.clave, email_confirm: true }, servicio: true });
  if (!alta.ok || !alta.datos?.id) {
    // La cuenta no existe: el codigo vuelve a servir.
    await llamar(c, "/rest/v1/rpc/liberar_invitacion_alumno", { cuerpo: { p_id: invitacion }, servicio: true }).catch(() => {});
    const codigoError = String(alta.datos?.error_code ?? alta.datos?.code ?? "");
    if (codigoError === "email_exists" || /already been registered/i.test(alta.texto)) {
      throw new HttpError(409, "Ya existe una cuenta con ese correo. Entra con tu clave.");
    }
    if (codigoError === "weak_password") throw new HttpError(400, "Esa clave es muy fácil de adivinar. Elige otra.");
    throw new HttpError(502, "No pudimos crear tu cuenta. Inténtalo de nuevo.");
  }

  // La cuenta ya existe: si confirmar falla no se libera el codigo, para que no
  // cree una segunda cuenta. La reserva caduca y el equipo lo ve como no usado.
  const confirmacion = await llamar(c, "/rest/v1/rpc/confirmar_invitacion_alumno", {
    cuerpo: { p_id: invitacion, p_usuario: alta.datos.id }, servicio: true,
  });
  if (!confirmacion.ok) console.error(JSON.stringify({ evento: "invitacion_sin_confirmar", invitacion }));
  return json(res, { ok: true }, 201);
}

// "Para siempre" en la API de Supabase Auth: no hay un valor sin vencimiento.
const BLOQUEO = "876000h"; // 100 anos
const ACCESO = {
  quitar: {
    rpc: "quitar_acceso_alumno", ban: BLOQUEO,
    // La base ya corto sus datos: lo que falta es que no pueda entrar. La tabla lo muestra
    // (entrada_bloqueada) y ofrece terminar. No decir "vuelve a intentarlo": en esa fila el
    // boton que queda a mano es el de devolver.
    aMedias: "Le quitamos el acceso a sus datos, pero no pudimos bloquear su inicio de sesión. Si su fila dice «todavía puede iniciar sesión», aprieta «Terminar de quitar».",
  },
  devolver: {
    rpc: "devolver_acceso_alumno", ban: "none",
    aMedias: "Reactivamos su panel, pero no pudimos desbloquear su inicio de sesión. Si su fila dice «no puede iniciar sesión», aprieta «Terminar de devolver».",
  },
};

const CUENTA_BORRADA = "Esa cuenta ya no existe: la borraron desde Supabase. Si el alumno vuelve, créale un código nuevo.";

/** Quitar o devolver el acceso de un alumno (migracion 0025). Primero la base, que
 *  corta (o reabre) sus datos en la consulta siguiente; despues Supabase Auth, que
 *  le impide (o le permite) iniciar sesion. Las dos son idempotentes: si la segunda
 *  falla, reintentar la accion completa termina el trabajo. */
async function cambiarAcceso(c, res, user, b) {
  const accion = ACCESO[b.acceso];
  if (!accion) throw new HttpError(400, "La acción no es válida.");
  const id = uuid(b.id);
  let r;
  try {
    r = await llamar(c, `/rest/v1/rpc/${accion.rpc}`, { cuerpo: { p_id: id }, jwt: user.jwt });
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(504, "No sabemos si se aplicó el cambio. Revisa en la tabla cómo quedó este alumno antes de volver a intentarlo.");
  }
  if (!r.ok) {
    if (r.texto.includes("sin_cuenta")) throw new HttpError(409, "Ese código no se usó: no hay una cuenta a la que quitarle el acceso. Si no lo van a usar, revócalo.");
    if (r.texto.includes("cuenta_del_equipo")) throw new HttpError(400, "Esa es una cuenta del equipo: no se administra desde aquí.");
    if (r.texto.includes("cuenta_borrada")) throw new HttpError(409, CUENTA_BORRADA);
    falla(r);
  }
  const alumno = typeof r.datos === "string" ? r.datos : null;
  if (!alumno) throw new HttpError(502, accion.aMedias);
  let ban;
  try {
    ban = await llamar(c, `/auth/v1/admin/users/${encodeURIComponent(alumno)}`, {
      metodo: "PUT", cuerpo: { ban_duration: accion.ban }, servicio: true,
    });
  } catch {
    ban = { ok: false };
  }
  // Una cuenta borrada en Supabase no puede entrar: quitarle el acceso ya esta hecho. Se mira
  // el codigo y no solo el 404, que tambien lo daria una URL mal configurada.
  const borrada = ban.estado === 404 && (ban.datos?.error_code ?? ban.datos?.code) === "user_not_found";
  // Registro privado (logs del servidor, no los de GitHub): quien hizo que, sin datos del alumno.
  console.log(JSON.stringify({ evento: "acceso_alumno", accion: b.acceso, invitacion: id, por: user.id, auth: ban.ok }));
  if (borrada && b.acceso === "devolver") throw new HttpError(409, CUENTA_BORRADA);
  if (!ban.ok && !borrada) throw new HttpError(502, accion.aMedias);
  return json(res, { ok: true });
}

export async function rutaInvitaciones(req, res, user, env) {
  if (user.rol !== "admin") throw new HttpError(403, "Solo administración puede invitar alumnos.");
  const c = config(env);
  if (req.method === "GET") {
    // Codigo -> cuenta -> Instagram -> sincronizacion (migracion 0017). Con el
    // JWT del admin: la funcion revisa el rol y no devuelve hash ni tokens.
    const r = await llamar(c, "/rest/v1/rpc/pipeline_alumnos", { cuerpo: {}, jwt: user.jwt });
    if (!r.ok) falla(r);
    return json(res, { filas: r.datos ?? [] });
  }
  // 50 nombres x 120 caracteres con tildes o emoji (hasta 4 bytes) pasan los 16 KB por defecto.
  const b = await readBody(req, 65536);
  if (req.method === "POST" && b.notas !== undefined && b.nota !== undefined) {
    throw new HttpError(400, "Envía un alumno (nota) o una lista (notas), no los dos.");
  }
  if (req.method === "POST" && b.notas !== undefined) {
    // Varios alumnos de una vez (migracion 0021): o se crean todos los codigos o ninguno.
    if (!Array.isArray(b.notas) || b.notas.length < 1 || b.notas.length > TOPE_LOTE) {
      throw new HttpError(400, `Escribe entre 1 y ${TOPE_LOTE} alumnos por vez.`);
    }
    const notas = b.notas.map((n) => textField(n, "Nombre del alumno", 120));
    // Por hash y no por nombre: dos alumnos pueden llamarse igual.
    const porHash = new Map();
    for (const nota of notas) {
      let codigo, hash;
      do { codigo = generarCodigo(); hash = hashCodigo(normalizarCodigo(codigo)); } while (porHash.has(hash));
      porHash.set(hash, { nota, codigo });
    }
    const r = await crearSinPerder(c, "/rest/v1/rpc/crear_invitaciones_alumnos", {
      cuerpo: { p_hashes: [...porHash.keys()], p_notas: notas, p_dias: VIGENCIA_DIAS }, jwt: user.jwt,
    });
    if (!r.ok) falla(r, "No se pudieron crear los códigos. Inténtalo de nuevo.");
    const creadas = new Map((Array.isArray(r.datos) ? r.datos : []).map((f) => [f.codigo_hash, f]));
    // Un codigo sin su fila en la base no sirve: mejor avisar que entregarlo.
    if (creadas.size !== porHash.size || [...porHash.keys()].some((h) => !creadas.has(h))) {
      throw new HttpError(502, REVISAR);
    }
    const invitaciones = [...porHash].map(([hash, x]) => ({
      nota: x.nota, codigo: x.codigo, id: creadas.get(hash).id ?? null, expira_en: creadas.get(hash).expira_en ?? null,
    }));
    return json(res, { ok: true, invitaciones }, 201);
  }
  if (req.method === "POST") {
    const nota = textField(b.nota, "Nombre del alumno", 120);
    const codigo = generarCodigo();
    const r = await crearSinPerder(c, "/rest/v1/rpc/crear_invitacion_alumno", {
      cuerpo: { p_hash: hashCodigo(normalizarCodigo(codigo)), p_nota: nota, p_dias: VIGENCIA_DIAS }, jwt: user.jwt,
    });
    if (!r.ok) falla(r, "No se pudo crear el código. Inténtalo de nuevo.");
    const fila = Array.isArray(r.datos) ? r.datos[0] : r.datos;
    return json(res, { ok: true, codigo, id: fila?.id ?? null, expira_en: fila?.expira_en ?? null }, 201);
  }
  if (req.method === "PATCH") return await cambiarAcceso(c, res, user, b);
  const r = await llamar(c, "/rest/v1/rpc/revocar_invitacion_alumno", { cuerpo: { p_id: uuid(b.id) }, jwt: user.jwt });
  if (!r.ok) falla(r);
  if (r.datos !== true) throw new HttpError(409, "Ese código ya se usó o ya estaba revocado.");
  return json(res, { ok: true });
}

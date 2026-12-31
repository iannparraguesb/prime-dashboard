import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { generarCodigo, normalizarCodigo, hashCodigo, registrarAlumno, rutaInvitaciones } from "../backend/registro.mjs";

const ENV = { SUPABASE_URL: "https://x.supabase.co", SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_KEY: "servicio" };
const original = globalThis.fetch;
afterEach(() => { globalThis.fetch = original; });

/** fetch simulado: responde segun la ruta y registra cada llamada. */
function simular(respuestas) {
  const llamadas = [];
  globalThis.fetch = async (url, op = {}) => {
    llamadas.push({ url: String(url), op, cuerpo: op.body ? JSON.parse(op.body) : null });
    const clave = Object.keys(respuestas).find((k) => String(url).includes(k));
    const [estado, cuerpo] = respuestas[clave] ?? [404, {}];
    return new Response(cuerpo === undefined ? "" : JSON.stringify(cuerpo), { status: estado });
  };
  return llamadas;
}
const res = () => ({ cuerpo: null, codigo: null, headersSent: false, writeHead(c) { this.codigo = c; }, setHeader() {}, end(t) { this.cuerpo = t; } });
const req = (cuerpo) => {
  const texto = JSON.stringify(cuerpo);
  return { headers: { "content-type": "application/json", "content-length": String(texto.length) }, body: cuerpo,
    async *[Symbol.asyncIterator]() { yield Buffer.from(texto); } };
};
const ID = "11111111-1111-4111-8111-111111111111";
const USUARIO = "22222222-2222-4222-8222-222222222222";
const BIEN = { email: "Alumna@Correo.com ", clave: "una-clave-larga", codigo: "abcde-fghjk" };

test("el codigo generado tiene 10 caracteres sin letras ambiguas y se normaliza igual", () => {
  for (let i = 0; i < 200; i++) {
    const c = generarCodigo();
    assert.match(c, /^[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/);
    assert.equal(normalizarCodigo(c), c.replace("-", ""));
  }
});

test("normalizar tolera minusculas, espacios, guiones y O/I/L dictadas por error", () => {
  assert.equal(normalizarCodigo(" abcde fghjk "), "ABCDEFGHJK");
  assert.equal(normalizarCodigo("ABCDE-FGHJK"), "ABCDEFGHJK");
  assert.equal(normalizarCodigo("o1il0-22222"), "01110" + "22222");
  // Pegado desde WhatsApp: un punto, coma o comillas no deben invalidar un codigo bueno.
  assert.equal(normalizarCodigo("ABCDE-FGHJK."), "ABCDEFGHJK");
  assert.equal(normalizarCodigo("«ABCDE-FGHJK»,"), "ABCDEFGHJK");
  for (const malo of ["", "ABCD", "ABCDEFGHJKM", "UUUUU-UUUUU", null, 123, "A".repeat(50)]) assert.equal(normalizarCodigo(malo), null, String(malo));
});

test("registro feliz: reserva por hash, crea la cuenta confirmada y marca el codigo", async () => {
  const llamadas = simular({
    "rpc/reservar_invitacion_alumno": [200, ID],
    "auth/v1/admin/users": [200, { id: USUARIO }],
    "rpc/confirmar_invitacion_alumno": [200, true],
  });
  const r = res();
  await registrarAlumno(req(BIEN), r, ENV);
  assert.equal(r.codigo, 201);
  assert.deepEqual(llamadas.map((l) => new URL(l.url).pathname), [
    "/rest/v1/rpc/reservar_invitacion_alumno", "/auth/v1/admin/users", "/rest/v1/rpc/confirmar_invitacion_alumno",
  ]);
  assert.equal(llamadas[0].cuerpo.p_hash, hashCodigo("ABCDEFGHJK"));
  assert.ok(!JSON.stringify(llamadas[0].cuerpo).includes("ABCDE"), "el codigo no viaja en claro a la base");
  assert.deepEqual(llamadas[1].cuerpo, { email: "alumna@correo.com", password: "una-clave-larga", email_confirm: true });
  assert.deepEqual(llamadas[2].cuerpo, { p_id: ID, p_usuario: USUARIO });
  for (const l of llamadas) assert.equal(l.op.headers.authorization, "Bearer servicio");
  assert.ok(!r.cuerpo.includes("una-clave-larga"));
});

test("un codigo que no sirve da el mismo error y no crea ninguna cuenta", async () => {
  const llamadas = simular({ "rpc/reservar_invitacion_alumno": [200, null] });
  await assert.rejects(registrarAlumno(req(BIEN), res(), ENV), (e) => e.status === 400 && /venció o ya se usó/.test(e.message));
  assert.ok(!llamadas.some((l) => l.url.includes("admin/users")));
});

test("datos invalidos se rechazan antes de tocar la base", async () => {
  const llamadas = simular({});
  for (const [cuerpo, patron] of [
    [{ ...BIEN, email: "sin-arroba" }, /correo válido/],
    [{ ...BIEN, clave: "corta" }, /entre 10 y 72/],
    [{ ...BIEN, clave: "ñ".repeat(40) }, /entre 10 y 72/],
    [{ ...BIEN, codigo: "123" }, /venció o ya se usó/],
  ]) {
    await assert.rejects(registrarAlumno(req(cuerpo), res(), ENV), patron);
  }
  assert.equal(llamadas.length, 0);
});

test("si la cuenta ya existe se libera el codigo y se avisa que entre", async () => {
  const llamadas = simular({
    "rpc/reservar_invitacion_alumno": [200, ID],
    "auth/v1/admin/users": [422, { error_code: "email_exists", msg: "A user with this email address has already been registered" }],
    "rpc/liberar_invitacion_alumno": [200, undefined],
  });
  await assert.rejects(registrarAlumno(req(BIEN), res(), ENV), (e) => e.status === 409 && /Entra con tu clave/.test(e.message));
  assert.ok(llamadas.some((l) => l.url.includes("liberar_invitacion_alumno") && l.cuerpo.p_id === ID));
});

test("si falla crear la cuenta por otra razon tambien se libera, sin filtrar el detalle", async () => {
  const llamadas = simular({
    "rpc/reservar_invitacion_alumno": [200, ID],
    "auth/v1/admin/users": [500, { msg: "detalle interno servicio" }],
    "rpc/liberar_invitacion_alumno": [200, undefined],
  });
  await assert.rejects(registrarAlumno(req(BIEN), res(), ENV), (e) => e.status === 502 && !e.message.includes("interno"));
  assert.ok(llamadas.some((l) => l.url.includes("liberar_invitacion_alumno")));
});

test("sin service key el registro queda deshabilitado", async () => {
  await assert.rejects(registrarAlumno(req(BIEN), res(), { ...ENV, SUPABASE_SERVICE_KEY: "" }), (e) => e.status === 503);
});

const admin = { rol: "admin", jwt: "jwt-admin" };

test("invitaciones: solo admin, y con su JWT, nunca con la service key", async () => {
  await assert.rejects(rutaInvitaciones({ method: "GET" }, res(), { rol: "lectura", jwt: "j" }, ENV), (e) => e.status === 403);
  const llamadas = simular({ "rpc/pipeline_alumnos": [200, [{ id: ID, nota: "Ana", instagram_estado: "activa" }]] });
  const r = res();
  await rutaInvitaciones({ method: "GET" }, r, admin, ENV);
  assert.equal(JSON.parse(r.cuerpo).filas[0].nota, "Ana");
  assert.equal(llamadas[0].op.headers.authorization, "Bearer jwt-admin");
  assert.equal(llamadas[0].op.headers.apikey, "anon");
});

test("crear invitacion devuelve el codigo una vez y a la base solo le llega su hash", async () => {
  const llamadas = simular({ "rpc/crear_invitacion_alumno": [200, [{ id: ID, expira_en: "2026-11-02T00:00:00Z" }]] });
  const r = res();
  await rutaInvitaciones({ method: "POST", ...req({ nota: " Ana Pérez " }) }, r, admin, ENV);
  const d = JSON.parse(r.cuerpo);
  assert.equal(r.codigo, 201);
  assert.match(d.codigo, /^[0-9A-Z]{5}-[0-9A-Z]{5}$/);
  assert.deepEqual(llamadas[0].cuerpo, { p_hash: hashCodigo(normalizarCodigo(d.codigo)), p_nota: "Ana Pérez", p_dias: 14 });
  assert.equal(llamadas[0].op.headers.authorization, "Bearer jwt-admin");
});

/** La base responde una fila por hash recibido, como crear_invitaciones_alumnos (0021). */
function simularLote(transformar = (filas) => filas) {
  const llamadas = [];
  globalThis.fetch = async (url, op = {}) => {
    const cuerpo = JSON.parse(op.body);
    llamadas.push({ url: String(url), op, cuerpo });
    const filas = cuerpo.p_hashes.map((h, i) => ({ id: `fila-${i}`, codigo_hash: h, expira_en: "2026-12-25T00:00:00Z" }));
    return new Response(JSON.stringify(transformar(filas)), { status: 200 });
  };
  return llamadas;
}

test("lote: un codigo por alumno, emparejado por hash aunque dos se llamen igual", async () => {
  const llamadas = simularLote((filas) => [...filas].reverse()); // la base no garantiza el orden
  const r = res();
  await rutaInvitaciones({ method: "POST", ...req({ notas: [" Ana ", "Beto", "Ana"] }) }, r, admin, ENV);
  const d = JSON.parse(r.cuerpo);
  assert.equal(r.codigo, 201);
  assert.deepEqual(d.invitaciones.map((x) => x.nota), ["Ana", "Beto", "Ana"]);
  assert.equal(new Set(d.invitaciones.map((x) => x.codigo)).size, 3);
  assert.equal(llamadas.length, 1, "una sola llamada a la base para todo el lote");
  assert.ok(llamadas[0].url.endsWith("/rest/v1/rpc/crear_invitaciones_alumnos"));
  assert.deepEqual(llamadas[0].cuerpo.p_notas, ["Ana", "Beto", "Ana"]);
  assert.equal(llamadas[0].cuerpo.p_dias, 14);
  assert.equal(llamadas[0].op.headers.authorization, "Bearer jwt-admin");
  assert.equal(llamadas[0].op.headers.apikey, "anon");
  d.invitaciones.forEach((x, i) => {
    assert.match(x.codigo, /^[0-9A-Z]{5}-[0-9A-Z]{5}$/);
    assert.equal(llamadas[0].cuerpo.p_hashes[i], hashCodigo(normalizarCodigo(x.codigo)), "a la base solo le llega el hash");
    assert.ok(!llamadas[0].op.body.includes(x.codigo));
    // Cada codigo queda con la fila que la base creo para SU hash.
    assert.equal(x.id, `fila-${i}`);
  });
});

test("lote: lista vacia, de mas de 50 o con un nombre invalido se rechaza sin tocar la base", async () => {
  const llamadas = simularLote();
  for (const notas of [[], "Ana", Array.from({ length: 51 }, (_, i) => `Alumno ${i}`), ["Ana", "   "], ["Ana", 7], ["x".repeat(121)]]) {
    await assert.rejects(rutaInvitaciones({ method: "POST", ...req({ notas }) }, res(), admin, ENV), (e) => e.status === 400);
  }
  assert.equal(llamadas.length, 0);
});

test("lote: si la base no devuelve una fila por codigo, no se entrega ninguno", async () => {
  simularLote((filas) => filas.slice(1));
  const r = res();
  await assert.rejects(rutaInvitaciones({ method: "POST", ...req({ notas: ["Ana", "Beto"] }) }, r, admin, ENV), (e) => e.status === 502);
  assert.equal(r.cuerpo, null, "ningun codigo salio en la respuesta");
});

test("lote: sin la migracion aplicada avisa que falta configurar la base; solo admin", async () => {
  simular({ "rpc/crear_invitaciones_alumnos": [404, { code: "PGRST202", message: "Could not find the function" }] });
  await assert.rejects(rutaInvitaciones({ method: "POST", ...req({ notas: ["Ana"] }) }, res(), admin, ENV), (e) => e.status === 503);
  await assert.rejects(rutaInvitaciones({ method: "POST", ...req({ notas: ["Ana"] }) }, res(), { rol: "lectura", jwt: "j" }, ENV), (e) => e.status === 403);
});

test("lote: si la base no responde a tiempo, avisa que revise la tabla (504) y no entrega codigos", async () => {
  globalThis.fetch = async () => { throw Object.assign(new Error("timeout"), { name: "TimeoutError" }); };
  const r = res();
  await assert.rejects(rutaInvitaciones({ method: "POST", ...req({ notas: ["Ana", "Beto"] }) }, r, admin, ENV),
    (e) => e.status === 504 && /Alumnos y códigos/.test(e.message));
  assert.equal(r.cuerpo, null);
});

test("un solo codigo: si la base no responde a tiempo tambien avisa que revise la tabla (504)", async () => {
  globalThis.fetch = async () => { throw new TypeError("fetch failed"); };
  await assert.rejects(rutaInvitaciones({ method: "POST", ...req({ nota: "Ana" }) }, res(), admin, ENV),
    (e) => e.status === 504 && /Alumnos y códigos/.test(e.message));
});

test("lote: nota y notas a la vez es ambiguo y se rechaza sin tocar la base", async () => {
  let llamo = false;
  globalThis.fetch = async () => { llamo = true; return new Response("[]"); };
  await assert.rejects(rutaInvitaciones({ method: "POST", ...req({ nota: "Ana", notas: ["Beto"] }) }, res(), admin, ENV), (e) => e.status === 400);
  assert.equal(llamo, false);
});

test("revocar uno ya usado avisa en vez de fingir que funciono", async () => {
  simular({ "rpc/revocar_invitacion_alumno": [200, false] });
  await assert.rejects(rutaInvitaciones({ method: "DELETE", ...req({ id: ID }) }, res(), admin, ENV), (e) => e.status === 409);
  await assert.rejects(rutaInvitaciones({ method: "DELETE", ...req({ id: "x&id=neq.x" }) }, res(), admin, ENV), (e) => e.status === 400);
});

const ALUMNO = "33333333-3333-4333-8333-333333333333";
const patch = (cuerpo) => ({ method: "PATCH", ...req(cuerpo) });

test("quitar acceso: primero la base con el JWT del admin, despues bloquea la cuenta en Auth", async () => {
  const llamadas = simular({ "rpc/quitar_acceso_alumno": [200, ALUMNO], [`auth/v1/admin/users/${ALUMNO}`]: [200, { id: ALUMNO }] });
  const r = res();
  await rutaInvitaciones(patch({ id: ID, acceso: "quitar" }), r, { ...admin, id: USUARIO }, ENV);
  assert.equal(r.codigo, 200);
  assert.deepEqual(llamadas.map((l) => new URL(l.url).pathname), ["/rest/v1/rpc/quitar_acceso_alumno", `/auth/v1/admin/users/${ALUMNO}`]);
  assert.equal(llamadas[0].op.headers.authorization, "Bearer jwt-admin", "la base revisa el rol con el JWT del admin");
  assert.deepEqual(llamadas[0].cuerpo, { p_id: ID });
  assert.equal(llamadas[1].op.method, "PUT");
  assert.equal(llamadas[1].op.headers.authorization, "Bearer servicio");
  assert.equal(llamadas[1].cuerpo.ban_duration, "876000h");
});

test("devolver acceso desbloquea la cuenta", async () => {
  const llamadas = simular({ "rpc/devolver_acceso_alumno": [200, ALUMNO], [`auth/v1/admin/users/${ALUMNO}`]: [200, { id: ALUMNO }] });
  await rutaInvitaciones(patch({ id: ID, acceso: "devolver" }), res(), admin, ENV);
  assert.equal(llamadas[1].cuerpo.ban_duration, "none");
});

test("quitar acceso: si la base lo rechaza no se toca Auth; sin permiso, codigo sin usar o cuenta del equipo", async () => {
  for (const [texto, estado] of [["sin_permiso", 403], ["sin_cuenta", 409], ["cuenta_del_equipo", 400], ["cuenta_borrada", 409], ["PGRST202", 503]]) {
    const llamadas = simular({ "rpc/quitar_acceso_alumno": [400, { message: texto }] });
    await assert.rejects(rutaInvitaciones(patch({ id: ID, acceso: "quitar" }), res(), admin, ENV), (e) => e.status === estado, texto);
    assert.equal(llamadas.length, 1, `${texto}: no llega a Auth`);
  }
});

test("quitar acceso: si Auth falla avisa que reintente (la base ya corto los datos); si Auth no responde, igual", async () => {
  simular({ "rpc/quitar_acceso_alumno": [200, ALUMNO], [`auth/v1/admin/users/${ALUMNO}`]: [500, {}] });
  await assert.rejects(rutaInvitaciones(patch({ id: ID, acceso: "quitar" }), res(), admin, ENV),
    (e) => e.status === 502 && /bloquear su inicio de sesión/.test(e.message) && /Terminar de quitar/.test(e.message));
  globalThis.fetch = async (url) => {
    if (String(url).includes("rpc/")) return new Response(JSON.stringify(ALUMNO), { status: 200 });
    throw new Error("timeout");
  };
  await assert.rejects(rutaInvitaciones(patch({ id: ID, acceso: "quitar" }), res(), admin, ENV), (e) => e.status === 502);
});

test("cambiar acceso: una cuenta borrada en Supabase ya no entra (quitar listo) y no se puede devolver", async () => {
  const borrada = { [`auth/v1/admin/users/${ALUMNO}`]: [404, { code: 404, error_code: "user_not_found", msg: "User not found" }] };
  simular({ "rpc/quitar_acceso_alumno": [200, ALUMNO], ...borrada });
  const r = res();
  await rutaInvitaciones(patch({ id: ID, acceso: "quitar" }), r, admin, ENV);
  assert.equal(r.codigo, 200);
  simular({ "rpc/devolver_acceso_alumno": [200, ALUMNO], ...borrada });
  await assert.rejects(rutaInvitaciones(patch({ id: ID, acceso: "devolver" }), res(), admin, ENV),
    (e) => e.status === 409 && /código nuevo/.test(e.message));
  // Un 404 que no dice eso (URL mal configurada) no cuenta como hecho.
  simular({ "rpc/quitar_acceso_alumno": [200, ALUMNO], [`auth/v1/admin/users/${ALUMNO}`]: [404, {}] });
  await assert.rejects(rutaInvitaciones(patch({ id: ID, acceso: "quitar" }), res(), admin, ENV), (e) => e.status === 502);
});

test("cambiar acceso: accion o id invalidos se rechazan sin tocar la base; solo admin", async () => {
  const llamadas = simular({});
  for (const cuerpo of [{ id: ID, acceso: "borrar" }, { id: ID }, { id: "x&id=neq.x", acceso: "quitar" }]) {
    await assert.rejects(rutaInvitaciones(patch(cuerpo), res(), admin, ENV), (e) => e.status === 400, JSON.stringify(cuerpo));
  }
  await assert.rejects(rutaInvitaciones(patch({ id: ID, acceso: "quitar" }), res(), { rol: "lectura", jwt: "j" }, ENV), (e) => e.status === 403);
  assert.equal(llamadas.length, 0);
});

test("cambiar acceso: si la base no responde, avisa que no sabe si se aplico (504) y no toca Auth", async () => {
  let n = 0;
  globalThis.fetch = async () => { n++; throw new Error("timeout"); };
  await assert.rejects(rutaInvitaciones(patch({ id: ID, acceso: "quitar" }), res(), admin, ENV), (e) => e.status === 504);
  assert.equal(n, 1);
});

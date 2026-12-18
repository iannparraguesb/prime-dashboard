/**
 * NIVEL 1 — "todavia no hay" no es un error (NCE-068), una escritura que no se
 * hizo no es 2xx (NCE-008) y el plan se lee con filtro de dueño (NCE-049). Sin red.
 *
 * clasificar() es la regla que usa useApi en el navegador. Las rutas del
 * servidor se prueban con fetch simulado, como en competidores.test.mjs.
 */
import { test, before, afterEach, describe } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register("./_hook.mjs", import.meta.url);

Object.assign(process.env, {
  SUPABASE_URL: "https://sb.test", SUPABASE_ANON_KEY: "anon",
  UPSTASH_REDIS_REST_URL: "https://kv.test", UPSTASH_REDIS_REST_TOKEN: "kv",
});
const { default: handler } = await import("../server.mjs");

let clasificar;
before(async () => { ({ clasificar } = await import("../src/lib/respuesta.ts")); });

const fetchReal = globalThis.fetch;
afterEach(() => { globalThis.fetch = fetchReal; });

const ID = (n) => `00000000-0000-4000-8000-00000000000${n}`;

/** `alumno`: quien pide no esta en `usuario`. `conexion`: la fila de
 *  instagram_conexion del alumno, o null si nunca conecto. */
function simular({ alumno = false, conexion = null, piezas = [] } = {}) {
  const llamadas = [];
  globalThis.fetch = async (url, op = {}) => {
    const u = String(url);
    llamadas.push({ url: u, metodo: op.method ?? "GET" });
    const r = (cuerpo, status = 200) => new Response(status === 204 ? null : JSON.stringify(cuerpo), { status });
    if (u.startsWith("https://kv.test")) return r({ result: 1 });
    if (u.includes("/auth/v1/user")) return r({ id: ID(9), email: "persona@test" });
    if (u.includes("/rest/v1/usuario")) return r(alumno ? [] : [{ id: ID(9), rol: "admin" }]);
    if (u.includes("/rest/v1/instagram_conexion")) return r(conexion ? [conexion] : []);
    if (u.includes("/rest/v1/cuenta?")) return r([{ id: alumno ? "ig-alumna" : "17841401760942939", es_propia: !alumno, username: "cuenta" }]);
    if (u.includes("/rest/v1/dashboard_tarea")) return r([]);
    if (u.includes("/rest/v1/pieza?")) return r(piezas);
    return r([]);
  };
  return llamadas;
}

async function pedir(metodo, ruta, body) {
  const res = {
    headersSent: false, estado: 0, cuerpo: "",
    writeHead(s) { this.estado = s; this.headersSent = true; },
    end(b) { this.cuerpo = b ?? ""; },
  };
  await handler({
    method: metodo, url: ruta, body,
    headers: { authorization: "Bearer jwt", "content-type": "application/json" }, socket: {},
  }, res);
  return { estado: res.estado, datos: res.cuerpo ? JSON.parse(res.cuerpo) : null };
}

describe("clasificar: la regla de useApi", () => {
  test("un vacio marcado es un aviso, no un error, y conserva su texto", () => {
    const c = clasificar(true, { error: "Todavía no hay publicaciones.", vacio: true, detalle: "Publica algo." });
    assert.equal(c.tipo, "aviso");
    assert.equal(c.aviso.error, "Todavía no hay publicaciones.");
    assert.equal(c.aviso.detalle, "Publica algo.");
  });
  test("un error sin la marca sigue siendo error, aunque venga con 200", () => {
    const c = clasificar(true, { error: "Algo falló." });
    assert.deepEqual(c, { tipo: "error", mensaje: "Algo falló." });
  });
  test("con status de error, la marca de vacio no lo convierte en aviso", () => {
    assert.equal(clasificar(false, { error: "No autorizado.", vacio: true }).tipo, "error");
    assert.equal(clasificar(false, null).tipo, "error");
  });
  test("datos normales pasan tal cual", () => {
    const d = { n_total: 3 };
    assert.deepEqual(clasificar(true, d), { tipo: "datos", datos: d });
  });
  test("vacio sin texto recibe uno por defecto en vez de un aviso en blanco", () => {
    const c = clasificar(true, { vacio: true });
    assert.equal(c.tipo, "aviso");
    assert.ok(c.aviso.error.length > 0);
  });
});

describe("servidor", () => {
  test("alumno sin Instagram: leer responde 200 con vacio", async () => {
    simular({ alumno: true });
    const r = await pedir("GET", "/api/analisis?seccion=resumen");
    assert.equal(r.estado, 200);
    assert.equal(r.datos.vacio, true);
    assert.match(r.datos.error, /Conecta tu Instagram/);
    assert.equal(r.datos.comando, undefined);
  });

  for (const metodo of ["POST", "PATCH", "DELETE"]) {
    test(`alumno sin Instagram: ${metodo} responde 409, nunca 200 (NCE-008)`, async () => {
      simular({ alumno: true });
      const r = await pedir(metodo, "/api/competidores", { username: "alguien", id: ID(1) });
      assert.equal(r.estado, 409);
      assert.equal(r.datos.vacio, undefined);
    });
  }

  test("el plan se lee con filtro de dueño y orden que termina en id (NCE-049, NCE-002)", async () => {
    const ll = simular();
    const r = await pedir("GET", "/api/plan");
    assert.equal(r.estado, 200);
    const lectura = ll.find((l) => l.url.includes("/rest/v1/dashboard_tarea"));
    assert.ok(lectura, "no leyó dashboard_tarea");
    assert.ok(lectura.url.includes(`usuario_id=eq.${ID(9)}`), lectura.url);
    assert.match(decodeURIComponent(lectura.url), /order=[^&]*,id\.asc/);
  });

  test("alumno que ya sincronizó y no tiene piezas: sin_publicaciones, no en_proceso", async () => {
    simular({ alumno: true, conexion: { id: ID(7), instagram_user_id: "ig-alumna", username: "alumna", estado: "activa", ultima_sincronizacion: "2026-12-17T10:00:00Z" } });
    const r = await pedir("GET", "/api/analisis?seccion=resumen");
    assert.equal(r.estado, 200);
    assert.equal(r.datos.estado_sincronizacion, "sin_publicaciones");
  });

  const conexion = (extra) => ({ id: ID(7), instagram_user_id: "ig-alumna", username: "alumna", estado: "activa", ultima_sincronizacion: "2026-12-17T10:00:00Z", ...extra });

  test("con el token vencido no se le dice al alumno que está conectado (sin_publicaciones no aplica)", async () => {
    simular({ alumno: true, conexion: conexion({ estado: "vencida" }) });
    const r = await pedir("GET", "/api/analisis?seccion=resumen");
    assert.equal(r.estado, 200);
    assert.equal(r.datos.estado_sincronizacion, undefined);
  });

  test("Publicaciones de un alumno sincronizado y sin piezas: sin_publicaciones (NCE-069)", async () => {
    simular({ alumno: true, conexion: conexion() });
    const r = await pedir("GET", "/api/analisis?seccion=piezas");
    assert.equal(r.estado, 200);
    assert.equal(r.datos.estado_sincronizacion, "sin_publicaciones");
  });

  test("Publicaciones de un alumno con piezas: sin estado de espera", async () => {
    simular({ alumno: true, conexion: conexion(), piezas: [{ post_id: "1" }] });
    const r = await pedir("GET", "/api/analisis?seccion=piezas");
    assert.equal(r.estado, 200);
    assert.equal(r.datos.estado_sincronizacion, undefined);
  });

  test("alumno recién conectado, todavía sin sincronizar: sigue en_proceso", async () => {
    simular({ alumno: true, conexion: { id: ID(7), instagram_user_id: "ig-alumna", username: "alumna", estado: "activa", ultima_sincronizacion: null } });
    const r = await pedir("GET", "/api/analisis?seccion=resumen");
    assert.equal(r.estado, 200);
    assert.equal(r.datos.estado_sincronizacion, "en_proceso");
  });
});

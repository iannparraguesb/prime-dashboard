// POST /api/hooks/ventas: el aviso del sheet y de GHL. No hay red: GitHub está simulado.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";

const SECRETO = "s".repeat(20) + "ecreto-de-prueba-largo";
Object.assign(process.env, {
  SUPABASE_URL: "https://x.supabase.co", SUPABASE_ANON_KEY: "anon", HOOK_VENTAS_SECRET: SECRETO,
  GH_WORKFLOW_TOKEN: "gh-token", GH_REPO: "duena/repo", GH_WORKFLOW_REF: "main",
  UPSTASH_REDIS_REST_URL: "", KV_REST_API_URL: "", VERCEL: "", NODE_ENV: "test",
});
const { avisoVentas } = await import("../backend/hooks.mjs");
const { default: handler } = await import("../server.mjs");
const ENV = { HOOK_VENTAS_SECRET: SECRETO, GH_WORKFLOW_TOKEN: "gh-token", GH_REPO: "duena/repo" };

const original = { fetch: globalThis.fetch, error: console.error };
afterEach(() => { globalThis.fetch = original.fetch; console.error = original.error; });

function github(estado = 204) {
  const llamadas = [];
  globalThis.fetch = async (url, op = {}) => {
    llamadas.push({ url: String(url), cuerpo: op.body ? JSON.parse(op.body) : null });
    return new Response(estado === 204 ? null : "{}", { status: estado });
  };
  return llamadas;
}
const res = () => ({ headersSent: false, writeHead(c, h) { this.codigo = c; this.cabeceras = h; }, end(t) { this.cuerpo = JSON.parse(t); } });
/** Si algo intenta leer el cuerpo, la prueba falla: ahí vienen nombres y teléfonos. */
function pedido(secreto, extra = {}) {
  const prohibido = () => { throw new Error("se leyó el cuerpo del aviso"); };
  return {
    method: "POST", url: "/api/hooks/ventas", headers: secreto === undefined ? {} : { "x-hook-secret": secreto },
    get body() { return prohibido(); }, on: prohibido, [Symbol.asyncIterator]: prohibido, ...extra,
  };
}
async function avisar(secreto, env = ENV) {
  const r = res();
  await avisoVentas(pedido(secreto), r, env);
  return r;
}

test("con el secreto correcto dispara sync-ventas.yml, sin parámetros, y responde 202", async () => {
  const llamadas = github();
  const r = await avisar(SECRETO);
  assert.deepEqual([r.codigo, r.cuerpo], [202, { ok: true, disparado: true }]);
  // Sin `vigia`: un aviso actualiza el panel y no mueve etapas en GHL.
  assert.deepEqual(llamadas, [{ url: "https://api.github.com/repos/duena/repo/actions/workflows/sync-ventas.yml/dispatches", cuerpo: { ref: "main" } }]);
});

test("sin secreto o con uno incorrecto: 401 idéntico y no dispara nada", async () => {
  const llamadas = github();
  const respuestas = [];
  for (const s of [undefined, "", "corto", SECRETO.slice(0, -1), `${SECRETO}x`, SECRETO.toUpperCase(), [SECRETO, SECRETO]]) {
    const r = await avisar(s);
    respuestas.push([r.codigo, r.cuerpo]);
  }
  for (const r of respuestas) assert.deepEqual(r, [401, { error: "No autorizado." }]);
  assert.equal(llamadas.length, 0);
});

test("sin HOOK_VENTAS_SECRET, o con uno demasiado corto, responde 503 aunque el pedido calce", async () => {
  const llamadas = github();
  console.error = () => {};
  for (const [enviado, configurado] of [[undefined, undefined], ["", ""], ["1234", "1234"], ["   ", "   "]]) {
    const r = await avisar(enviado, { ...ENV, HOOK_VENTAS_SECRET: configurado });
    assert.equal(r.codigo, 503);
  }
  assert.equal(llamadas.length, 0);
});

test("si no pudo disparar lo dice y no responde 2xx (NCE-008)", async () => {
  const registro = [];
  console.error = (t) => registro.push(t);
  const llamadas = github();
  const sinToken = await avisar(SECRETO, { ...ENV, GH_WORKFLOW_TOKEN: "" });
  assert.deepEqual([sinToken.codigo, sinToken.cuerpo.disparado, llamadas.length], [503, false, 0]);
  github(401);
  const vencido = await avisar(SECRETO);
  assert.deepEqual([vencido.codigo, vencido.cuerpo.disparado], [503, false]);
  assert.ok(!registro.join().includes(SECRETO) && !registro.join().includes("gh-token"));
});

test("tope global: el aviso válido 31 del minuto recibe 429, y los secretos malos no gastan ese cupo", async () => {
  const llamadas = github();
  const ahora = Date.now;
  Date.now = () => 1_800_000_000_000;  // el contador es por minuto de reloj: que no cambie a mitad de la prueba
  try {
    // Antes el cupo se gastaba antes de validar: 30 pedidos con el secreto malo dejaban afuera al aviso legítimo.
    for (let i = 0; i < 40; i++) assert.equal((await avisar("secreto-equivocado")).codigo, 401);
    for (let i = 0; i < 30; i++) assert.equal((await avisar(SECRETO)).codigo, 202);
    const r = await avisar(SECRETO);
    assert.deepEqual([r.codigo, r.cabeceras["retry-after"]], [429, "60"]);
    assert.equal(llamadas.length, 30);
  } finally { Date.now = ahora; }
});

test("por el servidor: no pide sesión, no toca Supabase ni el cuerpo, y solo acepta POST", async () => {
  const llamadas = github();
  let r = res();
  await handler(pedido(SECRETO), r);
  assert.equal(r.codigo, 202);
  assert.deepEqual(llamadas.map((l) => new URL(l.url).host), ["api.github.com"]);
  r = res();
  await handler(pedido("otro"), r);
  assert.equal(r.codigo, 401);
  r = res();
  await handler(pedido(SECRETO, { method: "GET" }), r);
  assert.equal(r.codigo, 405);
  assert.equal(llamadas.length, 1);
});

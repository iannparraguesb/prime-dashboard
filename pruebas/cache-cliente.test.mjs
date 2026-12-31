/**
 * NIVEL 1 — la memoria del navegador (src/lib/cache.ts) y la frescura. Sin red.
 *
 * Lo que no puede pasar: ver un dato de otra persona, que un refresco de fondo
 * borre la pantalla o esconda que fallo, y que una respuesta que se leyo antes de
 * guardar pise lo recien guardado.
 */
import test, { before, beforeEach, afterEach, describe } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { register } from "node:module";

register("./_hook.mjs", import.meta.url);

let c, f;
before(async () => { c = await import("../src/lib/cache.ts"); f = await import("../src/lib/frescura.ts"); });

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const token = (sub, extra = {}) => `h.${b64({ sub, exp: Math.floor(Date.now() / 1000) + 3600, ...extra })}.f`;
const RUTA = "/api/analisis?seccion=resumen", VENTAS = "/api/analisis?seccion=negocio";
const LEO = token("leo"), ANA = token("ana");

const fetchReal = globalThis.fetch;
let pedidos;
beforeEach(() => {
  c.fijarUsuario("limpiar"); c.fijarUsuario(null);
  pedidos = [];
  globalThis.fetch = (ruta, op) => new Promise((ok, mal) => {
    const p = { ruta, jwt: op.headers.authorization.slice(7), abortado: false,
      responder: async (cuerpo, status = 200) => { ok(new Response(JSON.stringify(cuerpo), { status })); await tic(); },
      caer: async () => { mal(new TypeError("Failed to fetch")); await tic(); } };
    op.signal.addEventListener("abort", () => { p.abortado = true; mal(op.signal.reason); });
    pedidos.push(p);
  });
});
afterEach(() => { globalThis.fetch = fetchReal; });
const tic = () => new Promise((r) => setTimeout(r, 5));
const abrir = (jwt, ruta) => { const k = c.claveDe(jwt, ruta); const cerrar = c.suscribir(k, ruta, () => {}); c.visitar(k, ruta, jwt); return { k, cerrar, ver: () => c.leer(k) }; };

describe("volver a una pestaña", () => {
  test("muestra lo último al instante y lo refresca por detrás", async () => {
    const v = abrir(LEO, RUTA);
    assert.deepEqual([v.ver().datos, v.ver().cargando], [null, true]);
    await pedidos[0].responder({ n: 1 });
    v.cerrar();
    c.visitar(v.k, RUTA, LEO);
    assert.equal(pedidos.length, 1, "recién pedido: no se repite");
    c.visitar(v.k, RUTA, LEO, Date.now() + c.RECIENTE_MS + 1);
    assert.equal(pedidos.length, 2);
    assert.deepEqual([v.ver().datos.n, v.ver().cargando], [1, true]);
    await pedidos[1].responder({ n: 2 });
    assert.deepEqual([v.ver().datos.n, v.ver().cargando], [2, false]);
  });

  test("el adelanto del arranque y la vista comparten el mismo pedido", async () => {
    c.visitar(c.claveDe(LEO, RUTA), RUTA, LEO);
    const v = abrir(LEO, RUTA);
    assert.equal(pedidos.length, 1);
    await pedidos[0].responder({ n: 1 });
    assert.equal(v.ver().datos.n, 1);
  });

  test("si la respuesta es la misma se conserva el objeto (la vista no se redibuja)", async () => {
    const v = abrir(LEO, RUTA);
    await pedidos[0].responder({ generado: "10:00", n: 1 });
    const antes = v.ver().datos;
    c.revalidar(LEO, () => true);
    await pedidos[1].responder({ generado: "10:05", n: 1 });
    assert.equal(v.ver().datos, antes);
    c.revalidar(LEO, () => true);
    await pedidos[2].responder({ generado: "10:06", n: 2 });
    assert.equal(v.ver().datos.n, 2);
  });
});

describe("de quién son los datos", () => {
  test("otra persona no ve nada de la anterior, ni lo que venía en camino", async () => {
    c.fijarUsuario("leo");
    const a = abrir(LEO, RUTA), b = abrir(LEO, VENTAS);
    await pedidos[0].responder({ n: 1 });
    c.fijarUsuario("ana");
    assert.equal(pedidos[1].abortado, true);
    await pedidos[1].responder({ ventas: 99 });
    assert.equal(a.ver().datos, null);
    assert.equal(b.ver().datos, null);
    assert.equal(abrir(ANA, RUTA).ver().datos, null);
  });
  test("aunque no se vaciara, la clave separa por usuario", async () => {
    abrir(LEO, RUTA); await pedidos[0].responder({ n: 1 });
    assert.equal(c.leer(c.claveDe(ANA, RUTA)).datos, null);
  });
  test("un token renovado del mismo usuario conserva la pantalla", async () => {
    const v = abrir(LEO, RUTA); await pedidos[0].responder({ n: 1 });
    const otro = token("leo", { iat: 99 });
    assert.notEqual(otro, LEO);
    assert.equal(c.claveDe(otro, RUTA), v.k);
  });
  test("si en un refresco el servidor dice 401 o 403, los datos se quitan", async () => {
    for (const status of [401, 403]) {
      c.vaciar(); pedidos.length = 0;
      const v = abrir(LEO, RUTA); await pedidos[0].responder({ n: 1 });
      c.revalidar(LEO, () => true); await pedidos[1].responder({ error: "Sin acceso." }, status);
      assert.deepEqual([v.ver().datos, v.ver().error], [null, "Sin acceso."]);
    }
  });
});

describe("cuando algo falla", () => {
  test("de fondo: los datos quedan, se avisa y se reintenta", async () => {
    const v = abrir(LEO, RUTA); await pedidos[0].responder({ n: 1 });
    c.revalidar(LEO, () => true); await pedidos[1].caer();
    assert.deepEqual([v.ver().datos.n, v.ver().error, v.ver().cargando], [1, null, false]);
    assert.match(v.ver().fallaFondo, /conexión/);
    c.reintentarFallidas(LEO); assert.equal(pedidos.length, 3);
    await pedidos[2].responder({ n: 2 });
    assert.deepEqual([v.ver().datos.n, v.ver().fallaFondo], [2, null]);
  });
  test("«Volver a cargar» que falla conserva los datos y avisa: no cierra lo que se está escribiendo", async () => {
    const v = abrir(LEO, RUTA); await pedidos[0].responder({ n: 1 });
    c.recargar(v.k, RUTA, LEO);
    assert.equal(v.ver().datos.n, 1, "mientras carga sigue lo visible");
    await pedidos[1].responder({ error: "Se cayó." }, 502);
    assert.deepEqual([v.ver().datos?.n, v.ver().error, v.ver().fallaFondo], [1, null, "Se cayó."]);
    // Si se vuelve a pedir, el aviso se vacía y se escribe de nuevo: el lector lo repite.
    c.recargar(v.k, RUTA, LEO); assert.equal(v.ver().fallaFondo, null);
    await pedidos[2].caer(); assert.match(v.ver().fallaFondo, /conexión/);
  });
  test("«Volver a cargar» con 401 o 403 sí quita los datos", async () => {
    for (const status of [401, 403]) {
      c.vaciar(); pedidos.length = 0;
      const v = abrir(LEO, RUTA); await pedidos[0].responder({ n: 1 });
      c.recargar(v.k, RUTA, LEO); await pedidos[1].responder({ error: "Sin acceso." }, status);
      assert.deepEqual([v.ver().datos, v.ver().error], [null, "Sin acceso."]);
    }
  });
  test("«Volver a comprobar» sin datos que cuidar muestra el error", async () => {
    const v = abrir(LEO, RUTA); await pedidos[0].responder({ error: "Todavía no hay.", vacio: true });
    c.recargar(v.k, RUTA, LEO); await pedidos[1].responder({ error: "Se cayó." }, 502);
    assert.equal(v.ver().error, "Se cayó.");
  });
  test("primera carga con error: error, no esqueleto; al volver se intenta de nuevo", async () => {
    const v = abrir(LEO, RUTA); await pedidos[0].responder({ error: "Se cayó." }, 502);
    assert.deepEqual([v.ver().error, v.ver().cargando], ["Se cayó.", false]);
    v.cerrar(); const w = abrir(LEO, RUTA);
    assert.deepEqual([w.ver().error, w.ver().cargando], [null, true]);
  });
  test("un vacío marcado sigue siendo un aviso", async () => {
    const v = abrir(LEO, RUTA); await pedidos[0].responder({ error: "Todavía no hay.", vacio: true });
    assert.deepEqual([v.ver().error, v.ver().aviso.error], [null, "Todavía no hay."]);
  });
});

describe("guardar mientras se refresca", () => {
  test("recargar descarta el pedido que venía de antes de guardar", async () => {
    const v = abrir(LEO, VENTAS); await pedidos[0].responder({ meta: 1 });
    c.revalidar(LEO, () => true);
    c.recargar(v.k, VENTAS, LEO);
    assert.equal(pedidos[1].abortado, true);
    await pedidos[2].responder({ meta: 2 }); await pedidos[1].responder({ meta: 1 });
    assert.equal(v.ver().datos.meta, 2);
  });
  test("invalidar: lo viejo en camino no pisa, y al salir se suelta", async () => {
    const v = abrir(LEO, VENTAS); await pedidos[0].responder({ ficha: "vieja" });
    c.revalidar(LEO, () => true);
    c.invalidar((r) => r === VENTAS);
    assert.equal(pedidos[1].abortado, true);
    assert.deepEqual([v.ver().datos.ficha, v.ver().cargando], ["vieja", false], "la vista abierta ya aplicó el cambio");
    v.cerrar();
    assert.equal(c.leer(v.k).datos, null);
  });
  test("invalidar en pleno refresco: el dato nuevo que venía se vuelve a pedir, no se pierde", async () => {
    const v = abrir(LEO, VENTAS); await pedidos[0].responder({ meta: 1 });
    c.revalidar(LEO, () => true);
    c.invalidar((r) => r === VENTAS, LEO);
    assert.equal(pedidos[1].abortado, true);
    assert.equal(pedidos.length, 3, "sale otro pedido después de guardar");
    await pedidos[2].responder({ meta: 77 });
    assert.deepEqual([v.ver().datos.meta, v.ver().cargando], [77, false]);
    c.invalidar((r) => r === VENTAS, LEO);
    assert.equal(pedidos.length, 3, "sin nada en camino no hay qué repetir");
  });
  test("un cambio que llega mientras viene un pedido se vuelve a buscar al terminar", async () => {
    const v = abrir(LEO, VENTAS);
    c.revalidar(LEO, () => true); // el pedido en curso pudo leer antes del cambio
    assert.equal(pedidos.length, 1);
    await pedidos[0].responder({ meta: 1 });
    assert.equal(pedidos.length, 2);
    await pedidos[1].responder({ meta: 2 });
    assert.deepEqual([v.ver().datos.meta, pedidos.length], [2, 2]);
  });
});

test("la memoria está acotada, y lo que está en pantalla no se suelta", async () => {
  const v = abrir(LEO, RUTA); await pedidos[0].responder({ n: 1 });
  for (let i = 0; i < 60; i++) c.visitar(c.claveDe(LEO, `/api/catalogo?pagina=${i}`), `/api/catalogo?pagina=${i}`, LEO);
  assert.equal(v.ver().datos.n, 1);
  assert.ok(pedidos.filter((p) => p.abortado).length >= 20);
});

describe("frescura", () => {
  const M = (contenido, negocio) => ({ contenido, negocio });
  test("solo se vuelve a pedir lo del canal que cambió", () => {
    assert.equal(f.rutasQueCambiaron(M("a", "1"), M("a", "1")), null);
    const ventas = f.rutasQueCambiaron(M("a", "1"), M("a", "2"));
    assert.deepEqual([VENTAS, "/api/analisis?seccion=anuncios", RUTA, "/api/cabecera", "/api/plan"].map(ventas), [true, true, false, false, false]);
    const ig = f.rutasQueCambiaron(M("a", null), M("b", null));
    assert.deepEqual([VENTAS, RUTA, "/api/cabecera", "/api/catalogo?pagina=1", "/api/plan"].map(ig), [false, true, true, true, false]);
  });
  test("sin marca previa no se asume que está al día", () => {
    const todo = f.rutasQueCambiaron(null, M("a", "1"));
    assert.ok(todo(VENTAS) && todo(RUTA));
  });
  test("sin cambios también es comprobar, pero solo en los canales que se leyeron", () => {
    const rutas = [VENTAS, "/api/analisis?seccion=anuncios", RUTA, "/api/cabecera", "/api/plan"];
    const iguales = (antes, ahora, sin) => rutas.map(f.rutasSinCambios(antes, ahora, sin));
    assert.deepEqual(iguales(M("a", "1"), M("a", "1")), [true, true, true, true, false]);
    assert.deepEqual(iguales(M("a", "1"), M("a", "2")), [false, false, true, true, false]);
    assert.deepEqual(iguales(M("a", "1"), M("b", "1")), [true, false, false, false, false]);
    assert.deepEqual(iguales(M("a", "1"), M("a", "1"), ["negocio"]), [false, false, true, true, false], "no se pudo leer: no se sabe");
    assert.deepEqual(iguales(null, M("a", "1")), [false, false, false, false, false]);
  });
  test("confirmar renueva la hora de comprobado sin tocar los datos, salvo en lo viejo o fallido", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-30T14:00:00Z") });
    const v = abrir(LEO, VENTAS), w = abrir(LEO, RUTA);
    await pedidos[0].responder({ n: 1 }); await pedidos[1].responder({ n: 1 });
    const antes = v.ver().datos;
    c.revalidar(LEO, (r) => r === RUTA); await pedidos[2].caer();
    t.mock.timers.tick(3_600_000);
    c.confirmar(LEO, () => true);
    assert.equal(v.ver().datos, antes);
    assert.deepEqual([v, w].map((x) => x.ver().actualizado.toISOString().slice(11, 16)), ["15:00", "14:00"]);
    v.cerrar(); c.revalidar(LEO, (r) => r === VENTAS); t.mock.timers.tick(3_600_000);
    c.confirmar(LEO, () => true);
    assert.equal(v.ver().actualizado.toISOString().slice(11, 16), "15:00", "cambió y todavía no se pidió");
  });
  test("un buscador con texto no frena el refresco; un campo a medio escribir sí", () => {
    const en = (tagName, type, value) => f.aMedioEscribir({ tagName, type, value });
    assert.deepEqual([en("INPUT", "search", "reel"), en("INPUT", "checkbox", "on"), en("INPUT", "text", ""), en("BODY"), f.aMedioEscribir(null)], [false, false, false, false, false]);
    assert.deepEqual([en("INPUT", "text", "Zoe"), en("INPUT", "number", "7"), en("TEXTAREA", "textarea", "")], [true, true, true]);
  });
  test("con el token vencido se espera al renovado", () => {
    assert.equal(f.vencido(token("leo", { exp: Math.floor(Date.now() / 1000) - 10 })), true);
    assert.equal(f.vencido(LEO), false);
  });
  test("lo que no está en pantalla no se pide, pero su próxima visita sí lo refresca", async () => {
    const v = abrir(LEO, VENTAS); await pedidos[0].responder({ n: 1 }); v.cerrar();
    c.revalidar(LEO, () => true); assert.equal(pedidos.length, 1);
    c.visitar(v.k, VENTAS, LEO); assert.equal(pedidos.length, 2);
  });
});

test("caché HTTP: assets con hash inmutables, API sin guardar y ningún recurso de terceros", async () => {
  const leer = (p) => readFile(new URL(`../${p}`, import.meta.url), "utf8");
  const { headers } = JSON.parse(await leer("vercel.json"));
  const cab = (fuente, clave) => headers.find((h) => h.source === fuente)?.headers.find((h) => h.key === clave)?.value;
  assert.match(cab("/assets/(.*)", "Cache-Control"), /max-age=31536000.*immutable/);
  assert.match(cab("/api/:path*", "Cache-Control"), /no-store/);
  assert.equal(cab("/(.*)", "Cache-Control"), undefined, "index.html tiene que revalidarse siempre");
  assert.doesNotMatch(cab("/(.*)", "Content-Security-Policy"), /google|gstatic/);
  assert.doesNotMatch(await leer("index.html"), /https?:\/\//);
});

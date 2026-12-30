/**
 * NIVEL 1 — la API rapida no puede ser menos segura. Sin red: fetch simulado.
 *
 * Lo que se prueba: la identidad recordada vive poco, no cruza sesiones, no
 * alcanza a las escrituras y no reemplaza ninguna cuota; y las consultas pesadas
 * que ninguna pantalla lee no vuelven a colarse.
 */
import { test, afterEach, beforeEach, describe } from "node:test";
import assert from "node:assert/strict";

Object.assign(process.env, {
  SUPABASE_URL: "https://sb.test", SUPABASE_ANON_KEY: "anon",
  UPSTASH_REDIS_REST_URL: "https://kv.test", UPSTASH_REDIS_REST_TOKEN: "kv",
});
const { default: handler } = await import("../server.mjs");
const { rateLimits } = await import("../backend/security.mjs");
const { identidadRecordada, recordarIdentidad, olvidarIdentidades, cuantasIdentidades, VIGENCIA_IDENTIDAD_MS } = await import("../backend/identidad.mjs");

const fetchReal = globalThis.fetch;
beforeEach(() => olvidarIdentidades());
afterEach(() => { globalThis.fetch = fetchReal; });

const ID = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const token = (sub, extra = {}) => `${b64({ alg: "ES256" })}.${b64({ sub, exp: Math.floor(Date.now() / 1000) + 3600, ...extra })}.firma`;

const PIEZA = { post_id: "p1", fecha_publicacion: new Date().toISOString().slice(0, 10), formato: "REEL", primera_linea: "Hola", fecha_snapshot: "2026-12-29", fuente: "api",
  alcance: 1000, vistas: 2000, guardados: 20, tasa_guardado: 0.02, apto_ranking: true, base_formato: 0.01, multiplicador: 2, metricas_faltantes: [] };

/** `personas`: sub -> { rol } (equipo) o { conexion } (alumno). `cuota(claves)`: lo que cuenta Upstash. */
function simular({ personas = { [ID(9)]: { rol: "admin" } }, cuota = () => 1, auth = null, tablas = {} } = {}) {
  const ll = [];
  globalThis.fetch = async (url, op = {}) => {
    const u = decodeURIComponent(String(url));
    ll.push({ url: u, metodo: op.method ?? "GET", cuerpo: op.body ? JSON.parse(op.body) : null });
    const r = (c, status = 200) => new Response(JSON.stringify(c), { status });
    if (u.startsWith("https://kv.test")) {
      const claves = JSON.parse(op.body).slice(3);
      return r({ result: claves.length === 1 ? cuota(0, 1) : claves.map((_, i) => cuota(i, claves.length)) });
    }
    const jwt = op.headers.authorization.replace("Bearer ", "");
    let sub = null; try { sub = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url")).sub; } catch { /* opaco */ }
    const yo = personas[sub];
    if (u.includes("/auth/v1/user")) return auth ? auth(r, sub) : yo ? r({ id: sub, email: `${sub}@test` }) : r({}, 401);
    const tabla = /\/rest\/v1\/(\w+)/.exec(u)[1];
    if (tabla === "usuario") return r(yo?.rol ? [{ id: sub, rol: yo.rol }] : []);
    if (tabla === "instagram_conexion") return r(yo?.conexion ? [yo.conexion] : []);
    if (tablas[tabla]) { const t = tablas[tabla](u); return t instanceof Response ? t : r(t); }
    if (tabla === "cuenta") return r([{ id: "ig-leo", es_propia: true, username: "leo" }]);
    if (tabla === "v_pieza_ranking") return r([PIEZA]);
    return r([]);
  };
  return ll;
}

async function pedir(ruta, jwt = token(ID(9)), { metodo = "GET", body } = {}) {
  const res = { headersSent: false, estado: 0, cuerpo: "", cab: {}, writeHead(s, h) { this.estado = s; this.cab = h; this.headersSent = true; }, end(b) { this.cuerpo = b ?? ""; } };
  await handler({ method: metodo, url: ruta, body, headers: { ...(jwt ? { authorization: `Bearer ${jwt}` } : {}), "content-type": "application/json" }, socket: {} }, res);
  return { estado: res.estado, datos: res.cuerpo ? JSON.parse(res.cuerpo) : null, cab: res.cab };
}
const de = (ll, parte) => ll.filter((l) => l.url.includes(parte));

describe("identidad recordada", () => {
  test("la segunda lectura de la misma sesión no vuelve a preguntar quién es y cuenta las dos cuotas en un viaje", async () => {
    const ll = simular(); const jwt = token(ID(9));
    assert.equal((await pedir("/api/cabecera", jwt)).estado, 200);
    assert.equal(de(ll, "/auth/v1/user").length, 1);
    ll.length = 0;
    assert.equal((await pedir("/api/analisis?seccion=resumen", jwt)).estado, 200);
    assert.equal(de(ll, "/auth/v1/user").length, 0);
    assert.equal(de(ll, "/rest/v1/usuario").length, 0);
    const kv = de(ll, "kv.test");
    assert.equal(kv.length, 1);
    assert.equal(kv[0].cuerpo[2], "2", "deben contarse la cuota de IP y la del usuario");
  });

  test("los pedidos simultáneos del arranque comparten una sola averiguación", async () => {
    const ll = simular(); const jwt = token(ID(9));
    const rs = await Promise.all(["/api/yo", "/api/cabecera", "/api/analisis?seccion=resumen"].map((r) => pedir(r, jwt)));
    assert.deepEqual(rs.map((r) => r.estado), [200, 200, 200]);
    assert.equal(de(ll, "/auth/v1/user").length, 1);
    // Ninguno se salto su cuota: tres de IP y tres de usuario.
    assert.equal(de(ll, "kv.test").reduce((n, l) => n + Number(l.cuerpo[2]), 0), 6);
  });

  test("dos sesiones no se mezclan aunque pidan a la vez", async () => {
    simular({ personas: { [ID(9)]: { rol: "admin" }, [ID(1)]: { conexion: { id: ID(7), instagram_user_id: "ig-ana", username: "ana", estado: "activa" } } } });
    const [a, b] = [token(ID(9)), token(ID(1))];
    await Promise.all([pedir("/api/cabecera", a), pedir("/api/cabecera", b)]);
    assert.equal((await pedir("/api/analisis?seccion=negocio", b)).estado, 403);
    assert.equal((await pedir("/api/analisis?seccion=mesa", b)).estado, 403);
    assert.equal((await pedir("/api/analisis?seccion=mesa", a)).estado, 200);
  });

  test("escribir, /api/yo y administrar alumnos preguntan siempre a Supabase", async () => {
    const ll = simular(); const jwt = token(ID(9));
    await pedir("/api/cabecera", jwt);
    for (const [ruta, op] of [["/api/yo"], ["/api/plan", { metodo: "POST", body: { titulo: "x" } }], ["/api/metas", { metodo: "DELETE", body: { mes: "2026-12-01", metrica: "ventas" } }], ["/api/invitaciones"]]) {
      ll.length = 0;
      await pedir(ruta, jwt, op);
      assert.equal(de(ll, "/auth/v1/user").length, 1, `${ruta} usó la identidad recordada`);
    }
  });

  test("a quien le quitaron el acceso no le dura más que la vigencia, y escribir le falla al tiro", async (t) => {
    const personas = { [ID(9)]: { rol: "admin" } };
    simular({ personas }); const jwt = token(ID(9));
    await pedir("/api/cabecera", jwt);
    delete personas[ID(9)];
    assert.equal((await pedir("/api/plan", jwt, { metodo: "POST", body: { titulo: "x" } })).estado, 401);
    const ahora = Date.now();
    t.mock.method(Date, "now", () => ahora + VIGENCIA_IDENTIDAD_MS + 1);
    assert.equal((await pedir("/api/cabecera", jwt)).estado, 401);
    assert.ok(VIGENCIA_IDENTIDAD_MS <= 30_000, "la vigencia tiene que ser de segundos");
  });

  test("un alumno sin Instagram no queda recordado: al conectar lo ve en el siguiente pedido", async () => {
    const personas = { [ID(1)]: { conexion: null } };
    simular({ personas }); const jwt = token(ID(1));
    assert.equal((await pedir("/api/cabecera", jwt)).datos.vacio, true);
    personas[ID(1)].conexion = { id: ID(7), instagram_user_id: "ig-ana", username: "ana", estado: "activa" };
    assert.equal((await pedir("/api/cabecera", jwt)).datos.vacio, undefined);
  });

  test("un fallo no se recuerda, y un token sin vencimiento legible o vencido tampoco", async () => {
    const ahora = Date.now();
    await recordarIdentidad(token(ID(1)), Promise.reject(new Error("x")), undefined, ahora).catch(() => {});
    assert.equal(identidadRecordada(token(ID(1))), null);
    for (const jwt of ["opaco", token(ID(1), { exp: Math.floor(ahora / 1000) - 1 }), token(ID(1), { exp: undefined })]) {
      await recordarIdentidad(jwt, Promise.resolve({ id: 1 }), undefined, ahora);
      assert.equal(identidadRecordada(jwt, ahora), null);
    }
    const pronto = token(ID(1), { exp: Math.floor(ahora / 1000) + 5 });
    await recordarIdentidad(pronto, Promise.resolve({ id: 1 }), undefined, ahora);
    assert.equal(identidadRecordada(pronto, ahora + 6000), null, "no puede vivir más que el propio token");
  });

  test("la memoria está acotada", async () => {
    for (let i = 0; i < 700; i++) recordarIdentidad(token(`u${i}`), Promise.resolve({ id: i }));
    assert.equal(cuantasIdentidades(), 500);
  });

  test("un token que dice ser otro usuario se rechaza", async () => {
    simular({ auth: (r) => r({ id: ID(2), email: "otro@test" }) });
    assert.equal((await pedir("/api/cabecera")).estado, 401);
  });
});

describe("cuotas", () => {
  const datos = (ll) => ll.filter((l) => /\/rest\/v1\/(?!usuario|cuenta\?select=id&es_propia)/.test(l.url));
  test("con la cuota de IP agotada responde 429 sin leer datos, con o sin sesión", async () => {
    for (const jwt of [token(ID(9)), null, "basura"]) {
      const ll = simular({ cuota: () => 121 });
      assert.equal((await pedir("/api/analisis?seccion=resumen", jwt)).estado, 429);
      assert.equal(datos(ll).length, 0);
    }
  });
  test("con la cuota de IP agotada y un token desconocido no sale NINGUNA llamada a Supabase (NCE-010)", async () => {
    // La prueba de arriba excluye las llamadas de identidad, y por ahi se escapo: una IP
    // sin sesion forzaba 1 llamada a Auth y 2 a PostgREST por pedido, sin tope.
    for (const jwt of [token(ID(9)), token(ID(3)), "basura"]) {
      olvidarIdentidades();
      const ll = simular({ cuota: () => 121 });
      assert.equal((await pedir("/api/analisis?seccion=resumen", jwt)).estado, 429);
      assert.deepEqual(ll.filter((l) => /\/(auth|rest)\/v1\//.test(l.url)).map((l) => l.url), []);
    }
  });
  test("con la cuota del usuario agotada responde 429 sin leer datos, también con la identidad recordada", async () => {
    const jwt = token(ID(9));
    simular(); await pedir("/api/cabecera", jwt);
    const ll = simular({ cuota: (i) => (i === 1 ? 61 : 1) });
    assert.equal((await pedir("/api/analisis?seccion=resumen", jwt)).estado, 429);
    assert.equal(datos(ll).length, 0);
  });
  test("un 401 también gasta cuota de IP", async () => {
    const ll = simular();
    assert.equal((await pedir("/api/cabecera", null)).estado, 401);
    assert.equal(de(ll, "kv.test").length, 1);
  });
  test("si el contador responde a medias, falla cerrado", async () => {
    const env = { UPSTASH_REDIS_REST_URL: "https://kv.test", UPSTASH_REDIS_REST_TOKEN: "x" };
    for (const result of [[1], 1, null, [1, null], ["1", "2"]]) {
      globalThis.fetch = async () => new Response(JSON.stringify({ result }));
      await assert.rejects(() => rateLimits([{ key: "a", limit: 1 }, { key: "b", limit: 1 }], env), (e) => e.status === 503);
    }
  });
  test("en memoria cuenta cada cuota por separado", async () => {
    const c = [{ key: "vel:a", limit: 2 }, { key: "vel:b", limit: 1 }];
    assert.deepEqual(await rateLimits(c, {}, 6e8), [true, true]);
    assert.deepEqual(await rateLimits(c, {}, 6e8), [true, false]);
    assert.deepEqual(await rateLimits(c, {}, 6e8), [false, false]);
  });
});

describe("consultas", () => {
  test("Server-Timing mide las fases y no lleva datos de nadie", async () => {
    simular(); const jwt = token(ID(9));
    const r = await pedir("/api/analisis?seccion=resumen", jwt);
    const st = r.cab["server-timing"];
    for (const f of ["identidad", "limite", "consultas", "total"]) assert.match(st, new RegExp(`(^|, )${f}[^,]*;dur=[\\d.]+`), `${f} en ${st}`);
    assert.match((await pedir("/api/cabecera", jwt)).cab["server-timing"], /identidad;desc="memoria"/);
    assert.doesNotMatch(st, /ig-leo|leo|00000000|v_pieza|@/);
    assert.match((await pedir("/api/cabecera", jwt)).cab["cache-control"], /no-store/);
  });

  test("el Dashboard pide solo la ventana y ninguna vista que después descarta", async () => {
    const ll = simular();
    const r = await pedir("/api/analisis?seccion=resumen");
    assert.equal(r.datos.calendario.length, 1);
    assert.equal(r.datos.n_total, 1);
    assert.equal(r.datos.snapshot, "2026-12-29");
    const ranking = de(ll, "/v_pieza_ranking");
    assert.equal(ranking.length, 1);
    assert.match(ranking[0].url, /en_ventana=is\.true/);
    assert.doesNotMatch(ranking[0].url, /select=\*/);
    for (const t of ["v_pilar_rendimiento", "v_base_formato", "v_pieza_ultima", "pieza_pilar", "rest/v1/pieza?"]) assert.equal(de(ll, t).length, 0, `pide ${t}`);
  });

  test("sin nada en la ventana pero con piezas viejas: no es 'todavía no hay publicaciones'", async () => {
    simular({ tablas: { v_pieza_ranking: (u) => (u.includes("en_ventana") ? [] : [{ post_id: "vieja", fecha_snapshot: "2026-12-28" }]) } });
    const r = await pedir("/api/analisis?seccion=resumen");
    assert.equal(r.datos.vacio, undefined);
    assert.equal(r.datos.n_total, 0);
    assert.equal(r.datos.snapshot, "2026-12-28");
    simular({ tablas: { v_pieza_ranking: () => [] } });
    assert.equal((await pedir("/api/analisis?seccion=resumen")).datos.vacio, true);
  });

  test("la barra superior no toca la vista de medianas y suma igual", async () => {
    const ll = simular({ tablas: { pieza: () => [{ post_id: "a", pieza_metrica: [{ alcance: 10, guardados: null }] }, { post_id: "b", pieza_metrica: [{ alcance: 5, guardados: 2 }] }] } });
    const r = await pedir("/api/cabecera");
    assert.deepEqual([r.datos.alcance_30d, r.datos.guardados_30d, r.datos.publicaciones_30d], [15, 2, 2]);
    assert.equal(de(ll, "v_pieza_ranking").length, 0);
    assert.match(de(ll, "/pieza?")[0].url, /pieza_metrica\.order=fecha_snapshot\.desc,fuente\.asc&pieza_metrica\.limit=1/);
  });

  test("Espía lee solo las cuentas activas de su lista", async () => {
    const ll = simular({ tablas: {
      cuenta_vigilada: () => [{ username: "rival" }, { username: "coach.uno" }],
      cuenta: (u) => (u.includes("externa") ? [{ id: "externa:rival", username: "rival", es_propia: false }, { id: "externa:coach.uno", username: "coach.uno", es_propia: false }] : [{ id: "ig-leo", es_propia: true }]),
      pieza: (u) => (u.includes("externa") ? [{ post_id: "r1", cuenta_id: "externa:rival", fecha_publicacion: "2026-12-01", formato: "REEL", pieza_metrica: [{ likes: 40, comentarios: 10 }] }, { post_id: "r2", cuenta_id: "externa:rival", fecha_publicacion: "2026-12-02", formato: "REEL", pieza_metrica: [] }] : [{ post_id: "p1", pieza_metrica: [{ fecha_snapshot: "2026-12-29" }] }]),
      cuenta_metrica: () => [{ cuenta_id: "externa:rival", seguidores: 1000, publicaciones: 9, fecha_snapshot: "2026-12-29" }],
    } });
    const r = await pedir("/api/analisis?seccion=competencia");
    assert.equal(r.datos.snapshot, "2026-12-29");
    const rival = r.datos.competencia.cuentas.rival;
    assert.equal(rival.n_muestra, 2);
    assert.equal(rival.piezas.find((p) => p.id === "r1").interaccion_sobre_seguidores_pct, 5);
    assert.equal(rival.piezas.find((p) => p.id === "r2").likes, null, "sin métrica es null, no cero");
    assert.ok(de(ll, "/pieza?").some((l) => l.url.includes('cuenta_id=in.("externa:rival","externa:coach.uno")')));
    assert.equal(de(ll, "like.externa").length, 0);
    assert.equal(de(ll, "v_pieza_ranking").length, 0);
  });

  test("Espía con la lista vacía no consulta piezas ajenas", async () => {
    const ll = simular();
    const r = await pedir("/api/analisis?seccion=competencia");
    assert.deepEqual(r.datos.competencia.cuentas, {});
    assert.equal(de(ll, "externa").length, 0);
  });

  test("Tu audiencia pide solo la última medición, no el historial", async () => {
    const ll = simular();
    await pedir("/api/analisis?seccion=audiencia");
    assert.match(de(ll, "audiencia_snapshot")[0].url, /order=fecha_snapshot\.desc.*limit=500/);
  });

  test("Ventas: si una lectura falla responde error una vez, sin rechazos sueltos", async () => {
    const sueltos = []; const oir = (e) => sueltos.push(e);
    process.on("unhandledRejection", oir);
    simular({ tablas: { negocio_gasto_diario: () => new Response("{}", { status: 500 }), cliente_ficha: () => new Response("{}", { status: 500 }) } });
    assert.equal((await pedir("/api/analisis?seccion=negocio")).estado, 502);
    await new Promise((f) => setTimeout(f, 20));
    process.off("unhandledRejection", oir);
    assert.deepEqual(sueltos, []);
  });
});

describe("frescura", () => {
  const tablas = {
    cuenta_metrica: () => [{ fecha_snapshot: "2026-12-29", seguidores: 10, publicaciones: 3 }],
    negocio_carga: () => [{ fuente: "ghl", cargado_en: "2026-12-30T10:00:00Z" }],
    negocio_cita: () => new Response(JSON.stringify({ code: "PGRST205" }), { status: 404 }),
  };
  test("la marca de ventas es solo de admin, y sin la tabla del vigía responde igual", async () => {
    simular({ tablas });
    const r = await pedir("/api/frescura");
    assert.equal(r.estado, 200);
    assert.match(r.datos.negocio, /ghl=2026-12-30T10:00:00Z/);
    assert.match(r.datos.contenido, /2026-12-29\|10\|3/);
    olvidarIdentidades();
    const ll = simular({ personas: { [ID(9)]: { rol: "lectura" } }, tablas });
    assert.equal((await pedir("/api/frescura")).datos.negocio, null);
    assert.equal(de(ll, "negocio_").length, 0);
  });
  test("si falla la lectura de ventas, el contenido sigue avisando y el canal caído se nombra", async () => {
    const caida = () => new Response("{}", { status: 500 });
    simular({ tablas: { ...tablas, negocio_carga: caida } });
    const r = await pedir("/api/frescura");
    assert.equal(r.estado, 200);
    assert.match(r.datos.contenido, /2026-12-29\|10\|3/);
    assert.deepEqual([r.datos.negocio, r.datos.sin], [null, ["negocio"]]);
    olvidarIdentidades();
    simular({ tablas: { ...tablas, negocio_carga: caida, cuenta_metrica: caida } });
    assert.equal((await pedir("/api/frescura")).estado, 502, "sin ningún canal no hay nada que comparar");
  });
});

describe("después de escribir", () => {
  test("la identidad recordada se olvida: la lectura siguiente vuelve a preguntar quién es", async () => {
    const ll = simular();
    await pedir("/api/cabecera");
    await pedir("/api/cabecera");
    assert.equal(de(ll, "/auth/v1/user").length, 1, "dos lecturas seguidas comparten la identidad");
    await pedir("/api/plan", undefined, { metodo: "POST", body: {} });
    await pedir("/api/cabecera");
    assert.equal(de(ll, "/auth/v1/user").length, 3, "la escritura pregunta siempre, y la lectura posterior también");
  });
});

describe("ventas", () => {
  test("las citas del vigía se leen con la misma ventana que el vigía revisa", async () => {
    const { DIAS_QUE_REVISA_EL_VIGIA } = await import("../server.mjs");
    const { readFileSync } = await import("node:fs");
    const py = readFileSync(new URL("../ingesta/tools/vigia_llamadas.py", import.meta.url), "utf8");
    assert.equal(Number(/^ATRAS = dt\.timedelta\(days=(\d+)\)/m.exec(py)[1]), DIAS_QUE_REVISA_EL_VIGIA);
    const ll = simular();
    await pedir("/api/analisis?seccion=negocio");
    const desde = new Date(Date.now() - DIAS_QUE_REVISA_EL_VIGIA * 86_400_000).toISOString().slice(0, 10);
    const citas = de(ll, "/rest/v1/negocio_cita?select=id");
    assert.equal(citas.length, 1);
    assert.ok(citas[0].url.includes(`inicio=gte.${desde}`), "sin el filtro, una cita vieja queda para siempre en Llamadas sin resultado");
  });
});

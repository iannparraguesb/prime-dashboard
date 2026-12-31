/**
 * NIVEL 1 — pestaña Ventas, sin red: lo que entrega la API, el pipeline y la
 * frescura por fuente. Los nombres son inventados.
 */
import test, { before, afterEach, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import { createElement as h } from "react";
import { renderToStaticMarkup as render } from "react-dom/server";

register("./_hook.mjs", import.meta.url);
Object.assign(process.env, {
  SUPABASE_URL: "https://sb.test", SUPABASE_ANON_KEY: "anon",
  UPSTASH_REDIS_REST_URL: "https://kv.test", UPSTASH_REDIS_REST_TOKEN: "kv",
});

let v, tiempos, handler, Negocio, Frescura, Utm;
before(async () => {
  v = await import("../src/lib/ventas.ts");
  tiempos = await import("../src/lib/tiempos.ts");
  ({ default: handler } = await import("../server.mjs"));
  ({ Negocio } = await import("../src/views/Negocio.tsx"));
  ({ Frescura } = await import("../src/components/ventas/Frescura.tsx"));
  ({ Utm } = await import("../src/components/ventas/Utm.tsx"));
});
const fetchReal = globalThis.fetch;
afterEach(() => { globalThis.fetch = fetchReal; });

const texto = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const HORA = 3_600_000;
const iso = (dias) => new Date(Date.now() - dias * 24 * HORA).toISOString().slice(0, 10);

/** Pide seccion=negocio al servidor de verdad con las tablas que se le pasen. */
async function negocio(tablas) {
  const ID = "00000000-0000-4000-8000-000000000009";
  globalThis.fetch = async (url) => {
    const u = String(url);
    const r = (c) => new Response(JSON.stringify(c), { status: 200 });
    if (u.startsWith("https://kv.test")) return r({ result: 1 });
    if (u.includes("/auth/v1/user")) return r({ id: ID, email: "admin@test" });
    const tabla = u.match(/rest\/v1\/(\w+)/)?.[1];
    if (tabla === "usuario") return r([{ id: ID, rol: "admin" }]);
    if (tabla === "cuenta") return r([{ id: "17841401760942939" }]);
    return r(tablas[tabla] ?? []);
  };
  const res = { writeHead(s) { this.estado = s; }, setHeader() {}, end(b) { this.cuerpo = b; } };
  await handler({ method: "GET", url: "/api/analisis?seccion=negocio", headers: { authorization: "Bearer jwt" }, socket: {} }, res);
  assert.equal(res.estado, 200);
  return JSON.parse(res.cuerpo).negocio;
}

/** 120 agendas, una por día: cuatro meses de historia. */
const tablas = () => ({
  negocio_agenda: Array.from({ length: 120 }, (_, k) => ({
    id: `o${k}`, creado: iso(k), cambio_etapa: iso(k), nombre: `Persona Inventada ${String.fromCharCode(97 + (k % 26))}${k}`,
    fuente_ghl: "", origen: "Sin UTM", etapa: "Agendada Closer", valor: 0,
  })),
  negocio_carga: ["ghl", "setter", "meta"].map((fuente, k) => ({
    fuente, cubre_desde: iso(130), cubre_hasta: iso(0), cargado_en: new Date(Date.now() - k * HORA).toISOString(), nota: null,
  })),
});

describe("API de Ventas", () => {
  test("entrega todas las agendas: el pipeline de cada mes tiene a todas las que cuenta el mes", async () => {
    const n = await negocio(tablas());
    assert.equal(n.agendas_recientes.length, 120); // antes: 40, y los meses anteriores salían vacíos
    const clientes = v.clientesDe(n, [], {});
    for (const m of n.meses) assert.equal(v.delMes(clientes, m, n.hoy).length, m.agendas, m.inicio);
  });

  test("dice cuándo se cargó cada fuente por separado", async () => {
    const n = await negocio(tablas());
    for (const f of ["setter", "ghl", "meta"]) assert.ok(!Number.isNaN(Date.parse(n.cobertura[f].cargado_en)), f);
    assert.notEqual(n.cobertura.setter.cargado_en, n.cobertura.ghl.cargado_en);
  });
});

describe("pipeline", () => {
  const HOY = "2026-12-30";
  const agenda = (creado, nombre, etapa) => ({ creado, nombre, etapa, fuente_ghl: null, origen: "Sin UTM" });
  const llamada = (fecha, prospecto, extra = {}) => ({
    fecha, prospecto, fuente: null, asistio: null, nota: null, resultado: null, plan: null, monto_usd: null, objecion: null, seguimiento: null, ...extra,
  });
  const uno = (agendas, llamadas = [], etapas = {}, bases = {}) => {
    const r = v.clientesDe({ hoy: HOY, agendas_recientes: agendas, llamadas, conciliacion: [] }, [], etapas, bases);
    assert.equal(r.length, 1);
    return r[0];
  };

  test("la etapa de GHL se respeta aunque el sheet no tenga la llamada", () => {
    const de = (etapa) => uno([agenda("2026-09-10", "Ana Demo", etapa)]).etapa;
    assert.equal(de("No Asiste"), "perdido"); // antes: agendado
    assert.equal(de("Perdida"), "perdido");
    assert.equal(de("Seguimiento"), "llamada");
    assert.equal(de("Cerrada"), "cerro");
    assert.equal(de("Agendada Closer"), "agendado");
    assert.equal(de("Una etapa nueva"), "agendado");
    assert.equal(de(null), "agendado");
  });

  test("decide lo último que pasó: una agenda vieja no pisa una nueva, y volver a agendar reabre", () => {
    assert.equal(uno([agenda("2026-12-01", "Ana Demo", "Cerrada"), agenda("2026-09-01", "Ana Demo", "Agendada Closer")]).etapa, "cerro");
    const perdida = llamada("2026-10-05", "Ana Demo", { asistio: "Sí", resultado: "No cerró" });
    assert.equal(uno([agenda("2026-10-01", "Ana Demo", "Agendada Closer")], [perdida]).etapa, "perdido");
    assert.equal(uno([agenda("2026-12-20", "Ana Demo", "Agendada Closer")], [perdida]).etapa, "agendado");
  });

  test("una fila del sheet sin resultado no tapa el resultado que ya está en GHL", () => {
    const c = uno([agenda("2026-12-01", "Ana Demo", "No Asiste")], [llamada("2026-12-03", "Ana Demo")]);
    assert.deepEqual([c.etapa, c.detalle], ["perdido", "No se presentó"]);
    assert.equal(uno([agenda("2026-12-01", "Ana Demo", "Agendada Closer")], [llamada("2026-12-03", "Ana Demo")]).detalle, "Sin resultado anotado");
  });

  test("quien tiene la llamada el mes que viene aparece en el mes en curso", () => {
    const c = uno([agenda("2026-12-28", "Ana Demo", "Agendada Closer")], [llamada("2027-01-03", "Ana Demo")]);
    const dic = { inicio: "2026-12-01", fin: "2026-12-31" };
    assert.equal(v.delMes([c], dic, HOY).length, 1); // antes: en ningún mes
    assert.equal(v.delMes([c], { inicio: "2026-11-01", fin: "2026-11-30" }, HOY).length, 0);
    assert.equal(v.delMes([c], dic, "2027-01-02").length, 0); // diciembre ya cerró
  });

  test("moverla a mano vale hasta que la fuente cambia; devolverla borra el cambio local", () => {
    const e = v.conEtapa({ etapas: {}, bases: {} }, "ana demo", "llamada", "agendado");
    const a = agenda("2026-12-01", "Ana Demo", "Agendada Closer");
    const movida = uno([a], [], e.etapas, e.bases);
    assert.deepEqual([movida.etapa, movida.etapa_fuente], ["llamada", "agendado"]);
    // Compró: el cambio viejo de este navegador no puede esconderlo.
    assert.equal(uno([a], [llamada("2026-12-05", "Ana Demo", { resultado: "Cerró" })], e.etapas, e.bases).etapa, "cerro");
    // Movida con una versión anterior (sin base): se respeta.
    assert.equal(uno([a], [], e.etapas, {}).etapa, "llamada");
    assert.deepEqual(v.conEtapa(e, "ana demo", "agendado", "agendado"), { etapas: {}, bases: {} });
  });
});

describe("frescura por fuente", () => {
  const cob = (o) => Object.fromEntries(Object.entries(o).map(([k, t]) => [k, t && { desde: "2026-09-01", hasta: "2026-12-29", cargado_en: t, nota: null }]));
  const estados = (o, ahora) => Object.fromEntries(v.frescuraDe(cob(o), Date.parse(ahora)).map((f) => [f.fuente, f.estado]));

  test("el sheet atrasado se ve aunque GHL esté al día", () => {
    const r = estados({ setter: "2026-12-27T15:00:00Z", ghl: "2026-12-30T17:55:00Z", meta: "2026-12-30T09:50:00Z" }, "2026-12-30T18:00:00Z");
    assert.deepEqual(r, { setter: "atrasada", ghl: "al_dia", meta: "al_dia" });
  });

  test("las horas en que el reloj no trabaja no cuentan como atraso", () => {
    // Última carga 23:50 de Chile; se mira a las 9:05 de la mañana siguiente.
    assert.equal(estados({ setter: "2026-12-30T02:50:00Z" }, "2026-12-30T12:05:00Z").setter, "al_dia");
    // Pasó casi un día entero de carga (12:00 a 22:00 UTC) sin nada nuevo.
    assert.equal(estados({ setter: "2026-12-30T02:50:00Z" }, "2026-12-30T21:40:00Z").setter, "al_dia");
    assert.equal(estados({ setter: "2026-12-30T02:50:00Z" }, "2026-12-30T22:10:00Z").setter, "atrasada");
    // Pasa la medianoche UTC dentro de la franja.
    assert.equal(v.horasDeReloj(Date.parse("2026-12-29T23:00:00Z"), Date.parse("2026-12-30T13:00:00Z")), 5);
  });

  test("el hueco normal de hoy (4 a 9 h, sin el reloj encendido) no es atraso; uno mayor sí", () => {
    // Si bajas ATRASO_VENTAS.horasDeReloj porque el reloj ya se midió, cambia también estos huecos.
    for (const horas of [4, 9]) {
      const ahora = new Date(Date.parse("2026-12-30T13:00:00Z") + horas * HORA).toISOString();
      assert.equal(estados({ ghl: "2026-12-30T13:00:00Z" }, ahora).ghl, "al_dia", `${horas} h`);
    }
    assert.equal(estados({ ghl: "2026-12-30T13:00:00Z" }, "2026-12-30T23:10:00Z").ghl, "atrasada");
  });

  test("Meta carga una vez al día: 30 h es normal, 40 h no", () => {
    assert.equal(estados({ meta: "2026-12-29T10:00:00Z" }, "2026-12-30T16:00:00Z").meta, "al_dia");
    assert.equal(estados({ meta: "2026-12-29T10:00:00Z" }, "2026-12-31T02:00:00Z").meta, "atrasada");
  });

  test("sin carga o con una fecha rota no se ve como al día", () => {
    assert.deepEqual(estados({ setter: null, ghl: "no es una fecha" }, "2026-12-30T18:00:00Z"), { setter: "sin_carga", ghl: "sin_carga", meta: "sin_carga" });
  });

  test("el horario del atraso es el del reloj de producción", () => {
    const horario = readFileSync(new URL("../supabase/reloj_vigia.sql", import.meta.url), "utf8").match(/'reloj-ventas-panel', '\*\/10 (\d+)-23,0-(\d+) /);
    assert.ok(horario, "cambió el horario de reloj-ventas-panel: revisa ATRASO_VENTAS");
    assert.equal(tiempos.ATRASO_VENTAS.relojDesdeUtc, Number(horario[1]));
    assert.equal(tiempos.ATRASO_VENTAS.relojHastaUtc, 24 + Number(horario[2]) + 1);
  });

  test("en pantalla: cada fuente con su nombre, y la atrasada dice qué puede faltar", () => {
    const t = texto(render(h(Frescura, {
      cobertura: cob({ setter: new Date(Date.now() - 72 * HORA).toISOString(), ghl: new Date(Date.now() - 5 * 60_000).toISOString(), meta: null, dolar: null }),
      comprobado: new Date(), recargar: () => {},
    })));
    assert.match(t, /Sheet del setter Atrasado, hace 3 días/);
    assert.match(t, /GoHighLevel hace 5 min/);
    assert.match(t, /Anuncios de Meta Sin cargar/);
    assert.match(t, /pueden faltar llamadas y ventas/);
  });

  test("una respuesta igual a la anterior también comprueba: la atrasada es la fuente, no la pantalla", async (t) => {
    // Leo abre Ventas con todo al día, el sheet deja de cargarse y la pestaña queda abierta.
    const abre = Date.parse("2026-12-30T12:30:00Z"), LEO = `h.${Buffer.from('{"sub":"leo"}').toString("base64url")}.f`;
    t.mock.timers.enable({ apis: ["Date"], now: abre });
    const cache = await import("../src/lib/cache.ts");
    const RUTA = "/api/analisis?seccion=negocio", clave = cache.claveDe(LEO, RUTA);
    const cobertura = cob({ setter: "2026-12-30T12:25:00Z", ghl: "2026-12-30T12:25:00Z", meta: "2026-12-30T10:00:00Z" });
    globalThis.fetch = async () => new Response(JSON.stringify({ negocio: { cobertura } }));
    const respuesta = () => new Promise((r) => setTimeout(r, 5));
    const pantalla = () => { const { datos, actualizado } = cache.leer(clave); return texto(render(h(Frescura, { cobertura: datos.negocio.cobertura, comprobado: actualizado, recargar: () => {} }))); };
    const cerrar = cache.suscribir(clave, RUTA, () => {});
    cache.visitar(clave, RUTA, LEO); await respuesta();
    assert.doesNotMatch(pantalla(), /Atrasado|lleva un rato abierta/);

    t.mock.timers.tick((tiempos.ATRASO_VENTAS.horasDeReloj + 1) * HORA);
    const antes = cache.leer(clave).datos;
    assert.match(pantalla(), /Esta pantalla lleva un rato abierta/, "nadie ha comprobado todavía");
    cache.recargar(clave, RUTA, LEO); await respuesta(); // "Traer lo último"
    assert.equal(cache.leer(clave).datos, antes, "llegó lo mismo: se conserva el objeto");
    assert.match(pantalla(), /Sheet del setter Atrasado, hace 11 h/);
    assert.doesNotMatch(pantalla(), /lleva un rato abierta/);
    cerrar(); cache.vaciar();
  });
});

describe("pestaña Ventas", () => {
  const pintar = async (t) => texto(render(h(Negocio, { d: { negocio: await negocio(t) }, jwt: "j", recargar: () => {} })));

  test("el pipeline va antes que las metas y los gráficos, y avisa que mover es local", async () => {
    const t = await pintar(tablas());
    assert.ok(t.indexOf("Pipeline de") < t.indexOf("Sin metas para"));
    assert.ok(t.indexOf("Pipeline de") < t.indexOf("Inversión vs. ventas"));
    assert.match(t, /solo en este navegador: el resto del equipo no lo ve/);
  });

  test("el embudo no mezcla las agendas de GHL con las llamadas del sheet", async () => {
    const t = await pintar(tablas());
    assert.doesNotMatch(t, /Agendaron llamada/);
    assert.match(t, /agendas? nuevas? en GHL este mes\. Van aparte/);
  });

  test("sin el sheet cargado no acusa a las ventas de GHL de no cuadrar", async () => {
    const x = tablas();
    x.negocio_agenda[0].etapa = "Cerrada";
    assert.match(await pintar(x), /ventas no cuadran|por confirmar/);
    x.negocio_carga = x.negocio_carga.filter((c) => c.fuente !== "setter");
    assert.doesNotMatch(await pintar(x), /no cuadran|por confirmar/);
  });

  test("con una sola venta por revisar, el aviso va en singular", async () => {
    const x = tablas();
    x.negocio_agenda[0].etapa = "Cerrada";
    const t = await pintar(x);
    assert.match(t, /1 venta no cuadra entre GHL y el sheet/);
    assert.match(t, /1 venta por confirmar/);
  });

  test("sin las tablas de metas o fichas, el aviso no nombra migraciones", async () => {
    const n = await negocio(tablas());
    const t = texto(render(h(Negocio, { d: { negocio: { ...n, metas: null } }, jwt: "j", recargar: () => {} })));
    assert.match(t, /metas mensuales todavía no están habilitadas/);
    assert.doesNotMatch(t, /migraci|\.sql|Supabase/i);
  });

  test("el origen se dice en palabras, no con el nombre del parámetro", () => {
    const venta = { id: "a", cliente: "Paula Demo", fecha: "2026-12-20", monto_usd: null, utm_source: "whatsapp", utm_medium: null };
    const html = render(h(Utm, { ventas: [venta, { ...venta, id: "b", utm_source: null }], alCompletar: () => {} }));
    assert.doesNotMatch(html, /utm_source/);
    assert.match(texto(html), /1 sin origen/);
  });
});

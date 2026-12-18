/**
 * NIVEL 1 — "Para hacer hoy", sin red. Prueba el modulo real (src/lib/tareas.ts).
 *
 * Lo que importa: los datos viejos van primero y apagan "dias sin publicar",
 * un dato que falta no inventa tareas, las fechas son de Chile y nunca hay mas
 * de 3 tareas.
 */
import test, { before, describe } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register("./_hook.mjs", import.meta.url);

let t;
before(async () => { t = await import("../src/lib/tareas.ts"); });

const base = (extra = {}) => ({
  hoy: "2026-12-18", snapshot: "2026-12-18", ultimaPublicacion: "2026-12-16",
  equipo: true, metas: "cargadas", mes: "diciembre", ...extra,
});

describe("tareasDeHoy", () => {
  test("al día: sin tareas", () => {
    assert.deepEqual(t.tareasDeHoy(base()), []);
  });

  test("4 días sin publicar sugiere publicar, con destino distinto para equipo y alumno", () => {
    const [equipo] = t.tareasDeHoy(base({ ultimaPublicacion: "2026-12-14" }));
    assert.equal(equipo.id, "publicar");
    assert.match(equipo.titulo, /4 días/);
    assert.equal(equipo.accion.href, "#mesa");
    const [alumno] = t.tareasDeHoy(base({ ultimaPublicacion: "2026-12-14", equipo: false }));
    assert.equal(alumno.accion.href, "#piezas");
  });

  test("3 días todavía no es tarea (umbral en UMBRALES)", () => {
    assert.equal(t.UMBRALES.diasSinPublicar, 4);
    assert.deepEqual(t.tareasDeHoy(base({ ultimaPublicacion: "2026-12-15" })), []);
  });

  test("datos viejos van primero y apagan 'días sin publicar'", () => {
    const r = t.tareasDeHoy(base({ snapshot: "2026-12-10", ultimaPublicacion: "2026-12-01" }));
    assert.equal(r[0].id, "datos-viejos");
    assert.match(r[0].detalle, /8 días/);
    assert.ok(!r.some((x) => x.id === "publicar"));
  });

  test("sin fecha de publicación no se inventa la tarea de publicar (null ≠ 0)", () => {
    assert.deepEqual(t.tareasDeHoy(base({ ultimaPublicacion: null })), []);
  });

  test("metas vacías solo para el equipo; sin migración no es tarea", () => {
    assert.equal(t.tareasDeHoy(base({ metas: "vacias" }))[0].id, "metas");
    assert.deepEqual(t.tareasDeHoy(base({ metas: "vacias", equipo: false })), []);
    assert.deepEqual(t.tareasDeHoy(base({ metas: "sin_migracion" })), []);
  });

  test("en orden de prioridad y nunca más del tope", () => {
    const r = t.tareasDeHoy(base({ ultimaPublicacion: "2026-12-01", metas: "vacias" }));
    assert.deepEqual(r.map((x) => x.id), ["publicar", "metas"]);
    assert.ok(r.length <= t.UMBRALES.maximo);
  });

  test("datos viejos dicen qué hacer: el alumno va a Mi Instagram y sabe a quién escribir (NCE-064)", () => {
    const [alumno] = t.tareasDeHoy(base({ snapshot: "2026-12-14", equipo: false }));
    assert.equal(alumno.accion.href, "#instagram");
    assert.match(alumno.detalle, /escríbele al equipo/);
    const [equipo] = t.tareasDeHoy(base({ snapshot: "2026-12-14" }));
    assert.match(equipo.detalle, /sincronización/);
  });

  test("más de 6 meses sin publicar sigue siendo tarea (la fecha llega sin recorte)", () => {
    const [r] = t.tareasDeHoy(base({ ultimaPublicacion: "2026-03-01" }));
    assert.equal(r.id, "publicar");
    assert.match(r.titulo, /292 días/);
  });
});

describe("fechas de Chile", () => {
  test("a las 21:30 de Chile sigue siendo el mismo día, aunque en UTC ya sea mañana", () => {
    // 2026-12-19T00:30Z = 18 dic 21:30 en Santiago (UTC-3 en verano)
    assert.equal(t.hoyEnChile(new Date("2026-12-19T00:30:00Z")), "2026-12-18");
  });
  test("diasEntre cuenta fechas de calendario", () => {
    assert.equal(t.diasEntre("2026-12-14", "2026-12-18"), 4);
    assert.equal(t.diasEntre("x", "2026-12-18"), null);
  });
});

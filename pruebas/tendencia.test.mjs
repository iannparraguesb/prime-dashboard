/**
 * NIVEL 1 — trazado de series en el tiempo (src/lib/trazado.ts), sin navegador.
 *
 * Reglas que protege: el eje X va por fecha real (los snapshots llegan con huecos),
 * un null corta la linea y nunca se dibuja como 0, con menos de 2 puntos no hay
 * tendencia, y la referencia entra en el dominio Y.
 */
import test, { before, describe } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register("./_hook.mjs", import.meta.url);

let m;
before(async () => {
  m = await import("../src/lib/trazado.ts");
});

const SIN_MARGEN = { margen: { izq: 0, der: 0, arr: 0, aba: 0 } };

describe("N1 · trazado de tendencia", () => {
  test("sin puntos o con uno solo con valor, vacio", () => {
    assert.equal(m.trazado([], 200, 100).vacio, true);
    const uno = m.trazado([{ fecha: "2026-12-01", valor: 10 }], 200, 100);
    assert.equal(uno.vacio, true);
    assert.deepEqual(uno.segmentos, []);
    // Se conserva el unico valor para poder decir "por ahora hay una sola".
    assert.equal(uno.min, 10);
    // Dos fechas pero una sola con valor: sigue siendo vacio.
    const conNull = m.trazado([{ fecha: "2026-12-01", valor: 10 }, { fecha: "2026-12-02", valor: null }], 200, 100);
    assert.equal(conNull.vacio, true);
  });

  test("un null en medio corta la linea en 2 tramos", () => {
    const t = m.trazado(
      [
        { fecha: "2026-12-01", valor: 10 },
        { fecha: "2026-12-02", valor: 12 },
        { fecha: "2026-12-03", valor: null },
        { fecha: "2026-12-04", valor: 11 },
        { fecha: "2026-12-05", valor: 15 },
      ],
      400,
      100,
    );
    assert.equal(t.vacio, false);
    assert.equal(t.segmentos.length, 2);
    assert.equal(t.areas.length, 2);
    for (const d of t.segmentos) assert.equal((d.match(/M/g) ?? []).length, 1, "cada tramo arranca con un solo M");
    assert.equal(t.puntos.length, 4, "el null no es un punto");
  });

  test("null no es 0: el minimo y el dominio salen solo de los valores", () => {
    const t = m.trazado(
      [
        { fecha: "2026-12-01", valor: 100 },
        { fecha: "2026-12-02", valor: null },
        { fecha: "2026-12-03", valor: 120 },
      ],
      300,
      100,
      SIN_MARGEN,
    );
    assert.equal(t.min, 100);
    assert.equal(t.max, 120);
    assert.ok(t.dominio[0] > 0, "el dominio no baja a 0 por un null");
    assert.ok(t.puntos.every((p) => p.valor !== 0));
    // Dos puntos sueltos (sin vecino con valor): no hay linea, son puntos aislados.
    assert.equal(t.segmentos.length, 0);
    assert.equal(t.aislados.length, 2);
  });

  test("el eje X va por fecha real, no por indice", () => {
    // 1 dic, 2 dic, 11 dic: el tercer punto queda 9 veces mas lejos que el segundo.
    const t = m.trazado(
      [
        { fecha: "2026-12-11", valor: 3 },
        { fecha: "2026-12-01", valor: 1 },
        { fecha: "2026-12-02", valor: 2 },
      ],
      1000,
      100,
      SIN_MARGEN,
    );
    const [a, b, c] = t.puntos;
    assert.deepEqual(t.puntos.map((p) => p.fecha), ["2026-12-01", "2026-12-02", "2026-12-11"], "ordena por fecha");
    assert.equal(a.x, 0);
    assert.equal(c.x, 1000);
    assert.equal(b.x, 100);
    // Instantes con hora (snapshots cada ~8 h) tambien se ubican por tiempo.
    const h = m.trazado(
      [
        { fecha: "2026-12-01T00:00:00Z", valor: 1 },
        { fecha: "2026-12-01T06:00:00Z", valor: 2 },
        { fecha: "2026-12-02T00:00:00Z", valor: 3 },
      ],
      240,
      100,
      SIN_MARGEN,
    );
    assert.equal(h.puntos[1].x, 60);
    // Los ticks se reparten por tiempo y van de borde a borde.
    assert.equal(t.ticksX[0].x, 0);
    assert.equal(t.ticksX[t.ticksX.length - 1].x, 1000);
  });

  test("la referencia entra en el dominio Y y queda dentro del grafico", () => {
    const puntos = [
      { fecha: "2026-12-01", valor: 10 },
      { fecha: "2026-12-08", valor: 20 },
    ];
    const sin = m.trazado(puntos, 200, 100, SIN_MARGEN);
    const con = m.trazado(puntos, 200, 100, { ...SIN_MARGEN, referencia: 50 });
    assert.ok(con.dominio[1] >= 50, "el tope del dominio cubre la meta");
    assert.ok(sin.dominio[1] < 50);
    assert.ok(con.yReferencia >= 0 && con.yReferencia <= 100, "la linea de referencia se ve");
    assert.equal(con.max, 20, "max sigue siendo el de los datos");
    assert.equal(sin.yReferencia, null);
  });

  test("un solo valor repetido no divide por 0", () => {
    const t = m.trazado(
      [
        { fecha: "2026-12-01", valor: 7 },
        { fecha: "2026-12-05", valor: 7 },
        { fecha: "2026-12-09", valor: 7 },
      ],
      200,
      100,
      SIN_MARGEN,
    );
    assert.equal(t.vacio, false);
    assert.ok(t.dominio[1] > t.dominio[0]);
    for (const p of t.puntos) {
      assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
      assert.equal(p.y, 50, "linea plana al medio");
    }
    assert.ok(!t.segmentos[0].includes("NaN"));
    // Serie plana en 0: tampoco divide por 0.
    const cero = m.trazado([{ fecha: "2026-12-01", valor: 0 }, { fecha: "2026-12-02", valor: 0 }], 200, 100);
    assert.ok(!cero.segmentos[0].includes("NaN"));
  });

  test("dos puntos en la misma fecha no dividen por 0 en X", () => {
    const t = m.trazado([{ fecha: "2026-12-01", valor: 1 }, { fecha: "2026-12-01", valor: 2 }], 200, 100, SIN_MARGEN);
    assert.ok(t.puntos.every((p) => p.x === 100));
    assert.equal(t.ticksX.length, 1);
  });

  test("fechas ilegibles se descartan y valores no finitos cuentan como null", () => {
    const t = m.trazado(
      [
        { fecha: "no-es-fecha", valor: 99 },
        { fecha: "2026-12-01", valor: 1 },
        { fecha: "2026-12-02", valor: Number.NaN },
        { fecha: "2026-12-03", valor: 3 },
        { fecha: "2026-12-04", valor: 4 },
      ],
      300,
      100,
    );
    assert.equal(t.max, 4, "el 99 de la fecha ilegible no entra");
    assert.equal(t.aislados.length, 1, "el NaN corta como un null");
    assert.equal(t.segmentos.length, 1);
  });

  test("masCercano elige el punto mas proximo en X", () => {
    assert.equal(m.masCercano([{ x: 0 }, { x: 50 }, { x: 100 }], 70), 1);
    assert.equal(m.masCercano([], 10), -1);
  });
});

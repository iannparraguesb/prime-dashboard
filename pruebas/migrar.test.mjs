// scripts/migrar.mjs: que migraciones se aplican solas al llegar a main. Sin base ni red:
// la puerta a la base (`bd`) esta simulada.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { LINEA_BASE, migrar, numeroDe, planear } from "../scripts/migrar.mjs";

const arch = (...nombres) => nombres.map((nombre) => ({ nombre, sha: `sha-${nombre}` }));
const REPO = arch("0001_base.sql", "0013_alumnos.sql", "0021_lote.sql", "0022_inmutable.sql", "0025_bajas.sql", "0026_ranking.sql");

/** Base simulada. `registro`: null = la tabla no existe todavia. */
function base({ registro = null, senal = 1, falla = null } = {}) {
  const estado = { registro: registro && new Map(registro), sql: [], aplicadas: [] };
  const bd = {
    consultar(sql) {
      if (sql.includes("to_regclass")) return estado.registro ? "t\n" : "f\n";
      if (sql.includes("pg_trigger")) return `${senal}\n`;
      return [...estado.registro].map(([n, s]) => `${n}|${s ?? ""}`).join("\n");
    },
    ejecutar(sql) {
      estado.sql.push(sql);
      if (sql.includes("create table")) estado.registro ??= new Map();
      if (sql.startsWith("insert into private.migracion_aplicada")) for (const m of sql.matchAll(/\('([^']+)', '([^']+)'\)/g)) estado.registro.set(m[1], m[2] === "linea_base" ? null : m[2]);
    },
    aplicar(nombre) { if (nombre === falla) throw new Error(`ERROR en ${nombre}`); estado.aplicadas.push(nombre); },
  };
  return { bd, estado };
}
const callado = () => {};

test("primera corrida: lo anterior a la linea base se anota sin ejecutarse y solo corre lo nuevo", () => {
  const { bd, estado } = base();
  const r = migrar({ archivos: REPO, bd, decir: callado });
  // 0013 y 0021 deshacen cambios posteriores si se reaplican (NCE-026): no pueden ejecutarse nunca.
  assert.deepEqual(estado.aplicadas, ["0025_bajas.sql", "0026_ranking.sql"]);
  assert.deepEqual(r.lineaBase, ["0001_base.sql", "0013_alumnos.sql", "0021_lote.sql", "0022_inmutable.sql"]);
  assert.equal(estado.registro.get("0013_alumnos.sql"), null);
  assert.equal(estado.registro.get("0025_bajas.sql"), "sha-0025_bajas.sql");
  assert.equal(estado.registro.size, 6);
});

test("segunda corrida: no hay nada pendiente y no se ejecuta nada", () => {
  const { bd, estado } = base();
  migrar({ archivos: REPO, bd, decir: callado });
  estado.aplicadas.length = 0; estado.sql.length = 0;
  const r = migrar({ archivos: REPO, bd, decir: callado });
  assert.deepEqual([r.pendientes, estado.aplicadas, estado.sql], [[], [], []]);
});

test("una migracion nueva se aplica aunque su numero sea menor que la ultima aplicada", () => {
  // Con agentes en paralelo la 0024 puede mergearse despues de la 0025.
  const { bd, estado } = base();
  migrar({ archivos: REPO, bd, decir: callado });
  estado.aplicadas.length = 0;
  migrar({ archivos: [...REPO, ...arch("0024_tardia.sql")], bd, decir: callado });
  assert.deepEqual(estado.aplicadas, ["0024_tardia.sql"]);
});

test("si una falla, corta ahi: no se anota y la siguiente no corre", () => {
  const { bd, estado } = base({ falla: "0025_bajas.sql" });
  assert.throws(() => migrar({ archivos: REPO, bd, decir: callado }), /0025_bajas/);
  assert.deepEqual(estado.aplicadas, []);
  assert.equal(estado.registro.has("0025_bajas.sql"), false);
  assert.equal(estado.registro.has("0026_ranking.sql"), false);
  // Al corregirla, la corrida siguiente la retoma.
  const otra = base({ registro: estado.registro });
  migrar({ archivos: REPO, bd: otra.bd, decir: callado });
  assert.deepEqual(otra.estado.aplicadas, ["0025_bajas.sql", "0026_ranking.sql"]);
});

test("si la base no tiene la linea base, no anota nada ni aplica nada", () => {
  const { bd, estado } = base({ senal: 0 });
  assert.throws(() => migrar({ archivos: REPO, bd, decir: callado }), /linea base/);
  assert.deepEqual([estado.aplicadas, estado.sql, estado.registro], [[], [], null]);
});

test("modo plan: dice lo pendiente y no cambia nada, ni crea el registro", () => {
  const { bd, estado } = base();
  const r = migrar({ archivos: REPO, bd, plan: true, decir: callado });
  assert.deepEqual(r.pendientes, ["0025_bajas.sql", "0026_ranking.sql"]);
  assert.deepEqual([estado.aplicadas, estado.sql, estado.registro], [[], [], null]);
});

test("una migracion vieja sin registro despues de la primera corrida no se aplica sola", () => {
  const registradas = new Map([["0013_alumnos.sql", null], ["0025_bajas.sql", "x"]]);
  assert.throws(() => planear(REPO, registradas), /anteriores a la linea base.*0001_base\.sql/s);
});

test("editar una migracion ya aplicada no la vuelve a correr: se avisa", () => {
  const { bd, estado } = base();
  migrar({ archivos: REPO, bd, decir: callado });
  estado.aplicadas.length = 0;
  const editado = REPO.map((a) => (a.nombre === "0025_bajas.sql" ? { ...a, sha: "otro" } : a));
  const dicho = [];
  const r = migrar({ archivos: editado, bd, decir: (t) => dicho.push(t) });
  assert.deepEqual([r.cambiadas, estado.aplicadas], [["0025_bajas.sql"], []]);
  assert.match(dicho.join("\n"), /0025_bajas\.sql cambio despues de aplicarse/);
  // Las de la linea base no tienen huella: cambiarles el encabezado (REEMPLAZADA) no avisa.
  assert.deepEqual(planear(REPO.map((a) => ({ ...a, sha: "z" })), new Map(REPO.map((a) => [a.nombre, null]))).cambiadas, []);
});

test("un nombre fuera de formato detiene todo antes de tocar la base", () => {
  assert.throws(() => planear(arch("0027 con espacio.sql"), new Map()), /fuera del formato/);
  assert.ok(Number.isNaN(numeroDe("x.sql")));
});

test("la linea base calza con el repo: la 0022 existe y la 0025 queda como pendiente", () => {
  const reales = readdirSync(new URL("../supabase/migrations/", import.meta.url)).filter((f) => f.endsWith(".sql"));
  const p = planear(reales.map((nombre) => ({ nombre, sha: "x" })), null);
  assert.ok(p.lineaBase.some((n) => numeroDe(n) === LINEA_BASE), "la migracion de la linea base tiene que estar en el repo");
  assert.ok(p.pendientes.every((n) => numeroDe(n) > LINEA_BASE));
  assert.ok(p.pendientes.includes("0025_quitar_acceso_alumnos.sql"));
});

// De punta a punta: scripts/migrar.mjs con psql de verdad contra un Postgres desechable
// (PRUEBA_DB_URL). Lo corre el job `migrador` de CI. No es un *.test.mjs: sin esa base no
// hay nada que probar, y la logica pura ya esta en pruebas/migrar.test.mjs.
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const URL_BD = process.env.PRUEBA_DB_URL;
if (!URL_BD) { console.log("Sin PRUEBA_DB_URL: se omite (corre en el job `migrador` de CI)."); process.exit(0); }

const psql = (sql) => {
  const r = spawnSync("psql", [URL_BD, "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
const dir = mkdtempSync(join(tmpdir(), "migraciones-"));
const migrar = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL("../scripts/migrar.mjs", import.meta.url)), ...args],
  { encoding: "utf8", env: { ...process.env, SUPABASE_DB_URL: URL_BD, MIGRACIONES_DIR: dir } });
const anotadas = () => psql("select string_agg(archivo || ':' || origen, ',' order by archivo) from private.migracion_aplicada");
const paso = (texto) => console.log(`✔ ${texto}`);

// Una base "de antes del registro": tiene lo de la linea base, aplicado a mano.
psql("drop schema if exists private cascade; drop table if exists public.pieza, public.nueva, public.a_medias, public.tardia cascade;");
writeFileSync(join(dir, "0013_vieja_que_no_se_puede_repetir.sql"), "create table public.no_deberia_existir (id int);\n");
writeFileSync(join(dir, "0022_base.sql"), "select 1;\n");
writeFileSync(join(dir, "0025_nueva.sql"), "begin;\ncreate table if not exists public.nueva (id int primary key);\ndo $$ begin raise notice '0025: tabla lista'; end $$;\ncommit;\n");
writeFileSync(join(dir, "0026_falla.sql"), "begin;\ncreate table public.a_medias (id int);\nselect 1/0;\ncommit;\n");

let r = migrar("--plan");
assert.equal(r.status, 1, r.stdout + r.stderr);
assert.match(r.stderr, /linea base supone aplicada la 0022/);
paso("sin la señal de la linea base se detiene, tambien en modo plan");

psql("create table public.pieza (post_id text primary key, cuenta_id text); create function public.f_t() returns trigger language plpgsql as $$ begin return new; end $$; create trigger pieza_cuenta_inmutable before update of cuenta_id on public.pieza for each row execute function public.f_t();");

r = migrar("--plan");
assert.equal(r.status, 0, r.stderr);
assert.match(r.stdout, /Pendientes \(2\): 0025_nueva\.sql, 0026_falla\.sql/);
assert.equal(psql("select to_regclass('private.migracion_aplicada') is null"), "t");
paso("modo plan lista lo pendiente y no crea ni el registro");

r = migrar();
assert.equal(r.status, 1, "la 0026 falla a proposito");
assert.match(r.stdout, /0025: tabla lista/, "los avisos de la migracion se muestran");
assert.match(r.stderr, /division by zero/);
assert.ok(!(r.stdout + r.stderr).includes(URL_BD), "la cadena de conexion nunca se imprime");
assert.equal(anotadas(), "0013_vieja_que_no_se_puede_repetir.sql:linea_base,0022_base.sql:linea_base,0025_nueva.sql:automatica");
assert.equal(psql("select to_regclass('public.no_deberia_existir') is null"), "t", "lo anterior a la linea base no se ejecuta");
assert.equal(psql("select to_regclass('public.nueva') is not null"), "t");
assert.equal(psql("select to_regclass('public.a_medias') is null"), "t", "la que fallo no deja cambios a medias");
paso("primera corrida: anota la linea base sin ejecutarla, aplica la nueva y corta en la que falla");

writeFileSync(join(dir, "0026_falla.sql"), "begin;\ncreate table if not exists public.a_medias (id int);\ncommit;\n");
writeFileSync(join(dir, "0024_tardia.sql"), "create table if not exists public.tardia (id int);\n");
r = migrar();
assert.equal(r.status, 0, r.stderr);
assert.match(r.stdout, /Pendientes \(2\): 0024_tardia\.sql, 0026_falla\.sql/);
assert.equal(psql("select count(*) from private.migracion_aplicada where origen = 'automatica'"), "3");
paso("al corregirla se retoma, y una con numero menor que llega despues tambien se aplica");

r = migrar();
assert.equal(r.status, 0, r.stderr);
assert.match(r.stdout, /No hay migraciones pendientes/);
paso("la corrida siguiente no hace nada");

assert.equal(psql("select has_table_privilege('public', 'private.migracion_aplicada', 'select')"), "f");
assert.equal(psql("select relrowsecurity from pg_class where oid = 'private.migracion_aplicada'::regclass"), "t");
paso("el registro no queda legible para public y tiene RLS");
console.log("Migrador: todo bien.");

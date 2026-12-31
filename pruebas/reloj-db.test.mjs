// supabase/reloj_vigia.sql contra Postgres real (PGlite). pg_cron, pg_net y vault no existen ahí:
// se reemplazan por tablas con la misma firma, y se ejecuta de verdad lo que quedó programado.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const ARCHIVO = await readFile(new URL("../supabase/reloj_vigia.sql", import.meta.url), "utf8");
const SQL = ARCHIVO.replace(/^create extension.*$/gm, "");

const db = new PGlite();
await db.exec(`
  create role anon nologin; create role authenticated nologin;
  create schema cron; create schema net; create schema vault;
  create table cron.job (jobid bigint generated always as identity, jobname text unique, schedule text, command text, active boolean default true);
  create function cron.schedule(n text, s text, c text) returns bigint language sql as
    $$ insert into cron.job (jobname, schedule, command) values (n, s, c)
       on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command returning jobid $$;
  create function cron.unschedule(id bigint) returns boolean language sql as $$ delete from cron.job where jobid = id returning true $$;
  create table net.pedidos (id bigint generated always as identity, url text, body jsonb, headers jsonb);
  create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000)
    returns bigint language sql as $$ insert into net.pedidos (url, body, headers) values (url, body, headers) returning id $$;
  create table vault.secrets (id uuid default gen_random_uuid(), name text unique, secret text);
  create view vault.decrypted_secrets as select id, name, secret as decrypted_secret from vault.secrets;
  select cron.schedule('vigia-llamadas', '5,35 * * * *', 'select 1');`);

const trabajos = async () => (await db.query("select jobname, schedule, command from cron.job order by jobname")).rows;
const pedidos = async () => (await db.query("select * from net.pedidos order by id")).rows;

/** Lo que hace la pantalla de Vault: guardar o cambiar el secreto. */
const enVault = (t) => db.query("insert into vault.secrets (name, secret) values ('gh_vigia_token', $1) on conflict (name) do update set secret = excluded.secret", [t]);

test("el archivo no pide ni crea el token: con DDL, Postgres anota en su log todo lo que se envía", () => {
  const codigo = ARCHIVO.replace(/^\s*--.*$/gm, "");
  assert.doesNotMatch(codigo, /PEGA_AQUI|create_secret|update_secret|insert into vault/i);
  // El único github_pat_ es el patrón que revisa el formato.
  assert.deepEqual(codigo.match(/'[^']*github_pat_[^']*'/g).filter((x) => !/^'\^|no es un token/.test(x)), []);
});

test("sin el secreto en Vault, o con uno que no es un token, no programa nada y dice qué hacer", async () => {
  await assert.rejects(db.exec(SQL), /Falta el secreto gh_vigia_token en Vault/);
  for (const malo of ["ghp_otro", "github_pat_con espacio", "github_pat_salto\n"]) {
    await enVault(malo);
    await assert.rejects(db.exec(SQL), (e) => /no es un token de GitHub/.test(e.message) && !e.message.includes(malo));
  }
  assert.deepEqual((await trabajos()).map((t) => t.jobname), ["vigia-llamadas"]);
});

test("correrlo dos veces deja cuatro relojes, usa el token vigente de Vault y borra el reloj viejo", async () => {
  await enVault("github_pat_viejo");
  await db.exec(SQL);
  await db.exec(SQL);
  await enVault("github_pat_nuevo");
  assert.deepEqual((await trabajos()).map((t) => t.jobname), ["reloj-diario", "reloj-instagram", "reloj-ventas-panel", "reloj-ventas-vigia"]);
  assert.deepEqual((await db.query("select secret from vault.secrets")).rows, [{ secret: "github_pat_nuevo" }]);
});

test("cada reloj pide un workflow que existe, con entradas que ese workflow declara", async () => {
  for (const t of await trabajos()) {
    if (t.jobname === "reloj-diario") continue;
    await db.exec(t.command);
  }
  const p = await pedidos();
  assert.deepEqual(p.map((x) => [x.url.split("/workflows/")[1], x.body]), [
    ["sync-instagram.yml/dispatches", { ref: "main", inputs: {} }],
    ["sync-ventas.yml/dispatches", { ref: "main", inputs: {} }],
    ["sync-ventas.yml/dispatches", { ref: "main", inputs: { vigia: "true" } }],
  ]);
  assert.ok(p.every((x) => x.headers.Authorization === "Bearer github_pat_nuevo"));
  for (const x of [...p.map((y) => y.url.split("/workflows/")[1].split("/")[0]), "sync-diario.yml"]) {
    const ruta = new URL(`../.github/workflows/${x}`, import.meta.url);
    assert.ok(existsSync(ruta), x);
    assert.match(await readFile(ruta, "utf8"), /workflow_dispatch:/);
  }
  assert.match(await readFile(new URL("../.github/workflows/sync-ventas.yml", import.meta.url), "utf8"), /inputs:\s+vigia:/);
});

test("el diario corre una vez al día, a las 06:40 de Chile, en verano y en invierno", async () => {
  const { schedule, command } = (await trabajos()).find((t) => t.jobname === "reloj-diario");
  assert.equal(schedule, "40 9,10 * * *");
  for (const [dia, horaUtc] of [["2026-12-30", 9], ["2026-07-01", 10]]) {
    const antes = (await pedidos()).length;
    for (const h of [9, 10]) await db.exec(command.replace("now()", `'${dia}T${String(h).padStart(2, "0")}:40:00Z'::timestamptz`));
    assert.equal((await pedidos()).length - antes, 1, dia);
    const { rows } = await db.query(`select extract(hour from '${dia}T${String(horaUtc).padStart(2, "0")}:40:00Z'::timestamptz at time zone 'America/Santiago')::int h`);
    assert.equal(rows[0].h, 6);
  }
});

test("una sesión del panel no puede disparar workflows", async () => {
  for (const rol of ["anon", "authenticated"]) {
    await db.exec(`set role ${rol}`);
    try { await assert.rejects(db.query("select reloj.disparar('sync-ventas.yml')"), /permission denied/); }
    finally { await db.exec("reset role"); }
  }
});

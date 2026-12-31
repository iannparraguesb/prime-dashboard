/**
 * 0026 — v_pieza_tasa busca la ultima metrica de cada pieza con la clave primaria.
 *
 * Tres cosas se prueban contra Postgres real (PGlite):
 *  (a) la migracion se aplica dos veces y conserva invoker, columnas y permisos;
 *  (b) EQUIVALENCIA: con datos incomodos (varias cuentas, empates de fecha entre
 *      windsor y api, piezas sin metrica, fuera de ventana, nulos), v_pieza_tasa y las
 *      cuatro que cuelgan de ella devuelven exactamente lo mismo que con la
 *      definicion anterior, para el equipo, para un alumno y para Espia;
 *  (c) con un volumen parecido al real, leer UNA cuenta no recorre pieza_metrica (NCE-025).
 *
 * La base se arma con las migraciones de verdad (0001, 0002, 0004, 0013, 0018, 0022),
 * no con una replica a mano (NCE-023). Lo unico escrito aca es lo que 0006 aplico en
 * produccion sin dejar el cuerpo en el repo: `en_ventana`.
 */
import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const leer = (m) => readFile(new URL(`../supabase/migrations/${m}`, import.meta.url), "utf8");
const [M0001, M0002, M0004, M0008, M0009, M0010, M0013, M0018, M0022, M0026] = await Promise.all([
  "0001_esquema_contenido.sql", "0002_vistas_security_invoker.sql", "0004_vistas_con_miniatura.sql",
  "0008_multiusuario_instagram.sql", "0009_endurecer_permisos_multiusuario.sql",
  "0010_endurecer_permisos_tablas_historicas.sql", "0013_alumnos_instagram.sql",
  "0018_espia_alumnos.sql", "0022_pieza_cuenta_inmutable.sql", "0026_ranking_por_cuenta.sql",
].map(leer));

const U = { leo: "00000000-0000-4000-8000-0000000000e0", ana: "00000000-0000-4000-8000-00000000000a" };
const WS = "10000000-0000-4000-8000-00000000000a";
const VISTAS = ["v_pieza_ultima", "v_pieza_tasa", "v_base_formato", "v_pieza_ranking", "v_pilar_rendimiento", "v_efecto_palabra_clave"];

// Lo que Supabase trae puesto y lo que se creo fuera de las migraciones versionadas.
const SUPABASE = `
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth, public to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
  create schema vault;
  create table vault.secrets (id uuid primary key default gen_random_uuid(), secret text, name text unique);
  create view vault.decrypted_secrets as select id, name, secret as decrypted_secret from vault.secrets;
  create function vault.create_secret(new_secret text, new_name text default null, new_description text default '')
    returns uuid language sql as $$ insert into vault.secrets (secret, name) values (new_secret, new_name) returning id $$;
  create function vault.update_secret(secret_id uuid, new_secret text default null)
    returns void language sql as $$ update vault.secrets set secret = new_secret where id = secret_id $$;
`;
const PRODUCCION = `
  alter table public.pieza add column if not exists thumb_path text, add column if not exists thumb_origen text, add column if not exists thumb_bajada_en timestamptz;
  create table public.usuario (id uuid primary key, rol text not null);
  alter table public.usuario enable row level security;
  create function public.es_autorizado() returns boolean language sql stable security definer set search_path = public
    as $$ select exists (select 1 from usuario where id = auth.uid()) $$;
  create function public.puede_editar() returns boolean language sql stable security definer set search_path = public
    as $$ select exists (select 1 from usuario where id = auth.uid() and rol in ('admin', 'editor')) $$;
  do $$ declare t text; begin
    foreach t in array array['cuenta','cuenta_metrica','pieza','pieza_metrica','pilar','pieza_pilar','audiencia_snapshot','historia','historia_metrica','config'] loop
      execute format('drop policy if exists %I on public.%I', 'lectura_' || t, t);
      execute format('create policy %I on public.%I for select to authenticated using (public.es_autorizado())', 'lectura_' || t, t);
    end loop; end $$;
  create table public.cuenta_vigilada (
    id uuid primary key default gen_random_uuid(), username text not null unique, url text, nombre text, nota text,
    agregada_por uuid references public.usuario(id), agregada_en timestamptz not null default now(),
    activa boolean not null default true, estado text not null default 'pendiente', ultimo_error text, analizada_en timestamptz);
`;
// 0006 agrego en_ventana y la sumo a apto_ranking; el cuerpo solo existe en produccion.
const CON_VENTANA = M0004.replace(
  "(u.alcance >= (select valor from config where clave = 'piso_alcance'))",
  `(p.fecha_publicacion >= current_date - make_interval(months => (select valor from config where clave = 'ventana_meses')::int)) as en_ventana,
  (u.alcance >= (select valor from config where clave = 'piso_alcance')
    and p.fecha_publicacion >= current_date - make_interval(months => (select valor from config where clave = 'ventana_meses')::int))`);
assert.notEqual(CON_VENTANA, M0004);

async function base() {
  const db = new PGlite();
  await db.exec(SUPABASE);
  await db.exec(M0001); await db.exec(M0002);
  await db.exec(PRODUCCION);
  await db.exec("insert into public.config (clave, valor, nota) values ('ventana_meses', 12, 'x') on conflict (clave) do nothing");
  await db.exec(CON_VENTANA);
  for (const m of [M0008, M0009, M0010, M0013, M0018, M0022]) await db.exec(m);
  await db.exec(`
    insert into auth.users (id, email) values ('${U.leo}', 'leo@x'), ('${U.ana}', 'ana@x');
    insert into public.usuario values ('${U.leo}', 'admin');
    insert into public.workspace (id, nombre, slug) values ('${WS}', 'A', 'alumna-a');
    insert into public.workspace_miembro (workspace_id, usuario_id, rol, estado) values ('${WS}', '${U.ana}', 'propietario', 'activo');
    insert into public.instagram_conexion (workspace_id, instagram_user_id, username, estado, conectada_por) values ('${WS}', 'ig-ana', 'ana', 'activa', '${U.ana}');
    insert into public.cuenta (id, username, es_propia) values ('ig-leo', 'leo', true), ('ig-ana', 'ana', false), ('ig-beto', 'beto', false), ('externa:rival', 'rival', false), ('externa:otro', 'otro', false);
    insert into public.cuenta_vigilada (username, activa, workspace_id) values ('rival', true, '${WS}');
    insert into public.pilar (nombre) values ('Precio'), ('Mitos') on conflict do nothing;
  `);
  return db;
}

/** Ejecuta como lo hace PostgREST: rol authenticated y el `sub` del JWT. */
async function como(db, uid, sql) {
  await db.exec(`begin; set local role authenticated; select set_config('request.jwt.claim.sub', '${uid}', true)`);
  try { return (await db.query(sql)).rows; } finally { await db.exec("rollback"); }
}

const porQuien = async (db) => {
  const salida = {};
  for (const [quien, uid] of Object.entries(U)) for (const v of VISTAS) {
    // El texto de la fila completa: compara columnas, orden, tipos y nulos.
    salida[`${quien}:${v}`] = (await como(db, uid, `select x::text as f from public.${v} x order by 1`)).map((r) => r.f);
  }
  return salida;
};
const columnas = async (db) => (await db.query(`
  select table_name, ordinal_position, column_name, data_type from information_schema.columns
  where table_schema = 'public' and table_name = any($1) order by 1, 2`, [VISTAS])).rows;
const permisos = async (db) => (await db.query(`
  select c.relname, c.relacl::text as acl, c.reloptions::text as op from pg_class c
  where c.relnamespace = 'public'::regnamespace and c.relname = any($1) order by 1`, [VISTAS])).rows;

describe("0026: ranking por cuenta", () => {
  test("mismas filas que la definición anterior, y se aplica dos veces sin cambiar nada más", async () => {
    const db = await base();
    await db.exec(`
      insert into public.pieza (post_id, cuenta_id, fecha_publicacion, formato, primera_linea, pide_palabra_clave)
      select c.pre || i, c.id, current_date - (i * 37 % 700), (array['REEL','CARRUSEL','IMAGEN','OTRO'])[1 + i % 4], 'linea ' || i,
             case i % 3 when 0 then true when 1 then false end
      from (values ('leo-', 'ig-leo', 60), ('ana-', 'ig-ana', 40), ('beto-', 'ig-beto', 25), ('riv-', 'externa:rival', 30), ('otr-', 'externa:otro', 10)) c(pre, id, n),
           generate_series(1, c.n) i;
      -- Una de cada 9 piezas queda sin metrica. De 1 a 4 fechas; en las pares, dos fuentes el mismo dia (empate).
      insert into public.pieza_metrica (post_id, fecha_snapshot, fuente, alcance, vistas, guardados, compartidos, comentarios, likes, visitas_perfil, metricas_faltantes)
      select p.post_id, current_date - d, f.fuente,
             case when p.cuenta_id like 'externa:%' or h % 11 = 0 then null else h % 4000 end, h % 9000,
             case when p.cuenta_id like 'externa:%' or h % 7 = 0 then null else h % 90 end, h % 40, h % 25, h % 300, h % 12,
             case when h % 7 = 0 then array['guardados'] else '{}' end
      from (select *, row_number() over (order by post_id) as n from public.pieza) p
      cross join lateral generate_series(0, (n % 4)::int) d
      cross join (values ('windsor'), ('api')) f(fuente)
      cross join lateral (select abs(hashtext(p.post_id || d || f.fuente)) as h) x
      where p.n % 9 <> 0 and (f.fuente = case when p.n % 5 = 0 then 'windsor' else 'api' end or d % 2 = 0);
      insert into public.pieza_pilar select post_id, case when length(post_id) % 2 = 0 then 'Precio' else 'Mitos' end from public.pieza where right(post_id, 1) in ('1','2','5');
    `);
    const [antes, cAntes, pAntes] = [await porQuien(db), await columnas(db), await permisos(db)];

    // Que los datos de verdad ejerciten los casos: si no, la igualdad no prueba nada.
    const uno = async (sql) => Number((await db.query(sql)).rows[0].n);
    assert.ok(await uno("select count(*) n from public.pieza p where not exists (select 1 from public.pieza_metrica m where m.post_id = p.post_id)") > 0, "faltan piezas sin métrica");
    assert.ok(await uno("select count(*) n from (select post_id from public.pieza_metrica m where fecha_snapshot = (select max(fecha_snapshot) from public.pieza_metrica x where x.post_id = m.post_id) group by 1 having count(*) = 2) t") > 0, "faltan empates de fecha");
    assert.ok(await uno("select count(*) n from public.v_pieza_ranking where not en_ventana") > 0, "faltan piezas fuera de ventana");
    for (const v of VISTAS) assert.ok(antes[`leo:${v}`].length > 0, `${v} vacía para el equipo`);
    assert.ok(antes["ana:v_pieza_ultima"].some((f) => f.includes("ana-")) && antes["ana:v_pieza_ultima"].some((f) => f.includes("riv-")), "la alumna debe ver lo suyo y su Espía");
    assert.ok(!antes["ana:v_pieza_ultima"].some((f) => /leo-|beto-|otr-/.test(f)));

    for (const vez of [1, 2]) {
      await db.exec(M0026);
      assert.deepEqual(await porQuien(db), antes, `filas distintas en la aplicación ${vez}`);
      assert.deepEqual(await columnas(db), cAntes);
    }
    const pDespues = await permisos(db);
    assert.deepEqual(pDespues.map((x) => x.acl), pAntes.map((x) => x.acl), "cambiaron los permisos");
    for (const x of pDespues) assert.match(x.op ?? "", /security_invoker=(on|true)/, `${x.relname} perdió security_invoker`);
    await assert.rejects(() => db.exec("begin; set local role anon; select * from public.v_pieza_ultima; commit"), /permission denied/);
    await db.exec("rollback");

    const { rows: [v] } = await db.query("select pg_get_viewdef('public.v_pieza_tasa'::regclass, true) as d");
    assert.match(v.d, /LATERAL/, "la definición nueva no quedó instalada");
  });

  test("si la vista no tiene la forma esperada, se detiene y no cambia nada", async () => {
    const db = await base();
    const definicion = async () => (await db.query("select pg_get_viewdef('public.v_pieza_tasa'::regclass, true) as d")).rows[0].d;
    const cuerpo = (await definicion()).replace("JOIN v_pieza_ultima u ON u.post_id = p.post_id", "LEFT JOIN v_pieza_ultima u ON u.post_id = p.post_id AND u.alcance > 0");
    await db.exec(`create or replace view public.v_pieza_tasa with (security_invoker = on) as ${cuerpo}`);
    const antes = await definicion();
    await assert.rejects(() => db.exec(M0026), /no tiene la forma esperada/);
    await db.exec("rollback");
    assert.equal(await definicion(), antes);
  });

  test("con volumen real, leer una cuenta no recorre pieza_metrica (NCE-025)", async () => {
    const db = await base();
    // ~4.400 piezas y ~48.000 metricas, el 30 % de Leo, como en produccion.
    await db.exec(`
      insert into public.pieza (post_id, cuenta_id, fecha_publicacion, formato)
      select 'p' || i, case when i % 10 < 3 then 'ig-leo' when i % 10 < 5 then 'ig-ana' when i % 10 < 7 then 'ig-beto' else 'externa:rival' end,
             current_date - (i % 2500), (array['REEL','CARRUSEL','IMAGEN'])[1 + i % 3] from generate_series(1, 4400) i;
      insert into public.pieza_metrica (post_id, fecha_snapshot, fuente, alcance, guardados, compartidos, likes)
      select 'p' || i, current_date - d, 'api', 400 + (i * 7 + d) % 5000, i % 80, i % 30, i % 200 from generate_series(1, 4400) i, generate_series(0, 10) d;
      analyze public.pieza; analyze public.pieza_metrica; analyze public.config;
    `);
    const CONSULTAS = {
      dashboard: "select * from public.v_pieza_ranking where cuenta_id = 'ig-leo' and en_ventana is true order by post_id",
      catalogo: "select * from public.v_pieza_ranking where cuenta_id = 'ig-leo' and fecha_publicacion >= current_date - 90 order by fecha_publicacion desc limit 24",
      base: "select * from public.v_base_formato where cuenta_id = 'ig-leo'",
      historico: "select * from public.v_pieza_ranking where cuenta_id = 'ig-leo' order by post_id",
      pilares: "select * from public.v_pilar_rendimiento where cuenta_id = 'ig-leo'",
    };
    const medir = async (uid, sql) => {
      const [f] = await como(db, uid, `explain (analyze, format json) ${sql}`);
      const [{ Plan: plan, "Execution Time": ms }] = f["QUERY PLAN"];
      let filas = 0, completo = false;
      const mirar = (n) => {
        if (n["Relation Name"] === "pieza_metrica") {
          filas += (n["Actual Rows"] + (n["Rows Removed by Filter"] ?? 0)) * n["Actual Loops"];
          if (n["Node Type"] === "Seq Scan") completo = true;
        }
        for (const h of n.Plans ?? []) mirar(h);
      };
      mirar(plan);
      return { filas: Math.round(filas), completo, ms };
    };
    const deAna = CONSULTAS.dashboard.replace("ig-leo", "ig-ana");
    const correr = async () => {
      const r = { alumna: await medir(U.ana, deAna) };
      for (const [k, sql] of Object.entries(CONSULTAS)) r[k] = await medir(U.leo, sql);
      return r;
    };
    const antes = await correr();
    await db.exec(M0026);
    const despues = await correr();
    if (process.env.VER_PLANES) console.log({ antes, despues });

    assert.ok(antes.dashboard.filas >= 48_000, "la definición vieja debería recorrer toda la tabla: la prueba no mide lo que dice");
    for (const [k, d] of Object.entries(despues)) {
      assert.equal(d.completo, false, `${k}: seq scan sobre pieza_metrica`);
      // La cuenta tiene 1.320 piezas y la vista se usa dos veces (pieza y mediana). El
      // orden por fuente mira hasta dos metricas por pieza para resolver el empate.
      assert.ok(d.filas <= 2 * 2 * 1320, `${k}: leyó ${d.filas} filas de pieza_metrica`);
    }
  });
});

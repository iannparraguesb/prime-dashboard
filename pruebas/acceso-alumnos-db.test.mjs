// Ejecuta 0025 (quitar y devolver el acceso de un alumno) contra Postgres real
// (PGlite), sobre la misma replica de produccion que la prueba de Espia, con las
// migraciones reales de alumnos (0008, 0009, 0013, 0016, 0017, 0018, 0020, 0021
// y 0022) aplicadas antes.
//
// Lo que tiene que pasar al quitar el acceso: el alumno deja de ver sus datos y
// su Espia, no puede volver a conectar Instagram ni crear otro workspace, su
// token desaparece de Vault, la sincronizacion y competencia lo dejan de lado,
// y nadie fuera de admin puede hacerlo. Al devolverlo, vuelve a poder conectar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const leer = (m) => readFile(new URL(`../supabase/migrations/${m}`, import.meta.url), 'utf8');
const PREVIAS = (await Promise.all([
  '0008_multiusuario_instagram.sql', '0009_endurecer_permisos_multiusuario.sql', '0013_alumnos_instagram.sql',
  '0016_invitaciones_alumnos.sql', '0017_pipeline_alumnos.sql',
].map(leer))).join('\n');
const DESPUES = await Promise.all([
  '0018_espia_alumnos.sql', '0020_sincronizacion_por_lotes.sql', '0021_invitaciones_en_lote.sql', '0022_pieza_cuenta_inmutable.sql',
].map(leer));
const M0025 = await leer('0025_quitar_acceso_alumnos.sql');

const SHIM = `
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key, email varchar(255), created_at timestamptz default now(), banned_until timestamptz);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated, service_role;
  grant usage on schema public to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

  create schema vault;
  create table vault.secrets (id uuid primary key default gen_random_uuid(), secret text, name text unique);
  create view vault.decrypted_secrets as select id, name, secret as decrypted_secret from vault.secrets;
  create function vault.create_secret(new_secret text, new_name text default null, new_description text default '')
    returns uuid language sql as $$ insert into vault.secrets (secret, name) values (new_secret, new_name) returning id $$;
  create function vault.update_secret(secret_id uuid, new_secret text default null)
    returns void language sql as $$ update vault.secrets set secret = new_secret where id = secret_id $$;
  revoke all on schema vault from public;

  create table public.usuario (id uuid primary key, rol text);
  create function public.es_autorizado() returns boolean language sql stable security definer set search_path = public
    as $$ select exists (select 1 from usuario where id = auth.uid()) $$;
  create function public.puede_editar() returns boolean language sql stable security definer set search_path = public
    as $$ select exists (select 1 from usuario where id = auth.uid() and rol in ('admin', 'editor')) $$;
  -- Restricciones como 0001 (username unico, FK de pieza): sin ellas la prueba de 0022 no veia que
  -- competencia chocaba con la cuenta propia antes de llegar al filtro (NCE-023, tercera vez).
  create table public.cuenta (id text primary key, username text not null unique, nombre text, es_propia boolean default false);
  create table public.cuenta_metrica (cuenta_id text, fecha_snapshot date, seguidores int);
  create table public.pieza (post_id text primary key, cuenta_id text not null references public.cuenta(id), pide_palabra_clave boolean);
  create table public.pieza_metrica (post_id text, fecha_snapshot date, alcance int, guardados int, likes int);
  create table public.pieza_pilar (post_id text, pilar text);
  create table public.historia (historia_id text primary key, cuenta_id text, publicado_en timestamptz);
  create table public.historia_metrica (historia_id text, alcance int);
  create table public.audiencia_snapshot (cuenta_id text, corte text, valor int);
  create table public.config (clave text primary key, valor text);
  create table public.pilar (nombre text primary key);
  create view public.v_pieza_ranking with (security_invoker = on) as
    select p.post_id, p.cuenta_id, p.pide_palabra_clave, true as apto_ranking,
           (m.guardados::numeric / nullif(m.alcance, 0)) as tasa_guardado, 0::numeric as tasa_compartido, m.alcance
    from public.pieza p join public.pieza_metrica m on m.post_id = p.post_id;
  create view public.v_pieza_ultima with (security_invoker = on) as
    select distinct on (post_id) * from public.pieza_metrica order by post_id, fecha_snapshot desc;
  do $$ declare t text; begin
    foreach t in array array['cuenta','cuenta_metrica','pieza','pieza_metrica','pieza_pilar','historia','historia_metrica','audiencia_snapshot','config','pilar','usuario'] loop
      execute format('alter table public.%I enable row level security', t);
      execute format('revoke all on public.%I from anon', t);
      execute format('revoke insert, update, delete on public.%I from authenticated', t);
      execute format('create policy lectura on public.%I for select to authenticated using (public.es_autorizado())', t);
    end loop; end $$;

  -- cuenta_vigilada como esta en produccion antes de 0018.
  create table public.cuenta_vigilada (
    id uuid primary key default gen_random_uuid(),
    username text not null unique,
    url text, nombre text, nota text,
    agregada_por uuid references public.usuario(id),
    agregada_en timestamptz not null default now(),
    activa boolean not null default true,
    estado text not null default 'pendiente',
    ultimo_error text, analizada_en timestamptz);
  alter table public.cuenta_vigilada enable row level security;
  revoke all on public.cuenta_vigilada from anon;
  create policy lectura on public.cuenta_vigilada for select to authenticated using (public.es_autorizado());
  create policy escritura on public.cuenta_vigilada for all to authenticated
    using (public.puede_editar()) with check (public.puede_editar());
  create function public.limitar_competidores() returns trigger language plpgsql as $$
  begin
    if new.activa and (select count(*) from public.cuenta_vigilada where activa and id <> new.id) >= 5 then
      raise exception 'Tope de 5 competidores activos';
    end if;
    return new;
  end $$;
  create trigger tope_competidores before insert or update on public.cuenta_vigilada
    for each row execute function public.limitar_competidores();
`;

const U = {
  leo: '00000000-0000-4000-8000-0000000000e0',
  lector: '00000000-0000-4000-8000-0000000000e1',
  ana: '00000000-0000-4000-8000-00000000000a',
  beto: '00000000-0000-4000-8000-00000000000b',
  sinIg: '00000000-0000-4000-8000-00000000000c',
  aMano: '00000000-0000-4000-8000-00000000000f', // creada en Supabase Auth, sin codigo
};
const WS = { A: '10000000-0000-4000-8000-00000000000a', B: '10000000-0000-4000-8000-00000000000b' };
const INV = {
  ana: '20000000-0000-4000-8000-00000000000a',
  beto: '20000000-0000-4000-8000-00000000000b',
  sinIg: '20000000-0000-4000-8000-00000000000c',
  pendiente: '20000000-0000-4000-8000-00000000000d',
  leo: '20000000-0000-4000-8000-0000000000e0',
};
const H = (c) => c.repeat(64);

const db = new PGlite();
await db.exec(SHIM);
await db.exec(PREVIAS);
await db.exec(`
  insert into auth.users (id, email) values ('${U.leo}','leo@x'),('${U.lector}','lector@x'),('${U.ana}','ana@x'),('${U.beto}','beto@x'),('${U.sinIg}','nuevo@x'),('${U.aMano}','carla.mano@x');
  insert into public.usuario values ('${U.leo}', 'admin'), ('${U.lector}', 'lectura');
  insert into public.workspace (id, nombre, slug, tipo) values ('${WS.A}','A','alumna-a','alumno'),('${WS.B}','B','alumno-b','alumno');
  insert into public.workspace_miembro (workspace_id, usuario_id, rol, estado) values
    ('${WS.A}','${U.ana}','propietario','activo'), ('${WS.B}','${U.beto}','propietario','activo');
  insert into public.instagram_conexion (id, workspace_id, instagram_user_id, username, estado, conectada_por) values
    ('30000000-0000-4000-8000-00000000000a','${WS.A}','ig-a','ana','activa','${U.ana}'),
    ('30000000-0000-4000-8000-00000000000b','${WS.B}','ig-b','beto','activa','${U.beto}');
  insert into vault.secrets (id, secret, name) values
    ('40000000-0000-4000-8000-00000000000a','token-ana','instagram_a'), ('40000000-0000-4000-8000-00000000000b','token-beto','instagram_b');
  insert into private.instagram_credencial (conexion_id, secreto_id) values
    ('30000000-0000-4000-8000-00000000000a','40000000-0000-4000-8000-00000000000a'),
    ('30000000-0000-4000-8000-00000000000b','40000000-0000-4000-8000-00000000000b');
  insert into public.cuenta (id, username, es_propia) values ('ig-leo','leo_opazo',true),('ig-a','ana',false),('ig-b','beto',false),('externa:rival','rival',false);
  insert into public.pieza values ('p-a','ig-a',false),('p-b','ig-b',false),('p-rival','externa:rival',null);
  insert into public.pieza_metrica values ('p-a','2026-11-01',100,5,9),('p-b','2026-11-01',200,1,3),('p-rival','2026-11-01',null,null,300);
  insert into public.invitacion_alumno (id, codigo_hash, nota, creado_por, expira_en, usado_por, usado_en) values
    ('${INV.ana}','${H('a')}','Ana','${U.leo}', now() + interval '14 days', '${U.ana}', now()),
    ('${INV.beto}','${H('b')}','Beto','${U.leo}', now() + interval '14 days', '${U.beto}', now()),
    ('${INV.sinIg}','${H('c')}','Sin Instagram','${U.leo}', now() + interval '14 days', '${U.sinIg}', now()),
    ('${INV.pendiente}','${H('d')}','Pendiente','${U.leo}', now() + interval '14 days', null, null),
    ('${INV.leo}','${H('e')}','Leo por error','${U.leo}', now() + interval '14 days', '${U.leo}', now());
`);
for (const m of DESPUES) await db.exec(m);
await db.exec(`
  -- Espia de Ana: una cuenta activa. Se inserta como el servicio (sin sesion), como la ingesta.
  insert into public.cuenta_vigilada (username, workspace_id, estado) values ('rival', '${WS.A}', 'listo');
`);
await db.exec(M0025);

async function sesion(rol, usuario, pasos) {
  await db.exec('begin');
  try {
    await db.exec(`set local role ${rol}`);
    await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [usuario ?? '']);
    const q = async (sql, params = []) => (await db.query(sql, params)).rows;
    return await pasos(q);
  } finally {
    await db.exec('rollback');
  }
}
const como = (usuario, pasos) => sesion('authenticated', usuario, pasos);
async function rechaza(q, sql, patron) {
  await q('savepoint intento');
  await assert.rejects(q(sql), patron);
  await q('rollback to savepoint intento');
}
const col = (rows, k) => rows.map((r) => r[k]).sort();
const quitar = (q, id) => q(`select public.quitar_acceso_alumno('${id}') as alumno`);
const devolver = (q, id) => q(`select public.devolver_acceso_alumno('${id}') as alumno`);

test('0025 se aplica dos veces sin error y deja una sola pipeline_alumnos', async () => {
  await db.exec(M0025);
  const { rows } = await db.query(`select count(*)::int as n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'pipeline_alumnos'`);
  assert.equal(rows[0].n, 1);
});

test('solo admin quita o devuelve el acceso', async () => {
  for (const u of [U.lector, U.ana, U.beto]) {
    await como(u, async (q) => {
      await rechaza(q, `select public.quitar_acceso_alumno('${INV.beto}')`, /sin_permiso/);
      await rechaza(q, `select public.devolver_acceso_alumno('${INV.beto}')`, /sin_permiso/);
    });
  }
  await sesion('anon', null, async (q) => {
    await rechaza(q, `select public.quitar_acceso_alumno('${INV.beto}')`, /permission denied/);
  });
});

test('un codigo sin usar no tiene a quien quitarle acceso, y una cuenta del equipo no se toca', async () => {
  await como(U.leo, async (q) => {
    await rechaza(q, `select public.quitar_acceso_alumno('${INV.pendiente}')`, /sin_cuenta/);
    await rechaza(q, `select public.quitar_acceso_alumno('00000000-0000-4000-8000-000000000000')`, /sin_cuenta/);
    await rechaza(q, `select public.quitar_acceso_alumno('${INV.leo}')`, /cuenta_del_equipo/);
    // Devolver tampoco: desbloquearia en Auth a alguien del equipo.
    await rechaza(q, `select public.devolver_acceso_alumno('${INV.leo}')`, /cuenta_del_equipo/);
  });
});

test('quitar el acceso corta datos, Espia, token, sincronizacion y competencia de ese alumno y de nadie mas', async () => {
  await como(U.leo, async (q) => {
    // Antes: Ana ve su cuenta y su competidor.
    await q(`select set_config('request.jwt.claim.sub', '${U.ana}', true)`);
    assert.deepEqual(col(await q('select post_id from public.pieza'), 'post_id'), ['p-a', 'p-rival']);
    await q(`select set_config('request.jwt.claim.sub', '${U.leo}', true)`);

    const [r] = await quitar(q, INV.ana);
    assert.equal(r.alumno, U.ana, 'devuelve el usuario para que el servidor lo bloquee en Auth');

    await q(`select set_config('request.jwt.claim.sub', '${U.ana}', true)`);
    for (const t of ['cuenta', 'pieza', 'pieza_metrica', 'cuenta_metrica', 'historia']) {
      assert.equal((await q(`select 1 from public.${t}`)).length, 0, `Ana ya no lee ${t}`);
    }
    assert.equal((await q('select public.mi_workspace_alumno() as w'))[0].w, null, 'sin Espia');
    await rechaza(q, `insert into public.cuenta_vigilada (username) values ('otro')`, /sin_workspace|row-level security/);
    await rechaza(q, 'select public.asegurar_workspace_alumno()', /workspace_suspendido/);

    // Beto sigue igual.
    await q(`select set_config('request.jwt.claim.sub', '${U.beto}', true)`);
    assert.deepEqual(col(await q('select post_id from public.pieza'), 'post_id'), ['p-b']);

    await q('reset role');
    assert.deepEqual(col(await q('select name from vault.secrets'), 'name'), ['instagram_b'], 'el token de Ana se borro');
    assert.equal((await q(`select count(*)::int as n from private.instagram_credencial`))[0].n, 1);
    assert.deepEqual(col(await q('select username from public.conexiones_para_sincronizar()'), 'username'), ['beto']);
    assert.equal((await q(`select activa from public.cuenta_vigilada where username = 'rival'`))[0].activa, false,
      'competencia (que lee cuenta_vigilada sin mirar el workspace) deja de consultar su lista');
    assert.equal((await q(`select estado from public.instagram_conexion where username = 'ana'`))[0].estado, 'revocada');
  });
});

test('un OAuth que Ana empezo antes de la baja no le devuelve el acceso al terminar', async () => {
  // El callback de Instagram llega despues, con service_role. Revocar la conexion no alcanza:
  // guardar_conexion_instagram la volveria a dejar 'activa'. Lo frena el workspace suspendido.
  await como(U.leo, async (q) => {
    await quitar(q, INV.ana);
    await q('set local role service_role');
    assert.equal((await q(`select estado from public.workspace where id = '${WS.A}'`))[0].estado, 'suspendido');
    await rechaza(q, `select public.guardar_conexion_instagram('${WS.A}', '${U.ana}', 'ig-a', 'ana', 'BUSINESS',
      'token-nuevo', now() + interval '60 days', array['instagram_business_basic'])`, /sin_permiso/);
  });
});

test('quitar el acceso a quien nunca conecto Instagram le impide crear su workspace despues', async () => {
  await como(U.leo, async (q) => {
    await quitar(q, INV.sinIg);
    await q(`select set_config('request.jwt.claim.sub', '${U.sinIg}', true)`);
    await rechaza(q, 'select public.asegurar_workspace_alumno()', /workspace_suspendido/);
  });
  // Y sin quitarle el acceso, si puede (la prueba anterior se deshizo).
  await como(U.sinIg, async (q) => {
    assert.ok((await q('select public.asegurar_workspace_alumno() as w'))[0].w);
  });
});

test('quitar dos veces no falla ni mueve la fecha; devolver reactiva y deja volver a conectar', async () => {
  await como(U.leo, async (q) => {
    await quitar(q, INV.ana);
    const [{ acceso_quitado_en: primera }] = await q(`select acceso_quitado_en from public.pipeline_alumnos() where id = '${INV.ana}'`);
    assert.ok(primera);
    await quitar(q, INV.ana);
    const [{ acceso_quitado_en: segunda }] = await q(`select acceso_quitado_en from public.pipeline_alumnos() where id = '${INV.ana}'`);
    assert.deepEqual(segunda, primera);

    const [r] = await devolver(q, INV.ana);
    assert.equal(r.alumno, U.ana);
    const [fila] = await q(`select acceso_quitado_en, instagram_estado from public.pipeline_alumnos() where id = '${INV.ana}'`);
    assert.equal(fila.acceso_quitado_en, null);
    assert.equal(fila.instagram_estado, 'revocada', 'el token se borro: tiene que volver a conectar');

    await q(`select set_config('request.jwt.claim.sub', '${U.ana}', true)`);
    assert.equal((await q('select public.asegurar_workspace_alumno() as w'))[0].w, WS.A, 'vuelve a su mismo workspace');
  });
});

test('la pipeline muestra a quien se le quito el acceso y la columna no la lee nadie mas', async () => {
  await como(U.leo, async (q) => {
    await quitar(q, INV.beto);
    const filas = await q('select id, acceso_quitado_en from public.pipeline_alumnos()');
    assert.deepEqual(filas.filter((f) => f.acceso_quitado_en).map((f) => f.id), [INV.beto]);
  });
  await como(U.lector, async (q) => {
    await rechaza(q, 'select * from public.pipeline_alumnos()', /sin_permiso/);
    await rechaza(q, 'select acceso_quitado_en from public.invitacion_alumno', /permission denied/);
  });
});

test('una baja a medias se ve: la pipeline dice si el inicio de sesion esta bloqueado', async () => {
  await como(U.leo, async (q) => {
    const fila = async () => (await q(`select acceso_quitado_en is not null as quitado, entrada_bloqueada from public.pipeline_alumnos() where id = '${INV.ana}'`))[0];
    assert.deepEqual(await fila(), { quitado: false, entrada_bloqueada: false });
    await quitar(q, INV.ana);
    // La base ya corto; Supabase Auth todavia no respondio (o fallo).
    assert.deepEqual(await fila(), { quitado: true, entrada_bloqueada: false });
    await q('reset role');
    await q(`update auth.users set banned_until = now() + interval '100 years' where id = '${U.ana}'`);
    await q('set local role authenticated');
    assert.deepEqual(await fila(), { quitado: true, entrada_bloqueada: true });
    await q('reset role');
    await q(`update auth.users set banned_until = now() - interval '1 day' where id = '${U.ana}'`);
    await q('set local role authenticated');
    assert.equal((await fila()).entrada_bloqueada, false, 'un bloqueo vencido ya no bloquea');
  });
});

test('una cuenta creada a mano, sin codigo, aparece y se le puede quitar y devolver el acceso', async () => {
  // Antes: entra como cualquier alumno.
  await como(U.aMano, async (q) => {
    assert.ok((await q('select public.asegurar_workspace_alumno() as w'))[0].w);
  });
  await como(U.leo, async (q) => {
    const filas = async () => (await q(`select id, nota, correo, sin_codigo, acceso_quitado_en from public.pipeline_alumnos()`));
    const antes = await filas();
    assert.deepEqual(antes.filter((f) => f.sin_codigo).map((f) => [f.id, f.nota, f.correo]), [[U.aMano, 'carla.mano', 'carla.mano@x']],
      'solo la cuenta a mano: ni el equipo ni quien uso un codigo se repiten');

    assert.equal((await quitar(q, U.aMano))[0].alumno, U.aMano);
    const despues = await filas();
    assert.equal(despues.length, antes.length, 'la fila no se duplica');
    assert.ok(despues.find((f) => f.id === U.aMano).acceso_quitado_en, 'conserva el id: reintentar desde una tabla vieja sirve');
    assert.equal((await quitar(q, U.aMano))[0].alumno, U.aMano);

    await q(`select set_config('request.jwt.claim.sub', '${U.aMano}', true)`);
    await rechaza(q, 'select public.asegurar_workspace_alumno()', /workspace_suspendido/);
    await q(`select set_config('request.jwt.claim.sub', '${U.leo}', true)`);
    await devolver(q, U.aMano);
    await q(`select set_config('request.jwt.claim.sub', '${U.aMano}', true)`);
    assert.ok((await q('select public.asegurar_workspace_alumno() as w'))[0].w);
  });
});

test('por el id de usuario no se llega a una cuenta del equipo ni a quien ya tiene su fila', async () => {
  await como(U.leo, async (q) => {
    for (const id of [U.lector, U.leo, U.ana]) await rechaza(q, `select public.quitar_acceso_alumno('${id}')`, /sin_cuenta/);
    await q('reset role');
    assert.equal((await q('select count(*)::int as n from public.invitacion_alumno'))[0].n, Object.keys(INV).length, 'no crea filas de mas');
  });
});

test('devolver el acceso a una cuenta borrada en Supabase lo dice y no cambia nada', async () => {
  await como(U.leo, async (q) => {
    await quitar(q, INV.sinIg);
    await q('reset role');
    await q(`delete from auth.users where id = '${U.sinIg}'`);
    await q('set local role authenticated');
    await rechaza(q, `select public.devolver_acceso_alumno('${INV.sinIg}')`, /cuenta_borrada/);
    const [f] = await q(`select correo, acceso_quitado_en from public.pipeline_alumnos() where id = '${INV.sinIg}'`);
    assert.equal(f.correo, null);
    assert.ok(f.acceso_quitado_en);
  });
});

test('ninguna funcion de 0025 queda para anon ni public, y todas fijan search_path', async () => {
  const { rows } = await db.query(`select p.proname, p.prosecdef, p.proconfig, has_function_privilege('anon', p.oid, 'execute') as anon,
      exists (select 1 from aclexplode(p.proacl) a where a.grantee = 0) as publico
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('quitar_acceso_alumno', 'devolver_acceso_alumno', 'asegurar_workspace_alumno', 'pipeline_alumnos')`);
  assert.equal(rows.length, 4, 'una sola firma de cada una');
  for (const f of rows) {
    assert.deepEqual([f.prosecdef, f.anon, f.publico], [true, false, false], f.proname);
    assert.ok(f.proconfig.some((c) => /^search_path=("")?$/.test(c)), f.proname);
  }
});

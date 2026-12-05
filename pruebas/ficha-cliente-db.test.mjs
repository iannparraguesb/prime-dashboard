// Ejecuta 0019 contra Postgres real (PGlite). Lo que tiene que ser imposible:
// que alguien que no es admin lea o escriba fichas o notas, que anon toque las
// tablas, que una nota se edite o se firme a nombre de otro, y que entren
// valores fuera de rango.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const M0019 = await readFile(new URL('../supabase/migrations/0019_ficha_cliente.sql', import.meta.url), 'utf8');

const SHIM = `
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth;
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated, service_role;
  grant usage on schema public to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  create table public.usuario (id uuid primary key, rol text);
  grant select on public.usuario to authenticated;
`;

const U = {
  admin: '00000000-0000-4000-8000-0000000000a1',
  otroAdmin: '00000000-0000-4000-8000-0000000000a2',
  lectura: '00000000-0000-4000-8000-0000000000b2',
};

const db = new PGlite();
await db.exec(SHIM);
await db.exec(M0019);
await db.exec(M0019); // idempotente: aplicarla dos veces no falla
await db.exec(`
  insert into public.usuario values ('${U.admin}', 'admin'), ('${U.otroAdmin}', 'admin'), ('${U.lectura}', 'lectura');
  insert into public.cliente_ficha (clave, nombre, plan) values ('ciro acuna', 'Ciro Acuña', 'Recomendado');
  insert into public.cliente_nota (clave, texto) values ('ciro acuna', 'Pagó la primera cuota');
`);

async function como(rol, usuario, sql, params = []) {
  await db.exec('begin');
  try {
    await db.exec(`set local role ${rol}`);
    if (usuario) await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [usuario]);
    return (await db.query(sql, params)).rows;
  } finally {
    await db.exec('rollback');
  }
}

test('admin lee, crea y edita la ficha; la firma la pone la sesión', async () => {
  assert.equal((await como('authenticated', U.admin, 'select * from public.cliente_ficha')).length, 1);
  const f = await como('authenticated', U.admin, `
    insert into public.cliente_ficha (clave, nombre, forma_pago, cuotas, pagado_usd, actualizado_por)
    values ('ana perez', 'Ana Pérez', 'transferencia', 3, 400, '${U.otroAdmin}')
    on conflict (clave) do update set cuotas = excluded.cuotas
    returning actualizado_por, cuotas`);
  assert.equal(f[0].actualizado_por, U.admin);
  const e = await como('authenticated', U.admin,
    "update public.cliente_ficha set pagado_usd = 1300, proximo_paso = 'Enviar acceso' where clave = 'ciro acuna' returning pagado_usd");
  assert.equal(Number(e[0].pagado_usd), 1300);
});

test('admin agrega y quita notas; no se pueden editar ni firmar a nombre de otro', async () => {
  const n = await como('authenticated', U.admin,
    `insert into public.cliente_nota (clave, tipo, texto, creado_por) values ('ciro acuna', 'objecion', 'Precio', '${U.otroAdmin}') returning creado_por`);
  assert.equal(n[0].creado_por, U.admin);
  await assert.rejects(como('authenticated', U.admin, "update public.cliente_nota set texto = 'x'"), /permission denied/);
  const q = await como('authenticated', U.admin, "delete from public.cliente_nota where clave = 'ciro acuna' returning id");
  assert.equal(q.length, 1);
});

test('lectura no ve ni escribe fichas ni notas', async () => {
  assert.equal((await como('authenticated', U.lectura, 'select * from public.cliente_ficha')).length, 0);
  assert.equal((await como('authenticated', U.lectura, 'select * from public.cliente_nota')).length, 0);
  await assert.rejects(como('authenticated', U.lectura,
    "insert into public.cliente_ficha (clave, nombre) values ('x', 'X')"), /row-level security/);
  await assert.rejects(como('authenticated', U.lectura,
    "insert into public.cliente_nota (clave, texto) values ('x', 'hola')"), /row-level security/);
  assert.equal((await como('authenticated', U.lectura, "delete from public.cliente_nota returning id")).length, 0);
});

test('anon no toca las tablas', async () => {
  await assert.rejects(como('anon', null, 'select * from public.cliente_ficha'), /permission denied/);
  await assert.rejects(como('anon', null, 'select * from public.cliente_nota'), /permission denied/);
});

test('rechaza valores fuera de rango', async () => {
  const malos = [
    "insert into public.cliente_ficha (clave, nombre, cuotas) values ('a', 'A', 0)",
    "insert into public.cliente_ficha (clave, nombre, forma_pago) values ('a', 'A', 'cripto')",
    "insert into public.cliente_ficha (clave, nombre, pagado_usd) values ('a', 'A', -1)",
    "insert into public.cliente_nota (clave, tipo, texto) values ('a', 'chisme', 'x')",
    "insert into public.cliente_nota (clave, texto) values ('a', '')",
  ];
  for (const sql of malos) await assert.rejects(como('authenticated', U.admin, sql), /check constraint/);
});

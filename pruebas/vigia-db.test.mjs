// Ejecuta 0023 contra Postgres real (PGlite): solo admin lee las citas, nadie del
// panel las escribe. Y el resumen que ve el panel sale bien.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const M = await readFile(new URL('../supabase/migrations/0023_vigia_llamadas.sql', import.meta.url), 'utf8');
const ADMIN = '00000000-0000-4000-8000-0000000000a1';
const LECTURA = '00000000-0000-4000-8000-0000000000b2';

const db = new PGlite();
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth;
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth, public to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  create table public.usuario (id uuid primary key, rol text);
  grant select on public.usuario to authenticated;`);
await db.exec(M);
await db.exec(M);
await db.exec(`insert into public.usuario values ('${ADMIN}', 'admin'), ('${LECTURA}', 'lectura')`);

async function como(rol, usuario, sql) {
  await db.exec('begin');
  try {
    await db.exec(`set local role ${rol}`);
    if (usuario) await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [usuario]);
    return (await db.query(sql)).rows;
  } finally { await db.exec('rollback'); }
}
const INSERTAR = `insert into public.negocio_cita (id, inicio, fin, calendario, nombre, estado)
  values ('c1', '2026-12-14T19:00Z', '2026-12-14T20:00Z', 'Cal', 'Ana', 'sin_resultado')`;

test('la ingesta escribe; un estado inventado no entra', async () => {
  await db.exec(`set role service_role; ${INSERTAR}; reset role;`);
  await assert.rejects(db.query(INSERTAR.replace("'c1'", "'c2'").replace('sin_resultado', 'quizas')), /check constraint/);
});

test('solo admin lee las citas', async () => {
  assert.equal((await como('authenticated', ADMIN, 'select * from public.negocio_cita')).length, 1);
  assert.equal((await como('authenticated', LECTURA, 'select * from public.negocio_cita')).length, 0);
  await assert.rejects(como('anon', null, 'select * from public.negocio_cita'), /permission denied/);
});

test('ni admin escribe desde el panel', async () => {
  for (const sql of [INSERTAR, "update public.negocio_cita set estado = 'cancelada'", 'delete from public.negocio_cita']) {
    await assert.rejects(como('authenticated', ADMIN, sql), /permission denied/);
  }
});

test('el resumen del panel trae lo pendiente, lo más nuevo primero', async () => {
  const { resumirCitas } = await import('../server.mjs');
  const c = (id, estado, inicio, revisada_en = '2026-12-15T10:00Z') => ({ id, estado, inicio, revisada_en, nombre: id, calendario: 'Cal' });
  const r = resumirCitas([c('a', 'sin_resultado', '2026-12-10'), c('b', 'con_resultado', '2026-12-11'),
    c('d', 'sin_resultado', '2026-12-12', '2026-12-15T12:00Z'), c('e', 'por_tener', '2026-12-20')]);
  assert.deepEqual([r.sin_resultado.map((x) => x.id), r.proximas, r.revisada_en], [['d', 'a'], 1, '2026-12-15T12:00Z']);
  assert.equal(resumirCitas(null), null);
});

-- Ficha de cada cliente del pipeline de Ventas. Aditiva e idempotente.
--
-- El sheet del setter y GHL siguen siendo la fuente de las ventas y del monto.
-- Esta ficha guarda lo que ninguna de las dos tiene: cómo se pagó, cuánto va
-- pagado, el próximo paso y una bitácora de notas. Solo admin la lee y la
-- edita, igual que el resto de la pestaña.
--
-- La clave es el nombre normalizado (minúsculas, sin tildes ni signos), la
-- misma llave con que el panel une el sheet y GHL en una tarjeta.

create table if not exists public.cliente_ficha (
  clave           text primary key check (length(clave) between 1 and 160),
  nombre          text not null check (length(nombre) between 1 and 160),
  plan            text check (plan is null or length(plan) between 1 and 80),
  fecha_cierre    date,
  forma_pago      text check (forma_pago is null or forma_pago in ('mercado_pago', 'transferencia', 'tarjeta', 'efectivo', 'otro')),
  cuotas          integer check (cuotas is null or cuotas between 1 and 36),
  pagado_usd      numeric check (pagado_usd is null or (pagado_usd >= 0 and pagado_usd < 1000000)),
  proximo_paso    text check (proximo_paso is null or length(proximo_paso) between 1 and 300),
  proximo_fecha   date,
  actualizado_en  timestamptz not null default now(),
  actualizado_por uuid default auth.uid()
);

create table if not exists public.cliente_nota (
  id         uuid primary key default gen_random_uuid(),
  clave      text not null check (length(clave) between 1 and 160),
  tipo       text not null default 'nota' check (tipo in ('nota', 'llamada', 'objecion', 'pago')),
  texto      text not null check (length(texto) between 1 and 2000),
  autor      text check (autor is null or length(autor) <= 160),
  creado_en  timestamptz not null default now(),
  creado_por uuid default auth.uid()
);
create index if not exists cliente_nota_clave on public.cliente_nota (clave, creado_en desc);

create or replace function public.cliente_ficha_tocar() returns trigger language plpgsql as $$
begin
  new.actualizado_en := now();
  new.actualizado_por := auth.uid();
  return new;
end $$;
drop trigger if exists cliente_ficha_tocar on public.cliente_ficha;
create trigger cliente_ficha_tocar before insert or update on public.cliente_ficha
  for each row execute function public.cliente_ficha_tocar();

-- Quien escribe la nota lo pone la sesión, no el cliente.
create or replace function public.cliente_nota_firmar() returns trigger language plpgsql as $$
begin
  new.creado_en := now();
  new.creado_por := auth.uid();
  return new;
end $$;
drop trigger if exists cliente_nota_firmar on public.cliente_nota;
create trigger cliente_nota_firmar before insert on public.cliente_nota
  for each row execute function public.cliente_nota_firmar();

alter table public.cliente_ficha enable row level security;
alter table public.cliente_nota enable row level security;
revoke all on public.cliente_ficha, public.cliente_nota from anon;
revoke truncate, references, trigger on public.cliente_ficha, public.cliente_nota from authenticated;
grant select, insert, update, delete on public.cliente_ficha to authenticated;
-- La bitácora no se edita: se agrega o se quita.
revoke update on public.cliente_nota from authenticated;
grant select, insert, delete on public.cliente_nota to authenticated;

do $$
declare
  t text;
  accion text;
begin
  foreach t in array array['cliente_ficha', 'cliente_nota'] loop
    foreach accion in array array['select', 'insert', 'update', 'delete'] loop
      execute format('drop policy if exists %I on public.%I', t || '_admin_' || accion, t);
    end loop;
  end loop;
end $$;

create policy cliente_ficha_admin_select on public.cliente_ficha for select to authenticated
  using (exists (select 1 from public.usuario u where u.id = (select auth.uid()) and u.rol = 'admin'));
create policy cliente_ficha_admin_insert on public.cliente_ficha for insert to authenticated
  with check (exists (select 1 from public.usuario u where u.id = (select auth.uid()) and u.rol = 'admin'));
create policy cliente_ficha_admin_update on public.cliente_ficha for update to authenticated
  using (exists (select 1 from public.usuario u where u.id = (select auth.uid()) and u.rol = 'admin'))
  with check (exists (select 1 from public.usuario u where u.id = (select auth.uid()) and u.rol = 'admin'));
create policy cliente_ficha_admin_delete on public.cliente_ficha for delete to authenticated
  using (exists (select 1 from public.usuario u where u.id = (select auth.uid()) and u.rol = 'admin'));

create policy cliente_nota_admin_select on public.cliente_nota for select to authenticated
  using (exists (select 1 from public.usuario u where u.id = (select auth.uid()) and u.rol = 'admin'));
create policy cliente_nota_admin_insert on public.cliente_nota for insert to authenticated
  with check (exists (select 1 from public.usuario u where u.id = (select auth.uid()) and u.rol = 'admin'));
create policy cliente_nota_admin_delete on public.cliente_nota for delete to authenticated
  using (exists (select 1 from public.usuario u where u.id = (select auth.uid()) and u.rol = 'admin'));

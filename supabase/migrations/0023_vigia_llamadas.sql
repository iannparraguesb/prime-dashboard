-- Vigía del calendario: qué pasó con cada cita de Leo. Aditiva e idempotente.
--
-- La escribe solo la ingesta (ingesta/tools/vigia_llamadas.py, service_role).
-- El panel la lee para mostrar las llamadas que ya pasaron y nadie anotó.
-- Tiene nombres de prospectos: la lee solo admin, igual que negocio_*.
-- No guarda email, teléfono ni el id del contacto.

create table if not exists public.negocio_cita (
  id          text primary key,
  inicio      timestamptz not null,
  fin         timestamptz not null,
  calendario  text not null,
  nombre      text,
  estado      text not null check (estado in ('por_tener', 'esperando', 'con_resultado', 'sin_resultado', 'reagendada', 'cancelada')),
  resultado   text,
  fuente      text check (fuente is null or fuente in ('sheet', 'ghl')),
  etapa_ghl   text,
  motivo      text,
  revisada_en timestamptz not null default now()
);
create index if not exists negocio_cita_inicio on public.negocio_cita (inicio);

alter table public.negocio_cita enable row level security;
revoke all on public.negocio_cita from anon;
revoke insert, update, delete, truncate, references, trigger on public.negocio_cita from authenticated;
grant select on public.negocio_cita to authenticated;

drop policy if exists negocio_cita_admin_lee on public.negocio_cita;
create policy negocio_cita_admin_lee on public.negocio_cita for select to authenticated
  using (exists (select 1 from public.usuario u where u.id = (select auth.uid()) and u.rol = 'admin'));

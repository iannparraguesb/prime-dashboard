-- Una publicacion propia (de Leo o de un alumno) nunca pasa a ser de un
-- "competidor". Idempotente. Requiere 0001 y 0018.
--
-- El agujero (evaluacion de seguridad, 2026-12-12): `pieza.post_id` es la clave
-- primaria sola, y ig_competencia.py hace upsert por post_id escribiendo
-- cuenta_id = 'externa:<usuario>'. Si un alumno agrega en Espia a @leo o a otro
-- alumno, business_discovery devuelve las mismas publicaciones (mismo ID) que ya
-- guardo la ingesta propia: el upsert las reasignaba a 'externa:leo' y la policy
-- alumno_espia de 0018 le abria al alumno TODAS sus metricas privadas (alcance,
-- guardados, visitas al perfil). De paso, el dueno dejaba de verlas en su panel.
--
-- Tres capas, para que un error en una no reabra el agujero:
--   1. ig_competencia.py no analiza una cuenta propia como competidor y no envia
--      publicaciones que ya pertenecen a una cuenta propia.
--   2. Este trigger: si algo intenta pasar una publicacion propia a 'externa:', la
--      base lo rechaza con 'pieza_ajena' (falla a la vista en vez de filtrar datos
--      en silencio). Entre dos cuentas propias (una publicacion colaborativa que
--      Instagram devuelve en las dos) se conserva el dueno original sin fallar:
--      rechazarla tumbaba el lote entero de la carga de Leo o del alumno. De
--      'externa:' a propia SI se permite: es la ingesta propia recuperando lo suyo.
--   3. La policy alumno_espia de pieza_metrica solo muestra filas sin metricas
--      privadas (alcance y guardados nulos): competencia nunca las escribe, asi
--      que una fila de la ingesta propia queda ilegible aunque se cruce por un
--      camino que no previmos (p. ej. un alumno que cambio de @).
--
-- Ademas, cuenta.username deja de ser unico global (0001) y pasa a ser unico
-- por tipo: una 'externa:x' y la cuenta propia de x pueden convivir. Con el
-- unico global, vigilar a @x antes de que x conectara su Instagram le impedia a
-- x conectar (23505), y vigilar a @leo tumbaba la corrida de competencia.
--
-- Reparacion: devuelve a su dueno las publicaciones que ya se cruzaron. Una fila
-- 'externa:<usuario>' cuyo usuario es una cuenta propia ES de esa cuenta (son sus
-- publicaciones, leidas por la puerta equivocada).

begin;

-- El nombre de la restriccion en produccion puede no ser el que pone Postgres por
-- defecto (el esquema real no esta en el repo, A-01): se busca por su definicion.
do $$
declare r record;
begin
  for r in
    select c.conname from pg_constraint c
    where c.conrelid = 'public.cuenta'::regclass and c.contype = 'u'
      and c.conkey = array[(select a.attnum from pg_attribute a
                            where a.attrelid = 'public.cuenta'::regclass and a.attname = 'username')]::smallint[]
  loop
    execute format('alter table public.cuenta drop constraint %I', r.conname);
  end loop;
end $$;
create unique index if not exists cuenta_username_propia on public.cuenta (username) where id not like 'externa:%';
create unique index if not exists cuenta_username_externa on public.cuenta (username) where id like 'externa:%';

create or replace function public.pieza_proteger_cuenta() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.cuenta_id is distinct from new.cuenta_id and old.cuenta_id not like 'externa:%' then
    if new.cuenta_id like 'externa:%' then
      raise exception 'pieza_ajena'; -- sin detalle: el mensaje puede terminar en un log publico
    end if;
    new.cuenta_id := old.cuenta_id; -- colaborativa entre dos cuentas propias: queda con su primer dueno
  end if;
  return new;
end $$;
revoke all on function public.pieza_proteger_cuenta() from public, anon, authenticated;

drop trigger if exists pieza_cuenta_inmutable on public.pieza;
create trigger pieza_cuenta_inmutable before update of cuenta_id on public.pieza
  for each row execute function public.pieza_proteger_cuenta();

drop policy if exists alumno_espia on public.pieza_metrica;
create policy alumno_espia on public.pieza_metrica for select to authenticated
  using (alcance is null and guardados is null
         and post_id in (select p.post_id from public.pieza p
                         where p.cuenta_id in (select unnest(public.mis_cuentas_espia()))));

-- Las mediciones que dejo competencia sobre publicaciones propias (solo likes y
-- comentarios) taparian la ultima medicion real en v_pieza_ultima: se borran.
delete from public.pieza_metrica m
 using public.pieza p, public.cuenta c
 where m.post_id = p.post_id
   and c.id not like 'externa:%' and c.username is not null
   and p.cuenta_id = 'externa:' || lower(c.username)
   and m.alcance is null and m.guardados is null;

update public.pieza p
   set cuenta_id = c.id
  from public.cuenta c
 where c.id not like 'externa:%'
   and c.username is not null
   and p.cuenta_id = 'externa:' || lower(c.username);

commit;

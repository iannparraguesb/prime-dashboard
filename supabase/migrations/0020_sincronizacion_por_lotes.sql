-- Sincronizacion de alumnos por lotes, para que el volumen de alumnos no
-- choque con el timeout de 20 minutos de sync-instagram.yml. Idempotente.
-- Requiere 0013.
--
-- Hoy ig_alumnos.py sincroniza TODO alumno activo, uno por uno, en un solo job
-- de GitHub Actions con limite de tiempo fijo. Con pocos alumnos no se nota;
-- con muchos, una corrida que no alcanza a terminar deja sin sincronizar a los
-- ultimos de la lista, y el orden de la funcion no estaba definido: dependia
-- del plan del motor.
--
-- Este cambio no toca el aislamiento ni los permisos: sigue siendo solo
-- service_role y devuelve las mismas columnas. Agrega dos cosas:
--
--   1. Orden explicito por "ultimo intento": quien lleva mas tiempo sin que lo
--      intentemos entra primero, y quien nunca se intento va antes que todos.
--      El intento se marca ANTES de sincronizar (marcar_intento_sincronizacion),
--      no al terminar: si GitHub mata el job a mitad de un alumno (timeout), no
--      corre ningun `except` ni se registra nada. Ordenando por el resultado,
--      ese alumno quedaba primero en cada corrida, lo volvian a matar, y el resto
--      de la cola no tenia turno nunca (evaluacion de backend 2026-12-12). Igual
--      con un alumno en 'error': su intento fallido lo manda al final.
--
--   2. `p_limite` opcional. Nulo = sin tope, el comportamiento de siempre. Con
--      valor, el job procesa un subconjunto por corrida y el resto entra en la
--      siguiente, en vez de competir todos contra el mismo timeout.
--
-- Se puede aplicar ANTES o DESPUES de desplegar el codigo: ig_alumnos.py solo
-- manda p_limite cuando se le pasa --maximo, asi que la llamada sin argumentos
-- funciona con la funcion vieja y con la nueva.
--
-- CREATE OR REPLACE no puede cambiar la lista de argumentos: crearia una
-- sobrecarga y dejaria la vieja viva con sus grants. Por eso se dropea la de
-- cero argumentos. En una transaccion, para que el job horario nunca vea la
-- base sin la funcion.

begin;

alter table public.instagram_conexion add column if not exists ultimo_intento_en timestamptz;

create or replace function public.marcar_intento_sincronizacion(p_conexion uuid)
returns void language sql security definer set search_path = '' as $$
  update public.instagram_conexion set ultimo_intento_en = now() where id = p_conexion
$$;
revoke all on function public.marcar_intento_sincronizacion(uuid) from public, anon, authenticated;
grant execute on function public.marcar_intento_sincronizacion(uuid) to service_role;

drop function if exists public.conexiones_para_sincronizar();

create or replace function public.conexiones_para_sincronizar(p_limite integer default null)
returns table (conexion_id uuid, instagram_user_id text, username text, token text,
               token_expira_en timestamptz, token_actualizado_en timestamptz)
language sql security definer set search_path = '' as $$
  select c.id, c.instagram_user_id, c.username, s.decrypted_secret, c.token_expira_en,
         coalesce(cr.rotada_en, cr.creado_en)
  from public.instagram_conexion c
  join public.workspace w on w.id = c.workspace_id and w.estado = 'activo'
  join private.instagram_credencial cr on cr.conexion_id = c.id
  join vault.decrypted_secrets s on s.id = cr.secreto_id::uuid
  where c.estado in ('activa', 'error')
  order by c.ultimo_intento_en asc nulls first, c.id
  limit p_limite
$$;
revoke all on function public.conexiones_para_sincronizar(integer) from public, anon, authenticated;
grant execute on function public.conexiones_para_sincronizar(integer) to service_role;

-- La cola: mismo orden que conexiones_para_sincronizar.
create index if not exists ix_instagram_conexion_cola on public.instagram_conexion (ultimo_intento_en nulls first, id)
  where estado in ('activa', 'error');
-- Historias se consultan por cuenta (panel y RLS de alumnos). Sin este indice,
-- cada carga de Historias recorre toda la tabla a medida que crece el volumen.
create index if not exists ix_historia_cuenta on public.historia (cuenta_id, publicado_en desc);

commit;

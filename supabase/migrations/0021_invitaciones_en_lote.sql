-- REEMPLAZADA en parte por 0025: pipeline_alumnos (agrega acceso_quitado_en). NO volver a aplicar este archivo sobre una base
-- que ya tiene 0025: falla con "cannot change return type of existing function".
-- Invitar a varios alumnos de una vez. Aditiva e idempotente. Requiere 0016 y 0017.
--
-- Hasta ahora un admin creaba un codigo por alumno, de a uno. Para una camada
-- entera eso es un clic y una copia por persona. Esta funcion crea hasta 50
-- codigos en una sola transaccion: o entran todos o no entra ninguno, asi no
-- queda media lista invitada si algo falla a mitad de camino.
--
-- Mismas reglas que crear_invitacion_alumno (0016): solo admin, a la base llega
-- el HASH y nunca el codigo, y la vigencia va de 1 a 60 dias. Devuelve el hash
-- de cada fila para que el servidor empareje cada codigo con su alumno (dos
-- alumnos pueden llamarse igual): es el mismo hash que el servidor acaba de
-- mandar, no expone nada que quien llama no tenga ya.
--
-- Se puede aplicar antes o despues de desplegar el codigo: crear UN codigo
-- sigue usando la funcion de 0016. Mientras falte esta, invitar a varios
-- responde "necesita completar la configuracion de la base de datos".

begin;

create or replace function public.crear_invitaciones_alumnos(p_hashes text[], p_notas text[], p_dias integer default 14)
returns table (id uuid, codigo_hash text, expira_en timestamptz)
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.usuario u where u.id = auth.uid() and u.rol = 'admin') then
    raise exception 'sin_permiso';
  end if;
  if p_hashes is null or p_notas is null
     or coalesce(cardinality(p_hashes), 0) < 1 or cardinality(p_hashes) > 50
     or cardinality(p_hashes) <> coalesce(cardinality(p_notas), 0) then
    raise exception 'lote_invalido';
  end if;
  if exists (select 1 from unnest(p_hashes) as h(valor) where h.valor is null or h.valor !~ '^[0-9a-f]{64}$') then
    raise exception 'codigo_invalido';
  end if;
  if p_dias is null or p_dias < 1 or p_dias > 60 then raise exception 'vigencia_invalida'; end if;
  return query
    insert into public.invitacion_alumno as i (codigo_hash, nota, creado_por, expira_en)
    select t.h, btrim(t.n), auth.uid(), now() + make_interval(days => p_dias)
    from unnest(p_hashes, p_notas) as t(h, n)
    returning i.id, i.codigo_hash, i.expira_en;
end $$;
revoke all on function public.crear_invitaciones_alumnos(text[], text[], integer) from public, anon;
grant execute on function public.crear_invitaciones_alumnos(text[], text[], integer) to authenticated;

-- Seguimiento (0017): mostraba solo los ultimos 200 codigos. Con mas alumnos
-- que eso, los primeros desaparecian de la unica tabla donde el equipo ve quien
-- conecto y quien no. Mismas columnas y mismos permisos; cambia el tope (1.000,
-- el maximo de filas por respuesta de la API) y se agrega un desempate para que
-- los codigos de un mismo lote, que comparten hora de creacion, no cambien de
-- orden entre una carga y la siguiente.
--
-- Rendimiento (evaluacion de base de datos 2026-12-12): el lateral filtraba solo
-- por usuario_id y recorria workspace_miembro entera por cada invitacion, y se
-- calculaba para TODAS las invitaciones antes del limit (3.000 x 3.000: 908 ms en
-- PGlite). Ahora se recortan primero las 1.000 invitaciones y el lateral filtra
-- estado = 'activo', que usa el indice parcial workspace_miembro_usuario de 0008
-- (74 ms). De paso deja de mostrar membresias deshabilitadas.
create or replace function public.pipeline_alumnos()
returns table (
  id uuid,
  nota text,
  creado_en timestamptz,
  expira_en timestamptz,
  usado_en timestamptz,
  revocado_en timestamptz,
  correo text,
  instagram_username text,
  instagram_estado text,
  ultima_sincronizacion timestamptz,
  instagram_error text
) language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.usuario u where u.id = auth.uid() and u.rol = 'admin') then
    raise exception 'sin_permiso';
  end if;
  return query
    with i as (
      select x.* from public.invitacion_alumno x
      order by x.creado_en desc, x.nota, x.id
      limit 1000
    )
    select i.id, i.nota, i.creado_en, i.expira_en, i.usado_en, i.revocado_en,
           au.email::text, c.username, c.estado, c.ultima_sincronizacion, c.ultimo_error_publico
    from i
    left join auth.users au on au.id = i.usado_por
    left join lateral (
      select ic.username, ic.estado, ic.ultima_sincronizacion, ic.ultimo_error_publico
      from public.workspace_miembro m
      join public.workspace w on w.id = m.workspace_id and w.tipo = 'alumno'
      join public.instagram_conexion ic on ic.workspace_id = m.workspace_id
      where m.usuario_id = i.usado_por and m.estado = 'activo'
      order by ic.actualizado_en desc
      limit 1
    ) c on true
    order by i.creado_en desc, i.nota, i.id;
end $$;

revoke all on function public.pipeline_alumnos() from public, anon;
grant execute on function public.pipeline_alumnos() to authenticated;

commit;

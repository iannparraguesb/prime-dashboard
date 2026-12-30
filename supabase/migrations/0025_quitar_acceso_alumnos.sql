-- Quitar y devolver el acceso de un alumno (alumnos que dejaron Prime Club).
-- Idempotente, en transaccion. Requiere 0008, 0013, 0016, 0018 y 0021.
--
-- Hasta ahora no habia forma de sacar a un alumno: su cuenta seguia entrando,
-- su Instagram se seguia sincronizando con un token guardado y su lista de Espia
-- seguia gastando la cuota de la API de Instagram de Prime Club.
--
-- Quitar el acceso (solo admin, desde la tabla de Alumnos):
--   * Suspende su workspace. Todas las lecturas del alumno pasan por
--     mis_cuentas_alumno() y mi_workspace_alumno(), que exigen workspace
--     'activo': deja de ver sus datos y su Espia en la consulta siguiente.
--   * Borra su token de Instagram de Vault y marca la conexion como revocada.
--     No se guarda el token de alguien que ya no esta (y la sincronizacion,
--     que solo toma workspaces activos, no lo renovaria).
--   * Pausa su lista de Espia: ig_competencia.py lee cuenta_vigilada sin mirar
--     el workspace, asi que sin esto se seguiria consultando a Instagram.
--   * Deja la marca en la invitacion (acceso_quitado_en): es lo que ve el
--     equipo, y frena asegurar_workspace_alumno si el alumno nunca habia
--     conectado Instagram (sin workspace no hay nada que suspender).
--   * El servidor ademas bloquea la cuenta en Supabase Auth, para que no pueda
--     iniciar sesion. Eso no se puede hacer desde SQL; esta funcion devuelve el
--     usuario para que el servidor lo haga. Son dos sistemas: si el segundo
--     falla, el alumno queda a medias. pipeline_alumnos() devuelve si su inicio
--     de sesion esta bloqueado (entrada_bloqueada), para que la tabla lo muestre
--     y ofrezca terminar, y no solo un aviso que se pierde al recargar.
--
-- Tambien aparecen las cuentas creadas a mano en Supabase Auth, sin codigo
-- (docs/instagram-alumnos.md lo permite): entran al panel como alumnos, pero la
-- tabla salia solo de las invitaciones y no habia a quien quitarle el acceso.
--
-- Sus datos historicos NO se borran: quedan sin acceso. Devolver el acceso
-- reactiva el workspace; el alumno vuelve a conectar su Instagram (un clic) y a
-- agregar sus cuentas en Espia.

begin;

-- Sin sus requisitos, esta migracion se aplicaba sin error y quitar el acceso fallaba
-- recien al usarlo (sin 0018), o 0021 ya no se podia aplicar despues. Mejor decirlo aca.
do $$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'cuenta_vigilada' and column_name = 'workspace_id') then
    raise exception '0025: falta aplicar antes 0018_espia_alumnos.sql. No se cambio nada.';
  end if;
  if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                  where n.nspname = 'public' and p.proname = 'crear_invitaciones_alumnos') then
    raise exception '0025: falta aplicar antes 0021_invitaciones_en_lote.sql. No se cambio nada.';
  end if;
end $$;

alter table public.invitacion_alumno add column if not exists acceso_quitado_en timestamptz;

create or replace function public.quitar_acceso_alumno(p_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  alumno uuid;
  espacios uuid[];
begin
  if not exists (select 1 from public.usuario u where u.id = auth.uid() and u.rol = 'admin') then
    raise exception 'sin_permiso';
  end if;
  -- Cuenta creada a mano (la tabla la muestra con el id del usuario): se le crea
  -- su fila ya usada, para tener donde dejar la marca. El hash sale de un valor
  -- que no se guarda: ningun codigo la abre.
  insert into public.invitacion_alumno (id, codigo_hash, nota, creado_por, creado_en, expira_en, usado_por, usado_en)
    select u.id, encode(sha256(convert_to(gen_random_uuid()::text || gen_random_uuid()::text, 'UTF8')), 'hex'),
           left(coalesce(nullif(split_part(u.email, '@', 1), ''), 'Alumno'), 120), auth.uid(),
           coalesce(u.created_at, now()), coalesce(u.created_at, now()), u.id, coalesce(u.created_at, now())
      from auth.users u
     where u.id = p_id
       and not exists (select 1 from public.usuario e where e.id = u.id)
       and not exists (select 1 from public.invitacion_alumno x where x.usado_por = u.id)
    on conflict do nothing;

  select i.usado_por into alumno from public.invitacion_alumno i where i.id = p_id for update;
  if alumno is null then raise exception 'sin_cuenta'; end if; -- codigo sin usar (eso se revoca) o inexistente
  if exists (select 1 from public.usuario u where u.id = alumno) then raise exception 'cuenta_del_equipo'; end if;
  -- Candado por alumno, el mismo que toma asegurar_workspace_alumno: una baja y un
  -- "Conectar Instagram" simultaneos van uno despues del otro. El bloqueo de fila de
  -- arriba no alcanza cuando la fila de la invitacion todavia no existia (cuenta creada
  -- a mano): no hay fila que bloquear, y quedaba un workspace activo despues de la baja.
  perform pg_advisory_xact_lock(hashtextextended('alumno:' || alumno::text, 0));

  update public.invitacion_alumno set acceso_quitado_en = coalesce(acceso_quitado_en, now()) where id = p_id;

  select coalesce(array_agg(w.id), '{}') into espacios
    from public.workspace w
    join public.workspace_miembro m on m.workspace_id = w.id
   where m.usuario_id = alumno and m.rol = 'propietario' and w.tipo = 'alumno';

  update public.workspace set estado = 'suspendido' where id = any(espacios) and estado = 'activo';
  delete from vault.secrets where id in (
    select cr.secreto_id::uuid from private.instagram_credencial cr
      join public.instagram_conexion c on c.id = cr.conexion_id
     where c.workspace_id = any(espacios));
  delete from private.instagram_credencial
   where conexion_id in (select c.id from public.instagram_conexion c where c.workspace_id = any(espacios));
  update public.instagram_conexion set estado = 'revocada', actualizado_en = now()
   where workspace_id = any(espacios) and estado <> 'revocada';
  update public.cuenta_vigilada set activa = false where workspace_id = any(espacios) and activa;
  return alumno;
end $$;
revoke all on function public.quitar_acceso_alumno(uuid) from public, anon;
grant execute on function public.quitar_acceso_alumno(uuid) to authenticated;

create or replace function public.devolver_acceso_alumno(p_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  alumno uuid;
begin
  if not exists (select 1 from public.usuario u where u.id = auth.uid() and u.rol = 'admin') then
    raise exception 'sin_permiso';
  end if;
  select i.usado_por into alumno from public.invitacion_alumno i where i.id = p_id for update;
  if alumno is null then raise exception 'sin_cuenta'; end if;
  -- Igual que al quitar: quien entro con codigo y despues paso al equipo no se administra desde aqui.
  -- Sin esto, "Terminar de devolver" desbloqueaba en Auth a un miembro del equipo.
  if exists (select 1 from public.usuario u where u.id = alumno) then raise exception 'cuenta_del_equipo'; end if;
  -- Borrada desde Supabase Auth: no hay a quien devolverle nada, y reintentar no sirve.
  if not exists (select 1 from auth.users u where u.id = alumno) then raise exception 'cuenta_borrada'; end if;
  update public.invitacion_alumno set acceso_quitado_en = null where id = p_id;
  update public.workspace w set estado = 'activo'
   where w.tipo = 'alumno' and w.estado = 'suspendido'
     and exists (select 1 from public.workspace_miembro m
                  where m.workspace_id = w.id and m.usuario_id = alumno and m.rol = 'propietario');
  return alumno;
end $$;
revoke all on function public.devolver_acceso_alumno(uuid) from public, anon;
grant execute on function public.devolver_acceso_alumno(uuid) to authenticated;

-- Igual que en 0013, mas un freno: un alumno sin acceso no crea un workspace
-- nuevo (el caso de quien nunca habia conectado Instagram, o si bloquear la
-- cuenta en Auth fallo).
create or replace function public.asegurar_workspace_alumno()
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  ws uuid;
  quitado timestamptz;
begin
  if uid is null then raise exception 'sin_sesion'; end if;
  if exists (select 1 from public.usuario where id = uid) then raise exception 'cuenta_del_equipo'; end if;
  -- Candado por alumno (el mismo de quitar_acceso_alumno) y ademas for share: si justo
  -- le estan quitando el acceso, espera a que termine. Sin esto podia leer "tiene
  -- acceso" y crear un workspace activo despues de la baja. El for share solo no
  -- protege a una cuenta creada a mano, que todavia no tiene fila que bloquear.
  perform pg_advisory_xact_lock(hashtextextended('alumno:' || uid::text, 0));
  select i.acceso_quitado_en into quitado from public.invitacion_alumno i where i.usado_por = uid for share;
  if quitado is not null then raise exception 'workspace_suspendido'; end if;
  select m.workspace_id into ws
    from public.workspace_miembro m join public.workspace w on w.id = m.workspace_id
    where m.usuario_id = uid and m.estado = 'activo' and m.rol = 'propietario' and w.tipo = 'alumno'
    order by m.creado_en limit 1;
  if ws is not null then
    if (select estado from public.workspace where id = ws) <> 'activo' then raise exception 'workspace_suspendido'; end if;
    return ws;
  end if;
  insert into public.workspace (nombre, slug, tipo, creado_por)
    values (coalesce((select split_part(email, '@', 1) from auth.users where id = uid), 'Alumno'),
            'alumno-' || replace(uid::text, '-', ''), 'alumno', uid)
    returning id into ws;
  insert into public.workspace_miembro (workspace_id, usuario_id, rol, estado) values (ws, uid, 'propietario', 'activo');
  return ws;
end $$;
revoke all on function public.asegurar_workspace_alumno() from public, anon;
grant execute on function public.asegurar_workspace_alumno() to authenticated;

-- Seguimiento (0021) + si el alumno tiene el acceso quitado, si su inicio de
-- sesion esta bloqueado y las cuentas creadas sin codigo. Cambia el tipo de
-- retorno: create or replace no puede, hay que borrarla antes (NCE-020).
drop function if exists public.pipeline_alumnos();
create function public.pipeline_alumnos()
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
  instagram_error text,
  acceso_quitado_en timestamptz,
  entrada_bloqueada boolean,
  sin_codigo boolean
) language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.usuario u where u.id = auth.uid() and u.rol = 'admin') then
    raise exception 'sin_permiso';
  end if;
  return query
    with i as (
      select x.* from (
        select v.id, v.nota, v.creado_en, v.expira_en, v.usado_en, v.revocado_en, v.usado_por,
               v.acceso_quitado_en, false as sin_codigo
          from public.invitacion_alumno v
        union all
        -- Mismo criterio que el panel: quien entra y no es del equipo es alumno.
        select u.id, left(coalesce(nullif(split_part(u.email, '@', 1), ''), 'Alumno'), 120),
               coalesce(u.created_at, now()), coalesce(u.created_at, now()), coalesce(u.created_at, now()),
               null::timestamptz, u.id, null::timestamptz, true
          from auth.users u
         where not exists (select 1 from public.usuario e where e.id = u.id)
           and not exists (select 1 from public.invitacion_alumno w where w.usado_por = u.id)
      ) x
      order by x.creado_en desc, x.nota, x.id
      limit 1000
    )
    select i.id, i.nota, i.creado_en, i.expira_en, i.usado_en, i.revocado_en,
           au.email::text, c.username, c.estado, c.ultima_sincronizacion, c.ultimo_error_publico,
           i.acceso_quitado_en, coalesce(au.banned_until > now(), false), i.sin_codigo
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

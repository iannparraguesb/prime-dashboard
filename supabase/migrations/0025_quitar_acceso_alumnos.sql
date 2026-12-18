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
--     usuario para que el servidor lo haga.
--
-- Sus datos historicos NO se borran: quedan sin acceso. Devolver el acceso
-- reactiva el workspace; el alumno vuelve a conectar su Instagram (un clic) y a
-- agregar sus cuentas en Espia.

begin;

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
  select i.usado_por into alumno from public.invitacion_alumno i where i.id = p_id for update;
  if alumno is null then raise exception 'sin_cuenta'; end if; -- codigo sin usar (eso se revoca) o inexistente
  if exists (select 1 from public.usuario u where u.id = alumno) then raise exception 'cuenta_del_equipo'; end if;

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
begin
  if uid is null then raise exception 'sin_sesion'; end if;
  if exists (select 1 from public.usuario where id = uid) then raise exception 'cuenta_del_equipo'; end if;
  if exists (select 1 from public.invitacion_alumno where usado_por = uid and acceso_quitado_en is not null) then
    raise exception 'workspace_suspendido';
  end if;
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

-- Seguimiento (0021) + si el alumno tiene el acceso quitado. Cambia el tipo de
-- retorno: create or replace no puede, hay que borrarla antes (NCE-021).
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
  acceso_quitado_en timestamptz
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
           au.email::text, c.username, c.estado, c.ultima_sincronizacion, c.ultimo_error_publico,
           i.acceso_quitado_en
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

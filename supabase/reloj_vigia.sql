-- Reloj del vigía de llamadas. NO es una migración: se corre una vez, a mano, en
-- el editor SQL de Supabase, porque necesita un token que no puede estar en git.
--
-- Por qué existe: el `schedule` de GitHub Actions no es confiable. El workflow
-- "cada hora" corre de 1 a 4 veces al día. pg_cron sí corre a la hora exacta y le
-- pide a GitHub que ejecute sync-ventas.yml.
--
-- Paso 1. En GitHub: Settings → Developer settings → Fine-grained tokens → nuevo
--         token solo para iannparraguesb/prime-dashboard, con "Actions: Read and write".
-- Paso 2. Reemplaza PEGA_AQUI_EL_TOKEN y corre todo este archivo en Supabase.
--         Para renovar el token se hace lo mismo.

create extension if not exists pg_cron;
create extension if not exists pg_net;

do $$
declare
  v_token text := 'PEGA_AQUI_EL_TOKEN';
  v_id uuid;
begin
  if v_token !~ '^github_pat_' then
    raise exception 'Falta pegar el token de GitHub (empieza con github_pat_).';
  end if;
  select id into v_id from vault.secrets where name = 'gh_vigia_token';
  if v_id is null then
    perform vault.create_secret(v_token, 'gh_vigia_token', 'Dispara sync-ventas.yml');
  else
    perform vault.update_secret(v_id, v_token);
  end if;
end $$;

-- Minutos 5 y 35: las llamadas terminan a la hora en punto, así que cada una se
-- revisa 65 minutos después de terminar. Horas en UTC: 9:00 a 23:59 de Chile en
-- verano, 8:00 a 22:59 en invierno.
select cron.schedule('vigia-llamadas', '5,35 12-23,0-2 * * *', $cron$
  select net.http_post(
    url := 'https://api.github.com/repos/iannparraguesb/prime-dashboard/actions/workflows/sync-ventas.yml/dispatches',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'gh_vigia_token'),
      'Accept', 'application/vnd.github+json',
      'User-Agent', 'prime-dashboard-vigia',
      'Content-Type', 'application/json'),
    body := '{"ref":"main"}'::jsonb)
$cron$);

-- Comprobar (204 = GitHub aceptó; 401 = token vencido):
--   select status_code, created from net._http_response order by created desc limit 5;
-- Apagar:
--   select cron.unschedule('vigia-llamadas');

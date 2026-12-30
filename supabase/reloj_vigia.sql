-- Reloj de las sincronizaciones. NO es una migración: se corre a mano en el editor SQL
-- de Supabase, porque necesita un token guardado en Vault. Se puede volver a correr entero
-- las veces que haga falta. Para renovar el token no hace falta: se cambia en Vault.
--
-- El token NO se escribe aquí ni en el editor SQL. Este archivo crea un esquema y una función,
-- y Postgres anota en su log el texto completo de lo que trae DDL: el token quedaría ahí.
--
-- Por qué existe: el `schedule` de GitHub Actions no es confiable (NCE-081). El workflow
-- "cada hora" corre cada 4 a 9 horas, y el diario de las 06:40 llega entre 6 y 11 horas
-- tarde. pg_cron sí corre a la hora exacta y le pide a GitHub que ejecute cada workflow.
-- El `schedule` de cada workflow queda como respaldo por si esto se apaga.
--
-- Antes: los workflows tienen que estar en `main`. sync-ventas.yml recibe `vigia`, y
-- GitHub rechaza (422) un parámetro que el workflow publicado no conoce.
--
-- Paso 1. En GitHub: Settings → Developer settings → Fine-grained tokens → nuevo
--         token solo para iannparraguesb/prime-dashboard, con "Actions: Read and write".
--         Anota cuándo vence: ese día el reloj deja de funcionar sin avisar.
-- Paso 2. En Supabase: Integrations → Vault → Secrets → Add new secret. Nombre: gh_vigia_token.
--         Valor: el token. Si ya existe, edítalo y cambia el valor.
-- Paso 3. Corre todo este archivo, tal como está, en el editor SQL de Supabase.
--
-- Si alguna vez corriste una versión anterior de este archivo con el token pegado, crea un token
-- nuevo, ponlo en Vault y borra el viejo en GitHub: el viejo quedó escrito en el log de la base.

create extension if not exists pg_cron;
create extension if not exists pg_net;

do $$
declare
  v_token text := (select decrypted_secret from vault.decrypted_secrets where name = 'gh_vigia_token');
begin
  if v_token is null then
    raise exception 'Falta el secreto gh_vigia_token en Vault. Créalo en Integrations → Vault y vuelve a correr este archivo.';
  end if;
  -- El mensaje no muestra el valor: los errores también quedan en el log.
  if v_token !~ '^github_pat_[A-Za-z0-9_]+$' then
    raise exception 'El secreto gh_vigia_token de Vault no es un token de GitHub: empieza con github_pat_ y no lleva espacios ni saltos de línea.';
  end if;
end $$;

-- Fuera de `public` para que no exista en la API: solo la usa pg_cron.
create schema if not exists reloj;
revoke all on schema reloj from public, anon, authenticated;

create or replace function reloj.disparar(p_workflow text, p_entradas jsonb default '{}'::jsonb)
returns bigint language sql set search_path = '' as $$
  select net.http_post(
    url := 'https://api.github.com/repos/iannparraguesb/prime-dashboard/actions/workflows/' || p_workflow || '/dispatches',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'gh_vigia_token'),
      'Accept', 'application/vnd.github+json',
      'User-Agent', 'prime-dashboard-reloj',
      'Content-Type', 'application/json'),
    body := jsonb_build_object('ref', 'main', 'inputs', p_entradas),
    timeout_milliseconds := 10000)
$$;
revoke all on function reloj.disparar(text, jsonb) from public, anon, authenticated;

-- La versión anterior de este archivo usaba este nombre.
select cron.unschedule(jobid) from cron.job where jobname = 'vigia-llamadas';

-- Horas en UTC. "12-23,0-2" es de 9:00 a 23:59 de Chile en verano, de 8:00 a 22:59 en invierno.

-- Vigía: minutos 5 y 35. Las llamadas terminan a la hora en punto, así que cada una se
-- revisa 65 minutos después de terminar.
select cron.schedule('reloj-ventas-vigia', '5,35 12-23,0-2 * * *',
  $cron$ select reloj.disparar('sync-ventas.yml', '{"vigia":"true"}') $cron$);

-- Panel de Ventas cada 10 minutos: la red de seguridad si un aviso del sheet o de GHL no llega.
select cron.schedule('reloj-ventas-panel', '*/10 12-23,0-2 * * *',
  $cron$ select reloj.disparar('sync-ventas.yml') $cron$);

-- Instagram cada hora, las 24 horas: las historias desaparecen de la API al día siguiente.
select cron.schedule('reloj-instagram', '17 * * * *',
  $cron$ select reloj.disparar('sync-instagram.yml') $cron$);

-- Diario a las 06:40 de Chile todo el año. pg_cron solo entiende UTC, así que se intenta en
-- las dos horas posibles (verano e invierno) y corre la que en Chile son las 6.
select cron.schedule('reloj-diario', '40 9,10 * * *',
  $cron$ select reloj.disparar('sync-diario.yml')
         where extract(hour from now() at time zone 'America/Santiago') = 6 $cron$);

-- Comprobar. Los cuatro relojes:
--   select jobname, schedule, active from cron.job where jobname like 'reloj-%';
-- Qué contestó GitHub (204 = aceptado; 401 = token vencido; 422 = falta mergear el workflow):
--   select status_code, content, created from net._http_response order by created desc limit 10;
-- Probar uno ahora:
--   select reloj.disparar('sync-ventas.yml');
-- Apagar uno, o todos:
--   select cron.unschedule('reloj-ventas-panel');
--   select cron.unschedule(jobid) from cron.job where jobname like 'reloj-%';

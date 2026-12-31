-- v_pieza_tasa deja de recorrer toda pieza_metrica en cada lectura.
-- Idempotente y en transaccion. Requiere 0001, 0002, 0004 y 0006. No cambia datos,
-- columnas, tipos, valores, security_invoker ni permisos.
--
-- Por que. v_pieza_tasa se unia con v_pieza_ultima (`distinct on (post_id)` sobre
-- pieza_metrica). El filtro de cuenta no atraviesa ese distinct: cada lectura de
-- v_pieza_ranking recorre la tabla completa DOS veces (una por las piezas y otra por
-- la mediana de su formato) y evalua RLS en cada fila. pieza_metrica gana una fila
-- por pieza y por dia, asi que empeora sola. Medido el 2026-12-30 con 48.369 filas:
-- 5 a 8 s por lectura, y varias cortadas por el statement timeout (57014).
--
-- Como. Por cada pieza se busca SU ultima metrica con la clave primaria
-- (post_id, fecha_snapshot, fuente) y `limit 1`. El filtro de cuenta queda sobre
-- `pieza` (ix_pieza_cuenta_fecha), y la mediana por formato recorre solo las piezas de
-- esa cuenta que entran al ranking. v_base_formato, v_pieza_ranking,
-- v_pilar_rendimiento y v_efecto_palabra_clave leen v_pieza_tasa y no se tocan.
--
-- v_pieza_ultima NO cambia. Si se reescribe ella, o el planificador estima una sola
-- fila por cuenta y recalcula la mediana por cada pieza, o PostgREST pierde la relacion
-- con `pieza` que usa `v_pieza_ultima?select=…,pieza!inner(cuenta_id)`.
--
-- El cuerpo vigente de v_pieza_tasa (con `en_ventana`) lo dejo 0006 en la base y no
-- esta en el repo. Por eso aca no se copian las formulas: se toma la definicion
-- instalada y se cambia solo de donde sale la ultima metrica. Si la vista no tiene la
-- forma esperada, la migracion se detiene sin cambiar nada. Antes de confirmar compara
-- todas las filas de antes y despues, y si una sola difiere, deshace todo.

-- Como se aplica: sola, en su propia sesion. Asi la corre scripts/migrar.mjs al llegar a main.
-- A mano tambien va sola en el editor SQL (si la herramienta ya abrio una transaccion y
-- consulto algo, el `begin isolation level` de abajo falla sin cambiar nada).

begin isolation level repeatable read;
-- Reemplazar la vista pide un bloqueo exclusivo. Si hay lecturas lentas en curso, se
-- espera como mucho 10 s y se desiste (sin cambiar nada) en vez de dejar en fila a todas
-- las lecturas nuevas del panel. Si pasa, vuelve a correrla.
set local lock_timeout = '10s';

do $$
declare
  -- Solo el join interno por post_id de 0001 y 0004: ni LEFT/RIGHT/FULL ni condiciones extra.
  vieja constant text := '(?<!LEFT |RIGHT |FULL )JOIN (?:public\.)?v_pieza_ultima u ON u\.post_id = p\.post_id(?=\s*(?:;|$|WHERE |CROSS |LEFT |JOIN ))';
  -- Misma preferencia de 0001: la fecha mas nueva y, en la misma fecha, la API.
  nueva constant text :=
    'CROSS JOIN LATERAL (SELECT m.* FROM public.pieza_metrica m WHERE m.post_id = p.post_id'
    ' ORDER BY m.fecha_snapshot DESC, (CASE WHEN m.fuente = ''api'' THEN 0 ELSE 1 END) LIMIT 1) u';
  cuerpo text := pg_get_viewdef('public.v_pieza_tasa'::regclass, true);
  distintas bigint;
begin
  if cuerpo !~ 'v_pieza_ultima' and cuerpo ~* 'lateral' then
    raise notice '0026 ya estaba aplicada: v_pieza_tasa no se toca.';
    return;
  end if;
  if (select count(*) from regexp_matches(cuerpo, vieja, 'g')) <> 1
     or (select count(*) from regexp_matches(cuerpo, 'v_pieza_ultima', 'g')) <> 1 then
    raise exception '0026: v_pieza_tasa no tiene la forma esperada. No se cambio nada. El panel sigue funcionando (mas lento). Mira select pg_get_viewdef(''public.v_pieza_tasa''::regclass, true), ajusta la expresion `vieja` de esta migracion al join que aparezca ahi y vuelve a correrla.';
  end if;

  create temp table _0026_antes on commit drop as select * from public.v_pieza_tasa;

  execute 'create or replace view public.v_pieza_tasa with (security_invoker = on) as '
    || regexp_replace(cuerpo, vieja, nueva);

  select count(*) into distintas from (
    (select * from _0026_antes except all select * from public.v_pieza_tasa)
    union all
    (select * from public.v_pieza_tasa except all select * from _0026_antes)
  ) d;
  if distintas > 0 then
    raise exception '0026: % filas cambian con la definicion nueva. No se cambio nada.', distintas;
  end if;
  raise notice '0026: v_pieza_tasa reescrita, % filas identicas.', (select count(*) from _0026_antes);
end $$;

commit;

# Migraciones: se aplican solas

Cuando una migración llega a `main`, el workflow **Aplicar migraciones (Supabase)** la ejecuta en la base y la
anota. Nadie pega SQL en el editor de Supabase.

```
merge a main con un archivo nuevo en supabase/migrations/
  └─► GitHub: migraciones.yml
        1. lee private.migracion_aplicada      qué está aplicado
        2. aplica cada archivo que falte       en orden, cada uno en su transacción
        3. lo anota                            con su huella
```

- **Si una falla, corta ahí** y deja la corrida en rojo. Esa migración no queda anotada y no deja cambios a medias;
  la siguiente no corre. Se corrige con un commit nuevo y se aplica en la corrida siguiente.
- **Editar una migración ya aplicada no la vuelve a correr.** La corrida lo avisa. Un cambio a algo aplicado va en
  una migración nueva.
- **El código tiene que funcionar con y sin la migración** (NCE-009): Vercel despliega al mismo tiempo que corre
  este workflow, y cualquiera de los dos puede terminar primero.

## Ponerlo en marcha (una sola vez)

1. En Supabase: Project Settings → Database → **Connection string** → pestaña **Session pooler**. Copia la cadena
   completa (empieza con `postgresql://postgres.` y termina en `:5432/postgres`) y reemplaza `[YOUR-PASSWORD]` por
   la contraseña de la base. Si no la recuerdas, en esa misma página está "Reset database password".
   Tiene que ser **Session pooler**: la conexión directa solo funciona por IPv6 y GitHub no la alcanza.
2. En GitHub: Settings → Secrets and variables → Actions → **New repository secret**. Nombre `SUPABASE_DB_URL`,
   valor la cadena del paso 1.
3. Listo. Para comprobarlo sin cambiar nada: Actions → Aplicar migraciones (Supabase) → Run workflow → modo
   `plan`. Tiene que listar las migraciones pendientes.

Sin el secreto el workflow termina en rojo y dice qué falta. No aplica nada.

## La línea base

Hasta la 0022 las migraciones se pegaron a mano, sin registro, y varias **no se pueden volver a aplicar**: 0013,
0017 y 0021 deshacen cambios posteriores (NCE-026). Por eso la primera corrida:

1. Comprueba que la base tenga de verdad la 0022 (busca el trigger `pieza_cuenta_inmutable`). Si no, se detiene sin
   cambiar nada.
2. Anota todo hasta la 0022 como ya aplicado, **sin ejecutarlo**.
3. Aplica lo que venga después.

Si después aparece una migración con número menor o igual a 0022 que no está anotada, la corrida se detiene: no la
aplica sola.

## Qué no cubre

- `supabase/reloj_vigia.sql` y cualquier SQL fuera de `supabase/migrations/`: siguen siendo a mano.
- Deshacer una migración: se escribe otra que la revierta.

## Si hay que aplicar una a mano

Pega el archivo en el editor SQL y después anótala, para que el workflow no la repita:

```sql
insert into private.migracion_aplicada (archivo) values ('00NN_nombre.sql') on conflict do nothing;
```

## Ver qué está aplicado

```sql
select archivo, origen, aplicada_en from private.migracion_aplicada order by archivo;
```

Los logs de Actions de este repo son públicos. El workflow imprime nombres de archivo, conteos y los mensajes de
Postgres sobre el esquema; nunca filas ni la cadena de conexión.

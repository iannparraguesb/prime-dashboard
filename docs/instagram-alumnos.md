# Conexión segura de Instagram para alumnos

Estado (2026-10-09): **v1 implementada para piloto**. Migración 0013 aplicada en producción con paridad
exacta del panel de Leo (0 diferencias en Resumen, Piezas, Palabra clave e Historias). Falta configurar la app
de Meta y las variables de Vercel para habilitar el botón.

## Implementación v1 (reemplaza Fase B/C)

En vez de agregar `workspace_id` a todas las tablas, el aislamiento se resuelve por cuenta:

- **Equipo** (filas en `usuario`): policies `lectura_*` con `es_autorizado()`, sin cambios. Ve todo.
- **Alumno** (autenticado fuera de `usuario`): policies `alumno_lee` que solo SUMAN lectura sobre filas cuyo
  `cuenta_id` está en `mis_cuentas_alumno()` (sus conexiones activas). No ve anuncios, negocio, ideas
  ni otras cuentas. De la competencia ve solo las cuentas que él mismo vigila (ver "Espía para alumnos").
  Desconectar corta el acceso.
- `v_pilar_rendimiento` y `v_efecto_palabra_clave` ahora agrupan por `cuenta_id`.
- El servidor consulta SIEMPRE una cuenta exacta (`cuenta_id=eq.`): la de Leo para el equipo, la propia para el
  alumno. El alumno solo accede a resumen, calendario, piezas, historias, audiencia, Espía (`competencia` y
  `/api/competidores`), `/api/yo` y `/api/instagram/*`.

| Pieza | Dónde |
|---|---|
| Migración | `supabase/migrations/0013_alumnos_instagram.sql` |
| OAuth (state de un uso, token en Vault) | `backend/instagram.mjs` |
| Pantalla "Mi Instagram" y regreso | `src/views/Instagram.tsx`, ruta `/conectar/instagram` |
| Sincronización por alumno (programada cada hora; ver "Volumen") | `ingesta/tools/ig_alumnos.py`, paso en `sync-instagram.yml` |
| Pruebas | `pruebas/alumnos-db.test.mjs` (13, PGlite), `pruebas/instagram.test.mjs` (9) |

Variables de Vercel (solo Production, nunca `VITE_`): `IG_APP_ID`, `IG_APP_SECRET`,
`IG_REDIRECT_URI=https://app.primeclubacademy.io/conectar/instagram`, `SUPABASE_SERVICE_KEY` (la usan
`backend/instagram.mjs` para consumir el state y guardar la conexión, y `backend/registro.mjs` para crear la
cuenta de un alumno con código).

## Autoregistro con código de invitación (2026-10-19)

El registro abierto de Supabase Auth **sigue desactivado** (`disable_signup: true`) y tiene que quedarse así:
si se activa, cualquiera crea una cuenta y el servidor la trata como alumno.

1. Un admin crea un código en **Ajustes → Alumnos** (`/api/invitaciones`). Se muestra una sola vez; en la base
   queda solo su hash. Vence a los 14 días y se puede revocar mientras no se use.
2. El alumno elige "Crear cuenta de alumno" en el login y envía correo, clave y código a `/api/registro`
   (única ruta sin sesión, cuota de 5 intentos por minuto por IP).
3. El servidor reserva el código de forma atómica, crea la cuenta confirmada con la API admin de Supabase y la
   liga al código. Si crear la cuenta falla, libera la reserva; si se cae en el medio, la reserva caduca a los
   5 minutos.
4. Con la sesión iniciada el alumno cae en "Mi Instagram" y sigue el flujo de conexión de siempre.

| Pieza | Dónde |
|---|---|
| Migración | `supabase/migrations/0016_invitaciones_alumnos.sql` |
| Registro e invitaciones | `backend/registro.mjs` |
| Pantallas | `src/components/Login.tsx` (modo registro), `src/views/Alumnos.tsx` |
| Pruebas | `pruebas/invitaciones-db.test.mjs` (PGlite), `pruebas/registro.test.mjs` |
| Seguimiento por alumno (código → cuenta → Instagram → datos) | `supabase/migrations/0017_pipeline_alumnos.sql`, tabla de Ajustes → Alumnos |

## Espía para alumnos (2026-11-16)

Cada alumno elige hasta 5 cuentas de su competencia, igual que Leo: agrega, quita, y el análisis parte al
momento. Su lista es suya: no ve la de Leo ni la de otro alumno, y nadie ve la suya.

- `cuenta_vigilada.workspace_id`: nulo = lista del equipo; con valor = lista de ese alumno. Lo pone un trigger
  a partir de la sesión (`mi_workspace_alumno()`), nunca el navegador ni el servidor.
- El tope de 5 y el "no repetir cuenta" son por dueño. Leo y varios alumnos pueden vigilar la misma cuenta.
- Los datos de una cuenta ajena (`externa:<usuario>`) se guardan una vez. El alumno los lee solo mientras la
  tenga activa en su lista (`mis_cuentas_espia()`): quitarla, o desconectar su Instagram, corta la lectura.
- Una policy restrictiva (`cuenta_vigilada_ambito`) separa las listas aunque alguna policy antigua de la tabla
  fuera más abierta: el DDL original de `cuenta_vigilada` no está en el repo.
- La lectura a Instagram usa el token de Leo (`business_discovery`). `ig_competencia.py` pregunta una vez por
  cuenta aunque esté en varias listas, y no repite una cuenta que ya se leyó ese día.
- El banco de ideas sigue siendo del equipo: el alumno no ve "Guardar idea".

| Pieza | Dónde |
|---|---|
| Migración | `supabase/migrations/0018_espia_alumnos.sql` |
| Ruta | `/api/competidores` y `seccion=competencia` en `server.mjs` |
| Ingesta | `ingesta/tools/ig_competencia.py` (`competencia.yml` al agregar, `sync-diario.yml` a diario) |
| Pruebas | `pruebas/espia-alumnos-db.test.mjs` (PGlite), `pruebas/competidores.test.mjs` |

**Para activarlo:** aplicar 0018 en el editor SQL de Supabase **antes** del deploy. Desde la Fase 0
(2026-12-18) el servidor filtra `cuenta_vigilada` por `workspace_id` en la URL (NCE-049), y esa columna la crea
0018: sin ella, Espía del equipo responde 502. En producción ya está aplicada (comprobado el 2026-12-18: Espía del
equipo carga con el filtro `workspace_id=is.null`). El análisis inmediato necesita `GH_WORKFLOW_TOKEN` y `GH_REPO` en Vercel
(los mismos que ya usa Leo); sin ellos la cuenta espera a la sincronización diaria.

## Piloto con alumnos testers (app de Meta en modo desarrollo)

> El procedimiento paso a paso para el equipo (formulario, mensajes, calendario por camada, problemas
> frecuentes) está en `docs/onboarding-alumnos.md`. Esta sección queda como referencia técnica.

Mientras la app no pase App Review, solo pueden conectar las cuentas de Instagram que tengan un rol en la app.

1. **Vercel → Settings → Environment Variables → Production**: `SUPABASE_SERVICE_KEY`, `IG_APP_ID`,
   `IG_APP_SECRET` e `IG_REDIRECT_URI=https://app.primeclubacademy.io/conectar/instagram`. Después, redeploy.
   Sin `SUPABASE_SERVICE_KEY`, `/api/registro` responde "El registro de alumnos todavía no está habilitado".
2. **Meta → la app → Instagram → API setup with Instagram login**: confirmar la redirect URI de arriba y copiar
   el *Instagram app ID* y el *Instagram app secret* (no son el ID y el secreto de la app de Facebook).
3. **Meta → App roles → Roles → Instagram Testers**: agregar el @ de cada alumno.
4. Cada alumno acepta en Instagram: **Configuración → Apps y sitios web → Invitaciones de evaluador**.
5. Crear los códigos en **Ajustes → Alumnos** y enviarlos **después** de los pasos 3 y 4. Para una camada,
   usar **Invitar a varios**: un nombre por línea, hasta 50 por vez. Se crean todos o ninguno, y la lista de
   códigos se puede copiar entera (se muestra una sola vez, igual que el código individual).
6. Seguir el avance en la misma tabla: Código usado → Cuenta → Instagram conectado → "sincronizado hace X".
   La tabla muestra los últimos 1.000 códigos (antes, 200). La primera sincronización llega con la próxima
   corrida de `ig_alumnos.py`; ver "Volumen" abajo para cuánto tarda en la práctica.

Pendiente antes de abrir a todos: App Review de Meta, política de privacidad y callback de borrado de datos,
miniaturas en bucket privado (A-04), re-auditoría con dos alumnos reales.

## Volumen: qué escala solo y qué no (2026-12-11)

Migraciones `0020_sincronizacion_por_lotes.sql`, `0021_invitaciones_en_lote.sql` y
`0022_pieza_cuenta_inmutable.sql`. Son aditivas y se pueden aplicar antes o después de desplegar el código.
Se aplican en orden. La 0022 es un arreglo de seguridad: conviene aplicarla primero (ver más abajo).

La `0025_quitar_acceso_alumnos.sql` (quitar y devolver el acceso desde Ajustes → Alumnos) va después de esas
tres. También se puede aplicar antes o después del código. Cuando ya esté aplicada, no vuelvas a aplicar 0013,
0017 ni 0021. El procedimiento está en `docs/onboarding-alumnos.md`.

**Resuelto en el código:**

- **Cola de sincronización con orden fijo.** `conexiones_para_sincronizar(p_limite)` entrega primero a quien
  lleva más tiempo sin **intentarse** (`ultimo_intento_en`). Los alumnos nuevos entran antes que todos.
  `ig_alumnos.py` marca el intento **antes** de sincronizar a cada alumno (`marcar_intento_sincronizacion`).
  Así, si GitHub mata el job a mitad de un alumno, o si el alumno falla, ese alumno pasa al final y no le
  quita el turno al resto.
- **Presupuesto de tiempo por corrida.** `ig_alumnos.py` deja de empezar alumnos nuevos a los 15 minutos
  (`--presupuesto-min`), contados desde el **inicio del job** (`SYNC_INICIO_EPOCH`, que exporta el
  workflow), porque el timeout de 20 minutos es del job entero e incluye los pasos de Leo. Los que no
  alcanzan quedan primeros en la corrida siguiente. `--maximo N` acota cuántos procesa cada corrida. Hoy cada
  alumno tarda de 10 a 30 segundos, así que caben unos 30 a 80 por corrida, según cuánto tarden los pasos de
  Leo. Un alumno que se cuelga en una petición a Meta todavía puede pasarse del margen: lo corta GitHub y ese
  alumno queda al final de la cola.
- **Seguimiento.** `pipeline_alumnos` muestra hasta 1.000 códigos y acota antes de cruzar con las cuentas.
  Con 3.000 filas pasa de 908 ms a 74 ms.
- **Espía ya no expone métricas de cuentas propias (0022).** Si un alumno agregaba a @leo o a otro alumno
  como competidor, la ingesta de competencia se quedaba con sus publicaciones y el alumno podía leer sus
  métricas privadas (o, si producción tiene el `username unique` de 0001, se caía la corrida de competencia).
  Ahora hay tres capas:
  - `ig_competencia.py` no analiza cuentas propias y le muestra al alumno "Esta cuenta es de Prime Club";
  - la base impide que una publicación propia pase a `externa:`;
  - Espía solo muestra filas sin métricas privadas.

  La migración devuelve a su dueño las publicaciones que ya se habían cruzado, y `cuenta.username` pasa a
  ser único por tipo.
- **Logs sin datos de alumnos.** El repo es público, así que los logs de Actions también. `ig_alumnos.py` ya
  no imprime el @, la demografía ni los errores crudos de ningún alumno.
- **Consultas por cuenta.** Las métricas de historias y los pilares se piden solo para la cuenta que se está
  viendo (antes se pedían para todas las cuentas visibles y, con muchas, chocaban con el tope de filas). Hay
  un índice nuevo `historia (cuenta_id, publicado_en)`.

**Fuera del código (lo deciden Iann/Leo):**

- **Meta.** Mientras la app no pase App Review, cada alumno se agrega a mano como Instagram Tester (paso 3)
  y tiene que aceptar (paso 4). Ese es el techo real del piloto. El límite de testers por app lo define Meta,
  así que conviene revisarlo en el dashboard de la app antes de invitar una camada grande.
- **Frecuencia real del cron.** `sync-instagram.yml` dice "cada hora", pero GitHub no garantiza los horarios
  programados. En 100 corridas (2026-11-06 → 2026-12-11) la separación mediana fue de **8,2 h** y la máxima de
  26 h. Si hace falta frescura de verdad, hay que dispararlo desde afuera (por ejemplo, un cron de Vercel o de
  un servicio externo que llame a `workflow_dispatch` con un token), en vez de depender del `schedule`.

## Objetivo

Permitir que cada alumno conecte una sola cuenta profesional de Instagram y vea únicamente sus propios datos, sin exponer tokens ni alterar el dashboard interno de Iann/Leo.

## Flujo de producto

1. El alumno crea su cuenta con un código de invitación (ver arriba) o un admin la crea a mano en Supabase Auth.
2. El alumno entra a Configuración → Instagram y pulsa **Conectar Instagram**.
3. El backend valida sesión y membresía, crea un `state` aleatorio de un solo uso, guarda únicamente su hash con TTL de 10 minutos y redirige a Meta OAuth.
4. Meta vuelve al callback permitido. El backend consume el `state` atómicamente, intercambia el código, descubre la cuenta Business/Creator y comprueba que no esté conectada a otro workspace.
5. El token queda en Supabase Vault o en almacenamiento privado cifrado. La tabla pública conserva solo el ID opaco del secreto y metadatos no sensibles.
6. Se encola la primera sincronización con `workspace_id` y `conexion_id` obligatorios.
7. El dashboard muestra estado, usuario, expiración y última sincronización; nunca muestra tokens ni errores crudos de Meta.
8. Desconectar revoca el token y detiene trabajos futuros, pero archiva los datos históricos.

## Contrato de seguridad

- `anon` no lee datos.
- Las consultas normales usan el JWT del usuario; no `service_role`.
- Workers/callbacks pueden usar privilegios, pero deben resolver explícitamente `workspace_id` + `conexion_id`.
- Ningún endpoint acepta un `usuario_id` como fuente de identidad.
- Toda caché, lock, job y webhook incluye workspace/conexión en su clave.
- Los errores públicos no contienen headers, códigos OAuth ni payloads de proveedor.
- La misma cuenta de Instagram no puede pertenecer a dos workspaces.
- No existe fallback del tipo “sin workspace → workspace interno”.

## Fases de implementación

### Fase A — completada y probada contra Postgres real, no aplicada en Supabase

Verificada el 2026-10-05 con `pruebas/multiusuario-db.test.mjs`: ejecuta la
migración en PGlite (Postgres 18 en WebAssembly) con roles y `auth.uid()` de
Supabase, y prueba el aislamiento con dos alumnos (14 casos). Se validó con
mutaciones: abrir una policy con `using (true)`, quitar `security_invoker`,
dar lectura a `anon` o a `private`, permitir escritura desde el navegador,
dejar entrar a invitados o quitar el `unique` de la cuenta de Instagram hace
fallar la suite. Corre en CI dentro de `npm run test:unit`.

Corregido al ejecutarla: las `create policy` no tenían guarda y la migración
fallaba al aplicarse por segunda vez.

Pendiente para Fase C: el esquema `private` no está expuesto por PostgREST, así
que el callback OAuth no puede escribir el token directamente aunque use
`service_role`. Hacen falta funciones `security definer` en `public` con
`execute` concedido solo a `service_role` (guardar estado, consumir estado,
guardar credencial en Vault).

Migración `0008_multiusuario_instagram.sql`:

- `workspace`
- `workspace_miembro`
- `instagram_conexion`
- `private.instagram_credencial`
- `private.instagram_oauth_estado`
- helpers RLS y vista pública con `security_invoker`

Es aditiva y no cambia las tablas actuales.

### Fase B — requerida antes de alumnos

1. Crear workspace interno.
2. Asociar a Iann y Leo por UUID, nunca por email embebido en SQL.
3. Añadir `workspace_id` nullable a `cuenta` y propagarlo a todas las tablas derivadas.
4. Importar la conexión actual de Leo y mover el token al almacén privado.
5. Backfill de todas las filas históricas.
6. Recrear vistas con `workspace_id` y `security_invoker`.
7. Actualizar servidor y workers para seleccionar siempre workspace/conexión.
8. Verificar cero filas huérfanas y paridad exacta de cifras del panel interno.

### Fase C — aislamiento obligatorio

1. Reemplazar las policies históricas `USING (true)` por membresía del workspace.
2. Revocar grants amplios y dejar métricas como lectura para `authenticated`.
3. Fijar `workspace_id NOT NULL` tras validar el backfill.
4. Implementar endpoints OAuth, rotación y desconexión.
5. Pruebas cruzadas con dos alumnos: A nunca puede leer/escribir B.
6. Resolver S07 con sincronización programada, monitoreo de frescura y alerta de token.
7. Solo entonces habilitar el CTA de conexión en producción.

## Pruebas de aceptación

- Sin sesión: 401.
- Usuario sin membresía: 403.
- Alumno A no obtiene filas, conexiones, tareas o métricas de B.
- A no puede insertar o mover registros al workspace de B.
- `state` inválido, vencido, reutilizado o concurrente falla cerrado.
- Ninguna respuesta, log, fuente o build contiene secretos.
- Desconectar A no afecta a Leo ni a B.
- La ingesta de A no altera totales, medianas o cachés de Leo.
- Iann y Leo conservan exactamente `n_piezas`, `n_en_ventana` y `snapshot` tras el backfill.

## Variables futuras (solo servidor)

- `META_APP_ID`
- `META_APP_SECRET`
- `META_OAUTH_REDIRECT_URI`
- Referencia a Vault/KMS para credenciales

Nunca usar prefijo `VITE_` para secretos OAuth.

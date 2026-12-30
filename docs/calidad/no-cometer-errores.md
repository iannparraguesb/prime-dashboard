# No cometer errores

Cada regla de esta lista salió de un error real de este repo. Todo agente la lee antes de empezar, y el
evaluador la usa para detectar regresiones.

**Cómo agregar una regla:**
- Escribe qué pasó, la regla y cómo se verifica.
- Si se puede verificar con código, la regla no está completa hasta que exista el chequeo (`scripts/evals.mjs`
  + su caso en `pruebas/evals.test.mjs`) o la prueba.
- "Revisión manual" es la última opción, no la primera.

Formato: **NCE-nnn · Área · Regla.** *Origen:* qué pasó y cuándo. *Verificación:* chequeo, prueba o
revisión manual.

## Backend

**NCE-001 · Backend · Toda prueba nueva se agrega a `test:unit` o `test:integration`.**
*Origen:* `pruebas/competencia.test.mjs` existía pero no estaba en ninguna lista, así que nunca corrió en CI
(encontrado el 2026-12-12). *Verificación:* chequeo `pruebas-en-ci`.

**NCE-002 · Backend · Toda paginación usa un `order=` que termina en una clave única.**
*Origen:* `historia_metrica` y `audiencia_snapshot` paginaban por `fecha_snapshot` sola. Con empates entre
páginas, Postgres puede repetir u omitir filas, y la última métrica de una historia se perdía en el borde
(2026-12-12). *Verificación:* revisión manual. Chequeo pendiente: comparar cada `order=` propio de `traer`
contra la clave del mapa `orden` de `server.mjs`.

**NCE-003 · Backend · Un timeout después de escribir no significa "no pasó nada".**
Si la base pudo haber guardado los datos, la respuesta pide revisar, no reintentar.
*Origen:* crear 50 códigos con timeout después del commit devolvía un 500 genérico. Los códigos quedaban
vigentes y nadie los conocía (2026-12-12). *Verificación:* prueba
`lote: si la base no responde a tiempo…` en `pruebas/registro.test.mjs`.

**NCE-004 · Backend · Los flags numéricos de los scripts se validan y se comparan con `is not None`.**
*Origen:* `--maximo 0` procesaba a **todos** los alumnos (0 es falso en Python) y `--maximo -1` reventaba en
Postgres (2026-12-12). *Verificación:* validador `positivo()` en `ingesta/tools/ig_alumnos.py`. Revisión
manual en los scripts nuevos.

**NCE-005 · Backend · Un presupuesto de tiempo solo protege si se revisa donde algo puede colgarse.**
Una cola "por antigüedad" registra el intento **antes** de trabajar, no después.
*Origen:* `ig_alumnos.py` revisaba el plazo solo entre un alumno y otro. Un alumno lento que GitHub mataba
por timeout no dejaba rastro y quedaba primero en la cola en cada corrida, bloqueando al resto
(2026-12-12). *Verificación:* prueba `la cola sincroniza primero a quien lleva mas tiempo sin intentarse…` en
`pruebas/alumnos-db.test.mjs`. `marcar_intento_sincronizacion` corre antes de cada alumno y el presupuesto se
cuenta desde el inicio del job (`SYNC_INICIO_EPOCH`).

**NCE-006 · Backend · Los inputs ambiguos se rechazan; no se elige uno en silencio.**
*Origen:* un body con `nota` y `notas` a la vez ignoraba `nota` sin avisar (2026-12-12). *Verificación:*
prueba `lote: nota y notas a la vez…`.

**NCE-007 · Backend · Lo que el usuario copia y pega se normaliza con generosidad.**
*Origen:* un código de invitación pegado desde WhatsApp con un punto al final daba "código no válido" y el
alumno pedía otro que no necesitaba (2026-12-12). *Verificación:* prueba de `normalizarCodigo`.

**NCE-008 · Backend · Una respuesta que no hizo lo pedido nunca es 2xx.**
`json(res, { error })` lleva un estado 4xx o 5xx. "Todavía no hay…" no es un error: va con `vacio: true` (y solo en
un GET). *Origen:* el GET de un alumno sin Instagram conectado respondía 200 con `{ error }`, y `/api/analisis`
devolvía "Todavía no hay publicaciones" igual que una falla: la interfaz no podía distinguir un error de una
espera (ingeniería inversa de Content Capital, 2026-12-18). *Verificación:* chequeo `json-error-con-estado`, que
lee la llamada completa aunque ocupe varias líneas. Si el estado es una variable (como el `status` de
`responderError`), el chequeo no puede evaluarlo y lo deja pasar.

**NCE-009 · Backend · Un filtro sobre una columna que crea una migración nueva no se despliega antes de esa
migración, salvo que el código tolere que la columna falte.**
PostgREST responde 400 si la URL filtra por una columna que no existe, y la sección entera deja de cargar.
*Origen:* Espía para alumnos agregó `workspace_id` a `cuenta_vigilada` en 0018. Filtrar por esa columna con
código desplegado antes de aplicar la migración rompe la lista de competidores del equipo (2026-12-18).
*Verificación:* revisión manual en el PR: el que agrega el filtro dice qué migración lo habilita y si ya está
aplicada en producción. Si no lo está, el código cae a un camino que no usa la columna.

**NCE-010 · Backend · Ninguna llamada a un proveedor sale antes de que la cuota de IP la permita.**
*Origen:* al acelerar la API, `identidad()` se lanzó en paralelo con la cuota de IP. Las respuestas eran las
mismas (401 y 429), pero con la cuota agotada cada pedido con un token inventado ya había salido hacia Supabase:
1.000 pedidos de una IP dieron 1.000 llamadas a Auth y 2.000 a PostgREST, contra 120 y 0 en `main`. La prueba
existente decía "sin leer datos" y excluía justo esas llamadas (2026-12-30, evaluadores de seguridad y backend).
*Verificación:* prueba `con la cuota de IP agotada y un token desconocido no sale NINGUNA llamada a Supabase` en
`pruebas/velocidad-api.test.mjs`. Una prueba de cuotas cuenta todas las llamadas, sin excluir ninguna.

**NCE-011 · Backend · Una lista de un tercero solo autoriza a borrar o a crear si se comprobó que llegó
completa.** Vacía, sin la clave esperada o con menos filas que el total informado es una falla, no "se borró todo".
*Origen:* con `{"opportunities": []}` de GoHighLevel, para el vigía nadie tenía oportunidad y creaba una en
Cerrada por cada venta; con una página faltante, el panel borraba 150 de 250 agendas y quedaba en verde; un
calendario sin `events` vaciaba las citas (2026-12-30, evaluador de backend, reproducido con red simulada).
*Verificación:* pruebas de `ingesta/pruebas/test_vigia.py` con página vacía, total menor y `events` ausente, que
exigen cero DELETE y cero POST.

**NCE-012 · Backend · Una tabla sincronizada la escribe un solo workflow.**
*Origen:* el diario y el de ventas cargaban las mismas tablas; el que lee antes y termina después pisa lo nuevo
con lo viejo (2026-12-30, detectado al diseñar la sincronización de ventas). *Verificación:* pruebas
`test_solo_gasto_no_toca_ventas` y `test_deja_las_cuatro_tablas_al_dia…`; los flags de los workflows, revisión
manual. Sigue pendiente en contenido: `sync-diario` y `sync-instagram` escriben las mismas piezas.

**NCE-013 · Backend · Un aviso en tiempo real no dispara escrituras irreversibles en otro sistema.**
*Origen:* riesgo detectado al diseñar el aviso del sheet: un "Cerró" elegido por error y corregido a los 20
segundos habría dejado la oportunidad en Cerrada en GHL, y de ahí ninguna regla la devuelve (2026-12-30).
*Verificación:* prueba `test_actualiza_el_panel_sin_escribir_en_ghl` y la de que el aviso no pide el vigía.

**NCE-014 · Backend · En un grupo de `concurrency`, una corrida en espera puede desaparecer: ningún input lleva
trabajo que las demás corridas no hagan.**
*Origen:* avisos y vigía compartían grupo; un aviso reemplazaba a la corrida del vigía que esperaba turno, y con
varios avisos seguidos las etapas no se movían nunca. El comentario decía "ninguno se pierde" (2026-12-30,
evaluadores de backend y seguridad). *Verificación:* la corrida decide por estado (cuándo corrió el último vigía
completo), con su prueba en `ingesta/pruebas/`; los YAML, revisión manual.

**NCE-015 · Backend · Una planilla que se lee mientras alguien escribe se valida fila por fila, y una fila a
medio editar no es una fila borrada.**
*Origen:* vaciar la celda Fecha para reescribirla borraba la venta del panel sin aviso; una fila ilegible
permanente impedía borrar y dejaba ventas duplicadas, en verde (2026-12-30, evaluador de backend).
*Verificación:* clase `SheetAMedioEscribir` en `ingesta/pruebas/test_vigia.py`.

**NCE-016 · Backend · Una acción que toca dos sistemas deja ver si quedó a medias, y la interfaz ofrece
terminarla.** "Vuelve a intentarlo" solo vale si el botón que queda visible repite la misma acción.
*Origen:* al quitar el acceso de un alumno, si la base cortaba los datos pero Supabase Auth fallaba, el aviso
decía "vuelve a intentarlo" y la fila solo ofrecía "Devolver acceso": reintentar devolvía el acceso
(2026-12-30). *Verificación:* prueba `una baja a medias se ve…` en `pruebas/acceso-alumnos-db.test.mjs` y
`pruebas/alumnos-tabla.test.mjs`.

## Base de datos

**NCE-020 · Base de datos · Cambiar los argumentos de una función obliga a dropear la vieja, en una
transacción, y a volver a dar los grants.**
*Origen:* `CREATE OR REPLACE` con otra lista de argumentos crea una sobrecarga y deja viva la versión
anterior con sus permisos (detectado al diseñar 0020). *Verificación:* chequeo `firmas-de-funcion`.

**NCE-021 · Base de datos · Toda función `security definer` lleva `set search_path = ''`.**
*Origen:* es la regla base de Supabase para funciones privilegiadas. Ya se aplica en todo el repo y el
chequeo impide que se rompa. *Verificación:* chequeo `definer-search-path`.

**NCE-022 · Base de datos · Toda migración se puede aplicar dos veces sin error.**
*Origen:* las `create policy` de la Fase A no tenían guarda y la migración fallaba la segunda vez
(2026-10-05). *Verificación:* chequeo `policies-reaplicables`, más aplicar la migración dos veces en su
prueba PGlite.

**NCE-023 · Base de datos · Las réplicas de prueba (shims PGlite) tienen las columnas que usan las
migraciones.**
*Origen:* la réplica de `historia` en `pruebas/alumnos-db.test.mjs` no tenía `publicado_en`. El índice de
0020 falló en la prueba, aunque en producción la columna existe desde 0001 (2026-12-11). **Se repitió al día
siguiente:** a la réplica de `workspace_miembro` en `pruebas/invitaciones-db.test.mjs` le faltaba `estado`
(2026-12-12). **Y una tercera vez el mismo día:** la réplica de `cuenta` no tenía el `username unique` de 0001,
así que la prueba de 0022 pasaba sin ver que la ingesta de competencia chocaba con la cuenta propia antes de llegar
al filtro. Lo encontró el verificador. *Verificación:* la prueba falla si falta una columna. Al crear un shim,
copia las columnas **y las restricciones** (`not null`, `unique`, FK) de la migración original. Solución de fondo
pendiente: una línea base del esquema real (A-01), para que las pruebas
apliquen las migraciones de verdad y no réplicas a mano.

**NCE-024 · Base de datos · Dos agentes no pueden usar el mismo número de migración.**
*Origen:* riesgo directo del trabajo en paralelo: dos worktrees crean `0022_…` y la segunda en mergear pisa
o reordena a la primera. *Verificación:* `npm run agentes -- migracion` para pedir el número, `npm run
agentes` para detectar choques y chequeo `migraciones-numeracion`.

**NCE-025 · Base de datos · Todo join o lateral por usuario usa una columna que encabeza un índice. Primero
se acota y después se hace el join.**
*Origen:* `pipeline_alumnos` recorría `workspace_miembro` entera por cada invitación, y además para todas
antes del `limit`. Con 3.000 filas tardaba 908 ms; con el filtro `estado = 'activo'`, que usa el índice
parcial, y una CTE que acota primero, tarda 74 ms (2026-12-12). *Verificación:* `EXPLAIN ANALYZE` en PGlite
con datos sintéticos (revisión manual del evaluador de base de datos).

**NCE-026 · Base de datos · Una migración que reemplaza definiciones de otra marca a la vieja como
"REEMPLAZADA".**
*Origen:* volver a aplicar 0013 después de 0020 crea una sobrecarga y la sincronización falla con
`function is not unique`. Volver a aplicar 0017 vuelve a 200 filas, y 0004 rompe las vistas. Volver a aplicar
0018 después de 0022 reabre la capa 3 de Espía. Esto último lo destapó una prueba que reaplicaba 0018 y dejaba
estado para las siguientes (2026-12-12).
*Verificación:* encabezado `-- REEMPLAZADA en parte por …` en el archivo viejo (revisión manual).

**NCE-031 · Base de datos · Una vista con `distinct on` u otra agregación no deja pasar el filtro de cuenta: se
prueba con `EXPLAIN` y volumen real, no solo con que devuelva lo correcto.**
*Origen:* `v_pieza_ranking` recorría las 48.369 filas de `pieza_metrica` dos veces por lectura y evaluaba RLS en
cada una: 5 a 8 s por lectura del Dashboard y cortes por statement timeout. La tabla gana una fila por pieza por
día, así que empeoraba sola (2026-12-30). *Verificación:* `pruebas/ranking-por-cuenta-db.test.mjs` comprueba el
plan con ~48.000 filas y que la vista nueva devuelve exactamente las mismas filas.

**NCE-032 · Base de datos · El cuerpo de una vista aplicada en producción queda versionado.**
*Origen:* 0006 cambió `v_pieza_tasa` en la base (agregó `en_ventana`) y el cuerpo vigente no está en el repo. La
0026 tuvo que leer la definición instalada y reemplazar solo el join, comparando todas las filas antes de
confirmar (2026-12-30). *Verificación:* revisión manual. Solución de fondo: la línea base del esquema real (A-01).

**NCE-033 · Base de datos · Un bloqueo de fila no protege si la fila puede no existir: se usa un candado por
dueño (`pg_advisory_xact_lock`).**
*Origen:* el `for share` de 0025 no bloqueaba nada para una cuenta creada a mano, que todavía no tiene fila de
invitación: una baja y un "Conectar Instagram" simultáneos dejaban un workspace activo después de la baja
(2026-12-30, evaluador de base de datos). *Verificación:* revisión manual de cada `for share` / `for update` en
funciones. PGlite tiene una sola conexión y no permite probar la carrera.

**NCE-034 · Base de datos · Una tabla que se sincroniza por ventana se lee con la misma ventana.**
*Origen:* el vigía revisa y borra citas de los últimos 45 días, y el panel leía la tabla entera: una cita sin
anotar quedaba para siempre en "Llamadas sin resultado" aunque después alguien anotara qué pasó (2026-12-30).
*Verificación:* prueba `las citas del vigía se leen con la misma ventana que el vigía revisa` en
`pruebas/velocidad-api.test.mjs`, que además compara la constante del servidor con `ATRAS` de `vigia_llamadas.py`.

## Seguridad

**NCE-040 · Seguridad · Toda tabla de `public` tiene RLS.**
*Verificación:* chequeo `rls-en-tablas`.

**NCE-041 · Seguridad · Nada se concede a `anon` ni a `public`.**
*Verificación:* chequeo `sin-grants-anon`.

**NCE-042 · Seguridad · Las consultas a tablas por cuenta llevan un filtro de cuenta explícito, además de
RLS.**
*Origen:* `historia_metrica` y `pieza_pilar` se pedían para todas las cuentas visibles. RLS impedía la
fuga, pero con muchos alumnos la consulta chocaba con `MAX_FILAS` y cortaba datos sin avisar (2026-12-11).
*Verificación:* chequeo `consultas-por-cuenta`.

**NCE-043 · Seguridad · Ningún secreto en `src/`, en variables `VITE_` ni en archivos versionados.**
*Verificación:* chequeos `secretos-en-front` y `secretos-versionados`.

**NCE-045 · Seguridad · Una fila propia no puede cambiar de dueño. Las ingestas de terceros y la propia no
comparten claves sin algo que las distinga.**
*Origen:* `pieza.post_id` es la clave primaria sola, y `ig_competencia.py` hacía upsert por `post_id` con
`cuenta_id = 'externa:…'`. Bastaba con que un alumno agregara en Espía a @leo o a otro alumno para que esas
publicaciones pasaran a "competidor" y la policy de Espía le abriera sus métricas privadas. **Severidad alta,
encontrado por el evaluador de seguridad (2026-12-12).** *Verificación:* trigger `pieza_cuenta_inmutable`
(0022) y pruebas `vigilar a otro alumno no le abre sus metricas…` y `0022 devuelve a su dueno…` en
`pruebas/espia-alumnos-db.test.mjs`. Las pruebas se verificaron por mutación: sin 0022, fallan. Quedaron tres capas:
`ig_competencia.py` no analiza cuentas propias ni envía sus publicaciones, el trigger rechaza el paso de propia a
`externa:`, y la policy de Espía solo muestra filas sin métricas privadas. Además, `cuenta.username` pasó a ser
único por tipo (propia o externa).

**NCE-047 · Seguridad · Una ingesta de datos ajenos verifica "¿es una cuenta propia?" antes de escribir, y la
falla de un elemento no corta la corrida.**
*Origen:* agregar a @leo en Espía hacía chocar el upsert de `externa:leo` con la cuenta de Leo. `rest()` cortaba
el proceso, y el `--todos` diario se caía siempre en el mismo punto, dejando sin refrescar a las cuentas
siguientes (2026-12-12). *Verificación:* prueba de humo de `main()` con Supabase y Meta simulados (cuenta normal,
cuenta propia, cuenta que falla). Pendiente: convertirla en prueba versionada.

**NCE-048 · Seguridad · Una policy que expone datos de terceros filtra también por el contenido de la fila, no
solo por la cuenta.**
*Origen:* la policy de Espía confiaba solo en el prefijo `externa:`. Una fila propia que se cruzara por un camino
no previsto (un alumno que cambió de @) quedaba legible con alcance y guardados (2026-12-12). *Verificación:*
prueba `aunque una fila propia se cruzara por otro camino…`.

**NCE-049 · Seguridad · Toda lectura de una tabla con dueño lleva el filtro de dueño en la URL, aunque hoy la
RLS ya acote.**
Las tablas con dueño son las que tienen `cuenta_id`, `usuario_id` o `workspace_id` según las migraciones (no una
lista fija), más las tablas hijas y vistas por cuenta, que llegan a la cuenta por join. Vale para
`traer('tabla', …)`, `si(cond, 'tabla', …)`, `rest('tabla?…')` y un `fetch` directo a `/rest/v1/tabla?…`. Solo
cuentan como filtro de dueño los operadores positivos: `col=eq.`, `col=in.`, `or=(col.eq.…)` y, para la lista del
equipo, `workspace_id=is.null`. `neq.`, `like.` y `not.is.null` acotan por tipo, no por dueño. Un `${…}` cuenta
solo si es una variable cuya definición lleva ese filtro (como `deCuenta`): `post_id=eq.${cuentaId}` filtra otra
columna. `traer('tabla')` sin consulta lee `select=*` y también falla. *Origen:* `rest('dashboard_tarea?select=*…')` en el GET del plan
no filtraba por `usuario_id`: la única capa era la RLS, y la lista fija de `consultas-por-cuenta` no veía
`rest()` ni esa tabla (2026-12-18). En la segunda vuelta, el evaluador de seguridad encontró que la primera
ampliación dejaba pasar 11 de 13 formas de lectura sin filtro (filtros negativos, `traer` sin consulta, la tabla
entre backticks, el `fetch` directo de `catalogo` y cualquier `${…}` que nombrara la cuenta). *Verificación:*
chequeo `consultas-por-cuenta`, ampliado. Una excepción legítima (por ejemplo, la lectura que descubre al dueño)
se marca con `eval-ok` y su motivo. Límites conocidos, que se revisan a mano: la tabla o el método en una
variable (`rest(recurso, { metodo })`) y las vistas nuevas por cuenta que no estén en la lista del chequeo.

**NCE-046 · Seguridad · El repo es público y los logs de GitHub Actions también: ningún script imprime el @,
las métricas, la demografía ni los cuerpos de error de un alumno.**
*Origen:* `ig_alumnos.py` imprimía el @ de cada alumno y hasta 400 caracteres de su demografía en logs que
cualquiera puede leer (2026-12-12). *Verificación:* chequeo `logs-publicos-sin-datos-de-alumnos`. En los
logs, el alumno se identifica con `etiqueta(con)` (prefijo del ID de conexión).
**Ampliada el 2026-12-30:** vale también para prospectos de ventas y para los cuerpos de error. Y ocultar el
nombre no alcanza: fecha + resultado + monto identifican a la persona. `setter_a_ghl.py` imprimía
`[hecho] <fecha> (nombre oculto) (Cerró): monto vacío → 3,000` dos veces por hora. En Actions los scripts de ventas
imprimen solo conteos. *Verificación ampliada:* el chequeo cubre los scripts de ventas, y una prueba de
`ingesta/pruebas/` corre `setter_a_ghl.main()` con `GITHUB_ACTIONS=true` y busca fecha, resultado y monto en la
salida (el chequeo estático no ve un monto que llega dentro de una variable).

**NCE-044 · Seguridad · Nunca se pide la contraseña de Instagram del alumno.**
El acceso es solo por el OAuth oficial. *Origen:* al diseñar la incorporación por formulario, "pasarnos su
cuenta" se podía interpretar como pedir credenciales (2026-12-12). *Verificación:* revisión manual del
formulario (`docs/onboarding-alumnos.md`).

**NCE-053 · Seguridad · Una fuente con datos personales se lee con credenciales, nunca por un enlace público.
ABIERTA.**
*Origen:* hallazgo crítico del evaluador de seguridad (2026-12-30), anterior al cambio evaluado. Este repo es
público: el detalle y el plan de corrección los tiene el dueño y se anotan acá cuando esté corregido.
*Verificación:* pendiente. Al cerrarlo se agrega el chequeo `fuentes-privadas` en `scripts/evals.mjs`.

**NCE-054 · Seguridad · Ningún secreto se pega en un SQL.** Se crea desde la pantalla de Vault y el SQL solo
comprueba que existe.
*Origen:* `supabase/reloj_vigia.sql` pedía pegar el token de GitHub y correr el archivo entero. Con
`log_statement = 'ddl'`, Postgres registra todo el texto enviado si alguna sentencia es DDL, token incluido
(2026-12-30, evaluador de base de datos, reproducido en PGlite). *Verificación:* chequeo `sql-sin-secretos-pegados`.

**NCE-055 · Seguridad · La lista desde donde se quitan accesos sale de quién puede entrar, no de cómo entró.**
*Origen:* la tabla de Alumnos salía de los códigos de invitación; una cuenta creada a mano en Supabase Auth
(permitido por `docs/instagram-alumnos.md`) entraba al panel y no aparecía, así que no se le podía quitar el
acceso (2026-12-30). *Verificación:* prueba `una cuenta creada a mano, sin codigo, aparece…` en
`pruebas/acceso-alumnos-db.test.mjs`.

## Interfaz

**NCE-060 · Interfaz · Lo que se muestra una sola vez no se cierra, reemplaza ni pierde sin confirmar.**
*Origen:* "Listo", crear otro código o salir de la sección borraban sin aviso hasta 50 códigos que no se
pueden volver a ver (2026-12-12). *Verificación:* revisión manual del evaluador de interfaz. Para salir de una
vista con algo irrecuperable: `bloquearSalida()` de `src/lib/salida.ts` más `beforeunload`. **Regresión parcial
encontrada por el verificador el mismo día:** el primer arreglo cubría el menú, pero no "Salir", el botón Atrás
del navegador ni el selector de punto de vista. *Verificación ampliada:* chequeo `ui-salida-protegida`.

**NCE-061 · Interfaz · Los tiempos que se prometen al usuario salen de una sola constante, basada en lo
medido.**
*Origen:* 4 textos prometían "menos de una hora" o "unos minutos". En la práctica, la sincronización corre
con una separación mediana de 8,2 h. Además, `ig_alumnos.py` guardaba "Lo reintentamos en una hora" como error
visible en el panel del alumno (2026-12-12). *Verificación:* chequeo `ui-promesas-de-tiempo`, que revisa `src/`,
`backend/`, `server.mjs` e `ingesta/tools/`.

**NCE-062 · Interfaz · Todo campo tiene nombre accesible y toda imagen tiene `alt`.**
*Origen:* había 3 campos cuyo texto visible no estaba asociado al control (2026-12-12). *Verificación:*
chequeos `ui-campos-con-nombre` y `ui-imagenes-con-alt`.

**NCE-063 · Interfaz · Los avisos dinámicos van en una región `aria-live` ya montada, y después de una
acción el foco va al resultado.** Una confirmación en línea enfoca su opción segura y, al cancelar, devuelve el
foco al botón que la abrió. Un aviso repetido se vacía antes de reescribirse; si no, el lector de pantalla no
lo anuncia (2026-12-12). *Verificación:* revisión manual.

**NCE-065 · Interfaz · No mezclar validación nativa (`minLength`, `required`) con mensajes propios sin
`noValidate`.**
*Origen:* el `minLength` del navegador tapaba el mensaje propio del registro, a veces en inglés
(2026-12-12). *Verificación:* revisión manual.

**NCE-064 · Interfaz · Todo error dice qué hacer, y si manda a "revisar" algo, ese algo se recarga.**
*Origen:* el error de lote decía "revisa la lista", pero la tabla no se recargaba y mostraba datos viejos
(2026-12-12). *Verificación:* revisión manual.

**NCE-067 · Interfaz · Todo indicador de foco llega a 3:1 contra los fondos de los dos temas.**
*Origen:* el `:focus-visible` global usaba `--prime-gold-pale` (#fde6a8), que da 1,19:1 sobre el lienzo claro, y
los campos usaban `--prime-gold-bright` (1,37:1): con teclado no se veía dónde estaba el foco (2026-12-18).
*Verificación:* chequeo `ui-contraste-foco`. Resuelve los tokens de `src/theme.css` por tema (`:root`, más
`:root[data-theme="dark"]` o `:root:not([data-theme="dark"])`) y mide el color de `outline`, `border` y
`box-shadow` de cada regla `:focus-visible` o `:focus-within` contra `--bg`, `--superficie` y
`--superficie-alta`. Lo que no puede resolver (`color-mix`, `currentColor`, transparencias) aparece como aviso,
no como falla: revísalo a mano.
*Ampliación (2026-12-18, evaluador de interfaz):* una regla de foco con `outline: none` (o `0`) y sin otro
indicador (borde, sombra, fondo o subrayado) también falla: anular el foco sin reemplazo es peor que un foco de
poco contraste, y antes pasaba sin falla ni aviso. Si el reemplazo es un fondo o un subrayado, el chequeo avisa
para que revises el contraste a mano.

**NCE-068 · Interfaz · "Todavía no hay" no es un error, y "esperando la primera sincronización" no es "no hay
publicaciones".**
*Origen:* `/api/analisis` respondía `{ error: "Todavía no hay publicaciones…" }` y la interfaz le mostraba un error
a un alumno recién conectado, al que solo le faltaba esperar (2026-12-18). *Verificación:* chequeo
`ui-vacio-no-es-error` (en `server.mjs` y `backend/`, un `error: "Todavía…"` sin `vacio: true` en el mismo objeto
falla) y prueba de `clasificar()` en `pruebas/vacios.test.mjs`.

**NCE-069 · Interfaz · Agregar un valor a un tipo unión obliga a revisar cada comparación con sus literales.**
TypeScript no avisa cuando `estado === "vacio"` deja de cubrir un caso nuevo: el valor nuevo cae en silencio en la
rama por defecto. *Origen:* `estado_sincronizacion` ganó `"sin_publicaciones"`, pero `Piezas.tsx` e
`Historias.tsx` seguían comparando con `=== "en_proceso"`: el alumno veía "No hay publicaciones con estos
filtros" y `tsc` pasaba. Lo encontró el evaluador de interfaz (2026-12-18). *Verificación:* revisión manual
(busca el tipo y cada `=== "…"` sobre él). Cuando exista un helper único en `src/lib/` que clasifique el estado
(con un `switch` y `const _: never = x`), las vistas lo usan a él y no comparan literales, y entonces se agrega
el chequeo `ui-estado-sincronizacion-unico`.

**NCE-070 · Interfaz · Un número con etiqueta se calcula con lo que la etiqueta dice.** Un porcentaje sobre una
lista que la fuente recorta usa el total real, no la suma de lo recibido; una etiqueta con período ("últimas 24
horas") filtra por ese período; un conteo no sale de una lista recortada para mostrar.
*Origen:* Santiago aparecía con 53,2 % y era 31,5 % (se dividía por las 45 ciudades que entrega Instagram);
"Historias activas: 149, últimas 24 horas" eran todas las guardadas (las reales eran 6); el pipeline de Ventas
contaba "Agendado" sobre las últimas 40 agendas (2026-12-30). *Verificación:* `pruebas/pestanas.test.mjs` y la
prueba `entrega todas las agendas` de `pruebas/ventas.test.mjs`.

**NCE-071 · Interfaz · Un ranking por costo o tasa separa las muestras chicas.**
*Origen:* el anuncio n.º 1 por costo por conversación tenía una sola conversación; en Espía salían "335,6x"
contra una mediana casi nula (2026-12-30). *Verificación:* `pruebas/pestanas.test.mjs`.

**NCE-072 · Interfaz · "Actualizado" es por fuente, y "cuándo se comprobó" sale de la hora de la respuesta, nunca
de que el dato haya cambiado.**
*Origen:* con el sheet tres días atrasado, Ventas decía "actualizadas hace un momento" (miraba GHL). Y al
integrar la caché con ese aviso, "Traer lo último" no hacía nada: si la respuesta no cambia, la caché conserva el
mismo objeto, el aviso lo usaba como reloj y culpaba a la pantalla cuando la caída era la fuente (2026-12-30).
*Verificación:* pruebas `el sheet atrasado se ve aunque GHL esté al día` y la de dos respuestas iguales separadas
por horas, en `pruebas/ventas.test.mjs`.

**NCE-073 · Interfaz · Un refresco automático no le cambia la pantalla a quien está haciendo algo, y no pierde
datos por el camino.** No reinicia formularios; una respuesta leída antes de guardar no pisa lo guardado; un pedido
abortado por una escritura se repite; una recarga que falla no desmonta una vista que ya tenía datos (salvo
401/403); la caché del navegador se separa por usuario, no por token (el token rota cada hora).
*Origen:* al agregar caché con revalidación y sondeo cada 45 s: una ficha a medio escribir se habría borrado,
guardar una nota durante un refresco descartaba el dato nuevo sin volver a pedirlo, y "Volver a cargar" con un
corte de red cerraba el editor de metas (2026-12-30). *Verificación:* `pruebas/cache-cliente.test.mjs`.

**NCE-074 · Interfaz · Un `var(--x)` que no existe no da error: la regla se descarta en silencio.**
*Origen:* `.btn-primario` usaba `var(--fondo)`, que nunca existió; en tema oscuro el botón principal de Mesa
quedaba con texto marfil sobre dorado (2026-12-30). *Verificación:* chequeo `ui-tokens-definidos`.

**NCE-075 · Interfaz · Un umbral de alarma se publica junto con el proceso que lo hace cumplible, y cuenta el
horario de ese proceso, no horas corridas.**
*Origen:* "atrasado" en Ventas se fijó en 2 horas suponiendo cargas cada 10 minutos, pero el reloj que las
dispara todavía no estaba encendido en producción: con las cargas reales (cada 4 a 9 h) el panel habría estado en
alarma el 60 % del día, y una falla real ya no se distinguiría. Además, contar horas corridas daría una falsa
alarma cada mañana, porque el reloj no corre de noche (2026-12-30). *Verificación:* prueba que compara el horario
con `supabase/reloj_vigia.sql`; el valor del umbral, revisión manual (el PR dice con qué frecuencia medida se
calculó).

**NCE-076 · Interfaz · Un cambio local que tapa a la fuente guarda el valor que reemplazó y caduca cuando la
fuente cambia.** Y dice, donde ocurre, que solo existe en ese navegador.
*Origen:* mover una tarjeta del pipeline se guardaba en `localStorage` y tapaba para siempre lo que dijera el
sheet o GHL, incluso una compra posterior; el resto del equipo no lo veía (2026-12-30). *Verificación:*
`pruebas/ventas.test.mjs`. Pendiente: guardar el pipeline en la base.

**NCE-077 · Interfaz · Los textos para el usuario no nombran scripts, tablas, migraciones ni permisos, y el
`catch` de un `fetch` nunca muestra el mensaje del navegador.**
*Origen:* Historias mostraba `ig_dump.py` a los alumnos, Anuncios `ADSET_PAUSED`, Palabra clave nombres de
vistas; un corte de red en Alumnos mostraba el texto del navegador en inglés (2026-12-30). *Verificación:*
revisión manual del evaluador de interfaz.

**NCE-078 · Interfaz · La acción de cada fila se ve sin desplazarse de lado, y los cortes responsivos miden el
contenedor, no la ventana.**
*Origen:* "Quitar acceso" quedaba fuera de la pantalla en celular; el primer arreglo cortaba a 760 px de ventana
y en iPad vertical, con el menú lateral de 248 px, volvía a quedar cortado (2026-12-30). *Verificación:* revisión
manual a 390, 780 y 1440 px. Un hijo `position: absolute` sin ancestro posicionado causó dos desbordes más.

## Proceso

**NCE-080 · Proceso · Un chequeo que da un falso positivo se corrige; no se silencia.**
*Origen:* la primera versión de `ui-campos-con-nombre` confundía el `=>` de `onChange={(e) => …}` con el
cierre de la etiqueta y daba 11 falsos positivos (2026-12-12). *Verificación:* `pruebas/evals.test.mjs`.
`eval-ok` exige un motivo.

**NCE-081 · Proceso · No se promete una frecuencia basada en el `schedule` de GitHub Actions.**
*Origen:* el cron "cada hora" corrió con una separación mediana de 8,2 h (100 corridas, nov–dic 2026).
*Verificación:* revisión manual. Si hace falta frescura de verdad, se dispara desde afuera.

**NCE-082 · Proceso · Lo que cada agente verificó en su rama se vuelve a evaluar integrado: los errores están
en las costuras.**
*Origen:* cinco agentes trabajaron en paralelo y cada rama pasaba sus pruebas. Los hallazgos más serios de la
evaluación aparecieron al juntarlas: la caché de uno con el aviso de frescura de otro ("Traer lo último" no hacía
nada), las cuotas reordenadas con la identidad adelantada, y un umbral de alarma que dependía de un reloj que
todavía no estaba encendido (2026-12-30). *Verificación:* el `evaluador` corre sobre el diff integrado, no sobre
cada rama, y la app integrada se recorre en el navegador antes de cerrar.

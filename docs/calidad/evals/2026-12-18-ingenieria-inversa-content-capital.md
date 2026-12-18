# Evaluación 2026-12-18: qué llevar de Content Capital a Prime Club

Es una evaluación **antes de implementar**: no hay diff. Se le hizo ingeniería inversa a otra app web para
clientes de una consultora (Content Capital: Next.js App Router, Server Actions, Supabase, Vercel AI SDK) y se
evaluó qué patrones de interfaz, producto y backend conviene llevar a Prime Club.

El material crudo (bundles, salida de REA, capturas de pantalla y reportes por área) queda **fuera del repo**, en
la carpeta local de análisis de REA (`~/Desktop/rea/.analisis/contentcapital/`). El repo es público, y ese
material tiene datos de negocio de una cuenta real y detalles internos de un tercero. Aquí solo van los patrones
y lo que encontramos en nuestro propio código.

**Estado base:** `node scripts/evals.mjs --json` en verde (16 chequeos, 0 fallas), según los cuatro evaluadores.

## Cómo se hizo

1. **Captura (solo lectura):** con la sesión de Chrome del cliente se recorrieron 12 pantallas, sin apretar
   ningún botón que escriba. Se bajaron los 53 bundles JS y los 4 CSS, que son públicos e inmutables.
2. **REA** (`rea-agents` 6.7.0, `analyze-javascript-application`): grafo de 142 nodos, con 21 endpoints, 13
   accesos a storage y 1 worker. Se quedó sin memoria en el chunk del framework (`30yg6…`); está declarado como
   limitación.
3. **Tres analistas en paralelo** (interfaz, producto y backend): reconstruyeron cada capa con evidencia del
   bundle y la compararon con Prime Club.
4. **Loop de feedback 1, verificadores adversariales:** revisaron 126 afirmaciones. Interfaz y producto: 70
   (48 confirmadas, 17 imprecisas, 3 falsas, 2 no verificables). Backend: 56 (44 confirmadas, 10 imprecisas, 2
   falsas). Cada analista corrigió su reporte, y los tres acordaron por mensaje directo una sola definición del
   Índice Prime y de "Tu mayor oportunidad".
5. **Backlog consolidado** de 19 ítems en 5 fases.
6. **Loop de feedback 2, subagente `evaluador`** una vez por área (backend, base de datos, seguridad e
   interfaz), en paralelo, contra el código real. Base de datos prototipó M1 y M2 en PGlite con 1.000 alumnos y
   613.021 mediciones. Seguridad confirmó tres fugas en PGlite.

## Lo que aprendimos de Content Capital (patrones, no identidad)

- **Loop de puntaje:** medición ponderada por área → "mayor oportunidad" = la que más sumaría llevada a 10
  (`(100 − nota) × peso / Σ pesos / 10`, oculta si es < 0,05) → trabajar el área → volver a medir → delta en el
  historial. Umbrales Bien ≥ 75 y Ajustar ≥ 50 sobre una escala interna de 0 a 100 que se muestra sobre 10.
- **Honestidad con los datos:** "resultado provisorio", "quedó 1 dato sin completar" con la pregunta pendiente, y
  esquemas de salida con `provisorio` y `datos_faltantes`.
- **Inicio orientado a la acción:** "N cosas para avanzar hoy" y herramientas que muestran su estado.
- **Loop humano + IA:** check-in quincenal (el 1 y el 15) con un recordatorio que sale como máximo una vez por
  día, y devolución del consultor en la misma pantalla.
- **Agentes con contexto compartido:** `useChat` (AI SDK v6+), que manda solo el último mensaje. El historial
  queda en el servidor, las herramientas tienen esquema y se ven mientras llegan, y "guardar en el planificador"
  va en dos pasos (primero revisa sin escribir y después crea).
- **Server Actions** con respuesta `{ok, message|error, data}`, `router.refresh()` y `expectedUpdatedAt` en los
  formularios.
- **Tokens en 3 capas** (paleta → semánticos → alias), sombras en capas, escala de z-index con nombre, resortes
  con `linear()` y foco con contraste suficiente.
- **No se lleva:** la auditoría de oferta y la prospección (no son de Instagram orgánico), la identidad visual y
  el voseo, el sidebar riel de iconos, las lecturas PostgREST desde el navegador y las rúbricas o prompts en el
  bundle del cliente.

## Hallazgos en el código actual de Prime Club (sin esperar al backlog)

| # | Área | Sev. | Hallazgo | Estado | Regla propuesta |
|---|---|---|---|---|---|
| 1 | Interfaz | **Alta** | El foco es casi invisible en el tema claro: `:focus-visible` global a 1,19:1 (`src/theme.css:168-172`) y bordes de foco de los campos a 1,51:1 (`:875`, `:2434`, `:2699`, `:2929`). Lo heredan los `.btn` sin regla propia | Pendiente (Q1) | NCE-067 + chequeo `ui-contraste-foco` |
| 2 | Interfaz | Media | El alumno ya sincronizado y con 0 publicaciones recibe `en_proceso` para siempre (`server.mjs:537-611`): "tus datos aparecen dentro de las próximas horas" | Pendiente (Q2) | NCE-068 |
| 3 | Interfaz / Backend | Media | `useApi` convierte cualquier `{error}` con status 200 en la tarjeta roja de error (`src/hooks/useApi.ts:28`, `aviso:null` fijo en `:40`). Hoy lo ve sobre todo Leo (Ventas sin datos, `server.mjs:1046`) | Pendiente (Q2) | NCE-068 |
| 4 | Backend | Media | `server.mjs:1438` responde 200 con `error` también a POST y DELETE: una escritura que no se hizo no es 2xx | Pendiente | NCE-008 |
| 5 | Seguridad | Media (latente) | El GET de `/api/plan` (`server.mjs:1572`) y los de `/api/ideas` (`:1715`, `:1757`) no filtran por dueño y dependen solo de la RLS. Cualquier policy nueva para otro tipo de usuario mezcla los datos de los alumnos en las pantallas de Leo (confirmado en PGlite) | Pendiente: **requisito de M6 y M7** | NCE-049 |
| 6 | Interfaz | Media | NCE-063 roto: "Entendido" en la Bienvenida deja el foco en `body` (`src/views/Resumen.tsx:214-229`) | Pendiente | (NCE-063 vigente) |
| 7 | Interfaz | Media | El chequeo `ui-salida-protegida` no ve los cambios de pestaña internos (`scripts/evals.mjs:415`) | Pendiente | Ampliar NCE-060 |
| 8 | Interfaz | Baja | `Aro`, `SummaryPanel` y `PlanSemanal` existen pero no se montan en ninguna vista | Informativo | — |
| 9 | Interfaz | Baja | Hay dos fuentes de verdad de tokens: "Look Moka" (`theme.css:2059-2074`) redefine el tema claro, y `.card` y `.kpi-val` están declarados dos veces | Pendiente (F5) | Chequeo `ui-hex-en-tokens` |

## Backlog con el veredicto de los evaluadores

Impacto (I) y esfuerzo (E) de 1 a 5. El esfuerzo ya incluye la corrección de los evaluadores.

| ID | Qué | I | E | Veredicto | Condiciones clave |
|---|---|---|---|---|---|
| Q1 | Foco con `var(--acento)` (4,72:1 en claro, 10,3:1 en oscuro) | 4 | 1 | APLICAR CON CAMBIOS | Incluir también los 4 bloques de campos. Dentro de una tarjeta oscura en claro da 3,53:1 (pasa por poco) |
| Q2 | Vacío ≠ error | 4 | 2 | APLICAR CON CAMBIOS | `vacio:true` solo en GET y manteniendo `error` (por los bundles viejos en caché). Quitar `comando` y `detalle` en un solo punto si `user.tipo === 'alumno'`. Separar "esperando la primera sincronización" de "sincronizado sin publicaciones". `clasificar(status,data)` como función pura con su prueba |
| Q3 | `retry-after` real | 1 | 1 | POSTERGAR | El front no lo lee. Si se hace: de 1 a 60, nunca 0, y que `rateLimit` siga devolviendo un booleano |
| Q4 | Tema según el sistema | 2 | 1 | APLICAR CON CAMBIOS | Antes, revisar a mano las 7 vistas del alumno en tema oscuro |
| Q5 | `--capa-*` / plegable animado | 2 | 1 | APLICAR / POSTERGAR | Chequeo `ui-capas` |
| F1 | "Para hacer hoy" | 5 | 2 | APLICAR CON CAMBIOS | Con IG vencida, solo reconectar. Días en America/Santiago, comparados contra `ultima_sincronizacion`. Función pura `tareasDeHoy` sin ruta nueva. N en una constante. Foco a la siguiente tarea |
| F2 | Recorrido inicial que se marca solo | 4 | 2 | APLICAR CON CAMBIOS | Clave de localStorage por usuario, solo booleanos. Recargar `yo` en `visibilitychange`. Que absorba a la Bienvenida |
| F3 | `Tendencia` / `Sparkline` | 5 | 3 | APLICAR CON CAMBIOS | Eje X por fecha. `null` corta la línea. El estado base del CSS es el final, porque con movimiento reducido el global es `animation:none` |
| F4 | Toasts / tokens de movimiento | 3 | 2 | APLICAR / POSTERGAR | Región `aria-live` montada desde el inicio. Solo confirmaciones. El foco va igual al resultado |
| F5 | Un solo bloque de tokens | 3 | 3 | APLICAR CON CAMBIOS, antes de F3 y M1 | Moka fija `--radio:14px`, que cambiaría el tema oscuro. Comparar `getComputedStyle` antes y después |
| M1 | Índice Prime semanal + "Tu mayor oportunidad" | 5 | 4-5 | APLICAR CON CAMBIOS | Ver la sección siguiente. **Descartar el veredicto en los KPI** (periodo distinto y áreas que no corresponden) |
| M2 | Tablero de cohorte para Leo | 5 | 3 | APLICAR CON CAMBIOS, después de M1 | `indice_alumnos()` `security definer` + `es_admin()` adentro + `revoke` a public y anon (con `invoker` no ve las conexiones). Lateral `limit 1` para la conexión. Columna de check-in desde el día 1. Prototipo: 12,5 ms con 1.000 alumnos |
| M3 | Meta mensual del alumno | 3 | 2 | APLICAR CON CAMBIOS, con M1 | Por `workspace_id`, no por `cuenta_id` (se perdería al cambiar de @). Piso de meta en `config` para que el alumno no se infle la Constancia |
| M4 | Check-in quincenal + devolución | 4 | 4 | APLICAR CON CAMBIOS (fase 3) | La devolución en una tabla aparte o por una RPC `definer` (si no, el alumno la falsifica, confirmado en PGlite). El período lo calcula la base en hora de Chile. Debe funcionar sin IG vigente. `<dialog>` nativo. Sin borradores en localStorage |
| M5 | Campana de pendientes | 3 | 2 | APLICAR CON CAMBIOS, después de M1 y M4 | En `/api/yo` (`/api/cabecera` no le llega al alumno sin IG). `href` desde un mapa interno fijo. `Promise.allSettled` |
| M6 | Plan semanal del alumno | 4 | 3 | APLICAR CON CAMBIOS | **Antes**, el hallazgo 5. `workspace_id` por trigger. Lectura del admin por función por alumno, no con policy amplia. Validar `pieza_id` contra la cuenta |
| M7a | "Guardar como idea" del alumno | 3 | 3 | APLICAR CON CAMBIOS | Tabla aparte o patrón 0018, con unicidad por dueño (con el `unique` global actual, el 409 le revela al alumno qué guardó Leo). URLs derivadas en el servidor |
| M7b | Contexto de marca | 3 | 2 | POSTERGAR | Hasta M8 no lo usa nadie. Cuando se haga, por `workspace_id` |
| M8 | Agente de guiones con IA | 4 | 5+ | POSTERGAR | Factorizar `atender` antes (una entrada nueva se saltaría identidad, cuota y `RUTAS_ALUMNO`). Sin `SERVICE_KEY`. Cuota diaria de LLM. Herramientas que no aceptan `cuenta_id` del modelo. `onError` propio. El renderer sin `<img>` (CSP). Prompts solo en `backend/` |
| M9 | Control de conflictos en `idea` | 1 | 1 | POSTERGAR | Solo si M7 suma editores |

## El Índice Prime, tal como lo dejaron los evaluadores (M1)

Definición acordada por los tres analistas: 4 áreas (Constancia 30, Valor 35, Distribución 20, Crecimiento 15;
los pesos van en `config` y se validan con Leo). Historias y pilares quedan fuera (NCE-081: los alumnos se
sincronizan con una mediana de 8,2 h y solo se traen sus historias activas). Cortes únicos: Crítico < 50 ≤
Ajustar < 75 ≤ Bien.

Lo que cambió la evaluación:

1. **Comparar las piezas a la misma edad** (Alto, base de datos). Las métricas son acumuladas. Comparar la
   última medición de las piezas recientes contra la línea base castiga a quien publicó hace poco: un alumno
   constante sacaba 42,9 (Crítico) en lugar de 60. Hay que tomar la primera medición con edad entre N y 2N días.
2. **Recalibrar `r = 1 → 60`** (Alto). Con esa conversión, un alumno constante nunca llega a "Bien".
3. **Una sola fórmula y un solo denominador:** pesos de las áreas con dato y no provisorias, en una única
   función SQL (`indice_de_cuenta`). No se duplica en JS.
4. **La semana en America/Santiago**, no en UTC. Constancia **sin dato** (no 0) si no hubo sincronización.
   Delta "no comparable" si cambia el conjunto de áreas. Cada fila guarda `pesos jsonb` y `meta_semanal`.
5. **Fuera de la ingesta** (NCE-005): job semanal con relleno de semanas que falten (NCE-081) y sin métricas
   en los logs públicos (NCE-046). Leer la tabla antes de aplicar la migración no debe tumbar
   `construirAnalisis`.
6. **Interfaz:** el veredicto sale del valor redondeado que se muestra (con 74,6 la pantalla diría "7,5 ·
   Ajustar"). Sin índice va "—", nunca un arco en 0. "Basado en 2 de 4 áreas" cuando corresponda. La tarjeta
   oscura necesita tokens propios (en claro, `--texto` no se lee). Ningún texto causal: "suma +1,6" es
   aritmética, pero "las piezas que más seguidores trajeron" insinúa causa.

Prototipo validado: migración aplicada dos veces sin error, `calcular_indice_semanal` en 2,2 s para 1.001
cuentas, RLS por alumno y permisos (alumno → `sin_permiso`).

## Reglas nuevas propuestas (el loop)

Entran en `no-cometer-errores.md` **con su chequeo o su prueba** cuando se implemente el primer ítem que las
toque, como pide el proceso. Están numeradas con los huecos libres de cada área.

| Regla | Área | Qué dice | Verificación |
|---|---|---|---|
| NCE-008 | Backend | Una respuesta que no hizo lo pedido nunca es 2xx. "Todavía no hay" va con `vacio:true` y solo en GET | Prueba `pruebas/api-alumno.test.mjs` + chequeo `json-error-con-estado` |
| NCE-027 | Base de datos | Toda función nueva de `public` que no sea trigger revoca EXECUTE a `public` y `anon`. Si es `definer` y la llama una sesión, valida al llamador adentro (`auth.uid()` o `es_admin()`) | Chequeos `funciones-execute-revocado` + `definer-valida-llamador` (hoy pasan) |
| NCE-028 | Base de datos | Las métricas acumuladas se comparan entre piezas a la misma edad, nunca con la última medición | Prueba en `pruebas/indice-db.test.mjs`: un alumno constante saca la nota de r = 1 |
| NCE-029 | Base de datos | Toda función plpgsql nueva se prueba llamándola, no solo aplicando la migración (el prototipo pasó la migración dos veces y falló en la primera llamada) | Chequeo `funciones-probadas` |
| NCE-030 | Base de datos | En una tabla con varios dueños, toda clave única natural incluye la columna del dueño | Chequeo `unique-por-inquilino` |
| NCE-049 | Seguridad | Toda lectura de una tabla con dueño lleva el filtro de dueño en la URL, aunque hoy la RLS ya acote. La lista de tablas sale de las migraciones | Ampliar `consultas-por-cuenta` para que reconozca `rest('tabla?…')`. El caso `:1572` debe saltar desde el primer día (corregirlo, no silenciarlo) |
| NCE-050 | Seguridad | Las restricciones de rol y de columna viven en la base, no en `RUTAS_ALUMNO`: el alumno llama a PostgREST y a `/rpc` directo con su JWT | Prueba PGlite con la matriz de acceso completa (alumno A, alumno B, lectura, admin, anon) por cada tabla nueva |
| NCE-066 | Interfaz | El veredicto se calcula sobre el valor redondeado que se muestra; los cortes y sus textos salen de una sola constante | Prueba `pruebas/indice.test.mjs` (74,6 / 74,95 / 49,96) + chequeo `ui-umbrales-unicos` |
| NCE-067 | Interfaz | Todo indicador de foco llega a 3:1 contra los fondos de los dos temas | Chequeo `ui-contraste-foco` (el `#fde6a8` actual debe fallar) |
| NCE-068 | Interfaz | "Todavía no hay" no es un error, y "esperando la primera sincronización" no es "no hay publicaciones" | Prueba de `clasificar()` + chequeo `ui-vacio-no-es-error` |
| Ampliación de NCE-046 | Ingesta | `logs-publicos-sin-datos-de-alumnos` revisa todo `ingesta/tools/*.py` y los `run:` de los workflows, no solo los archivos según su nombre | Caso nuevo en `pruebas/evals.test.mjs` |
| Ampliación de NCE-060 | Interfaz | `ui-salida-protegida` detecta los cambios de pestaña o subvista internos | Caso nuevo en `pruebas/evals.test.mjs` |

## Orden recomendado

1. **Fase 0 (un PR, sin migración):** hallazgos 1–7 de la tabla de arriba (Q1 extendido, Q2 rediseñado, el filtro
   de dueño en plan e ideas, el foco de la Bienvenida), con NCE-008, 049, 067 y 068 y sus chequeos.
2. **Fase 1:** F5 → F3 → F1 + F2 → toasts.
3. **Fase 2:** M1 + M3 → M2 (con NCE-027 a 030, 050 y 066).
4. **Fase 3:** M4 → M5.
5. **Fase 4:** M6 → M7a. M7b, M8 y M9 quedan postergados.

Pendiente de decidir con Leo: los pesos del índice, la meta mínima y si el rol `lectura` del equipo ve el
tablero de cohorte.

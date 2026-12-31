# Evaluación 2026-12-30: auditoría integral (velocidad, ventas al día, alumnos y pestañas)

Auditoría del panel en producción (`app.primeclubacademy.io`) y de su ingesta, seguida de cinco frentes de trabajo
en paralelo, cada uno en su worktree y su rama desde `main`, integrados en `mejoras/integracion`. Sobre el diff
integrado corrió el `evaluador` una vez por área (backend, base de datos, seguridad e interfaz), y sus hallazgos se
corrigieron en una segunda ronda. Todo lo que tocó la base real fue de solo lectura: no se aplicó ninguna
migración, no se escribió en GoHighLevel ni en el sheet y no se disparó ningún workflow.

**Estado final:** `npm run evals` en verde (21 chequeos, 0 fallas; 442 pruebas), `npm run test:ingesta` en verde
(66 pruebas) y `npm run build` sin errores. Rama `mejoras/integracion`, 24 commits sobre `main`, sin push.

## Qué encontró la auditoría

| Área | Hallazgo | Evidencia |
|---|---|---|
| Datos | "Sincronizar todo (diario)" terminaba en rojo todos los días | Corridas del 25 al 29-dic: una de las 9 cuentas de Espía responde `Invalid user id` y esa sola falla tumbaba el job |
| Datos | El sheet del setter y GHL se leían una vez al día y con horas de atraso | Cron a las 09:40 UTC, corridas reales entre 15:50 y 20:20 UTC |
| Datos | "Sincronizar Instagram (cada hora)" corre cada 4 a 9 h | Historial de Actions; las historias desaparecen de la API a las 24 h |
| Datos | Un panel abierto nunca se refrescaba solo | `useApi` no revalidaba ni sondeaba |
| Velocidad | `v_pieza_ranking` tardaba 5 a 8 s por lectura, con cortes por statement timeout | Recorre las 48.369 filas de `pieza_metrica` dos veces por lectura y evalúa RLS en cada una |
| Velocidad | 4 a 5 viajes de red en serie antes de consultar un dato, en cada request | `identidad()` + dos cuotas; piso medido de 350 a 460 ms por llamada |
| Velocidad | Arranque en cascada y cada cambio de pestaña volvía a pedir todo | `getSession` → `/api/yo` → `/api/analisis`; sin caché en el cliente |
| Velocidad | Assets con hash servidos con `max-age=0`; fuente de Google bloqueando el primer dibujo | Cabeceras de producción |
| Alumnos | Quitar el acceso de un alumno estaba escrito y nunca llegó a producción | Commit `606a7b7`, sin PR y desfasado de `main` |
| Pestañas | Cuatro pestañas mostraban datos equivocados | Ver "Diseño" abajo |

## Qué cambió

| # | Frente | Cambio | Regla |
|---|---|---|---|
| 1 | Ventas al día | `POST /api/hooks/ventas` (`backend/hooks.mjs`): aviso con secreto que solo dispara `sync-ventas.yml`; nunca lee el cuerpo | NCE-013 |
| 2 | Ventas al día | Apps Script versionado (`ingesta/apps-script/aviso_panel.gs`) que avisa 8 s después de la última edición del sheet | — |
| 3 | Ventas al día | `sync-ventas.yml` con camino rápido (`finanzas_a_supabase.py --solo ventas`) y vigía por turno; el diario ya solo carga el gasto | NCE-012, NCE-014 |
| 4 | Ventas al día | `supabase/reloj_vigia.sql`: pg_cron dispara ventas cada 10 min, Instagram cada hora y el diario a las 06:40 de Chile | NCE-081 |
| 5 | Ventas al día | Diario en verde: Espía solo queda en rojo si no responde ninguna cuenta | NCE-047 |
| 6 | Ventas al día | Rescatado el PR #5 (vigía de llamadas, migración 0023), que estaba en conflicto desde el 16-dic | — |
| 7 | Velocidad | Migración `0026_ranking_por_cuenta.sql`: la última métrica de cada pieza se busca por clave primaria | NCE-031, NCE-032 |
| 8 | Velocidad | Identidad recordada 20 s por hash del JWT, cuotas en un solo viaje, `Server-Timing` | NCE-010 |
| 9 | Velocidad | Caché por usuario con revalidación de fondo, `/api/frescura` cada 45 s, arranque en paralelo, precarga de vistas | NCE-073 |
| 10 | Velocidad | Assets inmutables por un año; Manrope autoalojada y CSP sin orígenes de Google | — |
| 11 | Velocidad | Consultas recortadas en Dashboard, Espía y barra superior | — |
| 12 | Alumnos | Quitar y devolver acceso sobre `main` (migración 0025), con bajas a medias visibles y cuentas creadas sin código | NCE-016, NCE-055 |
| 13 | Diseño | Auditoría de las 12 pestañas y mejoras en 9; Ventas en una segunda pasada | NCE-070 a NCE-078 |
| 14 | Calidad | Chequeos nuevos `ui-tokens-definidos` y `sql-sin-secretos-pegados`; `logs-publicos-sin-datos-de-alumnos` cubre los scripts de ventas; `migraciones-numeracion` avisa los huecos | NCE-054, NCE-074 |

### Velocidad, medido

API local contra la base real, build servido con las cabeceras de `vercel.json`, Chrome con 40 ms de latencia
simulada, cuenta con rol `lectura`, **sin la 0026 aplicada**. Dos corridas por versión.

| | Antes | Después |
|---|---|---|
| Dashboard con datos, en frío | 8,8 / 9,8 s | 4,2 / 3,8 s |
| Volver al Dashboard ya visitado | 6,8 a 7,5 s | 0,05 a 0,07 s |
| Primera visita a Tu audiencia | 4,1 a 4,3 s | 0,4 s |
| Primera visita a Publicaciones | 6,4 a 6,5 s | 5,0 a 5,2 s (espera la 0026) |
| `/api/cabecera` | 3,4 s, 6 viajes | 0,27 a 0,33 s, 3 viajes |
| Resumen | 7,2 s, 15 viajes, 1.332 KB | 2,8 a 3,0 s, 6 viajes, 235 KB |
| Espía | 7,1 s, 21 viajes, 2.469 KB | 1,6 a 1,7 s, 6 viajes, 754 KB |

Con la 0026, estimado y no medido en producción: Dashboard y Publicaciones por debajo de 1 s. Se apoya en que la
lectura equivalente contra la base real tardó ~0,5 s, y en PGlite con 48.400 filas el ranking de una cuenta pasó
de 95.855 filas leídas a 884 (508 → 14 ms).

### Diseño: datos equivocados que se corrigieron

- **Historias:** "149 activas, últimas 24 horas" eran todas las guardadas; las reales eran 6.
- **Tu audiencia:** Santiago aparecía con 53,2 % y es 31,5 % (dividía por las 45 ciudades que entrega Instagram).
- **Anuncios:** el gasto total se cortaba en la tarjeta y el anuncio n.º 1 del ranking tenía una sola conversación.
- **Mesa de trabajo:** si fallaba la carga decía "Ya revisaste todas las ideas".
- **Ventas:** con el sheet tres días atrasado decía "actualizadas hace un momento"; "Agendado" se contaba sobre las
  últimas 40 agendas; un movimiento local de una tarjeta tapaba para siempre lo que dijera la fuente.
- **Celular:** Espía bajó de 41.000 a 4.400 px de alto, el calendario cabe completo y Ventas ya no desborda.

## Hallazgos del evaluador y qué se hizo

### Seguridad

| Sev. | Hallazgo | Qué se hizo |
|---|---|---|
| **Crítica** (anterior al diff) | Una fuente con datos personales se lee sin credenciales | **Abierto: necesita al dueño.** NCE-053. El detalle no se publica en este repo hasta corregirlo |
| Media (regresión) | Con la cuota de IP agotada, cada pedido con un token inventado ya había llamado a Supabase (1.000 a Auth y 2.000 a PostgREST contra 120 y 0 en `main`) | La cuota de IP se espera antes de preguntar quién es; prueba que cuenta todas las llamadas. NCE-010 |
| Media (regresión NCE-046) | El log público mostraba fecha, resultado y monto por persona | En Actions, `setter_a_ghl.py` imprime solo conteos; prueba con `GITHUB_ACTIONS=true` |
| Baja | La cuota del aviso se gastaba antes de validar el secreto, y no había tope global | Secreto primero y tope global de 30 avisos válidos por minuto |
| Baja | `devolver_acceso_alumno` no rechazaba cuentas del equipo | Mismo control que `quitar`, con prueba |
| Baja | La memoria de identidad guardaba el JWT en claro, contra lo que decía su comentario | Guarda el usuario sin el token, purga las vencidas y se olvida después de escribir |
| Baja | Datos de clientes en `localStorage` que sobreviven a "Salir" | Sin corregir: borrarlos al salir eliminaría ventas que solo existen ahí. Va con guardar el pipeline en la base |
| Baja (plausible) | Supabase Auth podría responder "usuario bloqueado" antes de validar la clave | Sin verificar: se comprueba con una cuenta de prueba bloqueada |
| Baja | Tras la baja, el alumno lee sus propias filas de membresía hasta que vence su sesión | Aceptado: son suyas y no traen token |

### Backend e ingesta

| Sev. | Hallazgo | Qué se hizo |
|---|---|---|
| **Alta** | Una respuesta 200 de GHL vacía o cortada hacía que el vigía creara oportunidades duplicadas en Cerrada | La lectura se compara con el total que informa GHL, relee dos veces y falla; ningún paso que escribe en GHL corre si esa lectura falló. NCE-011 |
| Media | Una respuesta parcial borraba datos buenos del panel (150 de 250 agendas; todas las citas) | Mismo control en contactos, citas y etapas |
| Media | Un aviso podía cancelar al vigía que esperaba turno | El vigía corre por estado: si pasaron más de 30 min desde el último. NCE-014 |
| Media | Vaciar la celda Fecha borraba la venta del panel sin aviso | Cuenta como fila ilegible. NCE-015 |
| Media | Una fila ilegible permanente duplicaba ventas, en verde | Se conservan solo las filas del mismo prospecto y la corrida queda en rojo |
| Baja | `/api/frescura` fallaba en silencio si fallaba la lectura de ventas | Cada canal por separado; el caído viaja en `sin` y el panel conserva su marca |
| Baja | Tras desconectar Instagram, la lectura siguiente usaba la cuenta desconectada | La identidad se olvida después de toda escritura |
| Baja | Apps Script: una bandera quedaba puesta si fallaba el candado; un 429 agotaba los reintentos en 25 s | Suelta la bandera y respeta `retry-after` |
| Baja | Un contacto nuevo durante la paginación repetía un id y tumbaba la carga | Se deduplica por id |
| Baja | La marca de frescura no acompaña a algunas escrituras (`--verificar`, `ig_a_supabase.py`) | **Sin corregir:** un panel abierto puede tardar una corrida más en verlo. Barato de hacer después |

### Base de datos

| Sev. | Hallazgo | Qué se hizo |
|---|---|---|
| Media | `reloj_vigia.sql` dejaba el token de GitHub en el log de Postgres | El token se crea desde Vault; el SQL solo comprueba que existe. Chequeo `sql-sin-secretos-pegados`. NCE-054 |
| Media | Una cita sin anotar quedaba para siempre en "Llamadas sin resultado" al pasar 45 días | El servidor lee con la misma ventana que el vigía. NCE-034 |
| Media-baja | Una lista vacía de citas borraba las citas del panel | Corregido con el hallazgo alto |
| Baja | El `for share` de 0025 no protegía a las cuentas creadas a mano | Candado por alumno en quitar y en crear el workspace. NCE-033 |
| Baja | 0025 no comprobaba sus requisitos | Bloque inicial que dice qué migración falta |
| Baja | 0026 podía hacer fila detrás de lecturas lentas y no estaba en la guía | `lock_timeout` de 10 s, mensaje que dice qué hacer y paso en la guía |
| Baja | `migraciones-numeracion` se había relajado de más | El hueco se muestra como aviso (hoy: falta la 0024) |
| Baja | La barra superior ordenaba `cuenta_metrica` solo por fecha | Agregado `fuente.asc` (NCE-002) |

### Interfaz

| Sev. | Hallazgo | Qué se hizo |
|---|---|---|
| **Alta** | "Traer lo último" no hacía nada y el panel culpaba a la pantalla cuando la caída era la fuente | El atraso se juzga con la hora de la última respuesta; un sondeo sin cambios cuenta como comprobado. NCE-072 |
| Media | Con el reloj apagado, Ventas habría estado en alarma el 60 % del día | Umbral de 10 h hasta medir el reloj; baja a 2 después. NCE-075 |
| Media | Guardar una nota durante un refresco descartaba el dato nuevo | El pedido abortado se repite |
| Media | Una recarga que falla borraba la vista y lo que había a medio escribir | Conserva los datos y avisa, salvo 401/403 |
| Media | En celular, la sección activa quedaba fuera de la pantalla al cargar | El efecto corre también cuando aparece el menú |
| Media | "Registrar venta" perdía lo escrito sin preguntar y el foco caía en `<body>` | Pregunta antes de cerrar, Tab contenido, foco devuelto y aviso de guardado |
| Media | Mesa se reiniciaba al renovarse el token y "Volver a cargar" no la recargaba | No recarga por el token, no se vacía si falla y el botón recarga de verdad |
| Media | En iPad vertical, "Quitar acceso" quedaba cortado | El corte mide el contenedor, no la ventana. NCE-078 |
| Bajas | Refresco detenido con el foco en un buscador; avisos de falla desparejos; textos internos o falsos; hash de una sección no permitida; contraste de `.chip-n`; áreas táctiles bajas | Corregidas las nueve |

Encontrado al integrar, fuera de la evaluación: Ventas visible en el menú para quien no es admin (terminaba en un
403 con "Reintentar"), Mesa esperando ~3 s un análisis que no usa, y las citas del vigía leídas en serie.

## Pendiente, con motivo

**Necesita al dueño (no se puede hacer desde el repo):**

1. **Cerrar el hallazgo crítico de seguridad** (NCE-053) y una limpieza asociada. Las dos tareas se entregaron al
   dueño por fuera del repo, que es público; se documentan acá cuando estén hechas.
2. **Comprobar las migraciones** 0023 y 0026. Desde el 2026-12-30 se aplican solas al llegar a `main`
   (`docs/migraciones.md`; la 0025 ya se aplicó así). Hay que mirar que la corrida "Aplicar migraciones (Supabase)"
   del merge quede en verde. El código funciona sin ellas: sin la 0023 no aparece "Llamadas sin resultado" y sin la
   0026 Dashboard y Publicaciones siguen lentos.
3. **Activar la sincronización** siguiendo `docs/tiempo-real-ventas.md`: token de GitHub, variables en Vercel,
   secreto en Vault y reloj, Apps Script en el sheet y workflow en GHL.

**Al mergear cambia el comportamiento en GHL:** el vigía empieza a mover etapas y a crear tareas para las llamadas
de los últimos 7 días sin resultado. No se pudo previsualizar: el `GHL_TOKEN` local está vencido. En la primera
corrida hay que mirar también que GHL informe el total de sus listas (`meta.total` y `total`); si no lo informa,
la carga de GHL queda en rojo en vez de cargar sin comprobar.

**Sin verificar con datos reales:** Ventas, Alumnos, el Dashboard de admin y la vista de alumno. La cuenta de
pruebas es de equipo con rol `lectura`; esas pantallas se probaron en el navegador con respuestas simuladas. La
app integrada sí se recorrió con datos reales en las 9 pestañas de ese rol, a 1440 y 390 px. Tampoco se probó el
bloqueo real en Supabase Auth, ni Safari, ni un lector de pantalla.

**Propuesto y no hecho:**

- Guardar el pipeline de Ventas en la base (hoy los movimientos y las ventas a mano viven en `localStorage`). Hay
  diseño: dos tablas solo para admin, endpoints con 409 si la fuente cambió, y migración de lo local al primer ingreso.
- Bajar `horasDeReloj` a 2 en `src/lib/tiempos.ts` cuando el reloj lleve una semana medido.
- Evaluar RLS una vez por consulta con `(select es_autorizado())`: abarataría todas las lecturas.
- Un solo escritor por tabla también en contenido (`sync-diario` y `sync-instagram` escriben las mismas piezas).
- Personas escritas distinto en GHL y en el sheet salen en dos tarjetas; unirlas cambia la clave de fichas y notas.
- Menores: `tarea_de()` trata un 200 sin `tasks` como "no hay tareas"; en Mesa una idea desaparece aunque falle
  guardarla; el bucket `miniaturas` sigue público (A-04).
- 2 de las 11 pruebas de `test:integration` fallan igual que en `main`: cuentan las piezas de los alumnos como si
  fueran de Leo.

## Reglas que dejó (`no-cometer-errores.md`)

Backend NCE-010 a NCE-016, base de datos NCE-031 a NCE-034, seguridad NCE-053 a NCE-055 y la ampliación de
NCE-046, interfaz NCE-070 a NCE-078, proceso NCE-082. La de proceso resume la lección principal: cada rama pasaba
sus pruebas, y los hallazgos más serios aparecieron en las costuras entre ramas.

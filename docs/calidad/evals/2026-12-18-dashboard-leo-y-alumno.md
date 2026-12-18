# Evaluación 2026-12-18: dashboard de Leo y vista del alumno

Segundo paso del backlog de `2026-12-18-ingenieria-inversa-content-capital.md`, encima de la Fase 0
(`2026-12-18-fase0-content-capital.md`). Se hizo navegando la app local como usuario: Leo con su sesión de
admin y un alumno con una cuenta de prueba creada por el dueño del repo. Todo fue de solo lectura sobre la base
real.

**Estado final:** `npm run evals` en verde (19 chequeos, 0 fallas; 292 pruebas) y `npm run build` sin errores.

## Qué cambió

| # | Área | Cambio | Regla |
|---|---|---|---|
| 1 | Interfaz | **"Para hacer hoy"** arriba del Resumen (`src/lib/tareas.ts`, función pura). Datos viejos primero (dice qué revisar y a quién escribir), días sin publicar (con la fecha que manda el servidor sin el recorte de 180 días), metas del mes en curso. Umbrales y textos en `UMBRALES`; fechas en America/Santiago. Mientras cargan las ventas no dice "Estás al día" | NCE-061, NCE-064 |
| 2 | Interfaz | **Tarjeta "Seguidores"** con `Tendencia` (`src/components/Tendencia.tsx`, `src/lib/trazado.ts`): eje por fecha real, un null corta la línea, teclado y `aria-live`, cabe en la columna lateral (`useAncho` con mínimo configurable) | NCE-063, NCE-067 |
| 3 | Interfaz | **Ventas sin falsos ceros**: "Facturación del mes" decía "sin ventas registradas" mientras cargaba o si fallaba (con US$8.250 reales). Ahora separa cargando, error (reintento que no desmonta el botón) y vacío | NCE-068, NCE-063 |
| 4 | Interfaz | Nota bajo los KPI: lo publicado estos días todavía está sumando (las comparaciones por período castigan a las piezas jóvenes) | — |
| 5 | Interfaz | **Alumno sin Instagram**: al tocar otra sección, la URL cambiaba y la pantalla no. Ahora "Mi Instagram" dice qué pidió y qué falta, en una región `role="status"` siempre montada | NCE-063 |
| 6 | Backend | El 503 por configuración incompleta de Instagram dice a quién escribir | NCE-064 |
| 7 | Calidad | `pruebas/alumno-vista.test.mjs`: renderiza Resumen, Publicaciones y Vista como alumno en 6 situaciones y verifica que lo del equipo no aparezca. Comprobada por mutación | — |
| 8 | Calidad | `secretos-versionados` se caía con EISDIR ante un enlace a una carpeta sin versionar; ahora lo salta, con prueba | — |

## Hallazgos del evaluador de interfaz y qué se hizo

| Sev. | Hallazgo | Qué se hizo |
|---|---|---|
| Media | REGRESIÓN NCE-063: "Reintentar" en ventas desmontaba el botón y el foco caía a `<body>` | El botón sigue montado y deshabilitado ("Reintentando…") |
| Media | Tendencia no cabía en la columna lateral (`useAncho` con mínimo de 280 px y ~250 px útiles) | `useAncho(inicial, minimo)`; Tendencia usa 240/160 |
| Media | Quien no publica hace más de 180 días veía "Estás al día" | El servidor manda `ultima_publicacion` sin recorte; prueba con 200 días |
| Media | "Datos viejos" no traía acción | Alumno: botón a Mi Instagram y "escríbele al equipo"; equipo: revisar la sincronización |
| Baja | La propuesta salía dos veces (tarea y tarjeta) | Queda solo la tarjeta |
| Baja | Metas: revisaba el último mes con datos, pero nombraba el mes calendario | Solo el mes en curso |
| Baja | "+0" y "—" en verde | Neutros; verde solo si sube |
| Baja | `.hoy-tarea` respondía al ancho de la ventana | `@container principal` |
| Baja (plausible) | El foco en Tendencia repetía el último punto y no indicaba cómo usar las flechas | Sin preselección al enfocar; pista con `aria-describedby` |

Encontrado al navegar, fuera de la evaluación: "Estás al día" antes de que cargaran las ventas (corregido) y el
alumno sin Instagram sin explicación (cambio 5).

## Pendiente, con motivo

- **La vista del alumno con datos reales no se vio en pantalla.** La cuenta de prueba no tiene Instagram
  conectado y, en local, Meta no puede completar la conexión: las credenciales y la URL de retorno viven en
  Vercel. La cubren `alumno-vista.test.mjs` y las pruebas de servidor.
- **Alerta de token de Instagram por vencer**: no se agregó. El `.env` local dice que venció el 29 de octubre y
  aun así los datos se actualizan; falta confirmar el valor real en Vercel.
- Lo pendiente de la Fase 0 sigue igual (Espía del equipo en dos pasos por `MAX_FILAS`, mensaje del workspace
  suspendido).

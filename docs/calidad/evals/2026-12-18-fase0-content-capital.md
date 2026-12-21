# Evaluación 2026-12-18: Fase 0 del backlog de Content Capital

Primer paso del backlog de `2026-12-18-ingenieria-inversa-content-capital.md`: arreglos sin migración sobre el
código actual (foco visible, vacío ≠ error, filtro de dueño, foco de la Bienvenida) y los chequeos que impiden
que vuelvan.

**Cómo se trabajó:** el hilo principal implementó y probó cada cambio en la app local (`npm run dev`, sesión de
admin contra la base real, solo lectura), con capturas de antes y después. Un agente implementador fue dueño
exclusivo de `scripts/evals.mjs`, `pruebas/evals.test.mjs` y `no-cometer-errores.md`. Después, tres evaluadores
revisaron el diff en paralelo (backend, seguridad e interfaz), y sus hallazgos volvieron al hilo principal y al
implementador. Base de datos no se evaluó porque el diff no trae migraciones.

**Estado final:** `npm run evals` en verde (19 chequeos, 0 fallas; 259 pruebas) y `npm run build` sin errores.

## Qué cambió

| # | Área | Cambio | Regla |
|---|---|---|---|
| 1 | Interfaz | El foco global y el de los 4 grupos de campos usan `--acento`: pasan de 1,19:1 y 1,37:1 a 4,44–4,88:1 en el tema claro y 8,9–10,3:1 en el oscuro. Comprobado con teclado en los dos temas | NCE-067 + chequeo `ui-contraste-foco` |
| 2 | Interfaz / Backend | `clasificar()` (`src/lib/respuesta.ts`) decide en un solo lugar: con `vacio: true` es un aviso, sin la marca es un error y si no hay error son datos. `useApi` devuelve `aviso`, y la rama `Vacio` de `Vista` vuelve a estar viva (`role="status"`, "Comprobando…" mientras reintenta) | NCE-068 + chequeo `ui-vacio-no-es-error` |
| 3 | Backend | Los vacíos de análisis y negocio llevan `vacio: true`. Un alumno sin Instagram que escribe recibe 409 en vez de un 200 con `error` | NCE-008 + chequeo `json-error-con-estado` |
| 4 | Backend / Interfaz | `estadoDelAlumno()`: con la conexión ya sincronizada y sin piezas, el estado pasa a `sin_publicaciones` en Resumen y Publicaciones, en vez de "en las próximas horas" para siempre. Con el token vencido no se dice "está conectado" | NCE-068, NCE-069 |
| 5 | Seguridad | Filtro de dueño en la URL: `plan()` por `usuario_id` (con un orden que termina en `id`), y `cuenta_vigilada` por `workspace_id`, tanto en `listarCompetidores` como en la competencia de `construirAnalisis`, que ahora recibe el workspace del alumno | NCE-049 + chequeo `consultas-por-cuenta` ampliado |
| 6 | Seguridad | `comando` y `detalle` se quitan en un solo punto para cualquier alumno | — |
| 7 | Interfaz | La Bienvenida, al cerrarse, deja el foco en el título de la página | NCE-063 (vigente) |
| 8 | Interfaz | El comando de Ventas sin datos apunta a `ingesta/tools/`, y `.comando` pasa a un color legible sobre negro (de 3,5:1 a alto contraste) | — |
| 9 | Docs | `instagram-alumnos.md`: 0018 se aplica **antes** del deploy, porque ahora se filtra por `workspace_id`. En producción ya está aplicada (comprobado: Espía del equipo carga con `workspace_id=is.null`) | NCE-009 |

Pruebas nuevas: `pruebas/vacios.test.mjs` (15) y 2 en `pruebas/competidores.test.mjs`. Las del implementador
están en `pruebas/evals.test.mjs` (52 en total).

## Hallazgos de los evaluadores sobre el diff y qué se hizo

| Evaluador | Sev. | Hallazgo | Qué se hizo |
|---|---|---|---|
| Backend D1 | Media | Filtrar por `workspace_id` rompe Espía del equipo si falta 0018 | Comprobado que en producción está aplicada; doc corregido; NCE-009 |
| Backend D3 | Baja | El 409 solo se probaba con POST | Prueba para POST, PATCH y DELETE |
| Interfaz D1 / Backend D4 | Media | Publicaciones no conocía `sin_publicaciones` (y nunca recibía `estado_sincronizacion`) | `estadoDelAlumno()` para `piezas` e `historias`; `Piezas.tsx` muestra `SinPublicaciones`; prueba |
| Interfaz D2 | Media | Historias podía decir "no hay historias" teniendo historias | La sección de historias trae sus filas reales; con `sin_publicaciones` se muestran |
| Interfaz D3 | Media | `ui-contraste-foco` dejaba pasar `outline: none` sin reemplazo | El chequeo falla; caso en `evals.test.mjs` |
| Interfaz D4 | Media | El comando revivido apuntaba a una ruta inexistente y tenía 3,54:1 | Ruta y color corregidos |
| Interfaz D5, D6, D8 | Baja | "Conectado" con el token vencido; reintento sin feedback; el texto dejaba fuera las fotos | Corregidos |
| Seguridad 1 | Media | `consultas-por-cuenta` detectaba 2 de 13 formas de lectura | Reescrito con `argumentos()`: `neq`/`like`/`not.is.null` no filtran; `traer("t")` sin consulta, backticks, `fetch` a `/rest/v1/` y `URLSearchParams`. Las 3 lecturas de cuentas externas llevan `eval-ok` con motivo |
| Seguridad 3 | Baja | `comando` y `detalle` podían llegarle a un alumno | Se quitan en `estadoDelAlumno()` |

## Pendiente, con motivo

- **Espía del equipo lee todas las cuentas `externa:`** y filtra en memoria (seguridad 2, ya estaba antes del
  diff). No es una fuga, porque el equipo puede verlas por diseño, pero con muchos alumnos se acerca a
  `MAX_FILAS` (NCE-042). Corrección: leer en dos pasos, `cuenta_id=in.(…)` de la lista activa. Va al backlog.
- **Workspace suspendido** (seguridad 4): Espía responde "Conecta tu Instagram" a alguien conectado. No filtra
  datos; se corrige con un mensaje propio cuando `mi_workspace_alumno()` devuelva null con una conexión vigente.
- **`json-error-con-estado` no exige que `vacio` vaya solo en GET** (backend D2). Hoy ningún handler de escritura
  lo usa; queda para revisión manual.
- **Interfaz D7 y D9** (anuncio de `role="status"` al montar; "Conecta tu Instagram" sin la acción): bajos, para
  la Fase 1 junto con F2 (recorrido inicial).
- **Q3 (`retry-after`)**, NCE-027 y la ampliación de `logs-publicos-sin-datos-de-alumnos` no entraron. Q3 está
  postergado en el backlog.
- **No verificado en pantalla:** las vistas del alumno (`SinPublicaciones`, Bienvenida), porque la sesión local
  era de admin. Las cubren las pruebas de servidor y los tipos; falta una pasada con una cuenta de alumno de
  prueba.
- `consultas-por-cuenta` tiene límites conocidos, anotados en el chequeo: tabla o método en variable, consultas
  armadas en otra función y vistas nuevas fuera de la lista fija.

## Reglas que entraron en `no-cometer-errores.md`

NCE-008 (Backend), NCE-009 (Backend, despliegue antes de la migración), NCE-049 ampliada (Seguridad), NCE-067
con la ampliación del foco anulado, NCE-068 y NCE-069 (Interfaz).

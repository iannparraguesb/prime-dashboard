# Evaluación 2026-12-12: volumen de alumnos (invitar en lote, cola de sincronización)

Es la primera vuelta del proceso de `docs/calidad/README.md`, sobre el feature que prepara el backend para más
alumnos: códigos de invitación en lote, la cola de sincronización con presupuesto de tiempo y consultas
filtradas por cuenta.

Corrieron cuatro evaluadores en paralelo (backend, base de datos, seguridad de alumnos e interfaz), todos de
solo lectura. Un agente implementó los arreglos de interfaz y fue dueño exclusivo de esos archivos de `src/`.
El resto se arregló en el hilo principal. Después corrieron dos verificadores sobre los arreglos.

**Estado final:** `npm run evals` en verde (16 chequeos estáticos, 214 pruebas) y `npm run build` sin errores.

## Hallazgos y qué se hizo

| # | Área | Sev. | Hallazgo | Qué se hizo | Regla |
|---|---|---|---|---|---|
| 1 | Seguridad | **Alta** | Espía + `ig_competencia.py`: agregar a @leo o a otro alumno como competidor reasignaba sus publicaciones a `externa:` y abría sus métricas privadas (reproducido en PGlite) | 0022: trigger que impide que una publicación propia cambie de dueño, más reparación de las ya cruzadas. `ig_competencia.py` las omite. Dos pruebas PGlite, verificadas por mutación | NCE-045 |
| 2 | Seguridad | Media-alta | El repo es público y los logs de Actions imprimían el @ y la demografía de cada alumno | `etiqueta(con)` en los logs, sin `str(e)` ni `json.dumps` de datos de Meta | NCE-046 + chequeo |
| 3 | Interfaz | Alta | "Listo", crear otro código o salir de la sección borraban sin aviso hasta 50 códigos que no se pueden volver a ver | Seguimiento de copiados, confirmación al cerrar, bloqueo de nuevas creaciones, `beforeunload` y aviso al cambiar de sección (`src/lib/salida.ts`) | NCE-060 |
| 4 | Interfaz | Alta | 4 textos prometían "menos de una hora" o "unos minutos"; la mediana real es 8,2 h. El backend guardaba "Lo reintentamos en una hora" en el panel del alumno | `src/lib/tiempos.ts` como única fuente; texto de reintento corregido en `ig_alumnos.py` | NCE-061 + chequeo |
| 5 | Backend | Media | El presupuesto de tiempo se revisaba solo entre alumnos. Un alumno que GitHub mataba quedaba primero en la cola en cada corrida y bloqueaba al resto | `ultimo_intento_en` + `marcar_intento_sincronizacion` antes de cada alumno; presupuesto desde el inicio del job | NCE-005 |
| 6 | Base de datos | Media | `pipeline_alumnos` crecía de forma cuadrática (3.000 filas: 908 ms) | CTE que acota primero + `m.estado = 'activo'` con índice parcial (74 ms) | NCE-025 |
| 7 | Base de datos | Media | Volver a aplicar 0013, 0017 o 0004 después de sus reemplazos rompe la base | Encabezado "REEMPLAZADA" en los tres archivos | NCE-026 |
| 8 | Backend | Medio-bajo | `historia_metrica` y `audiencia_snapshot` paginaban con un orden que admite empates | Desempate por clave única | NCE-002 |
| 9 | Backend | Baja | Si el lote llegaba a la base pero la respuesta no volvía (timeout), los códigos quedaban vivos y desconocidos | 504 con "revisa la tabla Códigos creados"; la interfaz recarga la tabla | NCE-003, NCE-064 |
| 10 | Backend | Baja | `--maximo 0` procesaba a todos y `--maximo -1` reventaba el script | Validador `positivo()` | NCE-004 |
| 11 | Backend | Baja | Un body con `nota` y `notas` ignoraba `nota` en silencio; 50 nombres con emoji superaban los 16 KB | 400 ante la ambigüedad; límite de 64 KB en esa ruta | NCE-006 |
| 12 | Backend | Baja | Un código pegado con un punto o una coma daba "no válido" | `normalizarCodigo` ignora todo lo que no es letra o número | NCE-007 |
| 13 | Base de datos | Baja | Las validaciones de la base (`lote_invalido`, 23505) salían como "inténtalo de nuevo" | `falla()` las traduce (400 / 409) | — |
| 14 | Interfaz | Media | Faltaba el recordatorio del paso de Instagram Tester; el código iba en medio de una frase; el saludo usaba la etiqueta interna; foco y `aria-live`; no había "¿Olvidaste tu clave?"; Audiencia asustaba durante la primera sincronización; revocar no pedía confirmación | Todo corregido por el agente de interfaz (11 grupos) | NCE-063, NCE-064 |
| 15 | Backend (CI) | Media | `pruebas/competencia.test.mjs` nunca corría en CI | Agregada a `test:unit` | NCE-001 + chequeo |
| 16 | Base de datos (pruebas) | Media | Réplicas de prueba sin columnas de producción (`historia.publicado_en`, `workspace_miembro.estado`); **se repitió** | Réplicas corregidas | NCE-023 |
| 17 | Interfaz | Baja | 3 campos sin nombre accesible (Ventas, Anuncios, Mesa) | `aria-label` | NCE-062 + chequeo |

## Segunda vuelta: verificación de los arreglos

Dos verificadores de solo lectura revisaron los arreglos sin conocer las conclusiones de la primera vuelta.
Encontraron problemas en los propios arreglos, que es justamente para lo que existe esta etapa.

| # | Sev. | Hallazgo en un arreglo | Qué se hizo |
|---|---|---|---|
| V1 | **Alta** | Con el `username unique` de 0001, agregar a @leo en Espía hacía chocar `externa:leo` con la cuenta de Leo **antes** del filtro, y la corrida de competencia se caía entera todos los días. La prueba no lo vio porque a la réplica le faltaba el `unique` (NCE-023, tercera vez). *Nota:* si producción tiene ese `unique`, el agujero original se manifestaba como caída de Espía y no como filtración. Con cualquiera de los dos esquemas, hoy queda cerrado | `ig_competencia.py` omite las cuentas propias con un mensaje para el alumno. Cada cuenta va aislada (una falla no corta la corrida). `username` pasa a ser único por tipo. Réplica con las restricciones reales. Prueba de humo de `main()` |
| V2 | Media | El trigger también rechazaba el paso propia→propia (publicaciones colaborativas) y tumbaba el lote entero de la carga | Entre cuentas propias conserva al primer dueño, sin fallar |
| V3 | Media | La reparación no alcanzaba cruces con un @ cambiado | Tercera capa: la policy de Espía solo muestra filas sin métricas privadas (NCE-048) |
| V4 | Medio-bajo | El log público de competencia permitía deducir qué @ es alumno | Etiquetas `cuenta i/N` en vez de @; errores sin cuerpo. El chequeo de logs ahora cubre competencia y `@{…}` |
| V5 | Baja | Las mediciones de competencia tapaban la última medición real de los posts reparados | La reparación las borra |
| V6 | Baja | Una falla pasajera al marcar el intento apagaba la marca para todos | Solo un 404 la apaga; otra falla omite a ese alumno |
| V7 | Baja | `falla()` decía "revisa la lista" ante errores de configuración; el camino de un solo código no tenía el 504 | 500 de configuración; `crearSinPerder()` en los dos caminos |
| V8 | Baja | 0020: el orden no usaba el índice de la cola; 0021 sin transacción | Corregidos |
| V9 | **Regresión NCE-060** | El aviso de códigos sin copiar no cubría "Salir", el botón Atrás ni el selector de punto de vista | Cubiertos, más el chequeo nuevo `ui-salida-protegida` |
| V10 | Media | El foco se perdía al abrir o cancelar confirmaciones; los avisos repetidos no se anunciaban | Foco en la opción segura y retorno al botón de origen; `anunciar()` vacía y reescribe |
| V11 | Baja | El respaldo de copia a mano no contaba como copiado; `minLength` tapaba los mensajes propios; "Pérez, Ana" saludaba "Pérez,"; faltaba una tilde | Corregidos (`onCopy`, `noValidate`, `primerNombre`) |

Además, al probar la capa 3 apareció un fallo intermitente: la prueba de la policy fallaba solo con la suite
completa. Bisectando, resultó que una prueba anterior reaplicaba 0018 y dejaba la policy vieja para las
siguientes. Eso mostró que **reaplicar 0018 en producción después de 0022 reabriría la capa 3**. 0018 quedó
marcada como reemplazada en parte (NCE-026).

**Estado final después de la segunda vuelta:** 16 chequeos estáticos, 214 pruebas y build en verde. Las pruebas
de cada capa de 0022 se verificaron por mutación: con 0022 vacía, fallan las 5.

Quedan dos puntos bajos anotados:
- `ig_dump.py` imprime IDs de publicaciones del alumno (no secretos) en errores de Meta.
- En el seguimiento, un miembro deshabilitado aparece "sin Instagram".

## Pendientes que necesitan una decisión o acceso que el agente no tiene

| Hallazgo | Por qué queda abierto | Qué hace falta |
|---|---|---|
| **A-01: la base no se puede reconstruir desde el repo** (alto, ya conocido). Aplicar 0001→0022 desde cero falla en 0007, y una base rearmada deja a cualquier autenticado leer contenido de Leo | Hace falta el esquema real de producción | Iann: `supabase db pull` (o `pg_dump --schema-only`) para versionar una línea base. Con eso, una prueba de CI puede aplicar todas las migraciones desde cero y verificar que "alumno sin relación ve 0 filas". También es la solución de fondo de NCE-023 |
| **A-04: miniaturas de alumnos en un bucket público** (medio). En publicaciones de imagen se sube la imagen completa; queda accesible después de desconectar y no se puede borrar por alumno | Es un cambio de Storage, rutas y URLs firmadas | Bloquea abrir el acceso a todos (ya figuraba en el checklist §5) |
| **El equipo, incluido el rol `lectura`, puede leer todos los datos de todos los alumnos por la API directa** (medio, privacidad) | Es una decisión de producto, no un bug | Iann y Leo: decidir si es intencional, declararlo en la política de privacidad, o acotarlo a admin o a un mentor asignado |
| Ser alumno no exige haber usado una invitación (bajo; importa solo si se reactiva el registro abierto) | Cambia una función de 0013 | Próxima iteración: `asegurar_workspace_alumno` exige una invitación con `usado_por = auth.uid()` |
| Altas en Espía sin cuota diaria (bajo): un alumno puede gastar llamadas del token de Leo | — | Próxima iteración: cuota diaria de altas por alumno |
| Un alumno que agrega a @leo en Espía ahora ve una lista vacía de esa cuenta (seguro, pero confuso) | — | Próxima iteración: rechazar con un mensaje si el @ es una cuenta de Prime Club |
| Frecuencia real del cron (mediana de 8,2 h) | Infraestructura | Disparar desde afuera (cron de Vercel → `workflow_dispatch`) si hace falta frescura |

## Lo que aprendió el proceso en su primera vuelta

- **Los chequeos también se equivocan.** La primera versión dio 14 fallas y 12 eran falsos positivos (`=>`
  dentro de JSX, un arreglo que no era consulta, comentarios y docstrings). Cada uno se corrigió en el
  chequeo y quedó como caso en `pruebas/evals.test.mjs`. La prueba de los evals también encontró un hueco
  en el patrón de promesas ("en una hora" no estaba).
- **Lo más grave no estaba en el diff.** El hallazgo alto (Espía) venía de la interacción entre dos features
  anteriores (0018 y la ingesta de competencia). Por eso el evaluador de seguridad revisa toda la superficie
  de alumnos, no solo el cambio.
- **Un error repetido merece una solución de fondo.** NCE-023 (réplicas de prueba que no coinciden con
  producción) apareció dos días seguidos. La solución definitiva depende de A-01.

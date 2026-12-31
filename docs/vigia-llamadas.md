# Vigía de llamadas

Una hora después de cada llamada del calendario de Leo, busca qué pasó, mueve la oportunidad en GoHighLevel y
actualiza el panel. Si nadie anotó el resultado, lo pide con una tarea en GHL y lo muestra en Ventas.

```
Supabase pg_cron (minutos 5 y 35)
  └─► GitHub: sync-ventas.yml, con vigia=true
        1. finanzas_a_supabase.py --solo ventas   sheet y GHL al panel, antes que todo lo demás
        2. vigia_llamadas.py --aplicar    citas de GHL × sheet × etapa → mueve, crea o cierra tareas, actualiza el panel
        3. setter_a_ghl.py --aplicar      llamadas del sheet que no están en el calendario (cruce por nombre)
        4. vigia_llamadas.py --verificar  relee las tres partes; rojo si algo no quedó conectado
```

El mismo workflow corre también con cada aviso del sheet o de GHL y cada 10 minutos, sin `vigia`: hace el paso 1 y
`vigia_llamadas.py --citas`, que actualiza las citas del panel sin escribir en GHL. Así una llamada recién anotada
sale de "Llamadas sin resultado" sin esperar al vigía. Ver [tiempo-real-ventas.md](tiempo-real-ventas.md).

Si pasaron más de 30 minutos desde el último vigía, cualquiera de esas corridas hace los pasos 2 a 4, después de un
minuto de pausa (`vigia_llamadas.py --turno` lo decide). Un aviso puede reemplazar en la espera a la corrida del reloj,
y sin esto el vigía podría no correr en toda una tarde.

Los pasos 2 y 3 solo corren si en esa corrida GHL se leyó entero.

## Qué decide

| Lo que encuentra | Qué hace en GHL |
|---|---|
| Sheet: Cerró | Cerrada, con monto si estaba vacío. Crea la oportunidad si no existe |
| Sheet: No cerró | Perdida |
| Sheet: Seguimiento | Seguimiento (Corto Plazo) |
| Sheet: no asistió, o cita marcada "noshow" | No Asiste |
| El equipo ya movió la oportunidad, o la persona reagendó | Nada: gana GHL |
| Nada anotado 60 minutos después de terminar | Tarea a quien tomó la llamada. Se cierra sola al aparecer el resultado |

No sabe si alguien compró hasta que una persona lo anota en el sheet o en GHL. Nunca supone un resultado.

## El loop

- **Evals:** `npm run test:ingesta`. Casos tomados de llamadas reales, con nombres cambiados. Corren en CI.
- **Cada corrida se revisa a sí misma** (`--verificar`). Lo que falle se reintenta solo en la siguiente.
- **Cuando se equivoque con una persona:** se agrega ese par de nombres a `test_errores_de_tipeo_reales_del_sheet`
  o a `test_no_confunde_personas_distintas`, se confirma que el eval falla, y recién ahí se corrige el cruce.

## Activarlo

Los pasos están en [tiempo-real-ventas.md](tiempo-real-ventas.md#activarlo). El token de GitHub que usa el reloj va en
Vault, con el nombre `gh_vigia_token`, y nunca en el editor SQL. Sin el reloj funciona igual, pero con el
horario de GitHub: pocas veces al día y a deshora.

## Reglas que dejó este arreglo

- **Una fuente no tapa a otra.** El diario estuvo en rojo el 15 y 16-dic-2026 por una cuenta de Espía, y parecía que
  fallaba el sheet. Ventas tiene su propio workflow.
- **Un nombre solo no identifica a nadie.** El cruce por nombre dejó 13 llamadas pegadas en "Agendada". La cita aporta
  el contacto y el día.
- **El repo es público y sus logs también.** En Actions, los scripts de ventas imprimen solo conteos: ni nombres, ni
  fechas, ni resultados o montos por persona.
- **Una lista vacía o cortada no es "nadie tiene oportunidad".** Se compara con el total que informa GHL antes de
  escribir.

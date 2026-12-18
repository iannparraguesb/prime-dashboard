# Calidad: evals y feedback loop entre agentes

Varios agentes construyen features en paralelo. Este proceso existe por tres razones:
1. que ningún feature llegue a producción con errores de backend, de base de datos, de seguridad de alumnos
   o de interfaz;
2. que un error cometido una vez no se repita;
3. que los agentes no se pisen el trabajo.

## Las piezas

| Pieza | Qué hace | Dónde |
|---|---|---|
| Reglas del repo | Lo que todo agente lee y cumple antes, durante y al terminar | `CLAUDE.md` |
| Coordinador | Muestra quién trabaja en qué, detecta archivos o números de migración en choque y da el próximo número libre | `npm run agentes` (`scripts/agentes.mjs`) |
| Evals estáticos | Chequeos automáticos de errores que ya cometimos (RLS, `search_path`, secretos, pruebas fuera de CI, consultas sin filtro de cuenta, accesibilidad básica…) | `npm run evals` (`scripts/evals.mjs`), también en CI |
| Eval de los evals | Siembra cada error en un repo de prueba y exige que su chequeo lo detecte. Así un chequeo no puede pasar sin revisar nada | `pruebas/evals.test.mjs` |
| Agente evaluador | Revisión experta por área (backend, base de datos, seguridad, interfaz), solo de lectura | `.claude/agents/evaluador.md` |
| No cometer errores | El registro de reglas aprendidas, cada una con su incidente de origen y su verificación | `docs/calidad/no-cometer-errores.md` |
| Reportes | Lo que encontró cada evaluación y qué se hizo con cada hallazgo | `docs/calidad/evals/` |

## El ciclo de cada feature

```
  npm run agentes  ──►  tomar tarea  ──►  construir  ──►  npm run evals  ──►  evaluador ×4 (en paralelo)
        ▲                                                                         │
        │                                                                         ▼
  soltar tarea  ◄──  PR  ◄──  reporte en docs/calidad/evals/  ◄──  corregir + regla nueva + chequeo nuevo
```

El ciclo se cierra en el último paso. Un hallazgo confirmado:
1. se corrige en el feature;
2. si enseña algo generalizable, se agrega como regla en `no-cometer-errores.md`;
3. si se puede detectar con código, se convierte en un chequeo de `scripts/evals.mjs` o en una prueba.

Desde ese momento, CI lo atrapa en **cualquier** feature futuro, lo haga quien lo haga. El evaluador lee el
registro antes de revisar: si encuentra una regla violada, la reporta como **regresión**, que es lo más
grave.

## Cuándo correr qué

- **Siempre, antes de cada commit:** `npm run evals`.
- **Al terminar un feature:** el evaluador en las áreas que toca.
- **Antes de abrir el acceso a una nueva camada de alumnos:** el evaluador de seguridad sobre todo el repo,
  no solo sobre el diff.
- **Cuando un error llega a producción:** se escribe la regla aunque nadie la haya propuesto. Que un error
  se escape es justo la señal de que faltaba un chequeo.

## Severidades

- **Crítico:** un alumno ve o modifica datos de otro, se filtra un secreto o se pierden datos. Bloquea el
  merge.
- **Alto:** algo se rompe o confunde en un flujo principal, o un riesgo de seguridad depende de un solo
  control. Bloquea el merge, salvo que quede anotado con el motivo y el responsable.
- **Medio:** un caso borde real con impacto acotado. Se corrige si es barato y, si no, se anota.
- **Bajo:** pulido. Se anota.

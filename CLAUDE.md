# Prime Club: reglas para todo agente que trabaje en este repo

Dashboard de Instagram para Leo y los alumnos de Prime Club. Node (`server.mjs`, `backend/`, `api/`),
Supabase con RLS (`supabase/migrations/`), ingesta en Python (`ingesta/tools/`, GitHub Actions) e
interfaz React (`src/`). Los textos de la app van en español y tratan al usuario de "tú".

Varios agentes trabajan a la vez en worktrees distintos. Estas reglas existen para que no se pisen y para
que un error cometido una vez no vuelva a ocurrir. El proceso completo está en `docs/calidad/README.md`.

## Antes de empezar

1. Lee `docs/calidad/no-cometer-errores.md`. Cada regla salió de un error real de este repo.
2. Corre `npm run agentes` para ver quién trabaja en qué. Si hay choques con tu tarea, coordina antes de
   tocar nada: espera el merge del otro, repártanse las secciones o elige otra tarea.
3. Anuncia tu tarea: `npm run agentes -- tomar "qué vas a hacer" archivo1 archivo2`.
4. Un feature va en un worktree y una rama. No edites archivos de otro worktree.
5. ¿Migración nueva? Pide el número con `npm run agentes -- migracion`. Ese comando mira `main`, los demás
   worktrees y los PRs abiertos, así que dos agentes no toman el mismo número.

## Mientras trabajas

- Toda migración es idempotente: se puede aplicar dos veces sin error. Si reemplaza funciones, va en
  transacción. Pruébala con PGlite (mira `pruebas/*-db.test.mjs`).
- Las migraciones se aplican solas en producción al llegar a `main` (`docs/migraciones.md`). No las pegues a
  mano en Supabase, y no edites una que ya se aplicó: el cambio va en una migración nueva.
- La prueba nueva se agrega a `test:unit` o a `test:integration` en `package.json`. Si no, nunca corre en
  CI, y `scripts/evals.mjs` la va a marcar.
- Si un chequeo de `scripts/evals.mjs` da un falso positivo, corrige el chequeo. No lo silencies.
  `eval-ok: <id> <motivo>` es solo para excepciones legítimas, y el motivo es obligatorio.

## Definición de terminado

Un feature no está terminado hasta que se cumple todo esto:

1. `npm run evals` pasa en verde (chequeos estáticos, tipos y pruebas unitarias).
2. Corriste el subagente **`evaluador`** sobre tu diff, una vez por área (backend, base de datos,
   seguridad e interfaz), en paralelo. Si el cambio no toca un área, sáltala y di por qué.
3. Corregiste los hallazgos críticos y altos, más los medios que sean baratos. Los que queden sin
   corregir se anotan en el reporte con el motivo.
4. **El loop:** cada hallazgo confirmado que enseñe algo generalizable entra en
   `docs/calidad/no-cometer-errores.md`, junto con su verificación. Si se puede detectar con código, la
   corrección no termina hasta que exista el chequeo en `scripts/evals.mjs` (y su caso en
   `pruebas/evals.test.mjs`) o una prueba en `pruebas/`.
5. Guardaste el reporte en `docs/calidad/evals/AAAA-MM-DD-<tema>.md`.
6. Al abrir el PR, libera tu tarea con `npm run agentes -- soltar`.

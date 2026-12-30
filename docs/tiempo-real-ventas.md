# Ventas en tiempo real

Lo que cambia en el sheet del setter o en GoHighLevel llega solo a la pestaña Ventas.

```
Sheet (Apps Script) ──┐
                      ├─► POST /api/hooks/ventas ──► GitHub: sync-ventas.yml ──► Supabase ──► pestaña Ventas
GHL (workflow) ───────┘                                       ▲
Supabase pg_cron ─────────────────────────────────────────────┘  cada 10 min (panel) y minutos 5 y 35 (vigía)
```

| Cómo llega | Qué hace | Cuánto tarda en llegar a la base |
|---|---|---|
| Aviso del sheet | Panel al día. No escribe en GHL | Cerca de 30 segundos después de la última edición |
| Aviso de GHL | Lo mismo | Cerca de 40 segundos |
| Reloj, cada 10 minutos | Lo mismo, por si un aviso no llegó | Hasta unos 11 minutos |
| Reloj, minutos 5 y 35 | Panel, y además mueve etapas y tareas en GHL ([vigía](vigia-llamadas.md)) | |

Son estimaciones a partir de corridas anteriores, no una medición de punta a punta: mídelo en el paso 7. Si
justo hay otra corrida en curso, el aviso espera a que termine (con el vigía puede sumar un par de minutos). Un
panel que ya está abierto muestra lo nuevo al recargar.

**Por qué un aviso no mueve etapas en GHL.** Si alguien elige "Cerró" por error y lo corrige a los 20 segundos, la
oportunidad ya estaría en Cerrada, y de ahí no se vuelve sola. El vigía revisa dos veces por hora.

## Activarlo

El orden importa: cada paso usa el anterior.

1. **Mergear a `main`** y esperar el deploy de Vercel.

2. **Aplicar la migración** `supabase/migrations/0023_vigia_llamadas.sql` en el editor SQL de Supabase. Sin ella todo
   funciona, menos la sección "Llamadas sin resultado".

3. **Crear el token de GitHub.** GitHub → Settings → Developer settings → Fine-grained tokens → Generate new token.
   - Repository access: solo `iannparraguesb/prime-dashboard`.
   - Permissions → Actions: **Read and write**. Nada más.
   - Anota la fecha de vencimiento en el calendario: ese día dejan de funcionar los avisos y el reloj.

4. **Variables en Vercel** (Settings → Environment Variables → Production). Después, **Redeploy**: las variables
   nuevas no llegan al deploy que ya está corriendo.

   | Variable | Valor |
   |---|---|
   | `HOOK_VENTAS_SECRET` | Lo que imprime `openssl rand -hex 32`. Mínimo 32 caracteres. Guárdalo: se usa en los pasos 6 y 8 |
   | `GH_WORKFLOW_TOKEN` | El token del paso 3 (si ya existe y sirve, déjalo) |
   | `GH_REPO` | `iannparraguesb/prime-dashboard` |

   Pruébalo desde una terminal. Tiene que responder `202` y en GitHub → Actions aparece "Ventas · solo panel":

   ```
   curl -i -X POST https://app.primeclubacademy.io/api/hooks/ventas -H "x-hook-secret: EL_SECRETO"
   ```

5. **Encender el reloj.** Abre `supabase/reloj_vigia.sql`, reemplaza `PEGA_AQUI_EL_TOKEN` por el token del paso 3 y
   corre el archivo completo en el editor SQL de Supabase. No guardes el archivo con el token puesto. Enciende
   Ventas, Instagram (cada hora) y el diario (06:40 de Chile).

6. **Avisos del sheet.** Con una cuenta que pueda editar el sheet:
   1. Sheet → Extensiones → Apps Script. Borra lo que haya y pega `ingesta/apps-script/aviso_panel.gs`.
   2. Configuración del proyecto (el engranaje) → Propiedades del script → agrega `HOOK_VENTAS_SECRET` con el secreto.
   3. En el editor, elige la función `instalar` → Ejecutar → acepta los permisos.
   4. Elige `probar` → Ejecutar. Tiene que decir "Aviso aceptado".

   Se instala una vez y sirve para todos los que editan. Si esa cuenta pierde el acceso al sheet, hay que instalarlo
   desde otra.

7. **Comprobar el sheet.** Cambia una nota en la pestaña "Llamadas", espera un minuto y recarga Ventas. "Ventas
   actualizadas" tiene que decir que fue recién.

8. **Avisos de GHL.** No se puede crear por API: va a mano. Automation → Workflows → Create Workflow → Start from
   scratch. Nombre: "Avisar al panel".
   1. **Triggers** (todos en el mismo workflow; se dispara con cualquiera):
      - Opportunity Created
      - Pipeline Stage Changed
      - Opportunity Status Changed
      - Opportunity Changed (para el monto)
      - Customer Booked Appointment
      - Appointment Status
      - Contact Created
   2. **Acción:** Custom Webhook.
      - Method: `POST`
      - URL: `https://app.primeclubacademy.io/api/hooks/ventas`
      - Authorization: None
      - Headers: `x-hook-secret` = el secreto del paso 4
      - Body: vacío. El panel no lo lee.
   3. **Settings → Allow Re-entry: activado.** Sin esto, cada persona avisa una sola vez en su vida.
   4. Publish y Save.

   Custom Webhook es una acción "premium" de GHL y puede cobrarse por ejecución: revisa el precio en tu cuenta antes
   de publicar. Si no conviene, sáltate este paso: con el reloj, GHL llega al panel en unos 10 minutos. No pongas el
   secreto en la URL ni en el cuerpo; la URL queda escrita en los registros y el cuerpo no se lee.

## Comprobar que sigue funcionando

- **Panel:** en Ventas, la línea de cada fuente ("Sheet del setter", "GoHighLevel") no debería pasar de 15 minutos entre
  las 9:00 y las 23:00. Si una se atrasa más de 2 horas en ese horario, el panel la marca como atrasada.
- **GitHub → Actions:** "Ventas · solo panel" (avisos y reloj) y "Ventas · panel y vigía" (minutos 5 y 35). Una corrida
  "cancelled" es normal: esperaba su turno y llegó otra más nueva que lee lo mismo.
- **Reloj**, en el editor SQL de Supabase (204 = aceptado, 401 = token vencido, 422 = el workflow no está en `main`):
  `select status_code, created from net._http_response order by created desc limit 10;`

| Síntoma | Causa probable |
|---|---|
| El aviso responde 401 | El secreto no es el mismo en los dos lados |
| Responde 503 "no está configurado" | Falta `HOOK_VENTAS_SECRET` en Vercel, mide menos de 32, o faltó el Redeploy |
| Responde 503 "no se pudo iniciar" | `GH_WORKFLOW_TOKEN` vencido o sin permiso de Actions, o falta `GH_REPO` |
| Responde 429 | Más de 30 avisos en un minuto (una importación masiva). El reloj se pone al día solo |
| La corrida está en rojo en "Panel al día" | El sheet dejó de ser público o venció el token de GHL. El log dice cuál de los dos |
| Una llamada no aparece | El log dice qué fila del sheet tiene la fecha mal escrita |

## Apagarlo

- **Avisos del sheet:** ejecutar `desinstalar` en el Apps Script.
- **Avisos de GHL:** pasar el workflow a Draft.
- **Todos los avisos de una vez:** borrar `HOOK_VENTAS_SECRET` en Vercel y hacer Redeploy.
- **Reloj:** `select cron.unschedule(jobid) from cron.job where jobname like 'reloj-%';`

Apagado todo, queda el horario de GitHub: varias veces al día, a deshora.

## Decisiones

- **El aviso no trae datos y el endpoint no lee el cuerpo.** La corrida relee el sheet y GHL completos. Un aviso
  repetido, perdido o fuera de orden no puede dejar un dato equivocado, y ningún nombre ni teléfono pasa por los logs.
- **Una tabla, un escritor.** Solo `sync-ventas.yml` carga el sheet y GHL; el diario carga el gasto. Si los dos
  escribieran, el que leyó antes y terminó después pisaría lo nuevo con lo viejo.
- **Una corriendo y una en espera** (`concurrency`). Un aviso que llega durante una corrida queda esperando y lee todo
  al empezar. Si llegan más, el último reemplaza al que esperaba.

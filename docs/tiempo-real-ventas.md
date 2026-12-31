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
| Aviso del sheet | Panel al día. No escribe en GHL, salvo que el vigía esté atrasado (ver abajo) | Cerca de 30 segundos después de la última edición |
| Aviso de GHL | Lo mismo | Cerca de 40 segundos |
| Reloj, cada 10 minutos | Lo mismo, por si un aviso no llegó | Hasta unos 11 minutos |
| Reloj, minutos 5 y 35 | Panel, y además mueve etapas y tareas en GHL ([vigía](vigia-llamadas.md)) | |

Son estimaciones a partir de corridas anteriores, no una medición de punta a punta: mídelo en el paso 7. Si
justo hay otra corrida en curso, el aviso espera a que termine (con el vigía puede sumar un par de minutos).

Un panel que ya está abierto no hay que recargarlo: con la pestaña del navegador a la vista, pregunta cada 45
segundos si hay algo nuevo (`/api/frescura`) y vuelve a pedir solo lo que cambió. Esos segundos se suman a los de la
tabla.

**Por qué un aviso no mueve etapas en GHL.** Si alguien elige "Cerró" por error y lo corrige a los 20 segundos, la
oportunidad ya estaría en Cerrada, y de ahí no se vuelve sola. El vigía revisa dos veces por hora.

**La excepción: el vigía atrasado.** GitHub guarda una sola corrida en espera, y un aviso puede reemplazar a la del
reloj. Por eso cada corrida mira cuándo pasó el vigía por última vez (fila `vigia_ultimo` de la tabla `config`). Si
fue hace más de 30 minutos, lo hace esa misma corrida, aunque venga de un aviso. Antes espera un minuto y vuelve a
leer el sheet, para que una corrección alcance a entrar. De noche, con el reloj apagado, pasa lo mismo con el primer
aviso.

## Activarlo

El orden importa: cada paso usa el anterior.

1. **Mergear a `main`** y esperar el deploy de Vercel.

2. **Comprobar las migraciones.** Se aplican solas al mergear (`docs/migraciones.md`): en GitHub → Actions → "Aplicar
   migraciones (Supabase)", la corrida de este merge tiene que estar en verde y nombrar la 0023 y la 0026. No hay
   que pegar nada en Supabase.
   - `0023_vigia_llamadas.sql`: sin ella todo funciona, menos la sección "Llamadas sin resultado".
   - `0026_ranking_por_cuenta.sql`: hace rápidas las pestañas Dashboard y Publicaciones. No cambia ningún dato. Si
     la corrida dice que la vista "no tiene la forma esperada", no cambió nada y el panel sigue funcionando, más lento.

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

5. **Encender el reloj.**
   1. Supabase → Integrations → Vault → Secrets → Add new secret. Nombre: `gh_vigia_token`. Valor: el token del paso
      3, sin espacios. Si ya existe, edítalo.
   2. Corre `supabase/reloj_vigia.sql` completo, tal como está, en el editor SQL. Si falta el secreto, lo dice y no
      programa nada. Enciende Ventas, Instagram (cada hora) y el diario (06:40 de Chile).

   El token no se escribe nunca en el editor SQL: Postgres anota en su log el texto de lo que se corre ahí. Si alguna
   vez corriste una versión anterior de este archivo con el token pegado, crea uno nuevo, cámbialo en Vault y en
   Vercel (`GH_WORKFLOW_TOKEN`, si es el mismo) y borra el viejo en GitHub.

6. **Avisos del sheet.** Con una cuenta que pueda editar el sheet:
   1. Sheet → Extensiones → Apps Script. Borra lo que haya y pega `ingesta/apps-script/aviso_panel.gs`.
   2. Configuración del proyecto (el engranaje) → Propiedades del script → agrega `HOOK_VENTAS_SECRET` con el secreto.
   3. En el editor, elige la función `instalar` → Ejecutar → acepta los permisos.
   4. Elige `probar` → Ejecutar. Tiene que decir "Aviso aceptado".

   Se instala una vez y sirve para todos los que editan. Si esa cuenta pierde el acceso al sheet, hay que instalarlo
   desde otra.

7. **Comprobar el sheet.** Con Ventas abierta, cambia una nota en la pestaña "Llamadas" y espera un par de minutos sin
   recargar. La línea "Sheet del setter" tiene que decir que fue recién.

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
  las 9:00 y las 23:00. Si una se atrasa más de 10 horas dentro de ese horario, el panel la marca como atrasada.
  Ese umbral es holgado a propósito mientras el reloj no lleve unos días medido. **Después de una semana con el reloj
  encendido**, pide bajar `horasDeReloj` a 2 en `src/lib/tiempos.ts`: así una falla se nota en un par de horas.
- **GitHub → Actions:** "Ventas · solo panel" (avisos y reloj) y "Ventas · panel y vigía" (minutos 5 y 35). Una corrida
  "cancelled" esperaba su turno y llegó otra más nueva. No se pierde nada: la nueva lee lo mismo, y si la cancelada
  era la del vigía, una de las siguientes hace su trabajo. Cuando eso pasa, el resumen de esa corrida lo dice, aunque
  se llame "solo panel".
- **Reloj**, en el editor SQL de Supabase (204 = aceptado, 401 = token vencido, 422 = el workflow no está en `main`):
  `select status_code, created from net._http_response order by created desc limit 10;`
- **Vigía**, en el editor SQL (entre las 9:00 y las 23:00 no debería pasar de una hora):
  `select to_timestamp(valor) from config where clave = 'vigia_ultimo';`

| Síntoma | Causa probable |
|---|---|
| El aviso responde 401 | El secreto no es el mismo en los dos lados |
| Responde 503 "no está configurado" | Falta `HOOK_VENTAS_SECRET` en Vercel, mide menos de 32, o faltó el Redeploy |
| Responde 503 "no se pudo iniciar" | `GH_WORKFLOW_TOKEN` vencido o sin permiso de Actions, o falta `GH_REPO` |
| Responde 429 | Más de 30 avisos con el secreto correcto en un minuto, sumando el sheet y GHL (una importación masiva). El sheet espera lo que pide el panel y reintenta; si no alcanza, el reloj se pone al día solo |
| La corrida está en rojo en "Panel al día" | El log dice cuál: el sheet dejó de ser público, venció el token de GHL, GHL entregó una lista incompleta (`RespuestaIncompleta`), o hay filas del sheet sin una fecha que se entienda |
| Una llamada no aparece, o el log dice "fila(s) del sheet sin una fecha que se entienda" | En la columna Fecha del sheet hay una celda vacía, mal escrita o con un texto como "TOTAL DIC". El log público no dice qué fila es. Para verla, corre a mano `python3 ingesta/tools/vigia_llamadas.py`: sin parámetros no escribe nada. Mientras siga ahí, la corrida queda en rojo, pero todo lo demás se actualiza |
| "Una hora después de cada llamada" sale omitido | GHL no se pudo leer entero en esa corrida. No se escribe en GHL con datos a medias; se reintenta en la siguiente |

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
  al empezar. Si llegan más, el último reemplaza al que esperaba. El vigía no depende de que su corrida sobreviva a la
  espera: decide por la hora de su última pasada, no por quién disparó la corrida.
- **Una lista incompleta es una falla, no un dato.** Se compara lo leído con el total que informa GHL. Si falta algo, se
  relee dos veces y después se deja todo como estaba, en rojo. Antes, una respuesta vacía borraba filas del panel y
  hacía que el vigía creara oportunidades repetidas.
- **El log público solo tiene conteos.** Fecha, resultado y monto identifican a una persona aunque falte el nombre, y el
  número de fila se puede cruzar con el sheet. El detalle se ve corriendo los scripts a mano.

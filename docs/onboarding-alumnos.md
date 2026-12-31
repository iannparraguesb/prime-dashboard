# Incorporar alumnos de Prime Club al dashboard

Este es el proceso para darle acceso al dashboard a cada alumno. Está pensado para trabajar **por camadas**:
se junta un grupo, se procesa entero y se le envía todo junto. Así no se hace un trámite de punta a punta por
cada persona.

Mientras la app de Meta no pase **App Review**, cada alumno se agrega a mano como Instagram Tester (pasos 2
y 3). Ese es hoy el único paso que no se puede automatizar y el que define cuántos alumnos entran por
semana. Cuando la app esté aprobada, los pasos 2 y 3 desaparecen y el resto sigue igual.

El detalle técnico (variables, migraciones, seguridad) está en `docs/instagram-alumnos.md`. Este documento
es el procedimiento operativo para el equipo.

## El recorrido en una tabla

| # | Quién | Qué | Dónde | Cuánto tarda |
|---|---|---|---|---|
| 1 | Alumno | Llena el formulario de inscripción | Google Forms (enlace que le manda el equipo) | 3 min |
| 2 | Equipo | Agrega su @ como Instagram Tester | Meta for Developers → la app → App roles → Roles | 1 min por alumno |
| 3 | Alumno | Acepta la invitación de evaluador | instagram.com **en el navegador** | 1 min, pero hay que recordárselo |
| 4 | Equipo | Crea los códigos de la camada | Dashboard → Ajustes → Alumnos → Invitar a varios | 2 min por camada |
| 5 | Equipo | Envía a cada alumno su mensaje con el código | WhatsApp (el mensaje se copia desde el dashboard) | 30 s por alumno |
| 6 | Alumno | Crea su cuenta y conecta Instagram | app.primeclubacademy.io → "Crear cuenta de alumno" | 3 min |
| 7 | Sistema | Primera sincronización de sus datos | Automático (GitHub Actions) | horas, a veces hasta un día |
| 8 | Equipo | Seguimiento: quién falta en qué paso | Dashboard → Ajustes → Alumnos (tabla "Alumnos y códigos") | — |

## Paso 1: formulario de inscripción

Se usa un formulario externo (Google Forms, con las respuestas en una planilla privada del equipo) y no una
pantalla dentro del dashboard. Hay dos razones:
- el paso 2 necesita el @ del alumno **antes** de que tenga cuenta;
- un formulario público dentro de la app sería una puerta más que proteger, sin ganar nada a cambio.

### Campos del formulario

| Campo | Tipo | Obligatorio | Validación / ayuda |
|---|---|---|---|
| Nombre y apellido | Texto corto | Sí | "Como quieres que te saludemos" |
| Correo | Texto corto (validación de correo) | Sí | "Con este correo vas a entrar al dashboard" |
| WhatsApp | Texto corto | Sí | Para enviarle el código |
| Usuario de Instagram | Texto corto | Sí | "Sin @ ni enlace, por ejemplo: leo_opazo" (validación: solo letras, números, punto y guion bajo) |
| ¿Tu cuenta es profesional? | Opción: "Sí, de creador", "Sí, de empresa", "No / no sé" | Sí | Ayuda: "Instagram → Configuración → Tipo de cuenta y herramientas. Si es personal, cámbiala a profesional (es gratis y se puede revertir)." |
| Camada / programa | Desplegable | Sí | Para agrupar el envío |
| Consentimiento | Casilla | Sí | Texto de abajo |

**Texto del consentimiento:** "Autorizo a Prime Club a leer las estadísticas de mi cuenta de Instagram
(publicaciones, historias, alcance y audiencia) para mostrarlas en mi dashboard. Prime Club no publica nada
en mi nombre, no lee mis mensajes y no conoce mi contraseña. Puedo desconectar mi cuenta cuando quiera desde
el dashboard."

Ese texto describe con exactitud lo que hace la app. Los permisos que pide a Instagram son
`instagram_business_basic` e `instagram_business_manage_insights` (`backend/instagram.mjs`): perfil y
estadísticas, nada de publicar ni de mensajes.

### Lo que el formulario NUNCA pide

- **La contraseña de Instagram.** Tampoco códigos de verificación (2FA) ni "acceso a la cuenta". El alumno
  conecta su cuenta él mismo con el botón **Conectar Instagram**, que lo lleva a la pantalla oficial de
  Instagram. Nadie del equipo necesita ni debe tener sus credenciales. Si un alumno manda su contraseña
  por error, se le pide que la cambie y se borra el mensaje.
- Datos que la app no usa (RUT, dirección, datos de pago).

### Mensaje para invitar a llenar el formulario

> Hola {nombre} 👋 Vamos a darte acceso a tu dashboard de Instagram de Prime Club. Para prepararlo,
> llena este formulario (3 minutos): {enlace}
> Importante: tu cuenta de Instagram tiene que ser profesional (de creador o de empresa). Nunca te vamos
> a pedir tu contraseña.

## Paso 2: agregar al alumno como Instagram Tester (equipo)

1. Entra a **developers.facebook.com → Mis apps → la app de Prime Club → App roles → Roles**.
2. Ve a **Add People → Instagram Tester** y escribe el usuario de Instagram que dejó el alumno en el
   formulario.
3. Queda en estado *Pendiente* hasta que el alumno acepta. Esta lista es la forma de saber quién ya aceptó.

Meta pone un tope de cuentas con rol en una app en modo desarrollo. Revisa el límite vigente en el panel
antes de cargar una camada grande. Si no alcanza, hay que priorizar o adelantar el App Review.

## Paso 3: el alumno acepta la invitación

> Hola {nombre}, ya te agregamos. Último paso antes de tu código: entra desde el **navegador** (no desde la
> app) a instagram.com → Configuración → Apps y sitios web → **Invitaciones de evaluador**, y acepta la de
> Prime Club. Avísame cuando lo hagas 🙌

La invitación muchas veces no aparece en la app móvil, así que conviene insistir en lo del navegador. Si el
alumno no acepta, el paso 6 falla del lado de Instagram con un error poco claro.

**Regla:** el código del paso 4 se envía solo cuando el alumno ya figura como aceptado en Roles. Mandarlo
antes genera intentos fallidos y mensajes al equipo.

## Paso 4: crear los códigos de la camada

1. Dashboard → **Ajustes → Alumnos → Invitar a varios**.
2. Pega los nombres, uno por línea (hasta 50 por vez). Se puede pegar la columna de nombres directo desde la
   planilla del formulario.
3. **Crear códigos.** Se crean todos o ninguno. Cada código vence a los 14 días y sirve una sola vez.
4. Los códigos y los mensajes se muestran **una sola vez**: cópialos antes de cerrar (el dashboard avisa si
   falta copiar alguno).

## Paso 5: enviar el código

Copia el mensaje de cada alumno desde el dashboard y mándalo por WhatsApp, **uno por persona y nunca en un
grupo**. El código es personal: quien lo use primero se queda con la cuenta.

## Paso 6: el alumno crea su cuenta y conecta Instagram

El mensaje del dashboard ya trae las instrucciones. En resumen:
1. Entra a app.primeclubacademy.io → **Crear cuenta de alumno**, con su correo, una clave de al menos
   10 caracteres y el código (con o sin guion).
2. En **Mi Instagram** pulsa **Conectar Instagram**, inicia sesión en la pantalla oficial de Instagram y
   acepta los permisos.
3. Listo. Sus datos aparecen dentro de las próximas horas.

## Paso 7: primera sincronización

La sincronización corre en GitHub Actions. Está programada cada hora, pero en la práctica GitHub la corre
con una separación mediana de unas 8 horas, y en el peor caso medido fueron 26 horas. Por eso al alumno se
le dice "dentro de las próximas horas, a veces hasta un día", nunca "en minutos".

El token de cada alumno dura 60 días y la sincronización lo renueva sola cuando le quedan menos de 20 días.
El alumno no tiene que volver a conectar, salvo que desconecte su cuenta, cambie su contraseña de Instagram
o revoque el acceso desde Instagram.

## Paso 8: seguimiento

La tabla **Alumnos y códigos** en Ajustes → Alumnos muestra en qué paso está cada alumno:

| Lo que ves | Qué significa | Qué hacer |
|---|---|---|
| Código pendiente | El código no se usó | Si pasaron más de 3 días, recuérdale. |
| Código vencido | Pasaron 14 días sin usarlo | Crea otro. |
| Con acceso, sin conectar | Se registró pero no conectó | Recuérdale el paso 6.2. Revisa que haya aceptado la invitación de evaluador. |
| Conectado, esperando la primera sincronización | Espera la primera sincronización | Nada. Si pasan más de 24 h, revisa la corrida de "Sincronizar Instagram" en GitHub Actions. |
| Sincronizado hace X | Funciona | — |
| Error | Instagram rechazó la sincronización (permiso revocado, cuenta cambiada a personal, token vencido) | El texto del error aparece bajo el estado. Normalmente basta con que el alumno desconecte y vuelva a conectar. |

## Cuando un alumno deja Prime Club: quitar el acceso

En la misma tabla **Alumnos y códigos**, busca al alumno (por nombre, correo o @) y aprieta **Quitar acceso**.
La app pide confirmación antes de hacerlo. También aparecen las cuentas creadas a mano en Supabase ("cuenta
creada sin código"): se quitan igual.

Al quitarlo, en el momento:

- No puede volver a iniciar sesión. Si lo intenta, ve "Tu acceso al panel está desactivado".
- Deja de ver su panel y su Espía. Si tenía la sesión abierta, se le vacía en la siguiente carga y se cierra
  sola en menos de una hora.
- Se borra su token de Instagram y se corta su sincronización.
- Su lista de Espía queda en pausa: Prime Club deja de consultar esas cuentas a Instagram.
- **Sus datos históricos no se borran.** Quedan guardados y sin acceso, por si vuelve.

La fila queda como **Sin acceso desde el …**. Para ver solo a los alumnos actuales, marca "Ocultar los N sin
acceso".

Si vuelve, aprieta **Devolver acceso** en su fila. Puede entrar de nuevo con su mismo correo y clave, pero tiene
que **volver a conectar su Instagram** (Mi Instagram → Conectar), porque su token se borró, y volver a agregar
sus cuentas en Espía.

Además, en Meta: si la app sigue en modo desarrollo, quita su @ de Instagram Testers (App roles → Roles) para
liberar el cupo.

Si aparece "no pudimos bloquear su inicio de sesión", sus datos ya quedaron cortados. La fila dice "todavía
puede iniciar sesión": aprieta **Terminar de quitar**. Repetirlo no hace daño. Al devolver el acceso pasa lo
mismo: si la fila dice "no puede iniciar sesión", aprieta **Terminar de devolver**.

Un código que nunca se usó no se "quita": se **revoca**.

Esta función necesita la migración `0025_quitar_acceso_alumnos.sql`. Mientras no esté aplicada, la tabla
funciona igual, pero quitar el acceso responde "necesita completar la configuración de la base de datos".

## Problemas frecuentes

| Síntoma que cuenta el alumno | Causa probable | Solución |
|---|---|---|
| "Instagram me muestra un error al conectar" | No aceptó la invitación de evaluador (paso 3) o no figura como tester | Revisar Roles en Meta y repetir el paso 3 desde el navegador |
| "Me dice que mi cuenta no es compatible" | La cuenta es personal | Cambiarla a profesional y volver a conectar |
| "El código no sirve" | Venció (14 días), ya se usó o tiene un error de tipeo | Mirar el estado en la tabla. Si venció o se usó por error, revocarlo y crear otro |
| "Mi cuenta ya existe" | Se registró antes con ese correo | Que entre con "Entrar". Si olvidó la clave, se la reinicia el equipo desde Supabase Auth |
| "No veo datos" | La primera sincronización todavía no corre | Esperar hasta 24 h (ver paso 7) |
| "Quiero dejar de compartir mis datos" | — | Mi Instagram → Desconectar. Corta el acceso al token. Los datos ya sincronizados quedan archivados |
| "No puedo entrar: dice que mi acceso está desactivado" | Se le quitó el acceso desde Alumnos | Si corresponde, Devolver acceso en su fila (ver arriba) y pedirle que reconecte Instagram |

## Privacidad y seguridad

- Un alumno ve **solo** sus datos. El aislamiento está en la base de datos (RLS) y no depende de la
  interfaz. Se prueba en cada cambio (`pruebas/alumnos-db.test.mjs`, `pruebas/multiusuario-db.test.mjs`).
- Los tokens de Instagram viven en Supabase Vault. Nadie del equipo los ve, ni siquiera en el dashboard.
- La planilla del formulario contiene datos personales: compártela solo con quienes hacen la incorporación
  y bórrala (o archívala) cuando la camada termine.
- Pendientes antes de abrir a todos (de `docs/instagram-alumnos.md`): App Review de Meta, política de
  privacidad pública, callback de borrado de datos de Meta y miniaturas en un bucket privado (A-04).

## Calendario sugerido por camada

| Día | Qué pasa |
|---|---|
| Lunes | Se cierra el formulario de la camada. El equipo agrega a todos como testers (paso 2) y envía el mensaje del paso 3. |
| Martes y miércoles | Recordatorio a quienes siguen *Pendientes* en Roles. |
| Jueves | Se crean los códigos de quienes aceptaron (paso 4) y se envían (paso 5). |
| Viernes | Seguimiento en la tabla: recordatorio a quien no se registró o no conectó. |

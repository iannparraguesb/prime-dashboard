/** Lo que le prometemos al alumno sobre cuando ve sus datos. Un solo lugar para
 *  que la invitacion, "Mi Instagram" y la espera digan lo mismo.
 *
 *  Medido, no deseado: la sincronizacion programada corre en la practica con una
 *  separacion mediana de ~8 h y un maximo de 26 h. No prometer "cada hora" ni
 *  "unos minutos": si cambia el ritmo de la ingesta, se cambia aca. */
export const TIEMPOS = {
  /** Recien conectado, antes de la primera sincronizacion. */
  primera: "Tus datos aparecen dentro de las próximas horas (a veces hasta un día). No tienes que hacer nada más.",
  /** Ya sincronizo al menos una vez. */
  conectado: "Se actualizan solos varias veces al día.",
  /** Cuando la espera se pasa de lo normal. */
  demora: "Si mañana a esta hora sigues viendo este mensaje, escríbele al equipo de Prime Club.",
  /** Pestaña Ventas. Sin minutos: el reloj cada 10 minutos todavia no se midio en produccion. */
  ventas: "El sheet y GoHighLevel se cargan solos durante el día. Los anuncios de Meta, una vez al día.",
} as const;

/** Desde cuando una fuente de Ventas se marca como atrasada.
 *
 *  Sheet y GHL: el reloj (supabase/reloj_vigia.sql) los carga cada 10 minutos, pero solo de 12:00
 *  a 03:00 UTC (9:00 a 23:59 en Chile, una hora antes en invierno). Contar horas corridas marcaria
 *  atraso todas las mañanas, asi que se cuentan solo las horas en que el reloj trabaja. Dos horas
 *  son unas 12 cargas seguidas perdidas: una corrida en cola o una falla suelta no llega ahi.
 *
 *  Meta: una vez al dia. 24 h son lo normal y el horario de respaldo de GitHub llega hasta 11 h
 *  tarde (NCE-081): sobre 36 h ya se salto un dia entero. */
export const ATRASO_VENTAS = {
  relojDesdeUtc: 12,
  relojHastaUtc: 27,
  horasDeReloj: 2,
  horasMeta: 36,
} as const;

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
  /** Pestaña Ventas. Medido hoy: sheet y GHL llegan cada 4 a 9 h. Sin minutos hasta medir el reloj de 10. */
  ventas: "El sheet y GoHighLevel se cargan solos durante el día, con varias horas entre una carga y otra. Los anuncios de Meta, una vez al día.",
  /** Espia, cuenta recien agregada sin analisis inmediato. Espera a la corrida diaria, que GitHub atrasa horas (NCE-081). */
  espiaEnCola: "En cola. Se analiza sola en la próxima sincronización, que puede tardar más de un día.",
  /** Espia, analisis ya pedido. Sin minutos: no esta medido, y la tarjeta se actualiza sola. */
  espiaPedida: "En cola para analizar. Esta tarjeta se actualiza sola cuando termine.",
} as const;

/** Desde cuando una fuente de Ventas se marca como atrasada.
 *
 *  Sheet y GHL: se cuentan solo las horas en que se espera que carguen, de 12:00 a 03:00 UTC (9:00 a
 *  23:59 en Chile, una hora antes en invierno). Contar horas corridas marcaria atraso todas las
 *  mañanas.
 *
 *  10 horas es para HOY: el reloj de 10 minutos (supabase/reloj_vigia.sql) todavia no esta encendido
 *  en produccion y las cargas llegan cada 4 a 9 h por el horario de GitHub. Con un umbral mas corto
 *  el panel estaria en alarma mas de la mitad del dia y una falla real no se distinguiria.
 *  PENDIENTE: bajar `horasDeReloj` a 2 (unas 12 cargas seguidas perdidas) cuando el reloj lleve unos
 *  dias encendido y se haya medido cada cuanto llegan de verdad (NCE-061). Ahi se revisa tambien el
 *  texto `ventas` de arriba.
 *
 *  Meta: una vez al dia. 24 h son lo normal y el horario de respaldo de GitHub llega hasta 11 h
 *  tarde (NCE-081): sobre 36 h ya se salto un dia entero. */
export const ATRASO_VENTAS = {
  relojDesdeUtc: 12,
  relojHastaUtc: 27,
  horasDeReloj: 10,
  horasMeta: 36,
} as const;

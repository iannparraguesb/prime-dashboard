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
} as const;

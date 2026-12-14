// Salir de una vista con algo que no se puede recuperar (codigos de invitacion que se
// muestran una sola vez) pide confirmacion. La vista registra su aviso; la navegacion
// de App.tsx lo consulta antes de cambiar de seccion (NCE-060). Cerrar o recargar la
// pestaña lo cubre el beforeunload de la propia vista.
let aviso: string | null = null;

export function bloquearSalida(mensaje: string | null): void {
  aviso = mensaje;
}

export function puedeSalir(): boolean {
  return !aviso || window.confirm(aviso);
}

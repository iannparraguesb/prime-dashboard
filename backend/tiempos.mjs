/** Cabecera Server-Timing: cuanto se va en identificar, contar cuota, consultar
 *  y armar. Solo nombres de fase y milisegundos: ni rutas, ni usuarios, ni filas.
 *
 *  Cada request lleva su cronometro en un AsyncLocalStorage: las consultas se
 *  lanzan en paralelo desde muchas funciones y pasarles un parametro a todas
 *  seria ruido. Las fases con solapes cuentan reloj de pared, no la suma. */
import { AsyncLocalStorage } from 'node:async_hooks';

const almacen = new AsyncLocalStorage();

export function conTiempos(res, fn) {
  const t = { inicio: performance.now(), fases: new Map(), notas: new Map() };
  res.serverTiming = () => cabecera(t);
  return almacen.run(t, fn);
}

/** Mide una promesa dentro de su fase. Devuelve la misma promesa. `cuenta` en false
 *  suma el tiempo sin sumar otra operacion (leer el cuerpo de una respuesta). */
export function fase(nombre, promesa, cuenta = true) {
  const t = almacen.getStore();
  if (!t) return promesa;
  let f = t.fases.get(nombre);
  if (!f) t.fases.set(nombre, f = { abiertas: 0, desde: 0, total: 0, n: 0 });
  if (f.abiertas++ === 0) f.desde = performance.now();
  if (cuenta) f.n++;
  const cerrar = () => { if (--f.abiertas === 0) f.total += performance.now() - f.desde; };
  promesa.then(cerrar, cerrar);
  return promesa;
}

/** Una fase que no hizo trabajo, con el motivo. Texto fijo del codigo (p. ej.
 *  "memoria"), nunca un dato del usuario. */
export function anotar(nombre, nota) {
  almacen.getStore()?.notas.set(nombre, nota);
  void fase(nombre, Promise.resolve());
}

/** Lo que corre adentro no suma a ninguna fase propia: ya lo mide quien lo llama. */
export const sinMedir = (fn) => almacen.exit(fn);

function cabecera(t) {
  const ahora = performance.now();
  const partes = [...t.fases].map(([nombre, f]) => {
    const ms = f.total + (f.abiertas ? ahora - f.desde : 0);
    const nota = t.notas.get(nombre) ?? (f.n > 1 ? `x${f.n}` : null);
    return `${nombre}${nota ? `;desc="${nota}"` : ''};dur=${ms.toFixed(1)}`;
  });
  return [...partes, `total;dur=${(ahora - t.inicio).toFixed(1)}`].join(', ');
}

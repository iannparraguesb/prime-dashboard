import { useCallback, useEffect, useSyncExternalStore } from 'react';
import type { Aviso } from '../lib/respuesta';
import { claveDe, leer, recargar as pedirDeNuevo, SIN_PEDIR, suscribir, visitar, type Foto } from '../lib/cache';

export interface Estado<T> {
  datos: T | null; cargando: boolean; primeraCarga: boolean; error: string | null;
  aviso: Aviso | null;
  actualizado: Date | null; recargar: () => void;
  /** No se pudo refrescar en segundo plano: lo visible sigue siendo lo ultimo que llego. */
  fallaFondo?: string | null;
}
interface RespuestaConError { error?: string; comando?: string; detalle?: string; vacio?: boolean }

/** Datos de una ruta. Muestra al instante lo ultimo que se vio y lo refresca por
 *  detras (src/lib/cache.ts). La lectura es por clave usuario+ruta en el mismo render:
 *  nunca se ve un frame de otra ruta ni de otra identidad. */
export function useApi<T extends RespuestaConError>(ruta: string, jwt?: string | null): Estado<T> {
  const clave = claveDe(jwt, ruta);
  const conSesion = !!jwt;
  const oir = useCallback((f: () => void) => (conSesion ? suscribir(clave, ruta, f) : () => {}), [clave, ruta, conSesion]);
  const foto = useSyncExternalStore(oir, () => (conSesion ? leer(clave) : SIN_PEDIR), () => (conSesion ? leer(clave) : SIN_PEDIR)) as Foto<T>;
  // Con el token renovado (mismo usuario) la visita no repite un pedido reciente.
  useEffect(() => { if (jwt) visitar(clave, ruta, jwt); }, [clave, ruta, jwt]);
  const recargar = useCallback(() => { if (jwt) pedirDeNuevo(clave, ruta, jwt); }, [clave, ruta, jwt]);
  // primeraCarga: todavia no llego ninguna respuesta (ni datos ni aviso).
  return { ...foto, primeraCarga: foto.datos === null && foto.aviso === null, recargar };
}

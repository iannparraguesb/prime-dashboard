import { useCallback, useEffect, useRef, useState } from 'react';
import { clasificar, type Aviso } from '../lib/respuesta';

export interface Estado<T> {
  datos: T | null; cargando: boolean; primeraCarga: boolean; error: string | null;
  aviso: Aviso | null;
  actualizado: Date | null; recargar: () => void;
}
interface RespuestaConError { error?: string; comando?: string; detalle?: string; vacio?: boolean }

export function useApi<T extends RespuestaConError>(ruta: string, jwt?: string | null): Estado<T> {
  const clave = `${jwt || ''}:${ruta}`;
  const [revision, setRevision] = useState(0);
  const [estado, setEstado] = useState<{clave:string; datos:T|null; error:string|null; aviso:Aviso|null; cargando:boolean; actualizado:Date|null}>({clave:'',datos:null,error:null,aviso:null,cargando:true,actualizado:null});
  const secuencia = useRef(0);
  useEffect(() => {
    const controller = new AbortController();
    const turno = ++secuencia.current;
    if (!jwt) {
      setEstado({clave,datos:null,error:null,aviso:null,cargando:false,actualizado:null});
      return () => controller.abort();
    }
    setEstado(prev => ({clave,datos:prev.clave===clave?prev.datos:null,error:null,aviso:prev.clave===clave?prev.aviso:null,cargando:true,actualizado:prev.clave===clave?prev.actualizado:null}));
    const timer = window.setTimeout(() => controller.abort(new Error('La consulta tardó demasiado. Inténtalo de nuevo.')), 25000);
    void (async () => {
      try {
        const r = await fetch(ruta,{headers:{accept:'application/json',authorization:`Bearer ${jwt}`},signal:controller.signal});
        const data = await r.json().catch(() => { throw new Error('No pudimos leer la respuesta del servicio.'); }) as T;
        const c = clasificar<T>(r.ok, data);
        if (c.tipo === 'error') throw new Error(c.mensaje);
        if (turno!==secuencia.current || controller.signal.aborted) return;
        if (c.tipo === 'aviso') setEstado({clave,datos:null,error:null,aviso:c.aviso,cargando:false,actualizado:new Date()});
        else setEstado({clave,datos:c.datos,error:null,aviso:null,cargando:false,actualizado:new Date()});
      } catch(e) {
        if (turno!==secuencia.current || (controller.signal.aborted && controller.signal.reason?.name==='AbortError')) return;
        setEstado({clave,datos:null,error:e instanceof Error ? e.message : 'Revisa tu conexión e inténtalo de nuevo.',aviso:null,cargando:false,actualizado:null});
      } finally {window.clearTimeout(timer);}
    })();
    return () => {secuencia.current++; window.clearTimeout(timer); controller.abort();};
  },[clave,ruta,jwt,revision]);
  const recargar = useCallback(() => setRevision(v=>v+1),[]);
  // No mostrar ni un frame de datos de otra ruta/identidad antes del efecto.
  const actual = estado.clave===clave ? estado : {datos:null,error:null,aviso:null,cargando:!!jwt,actualizado:null};
  // primeraCarga: todavia no llego ninguna respuesta (ni datos ni aviso).
  return {...actual,primeraCarga:actual.datos===null && actual.aviso===null,recargar};
}

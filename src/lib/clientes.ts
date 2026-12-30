import { useEffect, useState } from "react";
import type { FichaCliente, FormaPago, NotaCliente, TipoNota } from "../tipos";
import { invalidar } from "./cache";

export const FORMAS_PAGO: { v: FormaPago; t: string }[] = [
  { v: "mercado_pago", t: "Mercado Pago" },
  { v: "transferencia", t: "Transferencia" },
  { v: "tarjeta", t: "Tarjeta" },
  { v: "efectivo", t: "Efectivo" },
  { v: "otro", t: "Otro" },
];

export const TIPOS_NOTA: { v: TipoNota; t: string }[] = [
  { v: "nota", t: "Nota" },
  { v: "llamada", t: "Llamada" },
  { v: "objecion", t: "Objeción" },
  { v: "pago", t: "Pago" },
];

export type CambiosFicha = Omit<FichaCliente, "clave" | "nombre" | "actualizado_en">;

async function enviar<T>(jwt: string | null, ruta: string, metodo: "POST" | "DELETE", cuerpo: unknown): Promise<T> {
  const r = await fetch(ruta, {
    method: metodo,
    headers: { "content-type": "application/json", ...(jwt ? { authorization: `Bearer ${jwt}` } : {}) },
    body: JSON.stringify(cuerpo),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.error) throw new Error(d.error || "No se pudo guardar.");
  // Lo guardado de Ventas quedo viejo: un refresco que venia en camino no puede pisar
  // este cambio (se descarta y se pide de nuevo), y al volver a la pestaña no se parte
  // con la ficha anterior.
  invalidar((ruta) => /[?&]seccion=negocio\b/.test(ruta), jwt);
  return d as T;
}

/** Fichas y notas de los clientes, con escritura al servidor. El estado parte
 *  de lo que trajo la carga de Negocio y se actualiza con cada respuesta, sin
 *  volver a pedir la pestaña entera. `disponible` es false sin la migración 0019. */
export function useClientes(inicial: { fichas: FichaCliente[]; notas: NotaCliente[] } | null, jwt: string | null) {
  const [fichas, setFichas] = useState<Record<string, FichaCliente>>({});
  const [notas, setNotas] = useState<NotaCliente[]>([]);

  useEffect(() => {
    // Una ficha que no cambio conserva su objeto: Ventas se refresca sola, y un objeto
    // nuevo le reiniciaria el formulario a quien la esta editando.
    setFichas((antes) => Object.fromEntries((inicial?.fichas ?? []).map((f) => {
      const previa = antes[f.clave];
      return [f.clave, previa && JSON.stringify(previa) === JSON.stringify(f) ? previa : f];
    })));
    setNotas(inicial?.notas ?? []);
  }, [inicial]);

  return {
    disponible: inicial !== null,
    fichas,
    notasDe: (clave: string) => notas.filter((n) => n.clave === clave),
    cuantasNotas: (clave: string) => notas.reduce((k, n) => k + (n.clave === clave ? 1 : 0), 0),
    guardarFicha: async (clave: string, nombre: string, cambios: CambiosFicha) => {
      const { ficha } = await enviar<{ ficha: FichaCliente | null }>(jwt, "/api/clientes", "POST", { clave, nombre, ...cambios });
      if (ficha) setFichas((f) => ({ ...f, [clave]: ficha }));
    },
    agregarNota: async (clave: string, tipo: TipoNota, texto: string) => {
      const { nota } = await enviar<{ nota: NotaCliente | null }>(jwt, "/api/clientes/notas", "POST", { clave, tipo, texto });
      if (nota) setNotas((n) => [nota, ...n]);
    },
    quitarNota: async (id: string) => {
      await enviar(jwt, "/api/clientes/notas", "DELETE", { id });
      setNotas((n) => n.filter((x) => x.id !== id));
    },
  };
}

export type Clientes = ReturnType<typeof useClientes>;

import { useEffect, useState } from "react";
import type { Negocio as DatosNegocio, Numerico } from "../tipos";

/* --------------------------------------------------------------------------
   Ventas cargadas a mano y pipeline de clientes.

   Estado: BORRADOR LOCAL. Vive en `localStorage` de este navegador y no entra a
   los KPI oficiales, que salen de GHL + el registro de llamadas. Se guarda acá
   para poder revisar el flujo completo antes de crear la tabla `negocio_venta`
   en Supabase. El dia que exista, `guardar()` cambia de destino y nada mas.

   Por que no se escribe en `negocio_llamada` ni en `negocio_agenda`: esas dos
   tablas las reemplaza enteras `tools/finanzas_a_supabase.py` en cada corrida.
   Una venta anotada ahi se pierde en la proxima sincronizacion.
   -------------------------------------------------------------------------- */

export type Etapa = "lead" | "agendado" | "llamada" | "cerro" | "perdido";

export const ETAPAS: { v: Etapa; t: string; corto: string }[] = [
  { v: "lead", t: "Llegó", corto: "Llegó" },
  { v: "agendado", t: "Agendado", corto: "Agendado" },
  { v: "llamada", t: "Llamada hecha", corto: "Llamada" },
  { v: "cerro", t: "Cerró", corto: "Cerró" },
  { v: "perdido", t: "No cerró", corto: "No cerró" },
];

export interface VentaManual {
  id: string;
  cliente: string;
  email: string | null;
  fecha: string;
  monto_usd: number | null;
  monto_clp: number | null;
  plan: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_content: string | null;
  pieza_url: string | null;
  notas: string | null;
  creado_en: string;
}

export interface Cliente {
  id: string;
  nombre: string;
  etapa: Etapa;
  origen: string | null;
  fecha: string | null;
  monto_usd: number | null;
  detalle: string | null;
  manual: boolean;
}

interface Estado {
  ventas: VentaManual[];
  etapas: Record<string, Etapa>;
}

const CLAVE = "prime.ventas.v1";
const VACIO: Estado = { ventas: [], etapas: {} };

function leer(): Estado {
  if (typeof localStorage === "undefined") return VACIO;
  try {
    const crudo = localStorage.getItem(CLAVE);
    if (!crudo) return VACIO;
    const d = JSON.parse(crudo) as Partial<Estado>;
    return {
      ventas: Array.isArray(d.ventas) ? d.ventas.filter((v) => v && typeof v.cliente === "string") : [],
      etapas: d.etapas && typeof d.etapas === "object" ? d.etapas : {},
    };
  } catch {
    return VACIO;
  }
}

let estado: Estado = leer();
const oyentes = new Set<() => void>();

function publicar(nuevo: Estado) {
  estado = nuevo;
  try {
    localStorage.setItem(CLAVE, JSON.stringify(nuevo));
  } catch {
    /* Sin espacio o sin permiso: la sesion sigue en memoria. */
  }
  for (const f of oyentes) f();
}

export function useVentasLocales() {
  const [s, setS] = useState<Estado>(estado);
  useEffect(() => {
    const f = () => setS({ ...estado });
    oyentes.add(f);
    f();
    return () => {
      oyentes.delete(f);
    };
  }, []);
  return {
    ventas: s.ventas,
    etapas: s.etapas,
    guardarVenta: (v: VentaManual) => {
      const sinEsta = estado.ventas.filter((x) => x.id !== v.id);
      publicar({ ...estado, ventas: [v, ...sinEsta].sort((a, b) => b.fecha.localeCompare(a.fecha)) });
    },
    borrarVenta: (id: string) => publicar({ ...estado, ventas: estado.ventas.filter((x) => x.id !== id) }),
    mover: (id: string, etapa: Etapa) => publicar({ ...estado, etapas: { ...estado.etapas, [id]: etapa } }),
    limpiar: () => publicar(VACIO),
  };
}

/* -------------------------------------------------------------------------- */

export const nuevoId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `v-${Date.now()}-${Math.random().toString(16).slice(2)}`;

export const hoy = () => new Date().toISOString().slice(0, 10);

export const normalizar = (t: string | null | undefined) =>
  String(t ?? "")
    // El sheet a veces trae la ñ rota como ";" ("Acu;a"): se lee como n.
    .replace(/;/g, "n")
    .toLowerCase()
    .normalize("NFD")
    // Quita tildes y deja solo letras, numeros y espacios: "Jose  Perez" y
    // "José Pérez" son el mismo cliente.
    // eslint-disable-next-line no-misleading-character-class
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const usdDe = (v: Numerico | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Une las tres fuentes que ya existen (agendas de GHL, llamadas del setter y
 *  conciliacion) en una tarjeta por persona, sin inventar clientes nuevos. */
export function clientesDe(n: DatosNegocio, ventas: VentaManual[], etapas: Record<string, Etapa>): Cliente[] {
  const mapa = new Map<string, Cliente>();
  const asegurar = (nombre: string) => {
    const id = normalizar(nombre) || nombre;
    let c = mapa.get(id);
    if (!c) {
      c = { id, nombre, etapa: "lead", origen: null, fecha: null, monto_usd: null, detalle: null, manual: false };
      mapa.set(id, c);
    }
    return c;
  };

  // La fecha de la tarjeta es la última vez que la persona apareció en
  // cualquiera de las fuentes: con eso se filtra por mes.
  const fechar = (c: Cliente, f: string | null | undefined) => {
    if (f && (!c.fecha || f > c.fecha)) c.fecha = f;
  };

  for (const a of n.agendas_recientes) {
    if (!a.nombre) continue;
    const c = asegurar(a.nombre);
    c.origen = c.origen ?? (a.origen === "Sin UTM" ? a.fuente_ghl ?? null : a.origen ?? a.fuente_ghl ?? null);
    fechar(c, a.creado);
    c.etapa = a.etapa === "Cerrada" ? "cerro" : "agendado";
  }

  // De la más antigua a la más reciente: la última llamada decide la etapa,
  // salvo que la persona ya haya comprado.
  const llamadas = [...n.llamadas].sort((a, b) => a.fecha.localeCompare(b.fecha));
  for (const l of llamadas) {
    const c = asegurar(l.prospecto);
    c.origen = c.origen ?? l.fuente ?? null;
    fechar(c, l.fecha);
    if (l.resultado === "Cerró") {
      c.etapa = "cerro";
      c.monto_usd = usdDe(l.monto_usd) ?? c.monto_usd;
      c.detalle = l.seguimiento ? `Seguimiento: ${l.seguimiento}` : null;
      continue;
    }
    if (c.etapa === "cerro") continue;
    if (l.asistio === "No" || l.resultado === "No asistió") {
      c.etapa = "perdido";
      c.detalle = "No se presentó";
    } else if (l.resultado === "No cerró") {
      c.etapa = "perdido";
      c.detalle = null;
    } else if (l.resultado) {
      c.etapa = "llamada";
      c.detalle = l.resultado;
    } else if (l.fecha > n.hoy) {
      c.etapa = "agendado";
      c.detalle = null;
    } else {
      c.etapa = "llamada";
      c.detalle = "Sin resultado anotado";
    }
  }

  for (const c of n.conciliacion) {
    if (!c.prospecto) continue;
    const x = asegurar(c.prospecto);
    if (c.ghl_etapa === "Cerrada") x.etapa = "cerro";
    x.monto_usd = x.monto_usd ?? usdDe(c.setter_monto_usd) ?? usdDe(c.ghl_valor_usd);
    // El cambio de etapa en GHL puede ser muy posterior a la venta (por
    // ejemplo, al sincronizar el sheet): solo fecha a quien no tiene otra.
    if (!x.fecha) fechar(x, c.ghl_fecha);
  }

  for (const v of ventas) {
    const x = asegurar(v.cliente);
    x.etapa = "cerro";
    x.monto_usd = v.monto_usd ?? x.monto_usd;
    x.origen = v.utm_source ?? x.origen;
    fechar(x, v.fecha);
    x.detalle = v.plan ? `Plan ${v.plan}` : null;
    x.manual = true;
  }

  for (const c of mapa.values()) {
    const forzada = etapas[c.id];
    if (forzada) c.etapa = forzada;
  }

  const orden: Etapa[] = ["cerro", "llamada", "agendado", "lead", "perdido"];
  return [...mapa.values()].sort(
    (a, b) => orden.indexOf(a.etapa) - orden.indexOf(b.etapa) || (b.fecha ?? "").localeCompare(a.fecha ?? ""),
  );
}

/** Una venta sin `utm_source` no es una venta sin origen: es una venta sin
 *  registrar el origen. Se cuenta aparte y se muestra como deuda, no como cero. */
export function porUtm(ventas: VentaManual[]) {
  const mapa = new Map<string, { fuente: string; medio: string | null; ventas: number; usd: number; sinMonto: number }>();
  for (const v of ventas) {
    const fuente = v.utm_source?.trim() || "Sin UTM";
    const clave = `${fuente}·${v.utm_medium ?? ""}`;
    const x = mapa.get(clave) ?? { fuente, medio: v.utm_medium, ventas: 0, usd: 0, sinMonto: 0 };
    x.ventas += 1;
    if (v.monto_usd === null) x.sinMonto += 1;
    else x.usd += v.monto_usd;
    mapa.set(clave, x);
  }
  return [...mapa.values()].sort((a, b) => b.usd - a.usd || b.ventas - a.ventas);
}

export function totales(ventas: VentaManual[]) {
  const usd = ventas.reduce((s, v) => s + (v.monto_usd ?? 0), 0);
  const sinMonto = ventas.filter((v) => v.monto_usd === null).length;
  const sinUtm = ventas.filter((v) => !v.utm_source?.trim()).length;
  return { ventas: ventas.length, usd, sinMonto, sinUtm };
}

/** Convierte un link de publicación o historia de Instagram en la clave que
 *  usa `backend/atribucion.mjs`. Devuelve null si no es un link de IG. */
export function claveInstagram(url: string): string | null {
  const m = String(url ?? "").match(/instagram\.com\/(?:stories\/[^/]+\/|p\/|reel\/)([\w-]+)/i);
  return m ? m[1] : null;
}

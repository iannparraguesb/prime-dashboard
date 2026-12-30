import { useEffect, useState } from "react";
import type { Negocio as DatosNegocio, Numerico } from "../tipos";
import { ATRASO_VENTAS } from "./tiempos";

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
  /** Lo que dicen el sheet y GHL. Distinta de `etapa` = la movieron en este navegador. */
  etapa_fuente: Etapa;
}

interface Estado {
  ventas: VentaManual[];
  etapas: Record<string, Etapa>;
  /** Etapa que tenia en el sheet o GHL cuando se movio a mano. Si despues la fuente cambia
   *  (por ejemplo, compro), manda la fuente: un cambio viejo no tapa un dato nuevo. */
  bases: Record<string, Etapa>;
}

const CLAVE = "prime.ventas.v1";
const VACIO: Estado = { ventas: [], etapas: {}, bases: {} };

function leer(): Estado {
  if (typeof localStorage === "undefined") return VACIO;
  try {
    const crudo = localStorage.getItem(CLAVE);
    if (!crudo) return VACIO;
    const d = JSON.parse(crudo) as Partial<Estado>;
    return {
      ventas: Array.isArray(d.ventas) ? d.ventas.filter((v) => v && typeof v.cliente === "string") : [],
      etapas: d.etapas && typeof d.etapas === "object" ? d.etapas : {},
      bases: d.bases && typeof d.bases === "object" ? d.bases : {},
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

/** Volver a la etapa del sheet o GHL borra el cambio local en vez de fijarla para siempre. */
export function conEtapa<T extends Pick<Estado, "etapas" | "bases">>(e: T, id: string, etapa: Etapa, fuente: Etapa): T {
  const etapas = { ...e.etapas };
  const bases = { ...e.bases };
  if (etapa === fuente) {
    delete etapas[id];
    delete bases[id];
  } else {
    etapas[id] = etapa;
    bases[id] = fuente;
  }
  return { ...e, etapas, bases };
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
    bases: s.bases,
    guardarVenta: (v: VentaManual) => {
      const sinEsta = estado.ventas.filter((x) => x.id !== v.id);
      publicar({ ...estado, ventas: [v, ...sinEsta].sort((a, b) => b.fecha.localeCompare(a.fecha)) });
    },
    borrarVenta: (id: string) => publicar({ ...estado, ventas: estado.ventas.filter((x) => x.id !== id) }),
    mover: (id: string, etapa: Etapa, fuente: Etapa) => publicar(conEtapa(estado, id, etapa, fuente)),
    limpiar: () => publicar(VACIO),
  };
}

/* -------------------------------------------------------------------------- */

export const nuevoId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `v-${Date.now()}-${Math.random().toString(16).slice(2)}`;

/** El dia de quien usa el panel, no el de UTC: de noche en Chile, UTC ya es mañana. */
export const hoy = () => new Date().toLocaleDateString("sv-SE");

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

/** Etapas de GHL que ya dicen que paso con la llamada. Las demas ("Agendada Closer" y las que
 *  se creen despues) cuentan como agendado. Sin esto, quien falto en septiembre sin fila en el
 *  sheet aparecia como agendado. */
const ETAPA_GHL: Record<string, { etapa: Etapa; detalle: string | null }> = {
  "cerrada": { etapa: "cerro", detalle: null },
  "no asiste": { etapa: "perdido", detalle: "No se presentó" },
  "perdida": { etapa: "perdido", detalle: null },
  "no aplica": { etapa: "perdido", detalle: "No aplica, según GHL" },
  "falsa": { etapa: "perdido", detalle: "Falsa, según GHL" },
  "seguimiento": { etapa: "llamada", detalle: "Seguimiento, según GHL" },
  "reserva": { etapa: "llamada", detalle: "Reserva, según GHL" },
};

/** Une las tres fuentes que ya existen (agendas de GHL, llamadas del setter y
 *  conciliacion) en una tarjeta por persona, sin inventar clientes nuevos. */
export function clientesDe(
  n: Pick<DatosNegocio, "hoy" | "agendas_recientes" | "llamadas" | "conciliacion">,
  ventas: VentaManual[],
  etapas: Record<string, Etapa>,
  bases: Record<string, Etapa> = {},
): Cliente[] {
  const mapa = new Map<string, Cliente>();
  const asegurar = (nombre: string) => {
    const id = normalizar(nombre) || nombre;
    let c = mapa.get(id);
    if (!c) {
      c = { id, nombre, etapa: "lead", origen: null, fecha: null, monto_usd: null, detalle: null, manual: false, etapa_fuente: "lead" };
      mapa.set(id, c);
    }
    return c;
  };

  // La fecha de la tarjeta es la última vez que la persona apareció en
  // cualquiera de las fuentes: con eso se filtra por mes.
  const fechar = (c: Cliente, f: string | null | undefined) => {
    if (f && (!c.fecha || f > c.fecha)) c.fecha = f;
  };

  const agendas = n.agendas_recientes.filter((a) => a.nombre);
  // De la más nueva a la más vieja: vale el origen de la última vez que agendó.
  for (const a of agendas) {
    const c = asegurar(a.nombre!);
    c.origen = c.origen ?? (a.origen === "Sin UTM" ? a.fuente_ghl ?? null : a.origen ?? a.fuente_ghl ?? null);
  }

  // Agendas y llamadas en una sola línea de tiempo: decide lo último que pasó,
  // salvo que la persona ya haya comprado. El mismo día, la agenda va primero.
  const pasos = [
    ...agendas.map((a) => ({ fecha: a.creado, orden: 0, a, l: null })),
    ...n.llamadas.map((l) => ({ fecha: l.fecha, orden: 1, a: null, l })),
  ].sort((x, y) => x.fecha.localeCompare(y.fecha) || x.orden - y.orden);
  /** Personas cuya última agenda ya tiene un resultado en GHL. */
  const resueltas = new Set<string>();
  for (const { a, l } of pasos) {
    if (a) {
      const c = asegurar(a.nombre!);
      fechar(c, a.creado);
      if (c.etapa === "cerro") continue;
      const ghl = ETAPA_GHL[normalizar(a.etapa)];
      c.etapa = ghl?.etapa ?? "agendado";
      c.detalle = ghl?.detalle ?? null;
      if (ghl) resueltas.add(c.id);
      else resueltas.delete(c.id);
      continue;
    }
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
    } else if (!resueltas.has(c.id)) {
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
    c.etapa_fuente = c.etapa;
    const forzada = etapas[c.id];
    // Sin base guardada (movida con una version anterior del panel) se respeta, como siempre.
    if (forzada && (bases[c.id] ?? c.etapa) === c.etapa) c.etapa = forzada;
  }

  const orden: Etapa[] = ["cerro", "llamada", "agendado", "lead", "perdido"];
  return [...mapa.values()].sort(
    (a, b) => orden.indexOf(a.etapa) - orden.indexOf(b.etapa) || (b.fecha ?? "").localeCompare(a.fecha ?? ""),
  );
}

/** Las personas del mes elegido. En el mes en curso entra también quien tiene la llamada para
 *  el mes que viene: ese mes todavía no se puede elegir, y sin esto no aparecía en ninguno. */
export function delMes(clientes: Cliente[], mes: { inicio: string; fin: string }, hoyIso: string) {
  const enCurso = mes.fin >= hoyIso;
  return clientes.filter((c) => c.fecha && c.fecha >= mes.inicio && (enCurso || c.fecha <= mes.fin));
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

/* --------------------------------------------------------------------------
   Frescura: cada fuente de Ventas por separado. Una fecha sola escondía al sheet
   detrás de GHL: si el sheet dejaba de cargarse, el panel seguía en verde.
   -------------------------------------------------------------------------- */

export type FuenteVentas = "setter" | "ghl" | "meta";
export interface Frescura {
  fuente: FuenteVentas;
  nombre: string;
  /** Lo que puede faltar si esta fuente se atrasa. */
  trae: string;
  estado: "al_dia" | "atrasada" | "sin_carga";
  cargado_en: string | null;
  /** Último día con datos. Meta llega hasta ayer aunque se haya cargado hoy. */
  hasta: string | null;
}

const FUENTES: { v: FuenteVentas; nombre: string; trae: string }[] = [
  { v: "setter", nombre: "Sheet del setter", trae: "llamadas y ventas" },
  { v: "ghl", nombre: "GoHighLevel", trae: "agendas y cambios de etapa" },
  { v: "meta", nombre: "Anuncios de Meta", trae: "días de inversión" },
];

const HORA = 3_600_000;

/** Horas que el reloj de ventas estuvo trabajando entre dos instantes. */
export function horasDeReloj(desde: number, hasta: number) {
  // Con más de un mes el número exacto da lo mismo: ya está atrasada.
  const inicio = Math.max(desde, hasta - 31 * 24 * HORA);
  let total = 0;
  // Desde el día anterior: la franja de ayer sigue después de medianoche UTC.
  for (let dia = (Math.floor(inicio / (24 * HORA)) - 1) * 24 * HORA; dia <= hasta; dia += 24 * HORA) {
    const abre = Math.max(inicio, dia + ATRASO_VENTAS.relojDesdeUtc * HORA);
    const cierra = Math.min(hasta, dia + ATRASO_VENTAS.relojHastaUtc * HORA);
    total += Math.max(0, cierra - abre);
  }
  return total / HORA;
}

export function frescuraDe(cobertura: Partial<DatosNegocio["cobertura"]>, ahora: number): Frescura[] {
  return FUENTES.map(({ v, nombre, trae }) => {
    const c = cobertura[v];
    const t = c ? new Date(c.cargado_en).getTime() : NaN;
    if (!c || Number.isNaN(t)) return { fuente: v, nombre, trae, estado: "sin_carga", cargado_en: null, hasta: null };
    const tarde = v === "meta" ? (ahora - t) / HORA > ATRASO_VENTAS.horasMeta : horasDeReloj(t, ahora) > ATRASO_VENTAS.horasDeReloj;
    return { fuente: v, nombre, trae, estado: tarde ? "atrasada" : "al_dia", cargado_en: c.cargado_en, hasta: c.hasta };
  });
}

/** Antigüedad medida de una carga. A diferencia de `haceCuanto`, no llama "un momento" a 59 minutos. */
export function antiguedad(iso: string, ahora: number) {
  const min = Math.floor((ahora - new Date(iso).getTime()) / 60_000);
  if (min < 1) return "recién";
  if (min < 60) return `hace ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.floor(h / 24);
  return d === 1 ? "hace 1 día" : `hace ${d} días`;
}

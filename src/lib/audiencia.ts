/* Demografia de Instagram en palabras. La API entrega codigos (CL, F, U) y
   regiones en ingles; quien mira el panel no tiene por que traducirlos. */

type Corte = Record<string, number>;

export interface FilaAudiencia {
  clave: string;
  nombre: string;
  valor: number;
  /** Sobre las personas con demografia conocida. */
  pct: number | null;
}

const GENERO: Record<string, string> = { F: "Mujeres", M: "Hombres", U: "Sin especificar" };

let paises: Intl.DisplayNames | null = null;
export function nombrePais(codigo: string): string {
  try {
    paises ??= new Intl.DisplayNames(["es"], { type: "region" });
    return paises.of(codigo) ?? codigo;
  } catch {
    return codigo;
  }
}

/** "Santiago, Santiago Metropolitan Region" -> "Santiago". La region solo se deja
 *  cuando hace falta para distinguir dos ciudades con el mismo nombre. */
export function nombreCiudad(clave: string, repetida = false): string {
  const [ciudad, ...resto] = clave.split(",").map((t) => t.trim());
  const region = resto.join(", ").replace(/\s+(Region|Province)$/i, "");
  return repetida && region ? `${ciudad} (${region})` : ciudad;
}

const suma = (c: Corte) => Object.values(c ?? {}).reduce((s, v) => s + (typeof v === "number" ? v : 0), 0);

/** Cuantas personas tienen demografia conocida. Instagram solo entrega las 45
 *  ciudades mas grandes: dividir por la suma de esas 45 inflaba el porcentaje
 *  (53% en vez de 32%). La base es el corte mas completo, igual para todos. */
export function baseConocida(cortes: Corte[]): number {
  return Math.max(0, ...cortes.map(suma));
}

export function filasDe(tipo: "pais" | "ciudad" | "edad" | "genero", corte: Corte, base: number): FilaAudiencia[] {
  const pares = Object.entries(corte ?? {}).filter(([, v]) => typeof v === "number");
  const veces = new Map<string, number>();
  if (tipo === "ciudad") for (const [k] of pares) veces.set(nombreCiudad(k), (veces.get(nombreCiudad(k)) ?? 0) + 1);
  const nombre = (k: string) =>
    tipo === "pais" ? nombrePais(k)
      : tipo === "genero" ? GENERO[k] ?? k
        : tipo === "ciudad" ? nombreCiudad(k, (veces.get(nombreCiudad(k)) ?? 0) > 1)
          : k.replace("-", " a ");
  // La edad va en su orden natural; el resto, de mayor a menor.
  return pares
    .sort((a, b) => (tipo === "edad" ? a[0].localeCompare(b[0], "es", { numeric: true }) : b[1] - a[1]))
    .map(([clave, valor]) => ({ clave, nombre: nombre(clave), valor, pct: base > 0 ? (valor / base) * 100 : null }));
}

export function mayor(filas: FilaAudiencia[]): FilaAudiencia | null {
  return filas.reduce<FilaAudiencia | null>((m, f) => (!m || f.valor > m.valor ? f : m), null);
}

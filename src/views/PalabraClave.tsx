import { useMemo, useState } from "react";
import { SinDatosSeccion } from "../components/states";
import { medianaDe } from "../components/SummaryPanel";
import { Badge, Base, Kpi, num, pct, compacto, NADA } from "../components/ui";
import type { Analisis, Numerico, Pieza } from "../tipos";

/* ==========================================================================
   Palabra clave — el CTA de comentario y su efecto medido.

   Dos cosas distintas viven aca y conviene no confundirlas:

   1. El EFECTO de pedir palabra clave (`v_efecto_palabra_clave`). Se midio
      sobre dos muestras y dieron signos opuestos. Lo unico sostenible es que
      no hay penalizacion medible. La advertencia va en pantalla, no en un
      comentario del codigo.

   2. El INVENTARIO de palabras en circulacion. Cada palabra distinta exige su
      propia automatizacion en ManyChat y parte el tracking en pedazos. El
      acuerdo de estandarizar en PRIME esta registrado en context/anuncios.md
      del repo padre y nunca se cumplio: la vista lo tiene que hacer evidente.

   `src/tipos.ts` NO declara ninguno de los dos campos, asi que se leen de forma
   defensiva del payload y, si no vienen, la pantalla lo dice. Nunca se inventa
   un numero ni se rellena con cero.
   ========================================================================== */

/* --------------------------------------------------------------------------
   1. Efecto medido — lectura defensiva de `v_efecto_palabra_clave`
   -------------------------------------------------------------------------- */

interface FilaEfecto {
  pide: boolean | null;
  n: number | null;
  guardado_pct_mediana: Numerico;
  alcance_mediano: Numerico;
}

function numeroOnulo(v: unknown): Numerico {
  return typeof v === "number" && !Number.isNaN(v) ? v : null;
}

function boolOnulo(v: unknown): boolean | null {
  if (typeof v === "boolean") return v;
  if (v === "true" || v === "con" || v === "si" || v === "1") return true;
  if (v === "false" || v === "sin" || v === "no" || v === "0") return false;
  return null;
}

/** Acepta las dos convenciones de nombre que conviven en el proyecto: las de la
 *  vista de Supabase (`mediana_guardado`) y las que ya usa el panel
 *  (`guardado_pct_mediana`). Si ninguna calza, el campo queda null. */
function leerFila(bruto: unknown, pideSugerido?: boolean): FilaEfecto | null {
  if (typeof bruto !== "object" || bruto === null) return null;
  const o = bruto as Record<string, unknown>;
  const pide = boolOnulo(o.pide_palabra_clave ?? o.pide ?? pideSugerido);
  const n = numeroOnulo(o.n);
  const guardado = numeroOnulo(o.guardado_pct_mediana ?? o.mediana_guardado);
  const alcance = numeroOnulo(o.alcance_mediano ?? o.mediana_alcance);
  if (pide === null && n === null && guardado === null && alcance === null) return null;
  return { pide, n, guardado_pct_mediana: guardado, alcance_mediano: alcance };
}

const CLAVES_EFECTO = ["efecto_palabra_clave", "palabra_clave", "efecto_cta"] as const;

function leerEfecto(d: Analisis): FilaEfecto[] {
  const payload = d as unknown as Record<string, unknown>;
  for (const clave of CLAVES_EFECTO) {
    const bruto = payload[clave];
    if (Array.isArray(bruto)) {
      const filas = bruto.map((f) => leerFila(f)).filter((f): f is FilaEfecto => f !== null);
      if (filas.length) return filas;
    }
    if (typeof bruto === "object" && bruto !== null) {
      const o = bruto as Record<string, unknown>;
      if (Array.isArray(o.filas)) {
        const filas = o.filas.map((f) => leerFila(f)).filter((f): f is FilaEfecto => f !== null);
        if (filas.length) return filas;
      }
      const con = leerFila(o.con ?? o["true"], true);
      const sin = leerFila(o.sin ?? o["false"], false);
      const filas = [con, sin].filter((f): f is FilaEfecto => f !== null);
      if (filas.length) return filas;
    }
  }
  return [];
}

/* --------------------------------------------------------------------------
   2. Inventario — extraccion de la palabra desde la primera linea
   -------------------------------------------------------------------------- */

/** Verbos con los que Leo pide la palabra. En minusculas: la comparacion se
 *  hace sobre el texto pasado a minusculas, pero la palabra clave se recorta
 *  del texto ORIGINAL, porque lo que la identifica es que va en mayusculas. */
const VERBOS_CTA = [
  "comenta",
  "comentá",
  "comentame",
  "coméntame",
  "cometa",
  "escribe",
  "escribeme",
  "escríbeme",
  "escribime",
  "manda",
  "mandame",
  "mándame",
  "envia",
  "envía",
  "enviame",
  "envíame",
  "pon",
  "deja",
  "responde",
  "dime",
  "escribi",
  "escribí",
];

/** Mayusculas que aparecen en los captions pero no son palabra clave. */
const RUIDO = new Set([
  "DM",
  "IG",
  "MD",
  "PDF",
  "USD",
  "CLP",
  "ARS",
  "MXN",
  "COP",
  "PEN",
  "CODIGO",
  "CÓDIGO",
  "PALABRA",
  "CLAVE",
  "COMENTARIO",
  "COMENTARIOS",
  "LINK",
  "BIO",
  "WHATSAPP",
  "WSP",
  "AQUI",
  "AQUÍ",
  "ABAJO",
  "AHORA",
  "HOY",
  "YA",
  "NO",
  "SI",
  "SÍ",
  "EL",
  "LA",
  "LO",
  "LOS",
  "LAS",
  "UN",
  "UNA",
  "MI",
  "TU",
  "SU",
  "DE",
  "EN",
  "AL",
  "ES",
  "TE",
  "ME",
  "Y",
  "O",
  "A",
]);

const RE_VERBO = new RegExp(
  `(?:^|[^a-záéíóúüñ])(?:${[...VERBOS_CTA].sort((a, b) => b.length - a.length).join("|")})(?![a-záéíóúüñ])`
);

const RE_MAYUSCULAS = /[A-ZÁÉÍÓÚÜÑ]{2,18}/g;

/** Lo unico que puede ir entre el verbo y la palabra sin romper el CTA.
 *  "comenta la palabra CLASE" cuenta; "deja de entrenar GRATIS" no. */
const CONECTORES = new Set([
  "",
  "la",
  "el",
  "lo",
  "los",
  "las",
  "me",
  "y",
  "ya",
  "aqui",
  "aquí",
  "abajo",
  "ahora",
  "palabra",
  "clave",
  "mi",
  "tu",
  "con",
  "en",
  "por",
  "solo",
  "solamente",
  "solo la",
]);

/** Devuelve la palabra clave que pide la pieza, o null si no pide ninguna.
 *
 *  Criterio: un token en MAYUSCULAS que aparece DESPUES de un verbo de CTA
 *  ("comenta PRIME", "escribe la palabra ONLINE") y separado de el solo por
 *  conectores. Sin verbo de CTA no se adivina: preferimos declarar "sin palabra
 *  clave detectada" antes que inflar el inventario con falsos positivos. */
function palabraClaveDe(texto: string | null | undefined): string | null {
  const t = (texto ?? "").trim();
  if (!t) return null;
  const bajo = t.toLowerCase();

  // Palabra completa: "pon" no puede salir de "ponte a pensar".
  const verbo = RE_VERBO.exec(bajo);
  if (!verbo) return null;
  const desde = verbo.index + verbo[0].length;

  RE_MAYUSCULAS.lastIndex = 0;
  for (let m = RE_MAYUSCULAS.exec(t); m !== null; m = RE_MAYUSCULAS.exec(t)) {
    if (m.index < desde) continue;
    const palabra = m[0];
    if (RUIDO.has(palabra)) {
      // "comenta CODIGO PRIME": el ruido no descarta la frase, se sigue mirando.
      continue;
    }
    const medio = t
      .slice(desde, m.index)
      .toLowerCase()
      .replace(/[^a-záéíóúüñ\s]/g, " ")
      .trim()
      .replace(/\s+/g, " ");
    // Cada token intermedio tiene que ser conector o ruido ya descartado.
    const limpio = medio
      .split(" ")
      .filter((w) => w && !CONECTORES.has(w) && !RUIDO.has(w.toUpperCase()))
      .length === 0;
    if (!limpio) return null;
    return palabra;
  }
  return null;
}

interface FilaInventario {
  palabra: string;
  n: number;
  guardado_pct_mediana: Numerico;
  alcance_mediano: Numerico;
}

type Origen = "campo" | "derivado";

/** Prefiere el campo por pieza si algun dia la API lo expone; si no, lo deriva
 *  del texto. El origen se declara en pantalla con `Base`. */
function palabraDePieza(p: Pieza): { palabra: string | null; origen: Origen } {
  const bruto = (p as unknown as Record<string, unknown>).palabra_clave;
  if (typeof bruto === "string" && bruto.trim()) {
    return { palabra: bruto.trim().toUpperCase(), origen: "campo" };
  }
  return { palabra: palabraClaveDe(p.primera_linea), origen: "derivado" };
}

function construirInventario(piezas: Pieza[]): {
  filas: FilaInventario[];
  conCta: Pieza[];
  sinCta: Pieza[];
  origen: Origen;
} {
  const grupos = new Map<string, Pieza[]>();
  const conCta: Pieza[] = [];
  const sinCta: Pieza[] = [];
  let origen: Origen = "derivado";

  for (const p of piezas) {
    const r = palabraDePieza(p);
    if (r.origen === "campo") origen = "campo";
    if (!r.palabra) {
      sinCta.push(p);
      continue;
    }
    conCta.push(p);
    const actual = grupos.get(r.palabra);
    if (actual) actual.push(p);
    else grupos.set(r.palabra, [p]);
  }

  const filas: FilaInventario[] = [...grupos.entries()]
    .map(([palabra, ps]) => ({
      palabra,
      n: ps.length,
      guardado_pct_mediana: medianaDe(ps.map((p) => p.guardado_pct)),
      alcance_mediano: medianaDe(ps.map((p) => p.alcance)),
    }))
    .sort((a, b) => b.n - a.n || a.palabra.localeCompare(b.palabra, "es"));

  return { filas, conCta, sinCta, origen };
}

/* --------------------------------------------------------------------------
   3. Vista
   -------------------------------------------------------------------------- */

/** La palabra que se acordo usar en todas las piezas. */
const ACORDADA = "PRIME";

function FilaPalabra({ f, mayor }: { f: FilaInventario; mayor: number }) {
  return (
    <tr>
      <td>{f.palabra} {f.palabra === ACORDADA ? <Badge tono="oro">la acordada</Badge> : null}</td>
      <td className="n neg-celda-barra">
        <span className="neg-mini-barra" aria-hidden="true"><span style={{ width: `${mayor ? (f.n / mayor) * 100 : 0}%` }} /></span>
        {num(f.n)}
      </td>
      <td className="n">{pct(f.guardado_pct_mediana, 2)}</td>
      <td className="n">{compacto(f.alcance_mediano)}</td>
    </tr>
  );
}

export function PalabraClave({ d }: { d: Analisis }) {
  const piezas = d.rankings.todas;
  const efecto = useMemo(() => leerEfecto(d), [d]);
  const inv = useMemo(() => construirInventario(piezas), [piezas]);
  const [todas, setTodas] = useState(false);

  const distintas = inv.filas.length;
  const top = inv.filas[0] ?? null;
  const acordada = inv.filas.find((f) => f.palabra === ACORDADA) ?? null;
  const cuota = (n: number) => (inv.conCta.length ? pct((n / inv.conCta.length) * 100, 0) : NADA);
  const mayor = top?.n ?? 0;
  // La mayoria de las palabras se uso una sola vez: no comparan nada y tapaban a las que si.
  const repetidas = inv.filas.filter((f) => f.n > 1);
  const sueltas = distintas - repetidas.length;
  const visibles = todas || !repetidas.length ? inv.filas : repetidas;
  const con = efecto.find((f) => f.pide === true) ?? null;
  const sin = efecto.find((f) => f.pide === false) ?? null;

  return (
    <div className="lista" style={{ gap: "var(--e5)" }}>
      <div className="kpis">
        <Kpi
          etiqueta="Palabras distintas"
          valor={distintas ? num(distintas) : NADA}
          pie={distintas ? "cada una necesita su automatización en ManyChat" : "ninguna detectada"}
          icono="etiqueta"
        />
        <Kpi
          etiqueta="Publicaciones que piden una"
          valor={inv.conCta.length ? num(inv.conCta.length) : NADA}
          pie={`de ${num(piezas.length)} con alcance suficiente`}
          icono="piezas"
        />
        <Kpi
          etiqueta="La más usada"
          valor={top ? top.palabra : NADA}
          pie={top ? `${num(top.n)} publicaciones · ${cuota(top.n)} de las que piden` : "sin muestra"}
          icono="comentario"
          texto
        />
        <Kpi
          etiqueta={`Usan ${ACORDADA}`}
          valor={inv.conCta.length ? cuota(acordada?.n ?? 0) : NADA}
          pie={inv.conCta.length ? `${num(acordada?.n ?? 0)} de ${num(inv.conCta.length)} · es la palabra acordada` : "sin muestra"}
          icono="guardado"
        />
      </div>

      <section>
        <h2 className="sec-titulo">¿Pedir una palabra cambia el resultado?</h2>
        {!con && !sin ? (
          <SinDatosSeccion
            titulo="Todavía no hay cómo comparar"
            porque="Hacen falta publicaciones que pidan una palabra y otras que no, con alcance suficiente. Cuando las haya, la comparación aparece aquí."
          />
        ) : (
          <>
            <p className="sec-intro">
              <b>No hay una diferencia de la que fiarse.</b> Se midió en dos muestras y dieron lo contrario: en una, pedir
              una palabra iba con menos alcance; en la otra, con más. Úsala para abrir conversaciones, no para llegar a más
              gente.
            </p>
            <div className="tabla-caja">
              <table>
                <thead>
                  <tr>
                    <th>Publicaciones</th>
                    <th className="n">Cuántas</th>
                    <th className="n">Guardado típico</th>
                    <th className="n">Alcance típico</th>
                  </tr>
                </thead>
                <tbody>
                  {[con, sin].map((f) => (f ? (
                    <tr key={String(f.pide)}>
                      <td>{f.pide ? "Piden una palabra" : "No piden palabra"}</td>
                      <td className="n">{num(f.n)}</td>
                      <td className="n">{pct(f.guardado_pct_mediana, 2)}</td>
                      <td className="n">{compacto(f.alcance_mediano)}</td>
                    </tr>
                  ) : null))}
                </tbody>
              </table>
            </div>
            <Base>
              «Típico» es la mediana: la mitad de las publicaciones está por encima y la otra mitad por debajo. Solo cuentan
              las que tienen {num(d.piso_alcance)} de alcance o más.
            </Base>
          </>
        )}
      </section>

      <section>
        <h2 className="sec-titulo">Palabras que estás usando</h2>
        {inv.filas.length === 0 ? (
          <SinDatosSeccion
            titulo="No encontramos ninguna palabra clave"
            porque="Buscamos frases como «comenta PRIME» en el texto de tus publicaciones y no apareció ninguna. Escribe la palabra en mayúsculas para que la reconozcamos."
          />
        ) : (
          <>
            {distintas > 1 ? (
              <p className="sec-intro">
                El acuerdo era usar solo <b>{ACORDADA}</b>. Con {num(distintas)} palabras repartidas, ninguna junta muestra
                suficiente para saber qué publicación o anuncio trajo una venta. Usar una sola no mejora el contenido:
                arregla la medición.
              </p>
            ) : null}
            <div className="tabla-caja">
              <table>
                <thead>
                  <tr>
                    <th>Palabra</th>
                    <th className="n">Publicaciones</th>
                    <th className="n">Guardado típico</th>
                    <th className="n">Alcance típico</th>
                  </tr>
                </thead>
                <tbody>
                  {visibles.map((f) => <FilaPalabra key={f.palabra} f={f} mayor={mayor} />)}
                </tbody>
              </table>
            </div>
            {sueltas > 0 && repetidas.length ? (
              <div className="ver-mas">
                <button className="btn" aria-expanded={todas} onClick={() => setTodas((v) => !v)}>
                  {todas ? "Ver solo las que repites" : `Ver ${num(sueltas)} usadas una sola vez`}
                </button>
              </div>
            ) : null}
            <Base>
              {inv.origen === "campo"
                ? ""
                : "La palabra se busca en la primera línea del texto: si la pides más abajo o en minúsculas, no aparece aquí. "}
              Con tan pocas publicaciones por palabra, el guardado y el alcance son una referencia, no un ranking.
            </Base>
          </>
        )}
      </section>
    </div>
  );
}

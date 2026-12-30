import { useMemo, useState } from "react";
import { SinDatosSeccion, Sincronizando } from "../components/states";
import { Badge, Base, compacto, horaCorta, num, pct, NADA } from "../components/ui";
import { GraficoBarras } from "../components/GraficoBarras";
import { Icono } from "../components/icons";
import { armarSecuencias, historiasVigentes, resumirSecuencias, CORTE_SECUENCIA_MIN } from "../lib/secuencias";
import type { Analisis, Historia } from "../tipos";

const COLOR_ALCANCE = "#c67c0e";
/** Con meses de captura hay decenas de tandas: los chips muestran las mas recientes. */
const CHIPS_MAX = 8;
/** Filas de "Todas las historias" antes de "Ver más". */
const PASO_FILAS = 20;

type Orden = "recientes" | "perfil" | "alcance" | "respuestas";
const VALOR: Record<Orden, (h: Historia) => number | null> = {
  recientes: (h) => (h.hora ? Date.parse(h.hora) : null),
  perfil: (h) => h.visita_perfil_pct,
  alcance: (h) => h.alcance,
  respuestas: (h) => h.respuestas,
};

/** Caida positiva = se fue gente. Negativa = la historia sumo alcance. */
function caidaTexto(v: number | null): string {
  if (v === null) return NADA;
  return v >= 0 ? `−${pct(v, 1)}` : `+${pct(-v, 1)}`;
}

function Ver({ h }: { h: Historia }) {
  if (!h.permalink) return <>{NADA}</>;
  return (
    <a className="celda-enlace" href={h.permalink} target="_blank" rel="noreferrer" aria-label={`Ver en Instagram la historia del ${horaCorta(h.hora)}`}>
      Ver <Icono nombre="externo" size={11} />
    </a>
  );
}

export function Historias({ d }: { d: Analisis }) {
  const h = d.historias;
  const secuencias = useMemo(() => armarSecuencias(h.filas, new Date()), [h.filas]);
  const resumen = useMemo(() => resumirSecuencias(secuencias), [secuencias]);
  const [elegida, setElegida] = useState<string | null>(null);
  const [orden, setOrden] = useState<Orden>("recientes");
  const [cuantas, setCuantas] = useState(PASO_FILAS);
  const ordenadas = useMemo(() => {
    const v = VALOR[orden];
    // Sin medir va al final: un guion no compite por el primer puesto.
    return [...h.filas].sort((a, b) => (v(b) ?? -1) - (v(a) ?? -1));
  }, [h.filas, orden]);

  if (d.estado_sincronizacion === "en_proceso" && !h.filas.length) {
    return <Sincronizando detalle="Las historias aparecen después: se capturan mientras siguen activas en Instagram." />;
  }

  if (h.error) {
    return (
      <SinDatosSeccion
        titulo="No pudimos leer tus historias"
        porque="Instagram no respondió, así que no sabemos si publicaste. Vuelve a cargar; si sigue igual, escríbele al equipo de Prime Club."
      />
    );
  }

  if (!h.filas.length) {
    return (
      <SinDatosSeccion
        titulo="Todavía no hay historias guardadas"
        porque="Instagram borra las historias a las 24 horas, así que aquí solo aparecen las que alcanzamos a guardar mientras estaban activas. Publica una y va a aparecer después de la próxima sincronización."
      />
    );
  }

  const vigentes = historiasVigentes(h.filas, new Date());
  const conHora = h.filas.filter((f) => f.hora).sort((a, b) => Date.parse(b.hora!) - Date.parse(a.hora!));
  const ultima = conHora[0] ?? null;
  const primera = conHora[conHora.length - 1] ?? null;
  const faltantes = h.filas.filter((f) => f.metricas_faltantes.length).length;
  const mejor = h.filas.filter((f) => f.alcance !== null)
    .reduce<Historia | null>((m, f) => ((f.visita_perfil_pct ?? -1) > (m?.visita_perfil_pct ?? -1) ? f : m), null);
  // Una curva necesita al menos dos historias: las sueltas estan en la tabla.
  const conCurva = secuencias.filter((s) => s.slides.length > 1);
  // Por defecto, la ultima secuencia que ya termino de sumar alcance: la que
  // sigue en curso todavia no tiene su curva definitiva.
  const actual = conCurva.find((s) => s.id === elegida) ?? conCurva.find((s) => !s.en_curso) ?? conCurva[0] ?? null;

  return (
    <div className="lista" style={{ gap: "var(--e5)" }}>
      <div className="kpis">
        <div className="card kpi">
          <div className="kpi-lbl"><Icono nombre="historias" size={13} /> Últimas 24 horas</div>
          <div className="kpi-val num">{num(vigentes)}</div>
          <div className="kpi-pie">
            {vigentes ? (vigentes === 1 ? "historia activa" : "historias activas") : `sin historias activas · la última, ${horaCorta(ultima?.hora)}`}
          </div>
        </div>
        <div className="card kpi">
          <div className="kpi-lbl"><Icono nombre="audiencia" size={13} /> Llegan al final</div>
          <div className="kpi-val num">{pct(resumen.retencion_mediana, 0)}</div>
          <div className="kpi-pie">de quienes ven la primera historia de una secuencia</div>
        </div>
        <div className="card kpi">
          <div className="kpi-lbl"><Icono nombre="alcance" size={13} /> Primer salto</div>
          <div className="kpi-val num">{caidaTexto(resumen.caida_primera_mediana)}</div>
          <div className="kpi-pie">los que no pasan de la 1.ª historia a la 2.ª</div>
        </div>
        <div className="card kpi">
          <div className="kpi-lbl"><Icono nombre="perfil" size={13} /> Mejor salto al perfil</div>
          <div className="kpi-val num">{pct(mejor?.visita_perfil_pct ?? null, 1)}</div>
          <div className="kpi-pie">{mejor ? `de quienes vieron la del ${horaCorta(mejor.hora)}` : "sin dato"}</div>
        </div>
      </div>

      {actual ? (
        <section>
          <h2 className="sec-titulo">Dónde se va la gente en cada secuencia</h2>
          <p className="sec-intro">
            Una secuencia son dos o más historias con menos de {CORTE_SECUENCIA_MIN} minutos entre una y otra. Elige una
            por fecha; el número es cuántas historias tiene.
          </p>
          <div className="chips" role="group" aria-label="Secuencias" style={{ marginBottom: "var(--e3)" }}>
            {conCurva.slice(0, CHIPS_MAX).map((s) => (
              <button key={s.id} className="chip" aria-pressed={s.id === actual.id} onClick={() => setElegida(s.id)}>
                {horaCorta(s.inicio)}
                <span className="chip-n">{s.slides.length}<span className="sr-only"> historias</span></span>
              </button>
            ))}
          </div>

          <div className="card" style={{ padding: "var(--e4)" }}>
            <h3 className="dash-titulo">Cuentas que vieron cada historia</h3>
            <GraficoBarras
              etiquetas={actual.slides.map((s) => `${s.posicion}.ª`)}
              series={[{ nombre: "Alcance", color: COLOR_ALCANCE, valores: actual.slides.map((s) => s.historia.alcance) }]}
              formato={(v) => compacto(v)}
              detalle={(i) => (
                <>
                  <div>Siguen de la 1.ª <span>{pct(actual.slides[i].retencion, 0)}</span></div>
                  <div>Contra la anterior <span>{caidaTexto(actual.slides[i].caida)}</span></div>
                  <div>Respuestas <span>{compacto(actual.slides[i].historia.respuestas)}</span></div>
                </>
              )}
              alto={200}
            />
          </div>

          <div className="tabla-caja" style={{ marginTop: "var(--e3)" }}>
            <table>
              <thead>
                <tr>
                  <th>Historia</th>
                  <th className="n">Alcance</th>
                  <th className="n">Siguen de la 1.ª</th>
                  <th className="n">Contra la anterior</th>
                  <th className="n">Respuestas</th>
                  <th className="n">Fue al perfil</th>
                  <th><span className="sr-only">Enlace</span></th>
                </tr>
              </thead>
              <tbody>
                {actual.slides.map((s) => (
                  <tr key={s.historia.id}>
                    <td>{s.posicion}.ª {actual.mayor_caida?.posicion === s.posicion ? <Badge tono="mal">mayor caída</Badge> : null}</td>
                    <td className="n">{compacto(s.historia.alcance)}</td>
                    <td className="n">{pct(s.retencion, 1)}</td>
                    <td className="n">{caidaTexto(s.caida)}</td>
                    <td className="n">{compacto(s.historia.respuestas)}</td>
                    <td className="n">{pct(s.historia.visita_perfil_pct, 2)}</td>
                    <td><Ver h={s.historia} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {actual.en_curso ? (
            <Base>Esta secuencia tiene historias de menos de 24 horas: su alcance todavía sube y la curva no es definitiva.</Base>
          ) : null}
        </section>
      ) : null}

      <section>
        <div className="sec-cab">
          <h2 className="sec-titulo">Todas las historias</h2>
          <select className="control" value={orden} aria-label="Ordenar historias" onChange={(e) => { setOrden(e.target.value as Orden); setCuantas(PASO_FILAS); }}>
            <option value="recientes">Más recientes</option>
            <option value="perfil">Más gente al perfil (%)</option>
            <option value="alcance">Más alcance</option>
            <option value="respuestas">Más respuestas</option>
          </select>
        </div>
        <div className="tabla-caja">
          <table>
            <thead>
              <tr>
                <th>Publicada</th>
                <th>Formato</th>
                <th className="n">Alcance</th>
                <th className="n">Visitas al perfil</th>
                <th className="n">Fue al perfil</th>
                <th className="n">Respuestas</th>
                <th className="n">Seguidores ganados</th>
                <th><span className="sr-only">Enlace</span></th>
              </tr>
            </thead>
            <tbody>
              {ordenadas.slice(0, cuantas).map((f) => (
                <tr key={f.id}>
                  <td>{horaCorta(f.hora)}</td>
                  <td>{f.formato === "VIDEO" ? "Video" : "Imagen"}</td>
                  <td className="n">{compacto(f.alcance)}</td>
                  <td className="n">{compacto(f.visitas_perfil)}</td>
                  <td className="n">{pct(f.visita_perfil_pct, 2)}</td>
                  <td className="n">{compacto(f.respuestas)}</td>
                  <td className="n">{compacto(f.seguidores_ganados)}</td>
                  <td><Ver h={f} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {ordenadas.length > cuantas ? (
          <div className="ver-mas">
            <button className="btn" onClick={() => setCuantas((n) => n + PASO_FILAS * 2)}>
              Ver más historias ({num(ordenadas.length - cuantas)})
            </button>
          </div>
        ) : null}
        <Base>
          {num(h.filas.length)} historias guardadas{primera ? ` desde el ${horaCorta(primera.hora)}` : ""}. Instagram las
          borra a las 24 horas: aquí están las que alcanzamos a guardar mientras seguían activas. «Fue al perfil» son las
          visitas al perfil sobre el alcance de esa historia.
          {resumen.cerradas ? ` «Llegan al final» y «Primer salto» son el valor típico (mediana) de ${num(resumen.cerradas)} secuencias.` : ""}
          {faltantes > 0 ? ` A ${num(faltantes)} historias les falta alguna métrica: aparece como guion, no como cero.` : ""}
        </Base>
      </section>
    </div>
  );
}

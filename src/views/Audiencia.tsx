import { SinDatosSeccion, Sincronizando } from "../components/states";
import { Base, Kpi, num, pct, NADA } from "../components/ui";
import { baseConocida, filasDe, mayor, type FilaAudiencia } from "../lib/audiencia";
import type { Analisis } from "../tipos";

function Corte({ titulo, filas, limite = 10 }: { titulo: string; filas: FilaAudiencia[]; limite?: number }) {
  const tope = mayor(filas)?.valor ?? 0;
  const resto = filas.length - limite;
  return (
    <section className="card aud-corte">
      <h2 className="dash-titulo">{titulo}</h2>
      {filas.length ? (
        <ul className="aud-lista">
          {filas.slice(0, limite).map((f) => (
            <li key={f.clave}>
              <div className="aud-fila">
                <span>{f.nombre}</span>
                <span><strong>{pct(f.pct)}</strong><small>{num(f.valor)}</small></span>
              </div>
              <div className="aud-barra" aria-hidden="true"><span style={{ width: `${tope ? (f.valor / tope) * 100 : 0}%` }} /></div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="dash-vacio">
          Instagram no entregó este desglose. Suele pasar con menos de 100 seguidores, cuando la cuenta se conectó hace
          poco o si el permiso de estadísticas venció.
        </p>
      )}
      {resto > 0 ? <Base>Y {num(resto)} más con menos seguidores.</Base> : null}
    </section>
  );
}

/** "AAAA-MM-DD" dentro de la nota del servidor -> "29 de diciembre". */
function fechaDeMedicion(nota: string | null): string | null {
  const iso = nota?.match(/\d{4}-\d{2}-\d{2}/)?.[0];
  return iso ? new Date(`${iso}T12:00:00`).toLocaleDateString("es-CL", { day: "numeric", month: "long" }) : null;
}

export function Audiencia({ d }: { d: Analisis }) {
  const a = d.audiencia;
  const base = baseConocida([a.paises, a.ciudades, a.edad, a.genero]);

  // Primera sincronizacion en curso: no es que Instagram no entregue el
  // desglose, es que todavia no llego nada (igual que en Resumen e Historias).
  if (!base && d.estado_sincronizacion === "en_proceso") return <Sincronizando />;

  if (!base) {
    return (
      <SinDatosSeccion
        titulo="Todavía no sabemos quién te sigue"
        porque="Instagram entrega el país, la ciudad, la edad y el género cuando la cuenta tiene 100 seguidores o más y el permiso de estadísticas está vigente. Si ya los tienes, revisa que tu cuenta siga conectada."
      />
    );
  }

  const paises = filasDe("pais", a.paises, base);
  const ciudades = filasDe("ciudad", a.ciudades, base);
  const edad = filasDe("edad", a.edad, base);
  const genero = filasDe("genero", a.genero, base);
  const fecha = fechaDeMedicion(a.nota);
  const pie = (f: FilaAudiencia | null) => (f ? `${pct(f.pct, 0)} · ${num(f.valor)} seguidores` : "sin dato");
  const [pais, ciudad, tramo, sexo] = [paises, ciudades, edad, genero].map(mayor);

  return (
    <div className="lista" style={{ gap: "var(--e5)" }}>
      <div className="kpis">
        <Kpi etiqueta="País principal" valor={pais?.nombre ?? NADA} pie={pie(pais)} icono="alcance" texto />
        <Kpi etiqueta="Ciudad principal" valor={ciudad?.nombre ?? NADA} pie={pie(ciudad)} icono="audiencia" texto />
        <Kpi etiqueta="Edad más común" valor={tramo ? `${tramo.nombre} años` : NADA} pie={pie(tramo)} icono="calendario" texto />
        <Kpi etiqueta="Género más común" valor={sexo?.nombre ?? NADA} pie={pie(sexo)} icono="perfil" texto />
      </div>

      <div className="aud-grilla">
        <Corte titulo="Países" filas={paises} />
        <Corte titulo="Ciudades" filas={ciudades} />
        <Corte titulo="Edad" filas={edad} />
        <Corte titulo="Género" filas={genero} />
      </div>

      <Base>
        Porcentajes sobre las {num(base)} personas de las que Instagram conoce estos datos
        {a.seguidores ? `, de tus ${num(a.seguidores)} seguidores` : ""}.{fecha ? ` Medido el ${fecha}.` : ""} Instagram
        recalcula esta información a su ritmo, así que puede no calzar con tu número de seguidores de hoy. De las
        ciudades solo entrega las más grandes.
      </Base>
    </div>
  );
}

import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useApi } from "./hooks/useApi";
import { useYo } from "./hooks/useYo";
import { useFrescura } from "./hooks/useFrescura";
import { claveDe, revalidar, visitar } from "./lib/cache";
import { useTema } from "./hooks/useTema";
import { ConectarInstagram, RegresoInstagram } from "./views/Instagram";
import { useSesion } from "./hooks/useSesion";
import { Login } from "./components/Login";
import { BarraSuperior } from "./components/BarraSuperior";
import { Vista, EsqueletoGrilla } from "./components/states";
import { Icono, type NombreIcono } from "./components/icons";
// El codigo de cada vista se puede adelantar (precargarVista) sin esperar a que se monte.
const VISTAS = {
  resumen: () => import("./views/Resumen"), piezas: () => import("./views/Piezas"), calendario: () => import("./views/Calendario"),
  "palabra-clave": () => import("./views/PalabraClave"), historias: () => import("./views/Historias"), competencia: () => import("./views/Competencia"),
  audiencia: () => import("./views/Audiencia"), anuncios: () => import("./views/Anuncios"), negocio: () => import("./views/Negocio"),
  alumnos: () => import("./views/Alumnos"), mesa: () => import("./views/Mesa"),
};
const Resumen = lazy(() => VISTAS.resumen().then(m => ({ default: m.Resumen })));
const Piezas = lazy(() => VISTAS.piezas().then(m => ({ default: m.Piezas })));
const Calendario = lazy(() => VISTAS.calendario().then(m => ({ default: m.Calendario })));
const PalabraClave = lazy(() => VISTAS["palabra-clave"]().then(m => ({ default: m.PalabraClave })));
const Historias = lazy(() => VISTAS.historias().then(m => ({ default: m.Historias })));
const Competencia = lazy(() => VISTAS.competencia().then(m => ({ default: m.Competencia })));
const Audiencia = lazy(() => VISTAS.audiencia().then(m => ({ default: m.Audiencia })));
const Anuncios = lazy(() => VISTAS.anuncios().then(m => ({ default: m.Anuncios })));
const Negocio = lazy(() => VISTAS.negocio().then(m => ({ default: m.Negocio })));
const Alumnos = lazy(() => VISTAS.alumnos().then(m => ({ default: m.Alumnos })));
const Mesa = lazy(() => VISTAS.mesa().then(m => ({ default: m.Mesa })));
const precargarVista = (id: string) => { if (id in VISTAS) void VISTAS[id as keyof typeof VISTAS]().catch(() => { /* la vuelve a pedir al montarse */ }); };
import type { Analisis, Rol } from "./tipos";
import { puedeSalir } from "./lib/salida";

type Seccion = "resumen" | "calendario" | "piezas" | "palabra-clave" | "historias" | "competencia" | "audiencia" | "anuncios" | "mesa" | "negocio" | "instagram" | "alumnos";

const SECCIONES: { id: Seccion; texto: string; icono: NombreIcono; pregunta: string }[] = [
  { id: "resumen", texto: "Dashboard", icono: "resumen", pregunta: "Resumen global de tu marca personal." },
  { id: "calendario", texto: "Calendario", icono: "calendario", pregunta: "Todo lo que publicaste, día por día." },
  { id: "piezas", texto: "Publicaciones", icono: "piezas", pregunta: "Qué funcionó de verdad. Busca, filtra y ordena." },
  { id: "historias", texto: "Historias", icono: "historias", pregunta: "Qué historia retuvo y llevó gente al perfil." },
  { id: "audiencia", texto: "Tu audiencia", icono: "audiencia", pregunta: "Quién te sigue y desde dónde." },
  { id: "negocio", texto: "Ventas", icono: "dinero", pregunta: "Cuánto vendiste, de dónde vino y cuánto costó conseguirlo." },
  { id: "anuncios", texto: "Anuncios", icono: "megafono", pregunta: "Cuánto cuesta cada conversación y qué creativo la trae." },
  { id: "mesa", texto: "Mesa de trabajo", icono: "idea", pregunta: "Ideas para tu próxima publicación." },
  { id: "competencia", texto: "Espía", icono: "competencia", pregunta: "Lo que publica tu competencia y qué le funciona." },
  { id: "palabra-clave", texto: "Palabra clave", icono: "etiqueta", pregunta: "Qué pasa cuando pides comentar una palabra." },
  { id: "instagram", texto: "Mi Instagram", icono: "imagen", pregunta: "Tu cuenta conectada y qué datos vemos." },
  { id: "alumnos", texto: "Alumnos", icono: "perfil", pregunta: "Invita alumnos, revisa su conexión y quita o devuelve su acceso." },
];

/** Menu como el de Moka: una lista plana con lo de todos los dias; abajo, las
 *  herramientas de consulta ocasional y los ajustes. */
const PRINCIPAL: Seccion[] = ["resumen", "piezas", "historias", "competencia", "audiencia", "negocio", "anuncios", "mesa"];
const HERRAMIENTAS: Seccion[] = ["calendario", "palabra-clave"];
const AJUSTES: Seccion[] = ["alumnos", "instagram"];

/** Lo que ve un alumno: su contenido, su conexion y Espia con sus propios
 *  competidores. Nada del negocio de Leo. */
const DEL_ALUMNO: Seccion[] = ["resumen", "calendario", "piezas", "historias", "competencia", "audiencia", "instagram"];

const ROLES: { id: Rol; texto: string; entrada: Seccion }[] = [
  { id: "direccion", texto: "Dirección", entrada: "resumen" },
  { id: "contenido", texto: "Contenido", entrada: "mesa" },
];

export default function App() {
  const s = useSesion();
  const jwt = s.sesion?.access_token ?? null;
  const { tema, alternar } = useTema();

  const [rol, setRol] = useState<Rol>("direccion");
  const [verMasManual, setVerMas] = useState(false);
  const [seccion, setSeccion] = useState<Seccion>(() => {
    const value = window.location.hash.slice(1);
    return SECCIONES.some(s=>s.id===value) ? value as Seccion : "resumen";
  });
  // "Atras" del navegador cambia el hash sin pasar por elegir(): tambien pregunta (NCE-060).
  const seccionActual = useRef(seccion);
  seccionActual.current = seccion;
  useEffect(() => {
    const navegar = () => {
      const id = window.location.hash.slice(1);
      if (!SECCIONES.some((s) => s.id === id) || id === seccionActual.current) return;
      if (!puedeSalir()) { window.history.replaceState(null, "", `#${seccionActual.current}`); return; }
      setSeccion(id as Seccion);
    };
    window.addEventListener('hashchange',navegar);return ()=>window.removeEventListener('hashchange',navegar);
  }, []);
  const { yo, error: errorYo, recargar: recargarYo } = useYo(jwt);
  // Arranque sin cascada: con la sesion en la mano, el codigo y los datos de la seccion
  // pedida salen junto con /api/yo, no despues. El servidor valida permisos igual, y nada
  // se pinta hasta saber quien es. Solo una vez por usuario: despues manda useApi.
  const usuario = s.sesion?.user.id ?? null;
  const adelantado = useRef<string | null>(null);
  useEffect(() => {
    if (!jwt || !usuario || adelantado.current === usuario) return;
    adelantado.current = usuario;
    const id = seccionActual.current;
    precargarVista(id);
    const rutas = [...(DEL_ALUMNO.includes(id) && id !== "instagram" ? [`/api/analisis?seccion=${id}`] : []), "/api/cabecera"];
    for (const ruta of rutas) visitar(claveDe(jwt, ruta), ruta, jwt);
  }, [jwt, usuario]);
  const esAlumno = yo?.tipo === "alumno";
  const conectado = !!yo?.instagram && ["activa", "vencida", "error"].includes(yo.instagram.estado);
  // Alumnos y Ventas son solo de admin: el resto del equipo ni ve la entrada. El servidor
  // responde 403 a Ventas para otro rol, y mostrarla terminaba en un error con "Reintentar".
  const permitida = (id: Seccion) => (esAlumno ? DEL_ALUMNO.includes(id) : id !== "instagram" && ((id !== "alumnos" && id !== "negocio") || yo?.rol === "admin"));
  // Un alumno sin Instagram conectado no tiene datos que mostrar: va directo a conectar.
  const vista: Seccion = esAlumno
    ? (!conectado ? "instagram" : permitida(seccion) ? seccion : "resumen")
    : permitida(seccion) ? seccion : "resumen";
  // Estas vistas no leen /api/analisis: cada una trae lo suyo.
  const sinAnalisis = vista === "instagram" || vista === "alumnos" || vista === "mesa";
  const ruta = `/api/analisis?seccion=${vista}`;
  const estado = useApi<Analisis>(ruta, yo && !sinAnalisis ? jwt : null);
  // Una direccion que esta persona no puede ver (#negocio con rol de lectura) mostraba el
  // Dashboard con la direccion de otra seccion. El alumno sin conectar conserva la que pidio:
  // la pantalla la nombra, y se abre al conectar.
  const noPermitida = !!yo && !permitida(seccion);
  useEffect(() => {
    if (!noPermitida) return;
    // eval-ok: ui-salida-protegida solo iguala el estado y la direccion a la vista que ya esta en pantalla: no desmonta nada
    setSeccion(vista);
    window.history.replaceState(null, "", `#${vista}`);
  }, [noPermitida, vista]);
  // "Volver a cargar" vale para todo lo que esta en pantalla: el analisis de la seccion, lo que
  // la vista pide aparte (el catalogo, las ventas del Dashboard) y las que traen lo suyo solas.
  const recargaVista = useRef<(() => Promise<void>) | null>(null);
  const [recargandoVista, setRecargandoVista] = useState(false);
  const recargarAnalisis = estado.recargar;
  const recargarTodo = useCallback(() => {
    recargarAnalisis();
    if (jwt) revalidar(jwt, (r) => r !== ruta && r !== "/api/cabecera"); // la barra ya pide la cabecera
    if (!recargaVista.current) return;
    setRecargandoVista(true);
    void recargaVista.current().finally(() => setRecargandoVista(false));
  }, [recargarAnalisis, jwt, ruta]);
  // Ventas del Dashboard (admin): no espera a que se dibuje el Dashboard para pedirse.
  const conVentas = yo?.rol === "admin" && vista === "resumen";
  useEffect(() => {
    if (!jwt || !conVentas) return;
    const deVentas = "/api/analisis?seccion=negocio";
    visitar(claveDe(jwt, deVentas), deVentas, jwt);
  }, [jwt, conVentas]);
  useFrescura(jwt, !!yo && (!esAlumno || conectado));
  // En celular el menu es una tira que se desplaza de lado: al cambiar de vista (tambien con
  // "Atras" o con el punto de vista) la seccion activa tiene que quedar a la vista. Tambien
  // al aparecer el menu, que llega despues de la primera pintura: espera a saber quien es.
  const hayMenu = !!yo;
  useEffect(() => {
    document.querySelector('nav.lateral button[aria-current="true"]')?.scrollIntoView({ inline: "center", block: "nearest" });
  }, [vista, hayMenu]);
  // Con la primera pantalla lista, se baja el codigo de las otras: cambiar de pestaña no espera.
  const lista = !!yo && !estado.cargando;
  useEffect(() => {
    if (!lista) return;
    const t = window.setTimeout(() => { for (const x of SECCIONES) if (permitida(x.id)) precargarVista(x.id); }, 1500);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lista, yo?.tipo, yo?.rol]);
  const elegir = (id: Seccion, yaConfirmado = false) => { if (!yaConfirmado && id !== seccion && !puedeSalir()) return; setSeccion(id); window.history.replaceState(null,"",`#${id}`); window.scrollTo({ top: 0 }); };

  // Puerta de entrada. `cargando` sin sesion es el arranque: preguntarle a
  // Supabase si ya hay una. Sin esta espera, el login parpadea en cada recarga.
  if (s.cargando && !s.sesion) {
    return <div className="login"><div className="esq" style={{ width: 360, height: 300 }} /></div>;
  }
  if (!s.sesion) return <Login s={s} />;
  if (window.location.pathname === "/conectar/instagram") {
    // eval-ok: ui-salida-protegida pantalla de regreso de Instagram: todavia no hay ninguna vista montada que pueda perder algo
    return <RegresoInstagram jwt={jwt} alTerminar={() => { window.history.replaceState(null, "", "/#instagram"); setSeccion("instagram"); recargarYo(); }} />;
  }
  if (errorYo) {
    // eval-ok: ui-salida-protegida pantalla de error: reemplaza a toda la app, ninguna vista con codigos esta montada
    return <div className="login"><div className="card login-caja" data-tipo="error"><p>{errorYo}</p><button className="btn" onClick={recargarYo}>Reintentar</button><button className="btn" onClick={() => void s.salir()}>Salir</button></div></div>;
  }
  if (!yo) return <div className="login"><div className="esq" style={{ width: 360, height: 300 }} /></div>;

  const actual = SECCIONES.find((x) => x.id === vista)!;
  // Si estas dentro de una herramienta, su grupo queda abierto.
  const verMas = verMasManual || HERRAMIENTAS.includes(vista);
  const boton = (id: Seccion) => {
    const x = SECCIONES.find((y) => y.id === id)!;
    return (
      <button key={id} aria-current={vista === id} onClick={() => elegir(id)}>
        <Icono nombre={x.icono} size={17} />
        {x.texto}
      </button>
    );
  };
  const ig = yo.instagram;
  const reconectar = esAlumno && ig && (ig.estado === "vencida" || ig.estado === "error");
  // La seccion que el alumno pidio pero todavia no puede ver (sin Instagram conectado).
  const pedidaSinConexion = esAlumno && !conectado && seccion !== "instagram" && permitida(seccion)
    ? SECCIONES.find((x) => x.id === seccion) ?? null : null;

  return (
    <div className="app" key={s.sesion.user.id}>
      <nav className="lateral" aria-label="Secciones">
        <div className="marca">
          <div className="marca-punto">P</div>
          <div>
            <div className="marca-txt">Prime Club</div>
            <div className="marca-sub">{esAlumno ? "Tu panel" : "Panel de Leo"}</div>
          </div>
        </div>

        <div className="nav">
          <div className="nav-grupo">{PRINCIPAL.filter(permitida).map(boton)}</div>
        </div>

        <div className="nav nav-abajo">
          {HERRAMIENTAS.some(permitida) ? (
            <div className="nav-grupo">
              <button className="nav-mas" aria-expanded={verMas} onClick={() => setVerMas((v) => !v)}>
                <Icono nombre="herramientas" size={17} />
                Más herramientas
                <span className="nav-flecha"><Icono nombre="chevron" size={14} /></span>
              </button>
              {verMas ? <div className="nav-sub">{HERRAMIENTAS.filter(permitida).map(boton)}</div> : null}
            </div>
          ) : null}
          <div className="nav-grupo">{AJUSTES.filter(permitida).map(boton)}</div>
        </div>

        <div className="rol">
          {!esAlumno ? (
            <div className="rol-ops" role="group" aria-label="Punto de vista">
              {ROLES.map((r) => (
                <button key={r.id} aria-pressed={rol === r.id} onClick={() => { if (r.entrada !== seccion && !puedeSalir()) return; setRol(r.id); elegir(r.entrada, true); }}>
                  {r.texto}
                </button>
              ))}
            </div>
          ) : null}
          <div className="usuario-pie">
            <span title={s.sesion.user.email ?? ""}>{s.sesion.user.email}</span>
            <button className="salir" onClick={() => { if (puedeSalir()) void s.salir(); }}>
              <Icono nombre="salir" size={15} /> Salir
            </button>
          </div>
        </div>
      </nav>

      <main className="principal">
        <BarraSuperior
          jwt={jwt}
          activa={!esAlumno || conectado}
          etiqueta={esAlumno ? "Alumno" : yo.rol === "admin" ? "Equipo" : "Lectura"}
          tema={tema}
          alternarTema={alternar}
          recargar={vista === "instagram" ? recargarYo : recargarTodo}
          cargando={estado.cargando || recargandoVista}
        />

        {reconectar ? (
          <div className="aviso-global" role="alert">
            <Icono nombre="aviso" size={16} />
            <span>{ig?.error ?? "Tu cuenta de Instagram necesita volver a conectarse."} Mientras tanto tus datos no se actualizan.</span>
            <button className="btn" onClick={() => elegir("instagram")}>Reconectar</button>
          </div>
        ) : null}

        <header className="cabecera">
          <div>
            <h1>{actual.texto}</h1>
            <p>{actual.pregunta}</p>
          </div>
          {/* Cada vista puede poner aca sus controles (p. ej. el periodo del Dashboard). */}
          <div className="cabecera-acciones" id="cabecera-acciones" />
        </header>

        {/* Alumno sin Instagram que toca otra seccion: la vista sigue siendo "Mi Instagram",
            pero dice que pidio y que le falta, en vez de no hacer nada. La region queda
            montada siempre para que el lector la anuncie (NCE-063). */}
        {esAlumno && !conectado ? (
          <p role="status" className={pedidaSinConexion ? "aviso-global aviso-seccion" : "sr-only"}>
            {pedidaSinConexion ? `Para ver ${pedidaSinConexion.texto.toLowerCase() === "dashboard" ? "tu Dashboard" : `«${pedidaSinConexion.texto}»`} primero conecta tu cuenta de Instagram.` : ""}
          </p>
        ) : null}
        {vista === "instagram" ? <ConectarInstagram yo={yo} jwt={jwt} recargar={recargarYo} /> : vista === "alumnos" ? (
          <Suspense fallback={<EsqueletoGrilla />}><Alumnos jwt={jwt} recarga={recargaVista} /></Suspense>
        ) : vista === "mesa" ? (
          <Suspense fallback={<EsqueletoGrilla />}><Mesa key={s.sesion?.user.id} jwt={jwt} recarga={recargaVista} /></Suspense>
        ) : (
        <Suspense fallback={<EsqueletoGrilla />}><Vista estado={estado} esqueleto={vista === "piezas" ? <EsqueletoGrilla /> : undefined}>
          {(d) => {
            switch (vista) {
              case "resumen":
                return <Resumen d={d} equipo={!esAlumno} jwt={jwt} admin={!esAlumno && yo.rol === "admin"} />;
              case "calendario":
                return <Calendario d={d} />;
              case "piezas":
                return <Piezas d={d} rol={rol} jwt={jwt} />;
              case "palabra-clave":
                return <PalabraClave d={d} />;
              case "historias":
                return <Historias d={d} />;
              case "competencia":
                return <Competencia key={s.sesion?.user.id} d={d} jwt={jwt} recargar={estado.recargar} editable={yo.rol !== "lectura"} conIdeas={!esAlumno} />;
              case "audiencia":
                return <Audiencia d={d} />;
              case "anuncios":
                return <Anuncios d={d} />;
              case "negocio":
                return <Negocio key={s.sesion?.user.id} d={d} jwt={jwt} comprobado={estado.actualizado} recargar={estado.recargar} />;
            }
          }}
        </Vista></Suspense>
        )}
      </main>
    </div>
  );
}

import { Fragment, useCallback, useEffect, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import { Badge, Base, NADA, haceCuanto } from "../components/ui";
import { Icono } from "../components/icons";
import { TIEMPOS } from "../lib/tiempos";
import { bloquearSalida } from "../lib/salida";
import { aplicar, filtrar, opciones, situacion, type Accion, type Invitacion } from "../lib/alumnos";

/** Lo que se confirma en linea en una fila de la tabla. */
const ACCIONES: Record<Accion, { pregunta: (quien: string) => string; detalle: string; si: string; haciendo: string; hecho: (quien: string) => string }> = {
  revocar: {
    pregunta: (q) => `¿Revocar el código de ${q}?`, detalle: "El código deja de servir. Si lo necesita, puedes crearle otro.",
    si: "Sí, revocar", haciendo: "Revocando…", hecho: (q) => `Código de ${q} revocado`,
  },
  quitar: {
    pregunta: (q) => `¿Quitarle el acceso a ${q}?`,
    detalle: "No podrá entrar al panel, se desconecta su Instagram y se pausa su Espía. Sus datos quedan guardados y puedes devolverle el acceso cuando quieras.",
    si: "Sí, quitar acceso", haciendo: "Quitando…", hecho: (q) => `${q} ya no tiene acceso`,
  },
  devolver: {
    pregunta: (q) => `¿Devolverle el acceso a ${q}?`,
    detalle: "Podrá entrar con su mismo correo y clave. Tendrá que volver a conectar su Instagram y a agregar sus cuentas en Espía.",
    si: "Sí, devolver acceso", haciendo: "Devolviendo…", hecho: (q) => `${q} tiene acceso de nuevo`,
  },
};

/** Un codigo recien creado. Es lo unico que existe en claro, y solo en esta pantalla. */
interface Creada {
  nota: string;
  codigo: string;
  expira: string | null;
}

/** El mismo tope que el servidor y la base (migracion 0021). */
const TOPE_LOTE = 50;
const LARGO_NOMBRE = 120;
const SEPARADOR = "\n\n— — —\n\n";

const Tenue = ({ children }: { children: ReactNode }) => <span style={{ color: "var(--texto-3)" }}>{children}</span>;

/** El ultimo paso del alumno: lo que falta para que vea su panel. */
function instagram(x: Invitacion) {
  if (!x.usado_en || !x.correo) return <Tenue>{NADA}</Tenue>;
  // Sin acceso, el estado de Instagram no es algo que el equipo tenga que resolver. El @ si
  // hace falta: hay que sacarlo de los testers de Meta.
  if (x.acceso_quitado_en) return <Tenue>{x.instagram_username ? `@${x.instagram_username} · ` : ""}desconectado</Tenue>;
  if (!x.instagram_estado) return <Tenue>sin conectar</Tenue>;
  const tono = x.instagram_estado === "activa" ? "bien" : x.instagram_estado === "vencida" || x.instagram_estado === "error" ? "mal" : undefined;
  const texto = { activa: "conectado", vencida: "vencido", error: "con error", pendiente: "pendiente", revocada: "desconectado" }[x.instagram_estado];
  return (
    <>
      @{x.instagram_username ?? "?"} <Badge tono={tono}>{texto}</Badge>
      {x.ultima_sincronizacion
        ? <small className="dash-sub">sincronizado {haceCuanto(x.ultima_sincronizacion)}</small>
        // Vencido o desconectado no se sincroniza: "esperando" seria prometer algo que no va a pasar.
        : x.instagram_estado === "activa" || x.instagram_estado === "pendiente" ? <small className="dash-sub">esperando la primera sincronización</small> : null}
      {/* El motivo a la vista: en un title no lo ve nadie en el celular. */}
      {x.instagram_error ? <small className="dash-sub" style={{ color: "var(--mal)" }}>{x.instagram_error}</small> : null}
    </>
  );
}

/** Si puede entrar, desde cuando, y lo que quedo a medias. */
function acceso(x: Invitacion) {
  const s = situacion(x);
  const usado = x.usado_en ? <small className="dash-sub">desde el {fecha(x.usado_en)}{x.sin_codigo ? " · cuenta creada sin código" : ""}</small> : null;
  switch (s) {
    case "pendiente": return <><Badge tono="oro">Código pendiente</Badge><small className="dash-sub">vence el {fecha(x.expira_en)}</small></>;
    case "vencido": return <><Badge tono="mal">Código vencido</Badge><small className="dash-sub">el {fecha(x.expira_en)}</small></>;
    case "revocado": return <Badge>Código revocado</Badge>;
    case "cuenta_borrada": return <><Badge>Cuenta borrada</Badge><small className="dash-sub">desde Supabase: ya no puede entrar</small></>;
    case "con_acceso": return <><Badge tono="bien">Con acceso</Badge>{usado}</>;
    case "devuelto_a_medias": return <><Badge tono="mal">Con acceso</Badge><small className="dash-sub" style={{ color: "var(--mal)" }}>no puede iniciar sesión</small></>;
    case "sin_acceso":
    case "quitado_a_medias": return (
      <>
        <Badge tono={s === "quitado_a_medias" ? "mal" : undefined}>Sin acceso desde el {fecha(x.acceso_quitado_en!)}</Badge>
        {s === "quitado_a_medias" ? <small className="dash-sub" style={{ color: "var(--mal)" }}>todavía puede iniciar sesión</small> : null}
      </>
    );
    default: { const nunca: never = s; return nunca; }
  }
}

const fecha = (iso: string) => new Date(iso).toLocaleDateString("es-CL", { day: "numeric", month: "short", year: "numeric" });

/** Una escritura cuya respuesta no llego pudo quedar guardada: se manda a revisar, no a reintentar (NCE-003). */
const SIN_RESPUESTA = {
  GET: "No pudimos conectar. Revisa tu internet e inténtalo de nuevo.",
  POST: "No llegó la respuesta y no sabemos si se crearon los códigos. Si en la tabla aparece un «Código pendiente» con ese nombre, revócalo antes de crear otro: ese código ya no se puede ver.",
  PATCH: "No llegó la respuesta y no sabemos si se aplicó el cambio. Revisa cómo quedó en la tabla antes de volver a intentarlo.",
  DELETE: "No llegó la respuesta y no sabemos si se revocó. Revisa cómo quedó en la tabla antes de volver a intentarlo.",
};

async function llamar(jwt: string | null, metodo: keyof typeof SIN_RESPUESTA, cuerpo?: object) {
  const control = new AbortController();
  const plazo = window.setTimeout(() => control.abort(), 40000);
  try {
    const r = await fetch("/api/invitaciones", {
      method: metodo,
      signal: control.signal,
      headers: { accept: "application/json", ...(cuerpo ? { "content-type": "application/json" } : {}), ...(jwt ? { authorization: `Bearer ${jwt}` } : {}) },
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    }).catch(() => null);
    // Sin JSON no contesto nuestro servidor (corte, o el 504 en HTML del hosting).
    const d = r ? await r.json().catch(() => null) : null;
    if (!r || !d) throw new Error(SIN_RESPUESTA[metodo]);
    if (!r.ok || d.error) throw new Error(d.error || "No se pudo completar la acción. Inténtalo de nuevo.");
    return d;
  } finally {
    window.clearTimeout(plazo);
  }
}

/** Se saluda con el primer nombre: "Hola Ana", no "Hola Ana Pérez Soto". */
/** "Ana Pérez" -> Ana; "Pérez, Ana" (formato de planilla) -> Ana. */
const primerNombre = (nota: string) => {
  const partes = nota.split(",");
  const nombre = partes.length === 2 && partes[1].trim() ? partes[1] : nota;
  return nombre.trim().split(/\s+/)[0]?.replace(/[,;.]+$/, "") || nota.trim();
};

// Tres pasos, en el orden en que el alumno los hace. El primero existe solo
// mientras la app de Meta este en modo desarrollo (testers de Instagram). El
// codigo va en su propia linea para copiarlo sin arrastrar texto.
function mensaje(x: Creada) {
  return (
    `Hola ${primerNombre(x.nota)}, te invito a probar el panel de Prime Club.\n\n` +
    `1. Acepta la invitación de evaluador de Prime Club desde instagram.com en el navegador (en la app del celular a veces no aparece): Configuración → Apps y sitios web → Invitaciones de evaluador.\n` +
    `2. Entra a ${window.location.origin}, elige "¿Eres alumno y tienes un código? Crea tu cuenta" y usa este código` +
    `${x.expira ? ` (vence el ${fecha(x.expira)})` : ""}. Sirve una sola vez:\n\n` +
    `${x.codigo}\n\n` +
    `3. En "Mi Instagram" conecta tu cuenta. Tiene que ser profesional (empresa o creador). ${TIEMPOS.primera}`
  );
}

/** Un nombre por linea; las lineas vacias no cuentan. Si pegan desde una
 *  planilla, cada linea trae columnas separadas por tabulador: vale la primera. */
const nombresDe = (texto: string) => texto.split(/\r?\n/).map((l) => l.split("\t")[0].trim()).filter(Boolean);

/** Nombres que aparecen mas de una vez (sin distinguir mayusculas). Se avisa, no
 *  se bloquea: dos alumnos pueden llamarse igual. */
function repetidos(nombres: string[]) {
  const cuenta = new Map<string, { nombre: string; n: number }>();
  for (const n of nombres) {
    const k = n.toLocaleLowerCase("es");
    const c = cuenta.get(k);
    if (c) c.n++;
    else cuenta.set(k, { nombre: n, n: 1 });
  }
  return [...cuenta.values()].filter((c) => c.n > 1);
}

const plural = (n: number, uno: string, varios: string) => (n === 1 ? uno : varios);

/** Invitar alumnos: un codigo de un solo uso por persona, de a uno o por lista.
 *  El codigo se ve una vez, al crearlo; en la base queda solo su hash. */
export function Alumnos({ jwt, recarga }: {
  jwt: string | null;
  /** Lo que hace "Volver a cargar" de la barra superior mientras esta vista esta abierta. */
  recarga?: MutableRefObject<(() => Promise<void>) | null>;
}) {
  const [filas, setFilas] = useState<Invitacion[] | null>(null);
  const [varios, setVarios] = useState(false);
  const [nota, setNota] = useState("");
  const [lista, setLista] = useState("");
  const [nuevos, setNuevos] = useState<Creada[] | null>(null);
  /** Codigos cuyo mensaje (o la lista) ya se copio. No se desmarca: copiado es copiado. */
  const [copiados, setCopiados] = useState<Set<string>>(() => new Set());
  const [confirmarCierre, setConfirmarCierre] = useState(false);
  const [errorCopia, setErrorCopia] = useState<string | null>(null);
  /** Lo que escucha el lector de pantalla. La region esta siempre montada. */
  const [anuncio, setAnuncio] = useState("");
  // Vaciar y reescribir: si el texto nuevo es igual al anterior, React no toca el DOM
  // y el lector de pantalla no anuncia nada (NCE-063).
  const anunciar = (texto: string) => {
    setAnuncio("");
    window.requestAnimationFrame(() => setAnuncio(texto));
  };
  const enfocar = (id: string) => window.requestAnimationFrame(() => document.getElementById(id)?.focus());
  const [verMensajes, setVerMensajes] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** No se pudo traer la lista: o no hay tabla, o la que se ve puede estar vieja. */
  const [errorLista, setErrorLista] = useState<string | null>(null);
  const [recargando, setRecargando] = useState(false);
  /** Lo que fallo al revocar, quitar o devolver. Va junto a la fila: con muchos alumnos, un aviso arriba no se ve. */
  const [errorFila, setErrorFila] = useState<{ id: string; texto: string } | null>(null);
  /** Fila con una confirmacion abierta (revocar, quitar o devolver), y la que se esta procesando. */
  const [confirmando, setConfirmando] = useState<{ id: string; accion: Accion } | null>(null);
  const [procesandoId, setProcesandoId] = useState<string | null>(null);
  const [busqueda, setBusqueda] = useState("");
  const [ocultarSinAcceso, setOcultarSinAcceso] = useState(false);
  const tarjeta = useRef<HTMLDivElement>(null);
  const formulario = useRef<HTMLFormElement>(null);
  const devolverFoco = useRef(false);

  const cargar = useCallback(async () => {
    try {
      const d = await llamar(jwt, "GET");
      setFilas(d.filas as Invitacion[]);
      setErrorLista(null);
    } catch (e) {
      setErrorLista(e instanceof Error ? e.message : "No se pudo cargar la lista. Inténtalo de nuevo.");
    }
  }, [jwt]);
  useEffect(() => { void cargar(); }, [cargar]);
  useEffect(() => {
    if (!recarga) return;
    recarga.current = cargar;
    return () => { recarga.current = null; };
  }, [recarga, cargar]);

  const pendientes = nuevos ? nuevos.filter((x) => !copiados.has(x.codigo)).length : 0;

  // Al crear, el foco va a la tarjeta con los codigos; al cerrarla, vuelve al campo.
  useEffect(() => {
    if (nuevos?.length) tarjeta.current?.focus();
    else if (devolverFoco.current) {
      devolverFoco.current = false;
      formulario.current?.querySelector<HTMLElement>("input, textarea")?.focus();
    }
  }, [nuevos]);

  // Un codigo sin copiar se pierde al cerrar la pestaña: el navegador pregunta antes.
  useEffect(() => {
    if (!pendientes) return;
    const avisar = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", avisar);
    // Cambiar de seccion dentro de la app tambien desmonta esta vista y los pierde.
    bloquearSalida(`Hay ${pendientes} ${pendientes === 1 ? "código sin copiar" : "códigos sin copiar"} y no se pueden volver a ver. ¿Salir igual?`);
    return () => {
      window.removeEventListener("beforeunload", avisar);
      bloquearSalida(null);
    };
  }, [pendientes]);

  const nombres = nombresDe(lista);
  const sobran = nombres.length > TOPE_LOTE;
  const largo = nombres.find((n) => n.length > LARGO_NOMBRE);
  const dobles = repetidos(nombres);
  const invalida = Boolean(sobran || largo);
  // Mientras haya codigos sin copiar no se crean mas: taparian a los de arriba.
  const bloqueado = pendientes > 0;
  const listo = !bloqueado && (varios ? nombres.length > 0 && !invalida : Boolean(nota.trim()));

  const crear = async () => {
    setOcupado(true);
    setError(null);
    try {
      let creadas: Creada[];
      if (varios) {
        const d = await llamar(jwt, "POST", { notas: nombres });
        creadas = ((d.invitaciones ?? []) as { nota: string; codigo: string; expira_en: string | null }[])
          .map((x) => ({ nota: x.nota, codigo: x.codigo, expira: x.expira_en ?? null }));
        setLista("");
      } else {
        const d = await llamar(jwt, "POST", { nota: nota.trim() });
        creadas = [{ nota: nota.trim(), codigo: d.codigo, expira: d.expira_en ?? null }];
        setNota("");
      }
      setCopiados(new Set());
      setConfirmarCierre(false);
      setErrorCopia(null);
      setNuevos(creadas);
      setVerMensajes(false);
      anunciar(`${creadas.length} ${plural(creadas.length, "código creado", "códigos creados")}`);
      await cargar();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo crear el código.");
      // Si la respuesta se perdio, el lote pudo quedar guardado: la tabla lo dice.
      await cargar();
    } finally {
      setOcupado(false);
    }
  };

  const reintentarLista = async () => {
    setRecargando(true);
    await cargar();
    setRecargando(false);
    // El boton que tenia el foco desaparece si funciono.
    enfocar("alumnos-titulo");
  };

  const idAccion = (id: string, accion: Accion) => `${accion}-${id}`;
  /** El foco vuelve a la fila, a la primera accion que le quede; si ya no se ve, al titulo. */
  const enfocarFila = (id: string) => window.requestAnimationFrame(() => {
    const fila = document.getElementById(`alumno-${id}`);
    (fila?.querySelector<HTMLElement>("button") ?? document.getElementById("alumnos-titulo"))?.focus();
  });

  /** Revocar un codigo sin usar, o quitar / devolver el acceso de quien ya lo uso. */
  const confirmar = async (x: Invitacion, accion: Accion) => {
    setErrorFila(null);
    setProcesandoId(x.id);
    let aviso: string;
    try {
      if (accion === "revocar") await llamar(jwt, "DELETE", { id: x.id });
      else await llamar(jwt, "PATCH", { id: x.id, acceso: accion });
      aviso = ACCIONES[accion].hecho(x.nota);
      // El servidor ya lo confirmo: la fila cambia aunque recargar la lista falle.
      setFilas((fs) => fs?.map((f) => (f.id === x.id ? aplicar(f, accion) : f)) ?? fs);
    } catch (e) {
      aviso = e instanceof Error ? e.message : "No se pudo completar la acción. Inténtalo de nuevo.";
      setErrorFila({ id: x.id, texto: aviso });
    }
    // Tambien si fallo: pudo aplicarse la mitad (datos cortados, Auth no), y la tabla lo muestra.
    await cargar();
    setConfirmando(null);
    setProcesandoId(null);
    anunciar(aviso);
    enfocarFila(x.id);
  };
  const cancelar = (id: string, accion: Accion) => {
    setConfirmando(null);
    enfocar(idAccion(id, accion));
  };

  /** Copia y marca como copiados los codigos que van en ese texto. */
  const copiar = async (codigos: string[], texto: string, aviso: string) => {
    try {
      await navigator.clipboard.writeText(texto);
      setCopiados((c) => new Set([...c, ...codigos]));
      setErrorCopia(null);
      setConfirmarCierre(false);
      anunciar(aviso);
    } catch {
      setVerMensajes(true);
      setErrorCopia(
        nuevos && nuevos.length > 1
          ? "No se pudo copiar. Abre \"Ver todos los mensajes\" y cópialos a mano."
          : "No se pudo copiar. Selecciona el mensaje de arriba y cópialo a mano.",
      );
    }
  };

  const cerrar = () => {
    devolverFoco.current = true;
    setNuevos(null);
    setCopiados(new Set());
    setConfirmarCierre(false);
    setErrorCopia(null);
    setVerMensajes(false);
  };
  /** Copiar a mano desde el respaldo tambien cuenta: si no, el formulario queda bloqueado. */
  const copiadoAMano = () => {
    if (!nuevos) return;
    setCopiados(new Set(nuevos.map((x) => x.codigo)));
    setConfirmarCierre(false);
    anunciar("Copiado a mano");
  };

  /** "Listo" cierra si todo esta copiado; si no, pide confirmacion en linea. */
  const cierre = (
    <>
      {confirmarCierre ? (
        <>
          <span className="ig-confirmar">
            ¿Cerrar? Hay {pendientes} {plural(pendientes, "mensaje sin copiar y no se puede", "mensajes sin copiar y no se pueden")} volver a ver.
          </span>
          <button className="btn" onClick={cerrar}>Sí, cerrar</button>
          {/* El foco va a la opcion segura; al cancelar vuelve al boton que abrio la pregunta. */}
          <button className="btn" autoFocus onClick={() => { setConfirmarCierre(false); enfocar("cerrar-codigos"); }}>Seguir copiando</button>
        </>
      ) : (
        <button
          className="btn"
          id="cerrar-codigos"
          onClick={() => {
            if (!pendientes) return cerrar();
            setConfirmarCierre(true);
            anunciar(`¿Cerrar? Hay ${pendientes} ${plural(pendientes, "mensaje sin copiar", "mensajes sin copiar")}.`);
          }}
        >
          {pendientes ? "Cerrar sin copiar" : "Listo"}
        </button>
      )}
      {errorCopia ? <span className="login-ayuda" data-tono="mal" role="alert">{errorCopia}</span> : null}
    </>
  );

  const uno = nuevos?.length === 1 ? nuevos[0] : null;
  const ayudaLista = largo
    ? `"${largo.slice(0, 30)}…" es muy largo: máximo ${LARGO_NOMBRE} caracteres por nombre.`
    : sobran
      ? `Son ${nombres.length} nombres y se crean hasta ${TOPE_LOTE} por vez. Quita ${nombres.length - TOPE_LOTE} para llegar a ${TOPE_LOTE}.`
      : `${nombres.length} de ${TOPE_LOTE} por vez. Se crean todos juntos o ninguno.` +
        (dobles.length ? ` Ojo: ${dobles.slice(0, 3).map((d) => `${d.nombre} aparece ${d.n} veces`).join("; ")}${dobles.length > 3 ? "; y otros" : ""}.` : "");

  const sinAcceso = filas?.filter((x) => situacion(x) === "sin_acceso").length ?? 0;
  // Sin nadie que ocultar la casilla no se ve: no puede seguir filtrando a escondidas.
  const ocultando = ocultarSinAcceso && sinAcceso > 0;
  const visibles = filtrar(filas ?? [], busqueda, ocultando);

  return (
    <div className="lista" style={{ gap: "var(--e5)" }}>
      {/* Siempre montada: si aparece junto con el texto, algunos lectores no la leen. */}
      <p className="sr-only" aria-live="polite">{anuncio}</p>

      {uno ? (
        <div className="card invitacion-nueva" ref={tarjeta} tabIndex={-1} onCopy={copiadoAMano}>
          <span className="kpi-lbl">Código para {uno.nota} · solo se muestra ahora</span>
          <div className="invitacion-codigo num">{uno.codigo}</div>
          <p style={{ whiteSpace: "pre-line" }}>{mensaje(uno)}</p>
          <div className="metas-acciones">
            <button
              className="btn btn-primario"
              onClick={() => void copiar([uno.codigo], mensaje(uno), `Mensaje de ${uno.nota} copiado`)}
            >
              {copiados.has(uno.codigo) ? "Mensaje copiado ✓" : "Copiar mensaje para WhatsApp"}
            </button>
            {cierre}
          </div>
        </div>
      ) : nuevos?.length ? (
        <div className="card invitacion-nueva" ref={tarjeta} tabIndex={-1}>
          <span className="kpi-lbl">
            {nuevos.length} códigos creados · solo se muestran ahora · {nuevos.length - pendientes} de {nuevos.length} copiados
          </span>
          <p>
            Copia los mensajes antes de cerrar: después no hay forma de volver a ver un código. Si pierdes alguno,
            revócalo en la tabla de abajo y crea otro.
          </p>
          <div className="tabla-caja">
            <table>
              <thead>
                <tr>
                  <th>Alumno</th>
                  <th>Código</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {nuevos.map((x) => {
                  const hecho = copiados.has(x.codigo);
                  return (
                    <tr key={x.codigo}>
                      <td>{x.nota}</td>
                      <td className="num">{x.codigo}</td>
                      <td>
                        <button
                          className="btn"
                          aria-label={hecho ? `Mensaje de ${x.nota} copiado` : `Copiar mensaje de ${x.nota}`}
                          onClick={() => void copiar([x.codigo], mensaje(x), `Mensaje de ${x.nota} copiado`)}
                        >
                          {hecho ? "Copiado ✓" : "Copiar mensaje"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="metas-acciones">
            <button
              className="btn btn-primario"
              onClick={() => void copiar(nuevos.map((x) => x.codigo), nuevos.map((x) => `${x.nota}\t${x.codigo}`).join("\n"), "Lista copiada")}
            >
              Copiar lista (nombre y código)
            </button>
            <button
              className="btn"
              onClick={() => void copiar(nuevos.map((x) => x.codigo), nuevos.map(mensaje).join(SEPARADOR), `${nuevos.length} mensajes copiados`)}
            >
              Copiar todos los mensajes
            </button>
            {cierre}
          </div>
          {/* Respaldo si el portapapeles falla (permiso denegado, navegador viejo). */}
          <details className="comp-nota" open={verMensajes} onToggle={(e) => setVerMensajes(e.currentTarget.open)}>
            <summary>Ver todos los mensajes</summary>
            <textarea
              className="control invitar-lista"
              aria-label="Todos los mensajes, para copiarlos a mano"
              readOnly
              rows={10}
              value={nuevos.map(mensaje).join(SEPARADOR)}
              onFocus={(e) => e.currentTarget.select()}
              onCopy={copiadoAMano}
              style={{ marginTop: "var(--e2)" }}
            />
          </details>
        </div>
      ) : null}

      <form
        ref={formulario}
        className="card invitar"
        data-varios={varios || undefined}
        onSubmit={(ev) => { ev.preventDefault(); if (listo && !ocupado) void crear(); }}
      >
        {varios ? (
          <div className="login-campo" style={{ margin: 0 }}>
            <label htmlFor="invitar-lista"><span>Nombres de los alumnos, uno por línea</span></label>
            <textarea
              id="invitar-lista"
              className="control invitar-lista"
              value={lista}
              rows={6}
              disabled={bloqueado}
              aria-invalid={invalida || undefined}
              aria-describedby="invitar-lista-ayuda invitar-tester"
              onChange={(e) => setLista(e.target.value)}
              placeholder={"Ana Pérez\nBeto Soto\nCarolina Díaz"}
            />
            <small id="invitar-lista-ayuda" className="login-ayuda" data-tono={invalida ? "mal" : undefined}>{ayudaLista}</small>
          </div>
        ) : (
          <div className="login-campo" style={{ margin: 0 }}>
            <label htmlFor="invitar-nota"><span>Nombre del alumno (así lo saludamos)</span></label>
            <input
              id="invitar-nota"
              className="control"
              value={nota}
              maxLength={LARGO_NOMBRE}
              disabled={bloqueado}
              aria-describedby="invitar-tester"
              onChange={(e) => setNota(e.target.value)}
              placeholder="Ana"
            />
          </div>
        )}
        <div className="metas-acciones">
          <button className="btn btn-primario" type="submit" disabled={!listo || ocupado}>
            {ocupado
              ? "Creando…"
              : varios
                ? nombres.length > 1 ? `Crear ${nombres.length} códigos` : nombres.length === 1 ? "Crear 1 código" : "Crear códigos"
                : "Crear código"}
          </button>
          <button className="btn" type="button" disabled={ocupado || bloqueado} onClick={() => { setVarios((v) => !v); setError(null); }}>
            {varios ? "Invitar a uno" : "Invitar a varios"}
          </button>
        </div>
        {bloqueado ? (
          <p className="login-ayuda" data-tono="mal" style={{ flexBasis: "100%", margin: 0 }}>
            Copia o cierra los códigos de arriba antes de crear más.
          </p>
        ) : null}
        {/* Mientras la app de Meta este en modo desarrollo, sin esto el alumno no puede conectar. */}
        <p id="invitar-tester" className="login-ayuda" style={{ flexBasis: "100%", margin: 0 }}>
          Antes de enviar: agrega el @ de cada alumno como Instagram Tester en Meta (App roles → Roles).
        </p>
      </form>

      {error ? (
        <div className="login-error" role="alert">
          <Icono nombre="error" size={15} />
          <span>{error}</span>
        </div>
      ) : null}

      <section>
        <h2 className="sec-titulo" id="alumnos-titulo" tabIndex={-1}>Alumnos y códigos</h2>
        <p className="alumnos-ayuda">
          En la fila de cada alumno puedes quitarle el acceso al panel o devolvérselo. Los códigos sin usar se revocan.
        </p>
        {errorLista ? (
          <div className="login-error alumnos-error" role="alert">
            <Icono nombre="error" size={15} />
            <span>{errorLista}{filas ? " Lo que ves en la tabla puede no estar al día." : ""}</span>
            <button className="btn" disabled={recargando} onClick={() => void reintentarLista()}>
              {recargando ? "Cargando…" : filas ? "Actualizar la lista" : "Reintentar"}
            </button>
          </div>
        ) : null}
        {/* La fila del error puede haber salido de la vista (p. ej. si estan ocultos los sin acceso). */}
        {errorFila && !visibles.some((x) => x.id === errorFila.id) ? (
          <div className="login-error alumnos-error"><Icono nombre="error" size={15} /><span>{errorFila.texto}</span></div>
        ) : null}
        {filas?.length ? (
          <div className="alumnos-filtros">
            <div className="login-campo" style={{ margin: 0 }}>
              <label htmlFor="buscar-alumno"><span>Buscar alumno</span></label>
              <input
                id="buscar-alumno"
                className="control"
                type="search"
                value={busqueda}
                onChange={(e) => setBusqueda(e.target.value)}
                placeholder="Nombre, correo o @"
              />
            </div>
            {sinAcceso ? (
              <label className="alumnos-check">
                <input type="checkbox" checked={ocultarSinAcceso} onChange={(e) => setOcultarSinAcceso(e.target.checked)} />
                {sinAcceso === 1 ? "Ocultar al alumno sin acceso" : `Ocultar los ${sinAcceso} sin acceso`}
              </label>
            ) : null}
            <span className="alumnos-cuenta" role="status">
              {visibles.length === filas.length ? `${filas.length} en total` : `${visibles.length} de ${filas.length}`}
            </span>
          </div>
        ) : null}
        {filas === null && errorLista ? null : (
          <div className="tabla-caja">
            {/* Los roles van a mano: en el celular la tabla pasa a tarjetas (display: block) y sin ellos deja de ser tabla para el lector. */}
            <table className="tabla-alumnos" role="table" aria-labelledby="alumnos-titulo" aria-busy={filas === null}>
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader">Alumno</th>
                  <th role="columnheader">Acceso</th>
                  <th role="columnheader">Instagram</th>
                  <th role="columnheader">Acciones</th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {!visibles.length ? (
                  <tr role="row">
                    <td role="cell" colSpan={4} style={{ color: "var(--texto-3)" }}>
                      {filas === null ? "Cargando…"
                        : !filas.length ? "Todavía no hay alumnos. Crea un código arriba para invitar al primero."
                          : !busqueda.trim() ? "Todos tus alumnos están sin acceso. Desmarca la casilla para verlos."
                            : ocultando ? "Nadie coincide con la búsqueda entre quienes tienen acceso. Desmarca la casilla para buscar en todos."
                              : "Nadie coincide con la búsqueda. Prueba con otra parte del nombre, el correo o el @."}
                    </td>
                  </tr>
                ) : visibles.map((x) => {
                  const s = situacion(x);
                  const abierta = confirmando?.id === x.id ? confirmando.accion : null;
                  const a = abierta ? ACCIONES[abierta] : null;
                  const procesando = procesandoId === x.id;
                  return (
                    <Fragment key={x.id}>
                      <tr role="row" id={`alumno-${x.id}`} data-sin-acceso={s === "sin_acceso" || undefined} data-abierta={abierta || errorFila?.id === x.id ? true : undefined}>
                        <td role="cell">
                          <span className="alumnos-nombre">{x.nota}</span>
                          {x.correo ? <small className="dash-sub">{x.correo}</small> : null}
                        </td>
                        <td role="cell">{acceso(x)}</td>
                        <td role="cell">{instagram(x)}</td>
                        <td role="cell">
                          <div className="ig-acciones">
                            {opciones(s).map(({ accion, boton }) => (
                              <button
                                key={accion}
                                className="btn"
                                id={idAccion(x.id, accion)}
                                aria-label={`${boton}: ${x.nota}`}
                                aria-expanded={abierta === accion}
                                disabled={procesandoId !== null}
                                onClick={() => {
                                  if (abierta === accion) return cancelar(x.id, accion);
                                  setErrorFila(null);
                                  setConfirmando({ id: x.id, accion });
                                  anunciar(`${ACCIONES[accion].pregunta(x.nota)} ${ACCIONES[accion].detalle}`);
                                }}
                              >
                                {boton}
                              </button>
                            ))}
                          </div>
                        </td>
                      </tr>
                      {a && abierta ? (
                        <tr role="row" className="alumnos-confirmacion">
                          <td role="cell" colSpan={4}>
                            <div
                              role="group"
                              aria-label={a.pregunta(x.nota)}
                              onKeyDown={(e) => { if (e.key === "Escape" && !procesando) cancelar(x.id, abierta); }}
                            >
                              <p><strong>{a.pregunta(x.nota)}</strong> {a.detalle}</p>
                              <div className="ig-acciones">
                                <button className="btn" data-tono={abierta === "devolver" ? undefined : "mal"} disabled={procesando} onClick={() => void confirmar(x, abierta)}>
                                  {procesando ? a.haciendo : a.si}
                                </button>
                                {/* El foco va a la opcion segura; al cancelar vuelve al boton que abrio la pregunta. */}
                                <button key={abierta} className="btn" autoFocus disabled={procesando} onClick={() => cancelar(x.id, abierta)}>Cancelar</button>
                              </div>
                            </div>
                          </td>
                        </tr>
                      ) : errorFila?.id === x.id ? (
                        <tr role="row" className="alumnos-confirmacion">
                          <td role="cell" colSpan={4}>
                            <div className="login-error"><Icono nombre="error" size={15} /><span>{errorFila.texto}</span></div>
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Base>
        Cada código sirve para crear una sola cuenta y vence a los 14 días. Con la cuenta creada, el alumno conecta su
        Instagram y solo ve su propio contenido: nada del negocio de Leo ni de otros alumnos. Si un código se filtró,
        revócalo y crea otro. Cuando un alumno deja Prime Club, quítale el acceso: no puede volver a entrar, se borra su
        conexión con Instagram y sus datos quedan guardados por si vuelve. Quita también su @ de Instagram Testers en
        Meta para liberar el cupo.
      </Base>
    </div>
  );
}

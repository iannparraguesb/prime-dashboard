import { useCallback, useEffect, useRef, useState } from "react";
import { Badge, Base, NADA, haceCuanto } from "../components/ui";
import { Icono } from "../components/icons";
import { TIEMPOS } from "../lib/tiempos";
import { bloquearSalida } from "../lib/salida";

interface Invitacion {
  id: string;
  nota: string;
  creado_en: string;
  expira_en: string;
  usado_en: string | null;
  revocado_en: string | null;
  /** Con que correo se creo la cuenta (null si el codigo no se uso). */
  correo: string | null;
  instagram_username: string | null;
  instagram_estado: "pendiente" | "activa" | "vencida" | "revocada" | "error" | null;
  ultima_sincronizacion: string | null;
  instagram_error: string | null;
  /** Desde cuando el alumno no tiene acceso (migracion 0025). null = tiene acceso. */
  acceso_quitado_en: string | null;
}

/** Lo que se confirma en linea en una fila de la tabla. */
type Accion = "revocar" | "quitar" | "devolver";
const ACCIONES: Record<Accion, { boton: string; pregunta: string; si: string; haciendo: string; hecho: string }> = {
  revocar: {
    boton: "Revocar", si: "Sí, revocar", haciendo: "Revocando…", hecho: "revocado",
    pregunta: "¿Revocar? El código deja de servir.",
  },
  quitar: {
    boton: "Quitar acceso", si: "Sí, quitar acceso", haciendo: "Quitando…", hecho: "sin acceso",
    pregunta: "¿Quitar el acceso? No podrá entrar al panel, se desconecta su Instagram y se pausa su Espía. Sus datos quedan guardados.",
  },
  devolver: {
    boton: "Devolver acceso", si: "Sí, devolver", haciendo: "Devolviendo…", hecho: "con acceso de nuevo",
    pregunta: "¿Devolver el acceso? Podrá entrar otra vez y tendrá que volver a conectar su Instagram.",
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

/** El ultimo paso del alumno: lo que falta para que vea su panel. */
function instagram(x: Invitacion) {
  if (!x.usado_en) return <span style={{ color: "var(--texto-3)" }}>{NADA}</span>;
  // Sin acceso, el estado de Instagram no es algo que el equipo tenga que resolver.
  if (x.acceso_quitado_en) return <span style={{ color: "var(--texto-3)" }}>desconectado</span>;
  if (!x.instagram_estado) return <span style={{ color: "var(--texto-3)" }}>sin conectar</span>;
  const tono = x.instagram_estado === "activa" ? "bien" : x.instagram_estado === "vencida" || x.instagram_estado === "error" ? "mal" : undefined;
  const texto = { activa: "conectado", vencida: "vencido", error: "con error", pendiente: "pendiente", revocada: "desconectado" }[x.instagram_estado];
  return (
    <>
      @{x.instagram_username ?? "?"} <Badge tono={tono}>{texto}</Badge>
      {/* El motivo a la vista: en un title no lo ve nadie en el celular. */}
      {x.instagram_error ? <small className="dash-sub" style={{ display: "block", color: "var(--mal)" }}>{x.instagram_error}</small> : null}
    </>
  );
}

const fecha = (iso: string) => new Date(iso).toLocaleDateString("es-CL", { day: "numeric", month: "short", year: "numeric" });

async function llamar(jwt: string | null, metodo: "GET" | "POST" | "PATCH" | "DELETE", cuerpo?: object) {
  const r = await fetch("/api/invitaciones", {
    method: metodo,
    headers: { accept: "application/json", ...(cuerpo ? { "content-type": "application/json" } : {}), ...(jwt ? { authorization: `Bearer ${jwt}` } : {}) },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.error) throw new Error(d.error || "No se pudo completar la acción.");
  return d;
}

function estado(x: Invitacion): { t: string; tono?: "oro" | "bien" | "mal" } {
  if (x.acceso_quitado_en) return { t: "Sin acceso", tono: "mal" };
  if (x.usado_en) return { t: "Usado", tono: "bien" };
  if (x.revocado_en) return { t: "Revocado" };
  if (Date.parse(x.expira_en) < Date.now()) return { t: "Vencido", tono: "mal" };
  return { t: "Pendiente", tono: "oro" };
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
export function Alumnos({ jwt }: { jwt: string | null }) {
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
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudieron cargar las invitaciones.");
    }
  }, [jwt]);
  useEffect(() => { void cargar(); }, [cargar]);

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

  /** Revocar un codigo sin usar, o quitar / devolver el acceso de quien ya lo uso. */
  const confirmar = async (id: string, accion: Accion) => {
    setError(null);
    setProcesandoId(id);
    const nota = filas?.find((f) => f.id === id)?.nota ?? "este alumno";
    try {
      if (accion === "revocar") await llamar(jwt, "DELETE", { id });
      else await llamar(jwt, "PATCH", { id, acceso: accion });
      setConfirmando(null);
      await cargar();
      anunciar(accion === "revocar" ? `Código de ${nota} revocado` : `${nota}: ${ACCIONES[accion].hecho}`);
      enfocar("codigos-creados-titulo");
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo completar la acción.");
      // Si la mitad se aplico (datos cortados pero Auth fallo), la tabla lo muestra.
      await cargar();
    } finally {
      setProcesandoId(null);
    }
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

  const sinAcceso = filas ? filas.filter((x) => x.acceso_quitado_en).length : 0;
  const buscado = busqueda.trim().toLocaleLowerCase("es").replace(/^@/, "");
  const visibles = (filas ?? []).filter((x) =>
    (!ocultarSinAcceso || !x.acceso_quitado_en) &&
    (!buscado || [x.nota, x.correo, x.instagram_username].some((v) => v?.toLocaleLowerCase("es").includes(buscado))));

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
        <h2 className="sec-titulo" id="codigos-creados-titulo" tabIndex={-1}>Códigos creados</h2>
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
                Ocultar los {sinAcceso} sin acceso
              </label>
            ) : null}
          </div>
        ) : null}
        <div className="tabla-caja">
          <table>
            <thead>
              <tr>
                <th>Alumno</th>
                <th>Código</th>
                <th>Cuenta</th>
                <th>Instagram</th>
                <th>Datos</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {filas === null ? (
                <tr><td colSpan={6}>Cargando…</td></tr>
              ) : !filas.length ? (
                <tr><td colSpan={6} style={{ color: "var(--texto-3)" }}>Todavía no creaste ningún código.</td></tr>
              ) : !visibles.length ? (
                <tr><td colSpan={6} style={{ color: "var(--texto-3)" }}>Ningún alumno coincide con la búsqueda.</td></tr>
              ) : visibles.map((x) => {
                const e = estado(x);
                const procesando = procesandoId === x.id;
                // Pendiente: se revoca el codigo. Usado: se quita (o devuelve) el acceso de la cuenta.
                const accion: Accion | null = e.t === "Pendiente" ? "revocar" : x.acceso_quitado_en ? "devolver" : x.usado_en ? "quitar" : null;
                const a = accion ? ACCIONES[accion] : null;
                const abierta = confirmando?.id === x.id && confirmando.accion === accion;
                return (
                  <tr key={x.id} data-sin-acceso={x.acceso_quitado_en ? true : undefined}>
                    <td>{x.nota}</td>
                    <td>
                      <Badge tono={e.tono}>
                        {e.t}
                        {x.acceso_quitado_en ? ` desde el ${fecha(x.acceso_quitado_en)}` : x.usado_en ? ` el ${fecha(x.usado_en)}` : ""}
                      </Badge>
                      {e.t === "Pendiente" ? <small className="dash-sub"> vence {fecha(x.expira_en)}</small> : null}
                    </td>
                    <td>{x.correo ?? <span style={{ color: "var(--texto-3)" }}>{NADA}</span>}</td>
                    <td>{instagram(x)}</td>
                    <td>
                      {x.acceso_quitado_en
                        ? "sin sincronizar"
                        : x.ultima_sincronizacion
                          ? `sincronizado ${haceCuanto(x.ultima_sincronizacion)}`
                          : x.instagram_estado ? "esperando la primera sincronización" : NADA}
                    </td>
                    <td>
                      {!accion || !a ? null : abierta ? (
                        <div className="ig-acciones">
                          <span className="ig-confirmar">{a.pregunta}</span>
                          <button className="btn" disabled={procesando} onClick={() => void confirmar(x.id, accion)}>
                            {procesando ? a.haciendo : a.si}
                          </button>
                          {/* El foco va a la opcion segura; al cancelar vuelve al boton que abrio la pregunta. */}
                          <button className="btn" autoFocus disabled={procesando} onClick={() => { setConfirmando(null); enfocar(`accion-${x.id}`); }}>Cancelar</button>
                        </div>
                      ) : (
                        <button
                          className="btn"
                          id={`accion-${x.id}`}
                          aria-label={`${a.boton}: ${x.nota}`}
                          disabled={procesandoId !== null}
                          onClick={() => { setConfirmando({ id: x.id, accion }); anunciar(`${x.nota}. ${a.pregunta}`); }}
                        >
                          {a.boton}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <Base>
        Cada código sirve para crear una sola cuenta y vence a los 14 días. Con la cuenta creada, el alumno conecta su
        Instagram y solo ve su propio contenido: nada del negocio de Leo ni de otros alumnos. Si un código se filtró,
        revócalo y crea otro. Cuando un alumno deja Prime Club, quítale el acceso: no puede volver a entrar, se borra su
        conexión con Instagram y sus datos quedan guardados por si vuelve.
      </Base>
    </div>
  );
}

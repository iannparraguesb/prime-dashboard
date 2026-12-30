import { createContext, useContext, type ReactNode } from "react";
import { Icono, type NombreIcono } from "./icons";
import type { Estado } from "../hooks/useApi";
import { TIEMPOS } from "../lib/tiempos";

/* ==========================================================================
   Los tres estados, siempre. El ORDEN DE LAS PREGUNTAS importa y es lo que
   mas se equivoca:

     1. Hay error?            -> mostrarlo, con boton de reintentar
     2. Es la PRIMERA carga?  -> esqueleto con la forma del contenido
     3. Esta vacio?           -> instruccion exacta de como llenarlo
     4. Datos

   Si preguntas por `cargando` antes que por el error, un fallo durante un
   refresco se muestra como un esqueleto eterno.
   ========================================================================== */

export function Esqueleto({ filas = 3, alto = 84 }: { filas?: number; alto?: number }) {
  return (
    <div className="lista" aria-busy="true" aria-label="Cargando">
      {Array.from({ length: filas }, (_, i) => (
        <div key={i} className="esq" style={{ height: alto }} />
      ))}
    </div>
  );
}

export function EsqueletoGrilla({ n = 8 }: { n?: number }) {
  return (
    <div className="grilla" aria-busy="true" aria-label="Cargando piezas">
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="esq" style={{ aspectRatio: "3 / 5" }} />
      ))}
    </div>
  );
}

export function Error({
  mensaje,
  onReintentar,
  reintentando,
}: {
  mensaje: string;
  onReintentar?: () => void;
  reintentando?: boolean;
}) {
  return (
    <div className="card estado" data-tipo="error" role="alert">
      <div className="estado-icono">
        <Icono nombre="error" size={20} />
      </div>
      <h3>No se pudieron cargar los datos</h3>
      <p>{mensaje}</p>
      {onReintentar ? (
        <button className="btn" onClick={onReintentar} disabled={reintentando}>
          <Icono nombre="refrescar" size={14} />
          {reintentando ? "Reintentando…" : "Reintentar"}
        </button>
      ) : null}
    </div>
  );
}

/**
 * El vacio no es una excepcion: buena parte de los datos se llenan corriendo un
 * script a mano, asi que "todavia no hay datos" es un estado NORMAL. Por eso
 * siempre trae el comando exacto. Un vacio sin instruccion deja al usuario
 * adivinando.
 */
export function Vacio({
  titulo,
  detalle,
  comando,
  onReintentar,
  reintentando = false,
}: {
  titulo: string;
  detalle?: string;
  comando?: string;
  onReintentar?: () => void;
  reintentando?: boolean;
}) {
  return (
    <div className="card estado" data-tipo="vacio" role="status">
      <div className="estado-icono">
        <Icono nombre="vacio" size={20} />
      </div>
      <h3>{titulo}</h3>
      {detalle ? <p>{detalle}</p> : null}
      {comando ? (
        <>
          <p>Para cargarlos, corre esto desde la raíz del repo:</p>
          <code className="comando">{comando}</code>
        </>
      ) : null}
      {onReintentar ? (
        <button className="btn" onClick={onReintentar} disabled={reintentando} aria-busy={reintentando}>
          <Icono nombre="refrescar" size={14} />
          {reintentando ? "Comprobando…" : "Volver a comprobar"}
        </button>
      ) : null}
    </div>
  );
}

/** Un cero mudo no sirve: si una seccion sale vacia por una razon conocida, la
 *  pantalla explica por que y que hacer. */
export function SinDatosSeccion({ titulo, porque }: { titulo: string; porque: string }) {
  return (
    <div className="card estado">
      <div className="estado-icono">
        <Icono nombre="aviso" size={20} />
      </div>
      <h3>{titulo}</h3>
      <p>{porque}</p>
    </div>
  );
}

/** Primer ingreso de un alumno: la cuenta ya esta conectada pero la ingesta
 *  todavia no trajo nada. No es un error ni un vacio: es una espera. */
export function Sincronizando({ detalle }: { detalle?: string }) {
  return (
    <div className="card estado" data-tipo="sincronizando" role="status">
      <div className="estado-icono">
        <Icono nombre="refrescar" size={20} />
      </div>
      <h3>Sincronizando tu Instagram</h3>
      <p>Estamos trayendo tus publicaciones de Instagram por primera vez. {TIEMPOS.primera}</p>
      {detalle ? <p>{detalle}</p> : null}
      <p>{TIEMPOS.demora}</p>
    </div>
  );
}

/** Ya sincronizo y la cuenta no tiene publicaciones. No es una espera: decir
 *  "dentro de las proximas horas" seria falso para siempre (NCE-068). */
export function SinPublicaciones() {
  return (
    <div className="card estado" data-tipo="vacio" role="status">
      <div className="estado-icono">
        <Icono nombre="vacio" size={20} />
      </div>
      <h3>Todavía no hay publicaciones en tu cuenta</h3>
      <p>Tu Instagram ya está conectado, pero no encontramos publicaciones. Cuando publiques en tu feed (un reel, un carrusel o una foto), aparece acá después de la próxima sincronización.</p>
      <p>{TIEMPOS.conectado}</p>
    </div>
  );
}

/** Seccion que todavia no abre para este usuario. Dice que viene y que va a
 *  hacer, en vez de esconderla o mostrar un error de permisos. */
export function Pronto({ icono, titulo, texto }: { icono: NombreIcono; titulo: string; texto: string }) {
  return (
    <div className="card estado" data-tipo="pronto" role="status">
      <div className="estado-icono">
        <Icono nombre={icono} size={20} />
      </div>
      <h3>{titulo}</h3>
      <p>{texto}</p>
    </div>
  );
}

/** Hora de reloj de una comprobacion: "14:05". */
export const horaDe = (d: Date | null | undefined) => d?.toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** Una `Vista` de mas arriba ya dijo que no pudo actualizar: la de adentro no lo repite. */
const YaAvisado = createContext(false);

/**
 * El arbol de decision, en un solo lugar. Cada vista lo consume en vez de
 * reimplementarlo (y equivocar el orden).
 */
export function Vista<T extends object>({
  estado,
  esqueleto,
  children,
}: {
  estado: Estado<T>;
  esqueleto?: ReactNode;
  children: (datos: T) => ReactNode;
}) {
  const yaAvisado = useContext(YaAvisado);
  if (estado.error) {
    return <Error mensaje={estado.error} onReintentar={estado.recargar} reintentando={estado.cargando} />;
  }
  if (estado.primeraCarga && estado.cargando) {
    return <>{esqueleto ?? <Esqueleto />}</>;
  }
  if (estado.aviso) {
    return (
      <Vacio
        titulo={estado.aviso.error}
        detalle={estado.aviso.detalle}
        comando={estado.aviso.comando}
        onReintentar={estado.recargar}
        reintentando={estado.cargando}
      />
    );
  }
  if (!estado.datos) {
    return (
      <Vacio
        titulo="Sin datos"
        detalle="Todavía no hay información disponible. Vuelve a comprobarlo o contacta al equipo."
        onReintentar={estado.recargar}
      />
    );
  }
  // Un refresco de fondo que falla no borra lo visible, pero se dice. La region queda
  // montada siempre para que el lector de pantalla la anuncie (NCE-063).
  const hora = horaDe(estado.actualizado);
  const avisar = !!estado.fallaFondo && !yaAvisado;
  return (
    <YaAvisado.Provider value={yaAvisado || avisar}>
      <p role="status" className={avisar ? "aviso-global" : "sr-only"}>
        {avisar ? `No pudimos actualizar. ${hora ? `Estás viendo los datos de las ${hora}` : "Estás viendo los últimos datos que llegaron"}. Lo intentamos de nuevo solos en un momento; también puedes tocar «Volver a cargar» arriba.` : ""}
      </p>
      {children(estado.datos)}
    </YaAvisado.Provider>
  );
}

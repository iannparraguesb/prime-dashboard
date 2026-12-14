#!/usr/bin/env python3
"""
Sincroniza el Instagram de cada alumno conectado (Instagram API with Instagram Login).

Uso:
    python3 tools/ig_alumnos.py                # todas las conexiones activas
    python3 tools/ig_alumnos.py --piezas 100   # cuantas publicaciones recientes medir

Por cada conexion:
  1. Renueva el token si vence en menos de 20 dias (Meta exige que tenga 24 h).
  2. Trae cuenta, publicaciones recientes con insights, historias activas y audiencia.
  3. Escribe en las mismas tablas que Leo, con cuenta_id = instagram_user_id del
     alumno. RLS (migracion 0013) hace que cada alumno vea solo sus filas.
  4. Registra el resultado en instagram_conexion (ultima_sincronizacion o error
     publico legible). Un alumno que falla no frena a los demas.

Reutiliza la capa HTTP de ig_dump (reintentos, metricas no soportadas como
faltantes, nunca 0) apuntandola a graph.instagram.com con el token de cada uno.
Los tokens salen de Vault via RPC con service_role y nunca se imprimen.
"""
import argparse
import datetime as dt
import json
import os
import pathlib
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import ig_a_supabase as sb  # noqa: E402  (upsert, rest, guardar_miniatura, MAPA_METRICA, FORMATO)
import ig_dump as ig  # noqa: E402
import ig_historias  # noqa: E402  (filas_supabase)

VER = ig.ENV.get("IG_API_VERSION", "v23.0")
RENOVAR_SI_VENCE_EN = dt.timedelta(days=20)


def rpc(nombre, args=None):
    req = urllib.request.Request(
        f"{sb.SB}/rest/v1/rpc/{nombre}", data=json.dumps(args or {}).encode(), method="POST",
        headers={**sb.H, "Prefer": "return=representation"})
    with urllib.request.urlopen(req, timeout=60) as r:
        cuerpo = r.read()
        return json.loads(cuerpo) if cuerpo.strip() else None


def renovar(con):
    """Devuelve (token, expira_iso) nuevos o (None, None) si no toca."""
    ahora = dt.datetime.now(dt.timezone.utc)
    expira = dt.datetime.fromisoformat(con["token_expira_en"]) if con.get("token_expira_en") else ahora
    edad = ahora - dt.datetime.fromisoformat(con["token_actualizado_en"])
    if expira - ahora > RENOVAR_SI_VENCE_EN or edad < dt.timedelta(hours=24):
        return None, None
    q = urllib.parse.urlencode({"grant_type": "ig_refresh_token", "access_token": con["token"]})
    with urllib.request.urlopen(f"https://graph.instagram.com/refresh_access_token?{q}", timeout=60) as r:
        d = json.loads(r.read())
    return d["access_token"], (ahora + dt.timedelta(seconds=int(d.get("expires_in", 5_184_000)))).isoformat()


def filas_piezas(cid, piezas, fecha):
    ahora = dt.datetime.now(dt.timezone.utc).isoformat()
    pz, met = [], []
    for p in piezas:
        ts = p.get("timestamp")
        pz.append({
            "post_id": p["id"], "cuenta_id": cid, "permalink": p.get("permalink"),
            "publicado_en": ts, "fecha_publicacion": (ts or "")[:10] or None,
            "formato": sb.FORMATO.get(p.get("media_type"), "OTRO"), "formato_crudo": p.get("media_type"),
            "caption": p.get("caption"), "primera_linea": sb.primera_linea(p.get("caption")), "actualizado_en": ahora,
        })
        ins = p.get("insights") or {}
        m = {"post_id": p["id"], "fecha_snapshot": fecha, "fuente": "api",
             "metricas_faltantes": p.get("metricas_faltantes") or [], "tiempo_medio_visto_seg": None}
        for col in sb.MAPA_METRICA.values():
            m[col] = None
        for k, col in sb.MAPA_METRICA.items():
            if ins.get(k) is not None:
                m[col] = ins[k]
        if m["likes"] is None:
            m["likes"] = p.get("like_count")
        if m["comentarios"] is None:
            m["comentarios"] = p.get("comments_count")
        met.append(m)
    return pz, met


def sincronizar(con, limite, fecha):
    cid = con["instagram_user_id"]
    ig.BASE = f"https://graph.instagram.com/{VER}"
    ig.TOKEN = con["token"]
    nuevo_token, nueva_expira = renovar(con)
    if nuevo_token:
        ig.TOKEN = nuevo_token

    cuenta = ig.api(cid, fields="username,name,followers_count,media_count")
    with tempfile.TemporaryDirectory() as tmp:
        piezas = ig.traer_piezas(cid, limite, {}, pathlib.Path(tmp) / "ckpt.json")
    historias = (ig.traer_historias(cid) or {}).get("filas") or []
    # Sin timeframe, graph.instagram.com devuelve los desgloses vacios (v20+).
    audiencia = ig.traer_audiencia(cid, timeframe="this_month")

    # cuenta: sin es_propia, para no tocar el false que fijo la conexion.
    sb.upsert("cuenta", [{"id": cid, "username": cuenta.get("username"), "nombre": cuenta.get("name")}], "id")
    sb.upsert("cuenta_metrica", [{"cuenta_id": cid, "fecha_snapshot": fecha, "fuente": "api",
                                  "seguidores": cuenta.get("followers_count"), "publicaciones": cuenta.get("media_count")}],
              "cuenta_id,fecha_snapshot,fuente")
    pz, met = filas_piezas(cid, piezas, fecha)
    sb.upsert("pieza", pz, "post_id")
    sb.upsert("pieza_metrica", met, "post_id,fecha_snapshot,fuente")

    identidad, mh = ig_historias.filas_supabase(cid, historias, fecha)
    sb.upsert("historia", identidad, "historia_id")
    sb.upsert("historia_metrica", mh, "historia_id,fecha_snapshot")

    aud = [{"cuenta_id": cid, "fecha_snapshot": fecha, "corte": corte, "clave": str(k)[:200], "valor": int(v)}
           for corte, valores in audiencia.items() if corte in ("city", "country", "age", "gender") and isinstance(valores, dict)
           for k, v in valores.items() if v is not None]
    if aud:
        sb.upsert("audiencia_snapshot", aud, "cuenta_id,fecha_snapshot,corte,clave")
    # Un desglose vacio no siempre es "menos de 100 seguidores": que quede en el log lo que dijo Meta.
    for corte, motivo in (audiencia.get("errores") or {}).items():
        print(f"  ! {etiqueta(con)}: audiencia {corte} sin datos ({str(motivo)[:80]})", file=sys.stderr)
    if not aud and not audiencia.get("errores"):
        # Solo `data`: los enlaces de `paging` llevan el token del alumno.
        muestra = ig.api(f"{cid}/insights", metric="follower_demographics", period="lifetime",
                         metric_type="total_value", breakdown="country", timeframe="this_month")
        # Solo la forma de la respuesta, nunca los valores: el log es publico.
        print(f"  ! {etiqueta(con)}: Meta respondio la audiencia sin desglose "
              f"({len(muestra.get('data') or [])} series)", file=sys.stderr)

    # Miniaturas: las URLs de Instagram caducan; se copian al bucket las que falten.
    por_id = {p["id"]: p for p in piezas}
    # Las mas recientes primero: solo esas traen URL en esta pasada (100 la primera vez).
    faltan = sb.rest(f"pieza?select=post_id&cuenta_id=eq.{urllib.parse.quote(cid)}&thumb_path=is.null"
                     "&order=fecha_publicacion.desc.nullslast&limit=100")
    guardadas = 0
    for f in faltan or []:
        media = por_id.get(f["post_id"])
        campos = sb.guardar_miniatura(f["post_id"], media) if media else {}
        if campos.get("thumb_path"):
            sb.rest(f"pieza?post_id=eq.{urllib.parse.quote(f['post_id'])}", campos, "PATCH", "return=minimal")
            guardadas += 1

    rpc("registrar_sincronizacion", {"p_conexion": con["conexion_id"], "p_ok": True,
                                     "p_token": nuevo_token, "p_expira": nueva_expira})
    print(f"  {etiqueta(con)}: {len(pz)} publicaciones · {len(identidad)} historias · "
          f"{len(aud)} filas de audiencia · {guardadas} miniaturas{' · token renovado' if nuevo_token else ''}")


def etiqueta(con):
    """Como se nombra a un alumno en los logs. El repo es PUBLICO y los logs de
    GitHub Actions tambien: nada de @usuario, demografia ni cuerpos de respuesta.
    El prefijo del ID de conexion basta para buscarlo en Supabase."""
    return f"alumno {str(con.get('conexion_id') or '?')[:8]}"


REINTENTO = "No pudimos actualizar tus datos. Lo reintentamos en la próxima actualización."


def positivo(tipo):
    """argparse: rechaza 0 y negativos. `--maximo 0` procesaba a TODOS (0 es falso en
    Python) y `--maximo -1` reventaba en Postgres con "LIMIT must not be negative"."""
    def validar(texto):
        valor = tipo(texto)
        if valor <= 0:
            raise argparse.ArgumentTypeError(f"tiene que ser mayor que 0 (recibido: {texto})")
        return valor
    return validar


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--piezas", type=int, default=30)
    ap.add_argument("--maximo", type=positivo(int), default=None,
                    help="cuantos alumnos sincronizar en esta corrida (default: todos los pendientes). "
                         "Los que no entran quedan primeros en la siguiente corrida: el orden es "
                         "por quien lleva mas tiempo sin intentarse, no alfabetico ni por ID.")
    ap.add_argument("--presupuesto-min", type=positivo(float), default=15,
                    help="deja de EMPEZAR alumnos nuevos despues de este tiempo, para no chocar con "
                         "el timeout del job (20 min en sync-instagram.yml). Un alumno ya en curso "
                         "no se corta a la mitad; el siguiente queda para la proxima corrida, no perdido.")
    a = ap.parse_args()
    fecha = dt.date.today().isoformat()
    # p_limite solo viaja si se pide: la llamada sin argumentos funciona tambien
    # contra la funcion anterior a la migracion 0020 (que no tiene ese parametro).
    conexiones = rpc("conexiones_para_sincronizar", {"p_limite": a.maximo} if a.maximo is not None else {}) or []
    # El timeout de 20 min es de TODO el job, y los pasos de Leo corren antes. Si el
    # workflow exporta SYNC_INICIO_EPOCH, el presupuesto se cuenta desde ahi.
    inicio = float(os.environ.get("SYNC_INICIO_EPOCH") or time.time())
    plazo = inicio + a.presupuesto_min * 60
    marcar_intento = True
    print(f"{len(conexiones)} alumnos en cola" + (f" (--maximo {a.maximo})" if a.maximo is not None else ""))
    fallos = 0
    pendientes = 0
    for i, con in enumerate(conexiones):
        if time.time() > plazo:
            pendientes = len(conexiones) - i
            print(f"  presupuesto de {a.presupuesto_min} min agotado: {pendientes} alumnos quedan "
                  "para la proxima corrida (entran primero: son los que llevan mas tiempo esperando)")
            break
        if marcar_intento:
            # ANTES de sincronizar: si GitHub mata el job a mitad de este alumno, igual
            # queda al final de la cola y no bloquea a los demas (migracion 0020).
            try:
                rpc("marcar_intento_sincronizacion", {"p_conexion": con["conexion_id"]})
            except urllib.error.HTTPError as e:
                # Solo "la funcion no existe" (0020 sin aplicar) apaga la marca para el resto;
                # una falla pasajera omite la marca de este alumno y nada mas.
                if e.code == 404:
                    marcar_intento = False
                    print("  (sin marcar_intento_sincronizacion: falta aplicar la migracion 0020)", file=sys.stderr)
                else:
                    print(f"  ! {etiqueta(con)}: no se pudo marcar el intento (HTTP {e.code})", file=sys.stderr)
            except Exception as e:  # noqa: BLE001  red caida o timeout: se sigue igual
                print(f"  ! {etiqueta(con)}: no se pudo marcar el intento ({type(e).__name__})", file=sys.stderr)
        try:
            # La primera vez trae mas historia para que el panel no arranque vacio.
            primera = sb.contar(f"pieza?cuenta_id=eq.{urllib.parse.quote(con['instagram_user_id'])}") == 0
            sincronizar(con, 100 if primera else a.piezas, fecha)
        except ig.ApiError as e:
            fallos += 1
            publico = ("Tu conexión venció. Vuelve a conectar Instagram." if e.token_muerto
                       else REINTENTO)
            print(f"  ! {etiqueta(con)}: {publico} (code {e.code})", file=sys.stderr)
            try:
                rpc("registrar_sincronizacion", {"p_conexion": con["conexion_id"], "p_ok": False, "p_error": publico})
            except Exception:
                print(f"  ! {etiqueta(con)}: no se pudo registrar el fallo en Supabase", file=sys.stderr)
        except Exception as e:  # noqa: BLE001  un alumno no frena a los demas
            fallos += 1
            # Sin str(e): un error HTTP de Supabase o Meta puede traer datos del alumno.
            print(f"  ! {etiqueta(con)}: {type(e).__name__} {getattr(e, 'code', '')}".rstrip(), file=sys.stderr)
            try:
                rpc("registrar_sincronizacion", {"p_conexion": con["conexion_id"], "p_ok": False,
                                                 "p_error": REINTENTO})
            except Exception:
                print(f"  ! {etiqueta(con)}: no se pudo registrar el fallo en Supabase", file=sys.stderr)
        finally:
            ig.TOKEN = None
    if fallos:
        sys.exit(f"{fallos} de {len(conexiones) - pendientes} alumnos con error" +
                  (f" ({pendientes} sin intentar por presupuesto)" if pendientes else ""))


if __name__ == "__main__":
    main()

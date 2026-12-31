#!/usr/bin/env python3
"""
Carga el tablero de negocio a Supabase: lo que lee la pestaña "Negocio" de prime-dashboard.

Uso:
    python3 tools/finanzas_a_supabase.py                    # desde 2026-09-01 hasta ayer
    python3 tools/finanzas_a_supabase.py --desde 2026-10-01
    python3 tools/finanzas_a_supabase.py --solo ventas      # sheet + GHL, sin Meta: lo corre sync-ventas.yml
    python3 tools/finanzas_a_supabase.py --solo gasto       # Meta + dólar: lo corre sync-diario.yml

En GitHub cada tabla la escribe un solo workflow. Si el diario también cargara ventas, podría
leer el sheet antes que un aviso y guardarlo después, pisando lo nuevo con lo viejo.

Antes de correrlo:
    1. El sheet del setter (pestaña "Llamadas") tiene que seguir publicado para
       "cualquiera con el enlace": el script lo descarga solo. Si Google no responde,
       se conserva el registro ya cargado.
    2. La migración supabase/migrations/0011_negocio.sql de prime-dashboard tiene que estar aplicada.

Extrae con las mismas funciones que tools/finanzas_excel.py: el Excel y el panel leen idénticos números.
Escribe con SUPABASE_SERVICE_KEY (la única que puede escribir esas tablas). No guarda email ni teléfono.

Si GHL o el sheet fallan, lo ya cargado queda como estaba, la otra fuente se carga igual
y el script termina con error para que la corrida se vea en rojo. También termina con error
mientras el sheet tenga filas que no se entienden: lo demás se carga igual.
"""
import argparse
import datetime as dt
import hashlib
import json
import re
import sys
import urllib.error
import urllib.request

import finanzas_excel as fx

URL = fx.ENV["SUPABASE_URL"].rstrip("/") + "/rest/v1"
KEY = fx.ENV["SUPABASE_SERVICE_KEY"]


def rest(metodo, recurso, cuerpo=None, prefer=None):
    req = urllib.request.Request(
        f"{URL}/{recurso}",
        data=json.dumps(cuerpo, default=str).encode() if cuerpo is not None else None,
        method=metodo,
        headers={"apikey": KEY, "Authorization": f"Bearer {KEY}", "Content-Type": "application/json",
                 **({"Prefer": prefer} if prefer else {})},
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.status
    except urllib.error.HTTPError as e:
        cuerpo_err = e.read().decode()[:400]
        if "PGRST205" in cuerpo_err or "42P01" in cuerpo_err:
            sys.exit(f"Falta la tabla {recurso.split('?')[0]}: aplica prime-dashboard/supabase/migrations/0011_negocio.sql")
        raise RuntimeError(f"{metodo} {recurso.split('?')[0]}: HTTP {e.code}{fx.detalle_error(cuerpo_err)}") from None


def upsert(tabla, filas):
    for i in range(0, len(filas), 500):
        rest("POST", tabla, filas[i:i + 500], "resolution=merge-duplicates,return=minimal")
    print(f"  {tabla}: {len(filas)} filas")


def leer(tabla, consulta, orden="id"):
    """Todas las filas, de a 1.000 (el tope de PostgREST), ordenadas por su clave."""
    filas = []
    while True:
        req = urllib.request.Request(f"{URL}/{tabla}?{consulta}&order={orden}&limit=1000&offset={len(filas)}",
                                     headers={"apikey": KEY, "Authorization": f"Bearer {KEY}"})
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                lote = json.loads(r.read())
        except urllib.error.HTTPError as e:
            raise RuntimeError(f"GET {tabla}: HTTP {e.code}") from None
        filas += lote
        if len(lote) < 1000:
            return filas


def sincronizar(tabla, filtro, filas, conservar=None, columnas="id"):
    """Deja el tramo igual a `filas` sin vaciarlo nunca: primero inserta o actualiza,
    después borra solo lo que ya no está en la fuente. El panel puede leer en medio.
    `conservar(fila)` salva del borrado a una fila cargada; mira `columnas`."""
    if not filas:
        raise RuntimeError(f"{tabla}: la fuente vino vacía, no se borra nada")
    upsert(tabla, filas)
    vigentes = {f["id"] for f in filas}
    sobran = [x["id"] for x in leer(tabla, f"select={columnas}&{filtro}")
              if x["id"] not in vigentes and not (conservar and conservar(x))]
    for i in range(0, len(sobran), 100):
        rest("DELETE", f"{tabla}?id=in.({','.join(sobran[i:i + 100])})", prefer="return=minimal")


def nombre_clave(prospecto):
    return " ".join((prospecto or "").lower().split())


def puede_ser_ilegible(cargada):
    """True si esta llamada del panel podría ser una fila del sheet que hoy no se entiende: la misma
    persona o, si a la fila también le falta el nombre, el mismo resultado y monto. Un "TOTAL DIC"
    en la columna Fecha no es nadie, así que no protege a ninguna."""
    for f in fx.FILAS_ILEGIBLES:
        if f["prospecto"]:
            if nombre_clave(f["prospecto"]) == nombre_clave(cargada.get("prospecto")):
                return True
        elif f["resultado"] and f["resultado"] == cargada.get("resultado") and \
                float(f["monto"] or 0) == float(cargada.get("monto_usd") or 0):
            return True
    return False


def filas_setter(setter):
    """Filas de negocio_llamada con id estable: fecha + prospecto.

    Si el sheet repite a la misma persona el mismo día, la segunda fila lleva
    sufijo "#2": son dos llamadas, no una, y la base no acepta ids repetidos.
    """
    vistos = {}
    filas = []
    for s in setter:
        base = f"{s['fecha']}|{nombre_clave(s['prospecto'])}"
        vistos[base] = vistos.get(base, 0) + 1
        clave = base if vistos[base] == 1 else f"{base}#{vistos[base]}"
        filas.append({
            "id": hashlib.sha1(clave.encode()).hexdigest()[:16],
            "fecha": s["fecha"], "prospecto": s["prospecto"], "fuente": s["fuente"] or None,
            "detalle": s["detalle"] or None, "asistio": s["asistio"] or None, "nota": s["nota"],
            "resultado": s["resultado"] or None, "plan": s["plan"] or None, "monto_usd": s["monto"],
            "objecion": s["objecion"] or None, "seguimiento": s["seguimiento"] or None,
        })
    return filas


def cargar_setter(setter):
    """Reemplaza negocio_llamada por el sheet completo sin dejarla nunca vacía:
    primero inserta o actualiza, después borra solo las filas que ya no están."""
    filas = filas_setter(setter)
    if not filas:
        print("  el sheet vino sin llamadas: no se toca el registro ya cargado")
        return filas
    sincronizar("negocio_llamada", "id=not.is.null", filas, puede_ser_ilegible, "id,prospecto,resultado,monto_usd")
    cobertura("setter", min(s["fecha"] for s in setter), dt.date.today(),
              f"Sheet del setter ({fx.SHEET_SETTER}), descargado {dt.date.today()}. Antes del inicio = sin dato.")
    return filas


def cobertura(fuente, desde, hasta, nota):
    upsert("negocio_carga", [{"fuente": fuente, "cubre_desde": str(desde), "cubre_hasta": str(hasta),
                              "cargado_en": dt.datetime.now(dt.timezone.utc).isoformat(), "nota": nota}])


def cargar_agendas(crudo, etapas, desde):
    # Una lista vacía es una falla de GHL. Sincronizarla borraría todas las agendas del panel.
    if not crudo:
        raise RuntimeError("GHL no devolvió oportunidades")
    agendas = []
    for o in crudo:
        f = fx.fila_oportunidad(o, etapas)
        if f["creado"] < desde:
            continue
        agendas.append({"id": o["id"], "creado": f["creado"], "cambio_etapa": f["cambio_etapa"], "nombre": f["nombre"],
                        "fuente_ghl": f["fuente_ghl"], "origen": f["origen"], "utm_source": f["utm_source"],
                        "utm_medium": f["utm_medium"], "utm_campaign": f["utm_campaign"], "utm_content": f["utm_content"],
                        "pipeline": f["pipeline"], "etapa": f["etapa"], "estado": f["estado"], "valor": f["valor"]})
    sincronizar("negocio_agenda", f"creado=gte.{desde}", agendas)


def cargar_leads(contactos, desde):
    leads = []
    for c in contactos:
        at = c.get("attributionSource") or {}
        leads.append({"id": c["id"], "creado": c["dateAdded"][:10], "fuente": c.get("source"),
                      "origen": fx.origen(at.get("utmSource"), at.get("utmMedium"))})
    # Una lista vacía es una falla de GHL, no que se hayan borrado todos los contactos.
    if not leads:
        raise RuntimeError("GHL no devolvió contactos")
    sincronizar("negocio_lead", f"creado=gte.{desde}", leads)


def cargar_gasto(desde, hasta):
    print("Meta Ads…")
    meta = fx.meta_diario(desde, hasta)
    upsert("negocio_gasto_diario", [{
        "fecha": x["date_start"], "campana_id": x["campaign_id"], "campana": x["campaign_name"],
        "tipo": fx.tipo_campana(x["campaign_name"]), "moneda": "CLP", "gasto": float(x["spend"]),
        "impresiones": int(x.get("impressions", 0)), "clics": int(x.get("clicks", 0)),
        "conversaciones": int(fx.accion(x, "onsite_conversion.messaging_conversation_started_7d")),
        "conv_reales": int(fx.accion(x, "onsite_conversion.messaging_user_depth_5_message_send")),
        "registros": int(fx.accion(x, "complete_registration")),
    } for x in meta])
    cobertura("meta", desde, hasta, "Meta Marketing API, cuenta act_1059963115650620 (CLP, America/Santiago)")

    meses = sorted({x["date_start"][:7] for x in meta} | {desde[:7], hasta[:7]})
    # Si mindicador.cl no responde, queda el dolar ya cargado y se sigue: antes
    # esto cortaba la corrida y GHL (las ventas) no se cargaba.
    try:
        tc = fx.dolar_mensual(meses)
    except Exception as e:  # noqa: BLE001
        print(f"  ! Dólar sin actualizar ({type(e).__name__}). Se conserva el último cargado.", file=sys.stderr)
    else:
        upsert("negocio_dolar", [{"mes": f"{m}-01", "clp_por_usd": v, "dias": n,
                                  "fuente": f"Promedio dólar observado, mindicador.cl (Banco Central), consultado {dt.date.today()}"}
                                 for m, (v, n) in tc.items() if v])
        cobertura("dolar", f"{meses[0]}-01", hasta, "mindicador.cl/api/dolar")


def cargar_sheet():
    """El sheet es la fuente: se baja en cada corrida. False si no se pudo."""
    print("Setter…")
    if not fx.descargar_setter():
        print("  sin sheet: se conserva el registro ya cargado")
        return False
    return bool(cargar_setter(fx.leer_setter()))


def cargar_ghl(desde):
    """Oportunidades primero (son pocas) y contactos después (son miles): el cambio de etapa
    se ve en el panel sin esperar la lista completa de contactos."""
    print("GoHighLevel…")
    etapas = fx.ghl_etapas()
    cargar_agendas(fx.ghl_oportunidades(desde), etapas, desde)
    # GHL fecha en UTC: de noche en Chile, un contacto recién creado ya es de "mañana".
    cargar_leads(fx.ghl_contactos(desde, dt.datetime.now(dt.timezone.utc).date()), desde)
    cobertura("ghl", desde, dt.date.today(), f"GHL API v2, consultada {dt.date.today()}")
    return True


def cargar_ventas(desde):
    """Sheet y GHL. Una fuente caída no tapa a la otra (NCE-047). Devuelve cuántas fallaron."""
    fallas = 0
    for nombre, cargar in (("sheet", cargar_sheet), ("GHL", lambda: cargar_ghl(desde))):
        try:
            ok = cargar()
        except (RuntimeError, KeyError, ValueError, OSError) as e:
            codigo = re.search(r"HTTP \d+", str(e))  # nunca el mensaje: puede traer datos de una persona
            print(f"  ! {nombre} falló ({codigo.group() if codigo else type(e).__name__}). "
                  "El panel conserva lo anterior.", file=sys.stderr)
            ok = False
        fallas += not ok
        if ok and nombre == "GHL":
            # sync-ventas.yml no escribe en GHL si en esta corrida no se pudo leer entero.
            fx.salida_de_paso("ghl", "ok")
    return fallas


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--desde", default="2026-09-01")
    ap.add_argument("--hasta", default=str(dt.date.today() - dt.timedelta(days=1)), help="último día de gasto de Meta")
    ap.add_argument("--solo", choices=["ventas", "gasto"], help="carga solo una parte; sin esto carga todo")
    a = ap.parse_args()
    if a.solo != "ventas":
        cargar_gasto(a.desde, a.hasta)
    fallas = cargar_ventas(a.desde) if a.solo != "gasto" else 0
    print("Listo." if not fallas else f"Terminó con {fallas} fuente(s) sin actualizar.")
    ilegibles = len(fx.FILAS_ILEGIBLES)
    if ilegibles:
        # Rojo a propósito: esas llamadas no están en el panel, o están como eran antes.
        print(f"  ! {ilegibles} fila(s) del sheet sin una fecha que se entienda: corrígelas en la columna Fecha. "
              "Todo lo demás quedó al día.", file=sys.stderr)
    return 1 if fallas or ilegibles else 0


if __name__ == "__main__":
    sys.exit(main())

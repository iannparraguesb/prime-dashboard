#!/usr/bin/env python3
"""
Lleva el resultado de cada llamada del sheet del setter a GoHighLevel
(pipeline SALES - TEAM):

    Sheet          GHL                         Solo si en GHL está en
    Cerró          Cerrada                     cualquier etapa
    No asistió     No Asiste                   Agendada Closer
    Seguimiento    Seguimiento (Corto Plazo)   Agendada Closer o No Asiste
    No cerró       Perdida                     Agendada Closer o No Asiste

Las demás etapas (Seguimiento, Reserva, No Aplica, Falsa) son decisiones del
equipo y no se pisan. Fuera de una compra, la etapa solo cambia si la llamada
del sheet es igual o más reciente que el último cambio de etapa en GHL: si
alguien reagendó después, gana GHL.

Uso:
    python3 tools/setter_a_ghl.py            # solo muestra qué cambiaría
    python3 tools/setter_a_ghl.py --aplicar  # escribe en GHL

El sheet es la fuente de verdad de las ventas. Este script nunca adivina:
    - Cruza por nombre (sin tildes ni mayúsculas). Si no hay nombre idéntico,
      acepta un único candidato que contenga todas las palabras del otro, con
      al menos dos en común ("Daniel Zapata" = "Daniel Zapata Gomez").
    - Por persona manda su compra; si no compró, su llamada más reciente con
      resultado anotado.
    - Si alguien compró y no tiene oportunidad, pero hay un único contacto con
      ese nombre, se le crea la oportunidad ya en Cerrada. Para los otros
      resultados no se crea nada.
    - Más de un candidato, o ninguno: no toca nada y lo informa.
    - El monto solo se escribe si GHL lo tiene vacío o en cero.
    - El estado (open) no se cambia: es como el equipo lleva las Cerradas.
"""
import argparse
import datetime as dt
import re
import sys
import unicodedata
import urllib.parse
from collections import Counter

import finanzas_excel as fx

PIPELINE = "SALES - TEAM"
CERRADA = "Cerrada"
AGENDADA = "Agendada Closer (Por Tener)"
NO_ASISTE = "No Asiste"

# Resultado del sheet -> (etapa de GHL, etapas desde las que se puede mover; None = cualquiera)
MAPA = {
    "Cerró": (CERRADA, None),
    "No asistió": (NO_ASISTE, {AGENDADA}),
    "Seguimiento": ("Seguimiento (Corto Plazo)", {AGENDADA, NO_ASISTE}),
    "No cerró": ("Perdida", {AGENDADA, NO_ASISTE}),
}


def resultado(s):
    """Resultado normalizado de una fila: "No" en asistió pesa más que una celda vacía."""
    if s["resultado"] == "Cerró":
        return "Cerró"
    if s["asistio"] == "No" or s["resultado"] == "No asistió":
        return "No asistió"
    return s["resultado"] if s["resultado"] in MAPA else None


def por_persona(setter):
    """Una fila por persona: la compra si la hubo; si no, la llamada más reciente con resultado."""
    elegida = {}
    for s in sorted(setter, key=lambda x: x["fecha"]):
        r = resultado(s)
        if not r:
            continue
        k = norm(s["prospecto"])
        previa = elegida.get(k)
        if previa and resultado(previa) == "Cerró":
            continue
        elegida[k] = s
    return list(elegida.values())


def norm(t):
    # El sheet a veces trae la ñ rota como ";" ("Acu;a"): se lee como n.
    t = unicodedata.normalize("NFD", (t or "").replace(";", "n").lower())
    t = "".join(c for c in t if unicodedata.category(c) != "Mn")
    return " ".join(re.sub(r"[^a-z0-9 ]", " ", t).split())


def calza(a, b):
    """Nombre idéntico, o uno contiene todas las palabras del otro con al menos dos en común."""
    if a == b:
        return True
    x, y = set(a.split()), set(b.split())
    return len(x & y) >= 2 and (x <= y or y <= x)


def candidatos(nombre, claves):
    k = norm(nombre)
    if k in claves:
        return [k]
    return [c for c in claves if calza(k, c)]


def informar(estado, s, tipo, detalle):
    """Una línea por persona, solo al correrlo a mano. En Actions no se imprime nada aquí: fecha,
    resultado y monto identifican a alguien aunque falte el nombre, y el log es público (NCE-046)."""
    if not fx.en_publico():
        # eval-ok: logs-publicos-sin-datos-de-alumnos solo corre a mano: en Actions en_publico() es True
        print(f"  [{estado}] {s['fecha']} {s['prospecto']}: {detalle or tipo}")


def ghl(metodo, ruta, cuerpo=None):
    url = f"{fx.GHL_BASE}{ruta}"
    if metodo == "GET":
        return fx.http_json(url, fx.ghl_headers())
    import json
    import urllib.request
    req = urllib.request.Request(url, data=json.dumps(cuerpo).encode(), method=metodo,
                                 headers={"User-Agent": "prime-club-finanzas/1.0", "Content-Type": "application/json",
                                          **fx.ghl_headers()})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"{metodo} {ruta.split('?')[0]}: HTTP {e.code}{fx.detalle_error(e.read().decode())}") from None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--aplicar", action="store_true", help="escribe en GHL; sin esto solo muestra el plan")
    a = ap.parse_args()

    if not fx.descargar_setter() and not fx.SETTER_CSV.exists():
        print("Sin sheet del setter: no se toca GHL.")
        return 1
    personas = por_persona(fx.leer_setter())

    d = ghl("GET", f"/opportunities/pipelines?locationId={fx.ENV['GHL_LOCATION_ID']}")
    pipe = next(p for p in d["pipelines"] if p["name"] == PIPELINE)
    id_etapa = {st["name"]: st["id"] for st in pipe["stages"]}
    nombre_etapa = {v: k for k, v in id_etapa.items()}
    faltan = {e for e, _ in MAPA.values()} - set(id_etapa)
    if faltan:
        print(f"Faltan etapas en {PIPELINE}: {sorted(faltan)}. No se toca GHL.")
        return 1

    por_nombre = {}
    for o in fx.ghl_oportunidades("2000-01-01"):
        if o.get("pipelineId") != pipe["id"]:
            continue
        c = o.get("contact") or {}
        por_nombre.setdefault(norm(c.get("name") or o.get("name", "").split(" | ")[0]), []).append(o)

    cambios, sin_resolver = [], []
    al_dia = respetadas = sin_oportunidad = 0
    for s in personas:
        r = resultado(s)
        destino, desde = MAPA[r]
        monto = s["monto"] if r == "Cerró" else None
        claves = candidatos(s["prospecto"], por_nombre)
        opps = [o for k in claves for o in por_nombre[k]]
        if len(claves) > 1 or len({o["contact"]["id"] if o.get("contact") else o["id"] for o in opps}) > 1:
            sin_resolver.append((s, "varias personas posibles en GHL", None))
            continue
        if opps:
            ya = [o for o in opps if o["pipelineStageId"] == id_etapa[destino]]
            o = ya[0] if ya else (opps[0] if len(opps) == 1 else None)
            if o is None:
                sin_resolver.append((s, "varias oportunidades abiertas para la misma persona", None))
                continue
            actual = nombre_etapa.get(o["pipelineStageId"], "?")
            # Fuera de una compra, la oportunidad tiene que ser la agenda de esta
            # llamada: creada antes de ella y no más de 45 días antes. Así un
            # "Juan" del sheet nunca mueve a otro "Juan" de hace meses.
            creada = dt.date.fromisoformat(o["createdAt"][:10])
            if r != "Cerró" and not (s["fecha"] - dt.timedelta(days=45) <= creada <= s["fecha"] + dt.timedelta(days=1)):
                sin_resolver.append((s, "la oportunidad de GHL es de otra época", f"la oportunidad de GHL es del {creada}, lejos de la llamada"))
                continue
            cuerpo = {}
            if actual != destino:
                cambio_ghl = (o.get("lastStageChangeAt") or o.get("updatedAt") or o["createdAt"])[:10]
                if desde is not None and (actual not in desde or str(s["fecha"]) < cambio_ghl):
                    respetadas += 1
                    continue
                cuerpo["pipelineStageId"] = id_etapa[destino]
            if monto and not o.get("monetaryValue"):
                cuerpo["monetaryValue"] = monto
            if not cuerpo:
                al_dia += 1
                continue
            tipo, texto = (("etapa movida", f"({r}) {actual} → {destino}") if "pipelineStageId" in cuerpo else
                           ("monto completado", f"({r}) monto vacío → {monto:,.0f}"))
            cambios.append((s, "PUT", f"/opportunities/{o['id']}", {"pipelineId": pipe["id"], **cuerpo}, tipo, texto))
            continue

        if r != "Cerró":
            sin_oportunidad += 1
            continue
        q = urllib.parse.quote(s["prospecto"].replace(";", "ñ"))
        contactos = ghl("GET", f"/contacts/?locationId={fx.ENV['GHL_LOCATION_ID']}&query={q}&limit=20").get("contacts", [])
        k = norm(s["prospecto"])
        mismos = [c for c in contactos if calza(k, norm(c.get("contactName") or f"{c.get('firstName', '')} {c.get('lastName', '')}"))]
        if len(mismos) != 1:
            sin_resolver.append((s, "compró y no está en GHL" if not mismos else "varios contactos con ese nombre", None))
            continue
        c = mismos[0]
        cambios.append((s, "POST", "/opportunities/", {
            "locationId": fx.ENV["GHL_LOCATION_ID"], "pipelineId": pipe["id"], "pipelineStageId": id_etapa[CERRADA],
            "contactId": c["id"], "name": s["prospecto"].replace(";", "ñ"), "status": "open",
            **({"monetaryValue": monto} if monto else {}),
        }, "oportunidad creada", f"({r}) sin oportunidad → nueva en {CERRADA}"))

    print(f"{len(personas)} personas con resultado en el sheet · {al_dia} ya al día · {len(cambios)} por cambiar · "
          f"{respetadas} con un cambio más reciente en GHL (se respeta) · {sin_oportunidad} sin oportunidad en GHL · "
          f"{len(sin_resolver)} por revisar")
    fallas, cuenta = 0, Counter()
    for s, metodo, ruta, cuerpo, tipo, texto in cambios:
        estado = "plan"
        if a.aplicar:
            # La falla de una persona no corta a las demás (NCE-047): se cuenta y el job queda en rojo.
            try:
                ghl(metodo, ruta, cuerpo)
                estado = "hecho"
            except (RuntimeError, OSError) as e:
                fallas += 1
                codigo = re.search(r"HTTP \d+", str(e))
                estado = f"FALLA {codigo.group() if codigo else type(e).__name__}"
        cuenta[estado, tipo] += 1
        informar(estado, s, tipo, texto)
    for s, motivo, detalle in sin_resolver:
        cuenta["revisar", motivo] += 1
        informar("revisar", s, motivo, detalle)
    for (estado, tipo), n in cuenta.items():
        print(f"  [{estado}] {tipo}: {n}")
    if not a.aplicar and cambios:
        print("Nada se escribió. Corre con --aplicar para hacerlo.")
    return 1 if fallas else 0


if __name__ == "__main__":
    sys.exit(main())

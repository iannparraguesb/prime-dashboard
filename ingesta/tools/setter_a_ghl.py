#!/usr/bin/env python3
"""
Lleva las compras del sheet del setter a GoHighLevel: quien "Cerró" en el sheet
queda en la etapa "Cerrada" del pipeline SALES - TEAM.

Uso:
    python3 tools/setter_a_ghl.py            # solo muestra qué cambiaría
    python3 tools/setter_a_ghl.py --aplicar  # escribe en GHL

El sheet es la fuente de verdad de las ventas. Este script nunca adivina:
    - Cruza por nombre (sin tildes ni mayúsculas). Si no hay nombre idéntico,
      acepta un único candidato que contenga todas las palabras del otro, con
      al menos dos en común ("Daniel Zapata" = "Daniel Zapata Gomez").
    - Si la persona tiene una oportunidad en SALES - TEAM, la mueve a Cerrada.
    - Si no tiene oportunidad pero hay un único contacto con ese nombre, le
      crea la oportunidad ya en Cerrada.
    - Más de un candidato, o ninguno: no toca nada y lo informa.
    - El monto solo se escribe si GHL lo tiene vacío o en cero.
    - El estado (open) no se cambia: es como el equipo lleva las Cerradas.
"""
import argparse
import re
import sys
import unicodedata
import urllib.parse

import finanzas_excel as fx

PIPELINE = "SALES - TEAM"
ETAPA = "Cerrada"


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
        raise RuntimeError(f"{metodo} {ruta}: HTTP {e.code} {e.read().decode()[:300]}") from None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--aplicar", action="store_true", help="escribe en GHL; sin esto solo muestra el plan")
    a = ap.parse_args()

    if not fx.descargar_setter() and not fx.SETTER_CSV.exists():
        print("Sin sheet del setter: no se toca GHL.")
        return 1
    compras = [s for s in fx.leer_setter() if s["resultado"] == "Cerró"]

    d = ghl("GET", f"/opportunities/pipelines?locationId={fx.ENV['GHL_LOCATION_ID']}")
    pipe = next(p for p in d["pipelines"] if p["name"] == PIPELINE)
    etapa = next(s for s in pipe["stages"] if s["name"] == ETAPA)
    nombre_etapa = {s["id"]: s["name"] for s in pipe["stages"]}

    por_nombre = {}
    for o in fx.ghl_oportunidades("2000-01-01"):
        if o.get("pipelineId") != pipe["id"]:
            continue
        c = o.get("contact") or {}
        por_nombre.setdefault(norm(c.get("name") or o.get("name", "").split(" | ")[0]), []).append(o)

    cambios, sin_resolver, al_dia = [], [], 0
    for s in compras:
        monto = s["monto"]
        claves = candidatos(s["prospecto"], por_nombre)
        opps = [o for k in claves for o in por_nombre[k]]
        if len(claves) > 1 or len({o["contact"]["id"] if o.get("contact") else o["id"] for o in opps}) > 1:
            sin_resolver.append((s, f"varias personas posibles en GHL: {sorted(claves)}"))
            continue
        if opps:
            cerrada = [o for o in opps if o["pipelineStageId"] == etapa["id"]]
            o = cerrada[0] if cerrada else (opps[0] if len(opps) == 1 else None)
            if o is None:
                sin_resolver.append((s, f"{len(opps)} oportunidades abiertas para la misma persona"))
                continue
            cuerpo = {}
            if o["pipelineStageId"] != etapa["id"]:
                cuerpo["pipelineStageId"] = etapa["id"]
            if not o.get("monetaryValue") and monto:
                cuerpo["monetaryValue"] = monto
            if not cuerpo:
                al_dia += 1
                continue
            antes = nombre_etapa.get(o["pipelineStageId"], "?")
            cambios.append((s, "PUT", f"/opportunities/{o['id']}", {"pipelineId": pipe["id"], **cuerpo},
                            f"{antes} → {ETAPA}" if "pipelineStageId" in cuerpo else f"monto vacío → {monto:,.0f}"))
            continue

        q = urllib.parse.quote(s["prospecto"].replace(";", "ñ"))
        contactos = ghl("GET", f"/contacts/?locationId={fx.ENV['GHL_LOCATION_ID']}&query={q}&limit=20").get("contacts", [])
        k = norm(s["prospecto"])
        mismos = [c for c in contactos if calza(k, norm(c.get("contactName") or f"{c.get('firstName', '')} {c.get('lastName', '')}"))]
        if len(mismos) != 1:
            sin_resolver.append((s, "no está en GHL" if not mismos else f"{len(mismos)} contactos con ese nombre"))
            continue
        c = mismos[0]
        cambios.append((s, "POST", "/opportunities/", {
            "locationId": fx.ENV["GHL_LOCATION_ID"], "pipelineId": pipe["id"], "pipelineStageId": etapa["id"],
            "contactId": c["id"], "name": s["prospecto"].replace(";", "ñ"), "status": "open",
            **({"monetaryValue": monto} if monto else {}),
        }, f"sin oportunidad → nueva en {ETAPA}"))

    print(f"{len(compras)} compras en el sheet · {al_dia} ya al día en GHL · {len(cambios)} por cambiar · {len(sin_resolver)} sin resolver")
    for s, metodo, ruta, cuerpo, texto in cambios:
        estado = "plan"
        if a.aplicar:
            ghl(metodo, ruta, cuerpo)
            estado = "hecho"
        print(f"  [{estado}] {s['fecha']} {s['prospecto']}: {texto}")
    for s, motivo in sin_resolver:
        print(f"  [revisar] {s['fecha']} {s['prospecto']}: {motivo}")
    if not a.aplicar and cambios:
        print("Nada se escribió. Corre con --aplicar para hacerlo.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

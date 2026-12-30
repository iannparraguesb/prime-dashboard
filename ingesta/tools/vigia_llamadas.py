#!/usr/bin/env python3
"""
Vigía del calendario de Leo: una hora después de cada llamada busca qué pasó,
mueve la oportunidad en GoHighLevel y deja el estado en el panel.

Uso:
    python3 tools/vigia_llamadas.py              # solo muestra qué haría
    python3 tools/vigia_llamadas.py --citas      # actualiza las citas del panel, sin tocar GHL
    python3 tools/vigia_llamadas.py --aplicar    # escribe en GHL y Supabase
    python3 tools/vigia_llamadas.py --verificar  # relee todo y falla si algo no quedó conectado
    python3 tools/vigia_llamadas.py --turno      # le dice a sync-ventas.yml si en esta corrida toca --aplicar

Cómo decide, para cada cita de los calendarios activos:
    1. Busca la llamada en el sheet del setter. La cita da el día y el contacto
       exacto, así que el nombre puede venir con un error de tipeo ("Mareno" por
       "Moreno") o incompleto ("Florencia"), siempre que ese día no haya otra
       persona con la que confundirlo.
    2. Si el sheet no dice nada, mira GHL: cita marcada "noshow", u oportunidad
       que el equipo movió después de la llamada.
    3. Si nadie anotó nada, NO inventa un resultado: deja la llamada como "sin
       resultado" en el panel y una tarea en GHL para quien la tomó. La tarea se
       cierra sola cuando aparece el resultado.

El repo es público y sus logs también: aquí nunca se imprime un nombre.
"""
import argparse
import datetime as dt
import difflib
import os
import re
import sys
import time
import urllib.parse
from collections import defaultdict
from zoneinfo import ZoneInfo

import finanzas_a_supabase as fa
import finanzas_excel as fx
import setter_a_ghl as sg

CHILE = ZoneInfo("America/Santiago")
ESPERA = dt.timedelta(minutes=60)      # cuánto se espera después del fin de la llamada
ATRAS = dt.timedelta(days=45)          # citas que se siguen revisando
ADELANTE = dt.timedelta(days=30)       # para saber si alguien reagendó
TAREA_HASTA = dt.timedelta(days=7)     # más vieja que esto, va al panel pero no genera tarea
CADA = dt.timedelta(minutes=30)        # el ritmo del reloj: pasado esto sin vigía, lo hace la corrida que esté
# La hora del último vigía. Va en `config` porque `negocio_carga` solo acepta sus cuatro fuentes.
ULTIMO = "vigia_ultimo"
MARCA = "[vigia:{}]"                   # identifica la tarea de cada cita: evita duplicarla


# ---------- Cruce con el sheet ----------

def parecido(a, b):
    """0 a 1. Solo se usa entre una cita y una fila del mismo día."""
    if not a or not b:
        return 0
    if a == b:
        return 1
    if sg.calza(a, b):
        return 0.95
    x, y = a.split(), b.split()
    igual = lambda p, q, corte: difflib.SequenceMatcher(None, p, q).ratio() >= corte  # noqa: E731
    if not igual(x[0], y[0], 0.8):
        return 0
    if len(x) == 1 or len(y) == 1:
        return 0.75 if x[0] == y[0] else 0
    return 0.85 if any(igual(p, q, 0.75) for p in x[1:] for q in y[1:]) else 0


def cruzar(citas, filas):
    """{id de cita: (fila del sheet, parecido)} y el conjunto de citas ambiguas. Una fila, una cita."""
    pares = []
    for c in citas:
        for i, f in enumerate(filas):
            dias = abs((f["fecha"] - c["dia"]).days)
            p = parecido(c["clave"], sg.norm(f["prospecto"])) if dias <= 1 else 0
            # Con un día de diferencia solo vale un nombre completo que calza.
            if p and (dias == 0 or p >= 0.95):
                pares.append((p - 0.01 * dias, c["id"], i))
    pares.sort(key=lambda x: (-x[0], x[1], x[2]))
    cruce, usadas, ambiguas = {}, set(), set()
    for p, cid, i in pares:
        if cid in cruce or cid in ambiguas or i in usadas:
            continue
        rivales = [(q, c2, j) for q, c2, j in pares if q == p and c2 not in cruce and j not in usadas]
        otras_filas = {sg.resultado(filas[j]) for q, c2, j in rivales if c2 == cid}
        otras_citas = {c2 for q, c2, j in rivales if j == i}
        if len(otras_filas) > 1 or len(otras_citas) > 1:
            ambiguas |= otras_citas | {cid}
            continue
        cruce[cid] = (filas[i], p)
        usadas.add(i)
    return cruce, ambiguas


# ---------- Decisión (pura: es lo que prueban los evals) ----------

def leer_cita(e, calendario):
    inicio, fin = (dt.datetime.fromisoformat(e[k]).astimezone(CHILE) for k in ("startTime", "endTime"))
    nombre = re.sub(r"\s+-\s+(Llamada|Sesi[oó]n)\b.*$", "", e.get("title") or "", flags=re.I).strip()
    return {"id": e["id"], "contacto": e.get("contactId"), "nombre": nombre, "clave": sg.norm(nombre),
            "inicio": inicio, "fin": fin, "dia": inicio.date(), "calendario": calendario,
            "estado_ghl": e.get("appointmentStatus"), "asignado": e.get("assignedUserId"),
            "borrada": bool(e.get("deleted"))}


def decidir(citas, filas, opps, etapas, ahora):
    """Estado de cada cita y, si corresponde, el cambio que hay que hacer en GHL.

    `opps` son las oportunidades de SALES - TEAM por contacto; `etapas`, {id: nombre}.
    """
    vivas = [c for c in citas if not c["borrada"] and c["estado_ghl"] not in ("cancelled", "invalid")]
    cruce, ambiguas = cruzar([c for c in vivas if c["inicio"] <= ahora], filas)
    posteriores = defaultdict(list)
    for c in vivas:
        posteriores[c["contacto"]].append(c["inicio"])
    salida = []
    for c in sorted(citas, key=lambda x: (x["inicio"], x["id"])):
        r = {"cita": c, "estado": None, "resultado": None, "fuente": None, "motivo": None, "cambio": None, "etapa": None}
        salida.append(r)
        suyas = opps.get(c["contacto"], [])
        if len(suyas) == 1:
            r["etapa"] = etapas.get(suyas[0]["pipelineStageId"])
        if c not in vivas:
            r["estado"] = "cancelada"
            continue
        fila, p = cruce.get(c["id"], (None, 0))
        res = sg.resultado(fila) if fila else None
        if res:
            r.update(estado="con_resultado", resultado=res, fuente="sheet")
            r["cambio"], r["motivo"] = cambio_para(c, res, fila, p, suyas, etapas,
                                                   any(i > c["inicio"] for i in posteriores[c["contacto"]]))
            continue
        if c["inicio"] > ahora:
            r["estado"] = "por_tener"
            continue
        if c["estado_ghl"] == "noshow":
            r.update(estado="con_resultado", resultado="No asistió", fuente="ghl")
            r["cambio"], r["motivo"] = cambio_para(c, "No asistió", None, 1, suyas, etapas,
                                                   any(i > c["inicio"] for i in posteriores[c["contacto"]]))
            continue
        movidas = [o for o in suyas if etapas.get(o["pipelineStageId"]) != sg.AGENDADA and cambio_de_etapa(o) >= c["inicio"]]
        if movidas:
            r.update(estado="con_resultado", resultado=etapas.get(movidas[0]["pipelineStageId"]), fuente="ghl")
            continue
        if any(i > c["inicio"] for i in posteriores[c["contacto"]]):
            r["estado"] = "reagendada"
            continue
        if ahora < c["fin"] + ESPERA:
            r["estado"] = "esperando"
            continue
        r["estado"] = "sin_resultado"
        r["motivo"] = ("El sheet tiene más de una persona que podría ser" if c["id"] in ambiguas else
                       "Está en el sheet, sin resultado" if fila else "No está en el sheet")
    return salida


def cambio_de_etapa(o):
    return dt.datetime.fromisoformat((o.get("lastStageChangeAt") or o["createdAt"]).replace("Z", "+00:00"))


def cambio_para(c, res, fila, p, suyas, etapas, reagendo):
    """(cambio, motivo). Mismas reglas que setter_a_ghl.py: lo que movió el equipo no se pisa."""
    destino, desde = sg.MAPA[res]
    compra = res == "Cerró"
    monto = fila["monto"] if compra and fila else None
    if compra and p < 0.8:
        return None, "Compra anotada solo con el primer nombre: confirmar a mano"
    if not suyas:
        if not compra:
            return None, "Sin oportunidad en SALES - TEAM"
        return {"tipo": "crear", "destino": destino, "monto": monto}, None
    en_destino = [o for o in suyas if etapas.get(o["pipelineStageId"]) == destino]
    movibles = [o for o in suyas if desde is None or etapas.get(o["pipelineStageId"]) in desde]
    if en_destino:
        if monto and not any(o.get("monetaryValue") for o in en_destino) and len(en_destino) == 1:
            return {"tipo": "monto", "opp": en_destino[0]["id"], "destino": destino, "monto": monto}, None
        return None, None
    if not movibles:
        return None, None
    if len(movibles) > 1:
        return None, "Varias oportunidades abiertas para la misma persona"
    o = movibles[0]
    if not compra and (reagendo or cambio_de_etapa(o).astimezone(CHILE).date() > c["dia"]):
        return None, None  # alguien la movió o reagendó después: gana GHL
    return {"tipo": "mover", "opp": o["id"], "destino": destino,
            "monto": monto if not o.get("monetaryValue") else None}, None


# ---------- GoHighLevel y Supabase ----------

def traer_citas(ahora):
    loc = fx.ENV["GHL_LOCATION_ID"]
    h = {**fx.ghl_headers(), "Version": "2021-04-15"}
    citas = []
    for cal in fx.http_json(f"{fx.GHL_BASE}/calendars/?locationId={loc}", h)["calendars"]:
        if not cal.get("isActive"):
            continue
        q = urllib.parse.urlencode({"locationId": loc, "calendarId": cal["id"],
                                    "startTime": int((ahora - ATRAS).timestamp() * 1000),
                                    "endTime": int((ahora + ADELANTE).timestamp() * 1000)})
        eventos = fx.http_json(f"{fx.GHL_BASE}/calendars/events?{q}", h).get("events")
        if eventos is None:
            raise fx.RespuestaIncompleta("Un calendario de GHL respondió sin sus citas")
        citas += [leer_cita(e, cal["name"]) for e in eventos if e.get("contactId")]
    # 75 días sin una sola cita es una falla de GHL. Creerle borraría las citas del panel.
    if not citas:
        raise fx.RespuestaIncompleta("GHL no devolvió citas")
    return citas


def traer_todo(ahora):
    if not fx.descargar_setter():
        raise SystemExit("El sheet del setter no se pudo descargar: no se toca nada.")
    filas = fx.leer_setter()
    nombres = fx.ghl_etapas()
    pipe = {k: e for k, (p, e) in nombres.items() if p == sg.PIPELINE}
    if not pipe or {e for e, _ in sg.MAPA.values()} - set(pipe.values()):
        raise SystemExit(f"Cambiaron las etapas de {sg.PIPELINE}: no se toca nada.")
    crudo = fx.ghl_oportunidades("2000-01-01")
    opps = defaultdict(list)
    for o in crudo:
        if o["pipelineStageId"] in pipe:
            opps[o.get("contactId")].append(o)
    return filas, pipe, opps, crudo, nombres, decidir(traer_citas(ahora), filas, opps, pipe, ahora)


def aplicar_cambio(r, id_etapa, id_pipeline):
    k, c = r["cambio"], r["cita"]
    cuerpo = {"pipelineId": id_pipeline, "pipelineStageId": id_etapa[k["destino"]],
              **({"monetaryValue": k["monto"]} if k["monto"] else {})}
    if k["tipo"] == "crear":
        sg.ghl("POST", "/opportunities/", {**cuerpo, "locationId": fx.ENV["GHL_LOCATION_ID"],
                                          "contactId": c["contacto"], "name": c["nombre"], "status": "open"})
    else:
        sg.ghl("PUT", f"/opportunities/{k['opp']}", cuerpo)
    r["etapa"] = k["destino"]


def tarea_de(c):
    tareas = sg.ghl("GET", f"/contacts/{c['contacto']}/tasks").get("tasks", [])
    return next((t for t in tareas if MARCA.format(c["id"]) in (t.get("body") or "")), None)


def poner_tarea(c, ahora):
    """Crea la tarea una sola vez por cita."""
    if tarea_de(c):
        return False
    sg.ghl("POST", f"/contacts/{c['contacto']}/tasks", {
        "title": f"¿Qué pasó en la llamada del {c['inicio']:%d-%m} a las {c['inicio']:%H:%M}?",
        "body": ("Anota el resultado en el sheet de llamadas, o mueve la oportunidad a su etapa. "
                 f"Esta tarea se cierra sola. {MARCA.format(c['id'])}"),
        "dueDate": (ahora + dt.timedelta(hours=12)).astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "completed": False, **({"assignedTo": c["asignado"]} if c["asignado"] else {}),
    })
    return True


def cerrar_tarea(c):
    t = tarea_de(c)
    if not t or t.get("completed"):
        return False
    sg.ghl("PUT", f"/contacts/{c['contacto']}/tasks/{t['id']}/completed", {"completed": True})
    return True


def fila_panel(r, ahora):
    c = r["cita"]
    return {"id": c["id"], "inicio": c["inicio"].isoformat(), "fin": c["fin"].isoformat(), "calendario": c["calendario"],
            "nombre": c["nombre"] or None, "estado": r["estado"], "resultado": r["resultado"], "fuente": r["fuente"],
            "etapa_ghl": r["etapa"], "motivo": r["motivo"], "revisada_en": ahora.astimezone(dt.timezone.utc).isoformat()}


def guardar_panel(decisiones, ahora):
    """False si falta la migración 0023: el resto del vigía sigue funcionando."""
    filas = [fila_panel(r, ahora) for r in decisiones]
    try:
        fa.sincronizar("negocio_cita", f"inicio=gte.{(ahora - ATRAS).astimezone(dt.timezone.utc):%Y-%m-%dT%H:%M:%SZ}", filas)
        return True
    except SystemExit:
        print("  ! Falta la migración 0023_vigia_llamadas.sql: el panel todavía no muestra las llamadas sin resultado.")
        return False


# ---------- Corridas ----------

def resumen(decisiones):
    cuenta = defaultdict(int)
    for r in decisiones:
        cuenta[r["estado"]] += 1
    pasadas = cuenta["con_resultado"] + cuenta["sin_resultado"]
    cobertura = round(100 * cuenta["con_resultado"] / pasadas, 1) if pasadas else None
    return dict(cuenta), cobertura


def publicar(lineas):
    print("\n".join(lineas))
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as f:
            f.write("\n".join(f"- {x.strip()}" for x in lineas) + "\n")


def toca_vigia(pedido, ahora):
    """Decide por estado, no por quién disparó la corrida: GitHub guarda una sola en espera, y un
    aviso puede reemplazar a la del reloj. La siguiente nota el atraso y hace el trabajo."""
    if pedido:
        return True
    try:
        marca = fa.leer("config", f"select=valor&clave=eq.{ULTIMO}", "clave")
        return not marca or ahora.timestamp() - float(marca[0]["valor"]) > CADA.total_seconds()
    except (RuntimeError, OSError, ValueError) as e:
        print(f"  ! No se pudo leer cuándo corrió el vigía ({type(e).__name__}): espera al reloj.", file=sys.stderr)
        return False


def marcar_vigia(ahora):
    fa.rest("POST", "config", [{"clave": ULTIMO, "valor": int(ahora.timestamp()),
                                "nota": "Última corrida del vigía de llamadas (segundos desde 1970). La escribe vigia_llamadas.py."}],
            "resolution=merge-duplicates,return=minimal")


def turno():
    pedido = os.environ.get("VIGIA") == "true"
    toca = toca_vigia(pedido, dt.datetime.now(CHILE))
    fx.salida_de_paso("vigia", "true" if toca else "false")
    if toca and not pedido:
        publicar([f"El vigía lleva más de {CADA.seconds // 60} minutos sin correr: lo hace esta corrida."])
    return 0


def vigilar(aplicar):
    ahora = dt.datetime.now(CHILE)
    filas, pipe, _, _, _, decisiones = traer_todo(ahora)
    if aplicar:
        fx.salida_de_paso("ghl", "ok")  # sin esto, el paso siguiente no escribe en GHL
    cambios = [r for r in decisiones if r["cambio"]]
    recientes = [r for r in decisiones if r["cita"]["contacto"] and ahora - r["cita"]["fin"] <= TAREA_HASTA and r["cita"]["inicio"] <= ahora]
    pendientes = [r for r in recientes if r["estado"] == "sin_resultado"]
    lineas, errores = [], 0
    cuenta, cobertura = resumen(decisiones)
    lineas.append(f"Citas por estado: {cuenta} · con resultado: {cobertura}% de las ya ocurridas")
    if not aplicar:
        tipos = defaultdict(int)
        for r in cambios:
            tipos[f"{r['etapa'] or 'sin oportunidad'} → {r['cambio']['destino']} ({r['cambio']['tipo']})"] += 1
        lineas.append(f"Plan en GHL: {dict(tipos) or 'nada'} · tareas a revisar: {len(pendientes)}")
        lineas.append("Nada se escribió. Corre con --aplicar para hacerlo.")
        publicar(lineas)
        return 0

    fa.cargar_setter(filas)
    id_etapa = {e: k for k, e in pipe.items()}
    d = sg.ghl("GET", f"/opportunities/pipelines?locationId={fx.ENV['GHL_LOCATION_ID']}")
    id_pipeline = next(p["id"] for p in d["pipelines"] if p["name"] == sg.PIPELINE)
    hechos = creadas = cerradas = nuevas = 0
    # La falla de una cita no corta las demás: se cuenta, y el job queda en rojo al final.
    def intentar(f, *a):
        nonlocal errores
        try:
            return f(*a)
        except (RuntimeError, OSError) as e:
            errores += 1
            codigo = re.search(r"HTTP \d+", str(e))  # nunca el cuerpo: puede traer datos del contacto
            print(f"  ! {f.__name__}: {codigo.group() if codigo else type(e).__name__}", file=sys.stderr)
            return None
    for r in cambios:
        antes = errores
        intentar(aplicar_cambio, r, id_etapa, id_pipeline)
        hechos += errores == antes
        # También cuenta la que falló: un timeout no significa que GHL no la creó (NCE-003).
        nuevas += r["cambio"]["tipo"] == "crear"
    for r in pendientes:
        creadas += bool(intentar(poner_tarea, r["cita"], ahora))
    for r in recientes:
        if r["estado"] in ("con_resultado", "reagendada", "cancelada"):
            cerradas += bool(intentar(cerrar_tarea, r["cita"]))
    guardar_panel(decisiones, ahora)
    # Con errores también: si una cita falla siempre, el vigía correría en cada aviso.
    intentar(marcar_vigia, ahora)
    # El paso siguiente espera al buscador de GHL solo si aquí se creó algo.
    fx.salida_de_paso("creadas", nuevas)
    lineas.append(f"GHL: {hechos} oportunidades actualizadas · {creadas} tareas creadas · {cerradas} tareas cerradas · {errores} errores")
    publicar(lineas)
    return 1 if errores else 0


def actualizar_citas():
    """Lo que corre con cada aviso del sheet o de GHL: el panel queda al día y GHL no se toca.
    Mover etapas espera al vigía, para no llevar a GHL un resultado que todavía se está escribiendo."""
    ahora = dt.datetime.now(CHILE)
    *_, decisiones = traer_todo(ahora)
    guardar_panel(decisiones, ahora)
    cuenta, _ = resumen(decisiones)
    publicar([f"Citas por estado: {cuenta}"])
    return 0


def verificar():
    """El feedback loop: no confía en que la escritura salió bien, la relee.

    Rojo solo si algo quedó desconectado. Una llamada que nadie anotó no es una
    falla del sistema: se muestra en el panel.
    """
    ahora = dt.datetime.now(CHILE)
    for intento in range(3):
        filas, _, _, crudo, nombres, decisiones = traer_todo(ahora)
        if not any(r["cambio"] for r in decisiones):
            break
        if intento < 2:
            time.sleep(20)  # el buscador de GHL tarda en reflejar lo recién escrito
    fa.cargar_agendas(crudo, nombres, "2026-09-01")
    fallas = []
    atascadas = [r for r in decisiones if r["cambio"]]
    if atascadas:
        fallas.append(f"{len(atascadas)} llamadas con resultado que no llegó a GHL")
    panel = fa.leer("negocio_llamada", "select=id,prospecto,resultado,monto_usd")
    if fx.FILAS_ILEGIBLES:  # las que se conservaron por una fila ilegible sobran a propósito
        vigentes = {f["id"] for f in fa.filas_setter(filas)}
        panel = [x for x in panel if x["id"] in vigentes or not fa.puede_ser_ilegible(x)]
    ventas = lambda xs, k: (sum(x["resultado"] == "Cerró" for x in xs),  # noqa: E731
                            round(sum(float(x[k] or 0) for x in xs if x["resultado"] == "Cerró"), 2))
    if len(panel) != len(filas) or ventas(panel, "monto_usd") != ventas(filas, "monto"):
        fallas.append(f"el panel no calza con el sheet: {len(panel)} llamadas contra {len(filas)}")
    cuenta, cobertura = resumen(decisiones)
    revisar = defaultdict(int)
    for r in decisiones:
        if r["motivo"]:
            revisar[r["motivo"]] += 1
    publicar([f"Verificación: {len(filas)} llamadas del sheet en el panel · {cobertura}% de las citas pasadas con resultado",
              f"Por completar a mano: {dict(revisar) or 'nada'}",
              *(f"FALLA: {x}" for x in fallas)] + ([] if fallas else ["Sheet, GHL y panel conectados."]))
    return 1 if fallas else 0


def main():
    ap = argparse.ArgumentParser()
    modo = ap.add_mutually_exclusive_group()
    modo.add_argument("--aplicar", action="store_true", help="escribe en GHL y Supabase; sin esto solo muestra el plan")
    modo.add_argument("--citas", action="store_true", help="actualiza las citas del panel sin escribir en GHL")
    modo.add_argument("--verificar", action="store_true", help="relee sheet, GHL y panel, y falla si no calzan")
    modo.add_argument("--turno", action="store_true", help="informa al workflow si en esta corrida toca el vigía")
    a = ap.parse_args()
    if a.turno:
        return turno()
    if a.citas:
        return actualizar_citas()
    return verificar() if a.verificar else vigilar(a.aplicar)


if __name__ == "__main__":
    sys.exit(main())

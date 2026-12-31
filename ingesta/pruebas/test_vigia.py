"""Evals del vigía: cada caso salió de una llamada real (nombres cambiados).

    python3 -m unittest discover -s ingesta/pruebas

No usa red ni credenciales. `test_mutacion_*` rompe la regla a propósito y
exige que el caso falle: un eval que no puede fallar no prueba nada.
"""
import contextlib
import datetime as dt
import io
import json
import os
import pathlib
import re
import sys
import tempfile
import types
import unittest
from unittest import mock

# CI corre estas pruebas dentro de Actions: lo que dependa de eso se activa en cada caso.
for _v in ("GITHUB_ACTIONS", "GITHUB_OUTPUT", "GITHUB_STEP_SUMMARY", "VIGIA"):
    os.environ.pop(_v, None)
EN_ACTIONS = {"GITHUB_ACTIONS": "true"}

TOOLS = pathlib.Path(__file__).resolve().parent.parent / "tools"
sys.path.insert(0, str(TOOLS))

# Los módulos leen .env y openpyxl al importarse: aquí se reemplazan por valores falsos.
for nombre, attrs in {"openpyxl": ["Workbook"], "openpyxl.comments": ["Comment"],
                      "openpyxl.styles": ["Alignment", "Font", "PatternFill"], "openpyxl.utils": ["get_column_letter"]}.items():
    m = types.ModuleType(nombre)
    for a in attrs:
        setattr(m, a, mock.MagicMock())
    sys.modules.setdefault(nombre, m)
_leer = pathlib.Path.read_text
with mock.patch.object(pathlib.Path, "read_text", lambda self, *a, **k:
                       "SUPABASE_URL=https://x.invalid\nSUPABASE_SERVICE_KEY=k\nGHL_TOKEN=t\nGHL_LOCATION_ID=loc\nIG_BUSINESS_ID=1\nIG_ACCESS_TOKEN=t\n"
                       if self.name == ".env" else _leer(self, *a, **k)):
    import finanzas_a_supabase as fa
    import ig_competencia as comp
    import setter_a_ghl as sg
    import vigia_llamadas as v

ETAPAS = {"ag": "Agendada Closer (Por Tener)", "na": "No Asiste", "sc": "Seguimiento (Corto Plazo)",
          "ce": "Cerrada", "pe": "Perdida", "re": "Reserva / Deposito"}
AHORA = dt.datetime(2026, 12, 15, 20, 0, tzinfo=v.CHILE)


def cita(nombre, inicio, i=None, estado="confirmed", contacto=None):
    t = dt.datetime.fromisoformat(inicio).replace(tzinfo=v.CHILE)
    return v.leer_cita({"id": i or f"{nombre}@{inicio}", "contactId": contacto or nombre, "assignedUserId": "leo",
                        "title": f"{nombre} - Llamada de Admisión - O", "appointmentStatus": estado,
                        "startTime": t.isoformat(), "endTime": (t + dt.timedelta(hours=1)).isoformat()}, "Cal")


def fila(prospecto, fecha, resultado="", asistio="Sí", monto=None):
    return {"prospecto": prospecto, "fecha": dt.date.fromisoformat(fecha), "resultado": resultado, "asistio": asistio, "monto": monto}


def opp(etapa="ag", cambio="2026-12-14T12:00:00Z", valor=0, i="op1"):
    return {"id": i, "pipelineStageId": etapa, "createdAt": "2026-12-10T12:00:00Z", "lastStageChangeAt": cambio, "monetaryValue": valor}


def una(citas, filas=(), opps=None, ahora=AHORA):
    return v.decidir(citas, list(filas), opps or {}, ETAPAS, ahora)


class Espera(unittest.TestCase):
    def test_no_pregunta_antes_de_una_hora(self):
        c = cita("Ana Soto", "2026-12-15T18:00")  # termina 19:00
        self.assertEqual(una([c], ahora=dt.datetime(2026, 12, 15, 19, 59, tzinfo=v.CHILE))[0]["estado"], "esperando")
        self.assertEqual(una([c], ahora=dt.datetime(2026, 12, 15, 20, 0, tzinfo=v.CHILE))[0]["estado"], "sin_resultado")

    def test_si_ya_esta_anotado_no_espera(self):
        r = una([cita("Ana Soto", "2026-12-15T18:00")], [fila("Ana Soto", "2026-12-15", "No cerró")],
                {"Ana Soto": [opp()]}, dt.datetime(2026, 12, 15, 19, 5, tzinfo=v.CHILE))[0]
        self.assertEqual((r["estado"], r["cambio"]["destino"]), ("con_resultado", "Perdida"))

    def test_futura_y_cancelada(self):
        r = una([cita("Ana Soto", "2026-12-18T18:00"), cita("Leo Paz", "2026-12-14T18:00", estado="cancelled")])
        self.assertEqual([x["estado"] for x in r], ["cancelada", "por_tener"])


class Cruce(unittest.TestCase):
    def resultado(self, en_ghl, en_sheet):
        return una([cita(en_ghl, "2026-12-14T16:00")], [fila(en_sheet, "2026-12-14", "No cerró")], {en_ghl: [opp()]})[0]

    def test_errores_de_tipeo_reales_del_sheet(self):
        for g, s in [("Rodrigo Moreno", "Rodrigo Mareno "), ("Martin Pereria", "Martin Pereira"),
                     ("Esteban Núñez", "Esteban Nu;es"), ("Ana María Torres Bahamón", "Ana María Torres Bahamó"),
                     ("Florencia Duarte", "Florencia "), ("Ricardo Andrés Vera", "Ricardo "), ("Camilo Rivas Soto", "Camilo Rivas")]:
            with self.subTest(s):
                r = self.resultado(g, s)
                self.assertEqual((r["estado"], r["cambio"]["destino"]), ("con_resultado", "Perdida"))

    def test_no_confunde_personas_distintas(self):
        for g, s in [("Paula Herrera", "Matias Herrera"), ("Paula Herrera", "Paula Campos"), ("Tomás Vidal", "Tomás Reyes")]:
            with self.subTest(s):
                r = self.resultado(g, s)
                self.assertEqual((r["estado"], r["cambio"]), ("sin_resultado", None))

    def test_dos_candidatos_el_mismo_dia_no_adivina(self):
        r = una([cita("Marco Silva", "2026-12-14T10:00"), cita("Marco Fuentes", "2026-12-14T12:00")],
                [fila("Marco", "2026-12-14", "Cerró", monto=1300)], {"Marco Silva": [opp()], "Marco Fuentes": [opp(i="op2")]})
        self.assertEqual([(x["estado"], x["cambio"]) for x in r], [("sin_resultado", None)] * 2)

    def test_una_fila_no_sirve_para_dos_citas(self):
        r = una([cita("Andrés Molina", "2026-12-05T12:00"), cita("Andrés Molina Prado", "2026-12-05T13:00")],
                [fila("Andres Molina ", "2026-12-05", "No cerró"), fila("Andres Molina ", "2026-12-05", "No cerró")])
        self.assertEqual([x["estado"] for x in r], ["con_resultado"] * 2)

    def test_una_sola_fila_no_resuelve_a_dos_personas(self):
        r = una([cita("Andrés Molina", "2026-12-05T12:00"), cita("Andrés Molina Prado", "2026-12-05T13:00")],
                [fila("Andres Molina", "2026-12-05", "Cerró", monto=1300)])
        self.assertEqual([x["estado"] for x in r], ["con_resultado", "sin_resultado"])

    def test_otro_dia_exige_nombre_completo(self):
        c = cita("Rodrigo Moreno", "2026-12-14T16:00")
        self.assertEqual(una([c], [fila("Rodrigo Mareno", "2026-12-13", "No cerró")])[0]["estado"], "sin_resultado")
        self.assertEqual(una([c], [fila("Rodrigo Moreno", "2026-12-13", "No cerró")])[0]["estado"], "con_resultado")

    def test_mutacion_cruce_solo_exacto(self):
        with mock.patch.object(v, "parecido", lambda a, b: float(a == b)):
            self.assertEqual(self.resultado("Rodrigo Moreno", "Rodrigo Mareno")["estado"], "sin_resultado")


class Pipeline(unittest.TestCase):
    def cambio(self, f, opps, citas=None):
        return una(citas or [cita("Ana Soto", "2026-12-14T16:00")], [f], {"Ana Soto": opps})[0]

    def test_mapa_completo(self):
        for res, asistio, destino in [("Cerró", "Sí", "Cerrada"), ("No cerró", "Sí", "Perdida"),
                                      ("Seguimiento", "Sí", "Seguimiento (Corto Plazo)"), ("", "No", "No Asiste")]:
            with self.subTest(destino):
                self.assertEqual(self.cambio(fila("Ana Soto", "2026-12-14", res, asistio, 1300), [opp()])["cambio"]["destino"], destino)

    def test_no_pisa_lo_que_movio_el_equipo(self):
        for etapa in ("re", "sc", "ce"):
            self.assertIsNone(self.cambio(fila("Ana Soto", "2026-12-14", "No cerró"), [opp(etapa)])["cambio"])

    def test_si_reagendo_gana_ghl(self):
        citas = [cita("Ana Soto", "2026-12-14T16:00"), cita("Ana Soto", "2026-12-20T16:00")]
        self.assertIsNone(self.cambio(fila("Ana Soto", "2026-12-14", "", "No"), [opp()], citas)["cambio"])
        self.assertEqual(una(citas)[0]["estado"], "reagendada")

    def test_compra_guarda_monto_una_vez(self):
        f = fila("Ana Soto", "2026-12-14", "Cerró", monto=1300)
        self.assertEqual(self.cambio(f, [opp()])["cambio"]["monto"], 1300)
        self.assertIsNone(self.cambio(f, [opp(valor=900)])["cambio"]["monto"])
        self.assertEqual(self.cambio(f, [opp("ce")])["cambio"]["tipo"], "monto")
        self.assertIsNone(self.cambio(f, [opp("ce", valor=1300)])["cambio"])

    def test_compra_sin_oportunidad_se_crea_y_el_resto_no(self):
        self.assertEqual(self.cambio(fila("Ana Soto", "2026-12-14", "Cerró", monto=1300), [])["cambio"]["tipo"], "crear")
        self.assertIsNone(self.cambio(fila("Ana Soto", "2026-12-14", "No cerró"), [])["cambio"])

    def test_compra_solo_con_primer_nombre_se_confirma_a_mano(self):
        r = self.cambio(fila("Ana", "2026-12-14", "Cerró", monto=1300), [opp()])
        self.assertIsNone(r["cambio"])
        self.assertIn("confirmar", r["motivo"])

    def test_noshow_de_ghl_y_etapa_movida_cuentan_como_resultado(self):
        r = una([cita("Ana Soto", "2026-12-14T16:00", estado="noshow")], [], {"Ana Soto": [opp()]})[0]
        self.assertEqual(r["cambio"]["destino"], "No Asiste")
        r = una([cita("Ana Soto", "2026-12-14T16:00")], [], {"Ana Soto": [opp("sc", "2026-12-14T21:00:00Z")]})[0]
        self.assertEqual((r["estado"], r["fuente"], r["cambio"]), ("con_resultado", "ghl", None))

    def test_aplicar_dos_veces_no_repite(self):
        f = fila("Ana Soto", "2026-12-14", "No cerró")
        self.assertTrue(self.cambio(f, [opp()])["cambio"])
        self.assertIsNone(self.cambio(f, [opp("pe", "2026-12-15T20:00:00Z")])["cambio"])


class Tareas(unittest.TestCase):
    def test_una_tarea_por_cita_y_se_cierra_una_vez(self):
        tareas, c = [], cita("Ana Soto", "2026-12-14T16:00", i="cita1")

        def ghl(metodo, ruta, cuerpo=None):
            if metodo == "GET":
                return {"tasks": tareas}
            if metodo == "POST":
                tareas.append({"id": "t1", **cuerpo})
            else:
                tareas[0]["completed"] = True
            return {}
        with mock.patch.object(sg, "ghl", ghl):
            self.assertEqual([v.poner_tarea(c, AHORA), v.poner_tarea(c, AHORA)], [True, False])
            self.assertEqual([v.cerrar_tarea(c), v.cerrar_tarea(c)], [True, False])
        self.assertEqual((len(tareas), tareas[0]["assignedTo"]), (1, "leo"))


class Corrida(unittest.TestCase):
    """Corrida entera con GHL y Supabase simulados."""

    def correr(self, filas, opps, falla=None, panel=None):
        citas = [cita("Ana Soto", "2026-12-14T16:00"), cita("Beto Ruiz", "2026-12-14T18:00")]
        escrito = []

        def ghl(metodo, ruta, cuerpo=None):
            if "pipelines" in ruta:
                return {"pipelines": [{"name": sg.PIPELINE, "id": "pipe"}]}
            if metodo != "GET":
                if falla and falla in ruta:
                    raise RuntimeError(f"{metodo} {ruta}: HTTP 500 Ana Soto ana@correo.cl")
                escrito.append((metodo, ruta))
            return {"tasks": []}
        salida = io.StringIO()
        datos = lambda ahora: (filas, ETAPAS, opps, [], {}, v.decidir(citas, filas, opps, ETAPAS, AHORA))  # noqa: E731

        class Reloj(dt.datetime):
            @classmethod
            def now(cls, tz=None):
                return AHORA
        with mock.patch.object(sg, "ghl", ghl), mock.patch.object(v, "traer_todo", datos), \
                mock.patch.object(v.dt, "datetime", Reloj), mock.patch.object(v.time, "sleep"), mock.patch.object(fa, "cargar_setter"), \
                mock.patch.object(fa, "sincronizar"), mock.patch.object(fa, "cargar_agendas"), \
                mock.patch.object(fa, "leer", lambda *a: panel), mock.patch.object(fa, "rest"), \
                contextlib.redirect_stdout(salida), contextlib.redirect_stderr(salida):
            codigo = v.verificar() if panel is not None else v.vigilar(True)
        return codigo, escrito, salida.getvalue()

    def test_una_falla_no_corta_el_resto_y_deja_el_job_en_rojo(self):
        filas = [fila("Ana Soto", "2026-12-14", "No cerró"), fila("Beto Ruiz", "2026-12-14", "No cerró")]
        codigo, escrito, _ = self.correr(filas, {"Ana Soto": [opp(i="a")], "Beto Ruiz": [opp(i="b")]}, falla="/opportunities/a")
        self.assertEqual((codigo, escrito), (1, [("PUT", "/opportunities/b")]))

    def test_los_logs_publicos_no_llevan_nombres(self):
        _, _, texto = self.correr([fila("Ana Soto", "2026-12-14", "No cerró")], {"Ana Soto": [opp(i="a")]}, falla="/")
        for dato in ("Ana", "Soto", "Beto", "correo"):
            self.assertNotIn(dato, texto)

    def test_verificar_detecta_lo_que_no_llego(self):
        filas = [fila("Ana Soto", "2026-12-14", "Cerró", monto=1300)]
        bien = [{"id": "1", "resultado": "Cerró", "monto_usd": 1300}]
        self.assertEqual(self.correr(filas, {"Ana Soto": [opp("ce", valor=1300)]}, panel=bien)[0], 0)
        self.assertEqual(self.correr(filas, {"Ana Soto": [opp("ag")]}, panel=bien)[0], 1)
        self.assertEqual(self.correr(filas, {"Ana Soto": [opp("ce", valor=1300)]}, panel=[])[0], 1)


class Respaldo(unittest.TestCase):
    def test_sincronizar_nunca_vacia_la_tabla(self):
        pasos = []
        with mock.patch.object(fa, "upsert", lambda t, f: pasos.append("upsert")), \
                mock.patch.object(fa, "leer", lambda *a: [{"id": "1"}, {"id": "vieja"}]), \
                mock.patch.object(fa, "rest", lambda m, r, *a, **k: pasos.append((m, r))):
            fa.sincronizar("t", "x=1", [{"id": "1"}])
            with self.assertRaises(RuntimeError):
                fa.sincronizar("t", "x=1", [])
        self.assertEqual(pasos, ["upsert", ("DELETE", "t?id=in.(vieja)")])


class PanelRapido(unittest.TestCase):
    """finanzas_a_supabase.py --solo ventas: lo que corre con cada aviso del sheet o de GHL."""

    OPP = {"id": "o1", "createdAt": "2026-12-10T12:00:00Z", "pipelineStageId": "ag", "name": "Ana Soto"}
    CONTACTO = {"id": "c1", "dateAdded": "2026-12-10T12:00:00Z", "source": "form"}

    def correr(self, argv=("--solo", "ventas"), sheet=True, opps=None, contactos=None, setter=None):
        pasos, salida = [], io.StringIO()

        def rest(metodo, recurso, cuerpo=None, prefer=None):
            pasos.append((metodo, recurso.split("?")[0], recurso.partition("?")[2], cuerpo))
            return 200

        def opciones(valor, defecto):
            if isinstance(valor, Exception):
                raise valor
            return defecto if valor is None else valor
        with mock.patch.object(fa, "rest", rest), mock.patch.object(fa, "leer", lambda *a: [{"id": "vieja"}]), \
                mock.patch.object(fa.fx, "descargar_setter", lambda: sheet), \
                mock.patch.object(fa.fx, "leer_setter", lambda: opciones(setter, [FILA_SHEET])), \
                mock.patch.object(fa.fx, "ghl_etapas", lambda: {"ag": ("SALES - TEAM", "Agendada")}), \
                mock.patch.object(fa.fx, "ghl_oportunidades", lambda *a: opciones(opps, [self.OPP])), \
                mock.patch.object(fa.fx, "ghl_contactos", lambda *a: opciones(contactos, [self.CONTACTO])), \
                mock.patch.object(fa.fx, "meta_diario", lambda *a: pasos.append(("META", "", "", None)) or []), \
                mock.patch.object(fa.fx, "dolar_mensual", lambda m: {}), \
                mock.patch.object(sys, "argv", ["x", *argv]), \
                contextlib.redirect_stdout(salida), contextlib.redirect_stderr(salida):
            codigo = fa.main()
        return codigo, pasos, salida.getvalue()

    @staticmethod
    def tablas(pasos, metodo="POST"):
        return [t for m, t, _, _ in pasos if m == metodo]

    def test_deja_las_cuatro_tablas_al_dia_y_no_toca_meta(self):
        codigo, pasos, _ = self.correr()
        self.assertEqual(codigo, 0)
        # El sheet va primero (es lo más rápido) y los contactos al final (son miles).
        self.assertEqual(self.tablas(pasos), ["negocio_llamada", "negocio_carga", "negocio_agenda", "negocio_lead", "negocio_carga"])
        self.assertNotIn("META", [m for m, *_ in pasos])

    def test_solo_gasto_no_toca_ventas(self):
        codigo, pasos, _ = self.correr(("--solo", "gasto"))
        self.assertEqual(codigo, 0)
        self.assertFalse({"negocio_llamada", "negocio_agenda", "negocio_lead"} & set(self.tablas(pasos)))

    def test_ninguna_tabla_queda_vacia_en_medio(self):
        _, pasos, _ = self.correr()
        for tabla in ("negocio_llamada", "negocio_agenda", "negocio_lead"):
            with self.subTest(tabla):
                self.assertEqual([m for m, t, *_ in pasos if t == tabla], ["POST", "DELETE"])
        self.assertTrue(all(q == "id=in.(vieja)" for m, _, q, _ in pasos if m == "DELETE"))

    def test_una_fuente_caida_no_tapa_a_la_otra_y_queda_en_rojo(self):
        codigo, pasos, _ = self.correr(opps=RuntimeError("HTTP 401: x"))
        self.assertEqual((codigo, self.tablas(pasos)), (1, ["negocio_llamada", "negocio_carga"]))
        codigo, pasos, _ = self.correr(sheet=False)
        self.assertEqual(codigo, 1)
        self.assertIn("negocio_agenda", self.tablas(pasos))
        self.assertNotIn("negocio_llamada", self.tablas(pasos))

    def test_una_lista_vacia_de_ghl_no_borra_el_panel(self):
        for vacio in ({"opps": []}, {"contactos": []}):
            with self.subTest(vacio):
                codigo, pasos, _ = self.correr(**vacio)
                self.assertEqual(codigo, 1)
                self.assertNotIn("negocio_lead", self.tablas(pasos, "DELETE"))

    def test_avisa_al_workflow_solo_si_ghl_se_leyo_entero(self):
        for opps, esperado in ((None, "ghl=ok\n"), (fa.fx.RespuestaIncompleta("x"), "")):
            with self.subTest(esperado), tempfile.TemporaryDirectory() as d:
                ruta = pathlib.Path(d) / "salida"
                ruta.touch()
                with mock.patch.dict(os.environ, {"GITHUB_OUTPUT": str(ruta)}):
                    self.correr(opps=opps)
                self.assertEqual(ruta.read_text(), esperado)

    def test_una_fila_ilegible_deja_la_corrida_en_rojo_pero_ghl_sigue(self):
        fa.fx.FILAS_ILEGIBLES.append({"fila": 9, "prospecto": "Beto Ruiz", "resultado": "", "monto": None})
        self.addCleanup(fa.fx.FILAS_ILEGIBLES.clear)
        codigo, pasos, texto = self.correr()
        self.assertEqual(codigo, 1)
        self.assertIn("negocio_lead", self.tablas(pasos))
        self.assertIn("1 fila(s) del sheet", texto)
        self.assertNotIn("Beto", texto)
        self.assertNotIn("9", texto)

    def test_el_error_no_muestra_a_la_persona(self):
        _, _, texto = self.correr(opps=RuntimeError("HTTP 500: Ana Soto ana@correo.cl"))
        self.assertIn("HTTP 500", texto)
        self.assertNotIn("Ana", texto)


FILA_SHEET = {"fecha": dt.date(2026, 12, 14), "prospecto": "Ana Soto", "fuente": "", "detalle": "", "asistio": "Sí", "nota": None,
              "resultado": "Cerró", "plan": "", "monto": 1300.0, "objecion": "", "seguimiento": "", "notas": ""}


class SheetAMedioEscribir(unittest.TestCase):
    """Con avisos en tiempo real se lee mientras alguien escribe."""
    COLUMNAS = ["Fecha", "Prospecto", "Fuente del lead", "Detalle de la fuente (qué story, reel o anuncio)", "¿Asistió?",
                "Del 1 al 10", "Resultado", "Plan vendido", "Monto ($)", "Objeción principal", "Próximo seguimiento", "Notas"]

    def leer(self, *filas):
        with tempfile.TemporaryDirectory() as d:
            ruta = pathlib.Path(d) / "s.csv"
            lineas = [self.COLUMNAS, *([f.get(c, "") for c in self.COLUMNAS] for f in filas)]
            ruta.write_text("\n".join(",".join(f'"{x}"' for x in li) for li in lineas), encoding="utf-8")
            err = io.StringIO()
            with mock.patch.object(fa.fx, "SETTER_CSV", ruta), contextlib.redirect_stderr(err):
                return fa.fx.leer_setter(), err.getvalue()

    def test_una_celda_mal_escrita_no_frena_las_demas(self):
        filas, err = self.leer({"Fecha": "14-12-2026", "Prospecto": "Ana Soto", "Del 1 al 10": "8/10", "Monto ($)": "$1,300.00"},
                               {"Fecha": "14/12/26", "Prospecto": "Beto Ruiz", "Monto ($)": "por ver"})
        self.assertEqual([(f["fecha"], f["nota"], f["monto"]) for f in filas],
                         [(dt.date(2026, 12, 14), None, 1300.0), (dt.date(2026, 12, 14), None, None)])
        self.assertEqual(fa.fx.FILAS_ILEGIBLES, [])
        self.assertNotIn("Ana", err)
        self.assertIn("fila 2", err)

    def test_en_actions_dice_cuantas_filas_y_no_cuales(self):
        with mock.patch.dict(os.environ, EN_ACTIONS):
            _, err = self.leer({"Fecha": "ayer", "Prospecto": "Ana Soto"}, {"Fecha": "hoy", "Prospecto": "Beto Ruiz"},
                               {"Fecha": "14-12-2026", "Prospecto": "Caro Paz", "Monto ($)": "mil"})
        self.assertIn("2 fila(s): la fecha", err)
        self.assertIn("1 fila(s): 'Monto ($)'", err)
        self.assertNotIn("fila 2", err)
        self.assertNotIn("Ana", err)

    def cargar(self, *filas):
        """Las filas del sheet contra un panel que ya tenía a Ana, a Beto y su venta."""
        self.addCleanup(fa.fx.FILAS_ILEGIBLES.clear)
        leidas, _ = self.leer(*filas)
        panel = [{"id": "ana", "prospecto": "Ana Soto", "resultado": "Cerró", "monto_usd": 1300},
                 {"id": "beto", "prospecto": "Beto Ruiz", "resultado": "No cerró", "monto_usd": None}]
        borradas = []

        def rest(metodo, recurso, *a, **k):
            if metodo == "DELETE":
                borradas.extend(recurso.split("in.(")[1].rstrip(")").split(","))
        with mock.patch.object(fa, "rest", rest), mock.patch.object(fa, "leer", lambda *a: panel), \
                contextlib.redirect_stdout(io.StringIO()):
            fa.cargar_setter(leidas)
        return leidas, borradas

    CARO = {"Fecha": "14-12-2026", "Prospecto": "Caro Paz"}

    def test_una_fecha_ilegible_solo_protege_a_esa_persona(self):
        for fecha in ("ayer", "", "  "):  # M4: vaciar la celda es lo mismo que escribirla mal
            with self.subTest(fecha=fecha):
                filas, borradas = self.cargar(self.CARO, {"Fecha": fecha, "Prospecto": "ana  soto", "Resultado": "Cerró"})
                self.assertEqual((len(filas), len(fa.fx.FILAS_ILEGIBLES), borradas), (1, 1, ["beto"]))

    def test_sin_fecha_ni_nombre_protege_a_la_del_mismo_resultado_y_monto(self):
        _, borradas = self.cargar(self.CARO, {"Resultado": "Cerró", "Monto ($)": "$1,300"})
        self.assertEqual(borradas, ["beto"])

    def test_un_total_en_la_columna_fecha_no_frena_el_borrado(self):
        # M5: corregir "Ana Soto" por "Ana Sotto" dejaba las dos ventas mientras existiera el total.
        filas, borradas = self.cargar({"Fecha": "14-12-2026", "Prospecto": "Ana Sotto", "Resultado": "Cerró", "Monto ($)": "1300"},
                                      {"Fecha": "TOTAL DIC", "Monto ($)": "1300"})
        self.assertEqual((len(filas), len(fa.fx.FILAS_ILEGIBLES), borradas), (1, 1, ["ana", "beto"]))

    def test_una_fila_en_blanco_no_es_ilegible(self):
        self.cargar(self.CARO, {}, {"Fuente del lead": "Anuncio"})
        self.assertEqual(fa.fx.FILAS_ILEGIBLES, [])

    def test_verificar_acepta_la_fila_conservada_y_ninguna_otra(self):
        self.addCleanup(fa.fx.FILAS_ILEGIBLES.clear)
        fa.fx.FILAS_ILEGIBLES.append({"fila": 3, "prospecto": "Beto Ruiz", "resultado": "", "monto": None})
        caro = {**FILA_SHEET, "prospecto": "Caro Paz"}
        bien = [{"id": fa.filas_setter([caro])[0]["id"], "prospecto": "Caro Paz", "resultado": "Cerró", "monto_usd": 1300},
                {"id": "beto", "prospecto": "Beto Ruiz", "resultado": "Cerró", "monto_usd": 900}]
        otra = [*bien, {"id": "ana", "prospecto": "Ana Soto", "resultado": "Cerró", "monto_usd": 5}]
        self.assertEqual([Corrida().correr([caro], {}, panel=p)[0] for p in (bien, otra)], [0, 1])


class AvisoDeCitas(unittest.TestCase):
    def correr(self, metodo, opps, **extra):
        citas, guardado = [cita("Ana Soto", "2026-12-14T16:00")], []
        self.marcas = marcas = []
        filas = [fila("Ana Soto", "2026-12-14", "Cerró", monto=1300)]

        def ghl(m, ruta, cuerpo=None):
            if m != "GET":
                raise AssertionError("escribió en GHL") if metodo == "citas" else None
            return {"pipelines": [{"name": sg.PIPELINE, "id": "pipe"}], "tasks": []}
        with mock.patch.object(v, "traer_todo", lambda a: (filas, ETAPAS, opps, [], {}, v.decidir(citas, filas, opps, ETAPAS, AHORA))), \
                mock.patch.object(v, "guardar_panel", lambda d, a: guardado.extend(d) or True), \
                mock.patch.object(v, "aplicar_cambio", lambda r, *a: None), mock.patch.object(fa, "cargar_setter"), \
                mock.patch.object(fa, "rest", lambda *a: marcas.append(a)), \
                mock.patch.object(sg, "ghl", ghl), contextlib.redirect_stdout(io.StringIO()):
            codigo = v.actualizar_citas() if metodo == "citas" else v.vigilar(True)
        return codigo, guardado

    def test_actualiza_el_panel_sin_escribir_en_ghl(self):
        codigo, guardado = self.correr("citas", {"Ana Soto": [opp()]})
        self.assertEqual((codigo, guardado[0]["estado"]), (0, "con_resultado"))
        self.assertEqual(self.marcas, [])  # no cuenta como vigía

    def test_el_vigia_deja_anotada_su_hora(self):
        self.correr("vigia", {"Ana Soto": [opp()]})
        (metodo, tabla, filas, _), = self.marcas
        self.assertEqual((metodo, tabla, filas[0]["clave"]), ("POST", "config", v.ULTIMO))

    def test_informa_cuantas_creo_para_que_el_paso_siguiente_espere(self):
        for opps, creadas in (({}, "1"), ({"Ana Soto": [opp()]}, "0")):
            with self.subTest(creadas), tempfile.TemporaryDirectory() as d:
                ruta = pathlib.Path(d) / "salida"
                with mock.patch.dict(os.environ, {"GITHUB_OUTPUT": str(ruta)}):
                    self.correr("vigia", opps)
                self.assertEqual(ruta.read_text(), f"ghl=ok\ncreadas={creadas}\n")


class SetterAGhl(unittest.TestCase):
    def test_la_falla_de_una_persona_no_corta_a_las_demas(self):
        personas = ["Ana Soto", "Beto Ruiz"]
        opps = [{"id": p[0], "pipelineId": "pipe", "pipelineStageId": "ag", "createdAt": "2026-12-10T12:00:00Z",
                 "lastStageChangeAt": "2026-12-10T12:00:00Z", "monetaryValue": 0, "contact": {"id": p, "name": p}} for p in personas]
        escrito = []

        def ghl(metodo, ruta, cuerpo=None):
            if metodo == "GET":
                return {"pipelines": [{"name": sg.PIPELINE, "id": "pipe", "stages": [{"id": k, "name": e} for k, e in ETAPAS.items()]}]}
            if ruta.endswith("/A"):
                raise RuntimeError("PUT /x: HTTP 500 Ana Soto")
            escrito.append(ruta)
        salida = io.StringIO()
        with mock.patch.object(sg, "ghl", ghl), mock.patch.object(sg.fx, "descargar_setter", lambda: True), \
                mock.patch.object(sg.fx, "leer_setter", lambda: [fila(p, "2026-12-14", "No cerró") for p in personas]), \
                mock.patch.object(sg.fx, "ghl_oportunidades", lambda d: opps), mock.patch.object(sys, "argv", ["x", "--aplicar"]), \
                mock.patch.dict(os.environ, EN_ACTIONS), contextlib.redirect_stdout(salida):
            codigo = sg.main()
        self.assertEqual((codigo, escrito), (1, ["/opportunities/B"]))
        self.assertIn("[FALLA HTTP 500] etapa movida: 1", salida.getvalue())
        self.assertNotIn("Ana", salida.getvalue())

    # Una persona por cada camino que imprime: (nombre, resultado, asistió, monto, su oportunidad).
    PERSONAS = [
        ("Ana Soto", "Cerró", "Sí", 3127.0, {"pipelineStageId": "ce"}),                     # completa el monto
        ("Beto Ruiz", "Cerró", "Sí", 4219.0, {"pipelineStageId": "ag"}),                    # mueve la etapa
        ("Caro Paz", "Cerró", "Sí", 5333.0, None),                                          # crea la oportunidad
        ("Dino Vega", "Cerró", "Sí", 6447.0, None),                                         # compró y no está en GHL
        ("Elsa Mora", "Seguimiento", "Sí", None, {"pipelineStageId": "ag"}),
        ("Fito Lira", "No cerró", "Sí", None, {"createdAt": "2026-03-02T12:00:00Z"}),       # agenda de otra época
        ("Gina Rojo", "", "No", None, {"pipelineStageId": "ag"}),
    ]

    def correr_todas(self, entorno):
        fechas = {p[0]: f"2026-12-{10 + i}" for i, p in enumerate(self.PERSONAS)}
        opps = [{"id": n, "pipelineId": "pipe", "pipelineStageId": "ag", "createdAt": "2026-12-09T12:00:00Z",
                 "lastStageChangeAt": "2026-12-09T12:00:00Z", "monetaryValue": 0, "contact": {"id": n, "name": n}, **o}
                for n, _, _, _, o in self.PERSONAS if o]
        filas = [fila(n, fechas[n], r, a, m) for n, r, a, m, _ in self.PERSONAS]

        def ghl(metodo, ruta, cuerpo=None):
            if "pipelines" in ruta:
                return {"pipelines": [{"name": sg.PIPELINE, "id": "pipe", "stages": [{"id": k, "name": e} for k, e in ETAPAS.items()]}]}
            return {"contacts": [{"id": "c", "contactName": "Caro Paz"}] if "Caro" in ruta else []}
        salida = io.StringIO()
        with mock.patch.object(sg, "ghl", ghl), mock.patch.object(sg.fx, "descargar_setter", lambda: True), \
                mock.patch.object(sg.fx, "leer_setter", lambda: filas), mock.patch.object(sg.fx, "ghl_oportunidades", lambda d: opps), \
                mock.patch.object(sys, "argv", ["x", "--aplicar"]), mock.patch.dict(os.environ, entorno), \
                contextlib.redirect_stdout(salida), contextlib.redirect_stderr(salida):
            self.assertEqual(sg.main(), 0)
        return salida.getvalue(), fechas

    def test_el_log_publico_no_lleva_fecha_monto_ni_resultado_de_nadie(self):
        texto, fechas = self.correr_todas(EN_ACTIONS)
        for nombre, resultado, _, monto, o in self.PERSONAS:
            datos = [fechas[nombre], dt.date.fromisoformat(fechas[nombre]).strftime("%d-%m"), *nombre.split(), (o or {}).get("createdAt", "")[:10],
                     resultado, *([f"{monto:.0f}", f"{monto:,.0f}"] if monto else [])]
            for dato in filter(None, [*datos, "No asistió"]):
                with self.subTest(dato):
                    self.assertNotIn(dato, texto)
        for linea in ("[hecho] etapa movida: 3", "[hecho] monto completado: 1", "[hecho] oportunidad creada: 1",
                      "[revisar] compró y no está en GHL: 1", "[revisar] la oportunidad de GHL es de otra época: 1"):
            self.assertIn(linea, texto)

    def test_a_mano_muestra_el_detalle(self):
        texto, _ = self.correr_todas({})
        self.assertIn("2026-12-10 Ana Soto: (Cerró) monto vacío → 3,127", texto)


class LogsPublicos(unittest.TestCase):
    def test_el_cuerpo_de_un_error_solo_se_ve_a_mano(self):
        with mock.patch.dict(os.environ, EN_ACTIONS):
            self.assertEqual(fa.fx.detalle_error("Failing row contains (Ana Soto)"), "")

    def test_el_log_de_espia_no_nombra_la_cuenta(self):
        self.assertEqual(comp.sin_usuario("Instagram no reconoce a @fulana.fit. Revisa", "fulana.fit"), "Instagram no reconoce a la cuenta. Revisa")


class Competencia(unittest.TestCase):
    """El job diario estuvo rojo el 15 y 16-dic-2026 por una cuenta de Espía."""

    def correr(self, cuentas, propias=(), caidas=()):
        marcas, self.texto = [], io.StringIO()

        def rest(recurso, cuerpo=None, metodo="GET", prefer=None):
            if recurso.startswith("cuenta_vigilada?select"):
                return [{"id": u, "username": u} for u in cuentas]
            if recurso.startswith("cuenta?select=id&username"):
                return [{"id": "1"}] if any(f"eq.{u}&" in recurso for u in propias) else []
            if metodo == "PATCH":
                marcas.append((recurso.split("eq.")[1], cuerpo["estado"]))
            return []
        ok = {"name": "X", "followers_count": 48213, "media": {"data": []}}
        with mock.patch.object(comp, "rest", rest), mock.patch.object(comp.time, "sleep"), \
                mock.patch.object(comp, "_descubrir", lambda u, n: (None, "Invalid user id") if u in caidas else (ok, None)), \
                mock.patch.object(sys, "argv", ["x", "--todos"]), contextlib.redirect_stdout(self.texto):
            return comp.main(), dict(marcas)

    def test_cuenta_que_ya_es_propia_no_corta_la_corrida(self):
        codigo, marcas = self.correr(["uno", "marcelo", "dos"], propias=["marcelo"])
        self.assertEqual((codigo, marcas), (0, {"uno": "listo", "marcelo": "error", "dos": "listo"}))

    def test_el_diario_del_25_al_29_de_diciembre(self):
        # 7 listas, una que Instagram no reconoce y una propia: main salía con 1 por la octava.
        cuentas = [f"c{i}" for i in range(1, 8)] + ["rota", "propia"]
        codigo, marcas = self.correr(cuentas, propias=["propia"], caidas=["rota"])
        self.assertEqual((codigo, marcas["rota"], marcas["c7"]), (0, "error", "listo"))

    def test_el_log_no_da_los_seguidores_de_la_cuenta(self):
        self.correr(["uno"])
        self.assertNotIn("48,213", self.texto.getvalue())

    def test_un_competidor_caido_no_es_rojo_pero_todos_si(self):
        self.assertEqual(self.correr(["uno", "dos"], caidas=["uno"])[0], 0)
        self.assertEqual(self.correr(["uno", "dos"], caidas=["uno", "dos"])[0], 1)


class GhlSimulado:
    """GHL a nivel de red: reemplaza a fx.http_json. `opps` y `contactos` son las filas que existen."""

    def __init__(self, opps=0, contactos=0, citas=1, romper=None):
        fecha = lambda i: (dt.datetime(2026, 12, 14, 12) - dt.timedelta(hours=i)).isoformat() + ".000Z"  # noqa: E731
        self.opps = [{"id": f"o{i}", "createdAt": fecha(i), "pipelineStageId": "ag", "contactId": f"c{i}", "name": "X"} for i in range(opps)]
        self.contactos = [{"id": f"c{i}", "dateAdded": fecha(i)} for i in range(contactos)]
        self.citas, self.romper, self.escrituras, self.pedidos = citas, romper, [], 0

    def __call__(self, url, headers=None, data=None):
        self.pedidos += 1
        q = dict(fa.fx.urllib.parse.parse_qsl(url.partition("?")[2]))
        if "/opportunities/pipelines" in url:
            r = {"pipelines": [{"name": sg.PIPELINE, "id": "pipe", "stages": [{"id": k, "name": e} for k, e in ETAPAS.items()]}]}
        elif "/opportunities/search" in url:
            desde = next((i + 1 for i, o in enumerate(self.opps) if o["id"] == q.get("startAfterId")), 0)
            lote = self.opps[desde:desde + 100]
            r = {"opportunities": lote, "meta": {"total": len(self.opps), **({"startAfter": 1, "startAfterId": lote[-1]["id"]} if lote else {})}}
        elif "/contacts/search" in url:
            n = (data["page"] - 1) * 100
            r = {"contacts": self.contactos[n:n + 100], "total": len(self.contactos)}
        elif "/calendars/events" in url:
            r = {"events": [{"id": f"e{i}", "contactId": f"c{i}", "title": "Ana Soto - Llamada", "startTime": "2026-12-14T16:00:00-03:00",
                             "endTime": "2026-12-14T17:00:00-03:00", "appointmentStatus": "confirmed"} for i in range(self.citas)]}
        elif "/calendars/" in url:
            r = {"calendars": [{"id": "cal", "name": "Cal", "isActive": True}]}
        else:
            r = {"tasks": []}
        return self.romper(self, url, data, r) if self.romper else r


class GhlIncompleto(unittest.TestCase):
    """Un 200 de GHL con menos filas de las que existen no puede pasar por bueno."""

    @staticmethod
    def pagina(url, data):
        return data["page"] if data else 1 + ("startAfterId" in url)

    def leer(self, ghl, que):
        with mock.patch.object(fa.fx, "http_json", ghl), mock.patch.object(fa.fx.time, "sleep"):
            return fa.fx.ghl_oportunidades("2000-01-01") if que == "opps" else fa.fx.ghl_contactos("2026-09-01", "2026-12-15")

    def test_lee_todas_las_paginas(self):
        for que in ("opps", "contactos"):
            for n in (1, 100, 250):
                with self.subTest(que=que, n=n):
                    self.assertEqual(len(self.leer(GhlSimulado(**{que: n}), que)), n)

    def test_vacia_cortada_o_sin_total_es_un_error(self):
        clave = {"opps": "opportunities", "contactos": "contacts"}
        for que in clave:
            def vaciar(g, url, data, r):
                return {**r, clave[que]: []}

            def solo_cuerpo_vacio(g, url, data, r):
                return {clave[que]: []}

            def cortar(g, url, data, r):
                return {**r, clave[que]: []} if self.pagina(url, data) == 2 else r

            def recortar(g, url, data, r):
                return {**r, clave[que]: r[clave[que]][:40]}

            def sin_total(g, url, data, r):
                return {**{k: x for k, x in r.items() if k != "total"}, "meta": {**r.get("meta", {}), "total": None}}
            for romper in (vaciar, solo_cuerpo_vacio, cortar, sin_total, recortar):
                with self.subTest(que=que, caso=romper.__name__), self.assertRaises(fa.fx.RespuestaIncompleta):
                    self.leer(GhlSimulado(**{que: 250}, romper=romper), que)

    def test_un_corte_pasajero_se_relee(self):
        for que, clave in (("opps", "opportunities"), ("contactos", "contacts")):
            with self.subTest(que):
                cortes = []

                def romper(g, url, data, r):
                    if self.pagina(url, data) == 2 and not cortes:
                        cortes.append(1)
                        return {**r, clave: []}
                    return r
                self.assertEqual(len(self.leer(GhlSimulado(**{que: 250}, romper=romper), que)), 250)

    def test_lo_que_entra_durante_la_lectura_no_repite_ni_falla(self):
        # B3: el contacto nuevo corre las páginas y el último de una vuelve primero en la siguiente.
        def entra(g, url, data, r):
            if g.pedidos == 1:
                g.contactos.insert(0, {"id": "nuevo", "dateAdded": "2026-12-14T13:00:00.000Z"})
            return r
        ids = [c["id"] for c in self.leer(GhlSimulado(contactos=250, romper=entra), "contactos")]
        self.assertEqual((len(ids), len(set(ids))), (250, 250))

    def test_lo_que_se_borra_durante_la_lectura_no_es_un_error(self):
        def sale(g, url, data, r):
            if g.pedidos == 1:
                (g.contactos or g.opps).pop(0)
            return r
        for que in ("opps", "contactos"):
            with self.subTest(que):
                self.assertGreaterEqual(len(self.leer(GhlSimulado(**{que: 250}, romper=sale), que)), 249)

    def test_etapas_vacias_son_un_error(self):
        with mock.patch.object(fa.fx, "http_json", lambda *a: {}), self.assertRaises(fa.fx.RespuestaIncompleta):
            fa.fx.ghl_etapas()

    def test_una_lista_cortada_no_borra_el_panel(self):
        for que, tabla in (("opps", "negocio_agenda"), ("contactos", "negocio_lead")):
            with self.subTest(tabla):
                clave = {"opps": "opportunities", "contactos": "contacts"}[que]
                ghl = GhlSimulado(opps=250, contactos=250, romper=lambda g, url, data, r: {**r, clave: []}
                                  if clave in r and self.pagina(url, data) == 2 else r)
                escrito = []
                with mock.patch.object(fa.fx, "http_json", ghl), mock.patch.object(fa.fx.time, "sleep"), \
                        mock.patch.object(fa, "rest", lambda m, r, *a, **k: escrito.append(r.split("?")[0])), \
                        mock.patch.object(fa, "leer", lambda *a: [{"id": "vieja"}]), mock.patch.object(fa.fx, "descargar_setter", lambda: False), \
                        contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                    self.assertEqual(fa.cargar_ventas("2026-09-01"), 2)
                self.assertNotIn(tabla, escrito)
                self.assertNotIn("negocio_carga", escrito)

    def vigia(self, ghl, f):
        """Corre el vigía de verdad, con una venta en el sheet. Devuelve lo que escribió en GHL y en la base."""
        en_ghl, en_base = [], []

        def abrir(req, timeout=None):
            en_ghl.append((req.get_method(), req.full_url.split(".com")[1]))
            return contextlib.nullcontext(io.BytesIO(b"{}"))

        class Reloj(dt.datetime):
            @classmethod
            def now(cls, tz=None):
                return AHORA
        with mock.patch.object(fa.fx, "http_json", ghl), mock.patch.object(fa.fx.time, "sleep"), \
                mock.patch.object(fa.fx, "descargar_setter", lambda: True), \
                mock.patch.object(fa.fx, "leer_setter", lambda: [FILA_SHEET]), mock.patch.object(v.dt, "datetime", Reloj), \
                mock.patch.object(fa.fx.urllib.request, "urlopen", abrir), \
                mock.patch.object(fa, "rest", lambda m, r, *a, **k: en_base.append((m, r.split("?")[0]))), \
                mock.patch.object(fa, "leer", lambda *a: [{"id": "vieja"}]), mock.patch.object(sys, "argv", ["x", "--aplicar"]), \
                contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            try:
                f()
            except fa.fx.RespuestaIncompleta:
                return "incompleta", en_ghl, en_base
        return "bien", en_ghl, en_base

    def test_con_la_lista_vacia_nadie_crea_oportunidades(self):
        # A1. Con GHL sano, Ana ya tiene su oportunidad y el vigía la mueve.
        estado, en_ghl, _ = self.vigia(GhlSimulado(opps=250), lambda: v.vigilar(True))
        self.assertEqual((estado, en_ghl), ("bien", [("PUT", "/opportunities/o0")]))
        for f in (lambda: v.vigilar(True), sg.main):
            for vacia in ({"opportunities": []}, {"opportunities": [], "meta": {"total": 0}}):
                with self.subTest(vacia):
                    ghl = GhlSimulado(opps=250, romper=lambda g, url, data, r: vacia if "opportunities" in r else
                                      {"contacts": [{"id": "c0", "contactName": "Ana Soto"}]} if "/contacts/?" in url else r)
                    self.assertEqual(self.vigia(ghl, f), ("incompleta", [], []))

    def test_un_calendario_sin_citas_no_borra_el_panel(self):
        dos = {"calendars": [{"id": i, "name": i, "isActive": True} for i in ("bueno", "caido")]}
        casos = (lambda g, u, d, r: {} if "events" in r else r,
                 lambda g, u, d, r: {"events": []} if "events" in r else r,
                 # Uno responde bien y el otro sin `events`: sus citas se borrarían como si no existieran.
                 lambda g, u, d, r: dos if "calendars" in r else {} if "calendarId=caido" in u else r)
        for romper in casos:
            for f in (v.actualizar_citas, lambda: v.vigilar(True)):
                self.assertEqual(self.vigia(GhlSimulado(opps=1, romper=romper), f), ("incompleta", [], []))


class Turno(unittest.TestCase):
    """GitHub guarda una sola corrida en espera: un aviso puede reemplazar a la del vigía."""

    def turno(self, marca, pedido=False):
        def leer(tabla, consulta, orden):
            if isinstance(marca, Exception):
                raise marca
            self.assertEqual((tabla, orden), ("config", "clave"))
            return [] if marca is None else [{"valor": (AHORA - dt.timedelta(minutes=marca)).timestamp()}]
        with mock.patch.object(fa, "leer", leer), contextlib.redirect_stderr(io.StringIO()):
            return v.toca_vigia(pedido, AHORA)

    def test_un_aviso_lo_hace_solo_si_el_vigia_esta_atrasado(self):
        self.assertEqual([self.turno(m) for m in (1, 29, 31, 600, None)], [False, False, True, True, True])

    def test_el_reloj_siempre(self):
        self.assertTrue(self.turno(1, pedido=True))

    def test_sin_poder_leer_la_marca_un_aviso_no_escribe_en_ghl(self):
        self.assertFalse(self.turno(RuntimeError("HTTP 500")))
        self.assertTrue(self.turno(RuntimeError("HTTP 500"), pedido=True))

    def test_una_seguidilla_de_avisos_no_deja_al_vigia_sin_correr(self):
        # La del reloj se pierde siempre en la espera: corren solo avisos, uno por minuto durante 3 horas.
        marca, corrio = [], []
        with mock.patch.object(fa, "leer", lambda *a: marca[-1:]), \
                mock.patch.object(fa, "rest", lambda m, r, filas, p: marca.append(json.loads(json.dumps(filas[0])))):
            for minuto in range(180):
                ahora = AHORA + dt.timedelta(minutes=minuto)
                if v.toca_vigia(False, ahora):
                    v.marcar_vigia(ahora)
                    corrio.append(minuto)
        self.assertEqual(corrio, [0, 31, 62, 93, 124, 155])

    def test_el_paso_informa_al_workflow(self):
        for pedido, atrasado, esperado in (("true", False, "true"), ("false", True, "true"), ("false", False, "false")):
            with self.subTest(pedido=pedido, atrasado=atrasado), tempfile.TemporaryDirectory() as d:
                ruta = pathlib.Path(d) / "salida"
                with mock.patch.dict(os.environ, {"GITHUB_OUTPUT": str(ruta), "VIGIA": pedido}), \
                        mock.patch.object(fa, "leer", lambda *a: [] if atrasado else [{"valor": dt.datetime.now().timestamp()}]), \
                        mock.patch.object(sys, "argv", ["x", "--turno"]), contextlib.redirect_stdout(io.StringIO()):
                    self.assertEqual(v.main(), 0)
                self.assertEqual(ruta.read_text(), f"vigia={esperado}\n")


class Workflow(unittest.TestCase):
    TEXTO = (TOOLS.parent.parent / ".github/workflows/sync-ventas.yml").read_text(encoding="utf-8")
    PASOS = {p.split("\n")[0].strip(): p for p in TEXTO.split("      - name: ")[1:]}

    def condicion(self, paso):
        return re.search(r"^        if: \$\{\{ (.*) \}\}$", paso, re.M).group(1)

    def test_nadie_escribe_en_ghl_si_ghl_no_se_leyo_entero(self):
        escriben = [p for p in self.PASOS.values() if "--aplicar" in "".join(li for li in p.split("\n") if "python3" in li)]
        self.assertEqual(len(escriben), 2)
        for p in escriben:
            self.assertIn("steps.panel.outputs.ghl == 'ok'", self.condicion(p))
        self.assertIn("steps.vigia.outputs.ghl == 'ok'", self.condicion(escriben[1]))
        self.assertIn("id: panel", self.PASOS["Panel al día (sheet y GHL)"])

    def test_el_vigia_depende_del_turno_y_un_aviso_espera_antes(self):
        for nombre, p in self.PASOS.items():
            if "vigia_llamadas.py --aplicar" in p or "--verificar" in p or "setter_a_ghl" in p:
                self.assertIn("steps.turno.outputs.vigia == 'true'", self.condicion(p), nombre)
        pausa = next(p for n, p in self.PASOS.items() if n.startswith("Pausa"))
        self.assertIn("env.VIGIA != 'true'", self.condicion(pausa))
        self.assertLess(self.TEXTO.index("run: sleep 60"), self.TEXTO.index("vigia_llamadas.py --aplicar"))


if __name__ == "__main__":
    unittest.main()

"""Evals del vigía: cada caso salió de una llamada real (nombres cambiados).

    python3 -m unittest discover -s ingesta/pruebas

No usa red ni credenciales. `test_mutacion_*` rompe la regla a propósito y
exige que el caso falle: un eval que no puede fallar no prueba nada.
"""
import contextlib
import datetime as dt
import io
import os
import pathlib
import sys
import tempfile
import types
import unittest
from unittest import mock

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
                mock.patch.object(fa, "leer", lambda *a: panel), \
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
    def test_nombre_oculto_solo_en_actions(self):
        s = fila("Ana Soto", "2026-12-14")
        with mock.patch.dict(os.environ, {"GITHUB_ACTIONS": "true"}):
            self.assertNotIn("Ana", sg.quien(s))

    def test_sincronizar_nunca_vacia_la_tabla(self):
        pasos = []
        with mock.patch.object(fa, "upsert", lambda t, f: pasos.append("upsert")), \
                mock.patch.object(fa, "leer", lambda *a: [{"id": "1"}, {"id": "vieja"}]), \
                mock.patch.object(fa, "rest", lambda m, r, *a, **k: pasos.append((m, r))):
            fa.sincronizar("t", "x=1", [{"id": "1"}])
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

    def test_una_fecha_ilegible_no_borra_la_llamada_que_ya_estaba(self):
        filas, err = self.leer({"Fecha": "14-12-2026", "Prospecto": "Ana Soto"}, {"Fecha": "ayer", "Prospecto": "Beto Ruiz"})
        self.assertEqual((len(filas), fa.fx.FILAS_ILEGIBLES), (1, [3]))
        self.assertIn("fila 3", err)
        self.assertNotIn("Beto", err)
        pasos = []
        with mock.patch.object(fa, "rest", lambda m, r, *a, **k: pasos.append(m)), \
                mock.patch.object(fa, "leer", lambda *a: [{"id": "vieja"}]), contextlib.redirect_stdout(io.StringIO()):
            fa.cargar_setter(filas)
            self.assertNotIn("DELETE", pasos)
            fa.fx.FILAS_ILEGIBLES.clear()
            fa.cargar_setter(filas)
        self.assertIn("DELETE", pasos)


class AvisoDeCitas(unittest.TestCase):
    def correr(self, metodo, opps, **extra):
        citas, guardado = [cita("Ana Soto", "2026-12-14T16:00")], []
        filas = [fila("Ana Soto", "2026-12-14", "Cerró", monto=1300)]

        def ghl(m, ruta, cuerpo=None):
            if m != "GET":
                raise AssertionError("escribió en GHL") if metodo == "citas" else None
            return {"pipelines": [{"name": sg.PIPELINE, "id": "pipe"}], "tasks": []}
        with mock.patch.object(v, "traer_todo", lambda a: (filas, ETAPAS, opps, [], {}, v.decidir(citas, filas, opps, ETAPAS, AHORA))), \
                mock.patch.object(v, "guardar_panel", lambda d, a: guardado.extend(d) or True), \
                mock.patch.object(v, "aplicar_cambio", lambda r, *a: None), mock.patch.object(fa, "cargar_setter"), \
                mock.patch.object(sg, "ghl", ghl), contextlib.redirect_stdout(io.StringIO()):
            codigo = v.actualizar_citas() if metodo == "citas" else v.vigilar(True)
        return codigo, guardado

    def test_actualiza_el_panel_sin_escribir_en_ghl(self):
        codigo, guardado = self.correr("citas", {"Ana Soto": [opp()]})
        self.assertEqual((codigo, guardado[0]["estado"]), (0, "con_resultado"))

    def test_informa_cuantas_creo_para_que_el_paso_siguiente_espere(self):
        for opps, creadas in (({}, "1"), ({"Ana Soto": [opp()]}, "0")):
            with self.subTest(creadas), tempfile.TemporaryDirectory() as d:
                ruta = pathlib.Path(d) / "salida"
                with mock.patch.dict(os.environ, {"GITHUB_OUTPUT": str(ruta)}):
                    self.correr("vigia", opps)
                self.assertEqual(ruta.read_text(), f"creadas={creadas}\n")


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
                mock.patch.dict(os.environ, {"GITHUB_ACTIONS": "true"}), contextlib.redirect_stdout(salida):
            codigo = sg.main()
        self.assertEqual((codigo, escrito), (1, ["/opportunities/B"]))
        self.assertIn("FALLA HTTP 500", salida.getvalue())
        self.assertNotIn("Ana", salida.getvalue())


class LogsPublicos(unittest.TestCase):
    def test_el_cuerpo_de_un_error_solo_se_ve_a_mano(self):
        with mock.patch.dict(os.environ, {"GITHUB_ACTIONS": "true"}):
            self.assertEqual(fa.fx.detalle_error("Failing row contains (Ana Soto)"), "")

    def test_el_log_de_espia_no_nombra_la_cuenta(self):
        self.assertEqual(comp.sin_usuario("Instagram no reconoce a @fulana.fit. Revisa", "fulana.fit"), "Instagram no reconoce a la cuenta. Revisa")


class Competencia(unittest.TestCase):
    """El job diario estuvo rojo el 15 y 16-dic-2026 por una cuenta de Espía."""

    def correr(self, cuentas, propias=(), caidas=()):
        marcas = []

        def rest(recurso, cuerpo=None, metodo="GET", prefer=None):
            if recurso.startswith("cuenta_vigilada?select"):
                return [{"id": u, "username": u} for u in cuentas]
            if recurso.startswith("cuenta?select=id&username"):
                return [{"id": "1"}] if any(f"eq.{u}&" in recurso for u in propias) else []
            if metodo == "PATCH":
                marcas.append((recurso.split("eq.")[1], cuerpo["estado"]))
            return []
        ok = {"name": "X", "followers_count": 10, "media": {"data": []}}
        with mock.patch.object(comp, "rest", rest), mock.patch.object(comp.time, "sleep"), \
                mock.patch.object(comp, "_descubrir", lambda u, n: (None, "Invalid user id") if u in caidas else (ok, None)), \
                mock.patch.object(sys, "argv", ["x", "--todos"]), contextlib.redirect_stdout(io.StringIO()):
            return comp.main(), dict(marcas)

    def test_cuenta_que_ya_es_propia_no_corta_la_corrida(self):
        codigo, marcas = self.correr(["uno", "marcelo", "dos"], propias=["marcelo"])
        self.assertEqual((codigo, marcas), (0, {"uno": "listo", "marcelo": "error", "dos": "listo"}))

    def test_el_diario_del_25_al_29_de_diciembre(self):
        # 7 listas, una que Instagram no reconoce y una propia: main salía con 1 por la octava.
        cuentas = [f"c{i}" for i in range(1, 8)] + ["rota", "propia"]
        codigo, marcas = self.correr(cuentas, propias=["propia"], caidas=["rota"])
        self.assertEqual((codigo, marcas["rota"], marcas["c7"]), (0, "error", "listo"))

    def test_un_competidor_caido_no_es_rojo_pero_todos_si(self):
        self.assertEqual(self.correr(["uno", "dos"], caidas=["uno"])[0], 0)
        self.assertEqual(self.correr(["uno", "dos"], caidas=["uno", "dos"])[0], 1)


if __name__ == "__main__":
    unittest.main()

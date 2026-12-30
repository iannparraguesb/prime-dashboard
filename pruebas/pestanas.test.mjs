/**
 * NIVEL 1 — lo que calculan las pestañas antes de mostrar, sin red. Cada caso
 * viene de un numero o un texto que la pantalla mostraba mal (2026-12-30).
 */
import test, { before, describe } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { createElement as h } from "react";
import { renderToStaticMarkup as render } from "react-dom/server";

register("./_hook.mjs", import.meta.url);

let aud, anu, sec, comp, Historias, Audiencia, Anuncios, Calendario;
before(async () => {
  aud = await import("../src/lib/audiencia.ts");
  anu = await import("../src/lib/anuncios.ts");
  sec = await import("../src/lib/secuencias.ts");
  comp = await import("../src/lib/competencia.ts");
  ({ Historias } = await import("../src/views/Historias.tsx"));
  ({ Audiencia } = await import("../src/views/Audiencia.tsx"));
  ({ Anuncios } = await import("../src/views/Anuncios.tsx"));
  ({ Calendario } = await import("../src/views/Calendario.tsx"));
});

const texto = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("Tu audiencia", () => {
  const cortes = {
    paises: { CL: 660, AR: 340 },
    ciudades: { "Santiago, Santiago Metropolitan Region": 320, "Lima, Lima Region": 80 },
    edad: { "25-34": 500, "13-17": 10, "65+": 90, "18-24": 400 },
    genero: { F: 750, M: 200, U: 50 },
  };
  const base = () => aud.baseConocida(Object.values(cortes));

  test("el porcentaje de una ciudad es sobre todas las personas, no sobre la lista recortada", () => {
    assert.equal(base(), 1000);
    const [santiago] = aud.filasDe("ciudad", cortes.ciudades, base());
    assert.equal(santiago.pct, 32); // sobre la suma de ciudades daba 80
    assert.equal(santiago.nombre, "Santiago");
  });

  test("países y géneros en palabras; la edad en su orden natural", () => {
    assert.deepEqual(aud.filasDe("pais", cortes.paises, base()).map((f) => f.nombre), ["Chile", "Argentina"]);
    assert.deepEqual(aud.filasDe("genero", cortes.genero, base()).map((f) => f.nombre), ["Mujeres", "Hombres", "Sin especificar"]);
    assert.deepEqual(aud.filasDe("edad", cortes.edad, base()).map((f) => f.nombre), ["13 a 17", "18 a 24", "25 a 34", "65+"]);
  });

  test("dos ciudades con el mismo nombre conservan su región; un corte vacío no divide por cero", () => {
    const r = aud.filasDe("ciudad", { "Córdoba, Córdoba": 3, "Córdoba, Andalucía": 2 }, 5).map((f) => f.nombre);
    assert.deepEqual(r, ["Córdoba (Córdoba)", "Córdoba (Andalucía)"]);
    assert.deepEqual(aud.filasDe("pais", {}, 0), []);
    assert.equal(aud.filasDe("pais", { CL: 1 }, 0)[0].pct, null);
  });

  test("sin demografía explica qué hacer y no muestra nombres internos", () => {
    const vacia = { ciudades: {}, paises: {}, edad: {}, genero: {}, seguidores: null, nota: "instagram_manage_insights vigente" };
    const t = texto(render(h(Audiencia, { d: { audiencia: vacia } })));
    assert.match(t, /100 seguidores/);
    assert.doesNotMatch(t, /instagram_manage_insights/);
  });
});

describe("Anuncios", () => {
  const ad = (id, costo, conversaciones, extra = {}) => ({
    id, nombre: id, campana: "c", conjunto: "x", estado: "ADSET_PAUSED", permalink: null, es_dark_post: true, moneda: "CLP",
    gasto: 1000, impresiones: 1, alcance: 1, clicks: 1, clicks_enlace: 1, ctr: 1, cpm: 1, frecuencia: 1.2, conversaciones,
    costo_por_conversacion: costo, costo_por_click: 1, retencion_video: null, fecha_snapshot: null, ...extra,
  });

  test("ordenar por costo no premia a un anuncio con una sola conversación", () => {
    const filas = [ad("uno", 200, 1), ad("sin", null, 0), ad("solido", 380, 250), ad("caro", 900, 40)];
    assert.deepEqual(anu.ordenarAnuncios(filas, "costo_por_conversacion").map((a) => a.id), ["solido", "caro", "uno", "sin"]);
    assert.deepEqual(anu.ordenarAnuncios(filas, "conversaciones").map((a) => a.id), ["solido", "caro", "uno", "sin"]);
  });

  test("el estado de Meta se lee en español y uno nuevo no se oculta", () => {
    assert.equal(anu.nombreEstado("ADSET_PAUSED"), "Conjunto pausado");
    assert.equal(anu.nombreEstado("ALGO_NUEVO"), "ALGO_NUEVO");
    assert.equal(anu.nombreEstado(null), "Sin estado");
  });

  test("la lista llega por tandas y la moneda va separada del monto", () => {
    const filas = Array.from({ length: 60 }, (_, k) => ad(`a${k}`, 100 + k, 20));
    const d = { anuncios: { filas, campanas: [], monedas: ["CLP"], nota: "" } };
    const html = render(h(Anuncios, { d }));
    assert.equal(html.match(/class="ads-card"/g).length, 24);
    assert.match(texto(html), /Ver más anuncios \( ?36 ?\)/);
    assert.match(html, /60\.000<span class="kpi-moneda"> CLP<\/span>/);
    assert.doesNotMatch(texto(html), /ADSET_PAUSED/);
  });

  test("sin anuncios no le pide a nadie correr un script", () => {
    const t = texto(render(h(Anuncios, { d: { anuncios: { filas: [], campanas: [], monedas: [], nota: "" } } })));
    assert.doesNotMatch(t, /python/);
  });
});

describe("Historias", () => {
  const hist = (id, haceHoras, extra = {}) => ({
    id, hora: new Date(Date.now() - haceHoras * 3_600_000).toISOString(), alcance: 100, permalink: null, formato: "IMAGE", thumb: null,
    respuestas: 0, navegacion: null, visitas_perfil: 1, seguidores_ganados: 0, interacciones: null, visita_perfil_pct: 1, metricas_faltantes: [], ...extra,
  });

  test("'últimas 24 horas' cuenta las de las últimas 24 horas, no todas las guardadas", () => {
    const filas = [hist("a", 2), hist("b", 23), hist("c", 25), hist("d", 900), hist("sin-hora", 0, { hora: null }), hist("futura", -3)];
    assert.equal(sec.historiasVigentes(filas, new Date()), 2);
    const d = { historias: { capturadas: null, activas: filas.length, filas, nota: "Sin una corrida diaria de ig_dump.py" } };
    const t = texto(render(h(Historias, { d })));
    assert.match(t, /Últimas 24 horas 2 historias activas/);
    assert.doesNotMatch(t, /ig_dump/);
  });

  test("una historia suelta no se ofrece como secuencia", () => {
    const filas = [hist("sola", 30), hist("x1", 60), hist("x2", 60.1)];
    const html = render(h(Historias, { d: { historias: { capturadas: null, activas: 3, filas, nota: "" } } }));
    assert.equal(html.match(/class="chip"/g).length, 1);
  });

  test("si Instagram falla no se le habla al alumno de tokens", () => {
    const t = texto(render(h(Historias, { d: { historias: { capturadas: null, activas: 0, filas: [], nota: "", error: "token" } } })));
    assert.match(t, /No pudimos leer tus historias/);
    assert.doesNotMatch(t, /token|manage_insights/);
  });
});

describe("Espía y Calendario", () => {
  test("cuántas veces lo normal, sin precisión falsa", () => {
    assert.equal(comp.vecesTexto(1.84), "1,8x");
    assert.equal(comp.vecesTexto(33.6), "34x");
    assert.equal(comp.vecesTexto(335.6), "más de 100x");
  });

  test("cada miniatura del calendario se nombra por su texto, no solo por el día", () => {
    const p = { id: "1", fecha: "2026-10-05", permalink: null, tipo: "REELS", formato: "REEL", thumb: null, primera_linea: "Mi reel", guardado_pct: null, multiplicador: null, apto_ranking: true, pide_palabra_clave: null };
    assert.match(render(h(Calendario, { d: { calendario: [p] } })), /aria-label="Publicación del 5: Mi reel"/);
  });
});

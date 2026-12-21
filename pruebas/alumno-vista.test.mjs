/**
 * NIVEL 1 — lo que VE un alumno, sin red ni Supabase.
 *
 * Renderiza las vistas reales (Resumen, Publicaciones y el arbol de estados) con
 * datos de ejemplo y revisa el HTML que le llega al alumno en cada situacion:
 * recien conectado, sincronizado sin publicaciones, con datos al dia, con datos
 * viejos y sin publicar hace dias. Es la pasada "como alumno" que no se puede
 * hacer en el navegador sin una cuenta de alumno real.
 *
 * Reglas que cubre: NCE-063 (Bienvenida), NCE-064 (a quien recurrir),
 * NCE-068/069 (en_proceso vs sin_publicaciones), y que lo del equipo
 * (ventas, metas) no aparezca en la vista del alumno.
 */
import test, { before, describe } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register("./_hook.mjs", import.meta.url);

let render, h, Resumen, Piezas, Vista, hoyEnChile;
before(async () => {
  ({ renderToStaticMarkup: render } = await import("react-dom/server"));
  ({ createElement: h } = await import("react"));
  ({ Resumen } = await import("../src/views/Resumen.tsx"));
  ({ Piezas } = await import("../src/views/Piezas.tsx"));
  ({ Vista } = await import("../src/components/states.tsx"));
  ({ hoyEnChile } = await import("../src/lib/tareas.ts"));
});

/** Fecha YYYY-MM-DD n dias antes de hoy (en Chile, como el panel). */
const diasAtras = (n) => {
  const t = Date.parse(`${hoyEnChile()}T12:00:00Z`) - n * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
};

const pieza = (fecha, i = 0) => ({
  id: `p-${fecha}-${i}`, fecha, permalink: "https://www.instagram.com/p/prueba/", tipo: "REELS", formato: "REELS",
  thumb: null, primera_linea: "Pieza de prueba de la alumna", guardado_pct: 2, multiplicador: 1, apto_ranking: true,
  alcance: 1200, vistas: 2400, guardados: 24, likes: 60, comentarios: 6, compartidos: 3,
});

/** Un analisis de alumno con lo minimo que leen las vistas. */
function analisis({ calendario = [], estado, snapshot = hoyEnChile(), ultima } = {}) {
  return {
    generado: new Date().toISOString(),
    cuenta: {
      username: "alumna_prueba", nombre: "Alumna de prueba", followers_count: 1250, media_count: calendario.length, foto: null,
      seguidores_historial: [{ fecha: diasAtras(20), seguidores: 1200 }, { fecha: diasAtras(10), seguidores: 1230 }, { fecha: diasAtras(0), seguidores: 1250 }],
    },
    snapshot, piso_alcance: 500, ventana_meses: 12, n_total: calendario.length, n_con_alcance: calendario.length, n_solidos: 0,
    base_por_formato: {}, rankings: { todas: [] }, calendario, por_pilar: {}, correlaciones: {},
    audiencia: { ciudades: {}, paises: {}, edad: {}, genero: {}, seguidores: null, nota: null },
    historias: { capturadas: null, activas: 0, filas: [], nota: "" },
    competencia: { cuentas: {}, nota: "" },
    mesa: { propuestas: [], criterio: "" },
    ...(estado ? { estado_sincronizacion: estado } : {}),
    ...(ultima !== undefined ? { ultima_publicacion: ultima } : {}),
  };
}

const comoAlumno = (d) => render(h(Resumen, { d, equipo: false, jwt: null, admin: false }));
const texto = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("Resumen del alumno: antes de tener datos", () => {
  test("recién conectado: 'Sincronizando' y la Bienvenida", () => {
    const t = texto(comoAlumno(analisis({ estado: "en_proceso" })));
    assert.match(t, /Sincronizando tu Instagram/);
    assert.match(t, /Te damos la bienvenida a tu panel/);
    assert.doesNotMatch(t, /Todavía no hay publicaciones en tu cuenta/);
  });

  test("ya sincronizó y no tiene publicaciones: no se le promete 'en las próximas horas' (NCE-068)", () => {
    const t = texto(comoAlumno(analisis({ estado: "sin_publicaciones" })));
    assert.match(t, /Todavía no hay publicaciones en tu cuenta/);
    assert.match(t, /un reel, un carrusel o una foto/);
    assert.doesNotMatch(t, /Sincronizando/);
    assert.doesNotMatch(t, /próximas horas/);
  });

  test("la Bienvenida es solo del alumno: el equipo no la ve", () => {
    const t = texto(render(h(Resumen, { d: analisis({ estado: "sin_publicaciones" }), equipo: true, jwt: null, admin: true })));
    assert.doesNotMatch(t, /Te damos la bienvenida/);
  });

  test("el botón de la Bienvenida existe para cerrarla (el foco al cerrar lo cubre NCE-063)", () => {
    const html = comoAlumno(analisis({ estado: "en_proceso" }));
    assert.match(html, /<button[^>]*>Entendido<\/button>/);
  });
});

describe("Resumen del alumno con datos", () => {
  test("6 días sin publicar: tarea con destino del alumno, nada del equipo", () => {
    const fecha = diasAtras(6);
    const t = comoAlumno(analisis({ calendario: [pieza(fecha), pieza(diasAtras(12), 1)], ultima: fecha }));
    const plano = texto(t);
    assert.match(plano, /Para hacer hoy · 1 cosa/);
    assert.match(plano, /Llevas 6 días sin publicar/);
    assert.match(t, /href="#piezas"[^>]*>Ver lo que funcionó/);
    // Lo del equipo no aparece en la vista del alumno.
    assert.doesNotMatch(plano, /Configura las metas/);
    assert.doesNotMatch(plano, /Facturación del mes/);
    assert.doesNotMatch(plano, /Ver ideas/);
  });

  test("datos viejos: va primero, lleva a Mi Instagram y dice a quién escribir (NCE-064)", () => {
    const t = comoAlumno(analisis({ calendario: [pieza(diasAtras(9))], snapshot: diasAtras(5), ultima: diasAtras(9) }));
    const plano = texto(t);
    assert.match(plano, /Los datos de Instagram son del/);
    assert.match(plano, /escríbele al equipo de Prime Club/);
    assert.match(t, /href="#instagram"/);
    // Con datos congelados no se calcula "días sin publicar".
    assert.doesNotMatch(plano, /días sin publicar/);
  });

  test("al día: 'Estás al día', sin 'Revisando' (el alumno no espera ventas)", () => {
    const t = texto(comoAlumno(analisis({ calendario: [pieza(diasAtras(1))], ultima: diasAtras(1) })));
    assert.match(t, /Estás al día/);
    assert.doesNotMatch(t, /Revisando tus pendientes/);
  });

  test("la última publicación llega sin el recorte de 180 días: hace meses sigue siendo tarea", () => {
    const t = texto(comoAlumno(analisis({ calendario: [], ultima: diasAtras(200) })));
    assert.match(t, /Llevas 200 días sin publicar/);
  });

  test("la tarjeta de seguidores describe la serie para lector de pantalla", () => {
    const html = comoAlumno(analisis({ calendario: [pieza(diasAtras(1))], ultima: diasAtras(1) }));
    assert.match(html, /aria-label="Seguidores, últimos 30 días: de 1\.200/);
    assert.match(texto(html), /1\.250/);
  });
});

describe("Publicaciones del alumno", () => {
  // Piezas lee los filtros de la URL al montar; en Node basta una URL vacia.
  // (Los efectos no corren en un render de servidor.)
  before(() => { globalThis.window ??= { location: { search: "", hash: "#piezas" } }; });
  test("sincronizado sin publicaciones: 'Sin publicaciones', no 'amplía los filtros' (NCE-069)", () => {
    const t = texto(render(h(Piezas, { d: analisis({ estado: "sin_publicaciones" }), rol: "alumno", jwt: null })));
    assert.match(t, /Todavía no hay publicaciones en tu cuenta/);
    assert.doesNotMatch(t, /filtros/i);
  });

  test("recién conectado: 'Sincronizando'", () => {
    const t = texto(render(h(Piezas, { d: analisis({ estado: "en_proceso" }), rol: "alumno", jwt: null })));
    assert.match(t, /Sincronizando tu Instagram/);
  });
});

describe("Estados del alumno (Vista)", () => {
  const estado = (extra) => ({ datos: null, error: null, aviso: null, cargando: false, primeraCarga: false, actualizado: null, recargar() {}, ...extra });

  test("un vacío se anuncia como estado, no como error rojo (NCE-068)", () => {
    const html = render(h(Vista, { estado: estado({ aviso: { error: "Conecta tu Instagram para ver tus datos." } }), children: () => null }));
    assert.match(html, /role="status"/);
    assert.match(html, /Conecta tu Instagram para ver tus datos\./);
    assert.match(html, /Volver a comprobar/);
    assert.doesNotMatch(html, /No se pudieron cargar los datos/);
    // Sin comando de terminal: eso es solo para el equipo.
    assert.doesNotMatch(html, /raíz del repo/);
  });

  test("mientras reintenta, el botón dice 'Comprobando…' y queda deshabilitado", () => {
    const html = render(h(Vista, { estado: estado({ aviso: { error: "Todavía no hay datos." }, cargando: true }), children: () => null }));
    assert.match(html, /disabled=""[^>]*>.*Comprobando…/s);
  });
});

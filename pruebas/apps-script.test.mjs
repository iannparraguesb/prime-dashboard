// ingesta/apps-script/aviso_panel.gs con los servicios de Google simulados y un reloj falso.
// Lo que importa: una ráfaga da un solo aviso, y siempre hay un aviso después de la última edición.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const CODIGO = await readFile(new URL("../ingesta/apps-script/aviso_panel.gs", import.meta.url), "utf8");
const GID = 1202835348;

/** `durante`: ediciones que ocurren mientras otra ejecución duerme, como [ms, función]. */
function google({ durante = [], alEnviar = null, estados = [202], props = { HOOK_VENTAS_SECRET: "secreto" } } = {}) {
  let ahora = 1_000_000;
  const avisos = [], triggers = [], pendientes = durante.map(([ms, f]) => [ahora + ms, f]).sort((a, b) => a[0] - b[0]);
  const g = {
    avisos, triggers, props, inicio: ahora, get ahora() { return ahora; },
    editar: (gid = GID) => g.c.alEditar({ range: { getSheet: () => ({ getSheetId: () => gid }) } }),
  };
  /** Las ediciones que llegan cuando ya nadie está esperando. */
  g.seguir = () => { while (pendientes.length) { const [t, f] = pendientes.shift(); ahora = Math.max(ahora, t); f(g); } };
  const nuevo = (f) => {
    const t = { getHandlerFunction: () => f, forSpreadsheet: () => t, onEdit: () => t, onChange: () => t, create: () => triggers.push(t) };
    return t;
  };
  g.c = vm.createContext({
    console: { log() {} },
    Date: { now: () => ahora },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (k) => props[k] ?? null, setProperty: (k, v) => { props[k] = v; }, deleteProperty: (k) => { delete props[k]; } }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Utilities: { sleep(ms) {
      const fin = ahora + ms;
      while (pendientes.length && pendientes[0][0] <= fin) { const [t, f] = pendientes.shift(); ahora = Math.max(ahora, t); f(g); }
      ahora = Math.max(ahora, fin);
    } },
    UrlFetchApp: { fetch(url, op) {
      avisos.push({ t: ahora, url, op });
      if (alEnviar && avisos.length === 1) alEnviar(g);
      const e = estados[Math.min(avisos.length - 1, estados.length - 1)];
      if (e === "caido") throw new Error("DNS error");
      return { getResponseCode: () => e };
    } },
    SpreadsheetApp: { getActive: () => ({}) },
    ScriptApp: { getProjectTriggers: () => [...triggers], newTrigger: nuevo, deleteTrigger: (t) => triggers.splice(triggers.indexOf(t), 1) },
  });
  vm.runInContext(CODIGO, g.c);
  return g;
}

test("una edición: un aviso a los 8 segundos, con el secreto en la cabecera y sin datos del sheet", () => {
  const g = google();
  g.editar();
  assert.equal(g.avisos.length, 1);
  assert.equal(g.avisos[0].t - g.inicio, 8000);
  assert.equal(g.avisos[0].url, "https://app.primeclubacademy.io/api/hooks/ventas");
  assert.equal(g.avisos[0].op.headers["x-hook-secret"], "secreto");
  assert.equal(g.avisos[0].op.payload, undefined);
});

test("una ráfaga da un solo aviso, después de la última edición", () => {
  const g = google({ durante: [2000, 6000, 13000].map((ms) => [ms, (x) => x.editar()]) });
  g.editar();
  assert.deepEqual(g.avisos.map((a) => a.t - g.inicio), [21000]);
});

test("editar sin parar no posterga el aviso para siempre, y la última edición también se avisa", () => {
  const veces = Array.from({ length: 30 }, (_, i) => (i + 1) * 3000);  // 90 segundos seguidos
  const g = google({ durante: veces.map((ms) => [ms, (x) => x.editar()]) });
  g.editar(); g.seguir();
  const t = g.avisos.map((a) => a.t - g.inicio);
  assert.ok(t.length >= 2 && t.length <= 4, `avisos: ${t}`);
  assert.ok(Math.min(...t) <= 53000, "el primero sale aunque sigan editando");
  assert.ok(Math.max(...t) >= 90000, "hay uno después de la última edición");
  assert.equal(g.props.ESPERANDO, undefined);
});

test("una edición justo mientras sale el aviso produce otro: no se pierde", () => {
  const g = google({ alEnviar: (x) => x.editar() });
  g.editar();
  assert.equal(g.avisos.length, 2);
});

test("una espera que se cayó no deja mudo al sheet", () => {
  const g = google({ props: { HOOK_VENTAS_SECRET: "secreto", ESPERANDO: String(1_000_000 - 90_000) } });
  g.editar();
  assert.equal(g.avisos.length, 1);
});

test("otra pestaña y los cambios de formato no avisan; borrar una fila sí", () => {
  const g = google();
  g.editar(999);
  g.c.alCambiar({ changeType: "FORMAT" });
  g.c.alCambiar({ changeType: "EDIT" });
  assert.equal(g.avisos.length, 0);
  g.c.alCambiar({ changeType: "REMOVE_ROW" });
  assert.equal(g.avisos.length, 1);
});

test("reintenta si el panel está ocupado o caído, y con el secreto malo falla de inmediato", () => {
  const g = google({ estados: [503, "caido", 202] });
  g.editar();
  assert.equal(g.avisos.length, 3);
  const malo = google({ estados: [401] });
  assert.throws(() => malo.editar(), /HOOK_VENTAS_SECRET/);
  assert.equal(malo.avisos.length, 1);
  const caido = google({ estados: [503] });
  assert.throws(() => caido.editar(), /respondió 503/);
  assert.equal(caido.avisos.length, 3);
});

test("instalar dos veces no duplica triggers, y exige el secreto", () => {
  const g = google();
  g.c.instalar(); g.c.instalar();
  assert.deepEqual(g.triggers.map((t) => t.getHandlerFunction()), ["alEditar", "alCambiar"]);
  assert.throws(() => google({ props: {} }).c.instalar(), /Falta HOOK_VENTAS_SECRET/);
});

test("el gid es el mismo que lee la ingesta", async () => {
  const py = await readFile(new URL("../ingesta/tools/finanzas_excel.py", import.meta.url), "utf8");
  assert.equal(py.match(/SHEET_SETTER_GID = "(\d+)"/)[1], CODIGO.match(/GID_LLAMADAS = (\d+)/)[1]);
});

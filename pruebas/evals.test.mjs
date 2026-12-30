// Eval de los evals: cada chequeo de scripts/evals.mjs tiene que FALLAR cuando se
// planta el error que dice atrapar, y PASAR en un repo limpio. Un chequeo que
// nunca falla da una falsa sensacion de seguridad.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../scripts/evals.mjs", import.meta.url));

const LIMPIO = {
  "package.json": JSON.stringify({ scripts: { "test:unit": "node --test pruebas/a.test.mjs", "test:integration": "" } }),
  "pruebas/a.test.mjs": "",
  "supabase/migrations/0001_base.sql": `
    create table if not exists public.cosa (id int primary key, cuenta_id text);
    alter table public.cosa enable row level security;
    drop policy if exists cosa_lee on public.cosa;
    create policy cosa_lee on public.cosa for select to authenticated using (true);
    create or replace function public.f(p integer) returns int language sql security definer set search_path = '' as $$ select 1 $$;
    grant execute on function public.f(integer) to authenticated;
    create table if not exists public.dashboard_tarea (id int primary key, usuario_id uuid not null);
    alter table public.dashboard_tarea enable row level security;
  `,
  "server.mjs": [
    'traer("historia", `select=*&${deCuenta}`, jwt);',
    'const FORMATOS = ["historia", "reel"];',
    // Lectura con filtro de dueno; la escritura por id no es una lectura.
    'rest(`dashboard_tarea?select=*&usuario_id=eq.${id}`, { jwt });',
    'rest(`cosa?id=eq.${id}`, { metodo: "PATCH", jwt });',
    // Un error con estado, en varias lineas y con comas dentro del texto.
    'json(res, {\n  error: "Método no permitido, usa GET.",\n}, 405);',
    'json(res, { error: "Conecta tu Instagram.", vacio: true });',
    'json(res, { ok: true });',
    'function vacio() {\n  return {\n    error: "Todavía no hay publicaciones.",\n    vacio: true,\n  };\n}',
    "",
  ].join("\n"),
  "src/theme.css": [
    ":root { --prime-gold: #e8b03c; --prime-gold-pale: #fde6a8; --bg: #f6f3ec; --superficie: #ffffff; --superficie-alta: #f4f0e7; --acento: #a85f08; }",
    ':root[data-theme="dark"] { --bg: #070603; --superficie: #100c07; --superficie-alta: #191309; --acento: var(--prime-gold); }',
    ':root:not([data-theme="dark"]) { --bg: #fbfbfd; --superficie-alta: #f4f4f7; }',
    ":focus-visible { outline: 2px solid var(--acento); outline-offset: 2px; }",
    ".campo:focus-visible {\n  outline: none;\n  border-color: var(--acento);\n  box-shadow: 0 0 0 1px var(--acento);\n}",
    ".quitar:focus-visible { opacity: 1; }",
    "",
  ].join("\n"),
  "src/lib/notas.ts": "/** Una tanda se publica en minutos: es un comentario, no una promesa al usuario. */\nexport const X = 1;\n",
  "ingesta/tools/ig_alumnos.py": '"""Queda lista al instante: esto es un docstring."""\ndef rpc(a):\n    return post(\n        f"{URL}", data=json.dumps(a).encode())\nprint(f"  {etiqueta(con)}: listo")\n',
  "src/App.tsx": 'export const A = () => <><label>Nombre <input value={v} onChange={(e) => f(e)} /></label><input aria-label="x" /><img src="a" alt="" /></>;\n',
  ".env.example": "VITE_SUPABASE_URL=\nSUPABASE_SERVICE_KEY=\n",
};

function correr(cambios = {}, { enlaces = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "evals-"));
  try {
    for (const [ruta, contenido] of Object.entries({ ...LIMPIO, ...cambios })) {
      if (contenido === null) continue;
      mkdirSync(dirname(join(dir, ruta)), { recursive: true });
      writeFileSync(join(dir, ruta), contenido);
    }
    // Enlaces simbolicos sin versionar (p. ej. node_modules enlazado desde otro worktree).
    for (const [ruta, destino] of Object.entries(enlaces)) symlinkSync(join(dir, destino), join(dir, ruta));
    execFileSync("git", ["init", "-q"], { cwd: dir });
    const r = spawnSync(process.execPath, [SCRIPT, "--json"], { env: { ...process.env, EVALS_RAIZ: dir }, encoding: "utf8" });
    const salida = JSON.parse(r.stdout);
    return {
      codigo: r.status,
      fallan: salida.resultados.filter((x) => x.fallas.length).map((x) => x.id),
      avisan: salida.resultados.filter((x) => x.avisos?.length).map((x) => x.id),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const base = LIMPIO["supabase/migrations/0001_base.sql"];
const LIMPIO_TEMA = LIMPIO["src/theme.css"];

test("un repo limpio pasa todos los chequeos", () => {
  const r = correr();
  assert.deepEqual(r.fallan, []);
  assert.equal(r.codigo, 0);
});

const PLANTADOS = [
  ["pruebas-en-ci", { "pruebas/huerfana.test.mjs": "" }],
  ["migraciones-numeracion", { "supabase/migrations/0001_otra.sql": "select 1;" }],
  ["definer-search-path", { "supabase/migrations/0001_base.sql": base.replace(" set search_path = ''", "") }],
  ["policies-reaplicables", { "supabase/migrations/0001_base.sql": base.replace("drop policy if exists cosa_lee on public.cosa;", "") }],
  ["rls-en-tablas", { "supabase/migrations/0001_base.sql": base.replace("alter table public.cosa enable row level security;", "") }],
  ["sin-grants-anon", { "supabase/migrations/0001_base.sql": base + "\ngrant select on public.cosa to anon;" }],
  // NCE-054: un token pegado en un .sql con DDL queda en el log de Postgres.
  ["sql-sin-secretos-pegados", { "supabase/reloj.sql": "create schema if not exists reloj;\ndo $$ declare v_token text := 'PEGA_AQUI_EL_TOKEN'; begin perform 1; end $$;\n" }],
  ["sql-sin-secretos-pegados", { "supabase/reloj.sql": "select vault.create_secret('ghp_literal', 'gh_token', 'x');\n" }],
  ["firmas-de-funcion", { "supabase/migrations/0002_cambio.sql": "create or replace function public.f(p integer, q text default null) returns int language sql security definer set search_path = '' as $$ select 1 $$;" }],
  ["secretos-en-front", { "src/clave.ts": "const k = import.meta.env.VITE_SUPABASE_SERVICE_KEY;\n" }],
  ["secretos-en-front", { ".env.example": "VITE_IG_APP_SECRET=\n" }],
  // Armado por partes para que este archivo no contenga un JWT literal (lo marcaria el propio chequeo).
  ["secretos-versionados", { "notas.md": ["eyJ" + "hbGciOiJIUzI1NiJ9xx", "eyJ" + "yb2xlIjoic2VydmljZSJ9xx", "abcdefghijklmnop"].join(".") + "\n" }],
  ["secretos-versionados", { ".env": "X=1\n" }],
  ["consultas-por-cuenta", { "server.mjs": 'traer("historia_metrica", "select=*&order=fecha_snapshot.desc", jwt);\n' }],
  ["html-peligroso", { "src/Malo.tsx": "export const M = () => <div dangerouslySetInnerHTML={{ __html: x }} />;\n" }],
  ["ui-campos-con-nombre", { "src/Form.tsx": "export const F = () => <input value={v} onChange={(e) => f(e)} placeholder=\"Nombre\" />;\n" }],
  ["ui-promesas-de-tiempo", { "src/Espera.tsx": "export const E = () => <p>Tus datos llegan en menos de una hora.</p>;\n" }],
  ["ui-promesas-de-tiempo", { "backend/x.mjs": 'throw new HttpError(502, "Lo reintentamos en una hora.");\n' }],
  ["logs-publicos-sin-datos-de-alumnos", { "ingesta/tools/ig_alumnos.py": 'print(f"  ! {etiqueta(con)}: sin desglose "\n      f"{json.dumps(muestra)[:400]}")\n' }],
  ["logs-publicos-sin-datos-de-alumnos", { "ingesta/tools/ig_alumnos.py": 'print(f"  @{con.get(\'username\')}: listo")\n' }],
  ["ui-salida-protegida", { "src/Nav.tsx": 'export const N = () => <button onClick={() => void s.salir()}>Salir</button>;\n' }],
  ["logs-publicos-sin-datos-de-alumnos", { "ingesta/tools/ig_competencia.py": 'print(f"  ✅ @{u}: listo")\n' }],
  // El mensaje de error de Espia nombra a la cuenta: es para el panel, no para el log.
  ["logs-publicos-sin-datos-de-alumnos", { "ingesta/tools/ig_competencia.py": 'print(f"  x {etiqueta}: {err[:110]}")\n' }],
  ["logs-publicos-sin-datos-de-alumnos", { "ingesta/tools/setter_a_ghl.py": 'print(f"  [hecho] {s[\'prospecto\']}: {texto}")\n' }],
  ["ui-tokens-definidos", { "src/theme.css": LIMPIO["src/theme.css"] + ".boton { color: var(--fondo); }\n" }],
  ["ui-tokens-definidos", { "src/Caja.tsx": 'export const C = () => <p style={{ color: "var(--texto-9)" }}>x</p>;\n' }],
  ["ui-imagenes-con-alt", { "src/Img.tsx": 'export const I = () => <img src="a.png" />;\n' }],
  // NCE-049: la tabla con dueno sale de las migraciones, tambien por "add column".
  ["consultas-por-cuenta", { "server.mjs": "rest('dashboard_tarea?select=*&archivada=is.false&limit=200', {jwt});\n" }],
  ["consultas-por-cuenta", {
    "supabase/migrations/0002_lista.sql": "alter table public.cosa\n  add column if not exists workspace_id uuid;\n",
    "server.mjs": 'rest("cosa?select=*&order=id.desc", { jwt, metodo: "GET" });\n',
  }],
  // Elegir la columna en select= no es filtrar.
  ["consultas-por-cuenta", { "server.mjs": 'traer("dashboard_tarea", "select=id,usuario_id", jwt);\n' }],
  // Segunda vuelta (evaluador de seguridad): filtros que acotan por tipo, no por dueño.
  ["consultas-por-cuenta", { "server.mjs": 'traer("cosa", "select=*&cuenta_id=neq.17841", jwt);\n' }],
  ["consultas-por-cuenta", { "server.mjs": 'traer("cosa", "select=*&cuenta_id=not.is.null", jwt);\n' }],
  ["consultas-por-cuenta", { "server.mjs": 'traer("cosa", "select=*&cuenta_id=like.externa:*", jwt);\n' }],
  // Sin consulta: traer y si leen select=* por defecto.
  ["consultas-por-cuenta", { "server.mjs": 'traer("dashboard_tarea");\n' }],
  ["consultas-por-cuenta", { "server.mjs": 'si(necesita("plan"), "dashboard_tarea"),\n' }],
  // Tabla entre backticks, y una interpolacion que nombra la cuenta pero filtra otra columna.
  ["consultas-por-cuenta", { "server.mjs": "traer(`cosa`, \"select=*\", jwt);\n" }],
  ["consultas-por-cuenta", { "server.mjs": "traer(\"cosa\", `select=*&post_id=eq.${cuentaId}`, jwt);\n" }],
  // fetch directo a PostgREST, con la consulta en la URL o en un URLSearchParams sin dueño.
  ["consultas-por-cuenta", { "server.mjs": "const r = await fetch(`${SUPABASE_URL}/rest/v1/cosa?select=*`, { headers });\n" }],
  ["consultas-por-cuenta", { "server.mjs": "const q = new URLSearchParams({ select: '*', order: 'id.desc' });\nconst r = await fetch(`${SUPABASE_URL}/rest/v1/cosa?${q}`, {\n  headers,\n});\n" }],
  // Consulta en una variable que no filtra.
  ["consultas-por-cuenta", { "server.mjs": 'const consulta = "select=*";\ntraer("cosa", consulta, jwt);\n' }],
  // NCE-008
  ["json-error-con-estado", { "server.mjs": 'if (!cuentaId) return json(res, { error: "Conecta tu Instagram para ver tus datos." });\n' }],
  ["json-error-con-estado", { "server.mjs": 'return json(res, {\n  error: "No se pudo, reintenta.",\n  detalle: x,\n}, nuevo ? 201 : 200);\n' }],
  // NCE-068, con y sin tilde
  ["ui-vacio-no-es-error", { "server.mjs": 'return {\n  error: "Todavía no hay publicaciones disponibles para esta cuenta.",\n};\n' }],
  ["ui-vacio-no-es-error", { "backend/negocio.mjs": 'return { error: "Todavia no se cargaron datos de negocio.", comando: "x" };\n' }],
  // NCE-067: el dorado palido de antes (1,19:1 sobre el lienzo claro) y el dorado brillante de los campos.
  ["ui-contraste-foco", { "src/theme.css": LIMPIO_TEMA.replace("outline: 2px solid var(--acento)", "outline: 2px solid var(--prime-gold-pale)") }],
  ["ui-contraste-foco", { "src/theme.css": LIMPIO_TEMA.replace("border-color: var(--acento);\n  box-shadow: 0 0 0 1px var(--acento);", "border-color: #facd5c;") }],
  // Un bronce oscuro se ve sobre el marfil, pero no sobre el negro: el tema oscuro tambien cuenta.
  ["ui-contraste-foco", { "src/theme.css": LIMPIO_TEMA.replace("outline: 2px solid var(--acento)", "outline: 2px solid #5a3304") }],
  // Foco anulado sin reemplazo.
  ["ui-contraste-foco", { "src/theme.css": LIMPIO_TEMA + ".boton:focus-visible {\n  outline: none;\n}\n" }],
  ["ui-contraste-foco", { "src/theme.css": LIMPIO_TEMA + ".fila:focus-within { outline: 0; box-shadow: none; }\n" }],
];

for (const [id, cambios] of PLANTADOS) {
  test(`${id} atrapa el error plantado (${Object.keys(cambios).join(", ")})`, () => {
    const r = correr(cambios);
    assert.ok(r.fallan.includes(id), `esperaba que fallara ${id}; fallaron: ${r.fallan.join(", ") || "ninguno"}`);
    assert.equal(r.codigo, 1);
  });
}

test("eval-ok con motivo silencia la linea; sin motivo no", () => {
  const conMotivo = correr({ "src/Malo.tsx": "// eval-ok: html-peligroso texto fijo escrito por nosotros\nexport const M = () => <div dangerouslySetInnerHTML={{ __html: x }} />;\n" });
  assert.ok(!conMotivo.fallan.includes("html-peligroso"));
  const sinMotivo = correr({ "src/Malo.tsx": "// eval-ok: html-peligroso\nexport const M = () => <div dangerouslySetInnerHTML={{ __html: x }} />;\n" });
  assert.ok(sinMotivo.fallan.includes("html-peligroso"));
});

test("ui-contraste-foco: el foco con #a85f08 pasa en claro y un color sin resolver solo avisa", () => {
  const conAcento = correr({ "src/theme.css": LIMPIO_TEMA.replace("outline: 2px solid var(--acento)", "outline: 2px solid #a85f08") });
  assert.ok(!conAcento.fallan.includes("ui-contraste-foco"));
  const mezcla = correr({ "src/theme.css": LIMPIO_TEMA + ".x:focus-within { box-shadow: 0 0 0 4px color-mix(in srgb, var(--prime-gold) 22%, transparent); }\n" });
  assert.ok(!mezcla.fallan.includes("ui-contraste-foco"), "color-mix no es evaluable: no debe fallar");
  assert.ok(mezcla.avisan.includes("ui-contraste-foco"), "pero si debe avisar");
});

test("ui-contraste-foco: una regla solo del tema claro no se evalua contra el oscuro", () => {
  const r = correr({ "src/theme.css": LIMPIO_TEMA + ':root:not([data-theme="dark"]) .y:focus-visible { outline: 2px solid #a85f08; }\n' });
  assert.ok(!r.fallan.includes("ui-contraste-foco"));
});

test("json-error-con-estado: eval-ok con motivo silencia la llamada de varias lineas", () => {
  const r = correr({ "server.mjs": '// eval-ok: json-error-con-estado contrato viejo que lee la app movil\nreturn json(res, {\n  error: "x",\n});\n' });
  assert.ok(!r.fallan.includes("json-error-con-estado"));
});

test("ui-contraste-foco: outline: none con otro indicador no falla", () => {
  const conBorde = correr({ "src/theme.css": LIMPIO_TEMA + ".a:focus-visible { outline: none; border-color: var(--acento); }\n" });
  assert.ok(!conBorde.fallan.includes("ui-contraste-foco"));
  const conFondo = correr({ "src/theme.css": LIMPIO_TEMA + ".b:focus-visible { outline: none; background: var(--superficie-alta); }\n" });
  assert.ok(!conFondo.fallan.includes("ui-contraste-foco"));
  assert.ok(conFondo.avisan.includes("ui-contraste-foco"), "el fondo no se mide: debe avisar");
});

test("consultas-por-cuenta: reconoce los filtros de dueño validos", () => {
  const r = correr({ "server.mjs": [
    "traer(\"dashboard_tarea\", `select=*&or=(usuario_id.eq.${a},usuario_id.eq.${b})`, jwt);",
    "const deUsuario = `usuario_id=eq.${id}`;",
    "traer(`dashboard_tarea`, `select=*&${deUsuario}`, jwt);",
    "si(true, \"cosa\", `select=*&cuenta_id=in.(${ids})`);",
    "const q = new URLSearchParams({ select: '*', cuenta_id: `eq.${cuentaId}` });",
    "const r = await fetch(`${SUPABASE_URL}/rest/v1/cosa?${q}`, { headers });",
    "await fetch(`${SUPABASE_URL}/rest/v1/cosa?id=eq.1`, { method: \"DELETE\", headers });",
    "const consulta = `select=id&cuenta_id=eq.${cuentaId}`;",
    "traer(\"cosa\", consulta, jwt);",
    "",
  ].join("\n") });
  assert.ok(!r.fallan.includes("consultas-por-cuenta"), "un filtro positivo de dueño no debe fallar");
});

test("consultas-por-cuenta: workspace_id=is.null es la lista del equipo", () => {
  const r = correr({
    "supabase/migrations/0002_lista.sql": "alter table public.cosa add column if not exists workspace_id uuid;\n",
    "server.mjs": 'const deWorkspace = ws ? `workspace_id=eq.${ws}` : "workspace_id=is.null";\nrest(`cosa?select=*&${deWorkspace}`, { jwt });\nrest("cosa?select=*&workspace_id=is.null", { jwt });\n',
  });
  assert.ok(!r.fallan.includes("consultas-por-cuenta"));
});

test("secretos-versionados: un enlace a una carpeta sin versionar no tumba el chequeo", () => {
  // Un worktree nuevo enlaza node_modules desde otro: git lo lista como archivo sin
  // seguimiento, pero es una carpeta. Antes, leerlo daba EISDIR y el chequeo "se caia".
  const r = correr({}, { enlaces: { node_modules: "src" } });
  assert.ok(!r.fallan.includes("secretos-versionados"), JSON.stringify(r));
});

test("ui-tokens-definidos: un valor por defecto o un token puesto en style no falla", () => {
  const conDefecto = correr({ "src/theme.css": LIMPIO["src/theme.css"] + ".a { color: var(--otro, #111); }\n/* .b { color: var(--viejo); } */\n" });
  assert.ok(!conDefecto.fallan.includes("ui-tokens-definidos"));
  const enLinea = correr({ "src/Barra.tsx": 'export const B = () => <i style={{ "--ancho": "10%", width: "var(--ancho)" }} />;\n' });
  assert.ok(!enLinea.fallan.includes("ui-tokens-definidos"));
});

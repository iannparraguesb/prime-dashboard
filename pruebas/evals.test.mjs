// Eval de los evals: cada chequeo de scripts/evals.mjs tiene que FALLAR cuando se
// planta el error que dice atrapar, y PASAR en un repo limpio. Un chequeo que
// nunca falla da una falsa sensacion de seguridad.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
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
  `,
  "server.mjs": 'traer("historia", `select=*&${deCuenta}`, jwt);\nconst FORMATOS = ["historia", "reel"];\n',
  "src/lib/notas.ts": "/** Una tanda se publica en minutos: es un comentario, no una promesa al usuario. */\nexport const X = 1;\n",
  "ingesta/tools/ig_alumnos.py": '"""Queda lista al instante: esto es un docstring."""\ndef rpc(a):\n    return post(\n        f"{URL}", data=json.dumps(a).encode())\nprint(f"  {etiqueta(con)}: listo")\n',
  "src/App.tsx": 'export const A = () => <><label>Nombre <input value={v} onChange={(e) => f(e)} /></label><input aria-label="x" /><img src="a" alt="" /></>;\n',
  ".env.example": "VITE_SUPABASE_URL=\nSUPABASE_SERVICE_KEY=\n",
};

function correr(cambios = {}) {
  const dir = mkdtempSync(join(tmpdir(), "evals-"));
  try {
    for (const [ruta, contenido] of Object.entries({ ...LIMPIO, ...cambios })) {
      if (contenido === null) continue;
      mkdirSync(dirname(join(dir, ruta)), { recursive: true });
      writeFileSync(join(dir, ruta), contenido);
    }
    execFileSync("git", ["init", "-q"], { cwd: dir });
    const r = spawnSync(process.execPath, [SCRIPT, "--json"], { env: { ...process.env, EVALS_RAIZ: dir }, encoding: "utf8" });
    const salida = JSON.parse(r.stdout);
    return { codigo: r.status, fallan: salida.resultados.filter((x) => x.fallas.length).map((x) => x.id) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const base = LIMPIO["supabase/migrations/0001_base.sql"];

test("un repo limpio pasa todos los chequeos", () => {
  const r = correr();
  assert.deepEqual(r.fallan, []);
  assert.equal(r.codigo, 0);
});

const PLANTADOS = [
  ["pruebas-en-ci", { "pruebas/huerfana.test.mjs": "" }],
  ["migraciones-numeracion", { "supabase/migrations/0003_salto.sql": "select 1;" }],
  ["migraciones-numeracion", { "supabase/migrations/0001_otra.sql": "select 1;" }],
  ["definer-search-path", { "supabase/migrations/0001_base.sql": base.replace(" set search_path = ''", "") }],
  ["policies-reaplicables", { "supabase/migrations/0001_base.sql": base.replace("drop policy if exists cosa_lee on public.cosa;", "") }],
  ["rls-en-tablas", { "supabase/migrations/0001_base.sql": base.replace("alter table public.cosa enable row level security;", "") }],
  ["sin-grants-anon", { "supabase/migrations/0001_base.sql": base + "\ngrant select on public.cosa to anon;" }],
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
  ["ui-imagenes-con-alt", { "src/Img.tsx": 'export const I = () => <img src="a.png" />;\n' }],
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

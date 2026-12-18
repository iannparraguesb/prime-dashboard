#!/usr/bin/env node
// Coordinacion entre agentes: que nadie pise el trabajo de otro.
//
//   npm run agentes                         tablero: quien trabaja en que, y choques con este worktree
//   npm run agentes -- tomar "tarea" [archivo ...]   anunciar la tarea antes de empezar
//   npm run agentes -- soltar               liberar la tarea de este worktree (al abrir el PR o abandonar)
//   npm run agentes -- migracion            proximo numero de migracion libre en TODO el trabajo en curso
//
// Los choques se calculan con lo que cada worktree y cada PR abierto CAMBIO de verdad
// (git diff contra main + archivos nuevos), no solo con lo anunciado: anunciar sirve
// para avisar antes de tocar nada, el diff atrapa lo que nadie anuncio.
//
// El registro vive en el directorio git comun (compartido por todos los worktrees de
// esta maquina) y no se versiona. `npm run agentes` sale con 1 si hay choques.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { join, resolve } from "node:path";

const git = (args, cwd = process.cwd()) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const intentar = (fn, porDefecto) => { try { return fn(); } catch { return porDefecto; } };

const AQUI = resolve(git(["rev-parse", "--show-toplevel"]));
const COMUN = resolve(AQUI, git(["rev-parse", "--git-common-dir"]));
const REGISTRO = join(COMUN, "prime-agentes.json");
const BASE = intentar(() => (git(["rev-parse", "--verify", "-q", "main"]), "main"), "origin/main");
const MIGRACION = /^supabase\/migrations\/(\d{4})_[^/]+\.sql$/;
// Archivos que casi todo feature toca: un choque ahi no es raro, pero hay que repartirse secciones.
const COMPARTIDOS = new Set(["server.mjs", "src/theme.css", "package.json", "package-lock.json", "src/App.tsx"]);

function leerRegistro() {
  const r = intentar(() => JSON.parse(readFileSync(REGISTRO, "utf8")), {});
  // Un worktree borrado no puede seguir reservando nada.
  return Object.fromEntries(Object.entries(r).filter(([wt]) => existsSync(wt)));
}
function guardarRegistro(r) {
  const tmp = `${REGISTRO}.${process.pid}`;
  writeFileSync(tmp, JSON.stringify(r, null, 2));
  renameSync(tmp, REGISTRO); // atomico: dos agentes escribiendo a la vez no dejan un JSON roto
}

function worktrees() {
  const salida = [];
  let actual = null;
  for (const linea of git(["worktree", "list", "--porcelain"]).split("\n")) {
    if (linea.startsWith("worktree ")) salida.push((actual = { ruta: resolve(linea.slice(9)), rama: "(sin rama)" }));
    else if (linea.startsWith("branch ") && actual) actual.rama = linea.slice(7).replace("refs/heads/", "");
  }
  return salida.filter((w) => existsSync(w.ruta));
}

function cambiosDe(ruta) {
  return intentar(() => {
    const mb = git(["merge-base", "HEAD", BASE], ruta);
    const tocados = git(["diff", "--name-only", mb], ruta).split("\n");
    const nuevos = git(["ls-files", "--others", "--exclude-standard"], ruta).split("\n");
    return [...new Set([...tocados, ...nuevos].filter(Boolean))];
  }, []);
}

function prsAbiertos() {
  return intentar(() => {
    const out = execFileSync("gh", ["pr", "list", "--state", "open", "--limit", "50", "--json", "number,title,headRefName,files"], { encoding: "utf8", timeout: 20000, stdio: ["ignore", "pipe", "ignore"] });
    return JSON.parse(out).map((p) => ({ nombre: `PR #${p.number} (${p.headRefName})`, rama: p.headRefName, titulo: p.title, archivos: (p.files ?? []).map((f) => f.path) }));
  }, null);
}

function fuentes() {
  const registro = leerRegistro();
  const lista = worktrees().map((w) => ({
    nombre: w.ruta === AQUI ? `${w.rama} (este worktree)` : w.rama,
    ruta: w.ruta,
    rama: w.rama,
    propio: w.ruta === AQUI,
    tarea: registro[w.ruta]?.tarea ?? null,
    desde: registro[w.ruta]?.desde ?? null,
    anunciados: registro[w.ruta]?.archivos ?? [],
    archivos: cambiosDe(w.ruta),
  }));
  const ramasLocales = new Set(lista.map((f) => f.rama));
  const prs = prsAbiertos();
  // Un PR cuya rama ya esta en un worktree local se ve por su diff local, mas fresco.
  for (const p of prs ?? []) if (!ramasLocales.has(p.rama)) lista.push({ ...p, propio: false, tarea: p.titulo, anunciados: [] });
  return { lista, prs };
}

function migracionesEnMain() {
  return intentar(() => git(["ls-tree", "--name-only", `${BASE}:supabase/migrations`]).split("\n").filter((f) => f.endsWith(".sql")), []);
}

function proximaMigracion(lista) {
  const numeros = [
    ...migracionesEnMain().map((f) => Number(f.slice(0, 4))),
    ...lista.flatMap((f) => [...f.archivos, ...f.anunciados]).map((a) => MIGRACION.exec(a)?.[1]).filter(Boolean).map(Number),
  ];
  return String((numeros.length ? Math.max(...numeros) : 0) + 1).padStart(4, "0");
}

function choques(lista) {
  const propio = lista.find((f) => f.propio);
  if (!propio) return [];
  const mios = new Set([...propio.archivos, ...propio.anunciados]);
  const enMain = new Set(migracionesEnMain().map((f) => `supabase/migrations/${f}`));
  const numMios = new Map([...mios].filter((a) => MIGRACION.test(a) && !enMain.has(a)).map((a) => [MIGRACION.exec(a)[1], a]));
  const salida = [];
  for (const otro of lista.filter((f) => !f.propio)) {
    const suyos = [...new Set([...otro.archivos, ...otro.anunciados])];
    const comunes = suyos.filter((a) => mios.has(a));
    if (comunes.length) salida.push({ con: otro.nombre, tipo: "archivos", detalle: comunes.map((a) => (COMPARTIDOS.has(a) ? `${a} (compartido: repartirse secciones)` : a)) });
    for (const a of suyos) {
      const n = MIGRACION.exec(a)?.[1];
      if (n && numMios.has(n) && numMios.get(n) !== a) salida.push({ con: otro.nombre, tipo: "migracion", detalle: [`ambos usan el numero ${n}: ${numMios.get(n)} y ${a}`] });
    }
  }
  return salida;
}

const [comando = "estado", ...resto] = process.argv.slice(2);

if (comando === "tomar") {
  const [tarea, ...archivos] = resto;
  if (!tarea) { console.error('Uso: npm run agentes -- tomar "que vas a hacer" [archivo ...]'); process.exit(2); }
  const r = leerRegistro();
  const rama = intentar(() => git(["branch", "--show-current"]), "");
  r[AQUI] = { tarea, rama, archivos, desde: new Date().toISOString() };
  guardarRegistro(r);
  console.log(`Tarea anunciada para ${rama || AQUI}: ${tarea}`);
  const c = choques(fuentes().lista);
  if (c.length) { console.log("\nOJO, ya hay trabajo en curso sobre lo mismo:"); for (const x of c) console.log(`  - ${x.con}: ${x.detalle.join(", ")}`); process.exit(1); }
} else if (comando === "soltar") {
  const r = leerRegistro();
  delete r[AQUI];
  guardarRegistro(r);
  console.log("Tarea liberada.");
} else if (comando === "migracion") {
  console.log(proximaMigracion(fuentes().lista));
} else if (comando === "estado") {
  const { lista, prs } = fuentes();
  console.log("Trabajo en curso (worktrees de esta maquina y PRs abiertos):\n");
  for (const f of lista) {
    const edad = f.desde ? ` · desde ${f.desde.slice(0, 16).replace("T", " ")}` : "";
    console.log(`• ${f.nombre}${f.tarea ? ` — ${f.tarea}` : " — (sin tarea anunciada)"}${edad}`);
    if (f.archivos.length) console.log(`    ${f.archivos.length} archivo(s): ${f.archivos.slice(0, 8).join(", ")}${f.archivos.length > 8 ? ", …" : ""}`);
  }
  if (prs === null) console.log("\n(No se pudieron leer los PRs abiertos: falta `gh` o no hay sesion. Solo se compararon worktrees locales.)");
  console.log(`\nProxima migracion libre: ${proximaMigracion(lista)}`);
  const c = choques(lista);
  if (c.length) {
    console.log("\n✖ Choques con este worktree:");
    for (const x of c) console.log(`  - [${x.tipo}] con ${x.con}: ${x.detalle.join(", ")}`);
    console.log("\nAntes de seguir: coordina con ese trabajo (esperar su merge, repartirse secciones o renumerar la migracion).");
    process.exit(1);
  }
  console.log("\n✔ Sin choques con este worktree.");
} else {
  console.error(`Comando desconocido: ${comando}. Usa: estado | tomar | soltar | migracion`);
  process.exit(2);
}

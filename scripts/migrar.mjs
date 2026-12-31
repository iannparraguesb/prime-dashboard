#!/usr/bin/env node
// Aplica en la base las migraciones de supabase/migrations/ que todavia no estan
// registradas. Lo corre .github/workflows/migraciones.yml al llegar algo a main.
// Guia: docs/migraciones.md.
//
//   node scripts/migrar.mjs           aplica lo pendiente
//   node scripts/migrar.mjs --plan    solo muestra lo pendiente; no cambia nada
//
// Necesita SUPABASE_DB_URL (cadena de conexion de Postgres) y `psql` en el PATH.
//
// Por que hay una linea base. Hasta la 0022 las migraciones se pegaron a mano en
// el editor SQL, sin registro. Varias de esas NO se pueden volver a aplicar: 0013,
// 0017 y 0021 deshacen cambios posteriores (NCE-026). Por eso la primera corrida
// las anota como ya aplicadas, sin ejecutarlas, y de ahi en adelante solo corre lo
// que no este anotado.
//
// Los logs de Actions son publicos: aca se imprimen nombres de archivo, conteos y
// los mensajes de Postgres sobre el esquema. Nunca filas.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** Ultima migracion aplicada a mano en produccion antes de que existiera este registro. */
export const LINEA_BASE = 22;
/** Algo que solo existe si la linea base esta de verdad aplicada (lo crea 0022). */
export const SQL_SENAL_LINEA_BASE = "select count(*) from pg_trigger where tgname = 'pieza_cuenta_inmutable' and not tgisinternal";

const FORMATO = /^(\d{4})_[a-z0-9_]+\.sql$/;
export const numeroDe = (archivo) => Number(FORMATO.exec(archivo)?.[1] ?? NaN);

/** Decide que hacer, sin tocar nada. `archivos`: { nombre, sha }. `registradas`: Map nombre -> sha
 *  (null si vino de la linea base), o null si el registro todavia no existe. */
export function planear(archivos, registradas) {
  const malos = archivos.filter((a) => !FORMATO.test(a.nombre)).map((a) => a.nombre);
  if (malos.length) throw new Error(`Nombres fuera del formato NNNN_snake_case.sql: ${malos.join(", ")}`);
  const orden = [...archivos].sort((a, b) => a.nombre.localeCompare(b.nombre));
  const primeraVez = !registradas || registradas.size === 0;
  const anotadas = registradas ?? new Map();
  const lineaBase = primeraVez ? orden.filter((a) => numeroDe(a.nombre) <= LINEA_BASE).map((a) => a.nombre) : [];
  const yaEsta = (a) => anotadas.has(a.nombre) || lineaBase.includes(a.nombre);
  const pendientes = orden.filter((a) => !yaEsta(a));
  // Una migracion vieja que aparece sin registro despues de la primera corrida no se ejecuta
  // nunca sola: puede ser una de las que deshacen cambios posteriores.
  const viejas = pendientes.filter((a) => numeroDe(a.nombre) <= LINEA_BASE).map((a) => a.nombre);
  if (viejas.length) {
    throw new Error(`Hay migraciones anteriores a la linea base (${String(LINEA_BASE).padStart(4, "0")}) sin registro: ${viejas.join(", ")}. ` +
      "No se aplican solas. Revisa docs/migraciones.md.");
  }
  // Editar una migracion ya aplicada no la vuelve a correr: se avisa, porque el cambio no llego a la base.
  const cambiadas = orden.filter((a) => anotadas.get(a.nombre) && anotadas.get(a.nombre) !== a.sha).map((a) => a.nombre);
  return { primeraVez, lineaBase, pendientes: pendientes.map((a) => a.nombre), cambiadas };
}

const SQL_REGISTRO = `
create schema if not exists private;
create table if not exists private.migracion_aplicada (
  archivo     text primary key,
  sha256      text,
  origen      text not null default 'automatica' check (origen in ('linea_base', 'automatica')),
  aplicada_en timestamptz not null default now()
);
alter table private.migracion_aplicada enable row level security;
revoke all on private.migracion_aplicada from public;
do $$ begin
  -- Los roles de Supabase. En un Postgres sin ellos (la prueba de CI) no hay nada que revocar.
  if exists (select 1 from pg_roles where rolname = 'anon') then revoke all on private.migracion_aplicada from anon; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then revoke all on private.migracion_aplicada from authenticated; end if;
end $$;
`;

/** Orquesta la corrida. `bd` es la unica puerta a la base: { consultar(sql) -> texto, ejecutar(sql), aplicar(nombre) }. */
export function migrar({ archivos, bd, plan = false, decir = console.log }) {
  const existe = bd.consultar("select to_regclass('private.migracion_aplicada') is not null").trim() === "t";
  const registradas = existe
    ? new Map(bd.consultar("select archivo || '|' || coalesce(sha256, '') from private.migracion_aplicada order by 1")
        .split("\n").map((l) => l.trim()).filter(Boolean).map((l) => { const [n, s] = l.split("|"); return [n, s || null]; }))
    : null;
  const p = planear(archivos, registradas);

  if (p.primeraVez) {
    // Si la base no tiene la linea base, anotarla como aplicada la dejaria sin esas migraciones para siempre.
    if (Number(bd.consultar(SQL_SENAL_LINEA_BASE).trim()) < 1) {
      throw new Error(`La linea base supone aplicada la ${String(LINEA_BASE).padStart(4, "0")} y esta base no la tiene. ` +
        "No se cambio nada. Revisa docs/migraciones.md.");
    }
    decir(`Primera corrida: ${p.lineaBase.length} migraciones (hasta la ${String(LINEA_BASE).padStart(4, "0")}) se anotan como ya aplicadas, sin ejecutarlas.`);
  }
  for (const n of p.cambiadas) decir(`  ~ ${n} cambio despues de aplicarse: ese cambio NO esta en la base. Si hace falta, va en una migracion nueva.`);
  if (!p.pendientes.length) decir("No hay migraciones pendientes.");
  else decir(`Pendientes (${p.pendientes.length}): ${p.pendientes.join(", ")}`);
  if (plan) { decir("Modo plan: no se cambio nada."); return { ...p, aplicadas: [] }; }

  if (!existe) bd.ejecutar(SQL_REGISTRO);
  if (p.primeraVez && p.lineaBase.length) {
    bd.ejecutar(`insert into private.migracion_aplicada (archivo, origen) values ${p.lineaBase.map((n) => `('${n}', 'linea_base')`).join(", ")} on conflict do nothing;`);
  }
  const shaDe = new Map(archivos.map((a) => [a.nombre, a.sha]));
  const aplicadas = [];
  for (const n of p.pendientes) {
    decir(`→ ${n}`);
    // Si falla, corta aca: la siguiente puede depender de esta. Cada migracion va en su propia
    // transaccion, asi que la que fallo no deja cambios, y queda sin anotar para reintentarla.
    bd.aplicar(n);
    bd.ejecutar(`insert into private.migracion_aplicada (archivo, sha256) values ('${n}', '${shaDe.get(n)}') on conflict (archivo) do update set sha256 = excluded.sha256, aplicada_en = now();`);
    aplicadas.push(n);
    decir(`  ✓ aplicada`);
  }
  return { ...p, aplicadas };
}

/* ---- Lo que sigue solo corre desde la linea de comandos ---- */

// MIGRACIONES_DIR: solo para pruebas/migrar-psql.e2e.mjs, que corre contra un Postgres desechable.
const DIR = process.env.MIGRACIONES_DIR || fileURLToPath(new URL("../supabase/migrations/", import.meta.url));

function leerArchivos() {
  return readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort()
    .map((nombre) => ({ nombre, sha: createHash("sha256").update(readFileSync(join(DIR, nombre))).digest("hex") }));
}

function conPsql(url) {
  const psql = (args) => {
    const r = spawnSync("psql", [url, "-X", "-q", "-v", "ON_ERROR_STOP=1", ...args], { encoding: "utf8" });
    if (r.error?.code === "ENOENT") throw new Error("No se encontro `psql`. Instala el cliente de Postgres.");
    // La cadena de conexion no se imprime nunca, tampoco dentro de un mensaje de error.
    const limpio = (t) => String(t ?? "").split(url).join("[conexion]").trim();
    if (r.error || r.status !== 0) {
      // El mensaje de Postgres dice que objeto del esquema fallo: hace falta para corregir la migracion.
      throw new Error(limpio(r.stderr).split("\n").slice(-15).join("\n") || limpio(r.error?.message) || "psql fallo sin mensaje.");
    }
    return { salida: r.stdout, avisos: limpio(r.stderr) };
  };
  return {
    consultar: (sql) => psql(["-A", "-t", "-c", sql]).salida,
    ejecutar: (sql) => { psql(["-c", sql]); },
    aplicar: (nombre) => {
      // psql manda a stderr los `raise notice` de la migracion (conteos, "ya estaba aplicada"): se muestran.
      const { avisos } = psql(["-f", join(DIR, nombre)]);
      if (avisos) console.log(avisos.split("\n").map((l) => `    ${l}`).join("\n"));
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const url = (process.env.SUPABASE_DB_URL || "").trim();
  if (!url) {
    console.error("Falta SUPABASE_DB_URL. En GitHub: Settings → Secrets and variables → Actions → New repository secret.\n" +
      "El valor es la cadena \"Session pooler\" de Supabase (Project Settings → Database → Connection string). Guia: docs/migraciones.md.");
    process.exit(2);
  }
  try {
    const r = migrar({ archivos: leerArchivos(), bd: conPsql(url), plan: process.argv.includes("--plan") });
    if (r.aplicadas.length) console.log(`Listo: ${r.aplicadas.length} migracion(es) aplicada(s).`);
  } catch (e) {
    console.error(`✖ ${e.message}`);
    process.exit(1);
  }
}

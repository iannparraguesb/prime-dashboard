#!/usr/bin/env node
// Evals estaticos: errores que ya cometimos una vez y que no deben volver.
//
//   node scripts/evals.mjs           -> resumen legible, sale con 1 si hay fallas
//   node scripts/evals.mjs --json    -> lo mismo en JSON (para agentes)
//
// Cada chequeo nace de un error real (ver docs/calidad/no-cometer-errores.md,
// columna "Chequeo"). Regla del loop: si un error se puede detectar con codigo,
// el arreglo no termina hasta que hay un chequeo aqui o una prueba en pruebas/.
//
// Excepciones: una linea (o la de arriba) con `eval-ok: <id-del-chequeo> <motivo>`
// silencia ese chequeo en esa linea. El motivo es obligatorio: queda a la vista
// en el diff y el evaluador lo revisa.
//
// Solo lee archivos del repo. No toca la red ni ninguna base.
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, relative, extname } from "node:path";
import { fileURLToPath } from "node:url";

// EVALS_RAIZ: solo para pruebas/evals.test.mjs, que planta errores en un repo de juguete.
const RAIZ = process.env.EVALS_RAIZ ?? fileURLToPath(new URL("..", import.meta.url));
const MIG = join(RAIZ, "supabase/migrations");
const leer = (ruta) => readFileSync(join(RAIZ, ruta), "utf8");
const lineaDe = (texto, indice) => texto.slice(0, indice).split("\n").length;

function excepcion(texto, linea, id) {
  const lineas = texto.split("\n");
  const marca = new RegExp(`eval-ok:\\s*${id}\\s+\\S`);
  return [lineas[linea - 1], lineas[linea - 2]].some((l) => l && marca.test(l));
}

function archivos(dir, exts) {
  const fuera = new Set(["node_modules", "dist", ".git", "graphify-out"]);
  const salida = [];
  const recorrer = (d) => {
    for (const nombre of readdirSync(d)) {
      if (fuera.has(nombre)) continue;
      const ruta = join(d, nombre);
      if (statSync(ruta).isDirectory()) recorrer(ruta);
      else if (exts.includes(extname(nombre))) salida.push(relative(RAIZ, ruta));
    }
  };
  if (existsSync(join(RAIZ, dir))) recorrer(join(RAIZ, dir));
  return salida.sort();
}

// Atributos de una etiqueta JSX desde `desde` hasta su ">" de cierre, saltando lo
// que va entre llaves: en `onChange={(e) => f(e)}` el ">" de la flecha no cierra.
function etiquetaJsx(texto, desde) {
  let nivel = 0;
  for (let i = desde; i < texto.length; i++) {
    const c = texto[i];
    if (c === "{") nivel++;
    else if (c === "}") nivel--;
    else if (c === ">" && nivel === 0) return texto.slice(desde, i);
  }
  return texto.slice(desde);
}

// SQL sin comentarios, conservando saltos de linea para que los numeros de linea sigan valiendo.
const sinComentarios = (sql) => sql.replace(/--[^\n]*/g, (m) => " ".repeat(m.length));
// Lo mismo para CSS: /* ... */ se vuelve espacios, pero los saltos de linea quedan.
const cssSinComentarios = (css) => css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));

// Desde un "(", "{" o "[" de codigo JS hasta su cierre, saltando strings y comentarios.
// Devuelve los argumentos (o propiedades) de primer nivel, partidos por comas.
// Sirve para llamadas que ocupan varias lineas: json(res, {\n error: "a, b" \n}, 404).
function argumentos(texto, iAbre) {
  const cierre = { "(": ")", "{": "}", "[": "]" };
  const pila = [];
  const args = [];
  let desde = iAbre + 1;
  for (let i = iAbre; i < texto.length; i++) {
    const c = texto[i];
    if (c === '"' || c === "'" || c === "`") {
      for (i++; i < texto.length && texto[i] !== c; i++) if (texto[i] === "\\") i++;
    } else if (c === "/" && texto[i + 1] === "/") {
      i = texto.indexOf("\n", i);
      if (i < 0) break;
    } else if (c === "/" && texto[i + 1] === "*") {
      i = texto.indexOf("*/", i + 2) + 1;
      if (i <= 0) break;
    } else if (cierre[c]) {
      pila.push(cierre[c]);
    } else if (c === ")" || c === "}" || c === "]") {
      pila.pop();
      if (!pila.length) {
        if (texto.slice(desde, i).trim()) args.push(texto.slice(desde, i));
        return { args, fin: i };
      }
    } else if (c === "," && pila.length === 1) {
      args.push(texto.slice(desde, i));
      desde = i + 1;
    }
  }
  return { args, fin: texto.length };
}

// La "{" del objeto literal que contiene la posicion `i` (camina hacia atras contando llaves).
function llaveQueAbre(texto, i) {
  for (let nivel = 0; i >= 0; i--) {
    if (texto[i] === "}") nivel++;
    else if (texto[i] === "{" && nivel-- === 0) return i;
  }
  return -1;
}

// Contraste WCAG 2.x entre dos colores [r, g, b] (0-255).
function contraste(a, b) {
  const lum = ([r, g, bl]) => [r, g, bl]
    .map((v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; })
    .reduce((s, c, k) => s + c * [0.2126, 0.7152, 0.0722][k], 0);
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

// Colores opacos de un valor CSS ya resuelto. null = no evaluable (color-mix, currentColor,
// transparencias, un var() sin definir...): el chequeo lo avisa, pero no falla por eso.
function coloresCss(valor) {
  if (/color-mix|currentcolor|transparent|inherit|\u0000|\b(hsla?|hwb|lab|lch|oklab|oklch|color)\(/i.test(valor)) return null;
  const NOMBRES = { white: [255, 255, 255], black: [0, 0, 0] };
  const salida = [];
  for (const m of valor.matchAll(/#([0-9a-f]{3,8})\b|rgba?\(([^)]*)\)|\b(white|black)\b/gi)) {
    if (m[3]) { salida.push(NOMBRES[m[3].toLowerCase()]); continue; }
    if (m[1]) {
      let h = m[1];
      if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join("");
      if (h.length !== 6 && h.length !== 8) return null;
      if (h.length === 8 && h.slice(6) !== "ff") return null; // con transparencia
      salida.push([0, 2, 4].map((k) => parseInt(h.slice(k, k + 2), 16)));
      continue;
    }
    const partes = m[2].split(/[\s,/]+/).filter(Boolean);
    if (partes.length > 3 && parseFloat(partes[3]) * (partes[3].endsWith("%") ? 0.01 : 1) < 1) return null;
    salida.push(partes.slice(0, 3).map((p) => p.endsWith("%") ? parseFloat(p) * 2.55 : parseFloat(p)));
  }
  return salida.length ? salida : null;
}

const migraciones = existsSync(MIG) ? readdirSync(MIG).filter((f) => f.endsWith(".sql")).sort() : [];
const sql = Object.fromEntries(migraciones.map((f) => [f, readFileSync(join(MIG, f), "utf8")]));
const sqlLimpio = Object.fromEntries(migraciones.map((f) => [f, sinComentarios(sql[f])]));

/** Cada chequeo devuelve una lista de { archivo, linea?, detalle }. */
const CHEQUEOS = [
  {
    id: "pruebas-en-ci",
    area: "backend",
    titulo: "Toda prueba de pruebas/ corre en CI (test:unit o test:integration)",
    correr() {
      const s = JSON.parse(leer("package.json")).scripts ?? {};
      const listadas = `${s["test:unit"] ?? ""} ${s["test:integration"] ?? ""}`;
      return readdirSync(join(RAIZ, "pruebas"))
        .filter((f) => f.endsWith(".test.mjs") && !listadas.includes(`pruebas/${f}`))
        .map((f) => ({ archivo: `pruebas/${f}`, detalle: "no esta en test:unit ni test:integration: nunca corre en CI" }));
    },
  },
  {
    id: "migraciones-numeracion",
    area: "base de datos",
    titulo: "Migraciones con numero unico y nombre NNNN_snake_case.sql",
    correr() {
      const fallas = [];
      this.avisos = [];
      const vistos = new Map();
      migraciones.forEach((f) => {
        const m = /^(\d{4})_[a-z0-9_]+\.sql$/.exec(f);
        if (!m) return fallas.push({ archivo: `supabase/migrations/${f}`, detalle: "nombre fuera del formato NNNN_snake_case.sql" });
        if (vistos.has(m[1])) fallas.push({ archivo: `supabase/migrations/${f}`, detalle: `numero ${m[1]} repetido con ${vistos.get(m[1])} (dos agentes tomaron el mismo numero)` });
        vistos.set(m[1], f);
      });
      // Los huecos NO fallan. Con varios agentes en paralelo, `npm run agentes -- migracion`
      // reparte numeros mirando main, los demas worktrees y los PRs abiertos: si otro agente
      // tiene la 0023 en su rama, este recibe la 0024 y main queda con un hueco hasta que se
      // mergee lo del otro. CI no ve las otras ramas, asi que no puede distinguir ese hueco
      // de uno olvidado (2026-12-18: este chequeo bloqueaba el numero que el coordinador
      // acababa de dar). El choque que si rompe produccion, dos migraciones con el mismo
      // numero, sigue fallando arriba. El hueco igual se MUESTRA como aviso: si ningun
      // worktree ni PR tiene ese numero, es un numero saltado y conviene saberlo.
      const numeros = [...vistos.keys()].map(Number).sort((a, b) => a - b);
      for (let n = numeros[0] + 1; n < numeros.at(-1); n++) {
        // 0005 falta desde el origen del repo: no es trabajo en curso de nadie.
        if (!vistos.has(String(n).padStart(4, "0")) && n !== 5) this.avisos.push({ archivo: "supabase/migrations/", detalle: `hueco en la numeracion: falta la ${String(n).padStart(4, "0")} (¿esta en otra rama, o se salto?)` });
      }
      return fallas;
    },
  },
  {
    id: "definer-search-path",
    area: "base de datos",
    titulo: "Toda funcion security definer fija search_path",
    correr() {
      const fallas = [];
      for (const f of migraciones) {
        const texto = sqlLimpio[f];
        const re = /create\s+(?:or\s+replace\s+)?function\s+([\w."]+)[\s\S]*?\bas\s+\$(\w*)\$/gi;
        for (const m of texto.matchAll(re)) {
          const cabecera = m[0];
          if (!/security\s+definer/i.test(cabecera) || /set\s+search_path/i.test(cabecera)) continue;
          const linea = lineaDe(texto, m.index);
          if (!excepcion(sql[f], linea, this.id)) fallas.push({ archivo: `supabase/migrations/${f}`, linea, detalle: `${m[1]} es security definer sin "set search_path = ''": un esquema del usuario puede suplantar tablas o funciones` });
        }
      }
      return fallas;
    },
  },
  {
    id: "policies-reaplicables",
    area: "base de datos",
    titulo: "Toda create policy se puede volver a aplicar (drop policy if exists antes)",
    correr() {
      const fallas = [];
      for (const f of migraciones) {
        const texto = sqlLimpio[f];
        const dinamico = /execute\s+format\(\s*'drop\s+policy\s+if\s+exists/i.test(texto);
        for (const m of texto.matchAll(/create\s+policy\s+("?[\w]+"?)\s+on\s+([\w."]+)/gi)) {
          const nombre = m[1].replaceAll('"', "");
          const estatico = new RegExp(`drop\\s+policy\\s+if\\s+exists\\s+"?${nombre}"?\\s+on`, "i").test(texto);
          const linea = lineaDe(texto, m.index);
          if (!estatico && !dinamico && !excepcion(sql[f], linea, this.id)) {
            fallas.push({ archivo: `supabase/migrations/${f}`, linea, detalle: `policy ${nombre} sin drop previo: la migracion falla al aplicarse por segunda vez` });
          }
        }
      }
      return fallas;
    },
  },
  {
    id: "rls-en-tablas",
    area: "seguridad",
    titulo: "Toda tabla de public tiene RLS activado en alguna migracion",
    correr() {
      const todo = migraciones.map((f) => sqlLimpio[f]).join("\n");
      const fallas = [];
      for (const f of migraciones) {
        const texto = sqlLimpio[f];
        for (const m of texto.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?([\w."]+)/gi)) {
          const completo = m[1].replaceAll('"', "").toLowerCase();
          const [esquema, tabla] = completo.includes(".") ? completo.split(".") : ["public", completo];
          if (esquema !== "public") continue; // private, auth y vault no se exponen por la API
          const directo = new RegExp(`alter\\s+table\\s+(?:if\\s+exists\\s+)?(?:public\\.)?"?${tabla}"?\\s+enable\\s+row\\s+level\\s+security`, "i").test(todo);
          // Patron de 0011: foreach t in array array['a','b'] ... format('alter table public.%I enable row level security', t)
          const enLazo = migraciones.some((g) => /format\(\s*'alter\s+table\s+public\.%I\s+enable\s+row\s+level\s+security/i.test(sqlLimpio[g]) && sqlLimpio[g].includes(`'${tabla}'`));
          const linea = lineaDe(texto, m.index);
          if (!directo && !enLazo && !excepcion(sql[f], linea, this.id)) {
            fallas.push({ archivo: `supabase/migrations/${f}`, linea, detalle: `public.${tabla} sin "enable row level security": cualquier sesion la lee o escribe por la API` });
          }
        }
      }
      return fallas;
    },
  },
  {
    id: "sin-grants-anon",
    area: "seguridad",
    titulo: "Nada se concede a anon ni a public",
    correr() {
      const fallas = [];
      for (const f of migraciones) {
        const texto = sqlLimpio[f];
        for (const m of texto.matchAll(/\bgrant\s+[^;]*?\bto\s+([^;]+);/gi)) {
          const roles = m[1].toLowerCase().split(",").map((r) => r.trim());
          if (!roles.some((r) => r === "anon" || r === "public")) continue;
          const linea = lineaDe(texto, m.index);
          if (!excepcion(sql[f], linea, this.id)) fallas.push({ archivo: `supabase/migrations/${f}`, linea, detalle: `grant a ${roles.join(", ")}: el navegador sin sesion tambien lo obtiene` });
        }
      }
      return fallas;
    },
  },
  {
    // NCE-054. Con log_statement = 'ddl' (el valor de Supabase), Postgres registra TODO el
    // texto enviado si alguna sentencia es DDL: un token pegado en un .sql con un
    // `create ...` termina legible en los logs del proyecto. El secreto se crea desde la
    // pantalla de Vault y el SQL solo comprueba que existe.
    id: "sql-sin-secretos-pegados",
    area: "seguridad",
    titulo: "Ningun .sql pide pegar un secreto ni lo guarda desde un literal",
    correr() {
      const fallas = [];
      const SUPA = join(RAIZ, "supabase");
      const archivos = existsSync(SUPA) ? readdirSync(SUPA, { recursive: true }).map(String).filter((f) => f.endsWith(".sql")).sort() : [];
      for (const f of archivos) {
        const crudo = readFileSync(join(SUPA, f), "utf8");
        const texto = sinComentarios(crudo);
        const marcar = (indice, detalle) => {
          const linea = lineaDe(texto, indice);
          if (!excepcion(crudo, linea, this.id)) fallas.push({ archivo: `supabase/${f}`, linea, detalle });
        };
        for (const m of texto.matchAll(/'[^'\n]*\b(?:PEGA|PEGAR|REEMPLAZA|PON)[_ ]?AQU[IÍ][^'\n]*'/gi)) marcar(m.index, "pide pegar un valor en el archivo: quedaria en el log de Postgres y en el historial del editor SQL. Crealo desde Vault y que el SQL solo compruebe que existe");
        for (const m of texto.matchAll(/\bvault\.(?:create_secret\s*\(\s*|update_secret\s*\(\s*[^,()]+,\s*)'/gi)) marcar(m.index, "guarda un secreto desde un literal: el valor queda escrito en el SQL");
      }
      return fallas;
    },
  },
  {
    id: "firmas-de-funcion",
    area: "base de datos",
    titulo: "Cambiar los argumentos de una funcion la dropea antes (sin sobrecargas huerfanas)",
    correr() {
      const MODOS = new Set(["in", "out", "inout", "variadic"]);
      const firma = (args) => {
        const partes = [];
        let nivel = 0, actual = "";
        for (const c of args) {
          if (c === "(") nivel++;
          if (c === ")") nivel--;
          if (c === "," && nivel === 0) { partes.push(actual); actual = ""; } else actual += c;
        }
        if (actual.trim()) partes.push(actual);
        return partes.map((p) => {
          const t = p.trim().toLowerCase().replace(/\s+(default\b|=)[\s\S]*$/, "").split(/\s+/).filter((x) => !MODOS.has(x));
          return (t.length > 1 ? t.slice(1) : t).join(" ");
        }).join(",");
      };
      const vistas = new Map(); // nombre -> { firma, archivo }
      const fallas = [];
      for (const f of migraciones) {
        const texto = sqlLimpio[f];
        for (const m of texto.matchAll(/create\s+(?:or\s+replace\s+)?function\s+([\w."]+)\s*\(/gi)) {
          let i = m.index + m[0].length, nivel = 1;
          while (i < texto.length && nivel > 0) { if (texto[i] === "(") nivel++; if (texto[i] === ")") nivel--; i++; }
          const nombre = m[1].replaceAll('"', "").toLowerCase().replace(/^public\./, "");
          const actual = firma(texto.slice(m.index + m[0].length, i - 1));
          const previa = vistas.get(nombre);
          if (previa && previa.firma !== actual) {
            const corto = nombre.split(".").pop();
            const dropea = new RegExp(`drop\\s+function\\s+(?:if\\s+exists\\s+)?(?:public\\.)?${corto}\\s*\\(`, "i").test(texto);
            const linea = lineaDe(texto, m.index);
            if (!dropea && !excepcion(sql[f], linea, this.id)) {
              fallas.push({ archivo: `supabase/migrations/${f}`, linea, detalle: `${nombre}(${actual}) cambia la firma de ${previa.archivo} (${previa.firma}) sin drop: quedan las dos, la vieja con sus grants` });
            }
          }
          vistas.set(nombre, { firma: actual, archivo: f });
        }
      }
      return fallas;
    },
  },
  {
    id: "secretos-en-front",
    area: "seguridad",
    titulo: "El navegador (src/) no menciona secretos ni la service key",
    correr() {
      const prohibido = /service_role|SUPABASE_SERVICE|IG_APP_SECRET|META_APP_SECRET|GH_WORKFLOW_TOKEN|UPSTASH_REDIS_REST_TOKEN|KV_REST_API_TOKEN|VITE_[A-Z0-9_]*(SECRET|SERVICE|TOKEN|PRIVATE)/;
      const fallas = [];
      for (const ruta of [...archivos("src", [".ts", ".tsx", ".js", ".jsx", ".css"]), ".env.example"].filter((r) => existsSync(join(RAIZ, r)))) {
        const texto = leer(ruta);
        texto.split("\n").forEach((l, i) => {
          if (ruta === ".env.example" ? /^VITE_[A-Z0-9_]*(SECRET|SERVICE|TOKEN|PRIVATE)/.test(l) : prohibido.test(l)) {
            if (!excepcion(texto, i + 1, this.id)) fallas.push({ archivo: ruta, linea: i + 1, detalle: "secreto alcanzable desde el navegador (todo lo VITE_ y todo src/ termina en el bundle publico)" });
          }
        });
      }
      return fallas;
    },
  },
  {
    id: "secretos-versionados",
    area: "seguridad",
    titulo: "Ningun archivo versionado contiene tokens o claves",
    correr() {
      let versionados = [];
      try {
        versionados = execFileSync("git", ["ls-files", "-co", "--exclude-standard"], { cwd: RAIZ, encoding: "utf8" }).split("\n").filter(Boolean);
      } catch { return [{ archivo: ".", detalle: "no se pudo listar archivos con git" }]; }
      const fallas = [];
      const patrones = [
        [/^\.env(\..+)?$/, null, "archivo .env versionado"],
        [null, /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, "JWT (posible service key de Supabase)"],
        [null, /sb_secret_[A-Za-z0-9_-]{10,}/, "secret key de Supabase"],
        [null, /\bEAA[A-Za-z0-9]{40,}/, "token de Meta"],
        [null, /\bIG(?:QV|AA)[A-Za-z0-9_-]{40,}/, "token de Instagram"],
        [null, /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/, "clave privada"],
      ];
      for (const ruta of versionados) {
        if (ruta === ".env.example" || /package-lock\.json$|\.(png|jpe?g|gif|webp|ico|pdf|woff2?)$/i.test(ruta)) continue;
        for (const [nombre, contenido, que] of patrones) {
          if (nombre && nombre.test(ruta.split("/").pop())) fallas.push({ archivo: ruta, detalle: que });
        }
        // Un enlace a una carpeta (p. ej. node_modules enlazado en otro worktree) no es
        // un archivo: leerlo tumbaba el chequeo entero con EISDIR.
        if (!existsSync(join(RAIZ, ruta))) continue;
        const info = statSync(join(RAIZ, ruta));
        if (!info.isFile() || info.size > 2_000_000) continue;
        const texto = readFileSync(join(RAIZ, ruta), "utf8");
        for (const [, contenido, que] of patrones) {
          if (!contenido) continue;
          const m = contenido.exec(texto);
          if (m) {
            const linea = lineaDe(texto, m.index);
            if (!excepcion(texto, linea, this.id)) fallas.push({ archivo: ruta, linea, detalle: que });
          }
        }
      }
      return fallas;
    },
  },
  {
    id: "consultas-por-cuenta",
    area: "seguridad",
    titulo: "Toda lectura de una tabla con dueño lleva el filtro de dueño en la URL (traer, si, rest y fetch)",
    // Error de 2026-12-11: historia_metrica y pieza_pilar se pedian para todas las
    // cuentas visibles. RLS impedia la fuga, pero con muchos alumnos chocaba con
    // MAX_FILAS y cortaba datos sin aviso. El filtro explicito es la segunda capa.
    // NCE-049 (2026-12-18): la lista fija no veia rest('dashboard_tarea?…') sin
    // usuario_id. Ahora las tablas con dueño salen de las migraciones.
    // Segunda vuelta (evaluador de seguridad, 2026-12-18): no veia neq./like. como
    // "no filtro", traer("t") sin consulta, la tabla entre backticks ni el fetch directo
    // a /rest/v1, y aceptaba cualquier ${…} que nombrara la cuenta.
    correr() {
      // Tablas con columna de dueño, segun las migraciones (create table y add column).
      const DUENOS = ["cuenta_id", "usuario_id", "workspace_id"];
      const conDueno = new Map(); // tabla -> Set de columnas de dueño
      const anotar = (tabla, col) => {
        const [esquema, nombre] = tabla.includes(".") ? tabla.split(".") : ["public", tabla];
        if (esquema !== "public") return; // private no se expone por la API
        if (!conDueno.has(nombre)) conDueno.set(nombre, new Set());
        conDueno.get(nombre).add(col);
      };
      for (const f of migraciones) {
        const texto = sqlLimpio[f];
        for (const m of texto.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?([\w."]+)\s*\(/gi)) {
          const { args } = argumentos(texto, m.index + m[0].length - 1);
          for (const a of args) {
            const col = /^\s*"?(\w+)"?\s+\w/.exec(a)?.[1]?.toLowerCase();
            if (DUENOS.includes(col)) anotar(m[1].replaceAll('"', "").toLowerCase(), col);
          }
        }
        for (const m of texto.matchAll(/alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?([\w."]+)([^;]*)/gi)) {
          for (const c of m[2].matchAll(/add\s+(?:column\s+)?(?:if\s+not\s+exists\s+)?"?(\w+)"?/gi)) {
            if (DUENOS.includes(c[1].toLowerCase())) anotar(m[1].replaceAll('"', "").toLowerCase(), c[1].toLowerCase());
          }
        }
      }
      // Tablas hijas y vistas por cuenta: no tienen la columna (llegan a ella por join),
      // asi que no salen de las migraciones. El filtro va como `pieza.${deCuenta}`.
      for (const t of ["historia_metrica", "pieza_metrica", "pieza_pilar", "v_pieza_ultima", "v_pieza_ranking", "v_base_formato", "v_pilar_rendimiento", "v_efecto_palabra_clave"]) {
        if (!conDueno.has(t)) conDueno.set(t, new Set(["cuenta_id"]));
      }
      if (!conDueno.size) return [];
      // Filtro de dueño = operador positivo sobre la columna del dueño: `col=eq.`, `col=in.`
      // (tambien `pieza.col=eq.`), `or=(col.eq.…)` y, para la lista del equipo,
      // `workspace_id=is.null`. `neq.`, `like.` o `not.is.null` acotan por tipo, no por dueño.
      // Una interpolacion cuenta solo si es una variable cuya definicion lleva ese filtro
      // (`${deCuenta}`), no cualquier `${…}` que nombre la cuenta: `post_id=eq.${cuentaId}` filtra otra columna.
      const literal = (txt, col) => {
        const ops = col === "workspace_id" ? "eq\\.|in\\.|is\\.null" : "eq\\.|in\\.";
        return new RegExp(`(?<![\\w])${col}=(${ops})`).test(txt) || new RegExp(`(?<![\\w])or=\\([^&]*?(?<![\\w])${col}\\.(eq|in)\\.`).test(txt);
      };
      // Definiciones `const x = …` del archivo. Un URLSearchParams({ col: "eq.…" }) se lee como col=eq.…
      const definiciones = (texto) => [...texto.matchAll(/\b(?:const|let|var)\s+(\w+)\s*=\s*([^;\n]+)/g)].map((m) => ({
        nombre: m[1], indice: m.index,
        valor: /URLSearchParams/.test(m[2]) ? m[2].replace(/\b(\w+)\s*:\s*["'`]?/g, "$1=") : m[2],
      }));
      // La definicion mas cercana antes de `indice` (no hay alcance real: es una aproximacion).
      const definicion = (defs, nombre, indice) => defs.filter((d) => d.nombre === nombre && d.indice < indice).pop();
      const filtra = (txt, cols, defs, indice, prof = 0) => [...cols].some((col) => literal(txt, col)) ||
        (prof < 3 && [...txt.matchAll(/\$\{\s*(\w+)\s*\}/g)].some((m) => {
          const d = definicion(defs, m[1], indice);
          return d && filtra(d.valor, cols, defs, d.indice, prof + 1);
        }));
      // Un argumento de texto fijo ("…", '…' o `…`); null si es una variable o una expresion.
      const textoFijo = (arg) => {
        const t = (arg ?? "").trim();
        const m = /^(["'`])([\s\S]*)\1$/.exec(t);
        return m && !(m[1] !== "`" && m[2].includes(m[1])) ? m[2] : null;
      };
      const fallas = [];
      const fallar = (ruta, texto, indice, tabla, por = "sin filtro") => {
        const linea = lineaDe(texto, indice);
        if (!excepcion(texto, linea, this.id)) fallas.push({ archivo: ruta, linea, detalle: `${tabla} ${por} de ${[...conDueno.get(tabla)].join(" ni ")} en la URL: trae las filas de todos los dueños visibles (RLS es la unica capa)` });
      };
      // Limites conocidos (no se revisan): tabla o metodo en una variable (rest(recurso, { metodo })),
      // consultas armadas en otra funcion, y vistas nuevas por cuenta que no esten en la lista de arriba.
      for (const ruta of ["server.mjs", ...archivos("backend", [".mjs", ".js"]), ...archivos("api", [".mjs", ".js"])].filter((r) => existsSync(join(RAIZ, r)))) {
        const texto = leer(ruta);
        const defs = definiciones(texto);
        const revisar = (indice, tabla, consulta) => {
          if (!tabla || !conDueno.has(tabla)) return;
          const cols = conDueno.get(tabla);
          if (consulta === undefined) return fallar(ruta, texto, indice, tabla, "sin consulta (select=* por defecto), sin filtro");
          const fija = textoFijo(consulta);
          if (fija !== null) { if (!filtra(fija, cols, defs, indice)) fallar(ruta, texto, indice, tabla); return; }
          const variable = /^\s*(\w+)\s*$/.exec(consulta)?.[1];
          const d = variable && definicion(defs, variable, indice);
          if (!d || !filtra(d.valor, cols, defs, d.indice)) fallar(ruta, texto, indice, tabla, `con la consulta en ${variable ? `la variable ${variable}` : "una expresion"}, sin filtro visible`);
        };
        // traer("tabla", consulta?, jwt) y si(cond, "tabla", consulta?)
        for (const m of texto.matchAll(/\b(traer|si)\(/g)) {
          if (/(function\s+|\.)$/.test(texto.slice(Math.max(0, m.index - 10), m.index))) continue;
          const { args } = argumentos(texto, m.index + m[1].length);
          const k = m[1] === "si" ? 1 : 0;
          const tabla = textoFijo(args[k]);
          if (tabla === null || !/^\w+$/.test(tabla)) continue; // tabla dinamica: limite conocido
          revisar(m.index, tabla, args[k + 1]);
        }
        // rest("tabla?…", { … }) y fetch(`…/rest/v1/tabla?…`): solo lecturas (sin metodo, o GET).
        for (const m of texto.matchAll(/\b(rest|fetch)\(/g)) {
          if (/(function\s+|\.)$/.test(texto.slice(Math.max(0, m.index - 10), m.index))) continue;
          const { args } = argumentos(texto, m.index + m[1].length);
          const url = textoFijo(args[0]);
          if (url === null) continue; // URL dinamica: limite conocido
          const partes = m[1] === "rest" ? /^(\w+)(?:\?([\s\S]*))?$/.exec(url) : /\/rest\/v1\/(\w+)(?:\?([\s\S]*))?$/.exec(url);
          if (!partes) continue;
          const metodo = new RegExp(`\\b${m[1] === "rest" ? "metodo" : "method"}\\s*:\\s*(["'\`]?)(\\w+)\\1`).exec(args[1] ?? "")?.[2];
          if (metodo && metodo.toUpperCase() !== "GET") continue;
          revisar(m.index, partes[1], partes[2] === undefined ? undefined : `\`${partes[2]}\``);
        }
      }
      return fallas;
    },
  },
  {
    id: "json-error-con-estado",
    area: "backend",
    titulo: "Una respuesta con error nunca sale 2xx (json(res, { error }) lleva estado >= 400 o vacio: true)",
    // NCE-008 (2026-12-18): varias rutas respondian 200 con { error } y la interfaz
    // lo mostraba como dato vacio, o al reves. El estado HTTP es el contrato.
    correr() {
      const fallas = [];
      for (const ruta of ["server.mjs", ...archivos("backend", [".mjs", ".js"]), ...archivos("api", [".mjs", ".js"])].filter((r) => existsSync(join(RAIZ, r)))) {
        const texto = leer(ruta);
        for (const m of texto.matchAll(/\bjson\(\s*res\s*,/g)) {
          if (/function\s+$/.test(texto.slice(Math.max(0, m.index - 12), m.index))) continue; // la definicion
          const { args } = argumentos(texto, m.index + 4);
          const cuerpo = (args[1] ?? "").trim();
          if (!cuerpo.startsWith("{")) continue; // variable: no se puede saber desde aca
          const props = argumentos(cuerpo, 0).args.map((p) => p.trim());
          if (!props.some((p) => /^["']?error["']?\s*(:|$)/.test(p))) continue;
          if (props.some((p) => /^["']?vacio["']?\s*:\s*true\b/.test(p))) continue;
          const estado = (args[2] ?? "").trim();
          const literales = [...estado.matchAll(/\b[1-5]\d\d\b/g)].map((x) => Number(x[0]));
          let problema = null;
          if (!estado) problema = "sin estado: sale 200";
          else if (literales.some((n) => n < 400)) problema = `con estado ${estado}`;
          if (!problema) continue; // >= 400, o una variable (como el status de responderError)
          const linea = lineaDe(texto, m.index);
          if (!excepcion(texto, linea, this.id)) fallas.push({ archivo: ruta, linea, detalle: `json(res, { error }) ${problema}: un error necesita 4xx/5xx; un "todavia no hay" va con vacio: true` });
        }
      }
      return fallas;
    },
  },
  {
    id: "ui-vacio-no-es-error",
    area: "interfaz",
    titulo: "\"Todavía no hay…\" se responde como vacío (vacio: true), no como error",
    // NCE-068 (2026-12-18): /api/analisis devolvia { error: "Todavía no hay
    // publicaciones…" } y la interfaz mostraba un error rojo a un alumno recien
    // conectado, al que solo le faltaba esperar la primera sincronizacion.
    correr() {
      const fallas = [];
      for (const ruta of ["server.mjs", ...archivos("backend", [".mjs", ".js"])].filter((r) => existsSync(join(RAIZ, r)))) {
        const texto = leer(ruta);
        for (const m of texto.matchAll(/["']?\berror["']?\s*:\s*(["'`])Todav[ií]a\b/g)) {
          const abre = llaveQueAbre(texto, m.index);
          const props = abre < 0 ? [] : argumentos(texto, abre).args;
          if (props.some((p) => /^\s*["']?vacio["']?\s*:\s*true\b/.test(p))) continue;
          const linea = lineaDe(texto, m.index);
          if (!excepcion(texto, linea, this.id)) fallas.push({ archivo: ruta, linea, detalle: "\"Todavía…\" como error sin vacio: true: la interfaz lo pinta como falla y no da el siguiente paso" });
        }
      }
      return fallas;
    },
  },
  {
    id: "ui-contraste-foco",
    area: "interfaz",
    titulo: "Todo indicador de foco llega a 3:1 contra los fondos de los dos temas",
    // NCE-067 (2026-12-18): el :focus-visible global usaba --prime-gold-pale (#fde6a8),
    // que da 1,19:1 sobre el lienzo claro: con teclado no se veia donde estaba el foco.
    // Ampliado el mismo dia: una regla de foco con outline: none y sin otro indicador
    // tambien falla (antes pasaba sin falla ni aviso).
    correr() {
      this.avisos = [];
      if (!existsSync(join(RAIZ, "src/theme.css"))) return [];
      // Reglas "selector { cuerpo }" de un CSS, incluidas las que van dentro de @media.
      const reglas = (css) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => {
        const inicio = m.index + m[1].search(/\S/);
        return { selector: m[1].trim(), cuerpo: m[2], inicio };
      });
      const props = (cuerpo) => [...cuerpo.matchAll(/(?:^|;)\s*([\w-]+)\s*:\s*([^;]+)/g)].map((x) => [x[1].toLowerCase(), x[2].trim()]);
      // Tokens por tema: :root es la base; el tema oscuro y el claro la pisan.
      const base = {}, oscuro = {}, claro = {};
      for (const r of reglas(cssSinComentarios(leer("src/theme.css")))) {
        const sel = r.selector.replace(/\s+/g, "").replaceAll("'", '"').replace(/data-theme=(\w+)/, 'data-theme="$1"');
        const destino = sel === ":root" ? base : sel === ':root[data-theme="dark"]' ? oscuro : sel === ':root:not([data-theme="dark"])' ? claro : null;
        if (destino) for (const [k, v] of props(r.cuerpo)) if (k.startsWith("--")) destino[k] = v;
      }
      const TEMAS = { claro: { ...base, ...claro }, oscuro: { ...base, ...oscuro } };
      const resolver = (valor, tokens, prof = 0) => prof > 12 ? "\u0000" : valor.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*))?\)/g,
        (_, n, porDefecto) => tokens[n] != null ? resolver(tokens[n], tokens, prof + 1) : porDefecto != null ? resolver(porDefecto, tokens, prof + 1) : "\u0000");
      const hex = (c) => "#" + c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
      const num = (x) => x.toFixed(2).replace(".", ",");
      const INDICADOR = /^(outline(-color)?|border(-(top|right|bottom|left))?(-color)?|box-shadow|stroke)$/;
      const FONDOS = ["--bg", "--superficie", "--superficie-alta"];
      const fallas = [];
      for (const ruta of archivos("src", [".css"])) {
        const original = leer(ruta);
        for (const r of reglas(cssSinComentarios(original))) {
          if (!/:focus-(visible|within)/.test(r.selector)) continue;
          const todas = props(r.cuerpo);
          const indicadores = todas.filter(([k, v]) => INDICADOR.test(k) && !/^(none|0|0px)(\s*!important)?$/i.test(v));
          const linea = lineaDe(original, r.inicio);
          const sel = r.selector.replace(/\s+/g, " ").replaceAll("'", '"');
          // Anular el contorno sin poner otro indicador deja al teclado sin foco visible.
          const anula = todas.some(([k, v]) => (k === "outline" && /^(none|0|0px)(\s|$)/i.test(v)) || (k === "outline-style" && /^none\b/i.test(v)) || (k === "outline-width" && /^0(px)?\b/.test(v)));
          const otroIndicador = todas.some(([k, v]) => /^(background(-color)?|text-decoration(-line|-color)?)$/.test(k) && !/^(none|transparent|inherit)\b/i.test(v));
          if (!indicadores.length) {
            if (anula && !otroIndicador && !excepcion(original, linea, this.id)) {
              fallas.push({ archivo: ruta, linea, detalle: `${sel}: anula el contorno (outline: none) sin otro indicador (borde, sombra, fondo o subrayado): con teclado no se ve el foco` });
            } else if (otroIndicador) {
              this.avisos.push({ archivo: ruta, linea, detalle: `no evaluable: ${sel} marca el foco con fondo o subrayado; revisa el contraste a mano` });
            }
            continue; // sin borde ni contorno que medir (p. ej. opacity: 1)
          }
          const temas = /:not\(\[data-theme="?dark"?\]\)/.test(sel) ? ["claro"] : /\[data-theme="?dark"?\]/.test(sel) ? ["oscuro"] : ["claro", "oscuro"];
          for (const tema of temas) {
            const tokens = TEMAS[tema];
            const fondos = FONDOS.map((f) => [f, coloresCss(resolver(`var(${f})`, tokens))?.[0]]).filter(([, c]) => c);
            if (!fondos.length) continue;
            // El indicador es el mejor de sus colores: basta con que uno se vea en todos los fondos.
            let mejor = null, noEvaluable = [];
            for (const [prop, valor] of indicadores) {
              const colores = coloresCss(resolver(valor, tokens));
              if (!colores) { noEvaluable.push(`${prop}: ${valor}`); continue; }
              for (const c of colores) {
                const [peorFondo, ratio] = fondos.map(([f, fc]) => [`${f} (${hex(fc)})`, contraste(c, fc)]).sort((a, b) => a[1] - b[1])[0];
                if (!mejor || ratio > mejor.ratio) mejor = { prop, color: hex(c), ratio, peorFondo };
              }
            }
            if (!mejor) {
              this.avisos.push({ archivo: ruta, linea, detalle: `no evaluable en tema ${tema}: ${sel} (${noEvaluable.join("; ")})` });
              continue;
            }
            if (mejor.ratio >= 3 || excepcion(original, linea, this.id)) continue;
            fallas.push({ archivo: ruta, linea, detalle: `${sel}: ${mejor.prop} ${mejor.color} da ${num(mejor.ratio)}:1 contra ${mejor.peorFondo} en tema ${tema} (mínimo 3:1)` });
          }
        }
      }
      return fallas;
    },
  },
  {
    id: "html-peligroso",
    area: "seguridad",
    titulo: "Sin HTML crudo en la interfaz (dangerouslySetInnerHTML / innerHTML)",
    correr() {
      const fallas = [];
      for (const ruta of archivos("src", [".ts", ".tsx", ".js", ".jsx"])) {
        const texto = leer(ruta);
        for (const m of texto.matchAll(/dangerouslySetInnerHTML|\.innerHTML\s*=|\.outerHTML\s*=/g)) {
          const linea = lineaDe(texto, m.index);
          if (!excepcion(texto, linea, this.id)) fallas.push({ archivo: ruta, linea, detalle: "HTML crudo: un nombre de alumno o un caption de Instagram puede inyectar codigo" });
        }
      }
      return fallas;
    },
  },
  {
    id: "ui-campos-con-nombre",
    area: "interfaz",
    titulo: "Todo campo de formulario tiene nombre accesible (label, id o aria-label)",
    correr() {
      const fallas = [];
      for (const ruta of archivos("src", [".tsx", ".jsx"])) {
        const texto = leer(ruta);
        for (const m of texto.matchAll(/<(input|textarea|select)\b/g)) {
          const attrs = etiquetaJsx(texto, m.index + m[0].length);
          if (/type=["'](hidden|submit|button)["']/.test(attrs)) continue;
          if (/\b(id|aria-label|aria-labelledby)=/.test(attrs)) continue;
          // Envuelto en <label>: buscar el <label> abierto mas cercano antes del campo.
          const antes = texto.slice(Math.max(0, m.index - 600), m.index);
          if (antes.lastIndexOf("<label") > antes.lastIndexOf("</label>")) continue;
          const linea = lineaDe(texto, m.index);
          if (!excepcion(texto, linea, this.id)) fallas.push({ archivo: ruta, linea, detalle: `<${m[1]}> sin label asociado: un lector de pantalla no dice que es` });
        }
      }
      return fallas;
    },
  },
  {
    id: "ui-promesas-de-tiempo",
    area: "interfaz",
    titulo: "Los tiempos prometidos al usuario salen de src/lib/tiempos.ts",
    // Error de 2026-12-12: cuatro textos prometian "menos de una hora" o "unos minutos"
    // y la sincronizacion real tarda una mediana de 8,2 h. Una sola constante, basada
    // en lo medido, se corrige en un lugar cuando cambie la medicion.
    correr() {
      const promesa = /menos de una hora|en una hora|cada hora|unos minutos|en minutos|en segundos|al instante|inmediatamente/i;
      const fallas = [];
      // Tambien backend e ingesta: "Lo reintentamos en una hora" lo escribia ig_alumnos.py
      // como error visible en el panel del alumno.
      const rutas = [...archivos("src", [".ts", ".tsx", ".js", ".jsx"]), ...archivos("backend", [".mjs", ".js"]), "server.mjs", ...archivos("ingesta/tools", [".py"])];
      for (const ruta of rutas.filter((r) => r !== "src/lib/tiempos.ts" && existsSync(join(RAIZ, r)))) {
        const texto = leer(ruta);
        let enDocstring = false;
        texto.split("\n").forEach((l, i) => {
          const comillas = ruta.endsWith(".py") ? (l.match(/"""/g) || []).length : 0;
          if (comillas) { if (comillas % 2) enDocstring = !enDocstring; return; } // linea con docstring (de una o varias lineas)
          if (enDocstring) return; // docstring de Python: documentacion, no texto para el usuario
          if (/^\s*(\/\/|\/\*|\*|#)/.test(l)) return; // comentario de codigo: el usuario no lo lee
          if (promesa.test(l) && !excepcion(texto, i + 1, this.id)) fallas.push({ archivo: ruta, linea: i + 1, detalle: "promesa de tiempo escrita suelta: usa TIEMPOS de src/lib/tiempos.ts" });
        });
      }
      return fallas;
    },
  },
  {
    id: "logs-publicos-sin-datos-de-alumnos",
    area: "seguridad",
    titulo: "Los scripts de alumnos no imprimen @usuario ni datos de Meta (los logs de Actions son publicos)",
    // Error de 2026-12-12: el repo es publico y ig_alumnos.py imprimia el @ de cada
    // alumno y hasta 400 caracteres de su demografia en logs que cualquiera puede leer.
    correr() {
      const fallas = [];
      // Alumnos y competencia: en Espia, un @ vigilado puede ser el de un alumno.
      // Ventas: el sheet y GHL traen nombres de prospectos, y sync-ventas.yml corre decenas de veces al dia.
      for (const ruta of archivos("ingesta/tools", [".py"]).filter((r) => /alumno|competencia|setter|vigia|finanzas_a_supabase/.test(r))) {
        const texto = leer(ruta);
        // La llamada print(...) completa, aunque ocupe varias lineas.
        for (const m of texto.matchAll(/\bprint\(/g)) {
          let i = m.index + m[0].length, nivel = 1;
          while (i < texto.length && nivel > 0) { if (texto[i] === "(") nivel++; else if (texto[i] === ")") nivel--; i++; }
          const llamada = texto.slice(m.index, i);
          const linea = lineaDe(texto, m.index);
          if (/username|json\.dumps|\{e\}|str\(e\)|@\{|\{err\b|prospecto/.test(llamada) && !excepcion(texto, linea, this.id)) {
            fallas.push({ archivo: ruta, linea, detalle: "log con datos del alumno: usa etiqueta(con) y solo codigos o conteos" });
          }
        }
      }
      return fallas;
    },
  },
  {
    id: "ui-salida-protegida",
    area: "interfaz",
    titulo: "Todo camino que cambia de seccion o cierra sesion consulta puedeSalir()",
    // Regresion de 2026-12-12 (NCE-060): el aviso de codigos sin copiar cubria el menu,
    // pero no "Salir" ni el boton Atras (hashchange): por ahi se perdian igual.
    correr() {
      const fallas = [];
      for (const ruta of archivos("src", [".tsx", ".ts"])) {
        const texto = leer(ruta);
        const lineas = texto.split("\n");
        lineas.forEach((l, i) => {
          if (!/\bsetSeccion\(|\.salir\(/.test(l) || /^\s*(\/\/|\*)/.test(l)) return;
          if (lineas.slice(Math.max(0, i - 3), i + 1).some((x) => /puedeSalir\(/.test(x))) return;
          if (!excepcion(texto, i + 1, this.id)) fallas.push({ archivo: ruta, linea: i + 1, detalle: "cambia de vista sin puedeSalir(): una vista con codigos sin copiar los pierde sin aviso" });
        });
      }
      return fallas;
    },
  },
  {
    id: "ui-imagenes-con-alt",
    area: "interfaz",
    titulo: "Toda imagen tiene alt (vacio si es decorativa)",
    correr() {
      const fallas = [];
      for (const ruta of archivos("src", [".tsx", ".jsx"])) {
        const texto = leer(ruta);
        for (const m of texto.matchAll(/<img\b/g)) {
          if (/\balt=/.test(etiquetaJsx(texto, m.index + m[0].length))) continue;
          const linea = lineaDe(texto, m.index);
          if (!excepcion(texto, linea, this.id)) fallas.push({ archivo: ruta, linea, detalle: "<img> sin alt" });
        }
      }
      return fallas;
    },
  },
  {
    id: "ui-tokens-definidos",
    area: "interfaz",
    titulo: "Todo var(--token) sin valor por defecto existe en algun CSS de src/",
    // 2026-12-30: .btn-primario usaba color: var(--fondo), que nunca existio. El navegador
    // no avisa: descarta la regla y hereda el color. En el tema oscuro el boton principal
    // de toda la app quedaba con texto marfil sobre dorado.
    correr() {
      const definidos = new Set();
      const usos = [];
      for (const ruta of archivos("src", [".css", ".tsx", ".ts"])) {
        const original = leer(ruta);
        const texto = ruta.endsWith(".css") ? cssSinComentarios(original) : original;
        // Definicion en CSS (--x: …) o en un style de React ("--x": …).
        for (const m of texto.matchAll(/(?:^|[{;\s"'])(--[\w-]+)["']?\s*:/g)) definidos.add(m[1]);
        for (const m of texto.matchAll(/var\(\s*(--[\w-]+)\s*\)/g)) usos.push({ ruta, original, token: m[1], linea: lineaDe(texto, m.index) });
      }
      return usos
        .filter((u) => !definidos.has(u.token) && !excepcion(u.original, u.linea, this.id))
        .map((u) => ({ archivo: u.ruta, linea: u.linea, detalle: `${u.token} no esta definido: el navegador ignora la regla sin avisar` }));
    },
  },
];

const json = process.argv.includes("--json");
const resultados = CHEQUEOS.map((c) => {
  try {
    const fallas = c.correr();
    // avisos: lo que el chequeo no pudo evaluar. Se muestra, pero no cuenta como falla.
    return { id: c.id, area: c.area, titulo: c.titulo, fallas, ...(c.avisos?.length ? { avisos: c.avisos } : {}) };
  } catch (e) {
    return { id: c.id, area: c.area, titulo: c.titulo, fallas: [{ archivo: "scripts/evals.mjs", detalle: `el chequeo se cayo: ${e.message}` }] };
  }
});
const total = resultados.reduce((n, r) => n + r.fallas.length, 0);

if (json) {
  console.log(JSON.stringify({ ok: total === 0, total, resultados }, null, 2));
} else {
  for (const r of resultados) {
    console.log(`${r.fallas.length ? "✖" : "✔"} [${r.area}] ${r.titulo}  (${r.id})`);
    for (const f of r.fallas) console.log(`    ${f.archivo}${f.linea ? `:${f.linea}` : ""}  ${f.detalle}`);
    for (const f of r.avisos ?? []) console.log(`    ~ ${f.archivo}${f.linea ? `:${f.linea}` : ""}  ${f.detalle}`);
  }
  console.log(total ? `\n${total} falla(s). Corrige o justifica con "eval-ok: <id> <motivo>".` : `\nEvals estaticos: ${resultados.length} chequeos, 0 fallas.`);
}
process.exit(total ? 1 : 0);

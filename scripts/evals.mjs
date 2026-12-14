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
    titulo: "Migraciones con numero unico, correlativo y nombre NNNN_snake_case.sql",
    correr() {
      const fallas = [];
      const vistos = new Map();
      migraciones.forEach((f) => {
        const m = /^(\d{4})_[a-z0-9_]+\.sql$/.exec(f);
        if (!m) return fallas.push({ archivo: `supabase/migrations/${f}`, detalle: "nombre fuera del formato NNNN_snake_case.sql" });
        if (vistos.has(m[1])) fallas.push({ archivo: `supabase/migrations/${f}`, detalle: `numero ${m[1]} repetido con ${vistos.get(m[1])} (dos agentes tomaron el mismo numero)` });
        vistos.set(m[1], f);
      });
      // 0005 no existe en ninguna rama ni commit del repo (revisado 2026-12-12): el
      // hueco es historico. Un hueco nuevo suele ser una migracion que un agente
      // numero y no llego a commitear, o dos agentes que se repartieron numeros.
      const HUECOS_CONOCIDOS = new Set([5]);
      const numeros = [...vistos.keys()].map(Number).sort((a, b) => a - b);
      numeros.forEach((n, i) => {
        if (i === 0) return;
        for (let falta = numeros[i - 1] + 1; falta < n; falta++) {
          if (!HUECOS_CONOCIDOS.has(falta)) fallas.push({ archivo: "supabase/migrations", detalle: `falta la migracion ${String(falta).padStart(4, "0")}` });
        }
      });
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
        if (!existsSync(join(RAIZ, ruta)) || statSync(join(RAIZ, ruta)).size > 2_000_000) continue;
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
    titulo: "Las consultas a tablas por cuenta llevan filtro de cuenta",
    // Error de 2026-12-11: historia_metrica y pieza_pilar se pedian para todas las
    // cuentas visibles. RLS impedia la fuga, pero con muchos alumnos chocaba con
    // MAX_FILAS y cortaba datos sin aviso. El filtro explicito es la segunda capa.
    correr() {
      const TABLAS = "historia|historia_metrica|pieza|pieza_metrica|pieza_pilar|v_pieza_ultima|v_pieza_ranking|cuenta_metrica|audiencia_snapshot|v_base_formato|v_pilar_rendimiento|v_efecto_palabra_clave";
      const re = new RegExp(`["'](${TABLAS})["']\\s*,\\s*(\`[^\`]*\`|"[^"]*"|'[^']*')`, "g");
      const fallas = [];
      for (const ruta of ["server.mjs", ...archivos("backend", [".mjs", ".js"]), ...archivos("api", [".mjs", ".js"])].filter((r) => existsSync(join(RAIZ, r)))) {
        const texto = leer(ruta);
        for (const m of texto.matchAll(re)) {
          if (!/select=/.test(m[2]) || /cuenta/i.test(m[2])) continue; // solo consultas PostgREST
          const linea = lineaDe(texto, m.index);
          if (!excepcion(texto, linea, this.id)) fallas.push({ archivo: ruta, linea, detalle: `${m[1]} sin filtro de cuenta: trae filas de todas las cuentas visibles` });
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
      for (const ruta of archivos("ingesta/tools", [".py"]).filter((r) => /alumno|competencia/.test(r))) {
        const texto = leer(ruta);
        // La llamada print(...) completa, aunque ocupe varias lineas.
        for (const m of texto.matchAll(/\bprint\(/g)) {
          let i = m.index + m[0].length, nivel = 1;
          while (i < texto.length && nivel > 0) { if (texto[i] === "(") nivel++; else if (texto[i] === ")") nivel--; i++; }
          const llamada = texto.slice(m.index, i);
          const linea = lineaDe(texto, m.index);
          if (/username|json\.dumps|\{e\}|str\(e\)|@\{/.test(llamada) && !excepcion(texto, linea, this.id)) {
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
];

const json = process.argv.includes("--json");
const resultados = CHEQUEOS.map((c) => {
  try {
    return { id: c.id, area: c.area, titulo: c.titulo, fallas: c.correr() };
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
  }
  console.log(total ? `\n${total} falla(s). Corrige o justifica con "eval-ok: <id> <motivo>".` : `\nEvals estaticos: ${resultados.length} chequeos, 0 fallas.`);
}
process.exit(total ? 1 : 0);

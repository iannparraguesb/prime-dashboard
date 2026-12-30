// Avisos de afuera (el sheet del setter y GoHighLevel): "cambió algo, actualiza Ventas".
// Contrato y activación: docs/tiempo-real-ventas.md.
import { createHash, timingSafeEqual } from "node:crypto";
import { json, rateLimit } from "./security.mjs";
import { dispararWorkflow } from "./instagram.mjs";

/** Tope GLOBAL de avisos validos por minuto: holgado para una tarde de ediciones, bajo
 *  para que un secreto filtrado no agote, desde muchas IP, la cuota del token de GitHub
 *  (el mismo que usa la sincronizacion de alumnos). */
const AVISOS_POR_MINUTO = 30;
const LARGO_MINIMO = 32;
const huella = (t) => createHash("sha256").update(t).digest();

/** El cuerpo NO se lee ni se registra: GHL manda ahí el nombre y el teléfono del contacto.
 *  Tampoco hace falta: la corrida relee el sheet y GHL completos. */
export async function avisoVentas(req, res, env) {
  const secreto = (env.HOOK_VENTAS_SECRET || "").trim();
  if (secreto.length < LARGO_MINIMO) {
    console.error(JSON.stringify({ evento: "hook_ventas_sin_configurar" }));
    return json(res, { error: "El aviso de ventas no está configurado." }, 503);
  }
  const recibido = req.headers["x-hook-secret"];
  // Se comparan las huellas: miden lo mismo siempre, así el largo del secreto tampoco se filtra.
  if (typeof recibido !== "string" || !timingSafeEqual(huella(recibido.trim()), huella(secreto))) {
    return json(res, { error: "No autorizado." }, 401);
  }
  // El tope se cuenta DESPUES de validar el secreto: un pedido con el secreto malo no
  // gasta el cupo del aviso legitimo (a esos ya los frena la cuota por IP del servidor).
  if (!await rateLimit("hook-ventas:validos", AVISOS_POR_MINUTO, env)) {
    return json(res, { error: "Demasiados avisos. Espera un minuto." }, 429, { "retry-after": "60" });
  }
  const disparado = await dispararWorkflow(
    { token: env.GH_WORKFLOW_TOKEN || "", repo: env.GH_REPO || "", ref: env.GH_WORKFLOW_REF || "main" },
    "sync-ventas.yml");
  // Nunca 2xx si no se disparó (NCE-008): el Apps Script reintenta según el estado.
  if (!disparado) return json(res, { error: "Aviso recibido, pero no se pudo iniciar la actualización.", disparado }, 503, { "retry-after": "60" });
  return json(res, { ok: true, disparado }, 202);
}

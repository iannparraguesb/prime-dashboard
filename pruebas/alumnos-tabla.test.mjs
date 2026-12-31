// Nivel 1: la tabla de Alumnos (src/lib/alumnos.ts). Que acciones ofrece cada fila y cuales se ven. Sin red.
import { before, test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register("./_hook.mjs", import.meta.url);
let situacion, opciones, aplicar, filtrar;
before(async () => { ({ situacion, opciones, aplicar, filtrar } = await import("../src/lib/alumnos.ts")); });

const fila = (x = {}) => ({
  id: "1", nota: "Ana Pérez", creado_en: "2026-12-01T00:00:00Z", expira_en: "2026-12-15T00:00:00Z", usado_en: "2026-12-02T00:00:00Z",
  revocado_en: null, correo: "ana@ejemplo.test", instagram_username: "ana.perez", instagram_estado: "activa",
  ultima_sincronizacion: null, instagram_error: null, acceso_quitado_en: null, entrada_bloqueada: false, sin_codigo: false, ...x,
});
const QUITADO = "2026-12-20T00:00:00Z";
const acciones = (x) => opciones(situacion(x)).map((o) => o.accion);

test("una baja a medias ofrece terminar de quitar, no solo devolver", () => {
  // El defecto: la base ya habia cortado y Auth fallo. El aviso decia "vuelve a intentarlo", pero
  // la fila solo mostraba "Devolver acceso": reintentar le devolvia el acceso.
  const x = fila({ acceso_quitado_en: QUITADO, entrada_bloqueada: false });
  assert.equal(situacion(x), "quitado_a_medias");
  assert.deepEqual(acciones(x), ["quitar", "devolver"]);
  assert.deepEqual(acciones(fila({ entrada_bloqueada: true })), ["devolver", "quitar"], "y al reves al devolver");
});

test("cada situacion ofrece lo que corresponde", () => {
  assert.deepEqual(acciones(fila()), ["quitar"]);
  assert.deepEqual(acciones(fila({ acceso_quitado_en: QUITADO, entrada_bloqueada: true })), ["devolver"]);
  const sinUsar = { usado_en: null, correo: null, instagram_estado: null, instagram_username: null };
  const ahora = Date.parse("2026-12-10T00:00:00Z");
  assert.equal(situacion(fila(sinUsar), ahora), "pendiente");
  assert.equal(situacion(fila(sinUsar), Date.parse("2026-12-16T00:00:00Z")), "vencido");
  assert.equal(situacion(fila({ ...sinUsar, revocado_en: QUITADO }), ahora), "revocado");
  assert.deepEqual(opciones("pendiente").map((o) => o.accion), ["revocar"]);
  assert.equal(situacion(fila({ correo: null })), "cuenta_borrada");
  assert.deepEqual(acciones(fila({ correo: null, acceso_quitado_en: QUITADO })), [], "no hay cuenta a la que devolverle nada");
});

test("sin la migracion 0025 aplicada la tabla sigue funcionando", () => {
  const { acceso_quitado_en: _a, entrada_bloqueada: _b, sin_codigo: _c, ...vieja } = fila();
  assert.equal(situacion(vieja), "con_acceso");
});

test("la fila cambia al confirmar el servidor, aunque no se pueda recargar la lista", () => {
  assert.equal(situacion(aplicar(fila(), "quitar")), "sin_acceso");
  const quitada = fila({ acceso_quitado_en: QUITADO, entrada_bloqueada: false });
  assert.equal(aplicar(quitada, "quitar").acceso_quitado_en, QUITADO, "terminar no mueve la fecha");
  const devuelta = aplicar(fila({ acceso_quitado_en: QUITADO, entrada_bloqueada: true }), "devolver");
  assert.equal(situacion(devuelta), "con_acceso");
  assert.equal(devuelta.instagram_estado, "revocada", "tiene que volver a conectar");
});

test("busca por nombre sin tildes, correo o @, y ocultar no esconde lo que falta terminar", () => {
  const ana = fila();
  const beto = fila({ id: "2", nota: "Beto", correo: "beto@otro.test", instagram_username: "beto.s", acceso_quitado_en: QUITADO, entrada_bloqueada: true });
  const caro = fila({ id: "3", nota: "Caro", correo: "caro@otro.test", instagram_username: null, acceso_quitado_en: QUITADO, entrada_bloqueada: false });
  const ids = (b, o = false) => filtrar([ana, beto, caro], b, o).map((x) => x.id);
  assert.deepEqual(ids("PEREZ"), ["1"]);
  assert.deepEqual(ids("@beto.s"), ["2"]);
  assert.deepEqual(ids(" otro.test "), ["2", "3"]);
  assert.deepEqual(ids(""), ["1", "2", "3"]);
  assert.deepEqual(ids("", true), ["1", "3"], "Caro quedo a medias: sigue a la vista");
});

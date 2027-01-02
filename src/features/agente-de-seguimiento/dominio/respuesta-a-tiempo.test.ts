import assert from "node:assert/strict";
import { test } from "node:test";

import { conRespuestaATiempo, respuestaReciente, yaSeMide } from "./respuesta-a-tiempo";
import { armarSerie } from "./medicion";
import { resultadosPorPaso, VARIANTES_DE_FABRICA, type EnvioDelPaso } from "./variantes";

const T0 = new Date("2026-12-27T20:31:00Z").getTime();
const en = (min: number) => new Date(T0 + min * 60_000);
const AHORA = en(10 * 24 * 60);
const envio = (id: string, conversationId: string, min: number, respondio: number | null, paso = "1 h"): EnvioDelPaso => ({
  id,
  conversationId,
  paso,
  variante: "A",
  varianteId: paso === "1 h" ? "v3" : "v1",
  estado: "ENVIADO",
  creadoEn: en(min),
  respondioEn: respondio === null ? null : en(respondio),
  compro: false,
  texto: "Hola",
});

test("a tiempo cuenta; tarde (38 h) y nunca, no", () => {
  const filas = conRespuestaATiempo([envio("a", "a-tiempo", 0, 20), envio("t", "tarde", 0, 38 * 60), envio("n", "nunca", 0, null)]);
  assert.deepEqual(filas.map((f) => [f.conversationId, Boolean(f.respondioEn)]), [["a-tiempo", true], ["tarde", false], ["nunca", false]]);
});

test("si salió otro seguimiento antes de la respuesta, cuenta el último y no el primero", () => {
  const filas = conRespuestaATiempo([envio("1", "c", 0, 90, "15 min"), envio("2", "c", 60, 90)]);
  assert.deepEqual(filas.map((f) => Boolean(f.respondioEn)), [false, true]);
});

test("lo que no salió ni cuenta ni corta la ventana", () => {
  const filas = conRespuestaATiempo([envio("1", "c", 0, 90), { ...envio("2", "c", 60, 90), estado: "BLOQUEADO" }]);
  assert.deepEqual(filas.map((f) => Boolean(f.respondioEn)), [true, false]);
});

test("la pantalla y la prueba A/B dan el mismo número de respondidos", () => {
  const envios = [envio("a", "a-tiempo", 0, 20), envio("t", "tarde", 0, 38 * 60), envio("n", "nunca", 0, null), envio("1", "c", 0, 90, "15 min"), envio("2", "c", 60, 90)];
  const serie = armarSerie(conRespuestaATiempo(envios).map((e) => ({ fecha: "2026-12-27", respondioEn: e.respondioEn })), ["2026-12-27"]);
  const ab = resultadosPorPaso(envios, VARIANTES_DE_FABRICA, AHORA).flatMap((p) => p.variantes).reduce((suma, v) => suma + v.respondieron, 0);
  assert.equal(serie.recuperados, 2);
  assert.equal(ab, 2);
});

test("los porcentajes esperan las 24 h; una respuesta vieja no avisa", () => {
  assert.equal(yaSeMide({ creadoEn: en(0) }, en(24 * 60 - 1)), false);
  assert.equal(yaSeMide({ creadoEn: en(0) }, en(24 * 60)), true);
  assert.equal(respuestaReciente(en(0), en(10)), true);
  assert.equal(respuestaReciente(en(0), en(31)), false);
});

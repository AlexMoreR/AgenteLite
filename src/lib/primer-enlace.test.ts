import { test } from "node:test";
import assert from "node:assert/strict";
import { dominioDelEnlace, primerEnlace } from "./primer-enlace";

test("primerEnlace saca el primer link del texto", () => {
  assert.equal(primerEnlace("mira esto https://magilus.com/camillas y este http://otro.co"), "https://magilus.com/camillas");
});

test("primerEnlace quita la puntuación que cierra la frase", () => {
  assert.equal(primerEnlace("Entra a (https://magilus.com/pago)."), "https://magilus.com/pago");
});

test("primerEnlace sin link devuelve null", () => {
  assert.equal(primerEnlace("hola, cuánto vale?"), null);
});

test("dominioDelEnlace quita el www", () => {
  assert.equal(dominioDelEnlace("https://www.instagram.com/p/abc"), "instagram.com");
});

test("dominioDelEnlace devuelve tal cual lo que no es una dirección", () => {
  assert.equal(dominioDelEnlace("no es link"), "no es link");
});

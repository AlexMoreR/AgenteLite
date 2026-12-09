// Duda en dos pasos, parte 2: la conversación con el agente (IA simulada, sin red ni base).
// Correr: npm run test:tablero-conversacion-de-la-duda
import assert from "node:assert/strict";
import { test } from "node:test";
import { cargar } from "../../../../scripts/supervisor-cargar.mjs";

/* eslint-disable @typescript-eslint/no-explicit-any */
const modulo: any = cargar("src/features/tableros-inteligentes/services/conversacion-de-la-duda.ts");
const cuando = "2026-12-09T10:00:00.000Z";
const entrada = (conversacion: any[]) => ({ titulo: "Precios", pregunta: "¿Usamos el precio A o el B?", sigueCon: "el precio A", conversacion });
const persona = (texto: string) => ({ quien: "persona", texto, cuando });
const ia = (salida: unknown) => async () => (typeof salida === "string" ? salida : JSON.stringify(salida));

test("resumirPregunta: usa lo que devuelve la IA y lo deja en 15 palabras", async () => {
  const larga = Array.from({ length: 30 }, (_, i) => `p${i}`).join(" ");
  assert.equal(await modulo.resumirPregunta("x", ia({ pregunta: "¿A o B?" })), "¿A o B?");
  assert.equal((await modulo.resumirPregunta("x", ia({ pregunta: larga }))).replace("…", "").split(" ").length, 15);
});

test("resumirPregunta: sin clave, con falla o con JSON malo corta el texto original", async () => {
  const original = Array.from({ length: 20 }, (_, i) => `w${i}`).join(" ");
  const esperado = modulo.cortarA15Palabras ? modulo.cortarA15Palabras(original) : null;
  for (const llamar of [async () => null, async () => { throw new Error("cayó"); }, ia("no es json"), ia({ pregunta: "" })]) {
    const corta = await modulo.resumirPregunta(original, llamar);
    assert.equal(corta.replace("…", "").split(" ").length, 15);
    assert.ok(corta.startsWith("w0 w1"));
    if (esperado) assert.equal(corta, esperado);
  }
});

test("siguiente paso: explicar y preguntar pasan tal cual", async () => {
  const e = await modulo.siguientePasoDeLaConversacion(entrada([persona("¿qué es eso?")]), ia({ tipo: "explicar", texto: "Es como una oferta. Por ejemplo…" }));
  assert.deepEqual(e, { tipo: "explicar", texto: "Es como una oferta. Por ejemplo…" });
  const p = await modulo.siguientePasoDeLaConversacion(entrada([persona("depende")]), ia({ tipo: "preguntar", texto: "¿Para qué cliente?" }));
  assert.equal(p.tipo, "preguntar");
});

test("siguiente paso: respuesta válida lleva la respuesta y una confirmación que empieza con Listo", async () => {
  const r = await modulo.siguientePasoDeLaConversacion(entrada([persona("el B")]), ia({ tipo: "respuesta", respuesta: "el B", texto: "Listo, queda el precio B." }));
  assert.deepEqual(r, { tipo: "respuesta", respuesta: "el B", texto: "Listo, queda el precio B." });
});

test("siguiente paso: respuesta vacía, confirmación sin «Listo», tipo raro o JSON malo = falla y se guarda lo literal", async () => {
  const conversacion = [persona("¿por qué?"), { quien: "agente", texto: "Porque…", cuando }, persona("el B por favor")];
  const respaldo = { tipo: "respuesta", respuesta: "el B por favor", texto: "Listo, lo anoté." };
  for (const salida of [
    { tipo: "respuesta", respuesta: "", texto: "Listo, ok." },
    { tipo: "respuesta", respuesta: "el B", texto: "Perfecto, anotado." },
    { tipo: "respuesta", texto: "Listo." },
    { tipo: "otra", texto: "hola" },
    { tipo: "explicar", texto: "" },
    "no es json",
  ]) {
    assert.deepEqual(await modulo.siguientePasoDeLaConversacion(entrada(conversacion), ia(salida)), respaldo);
  }
});

test("siguiente paso: sin clave o si la IA lanza, guarda lo literal con «Listo, lo anoté.»", async () => {
  const conversacion = [persona("la opción B")];
  const respaldo = { tipo: "respuesta", respuesta: "la opción B", texto: "Listo, lo anoté." };
  assert.deepEqual(await modulo.siguientePasoDeLaConversacion(entrada(conversacion), async () => null), respaldo);
  assert.deepEqual(await modulo.siguientePasoDeLaConversacion(entrada(conversacion), async () => { throw new Error("429"); }), respaldo);
});

test("el prompt lleva la pregunta, lo que sigue y la conversación", async () => {
  let visto = "";
  await modulo.siguientePasoDeLaConversacion(entrada([persona("explícame")]), async (sistema: string, usuario: string) => {
    visto = `${sistema}\n${usuario}`;
    return JSON.stringify({ tipo: "preguntar", texto: "¿Cuál?" });
  });
  for (const parte of ["¿Usamos el precio A o el B?", "el precio A", "Persona: explícame", "explícame", "Listo"]) assert.ok(visto.includes(parte), parte);
});

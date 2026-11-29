// Responder preguntas del Coordinador, parte 2 (1/3): reglas puras de la caja «Responder y seguir».
// Prueba src/features/tableros-inteligentes/services/caja-de-responder.ts. No necesita base ni red.
// Correr: npm run test:tablero-caja-responder
import assert from "node:assert/strict";
import { cargar } from "./supervisor-cargar.mjs";

const caja = cargar("src/features/tableros-inteligentes/services/caja-de-responder.ts");

let pruebas = 0;
async function prueba(nombre, fn) {
  await fn();
  pruebas += 1;
  console.log(`ok - ${nombre}`);
}

const PLAN_PREGUNTA = "APROBAR PLAN: ESPERA TU SÍ — el agente necesita una decisión: ¿usamos el color azul?\n\nRIESGO: BAJO\nUn plan.";
const RESUMEN_NECESITA = "El agente necesita una clave: ¿cuál es el token?\n\nDetalle largo.";
const mostrar = (estado, plan, resultado, puedeAprobar = true) =>
  caja.mostrarCajaDeResponder({ estado, plan, resultado, puedeAprobar });
const pregunta = (estado, plan, resultado) => caja.preguntaDeLaCaja({ estado, plan, resultado });

await prueba("sale la caja en ERROR", () => {
  assert.equal(mostrar("ERROR", null, { error: { motivo: "no compila", en: "EN_CURSO" } }), true);
});

await prueba("sale la caja en ERROR con recogida.linea", () => {
  assert.equal(mostrar("ERROR", "plan", { recogida: { veces: 1, linea: "¿Qué hago?" } }), true);
});

await prueba("sale la caja en PLAN_LISTO con «el agente necesita…»", () => {
  assert.equal(mostrar("PLAN_LISTO", PLAN_PREGUNTA, null), true);
});

await prueba("sale la caja en POR_REVISAR con «El agente necesita…»", () => {
  assert.equal(mostrar("POR_REVISAR", "plan", { resumen: RESUMEN_NECESITA }), true);
});

await prueba("no sale en PLANEANDO, EN_CURSO, SUBIENDO, HECHO ni FALLIDO", () => {
  for (const estado of ["PLANEANDO", "EN_CURSO", "SUBIENDO", "HECHO", "FALLIDO"]) {
    assert.equal(mostrar(estado, PLAN_PREGUNTA, { resumen: RESUMEN_NECESITA, error: { motivo: "x", en: estado } }), false, estado);
  }
});

await prueba("no sale en PLAN_LISTO ni POR_REVISAR sin pregunta", () => {
  assert.equal(mostrar("PLAN_LISTO", "RIESGO: BAJO\nUn plan.", null), false);
  assert.equal(mostrar("POR_REVISAR", "plan", { resumen: "Se construyó bien." }), false);
});

await prueba("no sale con puedeAprobar=false, ni en ERROR", () => {
  assert.equal(mostrar("ERROR", null, { error: { motivo: "x", en: "EN_CURSO" } }, false), false);
  assert.equal(mostrar("PLAN_LISTO", PLAN_PREGUNTA, null, false), false);
  assert.equal(mostrar("POR_REVISAR", "plan", { resumen: RESUMEN_NECESITA }, false), false);
});

await prueba("la pregunta es recogida.linea cuando existe, aunque haya error.motivo", () => {
  const resultado = { error: { motivo: "otro motivo", en: "EN_CURSO" }, recogida: { veces: 1, linea: "¿Subo el cambio?" } };
  assert.equal(pregunta("ERROR", null, resultado), "¿Subo el cambio?");
});

await prueba("si recogida.linea es solo espacios, sale de preguntaDeLaTarjeta", () => {
  const resultado = { error: { motivo: "no compila", en: "EN_CURSO" }, recogida: { veces: 1, linea: "   " } };
  assert.equal(pregunta("ERROR", null, resultado), "no compila");
  assert.equal(pregunta("PLAN_LISTO", PLAN_PREGUNTA, null), "una decisión: ¿usamos el color azul?");
});

await prueba("la pregunta larga con saltos de línea queda en una línea de máximo 200 letras con «…»", () => {
  const larga = Array.from({ length: 60 }, (_, i) => `palabra${i}\n`).join("  ").repeat(2);
  assert.ok(larga.length >= 600);
  const texto = pregunta("ERROR", null, { recogida: { veces: 1, linea: larga } });
  assert.ok(texto);
  assert.ok(!/\n/.test(texto));
  assert.ok(texto.length <= 200);
  assert.ok(texto.endsWith("…"));
  const justo = pregunta("ERROR", null, { recogida: { veces: 1, linea: "a".repeat(200) } });
  assert.equal(justo, "a".repeat(200));
});

await prueba("si no hay nada, la pregunta es null", () => {
  assert.equal(pregunta("ERROR", null, null), null);
  assert.equal(pregunta("ERROR", null, { error: { motivo: "  ", en: "EN_CURSO" } }), null);
  assert.equal(pregunta("HECHO", null, null), null);
});

const PREGUNTA_PREVIA = { pregunta: "¿Usamos el color azul?\nO el verde", categoria: "DECISION", ronda: 1, cuando: "2026-11-29T10:00:00.000Z" };
const previa = (extra = {}) => ({ preguntaPrevia: { ...PREGUNTA_PREVIA, ...extra } });
const sinContestar = (estado, resultado) => caja.preguntaPreviaSinContestar({ estado, plan: null, resultado });

await prueba("pregunta previa: la caja sale en APROBADO sin respondidaEn si puede aprobar", () => {
  assert.equal(mostrar("APROBADO", null, previa()), true);
});

await prueba("pregunta previa: no sale si ya está respondida, si es PLANEANDO o si puedeAprobar es false", () => {
  assert.equal(mostrar("APROBADO", null, previa({ respondidaEn: "2026-11-29T11:00:00.000Z" })), false);
  assert.equal(mostrar("PLANEANDO", null, previa()), false);
  assert.equal(mostrar("APROBADO", null, previa(), false), false);
});

await prueba("pregunta previa: preguntaPreviaSinContestar da la pregunta en una línea o null", () => {
  assert.equal(sinContestar("APROBADO", previa()), "¿Usamos el color azul? O el verde");
  assert.equal(sinContestar("APROBADO", previa({ respondidaEn: "2026-11-29T11:00:00.000Z" })), null);
  assert.equal(sinContestar("PLANEANDO", previa()), null);
  assert.equal(sinContestar("APROBADO", null), null);
  const larga = sinContestar("APROBADO", previa({ pregunta: "palabra ".repeat(100) }));
  assert.ok(larga && larga.length <= 200 && larga.endsWith("…") && !/\n/.test(larga));
});

await prueba("pregunta previa: el texto de ayuda es el pedido", () => {
  assert.equal(caja.AYUDA_PREGUNTA_PREVIA, "Contesta y el Coordinador vuelve a planearla");
});

console.log(`\n${pruebas} pruebas de la caja de responder: todas ok`);

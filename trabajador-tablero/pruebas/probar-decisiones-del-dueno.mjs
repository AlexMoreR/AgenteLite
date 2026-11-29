// Pruebas de la revisión previa de decisiones del dueño (29-nov-2026, parte 1): reglas puras, sin CRM, red ni Claude.
//   node trabajador-tablero/pruebas/probar-decisiones-del-dueno.mjs   (también corre dentro de npm run test:trabajador-tablero)
import assert from "node:assert/strict";
import { completarConfig } from "../lib/config.mjs";
import { CATEGORIAS_DE_DECISION, TOPE_DE_RONDAS, decidirAntesDePlanear, leerRevisionPrevia, promptDeRevisionPrevia } from "../lib/decisiones-del-dueno.mjs";
import { MODELOS_POR_DEFECTO, MODELO_DE_LA_REVISION_PREVIA } from "../lib/modelos.mjs";

function prueba(nombre, fn) {
  fn();
  console.log(`ok - ${nombre}`);
}

const decidir = (texto, extra = {}) => decidirAntesDePlanear({ revision: leerRevisionPrevia(texto), rondasHechas: 0, ...extra });

prueba("sin decisiones que falten, se planea", () => {
  const r = decidir("NADA_FALTA");
  assert.equal(r.accion, "planear");
  assert.deepEqual(r.asumido, []);
});

prueba("con una de plata que falta, se pregunta con una sola pregunta de una línea", () => {
  const larga = "¿Cuánto se abona?" + " muy largo".repeat(60);
  const r = decidir(`FALTA: plata | 3 | ${larga}\nsegunda línea suelta`);
  assert.equal(r.accion, "preguntar");
  assert.equal(r.categoria, "plata");
  assert.equal(r.ronda, 1);
  assert.ok(!r.pregunta.includes("\n") && r.pregunta.length <= 200 && r.pregunta.length > 10);
});

prueba("si la categoría ya está escrita en un manual, no se pregunta", () => {
  const r = decidir("FALTA: plata | 3 | ¿Cuánto es el abono?\nYA_DECIDIDO: plata | docs/asesor/precios.md");
  assert.equal(r.accion, "planear");
});

prueba("con varias que faltan, solo se pregunta la más importante", () => {
  const r = decidir("FALTA: clienta | 1 | ¿Qué ve la clienta?\nFALTA: politica | 3 | ¿Se devuelve el abono?\nFALTA: plata | 2 | ¿Qué precio?");
  assert.equal(r.accion, "preguntar");
  assert.equal(r.categoria, "politica");
  assert.equal(r.pregunta, "¿Se devuelve el abono?");
});

prueba("a la 3.ª ronda se planea y trae lo asumido", () => {
  const r = decidir("FALTA: plata | 3 | ¿Cuánto es el abono?", { rondasHechas: TOPE_DE_RONDAS });
  assert.equal(r.accion, "planear");
  assert.equal(r.asumido.length, 1);
  assert.equal(r.asumido[0].categoria, "plata");
  assert.equal(decidir("FALTA: plata | 3 | ¿Cuánto?", { rondasHechas: 2 }).ronda, 3);
});

prueba("una categoría que no es de la lista, una importancia rara o una pregunta vacía se descartan", () => {
  const leida = leerRevisionPrevia("FALTA: color | 3 | ¿De qué color?\nFALTA: plata | 9 | ¿Cuánto?\nFALTA: plata | 2 |   \nFALTA: Caso raro | 2 | ¿Y si no paga?");
  assert.deepEqual(leida.faltan, [{ categoria: "caso_raro", importancia: 2, pregunta: "¿Y si no paga?" }]);
  assert.equal(decidir("FALTA: color | 3 | ¿De qué color?").accion, "planear");
});

prueba("si el dueño ya contestó esa pregunta, no se repite", () => {
  const texto = "FALTA: plata | 3 | ¿Cuánto es el abono?";
  assert.equal(decidir(texto, { respuestaDelDueno: { pregunta: "¿cuánto es el ABONO?", texto: "50%" } }).accion, "planear");
  assert.equal(decidir(texto, { respuestaDelDueno: [{ pregunta: "otra cosa", texto: "x" }, { pregunta: "¿Cuánto es el abono?", texto: "50%" }] }).accion, "planear");
  assert.equal(decidir(texto, { respuestaDelDueno: { pregunta: "otra cosa", texto: "x" } }).accion, "preguntar");
});

prueba("si faltan y NADA_FALTA vienen juntas, valen las faltas", () => {
  assert.equal(decidir("NADA_FALTA\nFALTA: clienta | 1 | ¿Qué recibe?").accion, "preguntar");
});

prueba("el prompt trae las categorías, la tarjeta, los manuales y los tres formatos", () => {
  const prompt = promptDeRevisionPrevia({ tarjeta: { titulo: "Cambiar abono", detalle: "Detalle ÚNICO 123" }, manuales: ["Manual ÚNICO 456"] });
  for (const clave of Object.keys(CATEGORIAS_DE_DECISION)) assert.ok(prompt.includes(clave), clave);
  assert.deepEqual(Object.keys(CATEGORIAS_DE_DECISION), ["plata", "politica", "caso_raro", "clienta"]);
  for (const parte of ["Detalle ÚNICO 123", "Manual ÚNICO 456", "FALTA:", "YA_DECIDIDO:", "NADA_FALTA"]) assert.ok(prompt.includes(parte), parte);
});

prueba('el modelo de la revisión previa es "sonnet" y nadie lo cambia', () => {
  assert.equal(MODELO_DE_LA_REVISION_PREVIA, "sonnet");
  assert.ok(!Object.keys(MODELOS_POR_DEFECTO).some((paso) => /revisionPrevia|revision_previa|decisiones/i.test(paso)));
  const config = { modelos: { revisionPrevia: "opus", desde: [{ fecha: "2020-01-01T00:00:00Z", paso: "revisionPrevia", modelo: "opus" }] } };
  assert.equal(MODELO_DE_LA_REVISION_PREVIA, "sonnet");
  // La config real tampoco acepta ese paso en `modelos.desde`.
  assert.throws(() => completarConfig(config), /modelos\.desde\[0\]\.paso/);
});

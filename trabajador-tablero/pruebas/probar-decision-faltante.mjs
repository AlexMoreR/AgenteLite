// Pruebas de las reglas puras de la decisión faltante (30-nov-2026, parte 3 de «preguntar antes de planear»).
//   node trabajador-tablero/pruebas/probar-decision-faltante.mjs   (también corre dentro de npm run test:trabajador-tablero)
import assert from "node:assert/strict";

import {
  bloqueDelReintento,
  decisionFaltanteDelReintento,
  decisionFaltantePendiente,
  esDecisionYaAnotada,
  esReintentoDeLaTarjeta,
  promptDeRevisionPrevia,
  supuestosDelPlan,
} from "../lib/decisiones-del-dueno.mjs";

let pruebas = 0;
function prueba(nombre, fn) {
  fn();
  pruebas += 1;
  console.log(`ok - ${nombre}`);
}

const intento = (causa, extra = {}) => ({ numero: 1, etapa: "planear", categoria: "decision_faltante", causa, accion: "esperar", cuentaComoIntento: false, ...extra });
const CAUSA = "Decisión faltante (plata): faltaba ¿Cuánto es el abono mínimo?; asumió 30 %";

prueba("el lector entiende «FALTABA: plata | … | …»", () => {
  assert.deepEqual(decisionFaltanteDelReintento("Algo\nFALTABA: plata | ¿Cuánto es el abono? | asumió 30 %\n"), { categoria: "plata", falto: "¿Cuánto es el abono?", asumio: "asumió 30 %" });
  assert.deepEqual(decisionFaltanteDelReintento("- **FALTABA:** Caso raro | ¿Qué pasa si no paga? | cancelar"), { categoria: "caso_raro", falto: "¿Qué pasa si no paga?", asumio: "cancelar" });
});

prueba("descarta las categorías que no son plata, politica, caso_raro o clienta, y las líneas incompletas", () => {
  assert.equal(decisionFaltanteDelReintento("FALTABA: tecnica | ¿Qué base? | Postgres"), null);
  assert.equal(decisionFaltanteDelReintento("FALTABA: plata | solo una parte"), null);
  assert.equal(decisionFaltanteDelReintento("NADA_FALTA"), null);
  assert.equal(decisionFaltanteDelReintento(""), null);
  assert.equal(decisionFaltanteDelReintento("FALTABA: tecnica | a | b\nFALTABA: clienta | ¿Qué ve? | un aviso")?.categoria, "clienta");
});

prueba("una decisión ya anotada no se anota dos veces (misma categoría y misma pregunta)", () => {
  const tarjeta = { id: "t1", ultimosIntentos: [intento(CAUSA)] };
  assert.equal(esDecisionYaAnotada(tarjeta, { categoria: "plata", falto: "¿CUÁNTO es el abono  mínimo?" }), true);
  assert.equal(esDecisionYaAnotada(tarjeta, { categoria: "politica", falto: "¿Cuánto es el abono mínimo?" }), false, "otra categoría");
  assert.equal(esDecisionYaAnotada(tarjeta, { categoria: "plata", falto: "¿Se devuelve el abono?" }), false, "otra pregunta");
  assert.equal(esDecisionYaAnotada({ id: "t2", ultimosIntentos: [] }, { categoria: "plata", falto: "¿Cuánto es el abono mínimo?" }), false);
});

prueba("una decision_faltante sin respuesta posterior está pendiente (y se pregunta primero)", () => {
  const tarjeta = { id: "t1", ultimosIntentos: [intento(CAUSA)] };
  assert.deepEqual(decisionFaltantePendiente(tarjeta), { categoria: "plata", falto: "¿Cuánto es el abono mínimo?", asumio: "30 %" });
  assert.equal(decisionFaltantePendiente({ id: "t1", ultimosIntentos: [] }), null);
  assert.equal(decisionFaltantePendiente({ id: "t1", ultimosIntentos: [{ categoria: "build", causa: "x" }] }), null);
});

prueba("con respuesta posterior (por fecha, por pregunta o sin usar) ya no está pendiente", () => {
  const conFecha = { ultimosIntentos: [intento(CAUSA, { cuando: "2026-11-29T10:00:00Z" })], respuestaDelDueno: { texto: "50 %", cuando: "2026-11-29T11:00:00Z" } };
  assert.equal(decisionFaltantePendiente(conFecha), null);
  const vieja = { ultimosIntentos: [intento(CAUSA, { cuando: "2026-11-29T12:00:00Z" })], respuestaDelDueno: { texto: "50 %", cuando: "2026-11-29T11:00:00Z" } };
  assert.ok(decisionFaltantePendiente(vieja), "la respuesta es anterior a la decisión");
  const mismaPregunta = { ultimosIntentos: [intento(CAUSA)], resultado: { error: { cuando: "2026-11-29T15:00:00Z" } }, respuestaDelDueno: { texto: "50 %", pregunta: "¿Cuánto es el abono mínimo?", cuando: "2026-11-29T11:00:00Z" } };
  assert.equal(decisionFaltantePendiente(mismaPregunta), null, "respondió esa misma pregunta aunque falló después");
  const sinUsar = { ultimosIntentos: [intento(CAUSA)], respuestaDelDueno: { texto: "50 %", cuando: "2026-11-29T11:00:00Z" } };
  assert.equal(decisionFaltantePendiente(sinUsar), null);
});

prueba("reintento: se detecta por la falla previa y el prompt trae causa, supuestos y respuestas", () => {
  assert.equal(esReintentoDeLaTarjeta({ resultado: { error: { mensaje: "falló" } } }), true);
  assert.equal(esReintentoDeLaTarjeta({ ultimosIntentos: [{ categoria: "fallan_pruebas", causa: "x", cuentaComoIntento: true }] }), true);
  assert.equal(esReintentoDeLaTarjeta({ ultimosIntentos: [intento(CAUSA)] }), false);
  assert.equal(esReintentoDeLaTarjeta({}), false);
  const plan = "1. Qué se cambia\nSUPUESTOS:\n- El abono es 30 %.\n- Sin descuento.\n\nPREGUNTAS ABIERTAS: ninguna";
  assert.equal(supuestosDelPlan(plan), "- El abono es 30 %. ; - Sin descuento.");
  const prompt = promptDeRevisionPrevia({ tarjeta: { titulo: "T", detalle: "D" }, manuales: "", reintento: { causa: "pruebas fallaron", supuestos: supuestosDelPlan(plan), respuestas: [{ texto: "50 %", pregunta: "¿Cuánto?" }] } });
  for (const texto of ["pruebas fallaron", "El abono es 30 %", "¿Cuánto? -> 50 %", "FALTABA: <categoria> | <qué decisión faltaba> | <qué asumió el plan>"]) assert.ok(prompt.includes(texto), texto);
  assert.ok(!promptDeRevisionPrevia({ tarjeta: { titulo: "T" } }).includes("FALTABA"), "sin reintento no se pide FALTABA");
  assert.deepEqual(bloqueDelReintento(null), []);
});

console.log(`ok - ${pruebas} pruebas de la decisión faltante`);

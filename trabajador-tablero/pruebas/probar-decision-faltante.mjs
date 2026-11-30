// Pruebas de las reglas puras de «decisión faltante» (29-nov-2026, parte 3 de «Coordinador: preguntar ANTES de planear»).
//   node trabajador-tablero/pruebas/probar-decision-faltante.mjs   (también corre dentro de npm run test:trabajador-tablero)
import assert from "node:assert/strict";

import {
  causaDeLaFallaPrevia,
  decisionFaltanteDelReintento,
  decisionFaltantePendiente,
  esDecisionYaAnotada,
  promptDeRevisionPrevia,
  supuestosDelPlan,
} from "../lib/decisiones-del-dueno.mjs";

let pruebas = 0;
function prueba(nombre, fn) {
  fn();
  pruebas += 1;
  console.log(`ok - ${nombre}`);
}

const nota = (categoria, falto, asumio) => ({ numero: 2, etapa: "planear", categoria: "decision_faltante", causa: `Decisión faltante (${categoria}): faltaba ${falto}; asumió ${asumio}`, accion: "esperar", cuentaComoIntento: false });
const tarjeta = (extra = {}) => ({ id: "tarjeta-1", titulo: "Subir el abono", detalle: "x", ultimosIntentos: [], ...extra });

prueba("el lector entiende FALTABA con una de las 4 categorías", () => {
  assert.deepEqual(decisionFaltanteDelReintento("FALTABA: plata | ¿Cuánto es el abono mínimo? | asumió 50 %"), {
    categoria: "plata",
    falto: "¿Cuánto es el abono mínimo?",
    asumio: "asumió 50 %",
  });
  assert.equal(decisionFaltanteDelReintento("**FALTABA: Caso raro | qué pasa si paga dos veces | devolvió todo**")?.categoria, "caso_raro");
  assert.equal(decisionFaltanteDelReintento("NADA_FALTA\n- FALTABA: clienta | qué ve la clienta | el saldo")?.categoria, "clienta");
  assert.equal(decisionFaltanteDelReintento("FALTABA: politica | quién aprueba | la asesora")?.categoria, "politica");
});

prueba("el lector descarta categorías que no son de las 4 y líneas incompletas", () => {
  assert.equal(decisionFaltanteDelReintento("FALTABA: tecnica | ¿qué versión? | la 20"), null);
  assert.equal(decisionFaltanteDelReintento("FALTABA: plata | solo una parte"), null);
  assert.equal(decisionFaltanteDelReintento("FALTABA: plata |  | asumió algo"), null);
  assert.equal(decisionFaltanteDelReintento("FALTA: plata | 3 | ¿cuánto?"), null);
  assert.equal(decisionFaltanteDelReintento("NADA_FALTA"), null);
  assert.equal(decisionFaltanteDelReintento(undefined), null);
});

prueba("una decisión ya anotada no se anota dos veces (misma tarjeta + categoría + pregunta)", () => {
  const anotada = tarjeta({ ultimosIntentos: [nota("plata", "¿Cuánto es el abono mínimo?", "50 %")] });
  const igual = { categoria: "plata", falto: "¿cuánto es el  abono mínimo?", asumio: "otro" };
  assert.equal(esDecisionYaAnotada({ tarjeta: anotada, decision: igual }), true);
  assert.equal(esDecisionYaAnotada({ tarjeta: anotada, decision: { ...igual, categoria: "politica" } }), false, "otra categoría");
  assert.equal(esDecisionYaAnotada({ tarjeta: anotada, decision: { ...igual, falto: "¿Quién cobra el saldo?" } }), false, "otra pregunta");
  assert.equal(esDecisionYaAnotada({ tarjeta: tarjeta(), decision: igual }), false, "sin anotaciones");
  // Una anotación conocida de OTRA tarjeta no cuenta.
  assert.equal(esDecisionYaAnotada({ tarjeta: tarjeta(), decision: igual, anotadas: [{ tarjetaId: "otra", categoria: "plata", falto: igual.falto }] }), false);
  assert.equal(esDecisionYaAnotada({ tarjeta: tarjeta(), decision: igual, anotadas: [{ tarjetaId: "tarjeta-1", categoria: "plata", falto: igual.falto }] }), true);
});

prueba("una decision_faltante sin respuesta posterior está pendiente (y se pregunta primero)", () => {
  const t = tarjeta({ ultimosIntentos: [nota("plata", "¿Cuánto es el abono mínimo?", "50 %")], resultado: { error: { motivo: "falló", cuando: "2026-11-29T10:00:00Z" } } });
  assert.deepEqual(decisionFaltantePendiente(t), { categoria: "plata", falto: "¿Cuánto es el abono mínimo?", asumio: "50 %" });
  assert.equal(decisionFaltantePendiente(tarjeta()), null, "sin anotación");
});

prueba("con una respuesta del dueño después, ya no está pendiente", () => {
  const intentos = [nota("plata", "¿Cuánto es el abono mínimo?", "50 %")];
  const despues = tarjeta({
    ultimosIntentos: intentos,
    resultado: { error: { motivo: "falló", cuando: "2026-11-29T10:00:00Z" }, respuestaDelDueno: { texto: "30 %", pregunta: "otra cosa", cuando: "2026-11-29T11:00:00Z" } },
  });
  assert.equal(decisionFaltantePendiente(despues), null);
  const antes = tarjeta({
    ultimosIntentos: intentos,
    resultado: { error: { motivo: "falló de nuevo", cuando: "2026-11-29T12:00:00Z" }, respuestaDelDueno: { texto: "30 %", pregunta: "otra cosa", cuando: "2026-11-29T11:00:00Z" } },
  });
  assert.notEqual(decisionFaltantePendiente(antes), null, "la respuesta es anterior a la última falla");
  const misma = tarjeta({
    ultimosIntentos: intentos,
    resultado: { error: { motivo: "falló", cuando: "2026-11-29T12:00:00Z" }, preguntasPrevias: [{ pregunta: "¿Cuánto es el abono mínimo?", categoria: "plata", respondidaEn: "2026-11-29T13:00:00Z" }] },
  });
  assert.equal(decisionFaltantePendiente(misma), null, "la ronda con esa pregunta ya se contestó");
});

prueba("los supuestos del plan anterior se sacan de su sección", () => {
  const plan = "1. Qué se cambia\nCRITERIOS DE ACEPTACIÓN:\n1. algo\nFUERA DE ALCANCE:\n- nada\nSUPUESTOS:\n- El abono es 50 % porque sí.\n- Sin descuento.\nPREGUNTAS ABIERTAS: ninguna";
  assert.equal(supuestosDelPlan(plan), "- El abono es 50 % porque sí.\n- Sin descuento.");
  assert.equal(supuestosDelPlan("sin la sección"), "");
});

prueba("el prompt de un reintento trae la causa, los supuestos, la respuesta y la línea FALTABA; el del primer intento no", () => {
  const reintento = tarjeta({
    plan: "SUPUESTOS:\n- abono 50 %\nPREGUNTAS ABIERTAS: ninguna",
    resultado: { error: { motivo: "El abono salió mal", cuando: "2026-11-29T10:00:00Z" }, respuestaDelDueno: { texto: "30 %", pregunta: "¿Abono?", cuando: "2026-11-29T11:00:00Z" } },
  });
  const p = promptDeRevisionPrevia({ tarjeta: reintento, manuales: [] });
  for (const texto of ["REINTENTO", "El abono salió mal", "abono 50 %", "Respuesta: 30 %", "FALTABA: <categoria> | <qué decisión faltaba> | <qué asumió el plan>"]) assert.ok(p.includes(texto), texto);
  const primero = promptDeRevisionPrevia({ tarjeta: tarjeta(), manuales: [] });
  assert.ok(!primero.includes("FALTABA") && !primero.includes("REINTENTO"));
  assert.equal(causaDeLaFallaPrevia(tarjeta({ ultimosIntentos: [{ categoria: "build", causa: "no compila", cuentaComoIntento: true }] })), "no compila");
});

console.log(`ok - ${pruebas} pruebas de decisión faltante`);

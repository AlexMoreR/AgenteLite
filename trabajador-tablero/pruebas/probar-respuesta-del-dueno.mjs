// Pruebas de la RESPUESTA DEL DUEÑO en el Coordinador (29-nov-2026, parte 2 de «el Coordinador sigue solo con la respuesta del
// dueño»): reglas puras y que el bloque llegue a los prompts de planear y construir. Sin CRM, sin red y sin Claude.
//   node trabajador-tablero/pruebas/probar-respuesta-del-dueno.mjs   (también corre dentro de npm run test:trabajador-tablero)
import assert from "node:assert/strict";
import { promptDeConstruir, promptDelPlan } from "../lib/etapas.mjs";
import { decidir, diagnosticar } from "../lib/diagnostico.mjs";
import { decidirRecogida } from "../lib/recoger-errores.mjs";
import { bloqueDeLaRespuesta, decisionConRespuesta, esLaMismaPregunta, respuestaDeLaTarjeta, respuestaSinUsar, volvioAPreguntarLoRespondido } from "../lib/respuesta-del-dueno.mjs";

let pruebas = 0;
async function prueba(nombre, fn) {
  await fn();
  pruebas += 1;
  console.log(`ok - ${nombre}`);
}

const TITULO = "Respuesta del dueño (síguela tal cual)";
const respuesta = { texto: "  Usa el precio de lista.  ", pregunta: "¿Qué precio uso?", cuando: "2026-11-29T10:00:00.000Z" };
const tarjetaBase = { id: "cmyjn7ul5g0000000000000", titulo: "Tarea de prueba", tablero: "Empresa Magilus", detalle: "Cambiar el precio de la ficha.", intentos: 1 };
const repo = { clave: "aizencrm", nombre: "aizencrm" };

await prueba("(a) respuestaDeLaTarjeta: campo propio, campo dentro de resultado y basura", () => {
  const esperada = { texto: "Usa el precio de lista.", pregunta: "¿Qué precio uso?", cuando: respuesta.cuando };
  assert.deepEqual(respuestaDeLaTarjeta({ ...tarjetaBase, respuestaDelDueno: respuesta }), esperada);
  assert.deepEqual(respuestaDeLaTarjeta({ ...tarjetaBase, resultado: { respuestaDelDueno: respuesta } }), esperada);
  assert.deepEqual(respuestaDeLaTarjeta({ respuestaDelDueno: { texto: "Sí", cuando: respuesta.cuando } }), { texto: "Sí", pregunta: null, cuando: respuesta.cuando });
  assert.equal(respuestaDeLaTarjeta({ ...tarjetaBase, respuestaDelDueno: { ...respuesta, texto: "   " } }), null, "texto vacío");
  assert.equal(respuestaDeLaTarjeta({ ...tarjetaBase, respuestaDelDueno: { ...respuesta, cuando: "ayer" } }), null, "cuando inválido");
  assert.equal(respuestaDeLaTarjeta({ ...tarjetaBase, respuestaDelDueno: { ...respuesta, cuando: 5 } }), null, "cuando que no es texto");
  for (const basura of ["texto", 7, [], [respuesta], true]) assert.equal(respuestaDeLaTarjeta({ respuestaDelDueno: basura }), null);
  for (const tarjeta of [null, undefined, "x", 3, [], {}, { resultado: "x" }, { resultado: { respuestaDelDueno: null } }]) assert.equal(respuestaDeLaTarjeta(tarjeta), null);
  assert.equal(respuestaDeLaTarjeta({ respuestaDelDueno: { ...respuesta, texto: "a".repeat(5000) } }).texto.length, 4000, "recorta a 4000");
});

await prueba("(b) respuestaSinUsar: sin error, con error anterior y con error posterior", () => {
  const con = (error) => ({ ...tarjetaBase, respuestaDelDueno: respuesta, resultado: error ? { error } : {} });
  assert.equal(respuestaSinUsar(con(null)), true, "sin error");
  assert.equal(respuestaSinUsar(con({ motivo: "x", cuando: "2026-11-29T09:00:00.000Z" })), true, "error anterior a la respuesta");
  assert.equal(respuestaSinUsar(con({ motivo: "x", cuando: "2026-11-29T11:00:00.000Z" })), false, "error posterior a la respuesta");
  assert.equal(respuestaSinUsar({ ...tarjetaBase, resultado: { error: { cuando: "2026-11-29T11:00:00.000Z" } } }), false, "sin respuesta");
});

await prueba("(c) esLaMismaPregunta: tildes, mayúsculas, prefijo, distinta y vacía", () => {
  assert.equal(esLaMismaPregunta("¿Qué precio uso?", "¿QUE   PRECIO uso?"), true, "mayúsculas, tildes y espacios");
  assert.equal(esLaMismaPregunta("Cuál es el envío", "cual es el envio"), true, "tildes");
  const larga = "¿Qué precio debo usar para los productos de la ficha nueva cuando el cliente pide envío a provincia?";
  assert.equal(esLaMismaPregunta(larga, `${larga} Responde con un número.`), true, "prefijo");
  assert.equal(esLaMismaPregunta("¿Qué precio uso?", "¿Qué precio uso? Y otra cosa más"), false, "prefijo corto no cuenta");
  assert.equal(esLaMismaPregunta("¿Qué precio uso?", "¿Qué color uso?"), false, "distinta");
  assert.equal(esLaMismaPregunta("", "¿Qué precio uso?"), false);
  assert.equal(esLaMismaPregunta("¿Qué precio uso?", null), false);
  assert.equal(esLaMismaPregunta("  ", "  "), false);
});

await prueba("(d) bloqueDeLaRespuesta: título, pregunta, respuesta y la línea de no volver a preguntar", () => {
  assert.equal(bloqueDeLaRespuesta(null), "");
  const bloque = bloqueDeLaRespuesta(respuestaDeLaTarjeta({ respuestaDelDueno: respuesta }));
  assert.ok(bloque.includes(TITULO));
  assert.ok(bloque.includes("¿Qué precio uso?") && bloque.includes("Usa el precio de lista."));
  assert.ok(bloque.includes("Ya respondió esto: no lo vuelvas a preguntar ni pongas NECESITO por lo mismo"));
  assert.ok(!bloqueDeLaRespuesta({ texto: "Sí", pregunta: null, cuando: respuesta.cuando }).includes("Pregunta:"), "sin pregunta, no hay línea de pregunta");
  assert.ok(bloqueDeLaRespuesta({ texto: "b".repeat(9000), pregunta: null }).length < 4400, "recorta a 4000");
});

await prueba("(e) promptDelPlan y promptDeConstruir traen el bloque justo después del Detalle; sin respuesta, el texto no cambia", () => {
  const con = { ...tarjetaBase, respuestaDelDueno: respuesta };
  const sinCampo = tarjetaBase;
  const conNull = { ...tarjetaBase, respuestaDelDueno: null };
  const prompts = [
    (t) => promptDelPlan(t, repo),
    (t) => promptDeConstruir({ ...t, plan: "Cambiar src/a.ts" }, repo, "tablero/x"),
  ];
  for (const armar of prompts) {
    const texto = armar(con);
    const detalle = texto.indexOf("Detalle:\nCambiar el precio de la ficha.");
    const bloque = texto.indexOf(TITULO);
    assert.ok(detalle >= 0 && bloque > detalle, "el bloque va después del Detalle");
    assert.equal(texto.slice(detalle).split("\n\n")[1].startsWith(TITULO), true, "justo después del Detalle");
    assert.ok(!armar(sinCampo).includes(TITULO), "sin respuesta no hay bloque");
    assert.equal(armar(conNull), armar(sinCampo), "sin respuesta el texto es idéntico");
  }
});

// ---- Parte 3 (29-nov-2026): un solo intento más con la respuesta del dueño ----
// `decidir` es el decidirConTope de este repo: aplica el tope real (TOPE_DE_INTENTOS_REALES) con la config por defecto.
const fallaDeCodigo = () => diagnosticar({ error: "error TS2322: Type 'string' is not assignable to type 'number'.", etapa: "construir", tarjeta: {} });
const conRespuesta = { ...tarjetaBase, respuestaDelDueno: respuesta };
const conRespuestaUsada = { ...conRespuesta, resultado: { error: { motivo: "x", cuando: "2026-11-29T11:00:00.000Z" } } };

await prueba("(f) con respuesta sin usar y una falla de código: escalar, sin agotado", () => {
  const diagnostico = fallaDeCodigo();
  const sin = decidir({ diagnostico, tarjeta: tarjetaBase, etapa: "construir" });
  assert.equal(sin.accion, "reparar", "sin respuesta sigue reparando");
  const con = decidir({ diagnostico, tarjeta: conRespuesta, etapa: "construir" });
  assert.equal(con.accion, "escalar");
  assert.equal(con.agotado, undefined, "sin agotado: sale el aviso de parada");
  assert.ok(con.motivo.startsWith("Falló aun siguiendo tu respuesta: "), con.motivo);
  // También partir y otra estrategia.
  const partir = decisionConRespuesta({ accion: "partir", cuenta: false, motivo: "es muy grande" }, conRespuesta);
  assert.equal(partir.accion, "escalar");
  const estrategia = decisionConRespuesta({ accion: "reparar", cuenta: true, estrategia: "opus", causa: "otra causa", motivo: "m" }, conRespuesta);
  assert.equal(estrategia.accion, "escalar");
  assert.equal(estrategia.motivo, "Falló aun siguiendo tu respuesta: otra causa");
});

await prueba("(g) sin respuesta (o ya usada) la decisión es idéntica a la de hoy", () => {
  const diagnostico = fallaDeCodigo();
  const base = decidir({ diagnostico, tarjeta: tarjetaBase, etapa: "construir" });
  assert.deepEqual(decidir({ diagnostico, tarjeta: { ...tarjetaBase, respuestaDelDueno: null }, etapa: "construir" }), base);
  assert.deepEqual(decidir({ diagnostico, tarjeta: conRespuestaUsada, etapa: "construir" }).accion, base.accion, "ya usada: como hoy");
  const decision = { accion: "reparar", cuenta: true, motivo: "m" };
  assert.equal(decisionConRespuesta(decision, tarjetaBase), decision);
  assert.equal(decisionConRespuesta(null, conRespuesta), null);
});

await prueba("(h) límite de Claude, Coordinador cortado, PC cargado y choque con main siguen en esperar", () => {
  for (const categoria of ["limite_claude", "coordinador_cortado", "pc_sobrecargado", "choca_con_main"]) {
    const diagnostico = { categoria, causa: categoria, error: categoria };
    const sin = decidir({ diagnostico, tarjeta: tarjetaBase, etapa: "construir" });
    const con = decidir({ diagnostico, tarjeta: conRespuesta, etapa: "construir" });
    assert.equal(sin.accion, "esperar", `${categoria} sin respuesta`);
    assert.deepEqual(con, sin, `${categoria} con respuesta`);
  }
});

await prueba("(i) decidirRecogida: con la respuesta ya usada devuelve saltar; sin respuesta o sin usar, como hoy", () => {
  const enError = { ...conRespuestaUsada, titulo: "T", plan: "Plan", recogidas: 0, motivo: "Se acabó el límite de uso de Claude", ultimoError: "", ultimosIntentos: [] };
  const salto = decidirRecogida(enError);
  assert.equal(salto.accion, "saltar");
  assert.equal(salto.motivo, "ya falló siguiendo tu respuesta: solo Reintentar del dueño");
  const sinRespuesta = decidirRecogida({ ...enError, respuestaDelDueno: null, resultado: undefined });
  assert.notEqual(sinRespuesta.accion, "saltar", "sin respuesta no se salta por este motivo");
  const pasajera = decidirRecogida({ ...enError, resultado: undefined, motivo: "La tarjeta venció en el CRM mientras se trabajaba." });
  assert.equal(pasajera.accion, "reintentar", "sin saber cuándo falló, una falla pasajera sigue como hoy");
  const sinUsar = decidirRecogida({ ...enError, resultado: { error: { cuando: "2026-11-29T09:00:00.000Z" } } });
  assert.notEqual(sinUsar.motivo, salto.motivo, "error anterior a la respuesta: no es este salto");
});

await prueba("(j) la misma pregunta se para sin aviso «necesita»; una distinta sigue como hoy", () => {
  const igual = volvioAPreguntarLoRespondido(conRespuesta, { tipo: "decisión", detalle: "¿QUE precio uso?" });
  assert.equal(igual.repite, true);
  assert.equal(igual.motivo, "Volvió a preguntar lo que ya respondiste: ¿QUE precio uso?");
  assert.equal(volvioAPreguntarLoRespondido(conRespuesta, "¿Qué precio uso?").repite, true, "también con texto suelto (pregunta de la nube)");
  assert.equal(volvioAPreguntarLoRespondido(conRespuesta, { detalle: "¿Qué color uso?" }).repite, false, "pregunta distinta");
  assert.equal(volvioAPreguntarLoRespondido(tarjetaBase, { detalle: "¿Qué precio uso?" }).repite, false, "sin respuesta");
  assert.equal(volvioAPreguntarLoRespondido(conRespuestaUsada, { detalle: "¿Qué precio uso?" }).repite, false, "respuesta ya usada");
  assert.equal(volvioAPreguntarLoRespondido({ ...tarjetaBase, respuestaDelDueno: { texto: "Sí", cuando: respuesta.cuando } }, { detalle: "x" }).repite, false, "respuesta sin pregunta guardada");
  // El motivo viaja por la decisión normal: escala (aviso de parada), nunca repara con la respuesta sin usar.
  const diagnostico = diagnosticar({ error: igual.motivo, etapa: "construir", tarjeta: conRespuesta });
  const decision = decidir({ diagnostico, tarjeta: conRespuesta, etapa: "construir" });
  assert.equal(decision.accion, "escalar");
  assert.equal(decision.agotado, undefined);
  assert.ok(decision.motivo.includes("Volvió a preguntar lo que ya respondiste"));
});

console.log(`${pruebas} pruebas OK`);

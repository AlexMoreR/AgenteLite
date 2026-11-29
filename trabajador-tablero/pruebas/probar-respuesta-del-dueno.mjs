// Pruebas de la RESPUESTA DEL DUEÑO en el Coordinador (29-nov-2026, parte 2 de «el Coordinador sigue solo con la respuesta del
// dueño»): reglas puras y que el bloque llegue a los prompts de planear y construir. Sin CRM, sin red y sin Claude.
//   node trabajador-tablero/pruebas/probar-respuesta-del-dueno.mjs   (también corre dentro de npm run test:trabajador-tablero)
import assert from "node:assert/strict";
import { promptDeConstruir, promptDelPlan } from "../lib/etapas.mjs";
import { decidir, TOPE_DE_INTENTOS_REALES } from "../lib/diagnostico.mjs";
import { decidirRecogida } from "../lib/recoger-errores.mjs";
import { bloqueDeLaRespuesta, decisionConRespuesta, esLaMismaPregunta, motivoDeLaPreguntaRepetida, respuestaDeLaTarjeta, respuestaSinUsar } from "../lib/respuesta-del-dueno.mjs";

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

const conRespuesta = { ...tarjetaBase, respuestaDelDueno: respuesta, reparaciones: 0, ultimosIntentos: [] };
const falla = { categoria: "no_compila", causa: "no compila: falta un import", error: "error TS2304: Cannot find name 'x'" };
const decidirCon = (tarjeta, diagnostico = falla) => decidir({ diagnostico, tarjeta, etapa: "construir" });

await prueba("(f) con respuesta sin usar y una falla de código: escalar, sin agotado", () => {
  const sin = decidirCon({ ...tarjetaBase, reparaciones: 0, ultimosIntentos: [] });
  assert.equal(sin.accion, "reparar", "sin respuesta sigue reparando");
  const con = decidirCon(conRespuesta);
  assert.equal(con.accion, "escalar");
  assert.notEqual(con.agotado, true);
  assert.match(con.motivo, /^Falló aun siguiendo tu respuesta: /);
  assert.equal(TOPE_DE_INTENTOS_REALES, 2, "el tope real no cambia");
});

await prueba("(g) sin respuesta la decisión es idéntica a la de hoy; con límite de Claude sigue «esperar»", () => {
  const entrada = { diagnostico: falla, tarjeta: { ...tarjetaBase, reparaciones: 0, ultimosIntentos: [] }, etapa: "construir" };
  assert.deepEqual(decidir(entrada), decidir({ ...entrada, tarjeta: { ...entrada.tarjeta, respuestaDelDueno: null } }));
  const decision = { accion: "reparar", cuenta: true, motivo: "x" };
  assert.equal(decisionConRespuesta(decision, tarjetaBase), decision, "sin respuesta devuelve la misma");
  const limite = decidirCon(conRespuesta, { categoria: "limite_claude", causa: "límite de uso", error: "usage limit" });
  assert.equal(limite.accion, "esperar");
  for (const categoria of ["coordinador_cortado", "pc_sobrecargado", "choca_con_main"]) {
    assert.equal(decidirCon(conRespuesta, { categoria, causa: categoria, error: categoria }).accion, "esperar", categoria);
  }
  const partir = decisionConRespuesta({ accion: "partir", cuenta: false, motivo: "grande" }, conRespuesta);
  assert.equal(partir.accion, "escalar");
  assert.equal(partir.agotado, undefined);
});

await prueba("(h) con la respuesta ya usada, decidirRecogida salta", () => {
  const usada = { ...tarjetaBase, respuestaDelDueno: respuesta, resultado: { error: { cuando: "2026-11-29T11:00:00.000Z" } }, motivo: "error TS2304", ultimoError: "error TS2304", ultimosIntentos: [] };
  const decision = decidirRecogida(usada);
  assert.equal(decision.accion, "saltar");
  assert.match(decision.motivo, /ya falló siguiendo tu respuesta: solo Reintentar del dueño/);
  // La forma real de /errores: la respuesta, sin `resultado` ni la hora del error.
  const deErrores = decidirRecogida({ ...tarjetaBase, respuestaDelDueno: respuesta, motivo: "error TS2304", ultimoError: "error TS2304", ultimosIntentos: [] });
  assert.equal(deErrores.accion, "saltar");
  assert.match(deErrores.motivo, /ya falló siguiendo tu respuesta/);
  const sinUsar = decidirRecogida({ ...usada, resultado: { error: { cuando: "2026-11-29T09:00:00.000Z" } } });
  assert.notEqual(sinUsar.motivo, decision.motivo, "con la respuesta sin usar no aplica");
});

await prueba("(i) la misma pregunta se para sin aviso «necesita»; una distinta sigue igual", () => {
  const motivo = motivoDeLaPreguntaRepetida(conRespuesta, "  ¿qué PRECIO uso? ");
  assert.match(motivo, /^Volvió a preguntar lo que ya respondiste: /);
  assert.equal(motivoDeLaPreguntaRepetida(conRespuesta, "¿Qué color uso para el botón?"), null, "pregunta distinta");
  assert.equal(motivoDeLaPreguntaRepetida(tarjetaBase, "¿Qué precio uso?"), null, "sin respuesta");
  const usada = { ...conRespuesta, resultado: { error: { cuando: "2026-11-29T11:00:00.000Z" } } };
  assert.equal(motivoDeLaPreguntaRepetida(usada, "¿Qué precio uso?"), null, "respuesta ya usada");
  assert.equal(motivoDeLaPreguntaRepetida(conRespuesta, undefined), null, "sin pregunta pedida");
});

console.log(`${pruebas} pruebas OK`);

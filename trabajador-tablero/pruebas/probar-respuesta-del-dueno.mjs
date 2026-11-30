// Pruebas de la RESPUESTA DEL DUEÑO en el Coordinador (29-nov-2026, parte 2 de «el Coordinador sigue solo con la respuesta del
// dueño»): reglas puras y que el bloque llegue a los prompts de planear y construir. Sin CRM, sin red y sin Claude.
//   node trabajador-tablero/pruebas/probar-respuesta-del-dueno.mjs   (también corre dentro de npm run test:trabajador-tablero)
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ErrorDeEtapa } from "../lib/etapas.mjs";
import { manejarFalla } from "../lib/bucle.mjs";
import { completarConfig } from "../lib/config.mjs";
import { promptDeConstruir, promptDelPlan } from "../lib/etapas.mjs";
import { decidir as decidirConTope, resumenDeEscalada } from "../lib/diagnostico.mjs";
import { decidirRecogida } from "../lib/recoger-errores.mjs";
import { crearCrm } from "../lib/crm.mjs";
import { bloqueDeLaRespuesta, decisionConRespuesta, esLaMismaPregunta, motivoDePreguntaRepetida, respuestaDeLaTarjeta, respuestaSinUsar, respuestasDeLaTarjeta } from "../lib/respuesta-del-dueno.mjs";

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

const fallaDeCodigo = { categoria: "no_compila", causa: "No compila: falta un import en src/a.ts" };
const conRespuesta = { ...tarjetaBase, reparaciones: 0, topeReparaciones: 3, ultimosIntentos: [], respuestaDelDueno: respuesta };
const sinRespuesta = { ...tarjetaBase, reparaciones: 0, topeReparaciones: 3, ultimosIntentos: [] };

await prueba("(f) con respuesta sin usar, una falla de código escala sin agotado", () => {
  const d = decidirConTope({ diagnostico: fallaDeCodigo, tarjeta: conRespuesta, etapa: "construir", config: {} });
  assert.equal(d.accion, "escalar");
  assert.equal(d.cuenta, true);
  assert.ok(!d.agotado, "sin agotado: el aviso de parada sale una vez");
  assert.ok(d.motivo.startsWith("Falló aun siguiendo tu respuesta: "), d.motivo);
  assert.ok(d.motivo.includes("No compila"));
  // El resumen que ve el dueño trae el motivo nuevo, no el texto de «no había forma segura de repararlo».
  const resumen = resumenDeEscalada({ tarjeta: conRespuesta, diagnostico: fallaDeCodigo, decision: d, etapa: "construir" });
  assert.ok(resumen.startsWith("Qué falló: Falló aun siguiendo tu respuesta: "), resumen);
  assert.ok(!resumen.includes("no había forma segura"));
});

await prueba("(g) sin respuesta, la decisión es la de siempre", () => {
  const sola = decidirConTope({ diagnostico: fallaDeCodigo, tarjeta: sinRespuesta, etapa: "construir", config: {} });
  assert.equal(sola.accion, "reparar");
  const nula = decidirConTope({ diagnostico: fallaDeCodigo, tarjeta: { ...sinRespuesta, respuestaDelDueno: null }, etapa: "construir", config: {} });
  assert.deepEqual(nula, sola);
  const decision = { accion: "reparar", cuenta: true, motivo: "x" };
  assert.equal(decisionConRespuesta(decision, sinRespuesta), decision, "tal cual");
});

await prueba("(h) las fallas que no cuentan como intento siguen igual con respuesta", () => {
  for (const categoria of ["limite_claude", "coordinador_cortado", "pc_sobrecargado", "choca_con_main"]) {
    const con = decidirConTope({ diagnostico: { categoria, causa: categoria }, tarjeta: conRespuesta, etapa: "construir", config: {} });
    const sin = decidirConTope({ diagnostico: { categoria, causa: categoria }, tarjeta: sinRespuesta, etapa: "construir", config: {} });
    assert.equal(con.accion, "esperar", categoria);
    assert.deepEqual(con, sin, categoria);
  }
});

await prueba("(i) con la respuesta ya usada, decidirRecogida salta; sin usar no la toca", () => {
  const fallida = { ...conRespuesta, motivo: "No compila: falta un import", resultado: { error: { motivo: "x", cuando: "2026-11-29T11:00:00.000Z" } } };
  const d = decidirRecogida(fallida);
  assert.equal(d.accion, "saltar");
  assert.equal(d.motivo, "ya falló siguiendo tu respuesta: solo Reintentar del dueño");
  const antes = { ...fallida, resultado: { error: { cuando: "2026-11-29T09:00:00.000Z" } } };
  assert.notEqual(decidirRecogida(antes).motivo, d.motivo, "error anterior a la respuesta: sigue como hoy");
  assert.notEqual(decidirRecogida({ ...sinRespuesta, motivo: "No compila" }).motivo, d.motivo, "sin respuesta: sigue como hoy");
});

await prueba("(j) la misma pregunta se para sin aviso «necesita»; una distinta sigue como hoy", () => {
  const motivo = motivoDePreguntaRepetida(conRespuesta, { tipo: "decisión", detalle: "¿QUE precio uso?" });
  assert.ok(motivo && motivo.startsWith("Volvió a preguntar lo que ya respondiste: "), motivo);
  assert.equal(motivoDePreguntaRepetida(conRespuesta, { tipo: "decisión", detalle: "¿Qué color uso?" }), null, "distinta");
  assert.equal(motivoDePreguntaRepetida(sinRespuesta, { tipo: "decisión", detalle: "¿Qué precio uso?" }), null, "sin respuesta");
  const usada = { ...conRespuesta, resultado: { error: { cuando: "2026-11-29T11:00:00.000Z" } } };
  assert.equal(motivoDePreguntaRepetida(usada, { tipo: "decisión", detalle: "¿Qué precio uso?" }), null, "respuesta ya usada");
  assert.equal(motivoDePreguntaRepetida(conRespuesta, null), null);
});

await prueba("(k) manejarFalla con la pregunta repetida: ERROR con el motivo, sin reparar ni aviso «necesita»", async () => {
  const llamadas = [];
  const crm = {
    reparar: async () => (llamadas.push("reparar"), { ok: true }),
    aviso: async () => (llamadas.push("aviso"), { ok: true }),
    soltar: async () => (llamadas.push("soltar"), { ok: true }),
    causaExterna: async () => (llamadas.push("causaExterna"), { soltada: false }),
    error: async (id, resumen) => (llamadas.push(["error", resumen]), { ok: true }),
  };
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), "respuesta-dueno-"));
  const config = completarConfig({ reparar: { diagnosticoConClaude: true }, urlCrm: "https://crm.ejemplo.com", claveTrabajador: "aizen_trab_x", carpetaTrabajo: carpeta, nube: { activa: false }, repos: { aizencrm: { ruta: carpeta, subirSolo: false, ramaBase: "main", remoto: "origin" } } });
  const lineas = [];
  const registro = { info() {}, aviso: (m) => lineas.push(m), error() {}, guardarIntento: () => path.join(carpeta, "intento.log") };
  const motivo = motivoDePreguntaRepetida(conRespuesta, { tipo: "decisión", detalle: "¿Qué precio uso?" });
  const error = Object.assign(new ErrorDeEtapa(motivo), { preguntaRepetida: true });
  const salida = await manejarFalla({ crm, config, registro, contexto: { config, registro }, bitacora: [] }, { ...conRespuesta, repo: "aizencrm", plan: "Plan" }, "construir", error);
  assert.equal(salida.accion, "escalar");
  assert.ok(!lineas.some((linea) => linea.includes("diagnosticar con Claude")), "no abre una sesión de Claude para diagnosticar");
  assert.deepEqual(llamadas.map((una) => (Array.isArray(una) ? una[0] : una)), ["error"]);
  assert.ok(llamadas[0][1].includes("Volvió a preguntar lo que ya respondiste: "), llamadas[0][1]);
  fs.rmSync(carpeta, { recursive: true, force: true });
});

const rondaVieja = { pregunta: "¿Qué color uso?", categoria: "negocio", ronda: 1, cuando: "2026-11-28T10:00:00.000Z", respondidaEn: "2026-11-28T11:00:00.000Z", respuesta: "Usa el azul." };
const rondaSinTexto = { pregunta: "¿Algo más?", ronda: 2, cuando: "2026-11-28T12:00:00.000Z" };
const conDos = { ...tarjetaBase, respuestaDelDueno: respuesta, resultado: { preguntasPrevias: [rondaVieja, rondaSinTexto] } };

await prueba("(k) promptDelPlan con respuesta nueva y vieja: título, los dos textos y la orden de «Decisiones del dueño»", () => {
  const texto = promptDelPlan(conDos, repo);
  assert.equal(texto.split(TITULO).length - 1, 1, "un solo título");
  assert.ok(texto.includes("Usa el azul.") && texto.includes("Usa el precio de lista."));
  assert.ok(texto.includes("Decisiones del dueño:"));
  assert.ok(texto.indexOf("Usa el azul.") < texto.indexOf("Usa el precio de lista."), "de la más vieja a la nueva");
  assert.ok(!texto.includes("¿Algo más?"), "la ronda sin texto se salta");
  assert.ok(!promptDelPlan(tarjetaBase, repo).includes("Decisiones del dueño"), "sin respuesta no hay orden");
  assert.ok(promptDeConstruir({ ...conDos, plan: "Plan" }, repo, "tablero/x").includes("Usa el azul."), "construir también las ve");
});

await prueba("(l) respuestasDeLaTarjeta: sin duplicar la última que también está en su ronda", () => {
  const ronda = { pregunta: respuesta.pregunta, ronda: 1, cuando: "2026-11-29T09:00:00.000Z", respondidaEn: respuesta.cuando, respuesta: "Usa el precio de lista." };
  const lista = respuestasDeLaTarjeta({ ...tarjetaBase, respuestaDelDueno: respuesta, resultado: { preguntasPrevias: [ronda] } });
  assert.equal(lista.length, 1);
  assert.deepEqual(respuestasDeLaTarjeta(tarjetaBase), []);
  assert.equal(respuestasDeLaTarjeta(conDos).length, 2);
  assert.equal(bloqueDeLaRespuesta(lista).split("Respuesta: ").length - 1, 1);
});

await prueba("(m) crm.decisionFaltante: llama a /decision-faltante y con un 404 no lanza", async () => {
  const urls = [];
  const falso = (estado) => async (url) => {
    urls.push(String(url));
    return new Response(JSON.stringify({ error: "no existe" }), { status: estado, headers: { "content-type": "application/json" } });
  };
  const config = { urlCrm: "http://crm.local", claveTrabajador: "aizen_trab_x" };
  const viejo = crearCrm(config, { fetch: falso(404) });
  const r = await viejo.decisionFaltante("abc", { categoria: "negocio", falto: "el precio", asumio: "el de lista" });
  assert.equal(r.ok, false);
  assert.equal(r.status, 404);
  assert.ok(urls[0].endsWith("/api/trabajador/tablero/abc/decision-faltante"), urls[0]);
  await assert.rejects(crearCrm(config, { fetch: falso(500) }).decisionFaltante("abc", {}));
});

console.log(`${pruebas} pruebas OK`);

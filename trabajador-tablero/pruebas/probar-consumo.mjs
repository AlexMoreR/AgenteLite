// Pruebas de consumo.mjs (T-587, parte 1): leer la salida de `claude -p --output-format json` y anotar cada corrida.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { crearPlanificador } from "../lib/bucle.mjs";
import { completarConfig } from "../lib/config.mjs";
import { ErrorDelCrm } from "../lib/crm.mjs";
import { crearEstadoDeMotores } from "../lib/motores.mjs";
import { ARCHIVO_DE_CONSUMO, PASOS_DE_CONSUMO, anotarCorrida, leerPendientes, leerSalidaClaude, modeloDeLosArgumentos, quitarMandadas, registroDeCorrida } from "../lib/consumo.mjs";

const salida = {
  type: "result",
  is_error: false,
  result: "PLAN\nAPROBAR PLAN: SOLO",
  duration_ms: 2500,
  total_cost_usd: 0.42,
  usage: { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 30, cache_creation_input_tokens: 40 },
  modelUsage: { "claude-sonnet-5-5": { inputTokens: 10 } },
};

// JSON válido (con una línea de aviso antes: se toma el último objeto).
let r = leerSalidaClaude(`aviso suelto\n${JSON.stringify(salida)}\n`, { modelo: "sonnet" });
assert.equal(r.medido, true);
assert.equal(r.texto, "PLAN\nAPROBAR PLAN: SOLO");
assert.deepEqual([r.tokensEntrada, r.tokensSalida, r.cacheLeida, r.cacheCreada], [10, 20, 30, 40]);
assert.equal(r.costoUsd, 0.42);
assert.equal(r.segundos, 2.5);
assert.equal(r.modelo, "claude-sonnet-5-5");
assert.equal(r.esError, false);

// Sin modelUsage: el modelo viene del argumento --model.
r = leerSalidaClaude(JSON.stringify({ ...salida, modelUsage: undefined, is_error: true }), { modelo: "opus" });
assert.equal(r.modelo, "opus");
assert.equal(r.esError, true);
assert.equal(modeloDeLosArgumentos(["-p", "--model", "sonnet"]), "sonnet");
assert.equal(modeloDeLosArgumentos(["-p"]), null);

// JSON roto, texto plano, sin result, vacío o no-texto: el texto sale tal cual, sin error.
for (const crudo of ['{"result": "corta', "APROBADO\nTodo bien", JSON.stringify({ type: "result" }), "", "[1,2]"]) {
  r = leerSalidaClaude(crudo);
  assert.equal(r.medido, false);
  assert.equal(r.texto, crudo);
}
assert.equal(leerSalidaClaude(undefined).medido, false);
assert.equal(leerSalidaClaude(null).texto, "");

// La fila: id único, pasos válidos.
const a = registroDeCorrida({ tarjetaId: "t1", paso: "plan", intento: 2, ok: true, ...r });
const b = registroDeCorrida({ tarjetaId: "t1", paso: "plan", intento: 2, ok: true });
assert.notEqual(a.idCorrida, b.idCorrida);
assert.equal(a.paso, "plan");
assert.equal(a.intento, 2);
for (const paso of PASOS_DE_CONSUMO) registroDeCorrida({ tarjetaId: "t", paso, ok: false });
assert.throws(() => registroDeCorrida({ tarjetaId: "t", paso: "otro", ok: true }));

// anotarCorrida agrega una línea por corrida.
const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), "consumo-"));
assert.equal(anotarCorrida(carpeta, a), true);
assert.equal(anotarCorrida(carpeta, b), true);
const lineas = fs.readFileSync(path.join(carpeta, ARCHIVO_DE_CONSUMO), "utf8").trim().split("\n");
assert.equal(lineas.length, 2);
assert.equal(JSON.parse(lineas[0]).idCorrida, a.idCorrida);

// Si la escritura falla (la "carpeta" es un archivo), solo lo registra.
const avisos = [];
const archivo = path.join(carpeta, "archivo");
fs.writeFileSync(archivo, "x");
assert.equal(anotarCorrida(archivo, a, { aviso: (m) => avisos.push(m) }), false);
assert.equal(avisos.length, 1);

// leerPendientes / quitarMandadas: las filas nuevas no se pierden y las líneas dañadas se descartan.
const c2 = fs.mkdtempSync(path.join(os.tmpdir(), "consumo-"));
assert.deepEqual(leerPendientes(c2), { filas: [], dañadas: 0 });
anotarCorrida(c2, a);
fs.appendFileSync(path.join(c2, ARCHIVO_DE_CONSUMO), "esto no es json\n");
anotarCorrida(c2, b);
let leidas = leerPendientes(c2);
assert.equal(leidas.filas.length, 2);
assert.equal(leidas.dañadas, 1);
const nueva = registroDeCorrida({ tarjetaId: "t2", paso: "plan", ok: true });
const avisosQuitar = [];
anotarCorrida(c2, nueva); // llega mientras se mandaba el lote [a, b]
const q = quitarMandadas(c2, [a.idCorrida, b.idCorrida], { aviso: (m) => avisosQuitar.push(m) });
assert.equal(q.quitadas, 2);
assert.equal(avisosQuitar.length, 1);
leidas = leerPendientes(c2);
assert.deepEqual(leidas.filas.map((f) => f.idCorrida), [nueva.idCorrida]);
assert.equal(leidas.dañadas, 0);
fs.rmSync(c2, { recursive: true, force: true });

fs.rmSync(carpeta, { recursive: true, force: true });
// El bucle: con un CRM que falla las filas quedan pendientes; con el CRM OK se vacían; lo reenviado lleva el mismo idCorrida.
const c3 = fs.mkdtempSync(path.join(os.tmpdir(), "consumo-"));
const config = completarConfig({
  urlCrm: "https://crm.ejemplo.com",
  claveTrabajador: "aizen_trab_x",
  carpetaTrabajo: c3,
  repos: { aizencrm: { ruta: c3, subirSolo: false, ramaBase: "main", remoto: "origin", verificar: [["true"]] } },
});
const lineasLog = [];
const registroFalso = { info: (m) => lineasLog.push(m), aviso: (m) => lineasLog.push(m), error: (m) => lineasLog.push(m) };
const recibidos = [];
let crmCaido = true;
const crmFalso = {
  candidatas: async () => ({ ok: true, tarjetas: [] }),
  tomar: async () => ({ ok: true, tarjeta: null, motivo: "sin-tarjetas" }),
  aviso: async () => ({ ok: true }),
  arranque: async () => ({ ok: true, sueltas: [] }),
  enviarConsumo: async (filas) => {
    if (crmCaido) throw new ErrorDelCrm("Bad Gateway", 502);
    recibidos.push(...filas.map((f) => f.idCorrida));
    return { ok: true, guardadas: filas.length };
  },
};
const planificador = crearPlanificador({
  crm: crmFalso,
  config,
  registro: registroFalso,
  medidor: { medir: () => ({ cpu: 10, memoria: 20 }), parar: () => undefined },
  motores: crearEstadoDeMotores(config),
  vigilante: null,
});
const muchas = Array.from({ length: 450 }, (_, i) => registroDeCorrida({ tarjetaId: `t${i}`, paso: "plan", ok: true }));
for (const fila of muchas) anotarCorrida(c3, fila);

await planificador.llenar();
assert.equal(leerPendientes(c3).filas.length, 450, "con el CRM caído las filas quedan pendientes");
assert.ok(lineasLog.some((l) => /consumo: no se pudo mandar/.test(l)), "el fallo queda en el log");

crmCaido = false;
await planificador.llenar();
assert.equal(leerPendientes(c3).filas.length, 0, "con el CRM OK se vacían");
assert.equal(recibidos.length, 450);
assert.equal(new Set(recibidos).size, 450, "ningún idCorrida se mandó dos veces");

// Una fila que se reenvía (el CRM contestó pero el archivo no se limpió) lleva el mismo idCorrida: el CRM la salta (skipDuplicates).
anotarCorrida(c3, muchas[0]);
await planificador.llenar();
assert.equal(recibidos.filter((id) => id === muchas[0].idCorrida).length, 2);
assert.equal(leerPendientes(c3).filas.length, 0);
planificador.parar();
fs.rmSync(c3, { recursive: true, force: true });

console.log("probar-consumo: OK");

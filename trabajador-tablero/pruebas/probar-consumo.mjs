// Pruebas de consumo.mjs (T-587, parte 1): leer la salida de `claude -p --output-format json` y anotar cada corrida.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { ARCHIVO_DE_CONSUMO, PASOS_DE_CONSUMO, anotarCorrida, leerSalidaClaude, modeloDeLosArgumentos, registroDeCorrida } from "../lib/consumo.mjs";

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

fs.rmSync(carpeta, { recursive: true, force: true });
console.log("probar-consumo: OK");

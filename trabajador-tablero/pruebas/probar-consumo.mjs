// Pruebas de consumo.mjs (T-587, parte 1): leer la salida de `claude -p --output-format json` y anotar cada corrida.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { ARCHIVO_DE_CONSUMO, PASOS_DE_CONSUMO, anotarCorrida, enviarPendientes, leerPendientes, quitarMandadas, leerSalidaClaude, modeloDeLosArgumentos, registroDeCorrida } from "../lib/consumo.mjs";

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

// ---- Envío al CRM (parte 2) ----
const fila = (n) => registroDeCorrida({ tarjetaId: `t${n}`, paso: "construir", ok: true, costoUsd: 0.1 });
const lineasDe = (dir) => {
  try {
    return fs.readFileSync(path.join(dir, ARCHIVO_DE_CONSUMO), "utf8").split("\n").filter(Boolean);
  } catch {
    return [];
  }
};
const nuevaCarpeta = () => fs.mkdtempSync(path.join(os.tmpdir(), "consumo-envio-"));
const log = () => {
  const avisos = [];
  return { avisos, aviso: (m) => avisos.push(m), info: (m) => avisos.push(m) };
};
// Un CRM falso que cuenta los idCorrida como lo hace la base (único): lo repetido no suma.
const crmFalso = () => {
  const guardadas = new Set();
  const lotes = [];
  return { guardadas, lotes, enviar: async (filas) => { lotes.push(filas.length); filas.forEach((f) => guardadas.add(f.idCorrida)); return { ok: true }; } };
};

// Con un CRM que falla, todas las filas quedan y no lanza.
{
  const dir = nuevaCarpeta();
  const filas = [fila(1), fila(2), fila(3)];
  filas.forEach((f) => anotarCorrida(dir, f));
  const l = log();
  const r = await enviarPendientes(dir, async () => { throw Object.assign(new Error("CRM caído"), { status: 0 }); }, l);
  assert.equal(r.falló, true);
  assert.equal(lineasDe(dir).length, 3);
  assert.equal(l.avisos.length, 1);

  // Con el CRM OK, el archivo queda vacío; las reenviadas no se duplican.
  const crm = crmFalso();
  await enviarPendientes(dir, crm.enviar, l);
  assert.equal(lineasDe(dir).length, 0);
  assert.equal(crm.guardadas.size, 3);
  filas.forEach((f) => anotarCorrida(dir, f)); // el mismo idCorrida otra vez (reenvío)
  await enviarPendientes(dir, crm.enviar, l);
  assert.equal(crm.guardadas.size, 3);
  assert.equal(lineasDe(dir).length, 0);
  fs.rmSync(dir, { recursive: true, force: true });
}

// Una fila agregada mientras se mandaba el lote sigue en el archivo.
{
  const dir = nuevaCarpeta();
  const llegada = fila(9);
  anotarCorrida(dir, fila(1));
  anotarCorrida(dir, fila(2));
  await enviarPendientes(dir, async () => { anotarCorrida(dir, llegada); return { ok: true }; }, log());
  const quedan = lineasDe(dir).map((l) => JSON.parse(l).idCorrida);
  assert.deepEqual(quedan, [llegada.idCorrida]);
  fs.rmSync(dir, { recursive: true, force: true });
}

// Con más de 200 filas salen en varios lotes de 200 como máximo; si el 2.º lote falla, solo el 1.º se quita.
{
  const dir = nuevaCarpeta();
  for (let n = 0; n < 450; n += 1) anotarCorrida(dir, fila(n));
  const crm = crmFalso();
  await enviarPendientes(dir, crm.enviar, log());
  assert.deepEqual(crm.lotes, [200, 200, 50]);
  assert.equal(lineasDe(dir).length, 0);
  for (let n = 0; n < 450; n += 1) anotarCorrida(dir, fila(n));
  let llamadas = 0;
  await enviarPendientes(dir, async () => { llamadas += 1; if (llamadas === 2) throw new Error("falló"); return { ok: true }; }, log());
  assert.equal(lineasDe(dir).length, 250);
  fs.rmSync(dir, { recursive: true, force: true });
}

// Una línea dañada se descarta y se anota en el log; no traba el envío.
{
  const dir = nuevaCarpeta();
  anotarCorrida(dir, fila(1));
  fs.appendFileSync(path.join(dir, ARCHIVO_DE_CONSUMO), "esto no es json\n{\"sinId\":true}\n");
  assert.deepEqual([leerPendientes(dir).filas.length, leerPendientes(dir).dañadas], [1, 2]);
  const l = log();
  const crm = crmFalso();
  await enviarPendientes(dir, crm.enviar, l);
  assert.equal(crm.guardadas.size, 1);
  assert.equal(lineasDe(dir).length, 0);
  assert.ok(l.avisos.some((m) => m.includes("dañada")));
  // Sin archivo: no hace nada ni lanza.
  assert.equal((await enviarPendientes(path.join(dir, "no-existe"), crm.enviar, l)).enviadas, 0);
  assert.equal(quitarMandadas(path.join(dir, "no-existe"), []), 0);
  fs.rmSync(dir, { recursive: true, force: true });
}

fs.rmSync(carpeta, { recursive: true, force: true });
console.log("probar-consumo: OK");

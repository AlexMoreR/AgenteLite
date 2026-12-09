// Los procesos internos con IA (T-1244, parte 3): etapa por lectura y barrido de etapas llaman a Claude Haiku
// si hay clave, a OpenAI si no hay, y a OpenAI si Claude falla. Sin red ni base (fetch y prisma falsos).
// Correr: npm run test:ia-procesos-internos
import assert from "node:assert/strict";
import fs from "node:fs";
import { afterEach, test } from "node:test";
import { cargar } from "../../scripts/supervisor-cargar.mjs";

/* eslint-disable @typescript-eslint/no-explicit-any */
let claveDelNegocio: string | null = null;
// Un prisma falso: lo que no se define devuelve vacío. Lo que importa acá es a quién le pregunta la IA.
const ahora = new Date();
const filas: Record<string, Record<string, (...args: any[]) => any>> = {
  conversation: {
    findFirst: async () => ({ contactId: "ct", channelId: "ch", channel: { purpose: "SALES" } }),
    findMany: async () => [{ id: "cv1", contactId: "ct1", contact: { metadata: null } }],
  },
  contact: { findFirst: async () => ({ crmStage: "NUEVO", excludedFromCrm: false, metadata: {}, lostReason: null }) },
  message: {
    findFirst: async () => ({ createdAt: ahora, content: "quiero pagar" }),
    findMany: async () => [{ direction: "INBOUND", type: "TEXT", content: "quiero pagar", transcripcion: null }],
  },
};
const prisma: any = new Proxy({}, {
  get: (_, modelo: string) =>
    new Proxy({}, { get: (_2, metodo: string) => filas[modelo]?.[metodo] ?? (async () => (/^(findMany|groupBy)$/.test(metodo) ? [] : metodo === "count" ? 0 : null)) }),
});
const mocks = {
  "@/lib/prisma": { prisma },
  "@/lib/ia-clave": { leerClaveClaudeDelNegocio: async () => claveDelNegocio },
  "@/lib/historial-etapa": { registrarCambioDeEtapa: async () => {} },
  "@/lib/conversation-activity": { recordConversationActivity: async () => {} },
  "@/features/seguimientos/services/follows": { createFollowsFromRulesForSource: async () => {} },
  "node:crypto": { randomUUID: () => "uuid" },
};
const etapa: any = cargar("src/features/crm/services/etapa-por-lectura.ts", mocks);
const barrido: any = cargar("src/features/crm/services/barrido-de-etapas.ts", mocks);

const fetchOriginal = globalThis.fetch;
const llamadas: Array<{ url: string; cuerpo: any }> = [];
const claudeOk = (texto: string) => new Response(JSON.stringify({ content: [{ type: "text", text: texto }] }), { status: 200 });
const openaiOk = (texto: string) => new Response(JSON.stringify({ choices: [{ message: { content: texto } }] }), { status: 200 });
const error500 = () => new Response(JSON.stringify({ error: { type: "api_error", message: "caído" } }), { status: 500 });
function simular(responder: (url: string) => Response) {
  llamadas.length = 0;
  globalThis.fetch = (async (url: any, init: any) => {
    llamadas.push({ url: String(url), cuerpo: JSON.parse(init.body) });
    return responder(String(url));
  }) as any;
}
const registro: string[] = [];
const consolaOriginal = { warn: console.warn, info: console.info, log: console.log };
afterEach(() => {
  globalThis.fetch = fetchOriginal;
  claveDelNegocio = null;
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.OPENAI_API_KEY;
  Object.assign(console, consolaOriginal);
});
function capturarRegistro() {
  registro.length = 0;
  const guardar = (...p: unknown[]) => void registro.push(p.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "));
  Object.assign(console, { warn: guardar, info: guardar, log: guardar });
}

const leerEtapa = () => etapa.etapaPorLectura({ workspaceId: "ws", source: "agent", conversationId: "cv", texto: "quisiera saber más de la camilla doble para mi spa", cuando: new Date("2026-10-23T15:00:00Z") });
const correrBarrido = () => barrido.barrerEtapas("ws", { prisma, ahora });
const deClaude = () => llamadas.filter((l) => l.url.includes("api.anthropic.com"));
const deOpenAI = () => llamadas.filter((l) => l.url.includes("api.openai.com"));

for (const [nombre, correr] of [["etapa por lectura", leerEtapa], ["barrido de etapas", correrBarrido]] as const) {
  test(`${nombre}: con clave de Claude llama a claude-haiku-5-5 con el mismo prompt de sistema`, async () => {
    claveDelNegocio = "sk-ant-del-negocio";
    simular(() => claudeOk("TIBIO"));
    await correr();
    assert.equal(deClaude().length, 1);
    assert.equal(deOpenAI().length, 0);
    assert.equal(deClaude()[0].cuerpo.model, "claude-haiku-5-5");
    assert.match(deClaude()[0].cuerpo.system, /^Eres el clasificador del CRM de una tienda de mobiliario/);
  });

  test(`${nombre}: sin clave de Claude llama a OpenAI con el modelo de hoy`, async () => {
    process.env.OPENAI_API_KEY = "sk-openai-prueba";
    simular(() => openaiOk("TIBIO"));
    await correr();
    assert.equal(deClaude().length, 0);
    assert.equal(deOpenAI().length, 1);
    assert.equal(deOpenAI()[0].cuerpo.model, "gpt-4.1-mini");
    assert.match(deOpenAI()[0].cuerpo.messages[0].content, /^Eres el clasificador del CRM/);
  });

  test(`${nombre}: sin ninguna clave no llama a nadie`, async () => {
    simular(() => openaiOk("TIBIO"));
    await correr();
    assert.equal(llamadas.length, 0);
  });

  test(`${nombre}: si Claude responde 500 usa OpenAI y el registro no trae la clave`, async () => {
    claveDelNegocio = "sk-ant-SECRETA-123";
    process.env.OPENAI_API_KEY = "sk-openai-SECRETA-456";
    simular((url) => (url.includes("anthropic") ? error500() : openaiOk("TIBIO")));
    capturarRegistro();
    await correr();
    Object.assign(console, consolaOriginal);
    assert.ok(deClaude().length >= 1);
    assert.equal(deOpenAI().length, 1);
    assert.ok(!registro.join("\n").match(/SECRETA/), registro.join("\n"));
  });
}

test("los 6 procesos internos pasan por la puerta de la IA y ya no llaman a OpenAI directo", () => {
  const archivos = [
    "src/lib/contact-summary.ts",
    "src/lib/conversation-insight.ts",
    "src/features/coach/servicios/generar-coach.ts",
    "src/features/reportes/services/daily-report.ts",
    "src/features/crm/services/etapa-por-lectura.ts",
    "src/features/crm/services/barrido-de-etapas.ts",
  ];
  for (const archivo of archivos) {
    const texto = fs.readFileSync(archivo, "utf8");
    assert.match(texto, /from "@\/lib\/ia-claude"/, archivo);
    assert.ok(!texto.includes("api.openai.com/v1/chat/completions"), archivo);
  }
  assert.ok(!fs.readFileSync("src/features/coach/servicios/generar-coach.ts", "utf8").includes("process.env.OPENAI_API_KEY"));
});

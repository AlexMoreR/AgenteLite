// Los agentes de WhatsApp (agent-ai) con Claude Haiku: texto, herramientas (tool_use) e imagen. Sin red ni base.
// Correr: npm run test:agent-ai-claude
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { cargar } from "../../scripts/supervisor-cargar.mjs";

/* eslint-disable @typescript-eslint/no-explicit-any */
const modulo: any = cargar("src/lib/agent-ai.ts", { "@/lib/ia-clave": { leerClaveClaudeDelNegocio: async (w: string) => (w === "w1" ? "sk-ant-prueba" : null) } });
const original = globalThis.fetch;
const cuerpos: any[] = [];
function simular(respuestas: any[]) {
  cuerpos.length = 0;
  globalThis.fetch = (async (url: any, init: any) => {
    cuerpos.push({ url: String(url), cuerpo: JSON.parse(init.body) });
    const r = respuestas[Math.min(cuerpos.length - 1, respuestas.length - 1)];
    return new Response(JSON.stringify(r.cuerpo ?? {}), { status: r.estado ?? 200 });
  }) as any;
}
afterEach(() => {
  globalThis.fetch = original;
  delete process.env.OPENAI_API_KEY;
});
const texto = (t: string) => ({ cuerpo: { stop_reason: "end_turn", content: [{ type: "text", text: t }] } });
const historial = [
  { direction: "INBOUND", content: "hola" },
  { direction: "OUTBOUND", content: "¡Hola! ¿En qué te ayudo?" },
];

test("respuesta de texto: Claude Haiku recibe el historial y el prompt de sistema con la regla del mayorista", async () => {
  simular([texto("Tenemos *camillas*")]);
  const r = await modulo.generateAgentReply({ workspaceId: "w1", systemPrompt: "Eres Ana", history: historial, latestUserMessage: "precio camilla", model: "gpt-4o-mini" });
  assert.equal(r, "Tenemos *camillas*");
  const { url, cuerpo } = cuerpos[0];
  assert.equal(url, "https://api.anthropic.com/v1/messages");
  assert.equal(cuerpo.model, "claude-haiku-5-5");
  assert.ok(cuerpo.system.startsWith("Eres Ana") && cuerpo.system.includes("REGLA OBLIGATORIA: nunca menciones"));
  assert.deepEqual(cuerpo.messages.map((m: any) => m.role), ["user", "assistant", "user"]);
  assert.equal(cuerpo.max_tokens, 512);
});

test("herramientas: tool_use -> se ejecuta el manejador -> tool_result -> respuesta final", async () => {
  simular([
    { cuerpo: { stop_reason: "tool_use", content: [{ type: "text", text: "miro" }, { type: "tool_use", id: "tu_1", name: "ver_precio", input: { producto: "camilla" } }] } },
    texto("Cuesta $500"),
  ]);
  let recibido: any = null;
  const r = await modulo.generateAgentReply({
    workspaceId: "w1",
    systemPrompt: "x",
    history: historial,
    latestUserMessage: "precio",
    tools: [{ type: "function", function: { name: "ver_precio", description: "d", parameters: { type: "object", properties: { producto: { type: "string" } } } } }],
    toolHandlers: { ver_precio: async (args: any) => { recibido = args; return { precio: 500 }; } },
  });
  assert.equal(r, "Cuesta $500");
  assert.deepEqual(recibido, { producto: "camilla" });
  assert.equal(cuerpos[0].cuerpo.tools[0].name, "ver_precio");
  assert.equal(cuerpos[0].cuerpo.tools[0].input_schema.type, "object");
  const segundo = cuerpos[1].cuerpo.messages;
  assert.equal(segundo[segundo.length - 2].role, "assistant");
  const resultado = segundo[segundo.length - 1];
  assert.equal(resultado.role, "user");
  assert.deepEqual(resultado.content[0], { type: "tool_result", tool_use_id: "tu_1", content: JSON.stringify({ precio: 500 }) });
});

test("herramienta desconocida o que falla: el modelo recibe el error, no se cae", async () => {
  simular([{ cuerpo: { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t1", name: "rota", input: {} }, { type: "tool_use", id: "t2", name: "nada", input: {} }] } }, texto("ok")]);
  const r = await modulo.generateAgentReply({
    workspaceId: "w1", systemPrompt: "x", history: historial, latestUserMessage: "q",
    tools: [{ type: "function", function: { name: "rota", parameters: { type: "object" } } }],
    toolHandlers: { rota: async () => { throw new Error("boom"); } },
  });
  assert.equal(r, "ok");
  const res = cuerpos[1].cuerpo.messages.at(-1).content;
  assert.ok(res[0].content.includes("boom"));
  assert.ok(res[1].content.includes("No hay un manejador"));
});

test("Claude caído y sin otra clave: devuelve el mensaje de respaldo del agente", async () => {
  simular([{ estado: 500, cuerpo: { error: { type: "api_error", message: "x" } } }]);
  const r = await modulo.generateAgentReply({ workspaceId: "w1", systemPrompt: "x", history: historial, latestUserMessage: "q", fallbackMessage: "Un momento" });
  assert.equal(r, "Un momento");
});

test("negocio sin clave de Claude y sin ninguna otra: respaldo (nada se rompe)", async () => {
  simular([texto("no debería llamar")]);
  const r = await modulo.generateAgentReply({ workspaceId: "otro", systemPrompt: "x", history: historial, latestUserMessage: "q", fallbackMessage: "Un momento" });
  assert.equal(r, "Un momento");
  assert.equal(cuerpos.length, 0);
});

test("imagen: Claude describe la foto", async () => {
  const bytes = Buffer.from("fake").toString("base64");
  simular([texto("Una camilla blanca")]);
  const r = await modulo.analyzeImageForAgent({ workspaceId: "w1", imageUrl: `data:image/jpeg;base64,${bytes}` });
  assert.equal(r, "Una camilla blanca");
  assert.equal(cuerpos[0].cuerpo.messages[0].content[0].type, "image");
});

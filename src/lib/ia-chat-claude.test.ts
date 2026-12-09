// Chat con herramientas en formato OpenAI traducido a Claude Haiku (finanzas). Sin red ni base.
// Correr: npm run test:ia-chat-claude
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { cargar } from "../../scripts/supervisor-cargar.mjs";

/* eslint-disable @typescript-eslint/no-explicit-any */
const modulo: any = cargar("src/lib/ia-chat-claude.ts", { "@/lib/ia-clave": { leerClaveClaudeDelNegocio: async () => "sk-ant-prueba" } });
const original = globalThis.fetch;
afterEach(() => { globalThis.fetch = original; delete process.env.OPENAI_API_KEY; });

test("mensajes OpenAI -> Claude: system aparte, tool_calls como tool_use y resultados juntos en un mensaje de usuario", () => {
  const { sistema, mensajes } = modulo.mensajesOpenAIaClaude([
    { role: "system", content: "Eres contador" },
    { role: "user", content: "gasté 5000" },
    { role: "assistant", content: null, tool_calls: [{ id: "a", type: "function", function: { name: "register_transaction", arguments: '{"amount":5000}' } }, { id: "b", type: "function", function: { name: "otra", arguments: "{}" } }] },
    { role: "tool", tool_call_id: "a", content: "ok" },
    { role: "tool", tool_call_id: "b", content: "ok2" },
  ]);
  assert.equal(sistema, "Eres contador");
  assert.deepEqual(mensajes.map((m: any) => m.role), ["user", "assistant", "user"]);
  assert.deepEqual(mensajes[1].content[0], { type: "tool_use", id: "a", name: "register_transaction", input: { amount: 5000 } });
  assert.equal(mensajes[2].content.length, 2);
  assert.equal(mensajes[2].content[1].tool_use_id, "b");
});

test("completarChat: respuesta con tool_use vuelve con forma OpenAI (tool_calls)", async () => {
  let cuerpo: any = null;
  globalThis.fetch = (async (_u: any, init: any) => {
    cuerpo = JSON.parse(init.body);
    return new Response(JSON.stringify({ stop_reason: "tool_use", content: [{ type: "tool_use", id: "t1", name: "register_transaction", input: { amount: 5000 } }] }), { status: 200 });
  }) as any;
  const r = await modulo.completarChat({
    origen: "prueba", workspaceId: "w1",
    mensajes: [{ role: "system", content: "s" }, { role: "user", content: "gasté 5000" }],
    herramientas: [{ type: "function", function: { name: "register_transaction", description: "d", parameters: { type: "object" } } }],
  });
  assert.equal(cuerpo.model, "claude-haiku-5-5");
  assert.equal(cuerpo.tools[0].input_schema.type, "object");
  assert.equal(r.proveedor, "claude");
  assert.equal(r.choices[0].finish_reason, "tool_calls");
  assert.deepEqual(r.choices[0].message.tool_calls[0], { id: "t1", type: "function", function: { name: "register_transaction", arguments: '{"amount":5000}' } });
});

test("completarChat: respuesta de texto -> finish_reason stop; Claude caído cae a OpenAI", async () => {
  globalThis.fetch = (async () => new Response(JSON.stringify({ stop_reason: "end_turn", content: [{ type: "text", text: "Listo" }] }), { status: 200 })) as any;
  const r = await modulo.completarChat({ origen: "p", workspaceId: "w1", mensajes: [{ role: "user", content: "hola" }] });
  assert.equal(r.choices[0].finish_reason, "stop");
  assert.equal(r.choices[0].message.content, "Listo");
  process.env.OPENAI_API_KEY = "o";
  globalThis.fetch = (async (url: any) =>
    String(url).includes("anthropic") ? new Response("{}", { status: 400 }) : new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { role: "assistant", content: "desde openai" } }] }), { status: 200 })) as any;
  const r2 = await modulo.completarChat({ origen: "p", workspaceId: "w1", mensajes: [{ role: "user", content: "hola" }] });
  assert.equal(r2.proveedor, "openai");
  assert.equal(r2.choices[0].message.content, "desde openai");
});

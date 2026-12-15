// La puerta única de la IA (T-1244): Claude del negocio -> ANTHROPIC_API_KEY -> OpenAI. Sin red ni base.
// Correr: npm run test:ia-claude
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { cargar } from "../../scripts/supervisor-cargar.mjs";

/* eslint-disable @typescript-eslint/no-explicit-any */
let claveDelNegocio: string | null = null;
const modulo: any = cargar("src/lib/ia-claude.ts", { "@/lib/ia-clave": { leerClaveClaudeDelNegocio: async () => claveDelNegocio } });
const fetchOriginal = globalThis.fetch;
const llamadas: Array<{ url: string; cuerpo: any; cabeceras: any }> = [];
const claudeOk = (texto: string) => new Response(JSON.stringify({ content: [{ type: "text", text: texto }] }), { status: 200 });
const openaiOk = (texto: string) => new Response(JSON.stringify({ choices: [{ message: { content: texto } }] }), { status: 200 });
const error = (estado: number, mensaje = "x") => new Response(JSON.stringify({ error: { type: "e", message: mensaje } }), { status: estado });
function simular(responder: (url: string, n: number) => Response) {
  llamadas.length = 0;
  globalThis.fetch = (async (url: any, init: any) => {
    llamadas.push({ url: String(url), cuerpo: JSON.parse(init.body), cabeceras: init.headers });
    return responder(String(url), llamadas.length);
  }) as any;
}
afterEach(() => {
  globalThis.fetch = fetchOriginal;
  claveDelNegocio = null;
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.OPENAI_API_KEY;
});
const pedido = { workspaceId: "w1", sistema: "S", usuario: "U", origen: "prueba" };

test("clave del negocio: llama a Claude Haiku con x-api-key y anthropic-version", async () => {
  claveDelNegocio = "sk-ant-negocio";
  simular(() => claudeOk("hola"));
  const r = await modulo.llamarIA(pedido);
  assert.equal(r.texto, "hola");
  assert.equal(r.proveedor, "claude");
  assert.equal(llamadas[0].url, "https://api.anthropic.com/v1/messages");
  assert.equal(llamadas[0].cabeceras["x-api-key"], "sk-ant-negocio");
  assert.equal(llamadas[0].cabeceras["anthropic-version"], "2023-06-01");
  assert.equal(llamadas[0].cuerpo.model, "claude-haiku-5-5");
  assert.equal(llamadas[0].cuerpo.system, "S");
});

test("modeloClaude: pide ese modelo (la revisión semanal del agente de seguimientos va con Sonnet); sin él, Haiku", async () => {
  claveDelNegocio = "sk-ant-negocio";
  simular(() => claudeOk("ok"));
  const r = await modulo.llamarIA({ ...pedido, modeloClaude: "claude-sonnet-5-5" });
  assert.equal(llamadas[0].cuerpo.model, "claude-sonnet-5-5");
  assert.equal(r.modelo, "claude-sonnet-5-5");
  const haiku = await modulo.llamarIA(pedido);
  assert.equal(llamadas[1].cuerpo.model, "claude-haiku-5-5");
  assert.equal(haiku.modelo, "claude-haiku-5-5");
});

test("sinPensar: a Haiku le apaga el pensamiento; a Sonnet no se lo manda; sin pedirlo, no se toca", async () => {
  claveDelNegocio = "sk-ant-negocio";
  simular(() => claudeOk("ok"));
  await modulo.llamarIA({ ...pedido, sinPensar: true });
  assert.deepEqual(llamadas[0].cuerpo.thinking, { type: "disabled" });
  await modulo.llamarIA({ ...pedido, sinPensar: true, modeloClaude: "claude-sonnet-5-5" });
  assert.equal(llamadas[1].cuerpo.thinking, undefined);
  await modulo.llamarIA(pedido);
  assert.equal(llamadas[2].cuerpo.thinking, undefined);
});

test("orden: clave del negocio -> ANTHROPIC_API_KEY -> OpenAI", async () => {
  process.env.ANTHROPIC_API_KEY = "sk-ant-servidor";
  process.env.OPENAI_API_KEY = "sk-openai";
  assert.equal(await modulo.proveedorDeIA("w1"), "claude");
  simular(() => claudeOk("a"));
  await modulo.llamarIA(pedido);
  assert.equal(llamadas[0].cabeceras["x-api-key"], "sk-ant-servidor");
  claveDelNegocio = "sk-ant-negocio";
  simular(() => claudeOk("a"));
  await modulo.llamarIA(pedido);
  assert.equal(llamadas[0].cabeceras["x-api-key"], "sk-ant-negocio");
  delete process.env.ANTHROPIC_API_KEY;
  claveDelNegocio = null;
  assert.equal(await modulo.proveedorDeIA("w1"), "openai");
  simular(() => openaiOk("b"));
  const b = await modulo.llamarIA(pedido);
  assert.deepEqual([b.texto, b.proveedor], ["b", "openai"]);
  delete process.env.OPENAI_API_KEY;
  assert.equal(await modulo.proveedorDeIA("w1"), null);
  assert.equal(await modulo.llamarIA(pedido), null);
});

test("429 de Claude: reintenta una vez y funciona", async () => {
  claveDelNegocio = "k";
  simular((_u, n) => (n === 1 ? error(429) : claudeOk("ok")));
  assert.equal((await modulo.llamarIA(pedido)).texto, "ok");
  assert.equal(llamadas.length, 2);
});

test("Claude cae del todo: se intenta OpenAI en esa llamada; sin OpenAI lanza", async () => {
  claveDelNegocio = "k";
  process.env.OPENAI_API_KEY = "o";
  simular((url) => (url.includes("anthropic") ? error(529, "overloaded") : openaiOk("respaldo")));
  const resp = await modulo.llamarIA(pedido);
  assert.deepEqual([resp.texto, resp.proveedor], ["respaldo", "openai"]);
  delete process.env.OPENAI_API_KEY;
  simular(() => error(401));
  await assert.rejects(() => modulo.llamarIA(pedido), /claude 401/);
  assert.equal(llamadas.length, 1); // 401 no se reintenta
});

test("json: se pide en el sistema y se limpia la respuesta con cercas", async () => {
  claveDelNegocio = "k";
  simular(() => claudeOk('Claro:\n```json\n{"ids":["a"]}\n```'));
  const r = await modulo.llamarIA({ ...pedido, json: true });
  assert.deepEqual(JSON.parse(r.texto), { ids: ["a"] });
  assert.ok(llamadas[0].cuerpo.system.includes("JSON"));
  simular(() => claudeOk("no hay json"));
  await assert.rejects(() => modulo.llamarIA({ ...pedido, json: true }), /JSON/);
});

test("mensajes para Claude: alterna roles, empieza por user y convierte imágenes", () => {
  const m = modulo.mensajesParaClaude([
    { rol: "assistant", texto: "hola" },
    { rol: "user", texto: "a" },
    { rol: "user", texto: "b", imagenes: ["data:image/jpg;base64,AAAA"] },
    { rol: "assistant", texto: "" },
  ]);
  assert.equal(m.length, 1);
  assert.equal(m[0].role, "user");
  assert.equal(m[0].content[1].source.media_type, "image/jpeg");
});

test("probar la clave: «funciona» o el motivo en palabras sencillas; la clave no sale en el mensaje", async () => {
  simular(() => claudeOk("OK"));
  assert.deepEqual(await modulo.probarClaveClaude("sk-ant-secreta-1234"), { ok: true, mensaje: "Funciona." });
  simular(() => error(401));
  const r = await modulo.probarClaveClaude("sk-ant-secreta-1234");
  assert.equal(r.ok, false);
  assert.ok(!r.mensaje.includes("secreta"));
  assert.match(r.mensaje, /no es válida/);
});

test("nunca se registra la clave", async () => {
  claveDelNegocio = "sk-ant-MUY-SECRETA";
  const avisos: string[] = [];
  const original = console.warn;
  console.warn = (...a: unknown[]) => avisos.push(a.join(" "));
  simular(() => error(500, "boom"));
  await assert.rejects(() => modulo.llamarIA(pedido));
  console.warn = original;
  assert.ok(avisos.length > 0);
  assert.ok(!avisos.join("\n").includes("MUY-SECRETA"));
});

test("lo que se registra no lleva palabras que la vigilancia de despliegues cuenta como falla", async () => {
  claveDelNegocio = "k";
  const avisos: string[] = [];
  const original = console.warn;
  console.warn = (...a: unknown[]) => avisos.push(a.join(" "));
  simular(() => new Response(JSON.stringify({ type: "error", error: { type: "overloaded", message: "Error: Unhandled exception" } }), { status: 529 }));
  await assert.rejects(() => modulo.llamarIA(pedido));
  globalThis.fetch = (async () => { throw new TypeError("fetch failed ECONNREFUSED"); }) as any;
  await assert.rejects(() => modulo.llamarIA(pedido));
  console.warn = original;
  assert.ok(avisos.length >= 2);
  for (const linea of avisos) assert.ok(!/\b(error|fatal|unhandled|uncaught|exception|panic|ECONNREFUSED)\b/i.test(linea), linea);
});

test("json suave: devuelve el texto tal cual si no hay JSON; y la respuesta trae el uso de tokens", async () => {
  claveDelNegocio = "k";
  simular(() => new Response(JSON.stringify({ content: [{ type: "text", text: "hola sin json" }], usage: { input_tokens: 11, output_tokens: 3 } }), { status: 200 }));
  const r = await modulo.llamarIA({ ...pedido, json: "suave" });
  assert.equal(r.texto, "hola sin json");
  assert.deepEqual([r.entrada, r.salida, r.modelo], [11, 3, "claude-haiku-5-5"]);
});

test("429 por falta de saldo no se reintenta", async () => {
  claveDelNegocio = "k";
  simular(() => new Response(JSON.stringify({ error: { type: "insufficient_quota", message: "no credit" } }), { status: 429 }));
  await assert.rejects(() => modulo.llamarIA(pedido), /claude 429/);
  assert.equal(llamadas.length, 1);
});

test("el cuerpo enviado a Anthropic no lleva temperature, top_p ni top_k (claude-haiku-5-5 los rechaza con 400)", async () => {
  claveDelNegocio = "sk-ant-negocio";
  simular(() => new Response(JSON.stringify({ content: [{ type: "text", text: "ok" }] }), { status: 200 }));
  await modulo.llamarIA({ ...pedido, temperatura: 0.2 });
  await modulo.pedirAClaude("k", { max_tokens: 5, messages: [], temperature: 0, top_p: 1, top_k: 5 });
  assert.equal(llamadas.length, 2);
  for (const l of llamadas) for (const prohibido of ["temperature", "top_p", "top_k"]) assert.equal(prohibido in l.cuerpo, false, prohibido);
});

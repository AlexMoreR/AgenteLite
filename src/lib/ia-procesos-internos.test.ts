// Los procesos internos (etapas, resúmenes, coach, informe) pasan por la puerta única de la IA (T-1244, parte 3).
// Sin red ni base: fetch simulado. Correr: npm run test:ia-procesos-internos
import assert from "node:assert/strict";
import fs from "node:fs";
import { afterEach, test } from "node:test";
import { cargar, RAIZ } from "../../scripts/supervisor-cargar.mjs";

/* eslint-disable @typescript-eslint/no-explicit-any */
let claveDelNegocio: string | null = null;
const mocks = {
  "@/lib/ia-clave": { leerClaveClaudeDelNegocio: async () => claveDelNegocio },
  "@/lib/prisma": { prisma: {} },
};
const barrido: any = cargar("src/features/crm/services/barrido-de-etapas.ts", mocks);
const lectura: any = cargar("src/features/crm/services/etapa-por-lectura.ts", mocks);
const { conNegocioDeIA }: any = cargar("src/lib/ia-claude.ts", mocks);
const fetchOriginal = globalThis.fetch;
const llamadas: Array<{ url: string; cuerpo: any }> = [];
const claudeOk = (texto: string) => new Response(JSON.stringify({ content: [{ type: "text", text: texto }] }), { status: 200 });
const openaiOk = (texto: string) => new Response(JSON.stringify({ choices: [{ message: { content: texto } }] }), { status: 200 });
function simular(responder: (url: string) => Response) {
  llamadas.length = 0;
  globalThis.fetch = (async (url: any, init: any) => {
    llamadas.push({ url: String(url), cuerpo: JSON.parse(init.body) });
    return responder(String(url));
  }) as any;
}
afterEach(() => {
  globalThis.fetch = fetchOriginal;
  claveDelNegocio = null;
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.OPENAI_API_KEY;
});

test("con clave de Claude: el barrido y la etapa por lectura llaman a Claude Haiku con el mismo prompt", async () => {
  claveDelNegocio = "sk-ant-secreta";
  simular(() => claudeOk("CALIENTE"));
  assert.equal(await conNegocioDeIA("w1", () => barrido.iaReal("¿cómo pago?")), "CALIENTE");
  assert.equal(await lectura.preguntarALaIA("¿cómo pago?", "w1"), "CALIENTE");
  assert.equal(llamadas.length, 2);
  for (const l of llamadas) {
    assert.equal(l.url, "https://api.anthropic.com/v1/messages");
    assert.equal(l.cuerpo.model, "claude-haiku-5-5");
    assert.match(l.cuerpo.system, /clasificador del CRM/);
  }
});

test("sin Claude: llaman a OpenAI con el modelo de hoy", async () => {
  process.env.OPENAI_API_KEY = "sk-openai";
  simular(() => openaiOk("TIBIO"));
  assert.equal(await barrido.iaReal("lo pienso"), "TIBIO");
  assert.equal(await lectura.preguntarALaIA("lo pienso", "w1"), "TIBIO");
  for (const l of llamadas) {
    assert.equal(l.url, "https://api.openai.com/v1/chat/completions");
    assert.equal(l.cuerpo.model, "gpt-4.1-mini");
  }
});

test("sin ninguna clave: no pregunta", async () => {
  simular(() => openaiOk("x"));
  assert.equal(await barrido.iaReal("hola"), null);
  assert.equal(llamadas.length, 0);
});

test("Claude responde 500: usa OpenAI y el registro no trae la clave", async () => {
  claveDelNegocio = "sk-ant-secreta";
  process.env.OPENAI_API_KEY = "sk-openai";
  simular((url) => (url.includes("anthropic") ? new Response("{}", { status: 500 }) : openaiOk("CALIENTE")));
  const registro: string[] = [];
  const warn = console.warn;
  console.warn = (...args: unknown[]) => void registro.push(args.map(String).join(" "));
  try {
    assert.equal(await conNegocioDeIA("w1", () => barrido.iaReal("¿cómo pago?")), "CALIENTE");
  } finally {
    console.warn = warn;
  }
  assert.ok(llamadas.some((l) => l.url.includes("openai.com")));
  assert.ok(!registro.join("\n").includes("sk-ant-secreta"));
  assert.ok(!registro.join("\n").includes("sk-openai"));
});

test("los 6 archivos usan la puerta única y ya no llaman a OpenAI directo", () => {
  const archivos = [
    "src/lib/contact-summary.ts",
    "src/lib/conversation-insight.ts",
    "src/features/coach/servicios/generar-coach.ts",
    "src/features/reportes/services/daily-report.ts",
    "src/features/crm/services/etapa-por-lectura.ts",
    "src/features/crm/services/barrido-de-etapas.ts",
  ];
  for (const a of archivos) {
    const texto = fs.readFileSync(`${RAIZ}/${a}`, "utf8");
    assert.match(texto, /from "@\/lib\/ia-claude"/, a);
    assert.ok(!texto.includes("api.openai.com/v1/chat/completions"), a);
  }
  assert.ok(!fs.readFileSync(`${RAIZ}/src/features/coach/servicios/generar-coach.ts`, "utf8").includes("process.env.OPENAI_API_KEY"));
});

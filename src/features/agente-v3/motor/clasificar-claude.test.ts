// El bot de ventas (agente V3) con Claude Haiku: el clasificador de intenciones y la lectura de fotos. Sin red ni base.
// Correr: npm run test:agente-v3-claude
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { cargar } from "../../../../scripts/supervisor-cargar.mjs";

/* eslint-disable @typescript-eslint/no-explicit-any */
const mocks = {
  "@/lib/ia-clave": { leerClaveClaudeDelNegocio: async () => "sk-ant-prueba" },
  "@/lib/transcripcion-de-audios": {
    leerArchivoDelChat: async () => ({ bytes: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(40)]), extension: "jpg" }),
    transcribirAudioAhora: async () => null,
  },
};
const clasificador: any = cargar("src/features/agente-v3/motor/clasificar.ts", mocks);
const medios: any = cargar("src/features/agente-v3/servicios/medios.ts", mocks);
const original = globalThis.fetch;
let cuerpo: any = null;
const responder = (texto: string, estado = 200) => {
  globalThis.fetch = (async (_u: any, init: any) => {
    cuerpo = JSON.parse(init.body);
    return new Response(JSON.stringify({ content: [{ type: "text", text: texto }] }), { status: estado });
  }) as any;
};
afterEach(() => {
  globalThis.fetch = original;
  delete process.env.OPENAI_API_KEY;
});
const regla = (id: string) => ({ id, activa: true, cuando: { tipo: "intencion", descripcion: `quiere ${id}` } });
const entrada = { workspaceId: "w1", mensaje: "cuánto cuesta el envío?", reglas: [regla("envio"), regla("pago")], historial: [{ de: "cliente", texto: "hola" }] };

test("clasificador: pide JSON a Claude Haiku, entiende cercas de código y solo deja ids que existen", async () => {
  responder('```json\n{"ids":["envio","inventado"]}\n```');
  assert.deepEqual(await clasificador.clasificarIntenciones(entrada), ["envio"]);
  assert.equal(cuerpo.model, "claude-haiku-5-5");
  assert.equal("temperature" in cuerpo, false);
  assert.ok(cuerpo.system.startsWith("Eres un clasificador."));
  assert.ok(cuerpo.system.includes("JSON"));
  const texto = cuerpo.messages[0].content[0].text;
  for (const parte of ["- envio: quiere envio", "Cliente: hola", "Ultimo mensaje del cliente:\ncuánto cuesta el envío?"]) assert.ok(texto.includes(parte), parte);
});

test("clasificador: con Claude caído devuelve vacío (el motor sigue con las reglas por frase)", async () => {
  responder("{}", 500);
  assert.deepEqual(await clasificador.clasificarIntenciones(entrada), []);
  responder("no sé");
  assert.deepEqual(await clasificador.clasificarIntenciones(entrada), []);
});

test("clasificador: sin reglas de intención ni siquiera llama", async () => {
  cuerpo = null;
  responder('{"ids":[]}');
  assert.deepEqual(await clasificador.clasificarIntenciones({ ...entrada, reglas: [] }), []);
  assert.equal(cuerpo, null);
});

test("foto: Claude ve la imagen (base64) y devuelve es_mobiliario y descripción", async () => {
  responder('{"es_mobiliario": true, "descripcion": "una camilla blanca"}');
  const foto = await medios.leerFotoParaElV3("/archivos/x.jpg", "w1");
  assert.deepEqual(foto, { esMobiliario: true, descripcion: "una camilla blanca" });
  const bloques = cuerpo.messages[0].content;
  assert.equal(bloques[0].type, "image");
  assert.equal(bloques[0].source.media_type, "image/jpeg");
  responder('{"es_mobiliario": false, "descripcion": "comprobante"}');
  assert.equal((await medios.leerFotoParaElV3("/archivos/x.jpg", "w1")).esMobiliario, false);
  responder("{}", 500);
  assert.equal(await medios.leerFotoParaElV3("/archivos/x.jpg", "w1"), null);
});

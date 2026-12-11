// Duda en dos pasos, parte 2: la conversación con el agente (IA simulada, sin red ni base).
// Correr: npm run test:tablero-conversacion-de-la-duda
import assert from "node:assert/strict";
import { test } from "node:test";
import { cargar } from "../../../../scripts/supervisor-cargar.mjs";

/* eslint-disable @typescript-eslint/no-explicit-any */
const modulo: any = cargar("src/features/tableros-inteligentes/services/conversacion-de-la-duda.ts", { "@/lib/ia-clave": { leerClaveClaudeDelNegocio: async (w: string) => (w === "w1" ? "sk-ant-prueba" : null) } });
const cuando = "2026-12-09T10:00:00.000Z";
const entrada = (conversacion: any[]) => ({ titulo: "Precios", pregunta: "¿Usamos el precio A o el B?", sigueCon: "el precio A", conversacion });
const persona = (texto: string) => ({ quien: "persona", texto, cuando });
const ia = (salida: unknown) => async () => (typeof salida === "string" ? salida : JSON.stringify(salida));

test("resumirPregunta: usa lo que devuelve la IA y lo deja en 15 palabras", async () => {
  const larga = Array.from({ length: 30 }, (_, i) => `p${i}`).join(" ");
  assert.equal(await modulo.resumirPregunta("x", ia({ pregunta: "¿A o B?" })), "¿A o B?");
  assert.equal((await modulo.resumirPregunta("x", ia({ pregunta: larga }))).replace("…", "").split(" ").length, 15);
});

test("resumirPregunta: sin clave, con falla o con JSON malo corta el texto original", async () => {
  const original = Array.from({ length: 20 }, (_, i) => `w${i}`).join(" ");
  const esperado = modulo.cortarA15Palabras ? modulo.cortarA15Palabras(original) : null;
  for (const llamar of [async () => null, async () => { throw new Error("cayó"); }, ia("no es json"), ia({ pregunta: "" })]) {
    const corta = await modulo.resumirPregunta(original, llamar);
    assert.equal(corta.replace("…", "").split(" ").length, 15);
    assert.ok(corta.startsWith("w0 w1"));
    if (esperado) assert.equal(corta, esperado);
  }
});

test("siguiente paso: explicar y preguntar pasan tal cual", async () => {
  const e = await modulo.siguientePasoDeLaConversacion(entrada([persona("¿qué es eso?")]), ia({ tipo: "explicar", texto: "Es como una oferta. Por ejemplo…" }));
  assert.deepEqual(e, { tipo: "explicar", texto: "Es como una oferta. Por ejemplo…" });
  const p = await modulo.siguientePasoDeLaConversacion(entrada([persona("depende")]), ia({ tipo: "preguntar", texto: "¿Para qué cliente?" }));
  assert.equal(p.tipo, "preguntar");
});

test("siguiente paso: respuesta válida lleva la respuesta y una confirmación que empieza con Listo", async () => {
  const r = await modulo.siguientePasoDeLaConversacion(entrada([persona("el B")]), ia({ tipo: "respuesta", respuesta: "el B", texto: "Listo, queda el precio B." }));
  assert.deepEqual(r, { tipo: "respuesta", respuesta: "el B", texto: "Listo, queda el precio B." });
});

test("siguiente paso: confirmación sin «Listo» se arregla poniéndole «Listo, »", async () => {
  const r = await modulo.siguientePasoDeLaConversacion(entrada([persona("el B")]), ia({ tipo: "respuesta", respuesta: "el B", texto: "Perfecto, anotado." }));
  assert.deepEqual(r, { tipo: "respuesta", respuesta: "el B", texto: "Listo, Perfecto, anotado." });
});

test("siguiente paso: respuesta vacía, tipo raro o JSON malo = falla y se vuelve a preguntar (no se guarda nada)", async () => {
  const conversacion = [persona("¿por qué?"), { quien: "agente", texto: "Porque…", cuando }, persona("el B por favor")];
  const respaldo = { tipo: "preguntar", texto: "¿Sigo con el precio A? Contéstame sí o no." };
  for (const salida of [
    { tipo: "respuesta", respuesta: "", texto: "Listo, ok." },
    { tipo: "respuesta", texto: "Listo." },
    { tipo: "otra", texto: "hola" },
    { tipo: "explicar", texto: "" },
    "no es json",
  ]) {
    assert.deepEqual(await modulo.siguientePasoDeLaConversacion(entrada(conversacion), ia(salida)), respaldo);
  }
});

test("siguiente paso: sin clave o si la IA lanza y no es sí ni no, se vuelve a preguntar sin guardar", async () => {
  const conversacion = [persona("la opción B")];
  const respaldo = { tipo: "preguntar", texto: "¿Sigo con el precio A? Contéstame sí o no." };
  assert.deepEqual(await modulo.siguientePasoDeLaConversacion(entrada(conversacion), async () => null), respaldo);
  assert.deepEqual(await modulo.siguientePasoDeLaConversacion(entrada(conversacion), async () => { throw new Error("429"); }), respaldo);
});

test("el prompt lleva la pregunta, lo que sigue y la conversación", async () => {
  let visto = "";
  await modulo.siguientePasoDeLaConversacion(entrada([persona("explícame")]), async (sistema: string, usuario: string) => {
    visto = `${sistema}\n${usuario}`;
    return JSON.stringify({ tipo: "preguntar", texto: "¿Cuál?" });
  });
  for (const parte of ["¿Usamos el precio A o el B?", "el precio A", "Persona: explícame", "explícame", "Listo"]) assert.ok(visto.includes(parte), parte);
});

test("IA caída y la persona escribe una duda: se explica sin IA y NO se guarda como respuesta", async () => {
  const lanza = async () => { throw new Error("OpenAI 429 insufficient_quota"); };
  for (const duda of ["como así firmar no entiendo?", "Cómo así", "¿qué significa?", "explicame", "No sé qué es eso", "que es eso"]) {
    for (const llamar of [lanza, async () => null, ia("no es json")]) {
      const paso = await modulo.siguientePasoDeLaConversacion(entrada([persona(duda)]), llamar);
      assert.equal(paso.tipo, "explicar", duda);
      assert.equal(paso.respuesta, undefined, duda);
      assert.ok(paso.texto.includes("¿Usamos el precio A o el B?"), duda);
      assert.ok(paso.texto.startsWith("Te explico:") && paso.texto.includes("Por ejemplo") && paso.texto.includes("el precio A"), duda);
    }
  }
});

test("IA caída y la persona responde algo que no es sí ni no: se vuelve a preguntar, no se guarda", async () => {
  const lanza = async () => { throw new Error("OpenAI 429"); };
  const r = await modulo.siguientePasoDeLaConversacion(entrada([persona("sí, firmarla")]), lanza);
  assert.deepEqual(r, { tipo: "preguntar", texto: "¿Sigo con el precio A? Contéstame sí o no." });
  const r2 = await modulo.siguientePasoDeLaConversacion(entrada([persona("el B porque es más barato")]), async () => null);
  assert.equal(r2.tipo, "preguntar");
});

test("IA caída: «no entiendo» con la IA lanzando «OpenAI 500» se explica con ejemplo y nunca es respuesta", async () => {
  const lanza = async () => { throw new Error("OpenAI 500"); };
  const p = await modulo.siguientePasoDeLaConversacion(entrada([persona("como así firmar no entiendo?")]), lanza);
  assert.ok(p.texto.startsWith("Te explico:"));
  assert.ok(p.texto.includes("Por ejemplo") && p.texto.includes("el precio A"));
  assert.notEqual(p.tipo, "respuesta");
});

test("IA quiere guardar pero la persona escribió «no»: se da por un no claro, sin guardar su texto", async () => {
  const quiereGuardar = async () => JSON.stringify({ tipo: "respuesta", respuesta: "cosa rara", texto: "Listo, anotado." });
  const p = await modulo.siguientePasoDeLaConversacion(entrada([persona("no")]), async () => { throw new Error("Claude 529"); });
  assert.deepEqual(p, { tipo: "respuesta", respuesta: "No: no seguir con el precio A", texto: "Listo, no sigo con el precio A." });
  // Si la IA sí contesta bien, su paso se respeta.
  assert.equal((await modulo.siguientePasoDeLaConversacion(entrada([persona("no")]), quiereGuardar)).tipo, "respuesta");
});

test("IA caída y un sí claro: se da por respuesta «Sí: …»", async () => {
  for (const si of ["si", "Sí", "dale", "ok", "De acuerdo", "hágale", "listo"]) {
    const p = await modulo.siguientePasoDeLaConversacion(entrada([persona(si)]), async () => null);
    assert.deepEqual(p, { tipo: "respuesta", respuesta: "Sí: el precio A", texto: "Listo, sigo con el precio A." }, si);
  }
});

test("causaDeLaFalla: sin clave, http, json malo, paso inválido y error", () => {
  assert.equal(modulo.causaDeLaFalla(null), "sin_clave");
  assert.equal(modulo.causaDeLaFalla(new Error("OpenAI 500")), "http_500");
  assert.equal(modulo.causaDeLaFalla(new Error("Claude 529 overloaded")), "http_529");
  assert.equal(modulo.causaDeLaFalla("no es json"), "json_malo");
  assert.equal(modulo.causaDeLaFalla(JSON.stringify({ tipo: "otra", texto: "x" })), "paso_invalido");
  assert.equal(modulo.causaDeLaFalla(new Error("se cayó")), "error");
});

test("el registro lleva causa, modelo y detalle de máximo 200 caracteres, sin claves", async () => {
  const avisos: string[] = [];
  const original = console.warn;
  console.warn = (...a: unknown[]) => { avisos.push(a.join(" ")); };
  try {
    await modulo.siguientePasoDeLaConversacion(entrada([persona("el B")]), async () => { throw new Error(`OpenAI 500 ${"x".repeat(500)}`); });
  } finally {
    console.warn = original;
  }
  assert.equal(avisos.length, 1);
  assert.match(avisos[0], /^\[conversacion-de-la-duda\] causa=http_500 modelo=\S+ detalle=/);
  assert.ok(avisos[0].split("detalle=")[1].length <= 200);
});

test("la ayuda de la IA: gpt-4o-mini se intenta una vez más si llamarIA lanza, y no si no hay clave", async () => {
  const original = globalThis.fetch;
  const modelos: string[] = [];
  globalThis.fetch = (async (_url: any, init: any) => {
    modelos.push(JSON.parse(init.body).model);
    return new Response("{}", { status: 400 });
  }) as any;
  process.env.OPENAI_API_KEY = "sk-prueba";
  try {
    await assert.rejects(modulo.llamarALaIAde("sin-clave")("s", "u"));
  } finally {
    globalThis.fetch = original;
    delete process.env.OPENAI_API_KEY;
  }
  assert.deepEqual(modelos, ["gpt-4.1-mini", "gpt-4o-mini"]);
  assert.equal(await modulo.llamarALaIAde("sin-clave")("s", "u"), null);
});

test("la explicación sin IA acorta la pregunta original a 15 palabras", () => {
  const larga = Array.from({ length: 30 }, (_, i) => `p${i}`).join(" ");
  const texto = modulo.explicacionSinIA(larga, "el precio A");
  assert.ok(texto.startsWith("Te explico: p0 p1"));
  assert.ok(texto.endsWith("Por ejemplo: si me dices que sí, sigo con el precio A. ¿Te parece bien? Contéstame sí o no."));
  assert.ok(!texto.includes("p15"));
});

test("la llamada real usa Claude Haiku con la clave del negocio y pide JSON (sin Gemini)", async () => {
  const original = globalThis.fetch;
  const vistas: any[] = [];
  globalThis.fetch = (async (url: any, init: any) => {
    vistas.push({ url: String(url), cuerpo: JSON.parse(init.body) });
    return new Response(JSON.stringify({ content: [{ type: "text", text: '{"tipo":"explicar","texto":"Te explico: A es más barato."}' }] }), { status: 200 });
  }) as any;
  try {
    const paso = await modulo.siguientePasoDeLaConversacion(entrada([persona("no entiendo")]), modulo.llamarALaIAde("w1"));
    assert.equal(paso.tipo, "explicar");
    assert.equal(vistas.length, 1);
    assert.equal(vistas[0].url, "https://api.anthropic.com/v1/messages");
    assert.equal(vistas[0].cuerpo.model, "claude-haiku-5-5");
    assert.ok(vistas[0].cuerpo.system.includes("JSON"));
    assert.ok(!vistas.some((v) => v.url.includes("googleapis")));
  } finally {
    globalThis.fetch = original;
  }
});

test("sin clave de Claude ni de OpenAI y una duda: se explica sin IA (no se guarda)", async () => {
  delete process.env.OPENAI_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  const paso = await modulo.siguientePasoDeLaConversacion(entrada([persona("como así firmar no entiendo?")]), modulo.llamarALaIAde("sin-clave"));
  assert.equal(paso.tipo, "explicar");
  assert.equal(paso.respuesta, undefined);
  const r = await modulo.siguientePasoDeLaConversacion(entrada([persona("sí, firmarla")]), modulo.llamarALaIAde("sin-clave"));
  assert.equal(r.tipo, "preguntar");
});

test("detector de dudas: tolera tildes, mayúsculas y erratas", () => {
  for (const texto of ["no entendi", "No entiendo", "no entiendi", "no entendí", "no entiendos ?", "como asi firmar no entiendos ?", "Cómo así", "qué es eso", "explica", "explícame", "no le entiendo", "no comprendo", "no se que es", "no sé", "por qué", "?", "¿"]) {
    assert.equal(modulo.pareceUnaDuda(texto), true, texto);
  }
  for (const texto of ["el B", "hoy", "no compro", "no entregar", "sí, déjalo así"]) {
    assert.equal(modulo.pareceUnaDuda(texto), false, texto);
  }
});

test("IA caída: «no entendi» no se guarda como respuesta, se explica sin IA", async () => {
  const falla = async () => { throw new Error("claude 400"); };
  const p = await modulo.siguientePasoDeLaConversacion(entrada([persona("no entendi")]), falla);
  assert.equal(p.tipo, "explicar");
  assert.ok(p.texto.startsWith("Te explico:"));
});

test("IA contesta «respuesta» a una duda: se fuerza «explicar» (la IA explica o se usa el texto sin IA)", async () => {
  const siempreRespuesta = async () => JSON.stringify({ tipo: "respuesta", respuesta: "no entendi", texto: "Listo, lo anoté." });
  const sinIA = await modulo.siguientePasoDeLaConversacion(entrada([persona("no entendi")]), siempreRespuesta);
  assert.equal(sinIA.tipo, "explicar");
  assert.ok(sinIA.texto.startsWith("Te explico:"));
  let n = 0;
  const luegoExplica = async () => (++n === 1 ? JSON.stringify({ tipo: "respuesta", respuesta: "no entendi", texto: "Listo, anotado." }) : JSON.stringify({ tipo: "explicar", texto: "Es elegir el precio A o el B." }));
  const conIA = await modulo.siguientePasoDeLaConversacion(entrada([persona("como asi firmar no entiendos ?")]), luegoExplica);
  assert.deepEqual([conIA.tipo, conIA.texto], ["explicar", "Es elegir el precio A o el B."]);
});

// ---- Dudas sin palabras técnicas (parte 2) ----
const palabras: any = cargar("src/features/tableros-inteligentes/services/palabras-tecnicas.ts");
const sinJerga = (texto: string) => assert.deepEqual(palabras.palabrasTecnicasEn(texto), [], texto);

test("(a) si la IA contesta con jerga las dos veces, lo que se manda no trae ninguna palabra técnica", async () => {
  const conJerga = async () => JSON.stringify({ tipo: "explicar", texto: "Es una ruta del MCP." });
  const explicar = await modulo.siguientePasoDeLaConversacion(entrada([persona("no entiendo")]), conJerga);
  assert.equal(explicar.tipo, "explicar");
  assert.ok(explicar.texto.includes("no del bot de ventas"));
  sinJerga(explicar.texto);
  const preguntar = await modulo.siguientePasoDeLaConversacion(entrada([persona("depende")]), async () => JSON.stringify({ tipo: "preguntar", texto: "¿Cambio el endpoint?" }));
  assert.deepEqual(preguntar, { tipo: "preguntar", texto: "¿Sigo con el precio A? Contéstame sí o no." });
  const guardar = await modulo.siguientePasoDeLaConversacion(entrada([persona("el B")]), async () => JSON.stringify({ tipo: "respuesta", respuesta: "el B", texto: "Listo, se guardó en la ruta." }));
  assert.deepEqual(guardar, { tipo: "respuesta", respuesta: "el B", texto: "Listo, quedó anotado." });
  const resumen = await modulo.resumirPregunta("¿Usamos el precio A o el B?", async () => JSON.stringify({ pregunta: "¿Cambio la ruta del MCP?" }));
  assert.equal(resumen, "¿Usamos el precio A o el B?");
});

test("(b) jerga la primera vez y limpio la segunda: se manda el segundo texto y se le dice qué quitar", async () => {
  const pedidos: string[] = [];
  const respuestas = [{ tipo: "explicar", texto: "Es del MCP y de una ruta." }, { tipo: "explicar", texto: "Es elegir el precio A o el B." }];
  const paso = await modulo.siguientePasoDeLaConversacion(entrada([persona("no entiendo")]), async (_s: string, usuario: string) => {
    pedidos.push(usuario);
    return JSON.stringify(respuestas[pedidos.length - 1]);
  });
  assert.deepEqual(paso, { tipo: "explicar", texto: "Es elegir el precio A o el B." });
  assert.equal(pedidos.length, 2);
  assert.ok(pedidos[1].includes("mcp") && pedidos[1].includes("ruta"));
});

test("(c) la explicación sin IA dice «no del bot de ventas» y no trae palabras técnicas", () => {
  const texto = modulo.explicacionSinIA("¿Usamos el precio A o el B?", "el precio A");
  assert.ok(texto.includes("no del bot de ventas"));
  assert.ok(texto.startsWith("Te explico:") && texto.endsWith("¿Te parece bien? Contéstame sí o no."));
  sinJerga(texto);
});

test("(d) las instrucciones de la IA traen la regla de decir primero de qué parte del sistema es", async () => {
  const vistos: string[] = [];
  await modulo.resumirPregunta("x", async (sistema: string) => { vistos.push(sistema); return null; });
  await modulo.siguientePasoDeLaConversacion(entrada([persona("¿de qué es esto?")]), async (sistema: string) => { vistos.push(sistema); return null; });
  assert.equal(vistos.length, 2);
  for (const sistema of vistos) {
    assert.ok(sistema.includes("la primera línea dice de qué parte del sistema es"));
    assert.ok(sistema.includes("PROHIBIDO usar palabras técnicas") && sistema.includes("MCP".toLowerCase()) && sistema.includes("endpoint"));
    assert.ok(sistema.includes("no del bot de ventas") && sistema.includes("Magilus"));
  }
});

test("(e) palabrasTecnicasEn encuentra «MCP» y «ruta vieja» y nada en «el precio del envío a Cali»", () => {
  assert.deepEqual(palabras.palabrasTecnicasEn("Cambié el MCP"), ["mcp"]);
  assert.deepEqual(palabras.palabrasTecnicasEn("la ruta vieja"), ["ruta"]);
  assert.deepEqual(palabras.palabrasTecnicasEn("el precio del envío a Cali"), []);
  assert.deepEqual(palabras.palabrasTecnicasEn("Base de Datos y MIGRACIÓN, rutas, Código"), ["base de datos", "migracion", "ruta", "codigo"]);
  assert.deepEqual(palabras.palabrasTecnicasEn("una rutina de camping"), []);
});

test("jerga y luego una «respuesta» a una duda: no se guarda, se manda la explicación ya escrita", async () => {
  let n = 0;
  const llamar = async () => JSON.stringify(++n === 1 ? { tipo: "explicar", texto: "Es una ruta." } : { tipo: "respuesta", respuesta: "no se", texto: "Listo, anotado." });
  const p = await modulo.siguientePasoDeLaConversacion(entrada([persona("no se que es eso")]), llamar);
  assert.equal(p.tipo, "explicar");
  assert.equal(p.respuesta, undefined);
  sinJerga(p.texto);
});

test("la segunda llamada falla o viene vacía: sale el texto ya escrito; preguntar y respuesta limpios en la segunda se respetan", async () => {
  for (const segunda of [async () => { throw new Error("429"); }, async () => null]) {
    let n = 0;
    const llamar = async () => (++n === 1 ? JSON.stringify({ tipo: "preguntar", texto: "¿Va el endpoint?" }) : segunda());
    assert.deepEqual(await modulo.siguientePasoDeLaConversacion(entrada([persona("depende")]), llamar), { tipo: "preguntar", texto: "¿Sigo con el precio A? Contéstame sí o no." });
  }
  const dos = (a: unknown, b: unknown) => { let n = 0; return async () => JSON.stringify(++n === 1 ? a : b); };
  assert.deepEqual(
    await modulo.siguientePasoDeLaConversacion(entrada([persona("depende")]), dos({ tipo: "preguntar", texto: "¿Va el json?" }, { tipo: "preguntar", texto: "¿Para qué clienta?" })),
    { tipo: "preguntar", texto: "¿Para qué clienta?" },
  );
  assert.deepEqual(
    await modulo.siguientePasoDeLaConversacion(entrada([persona("el B")]), dos({ tipo: "respuesta", respuesta: "el B", texto: "Listo, en la rama." }, { tipo: "respuesta", respuesta: "el B", texto: "Listo, queda el B." })),
    { tipo: "respuesta", respuesta: "el B", texto: "Listo, queda el B." },
  );
});

test("resumirPregunta: jerga y luego limpio devuelve el segundo texto", async () => {
  let n = 0;
  const llamar = async () => JSON.stringify({ pregunta: ++n === 1 ? "¿Cambio el campo?" : "¿Cambio el precio?" });
  assert.equal(await modulo.resumirPregunta("x", llamar), "¿Cambio el precio?");
});

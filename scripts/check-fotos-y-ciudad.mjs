// El candado de las fotos y la ciudad del agente de seguimientos (issue 74): al redactar y al enviar.
// Correr: npm run test:fotos-y-ciudad
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { cargar, RAIZ } from "./supervisor-cargar.mjs";

const PORTADA = { direction: "OUTBOUND", type: "IMAGE", content: "Bienvenid@ a *Magilus* 👑", mediaUrl: "https://a/uploads/1-portada_magilus.jpg" };
const FOTO = { direction: "OUTBOUND", type: "IMAGE", content: null, mediaUrl: "https://a/uploads/2-combo.jpg" };
const COLOR = { direction: "OUTBOUND", type: "IMAGE", content: null, mediaUrl: "https://a/uploads/9-WhatsApp_Image.jpg" };
const cliente = (content) => ({ direction: "INBOUND", type: "TEXT", content });
const ANUNCIO = cliente("Hola, me interesa el COMBO de estética (camilla, escalera, silla y auxiliar)");

let chat = [];
let respuestas = [];
let pedidos = [];
let yaEnviados = [];
const filas = () => chat.map((m, i) => ({ id: `m${i}`, mediaUrl: null, transcripcion: null, transcritoEn: null, status: "SENT", createdAt: new Date(Date.UTC(2026, 11, 28, 15, i)), ...m }));
const prisma = {
  conversation: { findFirst: async () => ({ contactId: "c", activeProductContext: null, messages: filas().reverse() }) },
  message: {
    findMany: async ({ where, orderBy }) => {
      if (where.OR) return yaEnviados.map((content, i) => ({ content, createdAt: new Date(Date.UTC(2026, 11, 28, 16, i)) }));
      const tipos = where.type?.in;
      const salen = filas().filter((m) => (!where.direction || m.direction === where.direction) && (!tipos || tipos.includes(m.type)));
      return orderBy.createdAt === "desc" ? salen.reverse() : salen;
    },
    updateMany: async () => ({ count: 0 }),
  },
  product: { findFirst: async () => null },
};
const mocks = {
  "@/lib/prisma": { prisma },
  "@/lib/ia-claude": {
    proveedorDeIA: async () => "openai",
    llamarIA: async (...args) => {
      pedidos.push(JSON.stringify(args));
      return { ok: true, texto: respuestas.shift() ?? "", content: "" };
    },
  },
  "@/features/agente-v3/servicios/almacen": { leerLibro: async () => null },
  "@/lib/transcripcion-de-audios": { transcribirAudioAhora: async () => null },
  "@/features/agente-de-seguimiento/servicios/ajustes": { leerInstruccionesDelAgente: async () => "Corto y directo. El combo vale 989.000." },
  "@/features/agente-de-seguimiento/servicios/lecciones": { leerLeccionesDelAgente: async () => [] },
  "@/features/seguimientos/services/instrucciones-de-seguimiento": { leerInstruccionesParaRedactar: async () => null },
  "@/features/flows/services/getCreatedFlowItems": { getCreatedFlowItems: async () => [{ id: "f1", title: "COLORES", sourceType: "evolution" }] },
  "@/lib/agent-product-flow": { getFlowReply: async () => ({ steps: [{ kind: "image", url: COLOR.mediaUrl, caption: "" }] }) },
};
const { redactarSeguimientoDelAgente } = cargar("src/features/seguimientos/services/seguimiento-que-escucha.ts", mocks);
const { revisarTextosAlEnviar } = cargar("src/features/seguimientos/services/revisor-al-enviar.ts", mocks);

const redactar = async (mensajes, contestaciones, extra = {}) => {
  chat = mensajes;
  respuestas = [...contestaciones];
  pedidos = [];
  return redactarSeguimientoDelAgente({ workspaceId: "ws", conversationId: "cv", etapa: 1, puedeMandarFoto: false, guiaDelPaso: { paso: "3 d", texto: "Ej.: «Hola, ¿te animas con el combo?»" }, ...extra });
};

// Sin fotos: la primera no pasa, se reescribe una vez y sale la buena.
let r = await redactar([ANUNCIO, PORTADA], ["Hola, ¿te lo separo?", "Hola, ¿te mando las fotos del combo con el precio?"]);
assert.deepEqual([r.enviar, r.texto, pedidos.length], [true, "Hola, ¿te mando las fotos del combo con el precio?", 2], JSON.stringify(r));
assert.match(pedidos[0], /NO ha visto fotos/);
assert.match(pedidos[1], /todavía no ha visto fotos/);

// Insiste: no sale nada, queda el motivo y no se le pide una tercera vez.
r = await redactar([ANUNCIO, PORTADA], ["Hola, ¿te lo separo?", "Hola, ¿te animas con el combo?", "Hola, ¿te mando las fotos?"]);
assert.equal(r.enviar, false);
assert.match(r.motivo, /no ha visto fotos/);
assert.equal(pedidos.length, 2);

// Ya se le ofrecieron las fotos: la IA repite la frase, se le avisa y sale dicha de otra forma (no se queda callado).
yaEnviados = ["Hola, ¿te mando las fotos del combo con el precio?"];
r = await redactar([ANUNCIO, PORTADA], ["¿Te mando las fotos del combo con el precio?", "Hola, ¿quieres ver un video de cómo queda la camilla?"]);
assert.deepEqual([r.enviar, r.texto, pedidos.length], [true, "Hola, ¿quieres ver un video de cómo queda la camilla?", 2], JSON.stringify(r));
assert.match(pedidos[1], /se parece a uno que ya le mandaste/);
// Si insiste en repetirla, no sale.
r = await redactar([ANUNCIO, PORTADA], Array(3).fill("Hola, ¿te mando las fotos del combo con el precio ya?"));
assert.equal(r.enviar, false);
assert.match(r.motivo, /se parece a uno ya enviado/);
yaEnviados = [];

// Ya dio la ciudad.
r = await redactar([ANUNCIO, FOTO, cliente("San Gil Santander")], ["Hola, ¿a qué ciudad te lo enviaríamos?", "Hola, ¿en qué color te gustaría el combo?"]);
assert.deepEqual([r.enviar, r.texto], [true, "Hola, ¿en qué color te gustaría el combo?"], JSON.stringify(r));

// Ya vio las fotos: el cierre sale. Sin ciudad: la pregunta sale.
r = await redactar([ANUNCIO, PORTADA, FOTO], ["Hola, ¿te animas con el combo?"]);
assert.deepEqual([r.enviar, pedidos.length], [true, 1], JSON.stringify(r));
r = await redactar([ANUNCIO, PORTADA, FOTO], ["Hola, ¿a qué ciudad te lo enviaríamos? Así te confirmo el envío."]);
assert.equal(r.enviar, true, JSON.stringify(r));

// El flujo: sin fotos vistas se ofrece el de fotos, no el de colores.
const flujosPosibles = [{ id: "f1", nombre: "COLORES" }, { id: "f2", nombre: "Foto de combo de camilla" }];
r = await redactar([ANUNCIO, PORTADA], ["[FLUJO: Foto de combo de camilla]"], { flujosPosibles });
assert.deepEqual([r.enviar, r.flujo?.id], [true, "f2"], JSON.stringify(r));
assert.ok(!pedidos[0].includes("COLORES"));

// AL ENVIAR: lo que se programó antes también se frena.
const enviar = (mensajes, texto, fotosYCiudad = {}) => {
  chat = mensajes;
  return revisarTextosAlEnviar({ workspaceId: "ws", contactId: "c", textos: [texto], fotosYCiudad });
};
assert.match(await enviar([ANUNCIO, PORTADA], "Hola, ¿te lo separo?"), /fotos/);
assert.match(await enviar([ANUNCIO, PORTADA, COLOR], "Hola, ¿te lo separo?"), /fotos/, "los colores no son fotos del producto");
assert.equal(await enviar([ANUNCIO, PORTADA, FOTO], "Hola, ¿te lo separo?"), null);
assert.match(await enviar([ANUNCIO, FOTO, cliente("En Medellín")], "Hola, ¿me confirmas la ciudad de Medellín?"), /Medellín/);
assert.equal(await enviar([ANUNCIO, FOTO], "Hola, ¿en qué ciudad estás?"), null);

// Los dos caminos de envío del agente lo usan.
for (const [archivo, envio] of [
  ["src/features/seguimientos/services/follows.ts", "const sendResult = await sendFollowMessage("],
  ["src/features/agente-de-seguimiento/servicios/ordenes.ts", "await mandarYGuardar("],
]) {
  const codigo = fs.readFileSync(path.join(RAIZ, archivo), "utf8");
  const revision = codigo.indexOf("fotosYCiudad: {");
  assert.ok(revision > 0 && codigo.indexOf(envio, revision) > revision, `${archivo}: el candado va antes del envío`);
}
console.log("fotos y ciudad: pruebas ok");

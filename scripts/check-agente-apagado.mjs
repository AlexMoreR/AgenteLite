// Con el interruptor del Agente de seguimientos APAGADO (como está hoy) no cambia nada de lo que se les envía a las clientas.
//   Parte 1: el redactor de los seguimientos de siempre (follows y reloj del V3) pide a la IA EXACTAMENTE lo mismo y
//            devuelve EXACTAMENTE lo mismo que antes del agente V2. La huella de referencia sale de correr esta misma
//            prueba sobre el código de main anterior a #30 (scripts/fixtures/seguimientos-sin-agente.json).
//   Parte 2: la vuelta del agente con el interruptor apagado no manda nada, no redacta, no avisa y no toca chats. Desde el
//            14-dic-2026 (pedido de Alex) cada 15 minutos calcula "Próximos a escribir" de los negocios que ya tocaron el
//            agente (buscarCandidatos + guardarPendientes): es lo único que hace, para ver la lista antes de prenderlo.
//   Parte 3: el cron de follows solo cambió un comentario en lo que toca al agente.
// Correr: npm run test:agente-apagado   (REGENERAR=1 imprime la huella nueva en vez de compararla)
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { cargar, RAIZ } from "./supervisor-cargar.mjs";

let pruebas = 0;
async function prueba(nombre, fn) {
  await fn();
  pruebas += 1;
  console.log(`ok - ${nombre}`);
}

/* ---------------------------------------------------------------------------------------- Parte 1 */

const TF = new Date("2026-10-28T15:00:00Z");
const msg = (id, direction, type, content, min, extra = {}) => ({
  id, direction, type, content, mediaUrl: null, transcripcion: null, transcritoEn: null,
  createdAt: new Date(TF.getTime() + min * 60_000), ...extra,
});
const base = { mensajes: [], transcritos: [], enviados: [] };
function reiniciarBase() {
  base.transcritos = [];
  base.enviados = [{ content: "¡Hola, Laura! ¿Te ayudo con el envío a tu ciudad o con la forma de pago? 😊", createdAt: new Date(TF.getTime() + 60 * 60_000) }];
  base.mensajes = [
    msg("m1", "INBOUND", "TEXT", "Hola, vi el anuncio de la silla", 0),
    msg("m2", "OUTBOUND", "IMAGE", "Silla Isabela", 1, { mediaUrl: "https://x/foto.jpg" }),
    msg("m3", "OUTBOUND", "DOCUMENT", "CATALOGO SILLAS.pdf", 2, { mediaUrl: "https://x/cat.pdf" }),
    msg("m4", "INBOUND", "AUDIO", null, 10, { mediaUrl: "https://x/audio-cliente.ogg" }),
    msg("m5", "OUTBOUND", "AUDIO", null, 12, { mediaUrl: "https://x/audio-asesora.ogg", transcripcion: "Claro, la silla Isabela vale 450.000 con envío", transcritoEn: new Date("2026-10-28T16:00:00Z") }),
    msg("m6", "SYSTEM", "SYSTEM", "aviso del sistema", 13),
  ].reverse();
}
const prismaFalso = {
  appSetting: { findUnique: async () => null },
  conversation: {
    findFirst: async ({ where }) =>
      where.id === "conv-1" && where.workspaceId === "ws-1"
        ? { activeProductContext: { productId: "prod-1" }, messages: base.mensajes.map((m) => ({ ...m })) }
        : null,
  },
  message: { updateMany: async ({ where, data }) => (base.transcritos.push({ id: where.id, ...data }), { count: 1 }), findMany: async () => base.enviados },
  product: { findFirst: async () => ({ name: "Silla Isabela", price: 450000, description: "Silla tapizada en varios colores", activo: true }) },
};
const redactor = cargar(process.env.ARCHIVO_DEL_REDACTOR || "src/features/seguimientos/services/seguimiento-que-escucha.ts", {
  "@/lib/ia-clave": { leerClaveClaudeDelNegocio: async () => null },
  "@/lib/prisma": { prisma: prismaFalso },
  "@/lib/transcripcion-de-audios": { transcribirAudioAhora: async (url) => (url.includes("audio-cliente") ? "La quiero en palo rosa para Montería" : null) },
  "@/features/agente-v3/servicios/almacen": {
    leerLibro: async () => ({ comoHablamos: 'Tuteamos y somos cercanos. "Envío gratis a ciudades principales si lo separas con el 50%".\nContraentrega pagando solo el envío.\nCerramos con una pregunta.' }),
  },
});
const ia = { pedidos: [], respuestas: [] };
globalThis.fetch = async (_url, opciones) => {
  ia.pedidos.push(JSON.parse(opciones.body));
  return { ok: true, json: async () => ({ choices: [{ message: { content: ia.respuestas.shift() ?? "" } }] }) };
};
console.info = () => {};
console.warn = () => {};
process.env.OPENAI_API_KEY = "clave-de-prueba";

const BUENA = "Laura, la silla Isabela en *palo rosa* para Montería queda divina 🙌 ¿Ya tienes el espacio listo?";
const FIJO = "¡Hola, Laura! ¿Pudiste ver lo que te envié? 😊";
const FIJO_BUENO = "¡Hola, Laura! ¿Te muestro otros colores de la silla? 😊";
const ESCENARIOS = {
  "la IA acierta a la primera": { respuestas: [BUENA], textoFijo: FIJO, paso: null },
  "la IA falla y acierta al reintento": { respuestas: ["¿Pudiste ver lo que te envié?", BUENA], textoFijo: FIJO, paso: null },
  "la IA siempre falla: sale el texto agendado": { respuestas: ["¿Pudiste ver lo que te envié?", "¿Pudiste ver lo que te envié?", "¿Pudiste ver lo que te envié?"], textoFijo: FIJO_BUENO, paso: null },
  "paso 3 con texto agendado": { respuestas: [BUENA], textoFijo: FIJO_BUENO, paso: 3 },
  "la IA no contesta": { respuestas: [], textoFijo: FIJO_BUENO, paso: 1 },
};

async function huella() {
  const salida = {};
  for (const [nombre, escenario] of Object.entries(ESCENARIOS)) {
    reiniciarBase();
    ia.pedidos = [];
    ia.respuestas = [...escenario.respuestas];
    redactor.reiniciarTopeDeLaVuelta();
    const resultado = await redactor.redactarSeguimientoQueEscucha({
      conversationId: "conv-1", workspaceId: "ws-1", textoFijo: escenario.textoFijo, paso: escenario.paso, origen: "follow",
    });
    salida[nombre] = { resultado, pedidos: ia.pedidos, transcritos: base.transcritos.map(({ transcritoEn: _hora, ...resto }) => resto) };
  }
  const texto = JSON.stringify(salida);
  return { texto, hash: crypto.createHash("sha256").update(texto).digest("hex") };
}

const archivoDeHuella = path.join(RAIZ, "scripts", "fixtures", "seguimientos-sin-agente.json");
const actual = await huella();
if (process.env.REGENERAR === "1") {
  fs.mkdirSync(path.dirname(archivoDeHuella), { recursive: true });
  fs.writeFileSync(archivoDeHuella, JSON.stringify({ hash: actual.hash, escenarios: Object.keys(ESCENARIOS) }, null, 2) + "\n");
  console.log(`huella: ${actual.hash}`);
  process.exit(0);
}

await prueba("seguimientos de siempre: la IA recibe lo mismo y devuelve lo mismo que antes del agente V2 (5 escenarios)", () => {
  const esperado = JSON.parse(fs.readFileSync(archivoDeHuella, "utf8"));
  assert.deepEqual(esperado.escenarios, Object.keys(ESCENARIOS));
  assert.equal(actual.hash, esperado.hash);
});

await prueba("seguimientos de siempre: la IA nunca recibe la marca [FOTO]", () => {
  assert.ok(!/\[FOTO\]/.test(actual.texto));
});

/* ---------------------------------------------------------------------------------------- Parte 2 */

const llamadas = [];
const espia = (nombre, devuelve) => async (...args) => (llamadas.push(nombre), typeof devuelve === "function" ? devuelve(...args) : devuelve);
const lecturas = [];
let filasDelInterruptor = [];
function prismaDelAgente() {
  return new Proxy({}, {
    get: (_o, modelo) => {
      if (modelo === "then") return undefined;
      return new Proxy({}, {
        get: (_m, operacion) => async (...args) => {
          lecturas.push(`${String(modelo)}.${String(operacion)}`);
          if (modelo === "appSetting" && operacion === "findMany") return filasDelInterruptor;
          throw new Error(`con el agente apagado no se toca ${String(modelo)}.${String(operacion)}`);
        },
      });
    },
  });
}
function cargarEjecutar(prisma) {
  return cargar("src/features/agente-de-seguimiento/servicios/ejecutar.ts", {
    "@/lib/prisma": { prisma },
    "@/lib/evolution": { sendEvolutionImageMessage: espia("evolution.imagen"), sendEvolutionTextMessageWithReconnect: espia("evolution.texto") },
    "@/features/agente-v3/servicios/avisos": { avisarAsesorPorWhatsApp: espia("aviso.asesora", 0) },
    "@/features/seguimientos/services/seguimiento-que-escucha": { redactarSeguimientoDelAgente: espia("redactor.ia", { enviar: false, motivo: "x" }) },
    "@/features/seguimientos/services/follows": { cancelPendingFollowsByContact: espia("follows.cancelar") },
    "@/features/seguimientos/services/apagado": { revisarApagadoDelChat: espia("apagado.chat") },
    "@/lib/anti-bloqueo/servicio": { revisarAntiBloqueo: espia("antibloqueo"), marcarEnvioAutomatico: espia("antibloqueo.marcar") },
    "@/lib/conversation-activity": { recordConversationActivity: espia("actividad") },
    "@/lib/freno-de-automaticos": { revisarFrenoDeAutomatico: espia("freno") },
    "@/lib/historial-etapa": { registrarCambioDeEtapa: espia("historial") },
    "./candidatos": { BUSQUEDA_COMPLETA: {}, buscarCandidatos: espia("candidatos") },
    "./ajustes": { leerTiemposDelAgente: espia("ajustes.tiempos") },
    "./pendientes": { guardarPendientes: espia("pendientes.guardar", 0) },
  });
}

const ejecutar = cargarEjecutar(prismaDelAgente());

// Horas laborales de Bogotá (martes 10:00, 10:05, 10:30) y fuera de horario: ninguna debe hacer nada.
const HORAS = [new Date("2026-12-15T15:00:00Z"), new Date("2026-12-15T15:05:00Z"), new Date("2026-12-15T15:30:00Z"), new Date("2026-12-15T03:00:00Z"), new Date("2026-12-20T17:00:00Z")];
const APAGADOS = {
  "sin ninguna fila": [],
  "filas con 'false'": [{ key: "agente-area:seguimiento:ws-1", value: "false" }],
  "filas vacías o raras": [{ key: "agente-area:seguimiento:ws-1", value: "" }, { key: "agente-area:seguimiento:ws-2", value: "quizas" }, { key: "agente-area:seguimiento:ws-3", value: null }],
};
const SOLO_LA_LISTA = new Set(["candidatos", "pendientes.guardar"]);
for (const [nombre, filas] of Object.entries(APAGADOS)) {
  await prueba(`agente apagado (${nombre}): la vuelta no manda nada, no redacta ni avisa; solo arma "Próximos a escribir"`, async () => {
    for (const hora of HORAS) {
      filasDelInterruptor = filas;
      lecturas.length = 0;
      llamadas.length = 0;
      const resultado = await ejecutar.correrAgenteDeSeguimiento(hora);
      const tocaLista = hora.getUTCMinutes() % 15 === 0 && filas.length > 0;
      const negocios = new Set(filas.map((f) => f.key.slice("agente-area:seguimiento:".length))).size;
      assert.deepEqual(resultado, {
        negocios: 0, programados: 0, enviados: 0, bloqueados: 0, fallidos: 0, respondieron: 0, calientes: 0, perdidos: 0,
        vistasPrevias: tocaLista ? negocios : 0,
      });
      assert.ok(lecturas.every((l) => l === "appSetting.findMany"), `solo lee AppSetting: ${lecturas}`);
      assert.ok(llamadas.every((l) => SOLO_LA_LISTA.has(l)), `ni WhatsApp, ni redactor, ni avisos: ${llamadas}`);
      assert.equal(llamadas.filter((l) => l === "pendientes.guardar").length, tocaLista ? negocios : 0);
      if (!tocaLista) assert.deepEqual(llamadas, [], "fuera de la vuelta de la lista no hace nada");
    }
  });
}

await prueba("el interruptor se lee con la misma clave de siempre y solo 'prendido' enciende (sube apagado)", () => {
  const reglas = cargar("src/features/agente-de-seguimiento/dominio/reglas.ts");
  assert.equal(reglas.claveInterruptor("ws-1"), "agente-area:seguimiento:ws-1");
  for (const valor of [undefined, null, "", "false", "no", "0", "quizas", "apagado"]) assert.equal(reglas.interpretarInterruptor(valor), false, String(valor));
});

/* ---------------------------------------------------------------------------------------- Parte 3 */

await prueba("el cron de follows llama al agente igual que antes (apagado: no hace nada)", () => {
  const codigo = fs.readFileSync(path.join(RAIZ, "src/app/api/cron/follows/route.ts"), "utf8");
  // La llamada sigue siendo la misma (con su candado) y envuelta en try/catch (best-effort).
  assert.match(codigo, /await conCandado\("agente-de-seguimiento", correrAgenteDeSeguimiento\)/);
});

await prueba("apagado, el reloj de follows cancela lo que el agente dejó programado, antes de cualquier envío", () => {
  const codigo = fs.readFileSync(path.join(RAIZ, "src/features/seguimientos/services/follows.ts"), "utf8").replace(/\r\n/g, "\n");
  const desde = codigo.indexOf("async function executeFollowRecord");
  const freno = codigo.indexOf("if (esFollowDelAgente(follow.name) && !(await agenteDeSeguimientoActivo(follow.workspaceId)))", desde);
  assert.ok(desde > 0 && freno > desde, "falta el freno del agente apagado en executeFollowRecord");
  assert.match(codigo.slice(freno, freno + 300), /cancelarFollowFrenado\(follow, "agente_de_seguimiento_apagado"\)/);
  const previo = codigo.slice(desde, freno);
  assert.ok(!/sendEvolution|enviarPorRuta|finalizeFollowExecution\([^)]*EXECUTED/.test(previo.split('if (clase === "orden")')[0]), "nada se envía antes del freno");
});

console.log(`\n${pruebas} pruebas ok`);

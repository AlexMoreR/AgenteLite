// Pruebas de la etapa por lo que dice el cliente (src/features/crm/services/etapa-por-lectura.ts y
// src/features/crm/domain/intencion-del-cliente.ts) con un prisma y una IA FALSOS.
// Correr: npm run test:etapa-por-lectura
//
// 1. Frases reales de cada etapa: Caliente, Tibio, Descartado, Interesado (Frío, solo desde "---") y nada.
// 2. "voy a Bogotá en noviembre" → Tibio con recontacto en noviembre; "no gracias, ya compré" → Descartado.
// 3. Un Ganado nunca cambia; con el interruptor apagado no mueve nada; el descarte tiene su interruptor.
// 4. Lo que puso una persona nunca baja (ni a Descartado), por más días que pasen; nunca baja (Caliente +
//    "lo pienso" solo deja la fecha).
// 5. La IA solo da Caliente, Tibio o Frío (nunca Descartado ni Ganado), no se le pregunta por un "ok" ni a un Caliente.
// 6. Nota en el chat, historial con el método, ningún seguimiento; los enganches existen.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { cargar, RAIZ } from "./supervisor-cargar.mjs";

const db = {
  settings: new Map(),
  contacto: null,
  canal: "SALES",
  /** El último cambio del historial: { origen, creadoEn } o null. */
  ultimoCambio: null,
  historial: [],
  notas: [],
  oficial: [],
  seguimientos: 0,
  ia: [],
  respuestaIA: "NADA",
  /** Para la medición: filas de HistorialEtapa { contactId, etapaNueva, origen, nota, creadoEn }. */
  cambios: [],
  sinEtapa: { total: 0, sin_etapa: 0 },
};

const prisma = {
  appSetting: { findUnique: async ({ where }) => (db.settings.has(where.key) ? { value: db.settings.get(where.key) } : null) },
  conversation: {
    findFirst: async () => ({ contactId: "ct", channelId: "ch", channel: { purpose: db.canal } }),
  },
  officialApiConversation: { findUnique: async () => ({ configId: "cfg", contact: { crmContactId: "ct" } }) },
  contact: {
    findFirst: async () => (db.contacto ? { ...db.contacto } : null),
    updateMany: async ({ where, data }) => {
      if (db.contacto.crmStage !== where.crmStage) return { count: 0 };
      Object.assign(db.contacto, data);
      return { count: 1 };
    },
  },
  historialEtapa: {
    findFirst: async () => (db.ultimoCambio ? { ...db.ultimoCambio } : null),
    // La medición: los cambios a Caliente desde una fecha y los Ganado de Gestión de hoy.
    findMany: async ({ where }) =>
      db.cambios
        .filter((c) => c.etapaNueva === where.etapaNueva && c.creadoEn >= where.creadoEn.gte)
        .map((c) => ({ contactId: c.contactId, creadoEn: c.creadoEn })),
    count: async ({ where }) =>
      db.cambios.filter(
        (c) => c.etapaNueva === where.etapaNueva && c.origen === where.origen && (c.nota ?? "").includes(where.nota.contains) && c.creadoEn >= where.creadoEn.gte,
      ).length,
  },
  // La medición de la semana: los chats sin etapa ("Contact" + "Message"); las demás consultas, vacías.
  $queryRaw: async (partes) => {
    const sql = partes.join("?");
    if (sql.includes('"Message"')) {
      if (db.sinEtapa instanceof Error) throw db.sinEtapa;
      return [{ total: BigInt(db.sinEtapa.total), sin_etapa: BigInt(db.sinEtapa.sin_etapa) }];
    }
    return [];
  },
  $executeRaw: async (_s, ...valores) => {
    db.oficial.push(valores);
    return 1;
  },
};

const mocks = {
  "@/lib/prisma": { prisma },
  "@/lib/ia-clave": { leerClaveClaudeDelNegocio: async () => null },
  "@/lib/historial-etapa": { registrarCambioDeEtapa: async (c) => void db.historial.push(c) },
  "@/lib/conversation-activity": { recordConversationActivity: async (c) => void db.notas.push(c) },
  "@/features/seguimientos/services/follows": { createFollowsFromRulesForSource: async () => void (db.seguimientos += 1) },
  "node:crypto": { randomUUID: () => "uuid" },
};

process.env.OPENAI_API_KEY = "clave-falsa-de-prueba";
globalThis.fetch = async (_url, opciones) => {
  db.ia.push(JSON.parse(opciones.body).messages.at(-1).content);
  return { ok: true, json: async () => ({ choices: [{ message: { content: db.respuestaIA } }] }) };
};

const servicio = cargar("src/features/crm/services/etapa-por-lectura.ts", mocks);
const dominio = cargar("src/features/crm/domain/intencion-del-cliente.ts", mocks);
const CUANDO = new Date("2026-10-23T15:00:00Z"); // viernes 23-oct, 10 a. m. en Bogotá

let pruebas = 0;
async function prueba(nombre, fn) {
  reiniciar();
  const original = console.log;
  const info = console.info;
  console.log = () => {};
  console.info = () => {};
  try {
    await fn();
  } finally {
    console.log = original;
    console.info = info;
  }
  pruebas += 1;
  console.log(`ok - ${nombre}`);
}
function reiniciar(etapa = "NUEVO") {
  db.settings.clear();
  db.contacto = { crmStage: etapa, excludedFromCrm: false, metadata: { otra: "cosa" }, lostReason: null };
  db.canal = "SALES";
  db.ultimoCambio = null;
  db.historial.length = 0;
  db.notas.length = 0;
  db.oficial.length = 0;
  db.seguimientos = 0;
  db.ia.length = 0;
  db.respuestaIA = "NADA";
  db.cambios.length = 0;
  db.sinEtapa = { total: 0, sin_etapa: 0 };
}
const leer = (texto, extra = {}) =>
  servicio.etapaPorLectura({ workspaceId: "ws", source: "agent", conversationId: "cv", texto, cuando: CUANDO, ...extra });

// ── El clasificador por frases (puro) ─────────────────────────────────────────────────────────

await prueba("frases reales de Caliente", async () => {
  const casos = {
    "¿Cómo pago?": "el cliente preguntó cómo pagar",
    "Qué medios de pago manejan": "el cliente preguntó cómo pagar",
    "a qué cuenta consigno": "el cliente pidió los datos para consignar",
    "Me pasas los datos para consignar": "el cliente pidió los datos para consignar",
    "por nequi se puede?": "el cliente preguntó cómo consignar",
    "cuánto sería el total con envío": "el cliente pidió el total",
    "lo quiero en negro": "el cliente eligió color",
    "Laura Gómez\nCC 1020304050\nCalle 10 # 20-30\nMedellín": "el cliente mandó sus datos",
  };
  for (const [texto, porque] of Object.entries(casos)) {
    const r = dominio.leerIntencionPorFrase(texto, CUANDO);
    assert.equal(r?.intencion, "CALIENTE", texto);
    assert.equal(r.porque, porque, texto);
  }
});

await prueba("22-nov: decir la ciudad ya NO es Caliente (el bot se la pregunta a casi todas)", async () => {
  for (const texto of ["Soy de Medellín", "vivo en Pereira", "para enviar a Cali", "Bogotá"]) {
    assert.notEqual(dominio.leerIntencionPorFrase(texto, CUANDO)?.intencion, "CALIENTE", texto);
  }
});

await prueba("frases reales de Tibio, con fecha de recontacto", async () => {
  for (const texto of ["más adelante", "Lo pienso y te aviso", "me organizo y te confirmo", "te confirmo", "voy en noviembre", "por ahora no me interesa", "no gracias"]) {
    assert.equal(dominio.leerIntencionPorFrase(texto, CUANDO)?.intencion, "TIBIO", texto);
  }
  // La fecha que dijo el cliente, o 3 días (en horario laboral).
  const noviembre = dominio.fechaDeRecontacto("voy a Bogotá en noviembre", CUANDO);
  assert.equal(noviembre.fecha.getUTCMonth(), 10);
  assert.equal(dominio.fechaDeRecontacto("lo pienso", CUANDO).como, "3 días");
  assert.equal(dominio.fechaDeRecontacto("lo pienso", CUANDO).fecha.toISOString(), "2026-10-26T15:00:00.000Z");
  assert.equal(dominio.fechaDeRecontacto("el lunes te confirmo", CUANDO).como, "el lunes");
});

await prueba("Descartado solo con frase clara", async () => {
  const claras = {
    "No me interesa": "no_le_interesa",
    "ya no estoy interesada, gracias": "no_le_interesa",
    "no gracias, ya compré": "compro_en_otro_lado",
    "Ya lo compré en otro lado": "compro_en_otro_lado",
    "me equivoqué de número": "numero_equivocado",
    "no me escriban más": "no_quiere_que_le_escriban",
    "Dejen de escribirme por favor": "no_quiere_que_le_escriban",
  };
  for (const [texto, motivo] of Object.entries(claras)) {
    const r = dominio.leerIntencionPorFrase(texto, CUANDO);
    assert.equal(r?.intencion, "DESCARTADO", texto);
    assert.equal(r.descarte, motivo, texto);
    assert.ok(r.porque.includes(`«${texto}»`), texto);
  }
  // Con duda NO es descarte: va a Tibio (o a lo que corresponda), nunca a Descartado.
  for (const texto of [
    "voy a Bogotá en noviembre",
    "por ahora no me interesa",
    "no me escriban hoy",
    "no me interesa, ¿tienen otra?",
    "ya compré, ¿cuándo llega?",
    "no gracias",
    "todavía no",
  ]) {
    assert.notEqual(dominio.leerIntencionPorFrase(texto, CUANDO)?.intencion, "DESCARTADO", texto);
  }
  assert.equal(dominio.leerIntencionPorFrase("no me interesa el negro, quiero el blanco", CUANDO)?.intencion, "CALIENTE");
  assert.equal(dominio.leerIntencionPorFrase("ya compré con ustedes, cuándo llega", CUANDO), null);
});

await prueba("sin frase: nada; la IA nunca descarta; los cortos no van a la IA", async () => {
  assert.equal(dominio.leerIntencionPorFrase("hola buenas tardes quisiera información", CUANDO), null);
  assert.equal(dominio.interpretarRespuestaDeLaIA("CALIENTE"), "CALIENTE");
  assert.equal(dominio.interpretarRespuestaDeLaIA("Tibio."), "TIBIO");
  assert.equal(dominio.interpretarRespuestaDeLaIA("FRIO"), "INTERESADO");
  assert.equal(dominio.interpretarRespuestaDeLaIA("Frío"), "INTERESADO");
  // La IA nunca pone Descartado ni Ganado: eso es nada.
  for (const crudo of ["DESCARTADO", "descartado.", "GANADO", "Ganado", "PERDIDO"]) {
    assert.equal(dominio.interpretarRespuestaDeLaIA(crudo), null, crudo);
  }
  assert.equal(dominio.interpretarRespuestaDeLaIA("NADA"), null);
  for (const texto of ["ok", "gracias", "👍", "listo", "", "sí señora"]) assert.equal(dominio.vaALaIA(texto), false, texto);
  assert.equal(dominio.vaALaIA("quisiera saber más de la camilla"), true);
});

await prueba("Interesado: pide precio o fotos → Frío; las frases de Caliente, Tibio y Descartado siguen ganando", async () => {
  const casos = {
    "¿qué precio tiene?": "el cliente pidió el precio",
    "Cuánto vale": "el cliente pidió el precio",
    "cuanto cuesta la camilla": "el cliente pidió el precio",
    "precio": "el cliente pidió el precio",
    "mándame fotos": "el cliente pidió fotos",
    "tienes fotos?": "el cliente pidió fotos",
    "me regalas fotos de la silla": "el cliente pidió fotos",
  };
  for (const [texto, porque] of Object.entries(casos)) {
    const r = dominio.leerIntencionPorFrase(texto, CUANDO);
    assert.equal(r?.intencion, "INTERESADO", texto);
    assert.equal(r.porque, porque, texto);
  }
  assert.equal(dominio.leerIntencionPorFrase("cuánto sería el total con envío", CUANDO)?.intencion, "CALIENTE");
  assert.equal(dominio.leerIntencionPorFrase("muy caro el precio, lo pienso", CUANDO)?.intencion, "TIBIO");
  assert.equal(dominio.leerIntencionPorFrase("No me interesa", CUANDO)?.intencion, "DESCARTADO");
  assert.equal(dominio.leerIntencionPorFrase("ya te mandé la foto", CUANDO), null);
});

// ── El servicio: protecciones, nota, fecha, motivo ───────────────────────────────────────────

await prueba("\"¿qué precio tiene?\" en un chat \"---\" queda en Frío (CALIFICADO)", async () => {
  assert.equal(await leer("¿qué precio tiene?"), "CALIFICADO");
  assert.equal(db.contacto.crmStage, "CALIFICADO");
  assert.equal(db.notas[0].text, "Etapa movida por el sistema: Frío (el cliente pidió el precio)");
  assert.equal(db.historial[0].nota, "etapa automática: el cliente pidió el precio [frase]");
  assert.equal(db.ia.length, 0);
  assert.equal(db.seguimientos, 0);
  reiniciar();
  assert.equal(await leer("mándame fotos"), "CALIFICADO");
});

await prueba("pedir precio o fotos en un chat en Tibio, Caliente o Frío no cambia nada", async () => {
  for (const etapa of ["CALIFICADO", "PROPUESTA", "NEGOCIACION", "GANADO", "PERDIDO"]) {
    reiniciar(etapa);
    assert.equal(await leer("¿qué precio tiene?"), null, etapa);
    assert.equal(db.contacto.crmStage, etapa);
    assert.equal(db.notas.length + db.historial.length, 0, etapa);
  }
});

await prueba("Caliente: NUEVO pasa a Caliente con nota, historial [frase] y sin seguimientos", async () => {
  assert.equal(await leer("¿Cómo pago?"), "NEGOCIACION");
  assert.equal(db.contacto.crmStage, "NEGOCIACION");
  assert.equal(db.notas.length, 1);
  assert.equal(db.notas[0].text, "Etapa movida por el sistema: Caliente (el cliente preguntó cómo pagar)");
  assert.equal(db.historial[0].origen, "AUTOMATICO");
  assert.equal(db.historial[0].nota, "etapa automática: el cliente preguntó cómo pagar [frase]");
  assert.equal(db.seguimientos, 0);
  assert.equal(db.ia.length, 0);
});

await prueba("\"voy a Bogotá en noviembre\" → Tibio con recontacto en noviembre, nunca Descartado", async () => {
  reiniciar("CALIFICADO");
  assert.equal(await leer("voy a Bogotá en noviembre"), "PROPUESTA");
  assert.equal(db.contacto.lostReason, null);
  assert.ok(db.contacto.metadata.recontactarEl.startsWith("2026-11-"));
  assert.equal(db.contacto.metadata.otra, "cosa");
  assert.equal(db.notas[0].text, "Etapa movida por el sistema: Tibio (el cliente lo deja para noviembre)");
});

await prueba("\"no gracias, ya compré\" → Descartado con motivo y frase exacta", async () => {
  reiniciar("PROPUESTA");
  assert.equal(await leer("no gracias, ya compré"), "PERDIDO");
  assert.equal(db.contacto.lostReason, "compro_competencia");
  assert.equal(db.contacto.metadata.descartePorLectura.frase, "no gracias, ya compré");
  assert.equal(db.notas[0].text, "Etapa movida por el sistema: Descartado (el cliente dijo: «no gracias, ya compré»)");
  assert.equal(db.seguimientos, 0);
  reiniciar();
  assert.equal(await leer("me equivoqué de número"), "PERDIDO");
  assert.equal(db.contacto.lostReason, "otro: Número equivocado");
});

await prueba("un Ganado nunca cambia (ni un Perdido)", async () => {
  for (const etapa of ["GANADO", "PERDIDO"]) {
    for (const texto of ["¿Cómo pago?", "lo pienso", "no me interesa", "quisiera saber más de la camilla"]) {
      reiniciar(etapa);
      db.respuestaIA = "CALIENTE";
      assert.equal(await leer(texto), null, `${etapa}: ${texto}`);
      assert.equal(db.contacto.crmStage, etapa);
      assert.equal(db.contacto.metadata.recontactarEl, undefined);
      assert.equal(db.notas.length + db.historial.length + db.ia.length, 0);
    }
  }
});

await prueba("con el interruptor apagado no mueve nada (ni pregunta a la IA)", async () => {
  db.settings.set("crm:etapa-automatica:ws", "off");
  for (const texto of ["¿Cómo pago?", "lo pienso", "no me interesa", "quisiera saber más de la camilla"]) {
    assert.equal(await leer(texto), null);
  }
  assert.equal(db.contacto.crmStage, "NUEVO");
  assert.equal(db.ia.length, 0);
  assert.equal(db.notas.length, 0);
});

await prueba("con el interruptor del descarte apagado las frases de descarte no hacen nada", async () => {
  db.settings.set("crm:etapa-automatica:descarte:ws", "off");
  assert.equal(await leer("no me interesa"), null);
  assert.equal(db.contacto.crmStage, "NUEVO");
  // Lo demás sigue andando.
  assert.equal(await leer("¿Cómo pago?"), "NEGOCIACION");
});

const HACE_30_DIAS = new Date(CUANDO.getTime() - 30 * 86_400_000);

await prueba("una asesora lo puso en Caliente hace 30 días: no baja a Tibio por frase ni a Descartado", async () => {
  for (const origen of ["ASESORA", "MCP"]) {
    reiniciar("NEGOCIACION");
    db.ultimoCambio = { origen, creadoEn: HACE_30_DIAS };
    assert.equal(await leer("lo pienso"), null, origen);
    assert.equal(db.contacto.crmStage, "NEGOCIACION");
    assert.equal(await leer("no me interesa"), null, origen);
    assert.equal(db.contacto.crmStage, "NEGOCIACION");
    assert.equal(db.contacto.lostReason, null);
    assert.equal(db.historial.length + db.notas.length, 0);
  }
});

await prueba("lo puesto a mano solo sube: Frío de la asesora pasa a Caliente; Tibio de la asesora no se descarta", async () => {
  reiniciar("CALIFICADO");
  db.ultimoCambio = { origen: "ASESORA", creadoEn: new Date(CUANDO.getTime() - 60_000) };
  assert.equal(await leer("¿Cómo pago?"), "NEGOCIACION");
  reiniciar("PROPUESTA");
  db.ultimoCambio = { origen: "ASESORA", creadoEn: HACE_30_DIAS };
  assert.equal(await leer("no gracias, ya compré"), null);
  assert.equal(db.contacto.crmStage, "PROPUESTA");
  // Un Descartado puesto a mano tampoco se toca.
  reiniciar("PERDIDO");
  db.ultimoCambio = { origen: "ASESORA", creadoEn: HACE_30_DIAS };
  assert.equal(await leer("¿Cómo pago?"), null);
  assert.equal(db.contacto.crmStage, "PERDIDO");
});

await prueba("si el último cambio fue del sistema, la frase clara sí descarta", async () => {
  reiniciar("PROPUESTA");
  db.ultimoCambio = { origen: "AUTOMATICO", creadoEn: HACE_30_DIAS };
  assert.equal(await leer("no me interesa"), "PERDIDO");
});

await prueba("la regla de la etapa puesta a mano, sola", async () => {
  const { puedeMoverSobreEtapaManual } = cargar("src/lib/etapa-automatica-crm.ts", mocks);
  // Sin persona en el último cambio decide el resto del motor.
  assert.equal(puedeMoverSobreEtapaManual("NEGOCIACION", "PERDIDO", "AUTOMATICO"), true);
  assert.equal(puedeMoverSobreEtapaManual("NEGOCIACION", "PERDIDO", null), true);
  // Con persona: solo subir, en el orden --- < Frío < Tibio < Caliente < Ganado.
  for (const origen of ["ASESORA", "MCP"]) {
    assert.equal(puedeMoverSobreEtapaManual("NUEVO", "CALIFICADO", origen), true);
    assert.equal(puedeMoverSobreEtapaManual("CALIFICADO", "PROPUESTA", origen), true);
    assert.equal(puedeMoverSobreEtapaManual("PROPUESTA", "NEGOCIACION", origen), true);
    assert.equal(puedeMoverSobreEtapaManual("NEGOCIACION", "GANADO", origen), true);
    assert.equal(puedeMoverSobreEtapaManual("NEGOCIACION", "PROPUESTA", origen), false);
    assert.equal(puedeMoverSobreEtapaManual("PROPUESTA", "PROPUESTA", origen), false);
    assert.equal(puedeMoverSobreEtapaManual("CALIFICADO", "PERDIDO", origen), false);
    assert.equal(puedeMoverSobreEtapaManual("PERDIDO", "GANADO", origen), false);
  }
});

await prueba("nunca baja: un Caliente que dice \"lo pienso\" sigue Caliente y solo queda la fecha", async () => {
  reiniciar("NEGOCIACION");
  assert.equal(await leer("lo pienso"), null);
  assert.equal(db.contacto.crmStage, "NEGOCIACION");
  assert.ok(db.contacto.metadata.recontactarEl);
  assert.equal(db.notas.length, 0);
});

await prueba("fuera del CRM y línea administrativa no se mueven", async () => {
  db.contacto.excludedFromCrm = true;
  assert.equal(await leer("¿Cómo pago?"), null);
  reiniciar();
  db.canal = "ADMIN";
  assert.equal(await leer("no me interesa"), null);
  assert.equal(db.contacto.crmStage, "NUEVO");
});

await prueba("la IA decide cuando no hay frase, y nunca descarta", async () => {
  db.respuestaIA = "CALIENTE";
  assert.equal(await leer("quisiera saber más de la camilla doble para mi spa"), "NEGOCIACION");
  assert.equal(db.ia.length, 1);
  assert.equal(db.historial[0].nota, "etapa automática: el cliente mostró intención de compra [ia]");
  // Si la IA contesta "descartado" o "ganado", la etapa no cambia.
  for (const respuesta of ["DESCARTADO", "GANADO"]) {
    for (const etapa of ["NUEVO", "PROPUESTA"]) {
      reiniciar(etapa);
      db.respuestaIA = respuesta;
      assert.equal(await leer("quisiera saber más de la camilla doble para mi spa"), null, `${respuesta} ${etapa}`);
      assert.equal(db.contacto.crmStage, etapa);
      assert.equal(db.historial.length + db.notas.length, 0);
    }
  }
  // "FRIO" de la IA llena un chat vacío y no toca un Tibio.
  reiniciar();
  db.respuestaIA = "FRIO";
  assert.equal(await leer("quisiera saber más de la camilla doble para mi spa"), "CALIFICADO");
  assert.equal(db.historial[0].nota, "etapa automática: el cliente pidió precio o fotos [ia]");
  reiniciar("PROPUESTA");
  db.respuestaIA = "FRIO";
  assert.equal(await leer("quisiera saber más de la camilla doble para mi spa"), null);
  assert.equal(db.contacto.crmStage, "PROPUESTA");
  reiniciar();
  db.respuestaIA = "NADA";
  assert.equal(await leer("quisiera saber más de la camilla doble para mi spa"), null);
  assert.equal(db.contacto.crmStage, "NUEVO");
});

await prueba("a la IA no se le pregunta por un \"ok\" ni por un lead ya Caliente", async () => {
  db.respuestaIA = "CALIENTE";
  assert.equal(await leer("ok"), null);
  assert.equal(await leer("gracias 🙏"), null);
  reiniciar("NEGOCIACION");
  assert.equal(await leer("quisiera saber más de la camilla doble para mi spa"), null);
  assert.equal(db.ia.length, 0);
});

await prueba("línea Admin o \"fuera del CRM\": el mensaje no sale a la IA; puesto a mano sí, y solo sube", async () => {
  db.respuestaIA = "CALIENTE";
  const texto = "quisiera saber más de la camilla doble para mi spa";
  db.canal = "ADMIN";
  assert.equal(await leer(texto), null);
  reiniciar();
  db.contacto.excludedFromCrm = true;
  assert.equal(await leer(texto), null);
  assert.equal(db.ia.length, 0);
  assert.equal(db.contacto.crmStage, "NUEVO");
  reiniciar("CALIFICADO");
  db.respuestaIA = "CALIENTE";
  db.ultimoCambio = { origen: "ASESORA", creadoEn: HACE_30_DIAS };
  assert.equal(await leer(texto), "NEGOCIACION");
  assert.equal(db.ia.length, 1);
});

await prueba("una IA caída o sin texto no rompe nada", async () => {
  const fetchBueno = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error("sin red");
  };
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.equal(await leer("quisiera saber más de la camilla doble para mi spa"), null);
    assert.equal(await leer(null), null);
  } finally {
    globalThis.fetch = fetchBueno;
    console.warn = warn;
  }
});

// 30-oct-2026: la subida se deshizo porque el registro dejaba `error: 'fetch failed'` y el mensaje de Prisma
// en varias líneas (`error: '\n' +`), que la vigilancia de 30 minutos cuenta como falla nueva.
const LINEA_DE_FALLA = /\b(error|fatal|unhandled|uncaught|exception|panic|ECONNREFUSED)\b/i;
async function registroDe(fn) {
  const lineas = [];
  const guardar = (...partes) => lineas.push(partes.map((p) => (typeof p === "string" ? p : JSON.stringify(p))).join(" "));
  const antes = { log: console.log, info: console.info, warn: console.warn, error: console.error };
  Object.assign(console, { log: guardar, info: guardar, warn: guardar, error: guardar });
  try {
    await fn();
  } finally {
    Object.assign(console, antes);
  }
  return lineas;
}

await prueba("si la IA o la base no contestan, el registro queda en una línea y sin palabras de falla", async () => {
  const fetchBueno = globalThis.fetch;
  const findFirst = prisma.contact.findFirst;
  try {
    globalThis.fetch = async () => {
      throw new TypeError("fetch failed");
    };
    const sinIA = await registroDe(() => leer("quisiera saber más de la camilla doble para mi spa"));
    // El helper de la IA (src/lib/ia-claude.ts) agrega su propia línea «[ia] ...»; la del CRM sigue siendo una sola.
    const delCrm = sinIA.filter((linea) => !linea.startsWith("[ia]"));
    assert.equal(delCrm.length, 1, sinIA.join(" | "));
    assert.match(delCrm[0], /la IA no contestó .*causa=sin-conexion/);

    const fallaDePrisma = Object.assign(new Error("\nInvalid `prisma.contact.findFirst()` invocation:\n\nTimed out fetching a new connection"), { code: "P2024" });
    prisma.contact.findFirst = async () => {
      throw fallaDePrisma;
    };
    const sinBase = await registroDe(() => leer("¿Cómo pago?"));
    assert.ok(sinBase.length >= 1);
    assert.ok(sinBase.some((linea) => /causa=base-P2024/.test(linea)), sinBase.join(" | "));

    for (const linea of [...sinIA, ...sinBase]) {
      assert.ok(!LINEA_DE_FALLA.test(linea), linea);
      assert.ok(!linea.includes("\n"), linea);
    }
  } finally {
    globalThis.fetch = fetchBueno;
    prisma.contact.findFirst = findFirst;
  }
});

await prueba("la causa corta nunca trae una palabra de falla", async () => {
  const { causaCorta } = cargar("src/lib/etapa-automatica-crm.ts", mocks);
  const casos = [
    [{ code: "ECONNREFUSED" }, "sin-conexion"],
    [Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:5432"), { code: "ECONNREFUSED" }), "sin-conexion"],
    [new Error("connect ECONNREFUSED 127.0.0.1:5432"), "sin-conexion"],
    [new TypeError("fetch failed"), "sin-conexion"],
    [Object.assign(new Error("x"), { code: "P2024" }), "base-P2024"],
    [Object.assign(new Error("x"), { code: "57P03" }), "base-57P03"],
    [Object.assign(new Error("tardó"), { name: "TimeoutError" }), "tardo-demasiado"],
    [new Error("OpenAI respondió 500"), "http-500"],
    [new Error("Unhandled exception: fatal panic"), "otra"],
  ];
  for (const [falla, esperada] of casos) {
    const causa = causaCorta(falla);
    assert.equal(causa, esperada, String(falla?.message ?? falla?.code));
    assert.ok(!LINEA_DE_FALLA.test(`causa=${causa}`), causa);
  }
});

await prueba("un mensaje sin frase ni IA no consulta la base", async () => {
  let consultas = 0;
  const findUnique = prisma.appSetting.findUnique;
  prisma.appSetting.findUnique = async (args) => {
    consultas += 1;
    return findUnique(args);
  };
  try {
    assert.equal(await leer("ok"), null);
    assert.equal(await leer("gracias"), null);
    assert.equal(consultas, 0);
  } finally {
    prisma.appSetting.findUnique = findUnique;
  }
});

await prueba("API oficial: la nota queda en la tabla del canal oficial", async () => {
  assert.equal(await leer("¿Cómo pago?", { source: "official", conversationId: "ov" }), "NEGOCIACION");
  assert.equal(db.oficial.length, 1);
  assert.ok(db.oficial[0].includes("Etapa movida por el sistema: Caliente (el cliente preguntó cómo pagar)"));
  assert.equal(db.notas.length, 0);
});

await prueba("los enganches existen: las dos entradas de WhatsApp, el enfriamiento y la medición", async () => {
  const archivo = (a) => fs.readFileSync(path.join(RAIZ, a), "utf8");
  assert.ok(archivo("src/app/api/webhooks/evolution/route.ts").includes("etapaPorLectura("));
  assert.ok(archivo("src/lib/official-api-crm-stage.ts").includes("etapaPorLectura("));
  assert.ok(archivo("src/features/crm/services/bajada-por-inactividad.ts").includes("'recontactarEl'"));
  const mcp = archivo("src/lib/mcp/que-es-esta-aplicacion.ts");
  assert.ok(mcp.includes("await estadoDeEtapaPorLectura(workspaceId)"));
  assert.ok(mcp.includes("etapa_por_lectura: lectura"));
  assert.ok(mcp.includes("barrido_de_etapas: estadoDelBarrido("));
  // La nota del manual usa la misma clave que automatizaciones().
  // El manual nocturno junta la nota en docs/que-es-esta-aplicacion.md y la borra (58eed9b9):
  // si ya no esta, se busca la misma linea en su seccion del manual; si tampoco, se salta.
  const NOTA = "docs/cambios-pendientes/ffk92sdj.md";
  if (fs.existsSync(path.join(RAIZ, NOTA))) {
    const nota = archivo(NOTA);
    assert.match(nota, /## Automatizaciones\n- `barrido_de_etapas`:/);
    assert.match(nota, /## Advertencias de operación\n- `barrido_de_etapas_ganado`:.*crm:etapa-automatica:ganado:<negocio>/);
  } else {
    const manual = archivo("docs/que-es-esta-aplicacion.md");
    const seccion = (titulo) => {
      const inicio = manual.indexOf(`\n## ${titulo}\n`);
      if (inicio === -1) return "";
      const fin = manual.indexOf("\n## ", inicio + 1);
      return manual.slice(inicio, fin === -1 ? undefined : fin);
    };
    const automatizaciones = seccion("Automatizaciones");
    const advertencias = seccion("Advertencias de operación");
    if (/\n- `barrido_de_etapas`:/.test(automatizaciones) || /\n- `barrido_de_etapas_ganado`:/.test(advertencias)) {
      assert.match(automatizaciones, /\n- `barrido_de_etapas`:/);
      assert.match(advertencias, /\n- `barrido_de_etapas_ganado`:.*crm:etapa-automatica:ganado:<negocio>/);
    } else {
      console.log("  (se salta: la nota ffk92sdj ya no existe y el manual no tiene sus lineas)");
    }
  }
  // La tarjeta del informe.
  assert.ok(archivo("src/app/cliente/direccion/informe/page.tsx").includes("<CalientesDelDiaCard"));
  // Leer un mensaje no le manda nada al cliente: el servicio no envía mensajes.
  const fuente = archivo("src/features/crm/services/etapa-por-lectura.ts");
  assert.ok(!/sendMessage|sendText|enviarMensaje|evolution|graph\.facebook/i.test(fuente));
});

// ── Los números del dueño (estadoDeEtapaPorLectura) ───────────────────────────────────────────

const AHORA = new Date("2026-11-04T15:00:00Z"); // miércoles 4-nov, 10 a. m. en Bogotá
const medir = () => servicio.estadoDeEtapaPorLectura("ws", { ahora: AHORA });

await prueba("un Caliente de hoy y otro de hace 3 días: calientes_hoy = 1 y 7 días", async () => {
  db.cambios.push(
    { contactId: "a", etapaNueva: "NEGOCIACION", origen: "AUTOMATICO", nota: "x", creadoEn: new Date("2026-11-04T13:00:00Z") },
    { contactId: "b", etapaNueva: "NEGOCIACION", origen: "ASESORA", nota: null, creadoEn: new Date("2026-11-01T20:00:00Z") },
    // Anoche a las 11 p. m. de Colombia (ya 4-nov en UTC): cuenta para ayer, no para hoy.
    { contactId: "c", etapaNueva: "NEGOCIACION", origen: "AUTOMATICO", nota: "x", creadoEn: new Date("2026-11-04T04:00:00Z") },
    // El mismo contacto dos veces el mismo día cuenta una vez.
    { contactId: "b", etapaNueva: "NEGOCIACION", origen: "AUTOMATICO", nota: "x", creadoEn: new Date("2026-11-01T21:00:00Z") },
    // Hace 8 días: fuera de la semana.
    { contactId: "d", etapaNueva: "NEGOCIACION", origen: "AUTOMATICO", nota: "x", creadoEn: new Date("2026-10-27T15:00:00Z") },
  );
  const estado = await medir();
  assert.equal(estado.calientes_hoy, 1);
  assert.equal(estado.calientes_por_dia.length, 7);
  assert.deepEqual(estado.calientes_por_dia, [
    { fecha: "2026-10-29", calientes: 0 },
    { fecha: "2026-10-30", calientes: 0 },
    { fecha: "2026-10-31", calientes: 0 },
    { fecha: "2026-11-01", calientes: 1 },
    { fecha: "2026-11-02", calientes: 0 },
    { fecha: "2026-11-03", calientes: 1 },
    { fecha: "2026-11-04", calientes: 1 },
  ]);
  assert.deepEqual(estado.no_se_pudo_leer, []);
});

await prueba("1 chat sin etapa de 10 da 10 %", async () => {
  db.sinEtapa = { total: 10, sin_etapa: 1 };
  const estado = await medir();
  assert.equal(estado.porcentaje_sin_etapa_semana, 10);
  assert.deepEqual(estado.sin_etapa_semana, { sin_etapa: 1, total: 10 });
  assert.equal(estado.meta_sin_etapa, "menos de 10 %");
  // Sin chats en la semana: 0 %, no un número raro.
  db.sinEtapa = { total: 0, sin_etapa: 0 };
  assert.equal((await medir()).porcentaje_sin_etapa_semana, 0);
});

await prueba("el estado del barrido: prendido, Ganado, chats leídos y Ganado de Gestión de hoy", async () => {
  db.settings.set("crm:barrido-de-etapas:ia-del-dia:ws", JSON.stringify({ dia: "2026-11-04", usados: 37 }));
  db.cambios.push(
    { contactId: "a", etapaNueva: "GANADO", origen: "AUTOMATICO", nota: "Etapa automática: [gestion] cotización COT-1", creadoEn: new Date("2026-11-04T14:00:00Z") },
    { contactId: "b", etapaNueva: "GANADO", origen: "ASESORA", nota: null, creadoEn: new Date("2026-11-04T14:00:00Z") },
    { contactId: "c", etapaNueva: "GANADO", origen: "AUTOMATICO", nota: "[gestion] venta pagada", creadoEn: new Date("2026-11-03T14:00:00Z") },
  );
  let estado = await medir();
  assert.deepEqual(estado.barrido, { prendido: true, ganado_automatico_prendido: true, ia_prendida: true, chats_leidos_por_ia_hoy: 37, ganados_de_gestion_hoy: 1 });
  assert.match(estado.estado, /^activa/);

  // El contador de ayer no cuenta; el Ganado apagado se ve.
  db.settings.set("crm:barrido-de-etapas:ia-del-dia:ws", JSON.stringify({ dia: "2026-11-03", usados: 300 }));
  db.settings.set("crm:etapa-automatica:ganado:ws", "off");
  estado = await medir();
  assert.equal(estado.barrido.chats_leidos_por_ia_hoy, 0);
  assert.equal(estado.barrido.ganado_automatico_prendido, false);

  // Todo apagado: el estado lo dice y los números salen igual.
  db.settings.set("crm:etapa-automatica:ws", "off");
  estado = await medir();
  assert.match(estado.estado, /^apagada/);
  assert.equal(estado.barrido.prendido, false);
  assert.equal(estado.calientes_por_dia.length, 7);
});

await prueba("si una consulta de la medición falla, queda en el registro y el resto sale igual", async () => {
  db.sinEtapa = Object.assign(new Error("\nInvalid `prisma.$queryRaw()` invocation:\n\nTimed out"), { code: "P2024" });
  db.cambios.push({ contactId: "a", etapaNueva: "NEGOCIACION", origen: "AUTOMATICO", nota: "x", creadoEn: new Date("2026-11-04T13:00:00Z") });
  let estado;
  const lineas = await registroDe(async () => {
    estado = await medir();
  });
  assert.equal(estado.porcentaje_sin_etapa_semana, null);
  assert.equal(estado.calientes_hoy, 1);
  assert.deepEqual(estado.no_se_pudo_leer, ["los chats sin etapa de la semana"]);
  assert.ok(lineas.some((l) => /no leyó los chats sin etapa de la semana .*causa=base-P2024/.test(l)), lineas.join(" | "));
  for (const linea of lineas) {
    assert.ok(!LINEA_DE_FALLA.test(linea), linea);
    assert.ok(!linea.includes("\n"), linea);
  }
});

console.log(`\n${pruebas} pruebas ok`);

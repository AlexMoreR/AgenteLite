// Issue 73: el reloj del agente de seguimientos anota quién respondió y quién compró, aunque haya cientos de envíos sin respuesta.
// Corre el reloj de verdad (servicios/ejecutar.ts) contra un Postgres de prueba. Correr: npm run test:respuestas-del-agente
import assert from "node:assert/strict";

import { abrirBaseDePruebas } from "./lib/base-de-pruebas.mjs";
import { cargar } from "./supervisor-cargar.mjs";

const db = await abrirBaseDePruebas();
await db.exec(`
  CREATE TYPE "MessageDirection" AS ENUM ('INBOUND','OUTBOUND');
  CREATE TYPE "MessageType" AS ENUM ('TEXT','AUDIO','SYSTEM');
  CREATE TYPE "CrmStage" AS ENUM ('NUEVO','NEGOCIACION','GANADO');
  CREATE TABLE "Contact" ("id" text PRIMARY KEY, "crmStage" "CrmStage" NOT NULL DEFAULT 'NUEVO', "wonAt" timestamp(3));
  CREATE TABLE "Conversation" ("id" text PRIMARY KEY, "workspaceId" text, "contactId" text);
  CREATE TABLE "Message" ("id" serial PRIMARY KEY, "workspaceId" text, "conversationId" text, "direction" "MessageDirection", "type" "MessageType" DEFAULT 'TEXT',
    "content" text, "transcripcion" text, "isStatusBroadcast" boolean DEFAULT false, "createdAt" timestamp(3));
  CREATE TABLE "VentaDePauta" ("workspaceId" text, "contactId" text, "pagadaEn" timestamp(3));
  CREATE TABLE "SeguimientoDelAgente" ("id" text PRIMARY KEY, "workspaceId" text, "conversationId" text, "estado" text, "paso" text, "toque" int DEFAULT 101,
    "creadoEn" timestamp(3), "respondioEn" timestamp(3), "resolvioElChatEn" timestamp(3), "compro" boolean DEFAULT false);
`);
const AHORA = new Date("2027-01-02T03:00:00Z");
const hace = (min) => new Date(AHORA.getTime() - min * 60_000).toISOString().replace("Z", "");
const DIA = 1_440;
async function chat(id, { envios, mensajes = [], etapa = "NUEVO", ganado = null, pagada = null }) {
  await db.query(`INSERT INTO "Contact" VALUES ($1, $2::"CrmStage", $3)`, [`k-${id}`, etapa, ganado === null ? null : hace(ganado)]);
  await db.query(`INSERT INTO "Conversation" VALUES ($1, 'ws', $2)`, [id, `k-${id}`]);
  for (const [i, min] of envios.entries())
    await db.query(`INSERT INTO "SeguimientoDelAgente" ("id","workspaceId","conversationId","estado","paso","creadoEn") VALUES ($1,'ws',$2,'ENVIADO','1 h',$3)`, [`${id}-${i}`, id, hace(min)]);
  for (const m of mensajes)
    await db.query(`INSERT INTO "Message" ("workspaceId","conversationId","direction","type","content","isStatusBroadcast","createdAt") VALUES ('ws',$1,$2::"MessageDirection",$3::"MessageType",$4,$5,$6)`,
      [id, m.de ?? "INBOUND", m.tipo ?? "TEXT", m.texto ?? "sí, me interesa", m.estado ?? false, hace(m.hace)]);
  if (pagada !== null) await db.query(`INSERT INTO "VentaDePauta" VALUES ('ws', $1, $2)`, [`k-${id}`, hace(pagada)]);
}
// Lo que tapaba el cupo: 350 envíos viejos que nadie contestó.
for (let i = 0; i < 350; i += 1) await chat(`viejo-${i}`, { envios: [20 * DIA + i] });
await chat("a-tiempo", { envios: [5 * DIA], mensajes: [{ hace: 5 * DIA + 30 }, { hace: 5 * DIA - 20 }] });
await chat("tarde", { envios: [4 * DIA], mensajes: [{ hace: 4 * DIA - 38 * 60 }] });
await chat("nunca", { envios: [3 * DIA], mensajes: [{ hace: 3 * DIA + 60 }, { de: "OUTBOUND", hace: 3 * DIA - 60 }, { tipo: "SYSTEM", hace: 3 * DIA - 61 }, { estado: true, hace: 3 * DIA - 62 }] });
await chat("ahora-mismo", { envios: [120, 60], mensajes: [{ hace: 3 }] });
await chat("gano", { envios: [6 * DIA], etapa: "GANADO", ganado: 2 * DIA });
await chat("pago", { envios: [6 * DIA], pagada: 2 * DIA });
await chat("gano-antes", { envios: [2 * DIA], etapa: "GANADO", ganado: 6 * DIA, pagada: 6 * DIA });

const avisos = [];
const notas = [];
const tocadas = new Set();
const prisma = {
  $queryRaw: async (sql) => (tocadas.add("leer"), (await db.query(sql.text, sql.values)).rows),
  $executeRaw: async (sql, ...valores) => {
    if (Array.isArray(sql)) return 0; // la subida a Negociación de la clienta caliente
    assert.match(sql.text, /^\s*UPDATE "SeguimientoDelAgente"/);
    return (await db.query(sql.text, sql.values)).affectedRows ?? valores.length;
  },
  seguimientoDelAgente: {
    update: async ({ where, data }) => {
      const campos = Object.keys(data);
      if (campos.includes("avisoCalienteEn")) return;
      assert.deepEqual(campos, ["respondioEn"]);
      await db.query(`UPDATE "SeguimientoDelAgente" SET "respondioEn" = $1 WHERE "id" = $2`, [data.respondioEn.toISOString().replace("Z", ""), where.id]);
    },
  },
  conversation: { findFirst: async ({ where }) => ({ id: where.id, contactId: `k-${where.id}`, channelId: "c", contact: { name: "Ana", phoneNumber: "57300", crmStage: "GANADO" } }) },
};
const nada = async () => null;
const ejecutar = cargar("src/features/agente-de-seguimiento/servicios/ejecutar.ts", {
  "@/lib/prisma": { prisma },
  "@/lib/evolution": {},
  "@/features/agente-v3/servicios/avisos": { avisarAsesorPorWhatsApp: async (a) => (avisos.push(a.conversationId), 1) },
  "@/features/seguimientos/services/seguimiento-que-escucha": {},
  "@/features/seguimientos/services/follows": {},
  "@/features/seguimientos/services/apagado": {},
  "@/lib/anti-bloqueo/servicio": {},
  "@/lib/conversation-activity": { recordConversationActivity: async (n) => void notas.push(n.conversationId) },
  "@/lib/freno-de-automaticos": {},
  "@/lib/historial-etapa": { registrarCambioDeEtapa: nada },
  "./candidatos": { BUSQUEDA_COMPLETA: {} },
  "./ajustes": {},
  "./pendientes": {},
  "./flujos": {},
  "./resolver-el-chat": { alResponderLaClienta: nada },
});

const primera = await ejecutar.procesarRespuestas("ws", AHORA);
const filas = new Map((await db.query(`SELECT "id", "respondioEn", "compro" FROM "SeguimientoDelAgente" WHERE "id" NOT LIKE 'viejo%'`)).rows.map((f) => [f.id, f]));
assert.ok(filas.get("a-tiempo-0").respondioEn, "el que contestó a tiempo queda anotado aunque haya 350 viejos sin respuesta");
assert.ok(filas.get("tarde-0").respondioEn, "el que contestó tarde guarda su hora (la cuenta lo descarta después)");
assert.equal(filas.get("nunca-0").respondioEn, null, "ni los mensajes de antes, ni los de la asesora, ni los del sistema, ni los estados cuentan");
assert.equal(primera.respondieron, 4);
console.log("ok - a tiempo, tarde y nunca, con 350 envíos viejos sin respuesta");

assert.deepEqual(["gano-0", "pago-0", "gano-antes-0", "a-tiempo-0"].map((id) => filas.get(id).compro), [true, true, false, false]);
console.log("ok - la venta cuenta si fue GANADO o pagada DESPUÉS del seguimiento");

assert.deepEqual(avisos, ["ahora-mismo"]);
assert.ok(notas.every((id) => id === "ahora-mismo"));
console.log("ok - ponerse al día no avisa ni escribe en chats viejos; la respuesta de ahora avisa una sola vez");

assert.deepEqual(await ejecutar.procesarRespuestas("ws", AHORA), { respondieron: 0, calientes: 0 });
assert.equal(avisos.length, 1);
console.log("ok - la segunda vuelta no repite nada");
await db.close();

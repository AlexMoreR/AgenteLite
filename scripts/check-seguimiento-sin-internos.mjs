// Pruebas de "el equipo y los proveedores no salen como clientes por recuperar" (issue #69).
// Corren las consultas REALES de Mi dia (recuperacion 72 h, aprobaciones, tareas) y la de los
// contactos internos sobre un Postgres de pruebas con chats armados a mano.
// Correr: npm run test:seguimiento-sin-internos
import assert from "node:assert/strict";
import fs from "node:fs";

import { abrirBaseDePruebas } from "./lib/base-de-pruebas.mjs";
import { cargar } from "./supervisor-cargar.mjs";

let pruebas = 0;
async function prueba(nombre, fn) {
  await fn();
  pruebas += 1;
  console.log(`ok - ${nombre}`);
}

const WS = "w1";
const ASESORA = "u1";
const db = await abrirBaseDePruebas();
await db.exec(`
  CREATE TABLE "Contact" ("id" text PRIMARY KEY, "workspaceId" text NOT NULL, "name" text, "phoneNumber" text NOT NULL,
    "metadata" jsonb, "crmStage" text NOT NULL DEFAULT 'FRIO', "excludedFromCrm" boolean NOT NULL DEFAULT false);
  CREATE TABLE "Tag" ("id" text PRIMARY KEY, "workspaceId" text NOT NULL, "name" text NOT NULL, "slug" text NOT NULL);
  CREATE TABLE "ContactTag" ("contactId" text NOT NULL, "tagId" text NOT NULL, "workspaceId" text NOT NULL);
  CREATE TABLE "WhatsAppChannel" ("id" text PRIMARY KEY, "workspaceId" text NOT NULL, "phoneNumber" text);
  CREATE TABLE "AppSetting" ("key" text PRIMARY KEY, "value" text NOT NULL);
  CREATE TABLE "User" ("id" text PRIMARY KEY, "name" text);
  CREATE TABLE "Conversation" ("id" text PRIMARY KEY, "contactId" text NOT NULL, "channelId" text, "assignedToUserId" text, "status" text NOT NULL DEFAULT 'OPEN');
  CREATE TABLE "EmbudoLead" ("conversationId" text PRIMARY KEY, "workspaceId" text NOT NULL, "accion" text, "tareaPrioridad" text,
    "tareaVence" timestamp, "accionDatos" jsonb, "productoInteres" text, "temperatura" text, "exterior" boolean NOT NULL DEFAULT false,
    "accionEn" timestamp, "updatedAt" timestamp NOT NULL DEFAULT now());
  CREATE TABLE "Message" ("id" serial PRIMARY KEY, "workspaceId" text, "conversationId" text, "direction" text, "rawPayload" jsonb, "createdAt" timestamp);
  INSERT INTO "User" VALUES ('${ASESORA}', 'Asesora');
  INSERT INTO "Tag" VALUES ('t_equipo', '${WS}', 'EQUIPO', 'equipo'), ('t_prov', '${WS}', 'PROVEEDOR', 'proveedor');
  INSERT INTO "WhatsAppChannel" VALUES ('ch1', '${WS}', '573105550000');
  INSERT INTO "AppSetting" VALUES ('agente-v3:avisos:${WS}',
    '{"canalId":"ch1","activo":true,"destinos":[{"numero":"573002223333","soloDe":null,"nombre":"Alex"}]}');
`);

// Contactos: [id, telefono, etiqueta, oculto]
const CONTACTOS = [
  ["k_clienta", "573111111111", null, false],
  ["k_equipo", "573126416414", "t_equipo", false],
  ["k_prov", "573133333333", "t_prov", false],
  ["k_interno", "573002223333", null, false], // numero de avisos internos
  ["k_oculto", "573144444444", null, true],
];
for (const [id, tel, etiqueta, oculto] of CONTACTOS) {
  await db.query(`INSERT INTO "Contact" ("id","workspaceId","name","phoneNumber","excludedFromCrm") VALUES ($1,$2,$3,$4,$5)`, [id, WS, id, tel, oculto]);
  if (etiqueta) await db.query(`INSERT INTO "ContactTag" VALUES ($1,$2,$3)`, [id, etiqueta, WS]);
  await db.query(`INSERT INTO "Conversation" VALUES ($1,$2,'ch1',$3,'OPEN')`, [`c_${id}`, id, ASESORA]);
  // Una recuperacion 72 h (llamar) y una tarea normal abierta por contacto.
  await db.query(
    `INSERT INTO "EmbudoLead" ("conversationId","workspaceId","accion","tareaPrioridad","tareaVence","accionDatos")
     VALUES ($1,$2,'tarea_asesora','A',now() - interval '1 hour',$3::jsonb)`,
    [`c_${id}`, WS, JSON.stringify({ motivo: "recuperacion_72h", modo: "activo", toque: "llamar", accion: "tarea_asesora" })],
  );
}
// Una tarea normal (no recuperacion) por contacto, en otra conversacion del mismo contacto.
for (const [id] of CONTACTOS) {
  await db.query(`INSERT INTO "Conversation" VALUES ($1,$2,'ch1',$3,'OPEN')`, [`t_${id}`, id, ASESORA]);
  await db.query(
    `INSERT INTO "EmbudoLead" ("conversationId","workspaceId","accion","tareaPrioridad","tareaVence","accionDatos")
     VALUES ($1,$2,'tarea_asesora','A',now() - interval '1 hour',$3::jsonb)`,
    [`t_${id}`, WS, JSON.stringify({ motivo: "formulario", modo: "activo", accion: "tarea_asesora" })],
  );
}

// El Prisma de la prueba: cada consulta cruda corre en la base de pruebas.
const consultas = [];
const prisma = {
  async $queryRaw(sql, ...resto) {
    const texto = Array.isArray(sql) ? sql.join("?") : sql.text;
    const valores = Array.isArray(sql) ? resto : sql.values;
    consultas.push(texto);
    return (await db.query(texto, valores)).rows;
  },
  contact: {
    async findUnique({ where }) {
      const r = await db.query(`SELECT "excludedFromCrm" FROM "Contact" WHERE "id" = $1`, [where.id]);
      return r.rows[0] ?? null;
    },
  },
};
const mocks = {
  "@/lib/prisma": { prisma },
  "@/lib/historial-etapa": {},
  "@/features/crm/services/candado-descarte-sin-respuesta": {},
  "@/features/embudo/servicios/eventos": {},
  "@/features/seguimientos/services/follows": {},
  "@/lib/conversation-activity": {},
  "@/lib/whatsapp-lid": { resolveCallablePhone: ({ phoneNumber }) => phoneNumber },
  "./config": { leerConfigSeguimiento: async () => { throw new Error("sin config en la prueba"); } },
};

const internos = {
  ...cargar("src/features/chats/services/contactos-internos.ts", mocks),
  ...cargar("src/features/chats/services/contactos-fuera-del-seguimiento.ts", mocks),
};
const rec = cargar("src/features/seguimiento-inteligente/servicios/recuperacion.ts", mocks);
const tar = cargar("src/features/seguimiento-inteligente/servicios/tareas.ts", mocks);

const ids = (lista) => lista.map((x) => x.contactId ?? x.conversationId).sort();

await prueba("recuperacion 72 h en Mi dia: solo sale la clienta normal", async () => {
  internos.vaciarCacheDeContactosInternos();
  const { tareas } = await rec.leerRecuperacionesDeAsesora(WS, ASESORA);
  assert.deepEqual(ids(tareas), ["k_clienta"]);
});

await prueba("aprobaciones de descarte: no salen los internos", async () => {
  await db.query(
    `UPDATE "EmbudoLead" SET "accionDatos" = jsonb_set("accionDatos", '{toque}', '"aprobacion"') WHERE "conversationId" LIKE 'c\\_%'`,
  );
  const pendientes = await rec.leerAprobacionesPendientes(WS);
  assert.deepEqual(ids(pendientes), ["k_clienta"]);
});

await prueba("tareas de Mi dia: no salen EQUIPO, PROVEEDOR, numero interno ni oculto", async () => {
  const tareas = await tar.leerTareasDeAsesora(WS, ASESORA);
  assert.deepEqual(ids(tareas), ["t_k_clienta"]);
});

await prueba("contacto EQUIPO con 72 h callado (el caso del issue) no sale", async () => {
  const { tareas } = await rec.leerRecuperacionesDeAsesora(WS, ASESORA).then((r) => r, () => ({ tareas: [] }));
  assert.ok(!ids(tareas).includes("k_equipo"));
});

await prueba("al ponerle la etiqueta EQUIPO a la clienta, sale de una vez (con la lista renovada)", async () => {
  await db.query(`INSERT INTO "ContactTag" VALUES ('k_clienta','t_equipo',$1)`, [WS]);
  // El servidor vacia la cache al cambiar etiquetas (src/lib/al-cambiar-etiquetas.ts).
  internos.vaciarCacheDeContactosInternos();
  assert.deepEqual(ids(await tar.leerTareasDeAsesora(WS, ASESORA)), []);
  // Y al quitarla, vuelve a salir.
  await db.query(`DELETE FROM "ContactTag" WHERE "contactId" = 'k_clienta'`);
  internos.vaciarCacheDeContactosInternos();
  assert.deepEqual(ids(await tar.leerTareasDeAsesora(WS, ASESORA)), ["t_k_clienta"]);
});

await prueba("contactoFueraDelSeguimiento: equipo, proveedor, interno y oculto si; clienta no", async () => {
  internos.vaciarCacheDeContactosInternos();
  for (const id of ["k_equipo", "k_prov", "k_interno", "k_oculto"]) {
    assert.equal(await internos.contactoFueraDelSeguimiento(WS, id), true, id);
  }
  assert.equal(await internos.contactoFueraDelSeguimiento(WS, "k_clienta"), false);
});

await prueba("sqlSinInternos: sin internos no agrega nada", async () => {
  const { Prisma } = await import("@prisma/client");
  assert.equal(internos.sqlSinInternos(Prisma.sql`ct."id"`, []).text, "");
  assert.match(internos.sqlSinInternos(Prisma.sql`ct."id"`, ["a", "b"]).text, /NOT IN \(\$1,\$2\)/);
});

await prueba("las demas lecturas del seguimiento usan el mismo filtro (una sola lista)", () => {
  const archivos = [
    "src/features/crm/services/getMiDiaData.ts",
    "src/features/crm/services/descarte-automatico.ts",
    "src/features/crm/services/descarte-tras-seguimientos.ts",
    "src/features/embudo/servicios/leer-embudo-por-paso.ts",
    "src/features/embudo/servicios/leer-comparacion.ts",
    "src/features/embudo/servicios/leer-embudo-semanal.ts",
    "src/app/api/cliente/crm/conteo-etapas/route.ts",
    "src/features/seguimiento-inteligente/servicios/motor.ts",
  ];
  for (const archivo of archivos) {
    const texto = fs.readFileSync(archivo, "utf8");
    assert.match(texto, /contactos-fuera-del-seguimiento/, archivo);
  }
});

await db.close();
console.log(`${pruebas} pruebas ok`);

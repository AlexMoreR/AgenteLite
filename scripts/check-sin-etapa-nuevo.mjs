// Pruebas de "Kanban sin etapa Nuevo" (parte 1). Correr: npm run test:sin-etapa-nuevo
//
// a) schema.prisma: Contact.crmStage nace en CALIFICADO (Frío).
// b) La migración nueva solo cambia el valor por defecto: sin UPDATE ni INSERT.
// c) moverNuevoAFrio (con un prisma falso): 3 contactos NUEVO pasan a CALIFICADO, 3 filas de historial
//    con origen SISTEMA y la nota; la segunda corrida no escribe nada.
// d) El servicio no importa nada de envío de WhatsApp.
// e) El webhook de Evolution y el puente de la API oficial no crean el contacto con crmStage "NUEVO".
// f) normalizarEtapa devuelve Frío para NUEVO, vacío o desconocido.
// Las partes siguientes amplían este script.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { cargar, RAIZ } from "./supervisor-cargar.mjs";

const leer = (ruta) => fs.readFileSync(path.join(RAIZ, ruta), "utf8");
let pruebas = 0;
async function prueba(nombre, fn) {
  await fn();
  pruebas += 1;
  console.log(`ok - ${nombre}`);
}

await prueba("a) schema.prisma: Contact.crmStage nace en CALIFICADO", () => {
  const schema = leer("prisma/schema.prisma");
  const contacto = schema.match(/model Contact \{[\s\S]*?\n\}/)?.[0] ?? "";
  assert.match(contacto, /crmStage\s+CrmStage\s+@default\(CALIFICADO\)/);
  assert.doesNotMatch(contacto, /crmStage\s+CrmStage\s+@default\(NUEVO\)/);
  assert.match(schema, /enum CrmStage \{[^}]*\bNUEVO\b/, "el valor NUEVO se queda en el enum");
});

await prueba("b) la migración solo cambia el valor por defecto", () => {
  const sql = leer("prisma/migrations/20261211000000_crm_stage_default_frio/migration.sql");
  const codigo = sql.replace(/--.*$/gm, "");
  assert.match(codigo, /ALTER TABLE "Contact" ALTER COLUMN "crmStage" SET DEFAULT 'CALIFICADO';/);
  assert.doesNotMatch(codigo, /\b(UPDATE|INSERT|DELETE|DROP|CREATE)\b/i);
  assert.doesNotMatch(codigo, /\bTYPE\b/i, "no toca el tipo");
});

const filas = [];
let contactos = [1, 2, 3].map((n) => ({ id: `c${n}`, workspaceId: n === 3 ? "w2" : "w1", crmStage: "NUEVO" }));
const prismaFalso = {
  contact: {
    findMany: async ({ where }) => contactos.filter((c) => c.crmStage === where.crmStage).map(({ id, workspaceId }) => ({ id, workspaceId })),
    updateMany: async ({ where, data }) => {
      let count = 0;
      for (const c of contactos) {
        if (where.id.in.includes(c.id) && c.crmStage === where.crmStage) {
          c.crmStage = data.crmStage;
          count += 1;
        }
      }
      return { count };
    },
  },
};
const historialFalso = {
  prisma: {
    historialEtapa: {
      createMany: async ({ data }) => {
        filas.push(...data);
        return { count: data.length };
      },
    },
  },
};
const { moverNuevoAFrio, NOTA_MOVER_NUEVO_A_FRIO } = cargar("src/features/crm/services/mover-nuevo-a-frio.ts", {
  "@/lib/prisma": historialFalso,
});

await prueba("c) mueve 3 contactos a Frío con historial y es repetible", async () => {
  assert.equal(await moverNuevoAFrio(prismaFalso), 3);
  assert.deepEqual(contactos.map((c) => c.crmStage), ["CALIFICADO", "CALIFICADO", "CALIFICADO"]);
  assert.equal(filas.length, 3);
  for (const f of filas) {
    assert.equal(f.etapaAnterior, "NUEVO");
    assert.equal(f.etapaNueva, "CALIFICADO");
    assert.equal(f.origen, "SISTEMA");
    assert.equal(f.nota, "se movió a Frío porque se quitó la etapa Nuevo (9-dic-2026)");
  }
  assert.equal(NOTA_MOVER_NUEVO_A_FRIO, filas[0].nota);
  assert.deepEqual(filas.map((f) => f.workspaceId), ["w1", "w1", "w2"], "de todos los workspaces");
  assert.equal(await moverNuevoAFrio(prismaFalso), 0);
  assert.equal(filas.length, 3, "la segunda corrida no escribe filas");
});

await prueba("d) el servicio no importa nada de envío de WhatsApp", () => {
  const codigo = leer("src/features/crm/services/mover-nuevo-a-frio.ts");
  const imports = [...codigo.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(imports.sort(), ["@/lib/historial-etapa", "@/lib/prisma"]);
  assert.doesNotMatch(imports.join(" "), /whatsapp|evolution|enviar|send|official/i);
});

await prueba("e) webhook y puente oficial no crean contactos con crmStage NUEVO", () => {
  for (const ruta of ["src/app/api/webhooks/evolution/route.ts", "src/lib/official-api-crm-bridge.ts"]) {
    assert.doesNotMatch(leer(ruta), /crmStage\s*:\s*["']NUEVO["']/, ruta);
  }
});

await prueba("f) normalizarEtapa manda NUEVO, vacío y desconocido a Frío", () => {
  const { ETAPA_DE_ENTRADA, normalizarEtapa } = cargar("src/features/crm/domain/crm-config.ts");
  assert.equal(ETAPA_DE_ENTRADA, "CALIFICADO");
  for (const v of ["NUEVO", null, undefined, "", "XYZ"]) assert.equal(normalizarEtapa(v), "CALIFICADO");
  for (const v of ["CALIFICADO", "PROPUESTA", "NEGOCIACION", "GANADO", "PERDIDO"]) assert.equal(normalizarEtapa(v), v);
});

await prueba("el reloj llama a moverNuevoAFrio con candado", () => {
  assert.match(leer("src/app/api/cron/follows/route.ts"), /conCandado\("mover-nuevo-a-frio",\s*\(\)\s*=>\s*moverNuevoAFrio\(\)\)/);
});

console.log(`\n${pruebas} pruebas ok`);

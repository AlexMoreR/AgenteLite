// La pantalla del agente de seguimientos NO clasifica chats ni llama a la IA al abrirse: lee lo que dejó guardado el cron.
//   - leerPanel no llama a buscarCandidatos ni a etapaDeLaConversacion; lee SeguimientoPendiente y SeguimientoDelAgente.
//   - guardarPendientes guarda solo los chats con toque y sin motivo de bloqueo, reemplazando lo anterior del negocio.
//   - Sin vista previa pedida no se llama al redactor (la IA); sin guardados la lista queda vacía.
//   - La migración es aditiva (solo CREATE TABLE/INDEX IF NOT EXISTS).
// Correr: npm run test:seguimiento-pendientes
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { cargar, RAIZ } from "./supervisor-cargar.mjs";

let pruebas = 0;
async function prueba(nombre, fn) {
  await fn();
  pruebas += 1;
  console.log(`ok - ${nombre}`);
}

const llamadas = [];
const guardado = { filas: [], borrados: [] };
const ahora = new Date("2026-12-14T15:00:00Z");

const prisma = {
  seguimientoPendiente: {
    count: async () => (llamadas.push("pendiente.count"), guardado.filas.length),
    findMany: async ({ take }) => (llamadas.push("pendiente.findMany"), guardado.filas.slice(0, take)),
    deleteMany: async ({ where }) => (guardado.borrados.push(where), { count: 0 }),
    createMany: async ({ data }) => ((guardado.filas = data), { count: data.length }),
  },
  seguimientoDelAgente: { findMany: async () => (llamadas.push("seguimiento.findMany"), []) },
  conversation: { findMany: async () => [] },
  message: { findFirst: async () => null },
  $transaction: async (operaciones) => Promise.all(operaciones),
};
const prohibido = (nombre) => async () => {
  llamadas.push(nombre);
  throw new Error(`la pantalla no debe llamar a ${nombre}`);
};
const mocks = {
  "@/lib/prisma": { prisma },
  "@/features/agentes-de-area/dominio/reglas": { hoyEnBogota: () => "2026-12-14" },
  "./ejecutar": { armarElMensaje: prohibido("armarElMensaje (IA)") },
  "./candidatos": { buscarCandidatos: prohibido("buscarCandidatos"), BUSQUEDA_COMPLETA: {} },
  "./etapa": { etapaDeLaConversacion: prohibido("etapaDeLaConversacion (IA)") },
  // El horario de fábrica (lunes a sábado, 8 a. m. a 7 p. m.): desde el 20-dic-2026 es un ajuste del negocio.
  "./ajustes": { leerInstruccionesDelAgente: async () => "", leerHorarioDelAgente: async () => ({ dias: [1, 2, 3, 4, 5, 6], desdeHora: 8, hastaHora: 19 }), leerTiemposDelAgente: async () => ({ etapas: { 1: [{ valor: 15, unidad: "min" }], 2: [{ valor: 1, unidad: "h" }], 3: [{ valor: 1, unidad: "h" }] }, perdidoDias: 7 }) },
};
const pendientes = cargar("src/features/agente-de-seguimiento/servicios/pendientes.ts", mocks);
const panel = cargar("src/features/agente-de-seguimiento/servicios/panel.ts", mocks);

const candidato = (id, extra = {}) => ({
  conversationId: id,
  contactId: `c-${id}`,
  leadId: null,
  channelId: "canal-1",
  contactoNombre: `Cliente ${id}`,
  telefono: "573000000000",
  asesoraNombre: "Laura",
  producto: "Silla",
  inicioDelSilencio: new Date(`2026-12-1${id}T10:00:00Z`),
  toque: 11,
  etapaDelChat: 1,
  motivo: null,
  ...extra,
});

await prueba("guardarPendientes guarda solo los que tienen toque y ningún motivo, y reemplaza lo del negocio", async () => {
  await pendientes.guardarPendientes(
    "ws-1",
    [candidato("1"), candidato("2", { toque: null }), candidato("3", { motivo: "venta pagada" }), candidato("4", { etapaDelChat: 3, toque: 31 })],
    ahora,
  );
  assert.deepEqual(guardado.filas.map((f) => f.conversationId), ["1", "4"]);
  assert.equal(guardado.filas[1].etapa, 3);
  assert.equal(guardado.filas[0].cliente, "Cliente 1");
  assert.deepEqual(guardado.borrados[0], { workspaceId: "ws-1" });
});

await prueba("la pantalla muestra lo guardado sin clasificar ni usar la IA", async () => {
  llamadas.length = 0;
  const datos = await panel.leerPanel("ws-1", { vistaPrevia: false, ahora });
  assert.equal(datos.totalProximos, 2);
  // La hora exacta en que sale: el silencio (10:00 UTC = 5:00 a. m. en Bogotá) más el tiempo del toque. Los de 15 min y 1 h
  // salen a su minuto aunque sea de madrugada (issue 60): 5:15 a. m. y 6:00 a. m.
  assert.deepEqual(datos.proximos.map((p) => p.programadoPara?.toISOString()), ["2026-12-11T10:15:00.000Z", "2026-12-14T11:00:00.000Z"]);
  assert.deepEqual(datos.proximos.map((p) => [p.conversationId, p.etapa, p.texto]), [["1", 1, null], ["4", 3, null]]);
  assert.ok(llamadas.every((l) => !/IA|buscarCandidatos/.test(l)), llamadas.join(","));
});

await prueba("sin guardados la lista queda vacía (no se calcula nada)", async () => {
  guardado.filas = [];
  llamadas.length = 0;
  const datos = await panel.leerPanel("ws-1", { vistaPrevia: false, ahora });
  assert.equal(datos.totalProximos, 0);
  assert.deepEqual(datos.proximos, []);
});

await prueba("si la lectura de guardados falla, la pantalla abre igual con la lista vacía", async () => {
  prisma.seguimientoPendiente.count = async () => {
    throw new Error("base caída");
  };
  const datos = await panel.leerPanel("ws-1", { vistaPrevia: false, ahora });
  assert.deepEqual(datos.proximos, []);
});

await prueba("la migración es solo aditiva", () => {
  const carpeta = path.join(RAIZ, "prisma", "migrations", "20261214000000_seguimiento_pendiente");
  const sql = fs.readFileSync(path.join(carpeta, "migration.sql"), "utf8");
  assert.ok(!/\b(DROP|ALTER|DELETE|TRUNCATE|UPDATE)\b/i.test(sql.replace(/--.*$/gm, "")));
  assert.match(sql, /CREATE TABLE IF NOT EXISTS "SeguimientoPendiente"/);
  assert.match(sql, /"SeguimientoDelAgente_workspaceId_creadoEn_idx"/);
});

console.log(`${pruebas} pruebas ok`);

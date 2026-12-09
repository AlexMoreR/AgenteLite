// Pruebas de «quién pidió la tarjeta» (9-dic-2026): reglas puras y el servicio con una base falsa en memoria (sin base ni red).
// Correr: npm run test:tablero-pedida-por
import assert from "node:assert/strict";
import { test } from "node:test";
import { pedidaPorValida, soloMueve } from "./reglas";

// La base falsa se pone como el cliente global de Prisma ANTES de cargar el servicio (src/lib/prisma.ts lo reutiliza).
const base: Record<string, unknown> = { followRule: {}, follow: {} };
(globalThis as unknown as { prisma: unknown }).prisma = base;
const cargarServicio = () => import("./tableros");

const MIEMBROS = [
  { userId: "u-emanuel", nombre: "Emanuel", email: "emanuel@x.co" },
  { userId: "u-dueno", nombre: "Dueño", email: "dueno@x.co" },
];

test("pedidaPorValida: persona activa, AGENTE, ALEXANDER; lo demás se rechaza", () => {
  assert.deepEqual(pedidaPorValida("u-emanuel", MIEMBROS), { pedidaPor: "u-emanuel", pedidaPorNombre: "Emanuel" });
  assert.deepEqual(pedidaPorValida("agente", MIEMBROS), { pedidaPor: "AGENTE", pedidaPorNombre: "Agente" });
  assert.deepEqual(pedidaPorValida(" ALEXANDER ", []), { pedidaPor: "ALEXANDER", pedidaPorNombre: "Alexander" });
  assert.equal(pedidaPorValida(undefined, MIEMBROS), undefined);
  assert.equal(pedidaPorValida("", MIEMBROS), null);
  assert.equal(pedidaPorValida(null, MIEMBROS), null);
  for (const malo of ["u-otro", "Emanuel", "emanuel@x.co", "cualquiera", 5, {}]) {
    assert.ok("error" in (pedidaPorValida(malo, MIEMBROS) as object), String(malo));
  }
});

test("cambiar quién la pidió cuenta como mover (no reinicia la aprobación)", () => {
  assert.equal(soloMueve(["pedidaPor", "pedidaPorNombre"]), true);
});

// ── El servicio con una base falsa ─────────────────────────────────────────────────────────
type Fila = Record<string, unknown>;

function armarBaseFalsa() {
  const tarjetas = new Map<string, Fila>();
  const historial: Fila[] = [];
  const tipo = { id: "tarea", nombre: "Tarea", color: null, icono: null, requiereAprobacion: false, usaEstados: false, orden: 0, padres: [] };
  const tablero = { id: "tab1", nombre: "Ventas", dueno: null };
  const completa = (fila: Fila) => ({
    detalle: "", area: null, estado: "IDEA", orden: 0, fecha: null, padreId: null, link: null, linkTexto: null, repo: null,
    plan: null, resultado: null, zonaProtegida: [], riesgo: null, riesgoMotivo: null, riesgoPor: null, intentos: 0,
    reparaciones: 0, trabajoVenceEn: null, responsableId: null, responsable: null, urgente: false, prioridad: "MEDIA",
    pedidaPor: null, pedidaPorNombre: null, numero: 1, tableroId: "tab1", borradoEn: null, tipoId: "tarea", ...fila,
    tipo, creadoPor: "u-dueno", creadoEn: new Date(), actualizadoEn: new Date(), archivadaEn: null, terminadaEn: null,
  });
  const delegadoTarjetas = {
    count: async () => tarjetas.size,
    findFirst: async ({ where }: { where: { id?: string } }) => (where.id ? tarjetas.get(where.id) ?? null : null),
    findUnique: async ({ where }: { where: { id: string } }) => tarjetas.get(where.id) ?? null,
    findUniqueOrThrow: async ({ where }: { where: { id: string } }) => tarjetas.get(where.id)!,
    findMany: async () => [...tarjetas.values()],
    create: async ({ data }: { data: Fila }) => {
      const fila: Fila = completa({ id: `t${tarjetas.size + 1}`, ...data });
      tarjetas.set(fila.id as string, fila);
      return fila;
    },
    updateMany: async ({ where, data }: { where: { id: string }; data: Fila }) => {
      const fila = tarjetas.get(where.id);
      if (!fila) return { count: 0 };
      Object.assign(fila, data);
      return { count: 1 };
    },
  };
  const delegados: Record<string, unknown> = {
    tarjetaTablero: delegadoTarjetas,
    tableroInteligente: { findFirst: async () => tablero, update: async () => ({}) },
    tipoTarjeta: { findMany: async () => [tipo] },
    workspaceMember: { findMany: async () => MIEMBROS.map((m) => ({ userId: m.userId, user: { name: m.nombre, email: m.email } })) },
    appSetting: { findUnique: async () => null, findMany: async () => [] },
    user: { findMany: async () => MIEMBROS.map((m) => ({ id: m.userId, name: m.nombre, email: m.email })) },
    apiKey: { findMany: async () => [] },
    historialTarjeta: {
      create: async ({ data }: { data: Fila }) => {
        const fila = { id: `h${historial.length + 1}`, creadoEn: new Date(historial.length), deshechoEn: null, ...data };
        historial.push(fila);
        return { id: fila.id };
      },
      findMany: async () => [...historial].reverse(),
    },
    $transaction: async (fn: (tx: unknown) => unknown) => fn(base),
  };
  Object.assign(base, delegados);
  return { tarjetas, historial };
}

const contexto = { workspaceId: "ws1", userId: "u-dueno", origen: "MCP" as const, soloDe: null };

test("crear una tarjeta con pedida_por la guarda y se ve en el historial", async () => {
  const { crearTarjeta, editarTarjeta, historialDeTarjeta } = await cargarServicio();
  const { historial } = armarBaseFalsa();
  const creada = await crearTarjeta(contexto, { tableroId: "tab1", titulo: "Arreglar el botón", pedidaPor: "u-emanuel", pedidaPorNombre: "Otro nombre" });
  assert.equal(creada.tarjeta.pedidaPor, "u-emanuel");
  assert.equal(creada.tarjeta.pedidaPorNombre, "Emanuel", "el nombre se completa solo, no se toma del que venga");
  const { tarjeta, cambios } = await historialDeTarjeta(contexto, creada.tarjeta.id);
  assert.equal(tarjeta.pedidaPorNombre, "Emanuel");
  const crear = cambios.find((cambio) => cambio.accion === "crear");
  assert.deepEqual(
    { id: (crear?.despues as Fila).pedidaPor, nombre: (crear?.despues as Fila).pedidaPorNombre },
    { id: "u-emanuel", nombre: "Emanuel" },
  );
  assert.equal(historial.length, 1);
});

test("un valor inválido se rechaza y no crea nada", async () => {
  const { crearTarjeta, editarTarjeta, historialDeTarjeta } = await cargarServicio();
  const { tarjetas } = armarBaseFalsa();
  await assert.rejects(() => crearTarjeta(contexto, { tableroId: "tab1", titulo: "X", pedidaPor: "u-que-no-existe" }), /pedida_por/);
  assert.equal(tarjetas.size, 0);
});

test("editar pedida_por lo cambia y anota antes y después en el historial", async () => {
  const { crearTarjeta, editarTarjeta, historialDeTarjeta } = await cargarServicio();
  armarBaseFalsa();
  const creada = await crearTarjeta(contexto, { tableroId: "tab1", titulo: "Arreglar el botón", pedidaPor: "ALEXANDER" });
  assert.equal(creada.tarjeta.pedidaPorNombre, "Alexander");
  await editarTarjeta(contexto, creada.tarjeta.id, { pedidaPor: "AGENTE" });
  const { tarjeta, cambios } = await historialDeTarjeta(contexto, creada.tarjeta.id);
  assert.deepEqual([tarjeta.pedidaPor, tarjeta.pedidaPorNombre], ["AGENTE", "Agente"]);
  const editar = cambios.find((cambio) => cambio.accion === "editar");
  assert.equal((editar?.antes as Fila).pedidaPor, "ALEXANDER");
  assert.equal((editar?.despues as Fila).pedidaPor, "AGENTE");
  assert.equal((editar?.despues as Fila).pedidaPorNombre, "Agente");
  await assert.rejects(() => editarTarjeta(contexto, creada.tarjeta.id, { pedidaPor: "Emanuel" }), /pedida_por/);
});

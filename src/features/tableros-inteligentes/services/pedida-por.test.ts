/**
 * "Pedida por" en las tarjetas del Tablero IA (parte 1): crearTarjeta y editarTarjeta aceptan quién pidió el
 * arreglo y lo dejan en el historial. Sin base real: se reemplazan a mano los métodos de prisma que usa el servicio.
 *   npm run test:tablero-pedida-por
 */
import { test, before } from "node:test";
import assert from "node:assert/strict";

process.env.DATABASE_URL ??= "postgresql://x:x@127.0.0.1:1/x";

type Fila = Record<string, unknown>;
const tarjetas = new Map<string, Fila>();
const historial: Fila[] = [];

const TIPO = { id: "tarea", nombre: "Tarea", color: null, icono: null, requiereAprobacion: false, usaEstados: true, orden: 0, padres: [] };
const MIEMBROS = [
  { userId: "u-emanuel", user: { name: "Emanuel", email: "emanuel@x.co" } },
  { userId: "u-dueno", user: { name: "Alex", email: "alex@x.co" } },
];
const CTX = { workspaceId: "ws1", soloDe: null, userId: "u-dueno", origen: "MCP" as const };

let servicio: typeof import("./tableros");

before(async () => {
  const { prisma } = await import("@/lib/prisma");
  const falso = prisma as unknown as Record<string, unknown>;
  // `prisma` es un Proxy que delega en el cliente real: asignar escribe en el cliente (nunca llega a conectarse).
  const poner = (nombre: string, valor: unknown) => {
    falso[nombre] = valor;
  };
  const modelos = {
    workspaceMember: { findMany: async () => MIEMBROS },
    appSetting: { findMany: async () => [], findUnique: async () => null },
    tableroInteligente: {
      findFirst: async () => ({ id: "tab1", nombre: "Ventas", dueno: null }),
      update: async () => ({}),
    },
    tipoTarjeta: { findMany: async () => [TIPO] },
    tarjetaTablero: {
      count: async () => 0,
      findMany: async () => [],
      findFirst: async ({ where }: { where: { id?: string } }) => (where.id ? (tarjetas.get(where.id) ?? null) : null),
      findUniqueOrThrow: async ({ where }: { where: { id: string } }) => tarjetas.get(where.id)!,
      create: async ({ data }: { data: Fila }) => {
        const fila = {
          id: "t1", numero: 1, detalle: "", area: null, estado: "IDEA", orden: 0, fecha: null, creadoEn: new Date(), actualizadoEn: new Date(),
          padreId: null, link: null, linkTexto: null, repo: null, plan: null, resultado: null, zonaProtegida: [], riesgo: null,
          riesgoMotivo: null, riesgoPor: null, intentos: 0, reparaciones: 0, trabajoVenceEn: null, responsableId: null, responsable: null,
          pedidaPor: null, pedidaPorNombre: null, urgente: false, prioridad: "MEDIA", archivadaEn: null, terminadaEn: null, borradoEn: null,
          ...data,
        };
        tarjetas.set("t1", fila);
        return fila;
      },
      updateMany: async ({ where, data }: { where: { id: string }; data: Fila }) => {
        Object.assign(tarjetas.get(where.id)!, data);
        return { count: 1 };
      },
    },
    historialTarjeta: {
      create: async ({ data }: { data: Fila }) => {
        historial.push({ id: `h${historial.length + 1}`, quien: data.quien, origen: data.origen, accion: data.accion, antes: data.antes, despues: data.despues, deshechoEn: null, creadoEn: new Date(1_800_000_000_000 + historial.length * 1000) });
        return { id: `h${historial.length}` };
      },
      findMany: async ({ where }: { where?: { NOT?: { id: string }; creadoEn?: { gte: Date } } }) =>
        [...historial]
          .filter((fila) => !where?.NOT || fila.id !== where.NOT.id)
          .filter((fila) => !where?.creadoEn || (fila.creadoEn as Date) >= where.creadoEn.gte)
          .reverse(),
      findFirst: async ({ where }: { where: { id: string } }) => {
        const fila = historial.find((c) => c.id === where.id);
        return fila ? { ...fila, tarjetaId: "t1", tarjeta: { ...tarjetas.get("t1"), tableroId: "tab1" } } : null;
      },
      update: async ({ where, data }: { where: { id: string }; data: Fila }) => Object.assign(historial.find((c) => c.id === where.id)!, data),
    },
    user: { findMany: async () => [{ id: "u-dueno", name: "Alex", email: "alex@x.co" }] },
    claveTrabajador: { findMany: async () => [] },
  };
  for (const [nombre, valor] of Object.entries(modelos)) poner(nombre, valor);
  poner("$transaction", async (fn: (tx: unknown) => unknown) => fn(prisma));
  servicio = await import("./tableros");
});

const nuevaTarjeta = (extra: Record<string, unknown> = {}) =>
  servicio.crearTarjeta(CTX, { tableroId: "tab1", titulo: "Arreglar el botón", ...extra });

test("crear con pedidaPor de una persona del Equipo guarda su nombre y queda en el historial", async () => {
  tarjetas.clear();
  historial.length = 0;
  const { tarjeta } = await nuevaTarjeta({ pedidaPor: "u-emanuel", pedidaPorNombre: "Nombre inventado" });
  assert.equal(tarjeta.pedidaPor, "u-emanuel");
  assert.equal(tarjeta.pedidaPorNombre, "Emanuel", "el nombre se completa solo, no se toma el que viene");
  const { tarjeta: leida, cambios } = await servicio.historialDeTarjeta(CTX, "t1");
  assert.equal(leida.pedidaPorNombre, "Emanuel");
  const creacion = cambios.find((c) => c.accion === "crear");
  assert.deepEqual(
    { pedidaPor: (creacion?.despues as Fila).pedidaPor, pedidaPorNombre: (creacion?.despues as Fila).pedidaPorNombre },
    { pedidaPor: "u-emanuel", pedidaPorNombre: "Emanuel" },
  );
});

test("AGENTE y ALEXANDER se aceptan", async () => {
  for (const [valor, nombre] of [["AGENTE", "Agente"], ["ALEXANDER", "Alexander"]]) {
    tarjetas.clear();
    const { tarjeta } = await nuevaTarjeta({ pedidaPor: valor });
    assert.equal(tarjeta.pedidaPor, valor);
    assert.equal(tarjeta.pedidaPorNombre, nombre);
  }
});

test("cualquier otro valor se rechaza (alguien que no es del Equipo, o un texto cualquiera)", async () => {
  tarjetas.clear();
  await assert.rejects(() => nuevaTarjeta({ pedidaPor: "u-otro-negocio" }), /persona activa del Equipo/);
  await assert.rejects(() => nuevaTarjeta({ pedidaPor: "agente" }), /persona activa del Equipo/);
  await assert.rejects(() => nuevaTarjeta({ pedidaPor: 42 }), /Pedida por/);
  assert.equal(tarjetas.size, 0, "no se creó nada");
});

test("sin pedidaPor la tarjeta queda sin dato y el historial no anota nada nuevo", async () => {
  tarjetas.clear();
  historial.length = 0;
  const { tarjeta } = await nuevaTarjeta();
  assert.equal(tarjeta.pedidaPor, null);
  assert.equal(tarjeta.pedidaPorNombre, null);
  assert.ok(!("pedidaPor" in (historial[0].despues as Fila)));
});

test("editar cambia 'pedida por' y el historial anota el antes y el después; vacío la quita", async () => {
  tarjetas.clear();
  historial.length = 0;
  await nuevaTarjeta({ pedidaPor: "AGENTE" });
  const { tarjeta } = await servicio.editarTarjeta(CTX, "t1", { pedidaPor: "u-emanuel" });
  assert.equal(tarjeta.pedidaPorNombre, "Emanuel");
  const cambio = historial.find((c) => c.accion === "editar")!;
  assert.deepEqual(cambio.antes, { pedidaPor: "AGENTE", pedidaPorNombre: "Agente" });
  // Cambiar solo quién la pidió cuenta como mover: conserva el estado y el plan.
  assert.deepEqual(cambio.despues, { pedidaPor: "u-emanuel", pedidaPorNombre: "Emanuel", movimiento: true });
  await assert.rejects(() => servicio.editarTarjeta(CTX, "t1", { pedidaPor: "cualquiera" }), /persona activa del Equipo/);
  const quitada = await servicio.editarTarjeta(CTX, "t1", { pedidaPor: "" });
  assert.equal(quitada.tarjeta.pedidaPor, null);
  assert.equal(quitada.tarjeta.pedidaPorNombre, null);
});

test("deshacer un cambio de 'pedida por' devuelve el valor de antes; si ya no es válido, avisa", async () => {
  tarjetas.clear();
  historial.length = 0;
  await nuevaTarjeta({ pedidaPor: "AGENTE" });
  await servicio.editarTarjeta(CTX, "t1", { pedidaPor: "u-emanuel" });
  const cambio = historial.find((c) => c.accion === "editar")!;
  await servicio.deshacerCambioTarjeta(CTX, cambio.id);
  assert.equal(tarjetas.get("t1")!.pedidaPor, "AGENTE");
  assert.equal(tarjetas.get("t1")!.pedidaPorNombre, "Agente");

  // Si antes era una persona que ya no está en el Equipo, no se devuelve.
  tarjetas.clear();
  historial.length = 0;
  await nuevaTarjeta({ pedidaPor: "u-emanuel" });
  await servicio.editarTarjeta(CTX, "t1", { pedidaPor: "ALEXANDER" });
  const quitada = MIEMBROS.splice(0, 1);
  try {
    const otro = historial.find((c) => c.accion === "editar")!;
    await assert.rejects(() => servicio.deshacerCambioTarjeta(CTX, otro.id), /ya no es una persona activa del Equipo/);
  } finally {
    MIEMBROS.unshift(...quitada);
  }
});

test("MCP: pedida_por acepta nombre, email o agente/alexander en cualquier mayúscula; vacío la quita; un desconocido da error", async () => {
  const { pedidaPorDeArgumento } = await import("@/lib/mcp/tableros-inteligentes");
  assert.equal(await pedidaPorDeArgumento(CTX, undefined), undefined);
  assert.equal(await pedidaPorDeArgumento(CTX, "   "), "");
  assert.equal(await pedidaPorDeArgumento(CTX, "agente"), "AGENTE");
  assert.equal(await pedidaPorDeArgumento(CTX, "Alexander"), "ALEXANDER");
  assert.equal(await pedidaPorDeArgumento(CTX, "emanuel"), "u-emanuel");
  assert.equal(await pedidaPorDeArgumento(CTX, "alex@x.co"), "u-dueno");
  await assert.rejects(() => pedidaPorDeArgumento(CTX, "Fulano"), /personas que pidieron/);
});

test("MCP: sin pedida_por al crear se toma a quien dictó, si sigue en el Equipo", async () => {
  const { quienDicto } = await import("@/lib/mcp/tableros-inteligentes");
  assert.equal(await quienDicto(CTX), "u-dueno");
  assert.equal(await quienDicto({ ...CTX, userId: "u-que-ya-no-esta" }), undefined);
});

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
        historial.push({ id: `h${historial.length + 1}`, quien: data.quien, origen: data.origen, accion: data.accion, antes: data.antes, despues: data.despues, deshechoEn: null, creadoEn: new Date() });
        return { id: `h${historial.length}` };
      },
      findMany: async () => [...historial].reverse(),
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

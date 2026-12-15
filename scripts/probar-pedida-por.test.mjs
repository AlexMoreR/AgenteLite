// Pruebas de "pedida por" en las tarjetas del Tablero IA (parte 1 de avisar por WhatsApp al terminar), con un prisma FALSO
// en memoria. Carga el services/tableros.ts REAL (crearTarjeta, editarTarjeta, deshacerCambioTarjeta, historialDeTarjeta) y los
// manejadores MCP reales. No necesita base ni red y no manda ningún WhatsApp.
// Correr: npm run test:tablero-pedida-por
import assert from "node:assert/strict";
import { test } from "node:test";
import { cargar } from "./supervisor-cargar.mjs";

/* ------------------------------------------------------------------ prisma falso */

const DbNull = Symbol("DbNull");
const estado = {
  usuarios: new Map(),
  miembros: [],
  negocios: new Map(),
  tableros: new Map(),
  tipos: new Map(),
  tarjetas: new Map(),
  historial: [],
  intentos: [],
  conexiones: [],
  alertas: [],
  /** true = el prisma falso falla al guardar una alerta (la acción sobre la tarjeta tiene que salir bien igual). */
  alertaFalla: false,
  contador: 0,
  reloj: Date.parse("2026-10-24T12:00:00Z"),
};

const ahora = () => new Date((estado.reloj += 1000));
const siguiente = (prefijo) => `${prefijo}${(estado.contador += 1)}`;

const OPERADORES = ["not", "in", "gte", "lte", "isEmpty", "startsWith"];
const igual = (a, b) =>
  a instanceof Date || b instanceof Date ? a instanceof Date && b instanceof Date && a.getTime() === b.getTime() : a === b;

function cumple(valor, esperado) {
  if (esperado instanceof Date || esperado === null || typeof esperado !== "object") return igual(valor, esperado);
  const claves = Object.keys(esperado);
  if (claves.length && claves.every((clave) => OPERADORES.includes(clave))) {
    return claves.every((clave) => {
      const x = esperado[clave];
      if (clave === "not") return !igual(valor, x);
      if (clave === "in") return x.includes(valor);
      if (clave === "gte") return valor.getTime() >= x.getTime();
      if (clave === "lte") return valor.getTime() <= x.getTime();
      if (clave === "startsWith") return typeof valor === "string" && valor.startsWith(x);
      return ((valor ?? []).length === 0) === x;
    });
  }
  return Boolean(valor) && typeof valor === "object" && coincide(valor, esperado);
}

function coincide(fila, where = {}) {
  return Object.entries(where).every(([campo, esperado]) => {
    if (esperado === undefined) return true;
    if (campo === "OR") return esperado.some((otro) => coincide(fila, otro));
    if (campo === "AND") return esperado.every((otro) => coincide(fila, otro));
    if (campo === "NOT") return !coincide(fila, esperado);
    return cumple(fila[campo], esperado);
  });
}

const persona = (id) => {
  const u = estado.usuarios.get(id);
  return u ? { id: u.id, name: u.name, email: u.email, role: u.role } : null;
};
const hidratarTablero = (t) => (t ? { ...t, dueno: t.duenoUserId ? persona(t.duenoUserId) : null } : null);
const hidratarTarjeta = (t) =>
  t
    ? {
        ...t,
        tablero: hidratarTablero(estado.tableros.get(t.tableroId)),
        tipo: tipoVista(estado.tipos.get(t.tipoId)),
        responsable: t.responsableId ? persona(t.responsableId) : null,
      }
    : null;
const tipoVista = (t) => (t ? { ...t, padres: t.padres.map((tipoPadreId) => ({ tipoPadreId })) } : null);
const hidratarHistorial = (h) => ({ ...h, tarjeta: hidratarTarjeta(estado.tarjetas.get(h.tarjetaId)) });
const hidratarMiembro = (m) => ({ ...m, user: persona(m.userId) });

const ordenar = (filas, orderBy) => {
  const regla = Array.isArray(orderBy) ? orderBy[0] : orderBy;
  if (!regla) return filas;
  const [campo, sentido] = Object.entries(regla)[0];
  return [...filas].sort((a, b) => {
    const x = a[campo] instanceof Date ? a[campo].getTime() : a[campo];
    const y = b[campo] instanceof Date ? b[campo].getTime() : b[campo];
    return (x < y ? -1 : x > y ? 1 : 0) * (sentido === "desc" ? -1 : 1);
  });
};

const falso = {
  tarjetaTablero: {
    findFirst: async ({ where }) => hidratarTarjeta([...estado.tarjetas.values()].find((t) => coincide(hidratarTarjeta(t), where))),
    findUnique: async ({ where }) => hidratarTarjeta(estado.tarjetas.get(where.id)),
    findUniqueOrThrow: async ({ where }) => hidratarTarjeta(estado.tarjetas.get(where.id)),
    findMany: async ({ where, orderBy, take }) =>
      ordenar(
        [...estado.tarjetas.values()].map(hidratarTarjeta).filter((t) => coincide(t, where)),
        orderBy,
      ).slice(0, take ?? 1000),
    count: async ({ where }) => [...estado.tarjetas.values()].map(hidratarTarjeta).filter((t) => coincide(t, where)).length,
    create: async ({ data }) => {
      const fila = {
        id: siguiente("nueva-"),
        detalle: "",
        area: null,
        orden: 0,
        fecha: null,
        padreId: null,
        link: null,
        linkTexto: null,
        repo: null,
        plan: null,
        resultado: null,
        zonaProtegida: [],
        riesgo: null,
        riesgoMotivo: null,
        riesgoPor: null,
        intentos: 0,
        reparaciones: 0,
        trabajoVenceEn: null,
        responsableId: null,
        pedidaPor: null,
        pedidaPorNombre: null,
        reaperturas: 0,
        borradoEn: null,
        creadoEn: ahora(),
        actualizadoEn: ahora(),
        ...data,
      };
      estado.tarjetas.set(fila.id, fila);
      return hidratarTarjeta(fila);
    },
    deleteMany: async ({ where }) => {
      const dentro = [...estado.tarjetas.values()].filter((t) => coincide(hidratarTarjeta(t), where));
      for (const t of dentro) {
        estado.tarjetas.delete(t.id);
        // El historial se va con la tarjeta (ON DELETE CASCADE).
        estado.historial = estado.historial.filter((h) => h.tarjetaId !== t.id);
      }
      return { count: dentro.length };
    },
    updateMany: async ({ where, data }) => {
      const dentro = [...estado.tarjetas.values()].filter((t) => coincide(hidratarTarjeta(t), where));
      for (const t of dentro) {
        for (const [campo, valor] of Object.entries(data)) t[campo] = valor === DbNull ? null : valor;
        t.actualizadoEn = ahora();
      }
      return { count: dentro.length };
    },
  },
  historialTarjeta: {
    create: async ({ data }) => {
      const fila = { id: siguiente("h"), deshechoEn: null, creadoEn: ahora(), ...data };
      estado.historial.push(fila);
      return { id: fila.id };
    },
    findFirst: async ({ where }) => {
      const fila = estado.historial.map(hidratarHistorial).find((h) => coincide(h, where));
      return fila ?? null;
    },
    findMany: async ({ where, orderBy, take }) =>
      ordenar(estado.historial.filter((h) => coincide(h, where)), orderBy).slice(0, take ?? 1000),
    update: async ({ where, data }) => {
      const fila = estado.historial.find((h) => h.id === where.id);
      Object.assign(fila, data);
      return fila;
    },
  },
  intentoTarjeta: {
    findMany: async ({ where, orderBy, take }) =>
      ordenar(estado.intentos.filter((i) => coincide(i, where)), orderBy).slice(0, take ?? 1000),
  },
  conexionTarjeta: {
    findMany: async ({ where }) => estado.conexiones.filter((c) => coincide(c, where)),
    count: async ({ where }) => estado.conexiones.filter((c) => coincide(c, where)).length,
  },
  alertaInterna: {
    findMany: async ({ where }) => estado.alertas.filter((a) => coincide(a, where)).map((a) => ({ ...a })),
    updateMany: async ({ where, data }) => {
      if (estado.alertaFalla) throw new Error("la base de alertas no responde");
      const dentro = estado.alertas.filter((a) => coincide(a, where));
      for (const a of dentro) Object.assign(a, data);
      return { count: dentro.length };
    },
  },
  tableroInteligente: {
    findFirst: async ({ where }) => hidratarTablero([...estado.tableros.values()].find((t) => coincide(hidratarTablero(t), where))),
    update: async ({ where }) => {
      estado.tableros.get(where.id).actualizadoEn = ahora();
    },
  },
  tipoTarjeta: {
    findMany: async ({ where }) => [...estado.tipos.values()].filter((t) => coincide(t, where)).sort((a, b) => a.orden - b.orden).map(tipoVista),
    findUnique: async ({ where }) => tipoVista(estado.tipos.get(where.id)),
  },
  workspaceMember: {
    findMany: async ({ where }) => estado.miembros.filter((m) => coincide(m, where)).map(hidratarMiembro),
    findFirst: async ({ where }) => {
      const fila = estado.miembros.find((m) => coincide(m, where));
      return fila ? hidratarMiembro(fila) : null;
    },
    count: async ({ where }) => estado.miembros.filter((m) => coincide(m, where)).length,
  },
  user: {
    findUnique: async ({ where }) => persona(where.id),
    findMany: async ({ where }) => [...estado.usuarios.values()].filter((u) => coincide(u, where)).map((u) => persona(u.id)),
  },
  workspace: {
    findUnique: async ({ where }) => {
      const negocio = estado.negocios.get(where.id);
      return negocio ? { ownerId: negocio.ownerId, owner: persona(negocio.ownerId) } : null;
    },
  },
  aprobadorTablero: { findUnique: async () => null },
  claveTrabajador: { findMany: async () => [] },
  // "Aprobar tareas solo" (regla del 25-oct) apagado: estas pruebas miran que asignar no aprueba y que editar quita la aprobación.
  appSetting: { findUnique: async ({ where }) => (where.key.startsWith("tablero:tareas-solas:") ? { value: "false" } : null) },
  // "¿Es parte de una tarjeta partida?": en estas pruebas ninguna lo es.
  $queryRawUnsafe: async () => [],
  $transaction: async (fn) => fn(falso),
};

const mocks = {
  "@/lib/prisma": { prisma: falso },
  "@prisma/client": { Prisma: { DbNull, sql: (...partes) => partes } },
};

const tableros = cargar("src/features/tableros-inteligentes/services/tableros.ts", mocks);
const reglas = cargar("src/features/tableros-inteligentes/services/reglas.ts", mocks);
const mcp = cargar("src/lib/mcp/tableros-inteligentes.ts", mocks);

/* ------------------------------------------------------------------ datos de partida */

function usuario(id, name, role = "CLIENTE") {
  estado.usuarios.set(id, { id, name, email: `${id.replace("u-", "")}@x.co`, role });
}

function sembrar() {
  for (const mapa of [estado.usuarios, estado.negocios, estado.tableros, estado.tipos, estado.tarjetas]) mapa.clear();
  estado.miembros.length = 0;
  estado.historial.length = 0;
  estado.intentos.length = 0;
  estado.conexiones.length = 0;
  estado.alertas.length = 0;
  estado.alertaFalla = false;

  usuario("u-dueno", "Alex Dueño");
  usuario("u-ana", "Ana Pérez");
  usuario("u-ana2", "Ana Gómez");
  usuario("u-bruno", "Bruno Ruiz");
  usuario("u-inactivo", "Inés Inactiva");
  usuario("u-otro", "Olga Otra");
  estado.negocios.set("ws1", { ownerId: "u-dueno" });
  estado.negocios.set("ws2", { ownerId: "u-otro" });
  const miembro = (workspaceId, userId, isActive = true, role = "MEMBER") =>
    estado.miembros.push({ workspaceId, userId, isActive, role, createdAt: new Date(estado.contador += 1) });
  miembro("ws1", "u-dueno", true, "OWNER");
  miembro("ws1", "u-ana");
  miembro("ws1", "u-ana2");
  miembro("ws1", "u-bruno");
  miembro("ws1", "u-inactivo", false);
  miembro("ws2", "u-otro", true, "OWNER");

  const tablero = (id, workspaceId, duenoUserId, nombre) =>
    estado.tableros.set(id, { id, workspaceId, duenoUserId, nombre, actualizadoEn: ahora() });
  tablero("tb1", "ws1", "u-dueno", "Ventas");
  tablero("tb2", "ws1", "u-ana", "Tablero de Ana");
  tablero("tb3", "ws2", "u-otro", "Otro negocio");
  for (const id of ["tb1", "tb2", "tb3"]) {
    const tipo = (clave, nombre, requiereAprobacion, usaEstados, orden, padres) =>
      estado.tipos.set(`${id}-${clave}`, {
        id: `${id}-${clave}`,
        tableroId: id,
        nombre,
        color: "#6366f1",
        icono: null,
        requiereAprobacion,
        usaEstados,
        orden,
        padres: padres.map((p) => `${id}-${p}`),
        creadoEn: ahora(),
      });
    tipo("area", "Área", false, false, 0, ["area"]);
    tipo("idea", "Idea", false, true, 1, ["area"]);
    tipo("tarea", "Tarea", true, true, 2, ["idea"]);
  }
}

/** Una tarjeta ya guardada (cruda). */
function tarjeta(id, extra = {}) {
  const { tableroId = "tb1", tipo = "tarea", ...resto } = extra;
  const fila = {
    id,
    tableroId,
    titulo: `Tarjeta ${id}`,
    detalle: "",
    area: null,
    estado: "IDEA",
    orden: 0,
    fecha: null,
    tipoId: `${tableroId}-${tipo}`,
    padreId: null,
    link: null,
    linkTexto: null,
    repo: null,
    plan: null,
    resultado: null,
    zonaProtegida: [],
    riesgo: null,
    riesgoMotivo: null,
    riesgoPor: null,
    intentos: 0,
    reparaciones: 0,
    trabajoVenceEn: null,
    responsableId: null,
    pedidaPor: null,
    pedidaPorNombre: null,
    reaperturas: 0,
    borradoEn: null,
    // Tarjetas archivadas (30-oct-2026): en la base nacen vacías.
    archivadaEn: null,
    terminadaEn: null,
    creadoEn: ahora(),
    actualizadoEn: ahora(),
    ...resto,
  };
  estado.tarjetas.set(id, fila);
  return fila;
}

const dueno = { workspaceId: "ws1", soloDe: null, userId: "u-dueno", origen: "MCP" };
const duenoPantalla = { ...dueno, origen: "PANTALLA" };
// Ana ve solo sus tableros (tb2): del tb1 solo puede leer lo que le asignen.
const ana = { workspaceId: "ws1", soloDe: "u-ana", userId: "u-ana", origen: "PANTALLA" };


const rechaza = (promesa, patron) => assert.rejects(promesa, patron);
const de = (id) => estado.tarjetas.get(id);
const historialDe = (id) => estado.historial.filter((h) => h.tarjetaId === id);
const contextoMcp = { workspaceId: "ws1", userId: "u-dueno" };
const llamar = (nombre, args) => mcp.ejecutarHerramientaMcpTableros(nombre, args, contextoMcp);

test("crear con pedida_por (persona del Equipo): se guarda con su nombre y se ve en el historial", async () => {
  sembrar();
  const r = await llamar("crear_tarjeta", { tablero_id: "tb1", titulo: "Arreglar el precio", tipo: "Idea", pedida_por: "Bruno" });
  assert.equal(r.pedida_por, "Bruno Ruiz");
  assert.equal(de(r.tarjeta_id).pedidaPor, "u-bruno");
  assert.equal(de(r.tarjeta_id).pedidaPorNombre, "Bruno Ruiz");
  const [crear] = historialDe(r.tarjeta_id);
  assert.equal(crear.accion, "crear");
  assert.equal(crear.despues.pedidaPor, "u-bruno");
  assert.equal(crear.despues.pedidaPorNombre, "Bruno Ruiz");
  const historial = await llamar("ver_historial_tarjeta", { tarjeta_id: r.tarjeta_id });
  assert.equal(historial.pedida_por, "Bruno Ruiz");
  assert.equal(historial.cambios[0].despues.pedidaPorNombre, "Bruno Ruiz");
});

test("'agente' y 'alexander' (en cualquier mayúscula) quedan como AGENTE y ALEXANDER", async () => {
  sembrar();
  const a = await llamar("crear_tarjeta", { tablero_id: "tb1", titulo: "Uno", tipo: "Idea", pedida_por: "agente" });
  assert.deepEqual([de(a.tarjeta_id).pedidaPor, de(a.tarjeta_id).pedidaPorNombre], ["AGENTE", "Agente"]);
  const b = await llamar("crear_tarjeta", { tablero_id: "tb1", titulo: "Dos", tipo: "Idea", pedida_por: "Alexander" });
  assert.deepEqual([de(b.tarjeta_id).pedidaPor, de(b.tarjeta_id).pedidaPorNombre], ["ALEXANDER", "Alexander"]);
});

test("crear sin pedida_por toma a quien dictó (el dueño de la clave)", async () => {
  sembrar();
  const r = await llamar("crear_tarjeta", { tablero_id: "tb1", titulo: "Sin dato", tipo: "Idea" });
  assert.equal(de(r.tarjeta_id).pedidaPor, "u-dueno");
  assert.equal(r.pedida_por, "Alex Dueño");
});

test("crear sin pedida_por con una clave de alguien que no es del Equipo: queda sin dato y no falla", async () => {
  sembrar();
  const r = await mcp.ejecutarHerramientaMcpTableros("crear_tarjeta", { tablero_id: "tb1", titulo: "Sin dato", tipo: "Idea" }, { workspaceId: "ws1", userId: "u-otro" });
  assert.equal(de(r.tarjeta_id).pedidaPor, null);
});

test("el servicio rechaza cualquier valor que no sea una persona activa del Equipo, AGENTE o ALEXANDER", async () => {
  sembrar();
  const crear = (pedidaPor) => tableros.crearTarjeta(dueno, { tableroId: "tb1", titulo: "X", tipo: "Idea", pedidaPor });
  for (const malo of ["u-inactivo", "u-otro", "nadie", "agente", "Alexander", 7, {}]) {
    await rechaza(crear(malo), /pedida por|texto/i);
  }
  assert.equal([...estado.tarjetas.values()].length, 0, "no se creó ninguna tarjeta");
  const ok = await crear("u-ana");
  assert.equal(ok.tarjeta.pedidaPorNombre, "Ana Pérez");
  // El nombre que llegue aparte se ignora: se completa solo.
  const conNombre = await tableros.crearTarjeta(dueno, { tableroId: "tb1", titulo: "Y", tipo: "Idea", pedidaPor: "AGENTE", pedidaPorNombre: "Otro" });
  assert.equal(conNombre.tarjeta.pedidaPorNombre, "Agente");
});

test("por el MCP un nombre que no existe o es ambiguo da error claro", async () => {
  sembrar();
  await rechaza(llamar("crear_tarjeta", { tablero_id: "tb1", titulo: "X", tipo: "Idea", pedida_por: "Zoe" }), /pedida_por/);
  await rechaza(llamar("crear_tarjeta", { tablero_id: "tb1", titulo: "X", tipo: "Idea", pedida_por: "Ana" }), /más de una persona/);
  await rechaza(llamar("crear_tarjeta", { tablero_id: "tb1", titulo: "X", tipo: "Idea", pedida_por: "Inés" }), /pedida_por/);
});

test("editar: cambia quién la pidió, queda en el historial (antes y después) y no cambia el estado ni la aprobación", async () => {
  sembrar();
  tarjeta("t1", { estado: "APROBADO", repo: "aizencrm", tipo: "tarea", pedidaPor: "u-dueno", pedidaPorNombre: "Alex Dueño" });
  const r = await llamar("editar_tarjeta", { tarjeta_id: "t1", pedida_por: "agente" });
  assert.equal(r.pedida_por, "Agente");
  assert.equal(de("t1").pedidaPor, "AGENTE");
  assert.equal(de("t1").estado, "APROBADO", "sigue aprobada");
  const [cambio] = historialDe("t1");
  assert.equal(cambio.accion, "editar");
  assert.equal(cambio.antes.pedidaPor, "u-dueno");
  assert.equal(cambio.despues.pedidaPor, "AGENTE");
  assert.equal(cambio.despues.pedidaPorNombre, "Agente");
  assert.equal(cambio.despues.movimiento, undefined, "no se anota como movimiento");
  await rechaza(llamar("editar_tarjeta", { tarjeta_id: "t1", pedida_por: "agente" }), /nada distinto/i);
  const quitar = await llamar("editar_tarjeta", { tarjeta_id: "t1", pedida_por: "" });
  assert.equal(quitar.pedida_por, null);
  assert.equal(de("t1").pedidaPor, null);
  await rechaza(tableros.editarTarjeta(dueno, "t1", { pedidaPor: "u-inactivo" }), /pedida por/i);
});

test("deshacer el cambio de 'pedida por' devuelve el valor de antes", async () => {
  sembrar();
  tarjeta("t2", { pedidaPor: "u-ana", pedidaPorNombre: "Ana Pérez" });
  const r = await llamar("editar_tarjeta", { tarjeta_id: "t2", pedida_por: "alexander" });
  assert.equal(de("t2").pedidaPor, "ALEXANDER");
  await llamar("deshacer_cambio_tarjeta", { cambio_id: r.cambio_id });
  assert.equal(de("t2").pedidaPor, "u-ana");
  assert.equal(de("t2").pedidaPorNombre, "Ana Pérez");
});

test("el esquema de crear_tarjeta y editar_tarjeta tiene pedida_por (texto, opcional)", () => {
  for (const nombre of ["crear_tarjeta", "editar_tarjeta"]) {
    const h = mcp.HERRAMIENTAS_MCP_TABLEROS.find((x) => x.name === nombre);
    assert.equal(h.inputSchema.properties.pedida_por.type, "string");
    assert.ok(!h.inputSchema.required.includes("pedida_por"));
    assert.equal(h.inputSchema.additionalProperties, false);
  }
});

test("validarPedidaPor (regla pura)", () => {
  const miembros = [{ userId: "u1", nombre: "Ana", email: "a@x.co" }];
  assert.equal(reglas.validarPedidaPor(undefined, miembros), undefined);
  assert.equal(reglas.validarPedidaPor(null, miembros), null);
  assert.equal(reglas.validarPedidaPor("  ", miembros), null);
  assert.deepEqual(reglas.validarPedidaPor("u1", miembros), { valor: "u1", nombre: "Ana" });
  assert.deepEqual(reglas.validarPedidaPor("ALEXANDER", []), { valor: "ALEXANDER", nombre: "Alexander" });
  assert.ok("error" in reglas.validarPedidaPor("u2", miembros));
});

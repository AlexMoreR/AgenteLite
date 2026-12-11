// Pruebas de los agentes de área (Agente de Ventas): WhatsApp interno, resumen del día y herramientas MCP.
// Usa una base de mentira (sin red ni base real). Correr: npm run test:agentes-de-area
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { cargar, RAIZ } from "./supervisor-cargar.mjs";

const WS = "ws1";
const ALEX = "573001112233";
const MARIA = "573104445566";
const CLIENTE = "573205557788";

const SEMANA_VACIA = { desde: "2026-11-03T12:00:00.000Z", hasta: "2026-11-10T12:00:00.000Z", total: 0, porQuienSeDemoro: [], porQuienRecibio: [], conMensajeDeLaAnterior: 0 };
const demora = { falla: false, fotos: new Map(), pedidas: [], semana: SEMANA_VACIA };

const db = {
  settings: new Map(),
  envios: [],
  alertas: [],
  dias: new Map(),
  enviados: [],
  evolutionFalla: false,
  leadsFalla: false,
  seguimientoFalla: false,
  seguimientos: [],
  filasEmbudo: [],
  chatsSeg: [],
  mensajesSeg: [],
  leadsSeg: [],
  ventasSeg: [],
  proposito: "ADMIN",
  siguiente: 1,
  cambiosDeEtapa: [],
  gestion: { url: "https://gestion.test/api/catalogo", llave: "x" },
  respuestaGestion: null,
};

const MEMBRESIAS = new Map([[`${WS}:alex`, { role: "OWNER", user: { role: "CLIENTE" }, workspace: { ownerId: "alex" } }]]);

const USUARIOS = [
  { id: "maria", name: "María Bautista" },
  { id: "yair", name: "Yair Silvera" },
  { id: "ingrid", name: "Ingrid Sánchez" },
];

const prisma = {
  appSetting: {
    findUnique: async ({ where }) => (db.settings.has(where.key) ? { key: where.key, value: db.settings.get(where.key) } : null),
    upsert: async ({ where, create, update }) => {
      db.settings.set(where.key, db.settings.has(where.key) ? update.value : create.value);
      return {};
    },
  },
  whatsAppChannel: {
    findFirst: async ({ where, select }) => {
      if (where.id !== "admin1") return null;
      return select.evolutionInstanceName ? { id: "admin1", evolutionInstanceName: "admin-instancia" } : { purpose: db.proposito };
    },
  },
  agenteDeAreaEnvio: {
    create: async ({ data }) => {
      // Como el índice único parcial de la migración: un solo envío vivo por número, área y día.
      if (["PENDIENTE", "ENVIADO"].includes(data.estado)) {
        const choca = db.envios.some(
          (e) => e.workspaceId === data.workspaceId && e.area === data.area && e.fecha === data.fecha && e.numero === data.numero && ["PENDIENTE", "ENVIADO"].includes(e.estado),
        );
        if (choca) throw Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
      }
      const fila = { id: `e${db.siguiente++}`, creadoEn: new Date(), ...data };
      db.envios.push(fila);
      return { id: fila.id };
    },
    update: async ({ where, data }) => {
      Object.assign(db.envios.find((e) => e.id === where.id), data);
      return {};
    },
    findMany: async () => db.envios,
  },
  // Página de Alertas (29-oct-2026): una alerta abierta por clave; se refresca en vez de duplicar.
  alertaInterna: {
    findFirst: async ({ where }) => db.alertas.find((a) => a.workspaceId === where.workspaceId && a.clave === where.clave && ["NUEVA", "VISTA"].includes(a.estado)) ?? null,
    create: async ({ data }) => {
      const fila = { id: `al${db.siguiente++}`, estado: "NUEVA", salioPorWhatsApp: false, veces: 1, ...data };
      db.alertas.push(fila);
      return { id: fila.id };
    },
    update: async ({ where, data }) => {
      const fila = db.alertas.find((a) => a.id === where.id);
      for (const [k, v] of Object.entries(data)) fila[k] = v && typeof v === "object" && "increment" in v ? fila[k] + v.increment : v;
      return fila;
    },
    updateMany: async ({ where, data }) => {
      for (const a of db.alertas.filter((x) => x.workspaceId === where.workspaceId && x.clave === where.clave)) Object.assign(a, data);
    },
  },
  agenteDeAreaDia: {
    upsert: async ({ where, create, update }) => {
      const k = where.workspaceId_area_fecha;
      const clave = `${k.workspaceId}|${k.area}|${k.fecha}`;
      const previo = db.dias.get(clave);
      const fila = previo ? { ...previo, ...update, actualizadoEn: new Date() } : { id: `d${db.siguiente++}`, ...create, actualizadoEn: new Date() };
      db.dias.set(clave, fila);
      return fila;
    },
    findUnique: async ({ where }) => {
      const k = where.workspaceId_area_fecha;
      return db.dias.get(`${k.workspaceId}|${k.area}|${k.fecha}`) ?? null;
    },
    findMany: async () => [...db.dias.values()].sort((a, b) => (a.fecha < b.fecha ? 1 : -1)),
  },
  workspaceMember: {
    findFirst: async ({ where }) => MEMBRESIAS.get(`${where.workspaceId}:${where.userId}`) ?? null,
    findMany: async () => USUARIOS.map((user) => ({ user })),
  },
  user: { findMany: async ({ where }) => USUARIOS.filter((u) => where.id.in.includes(u.id)) },
  // Agente de Seguimiento: sin chats abiertos; los toques del día salen de db.seguimientos.
  conversation: {
    findMany: async () => {
      if (db.seguimientoFalla) throw new Error("sin base");
      return db.chatsSeg;
    },
  },
  embudoLead: { findMany: async () => db.leadsSeg },
  ventaDePauta: { findMany: async () => db.ventasSeg },
  seguimientoDelAgente: {
    findMany: async ({ where }) => {
      if (db.seguimientoFalla) throw new Error("sin base");
      return db.seguimientos.filter((fila) => fila.fecha === where.fecha);
    },
    count: async () => db.seguimientos.length,
  },
  // Solo el historial de etapas devuelve filas (los chats calientes de María); el resto de lecturas sale vacío.
  $queryRaw: async (consulta) => {
    if (db.leadsFalla) throw new Error("sin base");
    const sql = String(consulta?.[0]?.join?.("") ?? "");
    if (sql.includes('FROM "EmbudoLead" el')) return db.filasEmbudo;
    if (sql.includes('public."Message"')) return db.mensajesSeg;
    return (sql.includes('"HistorialEtapa"') ? db.cambiosDeEtapa : []);
  },
};

const mocks = {
  "@/lib/prisma": { prisma },
  "@prisma/client": { Prisma: { sql: (...a) => a, join: (x) => x, DbNull: "DbNull" } },
  react: { cache: (f) => f },
  "@/lib/cache-de-permisos": {
    cacheDeSupervisoras: { obtener: (_c, fn) => fn(), invalidar: () => {}, vaciar: () => {} },
    cacheDeAcceso: { obtener: (_c, fn) => fn(), invalidar: () => {}, vaciar: () => {} },
    cacheDeCanales: { obtener: (_c, fn) => fn(), invalidar: () => {}, vaciar: () => {} },
    invalidarTrasEscritura: () => {},
  },
  "@/lib/sincronizacion-gestion": { leerConexionConGestion: async () => db.gestion },
  "@/lib/web-push": { sendPushToUser: async () => 0 },
  "@/lib/evolution": {
    sendEvolutionTextMessageWithReconnect: async (args) => {
      if (db.evolutionFalla) throw new Error("línea caída");
      db.enviados.push(args);
    },
  },
  "@/lib/anti-bloqueo/servicio": { leerConfigAntiBloqueo: async () => ({ avisos: { canalInternoId: null } }) },
  // La demora de la asesora (parte 3), simulada: el servicio real se prueba más abajo con su propia base.
  "@/features/chats/services/demora-de-asesora": {
    leerFotoDeCierre: async (workspaceId, fecha) => {
      if (demora.falla) throw new Error("sin base");
      demora.pedidas.push({ workspaceId, fecha });
      return demora.fotos.get(fecha) ?? null;
    },
    reasignacionesDeLaSemana: async () => {
      if (demora.falla) throw new Error("sin base");
      return demora.semana;
    },
  },
};

const reglas = cargar("src/features/agentes-de-area/dominio/reglas.ts", mocks);
const envios = cargar("src/features/agentes-de-area/servicios/envios.ts", mocks);
const resumenes = cargar("src/features/agentes-de-area/servicios/resumenes.ts", mocks);
const mcp = cargar("src/lib/mcp/agentes-de-area.ts", mocks);
const textoDeHerramientas = fs.readFileSync(path.join(RAIZ, "src/lib/mcp/herramientas.ts"), "utf8");

let pruebas = 0;
const fallas = [];
async function prueba(nombre, fn) {
  try {
    await fn();
    pruebas += 1;
    console.log(`ok - ${nombre}`);
  } catch (error) {
    fallas.push(nombre);
    console.log(`FALLA - ${nombre}\n  ${String(error?.stack ?? error).split("\n").slice(0, 6).join("\n  ")}`);
  }
}

function reiniciar({ activo }) {
  db.envios.length = 0;
  db.alertas.length = 0;
  db.enviados.length = 0;
  db.dias.clear();
  db.evolutionFalla = false;
  db.leadsFalla = false;
  db.seguimientoFalla = false;
  db.seguimientos.length = 0;
  db.filasEmbudo = [];
  db.chatsSeg = [];
  db.mensajesSeg = [];
  db.leadsSeg = [];
  db.ventasSeg = [];
  db.proposito = "ADMIN";
  db.settings.clear();
  db.settings.set(`agente-v3:avisos:${WS}`, JSON.stringify({ canalId: "admin1", destinos: [{ numero: ALEX, soloDe: null }, { numero: `+57 ${MARIA.slice(2, 5)} ${MARIA.slice(5)}`, soloDe: "maria", userId: "maria" }] }));
  if (activo) db.settings.set(`agente-area:ventas:${WS}`, JSON.stringify({ activo: true }));
}
const pedir = (numero, tipo = "ASESORA", texto = "Tu lista del día", extra = {}) => ({ workspaceId: WS, area: "ventas", pedido: { tipo, numero, texto, destinatario: null, ...extra } });

/* ------------------------------------------------------------------ reglas puras */

await prueba("el interruptor: sin valor o con basura está apagado", () => {
  assert.equal(reglas.interpretarInterruptor(undefined), false);
  assert.equal(reglas.interpretarInterruptor("quizás"), false);
  assert.equal(reglas.interpretarInterruptor('{"activo":false}'), false);
  assert.equal(reglas.interpretarInterruptor('{"activo":true}'), true);
});

await prueba("los números se comparan por dígitos y con o sin 57", () => {
  assert.equal(reglas.numeroCanonico("+57 300 111 2233"), ALEX);
  assert.equal(reglas.numeroCanonico("3001112233"), ALEX);
  assert.equal(reglas.estaEnElEquipo("3001112233", [ALEX]), true);
  assert.equal(reglas.estaEnElEquipo(CLIENTE, [ALEX]), false);
  assert.equal(reglas.estaEnElEquipo("", [ALEX]), false);
});

await prueba("el pedido de envío se valida", () => {
  assert.equal(reglas.leerPedidoDeEnvio({ tipo: "otro", numero: ALEX, texto: "x" }).ok, false);
  assert.equal(reglas.leerPedidoDeEnvio({ tipo: "asesora", numero: "123", texto: "x" }).ok, false);
  assert.equal(reglas.leerPedidoDeEnvio({ tipo: "asesora", numero: ALEX, texto: "  " }).ok, false);
  const bueno = reglas.leerPedidoDeEnvio({ tipo: "alexander", numero: ALEX, texto: "hola" });
  assert.equal(bueno.ok, true);
  assert.equal(bueno.pedido.tipo, "ALEXANDER");
});

await prueba("medir los sugeridos y la tasa de cierre", () => {
  const medida = reglas.medirSugeridos([
    { leEscribieron: true, respondio: true, compro: true },
    { leEscribieron: true, respondio: false, compro: false },
    { leEscribieron: false, respondio: true, compro: false },
  ]);
  assert.deepEqual(medida, { sugeridos: 3, leEscribieron: 2, respondieron: 1, compraron: 1 });
  assert.equal(reglas.tasaDeCierre(5, 1000), 0.5);
  assert.equal(reglas.tasaDeCierre(1, 0), null);
});

/* ------------------------------------------------------------------ el servidor decide */

await prueba("mandar a un número de CLIENTE: el servidor lo rechaza, no sale nada y queda bloqueado", async () => {
  reiniciar({ activo: true });
  const r = await envios.mandarWhatsAppAlEquipo(pedir(CLIENTE));
  assert.equal(r.ok, false);
  assert.equal(r.motivo, "ese número no es del equipo");
  assert.equal(db.enviados.length, 0);
  assert.equal(db.envios.length, 1);
  assert.equal(db.envios[0].estado, "BLOQUEADO");
});

await prueba("un cliente se rechaza aunque el interruptor esté apagado", async () => {
  reiniciar({ activo: false });
  const r = await envios.mandarWhatsAppAlEquipo(pedir(CLIENTE, "ALEXANDER"));
  assert.equal(r.motivo, "ese número no es del equipo");
  assert.equal(db.enviados.length, 0);
});

await prueba("con el interruptor apagado no se manda nada", async () => {
  reiniciar({ activo: false });
  const r = await envios.mandarWhatsAppAlEquipo(pedir(ALEX, "ALEXANDER"));
  assert.equal(r.ok, false);
  assert.equal(r.motivo, "interruptor apagado: no se mandó");
  assert.equal(db.enviados.length, 0);
  assert.equal(db.envios[0].estado, "BLOQUEADO");
});

await prueba("Alexander recibe una alerta URGENTE UNA sola vez, por la línea Admin, y corta (2 líneas con el link)", async () => {
  reiniciar({ activo: true });
  const largo = "Cayó la respuesta de los clientes nuevos del libro v292: del 60,1 % al 26,8 %. " + "Detalle largo. ".repeat(40);
  const primero = await envios.mandarWhatsAppAlEquipo(pedir(ALEX, "ALEXANDER", largo, { prioridad: "URGENTE", titulo: "Cayó la respuesta de clientes nuevos (60,1 % → 26,8 %)" }));
  const segundo = await envios.mandarWhatsAppAlEquipo(pedir(ALEX, "ALEXANDER", "Otra vez", { prioridad: "URGENTE" }));
  assert.equal(primero.ok, true);
  assert.equal(segundo.ok, false);
  assert.equal(segundo.motivo, "ya se le mandó hoy");
  assert.equal(db.enviados.length, 1);
  assert.equal(db.enviados[0].instanceName, "admin-instancia");
  assert.equal(db.enviados[0].phoneNumber, ALEX);
  assert.equal(db.enviados[0].text.split("\n").length, 2);
  assert.match(db.enviados[0].text, /^🚨 Urgente: Cayó la respuesta[^\n]*\nVer: https:\/\/app\.aizenbot\.com\/cliente\/alertas$/);
  const guardada = db.alertas.find((a) => a.prioridad === "URGENTE" && a.detalle === largo.trim());
  assert.ok(guardada, "el texto completo queda en la página");
  assert.equal(guardada.origen, "Agente de Ventas");
  assert.equal(guardada.salioPorWhatsApp, true);
});

await prueba("lo que Alexander recibía sin prioridad (o con una que no es urgente) queda SOLO en la página de Alertas", async () => {
  reiniciar({ activo: true });
  const sin = await envios.mandarWhatsAppAlEquipo(pedir(ALEX, "ALEXANDER", "Números de ayer"));
  const media = await envios.mandarWhatsAppAlEquipo(pedir(ALEX, "ALEXANDER", "Algo a medias", { prioridad: "MEDIA" }));
  assert.equal(sin.ok, false);
  assert.equal(sin.soloEnPagina, true);
  assert.equal(media.soloEnPagina, true);
  assert.equal(db.enviados.length, 0, "no sale nada por WhatsApp");
  assert.deepEqual(db.alertas.map((a) => [a.prioridad, a.titulo]), [["MEDIA", "Números de ayer"], ["MEDIA", "Algo a medias"]]);
  // La misma alerta otra vez no se duplica.
  await envios.mandarWhatsAppAlEquipo(pedir(ALEX, "ALEXANDER", "Números de ayer"));
  assert.equal(db.alertas.length, 2);
  assert.equal(db.alertas[0].veces, 2);
  // Después, una urgente del mismo día sí sale (los bloqueados no gastan el "una vez al día").
  const urgente = await envios.mandarWhatsAppAlEquipo(pedir(ALEX, "ALEXANDER", "Cayó algo grave", { prioridad: "URGENTE" }));
  assert.equal(urgente.ok, true);
  assert.equal(db.enviados.length, 1);
});

await prueba("Tecnología = Media (19-nov): un URGENTE del Agente de Sistemas a Alexander queda solo en la página, en Media", async () => {
  reiniciar({ activo: true });
  db.settings.set(`agente-area:sistemas:${WS}`, JSON.stringify({ activo: true }));
  const r = await envios.mandarWhatsAppAlEquipo({ ...pedir(ALEX, "ALEXANDER", "CPU del servidor al 97 % hace 5 min", { prioridad: "URGENTE", titulo: "CPU del servidor alta" }), area: "sistemas" });
  assert.equal(r.ok, false);
  assert.equal(r.soloEnPagina, true);
  assert.equal(db.enviados.length, 0, "no sale por WhatsApp");
  assert.equal(db.alertas.length, 1);
  assert.equal(db.alertas[0].prioridad, "MEDIA");
  assert.equal(db.alertas[0].origen, "Agente de Sistemas");
  // Uno de ventas sigue saliendo Urgente.
  const ventas = await envios.mandarWhatsAppAlEquipo(pedir(ALEX, "ALEXANDER", "Cayó la respuesta de clientes nuevos", { prioridad: "URGENTE" }));
  assert.equal(ventas.ok, true);
  assert.equal(db.enviados.length, 1);
});

await prueba("con el interruptor de alertas apagado, Alexander recibe el mensaje completo como antes", async () => {
  reiniciar({ activo: true });
  db.settings.set(`alertas:solo-urgentes:${WS}`, "false");
  const r = await envios.mandarWhatsAppAlEquipo(pedir(ALEX, "ALEXANDER", "Números de ayer"));
  assert.equal(r.ok, true);
  assert.equal(db.enviados[0].text, "Números de ayer");
  assert.equal(db.alertas.length, 0);
});

await prueba("cada asesora recibe UN solo mensaje: sale el primero y el segundo no", async () => {
  reiniciar({ activo: true });
  const a = await envios.mandarWhatsAppAlEquipo(pedir(MARIA, "ASESORA", "Lista 1"));
  const b = await envios.mandarWhatsAppAlEquipo(pedir(MARIA, "ASESORA", "Lista 2"));
  assert.equal(a.ok, true);
  assert.equal(b.ok, false);
  assert.equal(db.enviados.length, 1);
  assert.equal(db.enviados[0].text, "Lista 1");
});

await prueba("nunca se usa una línea de ventas", async () => {
  reiniciar({ activo: true });
  db.proposito = "SALES";
  const r = await envios.mandarWhatsAppAlEquipo(pedir(ALEX, "ALEXANDER"));
  assert.equal(r.ok, false);
  assert.equal(db.enviados.length, 0);
});

await prueba("si la línea Admin falla, queda 'no salió' y se reintenta sin duplicar", async () => {
  reiniciar({ activo: true });
  db.evolutionFalla = true;
  const falla = await envios.mandarWhatsAppAlEquipo(pedir(MARIA));
  assert.equal(falla.estado, "FALLIDO");
  db.evolutionFalla = false;
  const reintento = await envios.mandarWhatsAppAlEquipo(pedir(MARIA));
  const repetido = await envios.mandarWhatsAppAlEquipo(pedir(MARIA));
  assert.equal(reintento.ok, true);
  assert.equal(repetido.ok, false);
  assert.equal(db.enviados.length, 1);
});

/* ------------------------------------------------------------------ el resumen del día */

await prueba("guardar el resumen dos veces el mismo día deja uno solo", async () => {
  const uno = reglas.leerResumenAGuardar({ fecha: "2026-10-27", resumen: "primero", subagentes: { cerrador: { clientes: 5 } } }, "2026-10-27");
  const dos = reglas.leerResumenAGuardar({ fecha: "2026-10-27", resumen: "segundo", subagentes: { cobrador: { ventas: 2 } } }, "2026-10-27");
  await resumenes.guardarResumenDelDia(WS, "ventas", uno);
  await resumenes.guardarResumenDelDia(WS, "ventas", dos);
  assert.equal(db.dias.size, 1);
  assert.equal(db.dias.get(`${WS}|ventas|2026-10-27`).resumen, "segundo");
});

await prueba("el resumen valida la fecha y los subagentes", () => {
  assert.throws(() => reglas.leerResumenAGuardar({ fecha: "27/10/2026" }, "2026-10-27"));
  assert.throws(() => reglas.leerResumenAGuardar({ subagentes: [1] }, "2026-10-27"));
  const r = reglas.leerResumenAGuardar({ sugeridos: [{ asesora: "María", numero: "+57 300", conversacionId: "c1" }, { cliente: "sin asesora" }] }, "2026-10-27");
  assert.equal(r.fecha, "2026-10-27");
  assert.equal(r.sugeridos.length, 1);
});

/* ------------------------------------------------------------------ las herramientas MCP */

await prueba("las herramientas de Ventas y de Marketing están en la lista del MCP", () => {
  // herramientas.ts arrastra medio sistema: se comprueba que registre y ejecute el grupo.
  assert.ok(textoDeHerramientas.includes("...HERRAMIENTAS_MCP_AGENTES_DE_AREA"));
  assert.ok(textoDeHerramientas.includes("esHerramientaDeAgentesDeArea(nombre)"));
  const nombres = mcp.HERRAMIENTAS_MCP_AGENTES_DE_AREA.map((h) => h.name);
  for (const n of ["numeros_de_ventas", "guardar_resumen_del_dia", "mandar_whatsapp_al_equipo", "agente_de_ventas"]) assert.ok(nombres.includes(n), n);
  const lectura = mcp.HERRAMIENTAS_MCP_AGENTES_DE_AREA.filter((h) => h.annotations.readOnlyHint).map((h) => h.name).sort();
  assert.deepEqual(lectura, ["agente_de_marketing", "agente_de_sistemas", "agente_de_ventas", "cerebro_del_area", "numeros_de_marketing", "numeros_de_ventas", "revision_de_sistemas"]);
});

await prueba("por el MCP: sin permiso no se puede ni leer ni mandar", async () => {
  reiniciar({ activo: true });
  await assert.rejects(mcp.ejecutarHerramientaMcpAgentesDeArea("agente_de_ventas", {}, { workspaceId: WS, userId: "intruso" }), /permiso/);
  await assert.rejects(mcp.ejecutarHerramientaMcpAgentesDeArea("mandar_whatsapp_al_equipo", { tipo: "asesora", numero: ALEX, texto: "x" }, { workspaceId: WS, userId: "intruso" }), /permiso/);
  assert.equal(db.enviados.length, 0);
});

await prueba("por el MCP: un número de cliente es rechazado y agente_de_ventas lo muestra", async () => {
  reiniciar({ activo: false });
  const contexto = { workspaceId: WS, userId: "alex" };
  const r = await mcp.ejecutarHerramientaMcpAgentesDeArea("mandar_whatsapp_al_equipo", { tipo: "asesora", numero: CLIENTE, texto: "hola" }, contexto);
  assert.equal(r.se_mando, false);
  assert.equal(r.motivo, "ese número no es del equipo");
  const g = await mcp.ejecutarHerramientaMcpAgentesDeArea("guardar_resumen_del_dia", { fecha: "2026-10-27", es_prueba: true, resumen: "Prueba" }, contexto);
  assert.equal(g.guardado, true);
  const ver = await mcp.ejecutarHerramientaMcpAgentesDeArea("agente_de_ventas", { fecha: "2026-10-27" }, contexto);
  assert.equal(ver.interruptor, "apagado");
  assert.equal(ver.resumen_del_dia.es_prueba, true);
  assert.equal(db.enviados.length, 0);
});

/* ------------------------------------------------------------------ tasa de respuesta a la bienvenida */

const lead = (extra = {}) => ({ dia: "2026-10-26", canalId: "v1", proposito: "SALES", linea: "Ventas 1", anuncioId: "a1", anuncioTitulo: "Camillas", mensajes: 1, minutosAlSegundo: null, ...extra });

await prueba("bienvenida: un lead con un solo mensaje no cuenta como respondido; con dos o más sí", async () => {
  const m = reglas.medirRespuestaBienvenida([lead(), lead({ mensajes: 2, minutosAlSegundo: 5 }), lead({ mensajes: 4, minutosAlSegundo: 300 }), lead()]);
  assert.equal(m.leads, 4);
  assert.equal(m.respondieron, 2);
  assert.equal(m.respondieronPorCiento, 50);
  assert.equal(m.cumpleMeta, false);
  assert.equal(m.metaPorCiento, 60);
});

await prueba("bienvenida: en menos de 2 horas, y justo en el límite no cuenta", async () => {
  const m = reglas.medirRespuestaBienvenida([
    lead({ mensajes: 2, minutosAlSegundo: 119.9 }),
    lead({ mensajes: 2, minutosAlSegundo: 120 }),
    lead({ mensajes: 2, minutosAlSegundo: 0.5 }),
  ]);
  assert.equal(m.respondieron, 3);
  assert.equal(m.respondieronEnMenosDe2h, 2);
  assert.equal(m.menosDe2hPorCiento, 66.7);
  assert.equal(m.cumpleMeta, true);
});

await prueba("bienvenida: un día sin leads da sin dato (null), no 0 %", async () => {
  const m = reglas.medirRespuestaBienvenida([]);
  assert.equal(m.respondieronPorCiento, null);
  assert.equal(m.menosDe2hPorCiento, null);
  assert.equal(m.cumpleMeta, null);
  assert.match(reglas.lineaDeRespuestaBienvenida(m), /sin dato/);
  const serie = reglas.serieDeRespuestaBienvenida([lead({ mensajes: 3, minutosAlSegundo: 10 })], "2026-10-27");
  assert.equal(serie.length, 14);
  assert.equal(serie[13].fecha, "2026-10-27");
  assert.equal(serie[13].respondieronPorCiento, null);
  assert.equal(serie[12].fecha, "2026-10-26");
  assert.equal(serie[12].respondieronPorCiento, 100);
  assert.equal(serie[0].fecha, "2026-10-14");
});

await prueba("bienvenida: cuenta a todos los leads sin importar su etapa; la línea Admin no entra; por línea y por anuncio", async () => {
  const leads = [
    lead({ mensajes: 2, minutosAlSegundo: 10 }),
    lead({ linea: "Ventas 2", canalId: "v2", anuncioId: null, anuncioTitulo: null }),
    lead({ canalId: "admin", proposito: "ADMIN", linea: "Admin", mensajes: 5, minutosAlSegundo: 1 }),
    lead({ canalId: reglas.CANAL_ADMIN_ID, proposito: null, linea: "Admin 2", mensajes: 5, minutosAlSegundo: 1 }),
  ];
  const dia = reglas.serieDeRespuestaBienvenida(leads, "2026-10-26").at(-1);
  assert.equal(dia.leads, 2);
  assert.equal(dia.respondieron, 1);
  assert.deepEqual(dia.porLinea.map((l) => [l.linea, l.leads]).sort(), [["Ventas 1", 1], ["Ventas 2", 1]]);
  const sin = dia.porAnuncio.find((a) => a.anuncioId === null);
  assert.equal(sin.anuncio, "Sin anuncio");
  assert.equal(sin.leads, 1);
});

const seg = (minutosDesdeElPrimero, minutosDeclarados = null) => ({ minutosDesdeElPrimero, minutosDeclarados });

await prueba("bienvenida: separa respondió la bienvenida, recuperados por seguimiento y nunca respondieron; suman el total", async () => {
  const leads = [
    lead({ mensajes: 2, minutosAlSegundo: 5, seguimientos: [seg(15, 15)] }), // respondió antes del seguimiento
    lead({ mensajes: 2, minutosAlSegundo: 7 }), // sin eventos
    lead({ mensajes: 2, minutosAlSegundo: 20, seguimientos: [seg(15, 15)] }), // recuperado por 15 min
    lead({ mensajes: 3, minutosAlSegundo: 70, seguimientos: [seg(15, 15), seg(60, 60)] }), // recuperado por 1 hora
    lead({ mensajes: 3, minutosAlSegundo: 1500, seguimientos: [seg(15, 15), seg(60, 60), seg(1440, 1440)] }), // recuperado por 1 día
    lead({ mensajes: 2, minutosAlSegundo: 40, seguimientos: [seg(20)] }), // motor viejo: franja 15 min
    lead({ mensajes: 2, minutosAlSegundo: 200, seguimientos: [seg(120)] }), // motor viejo: franja 1 hora
    lead({ mensajes: 2, minutosAlSegundo: 90, seguimientos: [seg(30, 45)] }), // minutos raros: otro
    lead({ seguimientos: [seg(15, 15), seg(60, 60)] }), // nunca respondió
    lead(), // nunca respondió, sin eventos
    lead({ canalId: "admin", proposito: "ADMIN", linea: "Admin", mensajes: 5, minutosAlSegundo: 1, seguimientos: [seg(1, 15)] }), // Admin no entra
  ];
  const m = reglas.medirRespuestaBienvenida(leads);
  assert.equal(m.leads, 10);
  assert.equal(m.respondieronLaBienvenida, 2);
  assert.deepEqual(m.recuperadosPorSeguimiento, { min15: 2, hora1: 2, dia1: 1, otro: 1 });
  assert.equal(m.recuperados, 6);
  assert.equal(m.nuncaRespondieron, 2);
  assert.equal(m.respondieronLaBienvenida + m.recuperados + m.nuncaRespondieron, m.leads);
  // Los campos viejos no cambian: respondieron = todos los de 2+ mensajes.
  assert.equal(m.respondieron, 8);
  assert.equal(m.respondieronEnMenosDe2h, 6);
  const dia = reglas.serieDeRespuestaBienvenida(leads, "2026-10-26").at(-1);
  assert.equal(dia.recuperadosPorSeguimiento.dia1, 1);
  assert.equal(dia.porLinea[0].respondieronLaBienvenida + dia.porLinea[0].recuperados + dia.porLinea[0].nuncaRespondieron, dia.porLinea[0].leads);
  assert.match(reglas.lineaDeRespuestaBienvenida(m), /1 día: 1/);
  const vacio = reglas.medirRespuestaBienvenida([]);
  assert.equal(vacio.nuncaRespondieronPorCiento, null);
  assert.equal(vacio.recuperadosPorSeguimiento.dia1, 0);
});

await prueba("bienvenida: numeros_de_ventas trae el campo y, si falla la lectura, solo esa parte sale en no_se_pudo_leer", async () => {
  reiniciar({ activo: true });
  const r = await mcp.ejecutarHerramientaMcpAgentesDeArea("numeros_de_ventas", { fecha: "2026-10-26" }, { workspaceId: WS, userId: "alex" });
  assert.ok("tasa_respuesta_bienvenida" in r);
  assert.ok(Array.isArray(r.por_asesora));
  assert.equal(db.enviados.length, 0);
});

await prueba("leads nuevos: numeros_de_ventas trae el bloque y, si la lectura falla, avisa en no_se_pudo_leer y el resto sale", async () => {
  reiniciar({ activo: true });
  const bueno = await mcp.ejecutarHerramientaMcpAgentesDeArea("numeros_de_ventas", { fecha: "2026-10-26" }, { workspaceId: WS, userId: "alex" });
  assert.equal(bueno.leads_nuevos.total, 0);
  assert.equal(bueno.leads_nuevos.por_linea.solo_ventas, 0);
  db.leadsFalla = true;
  const r = await mcp.ejecutarHerramientaMcpAgentesDeArea("numeros_de_ventas", { fecha: "2026-10-26" }, { workspaceId: WS, userId: "alex" });
  assert.equal(r.leads_nuevos, null);
  assert.ok(r.no_se_pudo_leer.some((e) => e.startsWith("leads nuevos:")));
  assert.ok(Array.isArray(r.por_asesora) && r.total && Array.isArray(r.advertencias));
  db.leadsFalla = false;
});

const reporteDel26 = async () => {
  reiniciar({ activo: true });
  db.cambiosDeEtapa = ["a", "b"].map((k, i) => ({
    conversationId: `c${i}`, contactId: k, asesoraId: "maria", etapaNueva: i ? "NEGOCIACION" : "PROPUESTA", proposito: "SALES", canalId: "ventas1",
  }));
  return mcp.ejecutarHerramientaMcpAgentesDeArea("numeros_de_ventas", { fecha: "2026-10-26" }, { workspaceId: WS, userId: "alex" });
};
const fetchReal = globalThis.fetch;
const conGestion = async (respuesta, fn) => {
  globalThis.fetch = async () => respuesta();
  try {
    return await fn();
  } finally {
    globalThis.fetch = fetchReal;
  }
};
const json = (cuerpo, status = 200) => new Response(JSON.stringify(cuerpo), { status, headers: { "content-type": "application/json" } });
const fila = (r, nombre) => r.por_asesora.find((f) => f.asesora.startsWith(nombre));

await prueba("26-oct con Gestión: María 0 cotizaciones y 2 chats calientes, Yair 1 e Ingrid 1", async () => {
  const r = await conGestion(
    () => json({ cotizaciones: [{ numero: "COT-00150", vendedora: "Yair Silvera" }, { numero: "COT-00151", vendedora: "Ingrid Sanchez" }] }),
    reporteDel26,
  );
  assert.equal(fila(r, "María").cotizaciones, 0);
  assert.equal(fila(r, "María").chatsCalientes, 2);
  assert.equal(fila(r, "Yair").cotizaciones, 1);
  assert.equal(fila(r, "Ingrid").cotizaciones, 1);
  assert.equal(r.total.cotizaciones, 2);
  assert.equal(r.total.chatsCalientes, 2);
  assert.equal(r.no_se_pudo_leer, undefined);
});
await prueba("una vendedora de Gestión sin asesora en el CRM sale en su propia fila", async () => {
  const r = await conGestion(() => json({ cotizaciones: [{ vendedora: "Laura Pérez" }] }), reporteDel26);
  assert.equal(fila(r, "Laura Pérez").cotizaciones, 1);
  assert.equal(r.total.cotizaciones, 1);
});
await prueba("Gestión caída: cotizaciones null y aviso en no_se_pudo_leer (no se muestra el número viejo)", async () => {
  const r = await conGestion(() => json({}, 500), reporteDel26);
  assert.equal(fila(r, "María").cotizaciones, null);
  assert.equal(fila(r, "María").chatsCalientes, 2);
  assert.equal(r.total.cotizaciones, null);
  assert.ok(r.no_se_pudo_leer.some((a) => a.includes("Gestión")));
});

// ---- Demora de las asesoras (parte 3): el campo de numeros_de_ventas ----
const semanaDeEjemplo = {
  desde: "2026-11-03T12:00:00.000Z",
  hasta: "2026-11-10T12:00:00.000Z",
  total: 3,
  porQuienSeDemoro: [{ asesora: "María Bautista", cuenta: 2 }, { asesora: "Yair Silvera", cuenta: 1 }],
  porQuienRecibio: [{ asesora: "Ingrid Sánchez", cuenta: 3 }],
  conMensajeDeLaAnterior: 1,
};
function reiniciarDemora() {
  demora.falla = false;
  demora.fotos.clear();
  demora.pedidas.length = 0;
  demora.semana = semanaDeEjemplo;
}

await prueba("demora: numeros_de_ventas trae cierre_del_dia de la fecha pedida y reasignaciones_7_dias", async () => {
  reiniciar({ activo: true });
  reiniciarDemora();
  demora.fotos.set("2026-10-26", { fecha: "2026-10-26", total: 3, sinAsignar: 1, porAsesora: [{ asesora: "María Bautista", cuenta: 2 }] });
  const r = await mcp.ejecutarHerramientaMcpAgentesDeArea("numeros_de_ventas", { fecha: "2026-10-26" }, { workspaceId: WS, userId: "alex" });
  assert.deepEqual(demora.pedidas, [{ workspaceId: WS, fecha: "2026-10-26" }]);
  assert.deepEqual(r.demora_de_asesoras.cierre_del_dia, {
    fecha: "2026-10-26",
    total: 3,
    sin_asignar: 1,
    por_asesora: [{ asesora: "María Bautista", chats: 2 }],
  });
  assert.deepEqual(r.demora_de_asesoras.reasignaciones_7_dias, {
    desde: "2026-11-03T12:00:00.000Z",
    hasta: "2026-11-10T12:00:00.000Z",
    total: 3,
    por_quien_se_demoro: [{ asesora: "María Bautista", veces: 2 }, { asesora: "Yair Silvera", veces: 1 }],
    por_quien_recibio: [{ asesora: "Ingrid Sánchez", veces: 3 }],
    con_mensaje_de_la_anterior: 1,
  });
  assert.equal(db.enviados.length, 0);
});

await prueba("demora: un día sin foto sale null en cierre_del_dia (y no es un error)", async () => {
  reiniciar({ activo: true });
  reiniciarDemora();
  const r = await mcp.ejecutarHerramientaMcpAgentesDeArea("numeros_de_ventas", { fecha: "2026-10-25" }, { workspaceId: WS, userId: "alex" });
  assert.equal(r.demora_de_asesoras.cierre_del_dia, null);
  assert.equal(r.demora_de_asesoras.reasignaciones_7_dias.total, 3);
  assert.ok(!(r.no_se_pudo_leer ?? []).some((e) => e.includes("cierre") || e.includes("reasignaciones")));
});

await prueba("demora: si la lectura falla, sale null, se anota en no_se_pudo_leer y los demás números salen", async () => {
  reiniciar({ activo: true });
  reiniciarDemora();
  demora.falla = true;
  const r = await mcp.ejecutarHerramientaMcpAgentesDeArea("numeros_de_ventas", { fecha: "2026-10-26" }, { workspaceId: WS, userId: "alex" });
  assert.deepEqual(r.demora_de_asesoras, { cierre_del_dia: null, reasignaciones_7_dias: null });
  assert.ok(r.no_se_pudo_leer.some((e) => e.startsWith("chats esperando al cierre:")));
  assert.ok(r.no_se_pudo_leer.some((e) => e.startsWith("reasignaciones por demora:")));
  assert.ok(Array.isArray(r.por_asesora) && r.total && "leads_nuevos" in r && Array.isArray(r.advertencias));
  demora.falla = false;
});

await prueba("demora: la descripción de numeros_de_ventas explica demora_de_asesoras", async () => {
  const herramienta = mcp.HERRAMIENTAS_MCP_AGENTES_DE_AREA.find((h) => h.name === "numeros_de_ventas");
  assert.ok(herramienta.description.includes("`demora_de_asesoras`"));
  assert.ok(herramienta.description.includes("`cierre_del_dia`") && herramienta.description.includes("`reasignaciones_7_dias`"));
  assert.ok(herramienta.description.includes("null si ese día no hay foto"));
});

// ---- Demora de las asesoras (parte 3): el servicio real, con una base de mentira propia ----
const baseDemora = {
  settings: new Map(),
  lineas: [],
  espera: new Map(),
  esperaFalla: new Set(),
  notas: [],
  consultasDeNotas: [],
  mensajes: [],
  consultasCrudas: [],
  activas: [],
  asignaciones: [],
  notasCreadas: [],
  pushes: [],
};
const USUARIOS_DEMORA = [
  { id: "maria", name: "María Bautista", email: null },
  { id: "yair", name: "  ", email: "yair@x.test" },
  { id: "ingrid", name: "Ingrid Sánchez", email: null },
];
const prismaDemora = {
  appSetting: {
    findUnique: async ({ where }) => (baseDemora.settings.has(where.key) ? { key: where.key, value: baseDemora.settings.get(where.key) } : null),
    findMany: async ({ where }) => {
      if (where.key.in) return where.key.in.filter((k) => baseDemora.settings.has(k)).map((key) => ({ key }));
      return [...baseDemora.settings].filter(([k]) => k.startsWith(where.key.startsWith)).map(([key, value]) => ({ key, value }));
    },
    upsert: async ({ where, create, update }) => {
      baseDemora.settings.set(where.key, baseDemora.settings.has(where.key) ? update.value : create.value);
      return {};
    },
    deleteMany: async ({ where }) => {
      baseDemora.settings.delete(where.key);
      return { count: 1 };
    },
  },
  whatsAppChannel: {
    findMany: async ({ where }) =>
      baseDemora.lineas.filter((l) => l.purpose === where.purpose && (!where.workspaceId || l.workspaceId === where.workspaceId)),
  },
  message: {
    findMany: async ({ where }) => {
      baseDemora.consultasDeNotas.push(where);
      return baseDemora.notas
        .filter((n) => n.workspaceId === where.workspaceId && n.type === where.type && n.createdAt >= where.createdAt.gte && n.createdAt <= where.createdAt.lte)
        .filter((n) => n.rawPayload?.[where.rawPayload.path[0]] === where.rawPayload.equals)
        .map((n) => ({ rawPayload: n.rawPayload }));
    },
  },
  user: { findMany: async ({ where }) => USUARIOS_DEMORA.filter((u) => where.id.in.includes(u.id)) },
  // Lo que usa la reasignación de revisarDemorasDeAsesoras (pruebas "reloj: ... 12 min").
  workspaceMember: {
    findMany: async ({ where }) => (where.role ? [{ userId: "alex" }] : where.userId.in.map((userId) => ({ userId }))),
  },
  conversation: {
    findMany: async ({ where }) => where.id.in.map((id) => ({ id, noReasignarAt: null, contact: { crmStage: null } })),
    findUnique: async ({ where }) => ({ channelId: "v1", contactId: `k-${where.id}`, contact: { name: "Clienta Uno", phoneNumber: "573000000001" } }),
    updateMany: async ({ where, data }) => {
      baseDemora.asignaciones.push({ id: where.id, de: where.assignedToUserId, a: data.assignedToUserId });
      return { count: 1 };
    },
  },
  // Prisma.sql de mentira da [textos, ...valores]; cada consulta cruda se responde aplicando a mano su regla.
  $queryRaw: async (consulta) => {
    baseDemora.consultasCrudas.push(consulta);
    const texto = consulta[0].join("");
    // sqlRemitentesManualesDeLosChats: [textos, workspaceId, chatIds].
    if (texto.includes("SELECT DISTINCT")) {
      const [, workspaceId, chatIds] = consulta;
      const pares = baseDemora.mensajes
        .filter(
          (m) =>
            m.workspaceId === workspaceId &&
            chatIds.includes(m.conversationId) &&
            m.direction === "OUTBOUND" &&
            m.type !== "SYSTEM" &&
            m.status !== "FAILED" &&
            m.failedAt == null &&
            m.isStatusBroadcast === false &&
            m.rawPayload?.source === "manual" &&
            m.rawPayload?.enviadoPorUserId != null,
        )
        .map((m) => `${m.conversationId}|${m.rawPayload.enviadoPorUserId}`);
      return [...new Set(pares)].map((par) => ({ conversationId: par.split("|")[0], enviadoPorUserId: par.split("|")[1] }));
    }
    // sqlActivasDelNegocio: las activas de la prueba.
    if (texto.includes("GROUP BY")) return baseDemora.activas;
    // sqlReasignacionesConMensajeDeLaAnterior: [textos, workspaceId, desde, hasta, origen].
    const [, workspaceId, desde, hasta, origen] = consulta;
    const escribioAntes = (n) =>
      baseDemora.mensajes.some(
        (m) =>
          m.workspaceId === n.workspaceId &&
          m.conversationId === n.conversationId &&
          m.direction === "OUTBOUND" &&
          m.createdAt < n.createdAt &&
          m.type !== "SYSTEM" &&
          m.status !== "FAILED" &&
          m.failedAt == null &&
          m.isStatusBroadcast === false &&
          m.rawPayload?.source === "manual" &&
          m.rawPayload?.enviadoPorUserId === n.rawPayload?.reasignadoDeUserId,
      );
    const cuenta = baseDemora.notas.filter(
      (n) => n.workspaceId === workspaceId && n.type === "SYSTEM" && n.createdAt >= desde && n.createdAt <= hasta && n.rawPayload?.origen === origen && escribioAntes(n),
    ).length;
    return [{ cuenta }];
  },
};
const servicioDemora = cargar("src/features/chats/services/demora-de-asesora.ts", {
  ...mocks,
  "@/lib/prisma": { prisma: prismaDemora },
  "@/lib/web-push": {
    sendPushToUser: async ({ userId, payload }) => {
      baseDemora.pushes.push({ userId, ...payload });
      return 1;
    },
  },
  "@/lib/channel-collaborators": { calcularReparto: (metadata) => metadata?.reparto ?? [] },
  "@/lib/conversation-activity": {
    recordConversationActivity: async (nota) => {
      baseDemora.notasCreadas.push(nota);
    },
  },
  "@/lib/en-linea": { filtrarSinPausaManual: async (_workspaceId, ids) => new Set(ids) },
  "@/lib/horario-de-reparto": {
    filtrarPorHorario: async (_workspaceId, ids) => ids,
    leerHorariosDeReparto: async () => ({}),
    recibeEnEsteMomento: () => true,
  },
  "./espera-de-chats": {
    cargarEsperaDelNegocio: async (workspaceId) => {
      if (baseDemora.esperaFalla.has(workspaceId)) throw new Error("consulta caída");
      return baseDemora.espera.get(workspaceId) ?? [];
    },
    esperaDelNegocio: async (workspaceId) => baseDemora.espera.get(workspaceId) ?? [],
  },
});
const enBogota = (fechaHora) => new Date(`${fechaHora}-05:00`);
function reiniciarBaseDemora() {
  baseDemora.settings.clear();
  baseDemora.lineas = [
    { workspaceId: "ws1", purpose: "SALES" },
    { workspaceId: "ws1", purpose: "SALES" },
    { workspaceId: "ws2", purpose: "SALES" },
    { workspaceId: "ws3", purpose: "ADMIN" },
  ];
  baseDemora.espera.clear();
  baseDemora.esperaFalla.clear();
  baseDemora.notas = [];
  baseDemora.consultasDeNotas.length = 0;
  baseDemora.mensajes = [];
  baseDemora.consultasCrudas.length = 0;
  baseDemora.activas = [];
  baseDemora.asignaciones.length = 0;
  baseDemora.notasCreadas.length = 0;
  baseDemora.pushes.length = 0;
  baseDemora.espera.set("ws1", [
    { key: "agent:c1", desde: enBogota("2026-11-08T22:00:00").getTime(), assignedToUserId: "maria", segundoAsesorId: null, channelId: "v1", oficial: false },
    { key: "agent:c2", desde: enBogota("2026-11-08T22:50:00").getTime(), assignedToUserId: "maria", segundoAsesorId: null, channelId: "v1", oficial: false },
    { key: "agent:c3", desde: enBogota("2026-11-08T21:00:00").getTime(), assignedToUserId: null, segundoAsesorId: null, channelId: "v1", oficial: false },
    { key: "agent:c4", desde: enBogota("2026-11-08T22:58:00").getTime(), assignedToUserId: "yair", segundoAsesorId: null, channelId: "v1", oficial: false },
  ]);
}
const CLAVE_WS1 = "chats:demora-asesora:cierre:ws1:2026-11-08";

await prueba("foto del cierre: antes de las 23:00 no guarda nada", async () => {
  reiniciarBaseDemora();
  assert.equal(await servicioDemora.guardarFotoDeCierre(enBogota("2026-11-08T22:59:00")), 0);
  assert.equal(baseDemora.settings.size, 0);
});

await prueba("foto del cierre: a las 23:00 guarda una por negocio con línea de ventas, con la regla APAGADA", async () => {
  reiniciarBaseDemora();
  // Sin fila de configuración (= regla apagada): igual se guarda.
  assert.equal(await servicioDemora.guardarFotoDeCierre(enBogota("2026-11-08T23:00:00")), 2);
  const foto = JSON.parse(baseDemora.settings.get(CLAVE_WS1));
  assert.deepEqual({ ...foto, guardadoEn: undefined }, { total: 3, porAsesora: { maria: 2 }, sinAsignar: 1, guardadoEn: undefined });
  assert.equal(foto.guardadoEn, "2026-11-09T04:00:00.000Z");
  assert.deepEqual(JSON.parse(baseDemora.settings.get("chats:demora-asesora:cierre:ws2:2026-11-08")).total, 0);
  assert.equal(baseDemora.settings.has("chats:demora-asesora:cierre:ws3:2026-11-08"), false);
});

await prueba("foto del cierre: una sola vez por negocio y día (la vuelta de las 23:01 no la pisa)", async () => {
  reiniciarBaseDemora();
  await servicioDemora.guardarFotoDeCierre(enBogota("2026-11-08T23:00:00"));
  const primera = baseDemora.settings.get(CLAVE_WS1);
  baseDemora.espera.set("ws1", []);
  assert.equal(await servicioDemora.guardarFotoDeCierre(enBogota("2026-11-08T23:01:00")), 0);
  assert.equal(baseDemora.settings.get(CLAVE_WS1), primera);
});

await prueba("foto del cierre: si un negocio falla, los demás se guardan y la vuelta siguiente lo reintenta", async () => {
  reiniciarBaseDemora();
  baseDemora.esperaFalla.add("ws1");
  const errorReal = console.error;
  console.error = () => {};
  try {
    assert.equal(await servicioDemora.guardarFotoDeCierre(enBogota("2026-11-08T23:00:00")), 1);
  } finally {
    console.error = errorReal;
  }
  assert.equal(baseDemora.settings.has(CLAVE_WS1), false);
  baseDemora.esperaFalla.clear();
  assert.equal(await servicioDemora.guardarFotoDeCierre(enBogota("2026-11-08T23:01:00")), 1);
  assert.equal(JSON.parse(baseDemora.settings.get(CLAVE_WS1)).total, 3);
});

await prueba("reloj: revisarDemorasDeAsesoras guarda la foto a las 23:00 y un fallo de la foto no lo tumba", async () => {
  reiniciarBaseDemora();
  const r = await servicioDemora.revisarDemorasDeAsesoras(enBogota("2026-11-08T23:00:00"));
  assert.equal(r.fotosDeCierre, 2);
  assert.equal(r.negocios, 0);
  assert.equal(r.yaAtendidos, 0);
  reiniciarBaseDemora();
  const original = prismaDemora.whatsAppChannel.findMany;
  prismaDemora.whatsAppChannel.findMany = async () => {
    throw new Error("base caída");
  };
  const errorReal = console.error;
  console.error = () => {};
  try {
    const caido = await servicioDemora.revisarDemorasDeAsesoras(enBogota("2026-11-08T23:00:00"));
    assert.equal(caido.fotosDeCierre, 0);
    assert.equal(caido.errores, 0);
  } finally {
    console.error = errorReal;
    prismaDemora.whatsAppChannel.findMany = original;
  }
});

// Un chat de María con 12 min de espera a las 10:00 (regla prendida a las 9:00, Ingrid activa).
function prepararChatDeDoceMinutos(mensajes) {
  reiniciarBaseDemora();
  baseDemora.settings.set("chats:demora-asesora:config:ws1", JSON.stringify({ activo: true }));
  baseDemora.settings.set("chats:demora-asesora:arranque:ws1", enBogota("2026-11-09T09:00:00").toISOString());
  baseDemora.lineas = [{ id: "v1", workspaceId: "ws1", purpose: "SALES", metadata: { reparto: ["maria", "ingrid"] } }];
  baseDemora.espera.set("ws1", [
    { key: "agent:c1", desde: enBogota("2026-11-09T09:48:00").getTime(), assignedToUserId: "maria", segundoAsesorId: null, channelId: "v1", oficial: false },
  ]);
  baseDemora.activas = [{ userId: "ingrid", ultimo: enBogota("2026-11-09T09:58:00") }];
  const mensaje = (minuto, rawPayload, extra = {}) => ({
    workspaceId: "ws1",
    conversationId: "c1",
    direction: "OUTBOUND",
    type: "TEXT",
    status: "SENT",
    failedAt: null,
    isStatusBroadcast: false,
    createdAt: enBogota(`2026-11-09T09:${minuto}:00`),
    rawPayload,
    ...extra,
  });
  baseDemora.mensajes = mensajes(mensaje);
}
const RESULTADO_BASE = { negocios: 1, revisados: 1, avisados: 0, fueraDeHorario: 0, paraReasignar: 1, sinActiva: 0, topeAlcanzado: 0, conCandado: 0, errores: 0, fotosDeCierre: 0 };

await prueba("reloj: 12 min de espera con un mensaje manual de su asesora actual no se reasigna (yaAtendidos)", async () => {
  prepararChatDeDoceMinutos((mensaje) => [
    mensaje("20", { source: "manual", enviadoPorUserId: "maria" }),
    mensaje("30", { source: "api" }),
  ]);
  const r = await servicioDemora.revisarDemorasDeAsesoras(enBogota("2026-11-09T10:00:00"));
  assert.deepEqual(r, { ...RESULTADO_BASE, reasignados: 0, yaAtendidos: 1 });
  assert.deepEqual(baseDemora.asignaciones, [], "no se escribió la asignación");
  assert.deepEqual(baseDemora.notasCreadas, [], "no se creó la nota");
  assert.deepEqual(baseDemora.pushes, [], "no se avisó a nadie (ni a los jefes)");
  assert.equal(baseDemora.settings.has("chats:demora-asesora:sin-activa:c1"), false);
  // Una sola consulta de remitentes, solo con el chat que pasó los 10 min.
  const remitentes = baseDemora.consultasCrudas.filter((c) => c[0].join("").includes("SELECT DISTINCT"));
  assert.equal(remitentes.length, 1);
  assert.deepEqual(remitentes[0].slice(1), ["ws1", ["c1"]]);
});

await prueba("reloj: el mismo chat sin mensaje manual de ella (solo bot o seguimiento) se reasigna como hoy", async () => {
  prepararChatDeDoceMinutos((mensaje) => [
    mensaje("20", { source: "api" }),
    mensaje("25", { source: "follow" }),
    mensaje("30", { source: "agente-v3-seguimiento" }),
    // Manual de María pero fallido: no cuenta.
    mensaje("35", { source: "manual", enviadoPorUserId: "maria" }, { status: "FAILED" }),
  ]);
  const r = await servicioDemora.revisarDemorasDeAsesoras(enBogota("2026-11-09T10:00:00"));
  assert.deepEqual(r, { ...RESULTADO_BASE, reasignados: 1, yaAtendidos: 0 });
  assert.deepEqual(baseDemora.asignaciones, [{ id: "c1", de: "maria", a: "ingrid" }]);
  assert.equal(baseDemora.notasCreadas.length, 1);
  assert.equal(baseDemora.notasCreadas[0].origen, "reasignacion-por-demora");
  assert.deepEqual(baseDemora.pushes.map((p) => p.userId).sort(), ["ingrid", "maria"]);
});

await prueba("leerFotoDeCierre: pone los nombres; sin foto ese día = null", async () => {
  reiniciarBaseDemora();
  await servicioDemora.guardarFotoDeCierre(enBogota("2026-11-08T23:00:00"));
  assert.deepEqual(await servicioDemora.leerFotoDeCierre("ws1", "2026-11-08"), {
    fecha: "2026-11-08",
    total: 3,
    sinAsignar: 1,
    porAsesora: [{ asesora: "María Bautista", cuenta: 2 }],
  });
  assert.equal(await servicioDemora.leerFotoDeCierre("ws1", "2026-11-07"), null);
  baseDemora.settings.set("chats:demora-asesora:cierre:ws1:2026-11-06", "{roto");
  assert.equal(await servicioDemora.leerFotoDeCierre("ws1", "2026-11-06"), null);
});

await prueba("reasignacionesDeLaSemana: últimos 7 días, solo origen reasignacion-por-demora, con nombres", async () => {
  reiniciarBaseDemora();
  const ahora = new Date("2026-11-10T12:00:00.000Z");
  const hace = (dias) => new Date(ahora.getTime() - dias * 24 * 60 * 60_000);
  const nota = (dias, conversationId, payload, extra = {}) => ({ workspaceId: "ws1", conversationId, type: "SYSTEM", createdAt: hace(dias), rawPayload: { kind: "assigned", ...payload }, ...extra });
  baseDemora.notas = [
    nota(1, "c1", { origen: "reasignacion-por-demora", reasignadoDeUserId: "maria", assigneeUserId: "ingrid" }),
    nota(3, "c2", { origen: "reasignacion-por-demora", reasignadoDeUserId: "maria", assigneeUserId: "yair" }),
    nota(6.9, "c3", { origen: "reasignacion-por-demora", reasignadoDeUserId: "yair", assigneeUserId: "ingrid" }),
    nota(8, "c4", { origen: "reasignacion-por-demora", reasignadoDeUserId: "yair", assigneeUserId: "maria" }), // más de 7 días
    nota(1, "c5", { origen: "manual", assigneeUserId: "maria" }), // otra asignación
    nota(1, "c6", { origen: "reasignacion-por-demora", reasignadoDeUserId: "maria", assigneeUserId: "yair" }, { workspaceId: "ws2" }), // otro negocio
  ];
  const mensaje = (dias, conversationId, payload, extra = {}) => ({
    workspaceId: "ws1",
    conversationId,
    direction: "OUTBOUND",
    type: "TEXT",
    status: "SENT",
    failedAt: null,
    isStatusBroadcast: false,
    createdAt: hace(dias),
    rawPayload: payload,
    ...extra,
  });
  baseDemora.mensajes = [
    // c1: María le escribió desde el CRM antes de la nota -> cuenta.
    mensaje(1.5, "c1", { source: "manual", enviadoPorUserId: "maria" }),
    // c2: de María solo hay un mensaje api, uno de seguimiento y uno manual DESPUÉS de la nota -> no cuenta.
    mensaje(3.5, "c2", { source: "api", enviadoPorUserId: "maria" }),
    mensaje(3.4, "c2", { source: "follow", enviadoPorUserId: "maria" }),
    mensaje(2, "c2", { source: "manual", enviadoPorUserId: "maria" }),
    // c3: el manual es de otra asesora y el de Yair falló -> no cuenta.
    mensaje(7, "c3", { source: "manual", enviadoPorUserId: "maria" }),
    mensaje(6.95, "c3", { source: "manual", enviadoPorUserId: "yair" }, { status: "FAILED", failedAt: hace(6.95) }),
    // c6 es de otro negocio -> no cuenta aunque María sí escribió.
    mensaje(1.5, "c6", { source: "manual", enviadoPorUserId: "maria" }, { workspaceId: "ws2" }),
  ];
  const r = await servicioDemora.reasignacionesDeLaSemana("ws1", ahora);
  assert.deepEqual(r, {
    desde: "2026-11-03T12:00:00.000Z",
    hasta: "2026-11-10T12:00:00.000Z",
    total: 3,
    porQuienSeDemoro: [{ asesora: "María Bautista", cuenta: 2 }, { asesora: "yair@x.test", cuenta: 1 }],
    porQuienRecibio: [{ asesora: "Ingrid Sánchez", cuenta: 2 }, { asesora: "yair@x.test", cuenta: 1 }],
    conMensajeDeLaAnterior: 1,
  });
  const consulta = baseDemora.consultasDeNotas.at(-1);
  assert.equal(consulta.workspaceId, "ws1");
  assert.equal(consulta.type, "SYSTEM");
  assert.deepEqual(consulta.rawPayload, { path: ["origen"], equals: "reasignacion-por-demora" });
  // Una sola consulta cruda, con las mismas condiciones de sqlActivasDelNegocio y el EXISTS por chat.
  assert.equal(baseDemora.consultasCrudas.length, 1);
  const [textos, ...valores] = baseDemora.consultasCrudas[0];
  assert.deepEqual(valores, ["ws1", new Date("2026-11-03T12:00:00.000Z"), ahora, "reasignacion-por-demora"]);
  const sql = textos.join("?").replace(/\s+/g, " ");
  for (const parte of [
    `m."workspaceId" = n."workspaceId"`,
    `m."conversationId" = n."conversationId"`,
    `m."direction"::text = 'OUTBOUND'`,
    `m."createdAt" < n."createdAt"`,
    `m."status"::text <> 'FAILED'`,
    `m."failedAt" IS NULL`,
    `m."rawPayload"->>'source' = 'manual'`,
    `m."rawPayload"->>'enviadoPorUserId' = n."rawPayload"->>'reasignadoDeUserId'`,
  ]) {
    assert.ok(sql.includes(parte), `falta en la consulta: ${parte}`);
  }
  assert.ok(sql.includes("EXISTS ("));
});

/* ------------------------------------------------------------------ Agente de Seguimiento (parte 2) */

const ALEX_CTX = { workspaceId: WS, userId: "alex" };

await prueba("agente_de_seguimiento: está en la lista del MCP con anotación de escritura y pide el mismo permiso", async () => {
  reiniciar({ activo: true });
  const herramienta = mcp.HERRAMIENTAS_MCP_AGENTES_DE_AREA.find((h) => h.name === "agente_de_seguimiento");
  assert.ok(herramienta);
  assert.equal(herramienta.annotations.readOnlyHint, false);
  assert.deepEqual(Object.keys(herramienta.inputSchema.properties).sort(), ["fecha", "prender"]);
  assert.equal(mcp.esHerramientaDeAgentesDeArea("agente_de_seguimiento"), true);
  await assert.rejects(mcp.ejecutarHerramientaMcpAgentesDeArea("agente_de_seguimiento", {}, { workspaceId: WS, userId: "intruso" }), /permiso/);
  await assert.rejects(mcp.ejecutarHerramientaMcpAgentesDeArea("agente_de_seguimiento", { prender: true }, { workspaceId: WS, userId: "intruso" }), /permiso/);
  assert.equal(db.settings.has(`agente-area:seguimiento:${WS}`), false);
});

await prueba("agente_de_seguimiento: con la base caída responde no_se_pudo_leer y el interruptor sale apagado", async () => {
  reiniciar({ activo: true });
  db.seguimientoFalla = true;
  db.leadsFalla = true;
  const original = prisma.appSetting.findUnique;
  prisma.appSetting.findUnique = async (args) => {
    if (String(args.where.key).startsWith("agente-area:seguimiento:")) throw new Error("sin base");
    return original(args);
  };
  try {
    db.settings.set(`agente-area:seguimiento:${WS}`, JSON.stringify({ activo: true }));
    const r = await mcp.ejecutarHerramientaMcpAgentesDeArea("agente_de_seguimiento", {}, ALEX_CTX);
    assert.equal(r.interruptor, "apagado");
    for (const parte of ["resumen_del_dia", "conversion_14_dias", "candidatos"]) {
      assert.ok(r.no_se_pudo_leer.some((e) => e.startsWith(`${parte}: `)), parte);
    }
    assert.equal(r.resumen_del_dia, null);
    assert.equal(r.candidatos_ahora, null);
    assert.ok(r.para_decir.some((f) => f.includes("no se pudo leer")));
  } finally {
    prisma.appSetting.findUnique = original;
  }
});

await prueba("agente_de_seguimiento: sin fila el interruptor arranca apagado y no escribe nada", async () => {
  reiniciar({ activo: true });
  const r = await mcp.ejecutarHerramientaMcpAgentesDeArea("agente_de_seguimiento", {}, ALEX_CTX);
  assert.equal(r.agente, "Agente de Seguimiento");
  assert.equal(r.interruptor, "apagado");
  assert.deepEqual(r.no_se_pudo_leer, []);
  assert.equal(db.settings.has(`agente-area:seguimiento:${WS}`), false);
  assert.ok(Array.isArray(r.para_decir) && r.para_decir.every((f) => typeof f === "string"));
  assert.ok(r.para_decir.some((f) => f.includes("apagado")));
  assert.equal(db.enviados.length, 0);
});

await prueba("agente_de_seguimiento: prender cambia el interruptor, lo avisa y valida el tipo", async () => {
  reiniciar({ activo: true });
  const prendido = await mcp.ejecutarHerramientaMcpAgentesDeArea("agente_de_seguimiento", { prender: true }, ALEX_CTX);
  assert.equal(prendido.interruptor, "prendido");
  assert.equal(db.settings.get(`agente-area:seguimiento:${WS}`), JSON.stringify({ activo: true }));
  assert.ok(prendido.para_decir[0].includes("PRENDIDO"));
  assert.ok(prendido.advertencias.some((a) => a.includes("le escribirá a clientes")));
  const leido = await mcp.ejecutarHerramientaMcpAgentesDeArea("agente_de_seguimiento", {}, ALEX_CTX);
  assert.equal(leido.interruptor, "prendido");
  const apagado = await mcp.ejecutarHerramientaMcpAgentesDeArea("agente_de_seguimiento", { prender: false }, ALEX_CTX);
  assert.equal(apagado.interruptor, "apagado");
  await assert.rejects(mcp.ejecutarHerramientaMcpAgentesDeArea("agente_de_seguimiento", { prender: "si" }, ALEX_CTX), /true o false/);
  assert.equal(db.settings.get(`agente-area:seguimiento:${WS}`), JSON.stringify({ activo: false }));
  assert.equal(db.enviados.length, 0);
});

// La lectura del embudo guarda 2 minutos en memoria por rango de fechas: se corre el reloj de "hoy" N días
// para que cada prueba lea lo suyo (las ventas de las filas siguen cayendo dentro de los 14 días).
async function conRelojAdelantado(dias, fn) {
  const Real = Date;
  const corrimiento = dias * 86_400_000;
  class Falso extends Real {
    constructor(...args) {
      if (args.length === 0) super(Real.now() + corrimiento);
      else super(...args);
    }
    static now() {
      return Real.now() + corrimiento;
    }
  }
  globalThis.Date = Falso;
  try {
    return await fn();
  } finally {
    globalThis.Date = Real;
  }
}
const filaDelEmbudo = (n, extra = {}) => ({
  id: `e${n}`,
  contactId: `k${n}`,
  wonAt: null,
  canalId: null,
  canal: null,
  entradaEn: new Date(Date.now() - 3 * 86_400_000),
  anuncioTitulo: null,
  productoEntrada: null,
  productoActual: null,
  productoInteres: "combo",
  pasoActual: "OBJECIONES",
  pasoMaximo: "OBJECIONES",
  pasoAnterior: null,
  pasoDesde: new Date(),
  pasoHistorial: null,
  ultimoClienteEn: new Date(),
  ventaEn: null,
  transferencia: null,
  asignadaA: null,
  primeraRespuestaAsesoraEn: null,
  crmStage: "CALIFICADO",
  automationPaused: false,
  assignedToUserId: null,
  ...extra,
});
const compro = { crmStage: "GANADO", ventaEn: new Date(), wonAt: new Date(), pasoActual: "CIERRE", pasoMaximo: "CIERRE" };

await prueba("agente_de_seguimiento: la conversión de 14 días suma los chats del bot y los de las asesoras", async () => {
  reiniciar({ activo: true });
  db.filasEmbudo = [
    ...Array.from({ length: 19 }, (_, i) => filaDelEmbudo(i)),
    filaDelEmbudo(100, compro),
    ...Array.from({ length: 14 }, (_, i) => filaDelEmbudo(200 + i, { automationPaused: true })),
    filaDelEmbudo(300, { ...compro, automationPaused: true }),
  ];
  const r = await conRelojAdelantado(1, () => mcp.ejecutarHerramientaMcpAgentesDeArea("agente_de_seguimiento", {}, ALEX_CTX));
  const c = r.conversion_del_combo_14_dias;
  assert.equal(c.preguntaron_como_comprar, 35);
  assert.equal(c.compraron, 2);
  assert.equal(c.conversion_pct, 5.7);
  assert.equal(c.meta_pct, 8);
  assert.equal(c.pocos_datos, false);
  assert.ok(r.para_decir.some((f) => f.includes("compraron 2: 5,7 %") && f.includes("8 %")));
  assert.ok(!r.para_decir.some((f) => f.includes("Pocos datos")));
});

await prueba("agente_de_seguimiento: con menos de 30 chats avisa «pocos datos»; sin chats no inventa un porcentaje", async () => {
  reiniciar({ activo: true });
  db.filasEmbudo = [...Array.from({ length: 4 }, (_, i) => filaDelEmbudo(i)), filaDelEmbudo(100, compro)];
  const poco = await conRelojAdelantado(2, () => mcp.ejecutarHerramientaMcpAgentesDeArea("agente_de_seguimiento", {}, ALEX_CTX));
  assert.equal(poco.conversion_del_combo_14_dias.pocos_datos, true);
  assert.equal(poco.conversion_del_combo_14_dias.conversion_pct, 20);
  assert.ok(poco.para_decir.some((f) => f.startsWith("Pocos datos")));
  db.filasEmbudo = [];
  const nada = await conRelojAdelantado(3, () => mcp.ejecutarHerramientaMcpAgentesDeArea("agente_de_seguimiento", {}, ALEX_CTX));
  assert.equal(nada.conversion_del_combo_14_dias.conversion_pct, null);
  assert.equal(nada.conversion_del_combo_14_dias.pocos_datos, true);
});

await prueba("agente_de_seguimiento: cuenta los candidatos por toque, los que se frenaron y por qué, y los calientes", async () => {
  reiniciar({ activo: true });
  const ahora = Date.now();
  const hace = (dias) => new Date(ahora - dias * 86_400_000);
  const chat = (id) => ({ id, contactId: `k-${id}`, assignedToUserId: null, automationPaused: true, contact: { crmStage: "CALIFICADO" }, assignedTo: null });
  db.chatsSeg = ["c1", "c2", "c3", "c4", "c5"].map(chat);
  db.mensajesSeg = [
    { conversationId: "c1", ultimoCliente: hace(1.5), ultimaAsesora: null },
    { conversationId: "c2", ultimoCliente: hace(3.5), ultimaAsesora: null },
    { conversationId: "c3", ultimoCliente: hace(7.5), ultimaAsesora: null },
    { conversationId: "c4", ultimoCliente: hace(1.5), ultimaAsesora: new Date(ahora - 2 * 3_600_000) },
    { conversationId: "c5", ultimoCliente: hace(1.5), ultimaAsesora: null },
  ];
  db.leadsSeg = ["c1", "c2", "c3", "c4", "c5"].map((id) => ({
    conversationId: id,
    productoInteres: "combo-camilla",
    productoActual: null,
    temperatura: id === "c1" || id === "c5" ? "CALIENTE" : "FRIO",
    accion: null,
    entradaEn: hace(4),
  }));
  db.ventasSeg = [{ contactId: "k-c5" }];
  const r = await mcp.ejecutarHerramientaMcpAgentesDeArea("agente_de_seguimiento", {}, ALEX_CTX);
  const k = r.candidatos_ahora;
  assert.equal(k.chats_revisados, 5);
  assert.equal(k.les_toca_hoy, 5);
  assert.deepEqual([k.toque_1, k.toque_3, k.toque_7], [3, 1, 1]);
  assert.equal(k.se_les_podria_escribir, 3);
  assert.equal(k.frenados, 2);
  assert.deepEqual(
    k.por_que_se_frenaron.sort((a, b) => a.motivo.localeCompare(b.motivo)),
    [
      { motivo: "el cliente ya compró", cuantos: 1 },
      { motivo: "la asesora le escribió hace menos de 24 horas", cuantos: 1 },
    ],
  );
  assert.equal(k.calientes_sin_cierre, 1);
  assert.ok(r.para_decir.some((f) => f.includes("le toca seguimiento a 5 clientes: 3 del día 1, 1 del día 3 y 1 del día 7")));
  assert.ok(r.para_decir.some((f) => f.includes("A 3 se les podría escribir. 2 se frenaron.")));
  assert.ok(r.para_decir.includes("1: el cliente ya compró."));
});

await prueba("agente_de_seguimiento: el resumen del día sale por toque y por asesora, en frases", async () => {
  reiniciar({ activo: true });
  db.seguimientos.push(
    { fecha: "2026-12-10", toque: 1, estado: "ENVIADO", asesoraNombre: "María Bautista", respondioEn: new Date(), compro: true },
    { fecha: "2026-12-10", toque: 3, estado: "ENVIADO", asesoraNombre: "María Bautista", respondioEn: null, compro: false },
    { fecha: "2026-12-10", toque: 7, estado: "BLOQUEADO", asesoraNombre: null, respondioEn: null, compro: false },
    { fecha: "2026-12-09", toque: 1, estado: "ENVIADO", asesoraNombre: null, respondioEn: null, compro: false },
  );
  const r = await mcp.ejecutarHerramientaMcpAgentesDeArea("agente_de_seguimiento", { fecha: "2026-12-10" }, ALEX_CTX);
  assert.equal(r.fecha, "2026-12-10");
  assert.deepEqual(r.resumen_del_dia.total, { enviados: 2, respondidos: 1, ventas: 1 });
  assert.deepEqual(r.resumen_del_dia.por_toque.dia_1, { enviados: 1, respondidos: 1, ventas: 1 });
  assert.deepEqual(r.resumen_del_dia.por_toque.dia_7, { enviados: 0, respondidos: 0, ventas: 0 });
  assert.equal(r.resumen_del_dia.por_asesora[0].asesora, "María Bautista");
  assert.ok(r.para_decir.some((f) => f.includes("salieron 2 seguimientos")));
  assert.equal(r.conversion_del_combo_14_dias.meta_pct, 8);
  assert.equal(r.conversion_del_combo_14_dias.meta_pct, 8);
  assert.equal(r.candidatos_ahora.les_toca_hoy, 0);
  await assert.rejects(mcp.ejecutarHerramientaMcpAgentesDeArea("agente_de_seguimiento", { fecha: "ayer" }, ALEX_CTX), /AAAA-MM-DD/);
});

console.log(`\n${pruebas} pruebas ok, ${fallas.length} con falla`);
if (fallas.length) {
  console.log("Fallaron:\n- " + fallas.join("\n- "));
  process.exit(1);
}

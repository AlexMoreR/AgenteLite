// Aviso de bloqueo (28-nov-2026). Parte 1: reglas puras (quién traba, cuándo está quieto, cuándo avisar, el texto de 3 líneas).
// Parte 2: punta a punta con un prisma y un WhatsApp FALSOS (de noche, con «solo urgentes», al dueño y no a Emanuel, con el
// interruptor apagado, y que responder por la caja sigue sirviendo). No necesita base ni red.
// Correr: npm run test:tablero-aviso-de-bloqueo
import assert from "node:assert/strict";
import { cargar } from "./supervisor-cargar.mjs";

const prismaFalso = {};
const mod = cargar("src/features/tableros-inteligentes/services/aviso-de-bloqueo.ts", { "@/lib/prisma": { prisma: prismaFalso } });
const reglas = cargar("src/features/tableros-inteligentes/services/reglas-trabajador.ts", { "@/lib/prisma": { prisma: prismaFalso } });
const { quienTraba, estaQuietoPorError, avanzarBloqueo, textoDelAvisoDeBloqueo, estadoDeBloqueoDeValor } = mod;

const MIN = 60_000;
const HORA = 3_600_000;
const T0 = new Date("2026-11-28T15:00:00Z");
const en = (minutos) => new Date(T0.getTime() + minutos * MIN);
const LINK = (id) => `https://app.aizenbot.com/cliente/tablero-ia?tarjeta=${id}`;

function prueba(nombre, fn) {
  fn();
  console.log(`ok - ${nombre}`);
}

const a = { id: "a", numero: 1081, titulo: "Arreglar el panel" };
const cadena = [
  { origenId: "a", destinoId: "b", estadoDestino: "APROBADO" },
  { origenId: "b", destinoId: "c", estadoDestino: "APROBADO" },
];

prueba("cadena A(ERROR) → B → C: quienTraba devuelve A con 2", () => {
  assert.deepEqual(quienTraba([a], cadena), { id: "a", numero: 1081, titulo: "Arreglar el panel", esperan: 2 });
});

prueba("si dos empatan gana el número T más bajo; la que traba más gana aunque tenga número alto", () => {
  const x = { id: "x", numero: 1070, titulo: "X" };
  const y = { id: "y", numero: 1081, titulo: "Y" };
  const dos = [
    { origenId: "y", destinoId: "p", estadoDestino: "APROBADO" },
    { origenId: "x", destinoId: "q", estadoDestino: "APROBADO" },
  ];
  assert.equal(quienTraba([y, x], dos).id, "x");
  const masY = [...dos, { origenId: "y", destinoId: "r", estadoDestino: "PLAN_APROBADO" }];
  assert.equal(quienTraba([x, y], masY).id, "y");
});

prueba("flechas en círculo: termina sin colgarse y cuenta cada tarjeta una vez", () => {
  const circulo = [
    { origenId: "a", destinoId: "b", estadoDestino: "APROBADO" },
    { origenId: "b", destinoId: "c", estadoDestino: "APROBADO" },
    { origenId: "c", destinoId: "a", estadoDestino: "ERROR" },
  ];
  assert.equal(quienTraba([a], circulo).esperan, 2);
});

prueba("las HECHO o FALLIDO no cuentan ni siguen la cadena; sin nadie esperando no hay quién traba", () => {
  const hecha = [{ origenId: "a", destinoId: "b", estadoDestino: "HECHO" }, { origenId: "b", destinoId: "c", estadoDestino: "APROBADO" }];
  assert.equal(quienTraba([a], hecha), null);
  assert.equal(quienTraba([a], []), null);
  assert.equal(quienTraba([], cadena), null);
});

prueba("estaQuietoPorError pide las 4 condiciones", () => {
  const traba = quienTraba([a], cadena);
  const base = { enLinea: true, enMarcha: 0, paraTomar: 0, traba };
  assert.equal(estaQuietoPorError(base), true);
  assert.equal(estaQuietoPorError({ ...base, enLinea: false }), false);
  assert.equal(estaQuietoPorError({ ...base, enMarcha: 1 }), false);
  assert.equal(estaQuietoPorError({ ...base, paraTomar: 2 }), false);
  assert.equal(estaQuietoPorError({ ...base, traba: null }), false);
});

// Un paso de la regla como lo hace el reloj: si avisa y «sale», se guarda la marca.
function paso(estado, ahora, { quieto = true, trabaId = "a", sale = true } = {}) {
  const r = avanzarBloqueo(estado, { quieto, trabaId, ahora });
  if (r.avisar && sale) r.estado.avisadoDe = trabaId;
  return r;
}

prueba("cadena bloqueada más de 1 h = avisa una vez", () => {
  let r = paso({ desde: null, avisadoDe: null }, T0);
  assert.equal(r.avisar, false);
  assert.equal(r.estado.desde, T0.toISOString());
  r = paso(r.estado, en(59));
  assert.equal(r.avisar, false, "con 59 min no avisa");
  r = paso(r.estado, en(60));
  assert.equal(r.avisar, true, "con 60 min avisa");
  r = paso(r.estado, en(61));
  assert.equal(r.avisar, false, "la vuelta siguiente no repite");
});

prueba("sin ERROR = no avisa: todas esperan a una tarjeta en fila o en Por revisar", () => {
  const flechas = [
    { origenId: "f", destinoId: "b", estadoDestino: "APROBADO" },
    { origenId: "r", destinoId: "c", estadoDestino: "APROBADO" },
  ];
  const traba = quienTraba([], flechas);
  assert.equal(traba, null);
  const quieto = estaQuietoPorError({ enLinea: true, enMarcha: 0, paraTomar: 0, traba });
  let r = paso({ desde: null, avisadoDe: null }, T0, { quieto, trabaId: null });
  r = paso(r.estado, en(180), { quieto, trabaId: null });
  assert.equal(r.avisar, false);
  assert.equal(r.estado.desde, null);
});

prueba("misma causa = no repite: 3 horas después, misma tarjeta, cero mensajes nuevos", () => {
  let r = paso({ desde: null, avisadoDe: null }, T0);
  r = paso(r.estado, en(60));
  assert.equal(r.estado.avisadoDe, "a");
  r = paso(r.estado, en(60 + 180));
  assert.equal(r.avisar, false);
  // Si el envío no salió, no se guarda la marca y se reintenta.
  let f = paso({ desde: null, avisadoDe: null }, T0);
  f = paso(f.estado, en(60), { sale: false });
  assert.equal(f.avisar, true);
  assert.equal(f.estado.avisadoDe, null);
  assert.equal(paso(f.estado, en(61)).avisar, true);
});

prueba("cambia la tarjeta que traba = avisa de nuevo", () => {
  let r = paso({ desde: null, avisadoDe: null }, T0);
  r = paso(r.estado, en(60));
  r = paso(r.estado, en(120), { trabaId: "otra" });
  assert.equal(r.avisar, true);
  assert.equal(r.estado.avisadoDe, "otra");
});

prueba("hay algo en marcha o en la fila = no avisa y se reinicia", () => {
  let r = paso({ desde: null, avisadoDe: null }, T0);
  r = paso(r.estado, en(90), { quieto: estaQuietoPorError({ enLinea: true, enMarcha: 1, paraTomar: 0, traba: { id: "a" } }) });
  assert.equal(r.avisar, false);
  assert.deepEqual(r.estado, { desde: null, avisadoDe: null });
  r = paso(r.estado, en(95), { quieto: estaQuietoPorError({ enLinea: true, enMarcha: 0, paraTomar: 3, traba: { id: "a" } }) });
  assert.equal(r.avisar, false);
  // Al volver a quedar quieto, la hora empieza de nuevo.
  r = paso(r.estado, en(100));
  assert.equal(r.estado.desde, en(100).toISOString());
  assert.equal(paso(r.estado, en(150)).avisar, false);
});

prueba("textoDelAvisoDeBloqueo: exactamente 3 líneas, sin «Ver:» y con link", () => {
  const texto = textoDelAvisoDeBloqueo({ id: "t81", numero: 1081, titulo: "Arreglar el panel", esperan: 4 });
  const lineas = texto.split("\n");
  assert.equal(lineas.length, 3);
  assert.equal(lineas[0], "👩‍💻 *COORDINADOR*");
  assert.ok(lineas[1].startsWith("*T-1081:* Estoy quieto: T-1081 en ERROR traba 4 tarjetas."));
  assert.ok(lineas[1].endsWith("¿La reintento, la parto o la cierro?"));
  assert.ok(lineas[2].startsWith("https://"));
  assert.ok(!texto.includes("Ver:"));
  assert.ok(textoDelAvisoDeBloqueo({ id: "t", numero: 5, titulo: "x", esperan: 1 }).includes("traba 1 tarjeta."));
  assert.ok(!textoDelAvisoDeBloqueo({ id: "t", numero: null, titulo: "", esperan: 2 }).includes("*:*"));
});

prueba("estadoDeBloqueoDeValor aguanta basura", () => {
  assert.deepEqual(estadoDeBloqueoDeValor(undefined), { desde: null, avisadoDe: null });
  assert.deepEqual(estadoDeBloqueoDeValor({ desde: "no es fecha", avisadoDe: 5 }), { desde: null, avisadoDe: null });
  assert.deepEqual(estadoDeBloqueoDeValor({ desde: T0.toISOString(), avisadoDe: "a" }), { desde: T0.toISOString(), avisadoDe: "a" });
});

prueba("responder por la caja o por voz: una tarjeta en ERROR espera al dueño y vuelve a la fila", () => {
  assert.equal(reglas.esperaRespuestaDelDueno({ estado: "ERROR", plan: null, resultado: {} }), true);
  assert.equal(reglas.estadoTrasResponder({ estado: "ERROR", plan: null, resultado: {} }) !== "ERROR", true);
});

/* ------------------------------------------------------------------ parte 2: punta a punta con falsos */

const LINEA_ADMIN = "cmt06kiob00lw2hk2mgllstsb";
const estado = {};
const reiniciar = () => {
  Object.assign(estado, {
    ajustes: new Map(),
    lineas: [
      { id: LINEA_ADMIN, workspaceId: "ws1", name: "Admin", phoneNumber: "573009990000", isActive: true, evolutionInstanceName: "admin-inst" },
      { id: "ventas1", workspaceId: "ws1", name: "Ventas", phoneNumber: "573008880000", isActive: true, evolutionInstanceName: "ventas-inst" },
    ],
    enLinea: true,
    tareas: [],
    siguientes: [],
    trabaMas: { tarjetaId: "t81", numero: 1081, codigo: "T-1081", titulo: "Arreglar el panel", link: LINK("t81"), esperan: 4 },
    alertas: [],
    enviados: [],
  });
};
reiniciar();

const falso = {
  appSetting: {
    findUnique: async ({ where }) => (estado.ajustes.has(where.key) ? { value: estado.ajustes.get(where.key) } : null),
    upsert: async ({ where, create, update }) => {
      estado.ajustes.set(where.key, estado.ajustes.has(where.key) ? update.value : create.value);
    },
  },
  whatsAppChannel: {
    findMany: async ({ where }) => estado.lineas.filter((l) => l.workspaceId === where.workspaceId),
    findFirst: async ({ where }) =>
      estado.lineas.find(
        (l) => l.workspaceId === where.workspaceId && (where.id === undefined || l.id === where.id) && (where.isActive === undefined || l.isActive === where.isActive) && (!where.name || l.name.toLowerCase() === where.name.equals.toLowerCase()),
      ) ?? null,
  },
  workspaceMember: { findMany: async () => [] },
  tarjetaTablero: { findMany: async () => [], count: async () => 0, findFirst: async () => null },
  historialTarjeta: { groupBy: async () => [] },
  alertaInterna: {
    findFirst: async ({ where }) => estado.alertas.find((a) => a.clave === where.clave && ["NUEVA", "VISTA"].includes(a.estado)) ?? null,
    create: async ({ data }) => {
      const fila = { id: `al${estado.alertas.length + 1}`, estado: "NUEVA", salioPorWhatsApp: false, veces: 1, ...data };
      estado.alertas.push(fila);
      return { id: fila.id };
    },
    update: async ({ where, data }) => Object.assign(estado.alertas.find((a) => a.id === where.id), data),
    updateMany: async () => ({ count: 0 }),
    findMany: async () => [],
  },
  tableroInteligente: { findMany: async () => [{ workspaceId: "ws1" }] },
  $queryRawUnsafe: async () => [],
};
Object.assign(prismaFalso, falso);

const mocks = {
  "@/lib/prisma": { prisma: prismaFalso },
  "@prisma/client": { Prisma: { sql: (...partes) => partes } },
  "@/lib/evolution": { sendEvolutionTextMessageWithReconnect: async (datos) => void estado.enviados.push(datos) },
  "./aprobacion-automatica": { tareaAprobadaPorElDueno: async () => false },
  "./coordinador-en-vivo": {
    ultimoLatido: async () => ({ recibidoEn: new Date().toISOString() }),
    vistaDelCoordinador: async () => ({
      generadoEn: new Date().toISOString(),
      enLinea: estado.enLinea,
      tareas: estado.tareas,
      fila: { siguientes: estado.siguientes, bloqueadas: [] },
      trabaMas: estado.trabaMas,
      trabajando: estado.tareas.length,
      meta: 5,
      motivoBajoMeta: null,
    }),
    leerAreaFeatures: async () => null,
  },
  "./tableros": {
    pendientesDelDueno: async () => [],
    todoElNegocio: (workspaceId) => ({ workspaceId, soloDe: null }),
    linkDeHoy: () => "https://app.aizenbot.com/cliente/tablero-ia?vista=hoy",
    linkDelCoordinador: () => "https://app.aizenbot.com/cliente/tablero-ia?vista=coordinador",
    linkDeLaTarjeta: LINK,
  },
};
const avisos = cargar("src/features/tableros-inteligentes/services/avisos-al-dueno.ts", mocks);

async function pruebaAsync(nombre, fn) {
  reiniciar();
  await fn();
  console.log(`ok - ${nombre}`);
}

const NUMERO_DUENO = "573001112233";
const guardarNumero = () => estado.ajustes.set("tablero:avisos-dueno:telefono:ws1", NUMERO_DUENO);
const vuelta = (cuando) => avisos.revisarAvisosAlDueno(cuando);
const guardado = () => JSON.parse(estado.ajustes.get("tablero:avisos-dueno:estado:ws1") ?? "{}");
// Las 2 a. m. de Bogotá (07:00Z) y, una hora después, las 3 a. m.
const DOS_AM = new Date("2026-11-28T07:00:00Z");

await pruebaAsync("a las 2 a. m., con «solo urgentes», va al dueño por la línea Admin y no a Emanuel; una sola vez", async () => {
  guardarNumero();
  estado.ajustes.set("alertas:solo-urgentes:ws1", "true");
  assert.deepEqual(await avisos.guardarConfigDeSistemas("ws1", { telefono: "573114445566" }), { ok: true });
  await vuelta(DOS_AM);
  assert.equal(estado.enviados.length, 0, "todavía no pasó 1 hora");
  await vuelta(new Date(DOS_AM.getTime() + 59 * MIN));
  assert.equal(estado.enviados.length, 0);
  await vuelta(new Date(DOS_AM.getTime() + HORA));
  const deBloqueo = estado.enviados.filter((m) => m.text.includes("Estoy quieto"));
  assert.equal(deBloqueo.length, 1);
  assert.equal(deBloqueo[0].phoneNumber, NUMERO_DUENO);
  assert.equal(deBloqueo[0].instanceName, "admin-inst");
  assert.equal(deBloqueo[0].text, `👩‍💻 *COORDINADOR*\n*T-1081:* Estoy quieto: T-1081 en ERROR traba 4 tarjetas. ¿La reintento, la parto o la cierro?\n${LINK("t81")}`);
  assert.ok(!estado.enviados.some((m) => m.phoneNumber === "573114445566"));
  assert.equal(guardado().historial[0].tipo, "bloqueo");
  assert.equal(guardado().bloqueo.avisadoDe, "t81");
  // 3 horas después, la misma tarjeta: no repite.
  await vuelta(new Date(DOS_AM.getTime() + 4 * HORA));
  assert.equal(estado.enviados.filter((m) => m.text.includes("Estoy quieto")).length, 1);
  // Cambia la tarjeta que traba: avisa de nuevo.
  estado.trabaMas = { tarjetaId: "t70", numero: 1070, codigo: "T-1070", titulo: "Parte 2", link: LINK("t70"), esperan: 2 };
  await vuelta(new Date(DOS_AM.getTime() + 4 * HORA + MIN));
  assert.equal(estado.enviados.filter((m) => m.text.includes("Estoy quieto")).length, 2);
});

await pruebaAsync("si algo se pone en marcha, la cuenta se reinicia y no avisa", async () => {
  guardarNumero();
  await vuelta(DOS_AM);
  estado.tareas = [{ tarjetaId: "x" }];
  await vuelta(new Date(DOS_AM.getTime() + 2 * HORA));
  assert.equal(estado.enviados.length, 0);
  assert.equal(guardado().bloqueo.desde, null);
});

await pruebaAsync("con el interruptor general apagado no sale nada", async () => {
  guardarNumero();
  estado.ajustes.set("tablero:avisos-dueno:activo:ws1", "false");
  await vuelta(DOS_AM);
  await vuelta(new Date(DOS_AM.getTime() + 2 * HORA));
  assert.equal(estado.enviados.length, 0);
});

await pruebaAsync("si el envío falla (sin número) no guarda la marca y reintenta en la siguiente vuelta", async () => {
  await vuelta(DOS_AM);
  await vuelta(new Date(DOS_AM.getTime() + HORA));
  assert.equal(estado.enviados.length, 0);
  assert.equal(guardado().bloqueo.avisadoDe, null);
  assert.equal(guardado().historial[0].salio, false);
  guardarNumero();
  await vuelta(new Date(DOS_AM.getTime() + HORA + MIN));
  assert.equal(estado.enviados.length, 1);
});

console.log("ok - aviso de bloqueo, punta a punta");

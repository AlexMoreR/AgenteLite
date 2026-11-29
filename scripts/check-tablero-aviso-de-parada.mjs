// Aviso de parada. Parte 1: reglas puras (cuándo, qué pregunta y el texto de 3 líneas). Parte 2: punta a punta con un prisma
// y un WhatsApp FALSOS (cuándo sale, una vez por parada, de noche, sin tope, siempre al dueño). No necesita base ni red.
// Correr: npm run test:tablero-aviso-de-parada
import assert from "node:assert/strict";
import { cargar } from "./supervisor-cargar.mjs";

// El prisma se comparte entre las dos partes (el cargador guarda los módulos ya cargados): la parte 2 lo llena con el falso.
const prismaFalso = {};
const mod = cargar("src/features/tableros-inteligentes/services/aviso-de-parada.ts", { "@/lib/prisma": { prisma: prismaFalso } });
const reglas = cargar("src/features/tableros-inteligentes/services/reglas-trabajador.ts", { "@/lib/prisma": { prisma: prismaFalso } });
const { estaParada, preguntaDeLaParada, textoDelAvisoDeParada, marcaDeLaParada } = mod;
void reglas;

function prueba(nombre, fn) {
  fn();
  console.log(`ok - ${nombre}`);
}

const FIJA = "¿La reintento, la parto o la cierro?";
const LINK = "https://app.aizenbot.com/cliente/tablero-ia?tarjeta=abc";
const error = { id: "abc", numero: 123, titulo: "Mejorar la página", estado: "ERROR", resultado: {} };

prueba("ERROR agotado con número 123: texto fijo de 3 líneas, sin «Ver:» y con link", () => {
  const texto = textoDelAvisoDeParada(error);
  assert.equal(texto, `👩‍💻 *COORDINADOR*\n*T-123:* ${FIJA}\n${LINK}`);
  const lineas = texto.split("\n");
  assert.equal(lineas.length, 3);
  assert.ok(!texto.includes("Ver:"));
  assert.ok(lineas[2].startsWith("https://"));
  assert.equal(estaParada(error), true);
});

prueba("PLAN_LISTO con «el agente necesita…» está parada y lleva la pregunta en la línea 2", () => {
  const t = { id: "abc", numero: 5, estado: "PLAN_LISTO", plan: "APROBAR PLAN: ESPERA TU SÍ — el agente necesita decisión qué índices crear\n\nRIESGO: BAJO" };
  assert.equal(estaParada(t), true);
  assert.ok(textoDelAvisoDeParada(t).split("\n")[1].includes("decisión qué índices crear"));
});

prueba("resultado.error.pregunta gana sobre resultado.pregunta, error.motivo y la pregunta fija", () => {
  const resultado = { pregunta: "Segunda", error: { pregunta: "Primera", motivo: "Tercera" } };
  assert.equal(preguntaDeLaParada({ ...error, resultado }), "Primera");
  assert.equal(preguntaDeLaParada({ ...error, resultado: { pregunta: "Segunda", error: { motivo: "Tercera" } } }), "Segunda");
  assert.equal(preguntaDeLaParada({ ...error, resultado: { error: { pregunta: "   ", motivo: "Tercera" } } }), "Tercera");
  assert.equal(preguntaDeLaParada(error), FIJA);
});

prueba("pregunta larga con saltos de línea: una sola línea de 200 letras o menos", () => {
  const larga = `${"a".repeat(100)}\n\n${"b ".repeat(200)}`;
  const t = { ...error, resultado: { error: { pregunta: larga } } };
  const p = preguntaDeLaParada(t);
  assert.ok(p.length <= 200 && p.length > 100);
  assert.ok(!/\n/.test(p));
  assert.equal(textoDelAvisoDeParada(t).split("\n").length, 3);
});

prueba("POR_APROBAR y FALLIDO no están paradas; POR_REVISAR con pregunta sí", () => {
  assert.equal(estaParada({ id: "a", estado: "POR_APROBAR" }), false);
  assert.equal(estaParada({ id: "a", estado: "FALLIDO" }), false);
  assert.equal(estaParada({ id: "a", estado: "POR_REVISAR", resultado: { resumen: "El agente necesita una clave: ¿cuál?" } }), true);
  assert.equal(estaParada({ id: "a", estado: "POR_REVISAR", resultado: { resumen: "La sesión de x hizo una pregunta y paró" } }), true);
  assert.equal(estaParada({ id: "a", estado: "POR_REVISAR", resultado: { resumen: "Listo" } }), false);
});

prueba("sin número, la línea 2 usa el título corto y nunca queda «*:*»", () => {
  const titulo = "Mejorar la página de inicio";
  const linea = textoDelAvisoDeParada({ ...error, numero: null, titulo }).split("\n")[1];
  const corto = cargar("src/features/tableros-inteligentes/services/resumen-corto.ts").tituloCorto(titulo);
  assert.ok(linea.startsWith(`*${corto}:*`));
  assert.ok(!linea.includes("*:*"));
  assert.ok(!textoDelAvisoDeParada({ ...error, numero: null, titulo: null }).includes("*:*"));
});

prueba("la marca cambia con el estado o la pregunta y es estable", () => {
  const base = marcaDeLaParada(error);
  assert.equal(base, marcaDeLaParada({ ...error }));
  assert.notEqual(base, marcaDeLaParada({ ...error, resultado: { error: { pregunta: "Otra" } } }));
  assert.notEqual(base, marcaDeLaParada({ ...error, estado: "PLAN_LISTO", plan: "APROBAR PLAN: ESPERA TU SÍ — el agente necesita algo" }));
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
    latido: new Date("2026-11-27T15:00:00Z").toISOString(),
    esperando: [],
    previas: [],
    alertas: [],
    enviados: [],
    fallaElEnvio: false,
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
  tarjetaTablero: { findMany: async ({ where } = {}) => (where?.estado === "APROBADO" ? estado.previas : []), count: async () => 0, findFirst: async () => null },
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
  "@prisma/client": { Prisma: {} },
  "@/lib/evolution": {
    sendEvolutionTextMessageWithReconnect: async (datos) => {
      if (estado.fallaElEnvio) throw new Error("línea caída");
      estado.enviados.push(datos);
    },
  },
  "./aprobacion-automatica": { tareaAprobadaPorElDueno: async () => false },
  "./coordinador-en-vivo": {
    ultimoLatido: async () => ({ recibidoEn: estado.latido }),
    vistaDelCoordinador: async () => ({ trabajando: 10, meta: 10, motivoBajoMeta: null }),
    leerAreaFeatures: async () => null,
  },
  "./tableros": {
    pendientesDelDueno: async () => estado.esperando,
    todoElNegocio: (workspaceId) => ({ workspaceId, soloDe: null }),
    linkDeHoy: () => "https://app.aizenbot.com/cliente/tablero-ia?vista=hoy",
    linkDelCoordinador: () => "https://app.aizenbot.com/cliente/tablero-ia?vista=coordinador",
    linkDeLaTarjeta: (id) => `https://app.aizenbot.com/cliente/tablero-ia?tarjeta=${id}`,
  },
};
const avisos = cargar("src/features/tableros-inteligentes/services/avisos-al-dueno.ts", mocks);

async function pruebaAsync(nombre, fn) {
  reiniciar();
  await fn();
  console.log(`ok - ${nombre}`);
}

// 11:00 p. m. de Bogotá (04:00Z del día siguiente) y 10:00 a. m. (15:00Z).
const NOCHE = new Date("2026-11-28T04:00:00Z");
const DIA = new Date("2026-11-27T15:00:00Z");
const MIN = 60_000;
const HORA = 3_600_000;
const NUMERO_DUENO = "573001112233";
const guardarNumero = () => estado.ajustes.set("tablero:avisos-dueno:telefono:ws1", NUMERO_DUENO);
const tarjeta = (extra = {}) => ({ id: "abc", numero: 123, titulo: "Mejorar la página", detalle: "", estado: "ERROR", plan: null, zonaProtegida: [], resultado: { error: { agotado: true, categoria: "fallan_pruebas" } }, ...extra });
const vuelta = (cuando) => avisos.revisarAvisosAlDueno(cuando);
const guardado = () => JSON.parse(estado.ajustes.get("tablero:avisos-dueno:estado:ws1") ?? "{}");

await pruebaAsync("a las 11 p. m. una tarjeta ERROR agotada manda el aviso de 3 líneas al dueño por la línea Admin y ningún otro aviso", async () => {
  guardarNumero();
  estado.latido = new Date(NOCHE.getTime() - 30 * MIN).toISOString(); // también hay un «caído» calculado: no debe salir junto
  estado.esperando = [tarjeta()];
  const { enviados } = await vuelta(NOCHE);
  assert.equal(enviados, 1);
  assert.equal(estado.enviados.length, 1);
  const mensaje = estado.enviados[0];
  assert.equal(mensaje.instanceName, "admin-inst");
  assert.equal(mensaje.phoneNumber, NUMERO_DUENO);
  assert.equal(mensaje.text, `👩‍💻 *COORDINADOR*\n*T-123:* ${FIJA}\nhttps://app.aizenbot.com/cliente/tablero-ia?tarjeta=abc`);
  assert.equal(mensaje.text.split("\n").length, 3, "el link no se recorta");
  const historial = guardado().historial;
  assert.equal(historial[0].tipo, "parada");
  assert.equal(historial[0].salio, true);
  assert.equal(guardado().paradas.abc, `ERROR|${FIJA}`);
});

await pruebaAsync("dos vueltas seguidas y otra 4 horas después con la misma parada mandan un solo mensaje; una parada nueva vuelve a avisar", async () => {
  guardarNumero();
  estado.esperando = [tarjeta()];
  await vuelta(DIA);
  await vuelta(new Date(DIA.getTime() + MIN));
  await vuelta(new Date(DIA.getTime() + 4 * HORA));
  assert.equal(estado.enviados.length, 1);
  estado.esperando = []; // ya no está parada
  await vuelta(new Date(DIA.getTime() + 5 * HORA));
  assert.deepEqual(guardado().paradas, {}, "se olvida la marca");
  estado.esperando = [tarjeta()]; // se vuelve a parar
  await vuelta(new Date(DIA.getTime() + 6 * HORA));
  assert.equal(estado.enviados.length, 2);
  // Otra pregunta en la misma tarjeta también es una parada nueva.
  estado.esperando = [tarjeta({ resultado: { error: { pregunta: "¿Qué hacemos con el índice?" } } })];
  await vuelta(new Date(DIA.getTime() + 7 * HORA));
  assert.equal(estado.enviados.length, 3);
  assert.ok(estado.enviados[2].text.includes("¿Qué hacemos con el índice?"));
});

await pruebaAsync("sale con «solo urgentes» prendido, con las aprobaciones apagadas y con el teléfono de Emanuel, y siempre va al dueño", async () => {
  guardarNumero();
  estado.ajustes.set("alertas:solo-urgentes:ws1", "true");
  estado.ajustes.delete("tablero:avisos-dueno:aprobaciones:ws1");
  assert.deepEqual(await avisos.guardarConfigDeSistemas("ws1", { telefono: "573114445566" }), { ok: true });
  estado.esperando = [tarjeta()];
  await vuelta(DIA);
  // El «trabado» técnico de la misma tarjeta sí se desvía a Emanuel (regla vieja); el aviso de parada, nunca.
  const deParada = estado.enviados.filter((m) => m.text.startsWith("👩‍💻 *COORDINADOR*"));
  assert.equal(deParada.length, 1);
  assert.equal(deParada[0].phoneNumber, NUMERO_DUENO);
  assert.equal(deParada[0].instanceName, "admin-inst");
  assert.ok(!deParada.some((m) => m.phoneNumber === "573114445566"));
  // Con las dos cosas juntas, de noche, también sale (y solo ese).
  reiniciar();
  guardarNumero();
  estado.ajustes.set("alertas:solo-urgentes:ws1", "true");
  assert.deepEqual(await avisos.guardarConfigDeSistemas("ws1", { telefono: "573114445566" }), { ok: true });
  estado.latido = new Date(NOCHE.getTime() - MIN).toISOString();
  estado.esperando = [tarjeta()];
  await vuelta(NOCHE);
  assert.equal(estado.enviados.length, 1);
  assert.equal(estado.enviados[0].phoneNumber, NUMERO_DUENO);
});

await pruebaAsync("si el envío falla (sin número) no guarda la marca y reintenta en la siguiente vuelta", async () => {
  estado.esperando = [tarjeta()];
  await vuelta(DIA);
  assert.equal(estado.enviados.length, 0);
  assert.equal(guardado().paradas?.abc, undefined, "sin marca");
  assert.equal(guardado().historial[0].tipo, "parada");
  assert.equal(guardado().historial[0].salio, false);
  guardarNumero();
  await vuelta(new Date(DIA.getTime() + MIN));
  assert.equal(estado.enviados.length, 1);
  assert.equal(guardado().paradas.abc, `ERROR|${FIJA}`);
  // La línea caída tampoco guarda la marca.
  reiniciar();
  guardarNumero();
  estado.esperando = [tarjeta()];
  estado.fallaElEnvio = true;
  await vuelta(DIA);
  assert.equal(guardado().paradas?.abc, undefined);
  estado.fallaElEnvio = false;
  await vuelta(new Date(DIA.getTime() + MIN));
  assert.equal(estado.enviados.length, 1);
});

await pruebaAsync("con el interruptor general apagado no sale nada", async () => {
  guardarNumero();
  estado.ajustes.set("tablero:avisos-dueno:activo:ws1", "false");
  estado.esperando = [tarjeta()];
  assert.equal((await vuelta(DIA)).enviados, 0);
  assert.equal(estado.enviados.length, 0);
  assert.equal(guardado().paradas?.abc, undefined);
});

await pruebaAsync("POR_APROBAR y FALLIDO no mandan nada", async () => {
  guardarNumero();
  estado.esperando = [tarjeta({ id: "p1", estado: "POR_APROBAR", resultado: null }), tarjeta({ id: "f1", estado: "FALLIDO" })];
  await vuelta(DIA);
  assert.equal(estado.enviados.length, 0);
  assert.deepEqual(guardado().paradas ?? {}, {});
});

const previa = (ronda, pregunta, extra = {}) => ({
  id: "pre1", numero: 77, titulo: "Abonos", detalle: "", estado: "APROBADO", plan: null, zonaProtegida: [],
  resultado: { preguntaPrevia: { pregunta, categoria: "plata", ronda, cuando: "2026-11-29T10:00:00Z", ...extra } },
});

prueba("pregunta previa: formato fijo de 3 líneas, gana sobre un resultado.pregunta viejo y la marca lleva la ronda", () => {
  const t = previa(1, "¿Cuánto es el abono mínimo?");
  t.resultado.pregunta = "una pregunta vieja";
  assert.equal(estaParada(t), true);
  const lineas = textoDelAvisoDeParada(t).split("\n");
  assert.deepEqual(lineas.slice(0, 2), ["👩‍💻 *COORDINADOR*", "*T-77:* ¿Cuánto es el abono mínimo?"]);
  assert.ok(lineas[2].startsWith("https://"));
  assert.equal(textoDelAvisoDeParada(t).split("\n").length, 3);
  assert.equal(marcaDeLaParada(t), "APROBADO|ronda 1|¿Cuánto es el abono mínimo?");
  assert.notEqual(marcaDeLaParada(t), marcaDeLaParada(previa(2, "¿Cuánto es el abono mínimo?")));
  assert.equal(estaParada(previa(1, "¿x?", { respondidaEn: "2026-11-29T11:00:00Z" })), false, "ya respondida: no está parada");
});

await pruebaAsync("una tarjeta APROBADO con pregunta previa sí avisa, una sola vez por ronda y uno nuevo por la ronda siguiente", async () => {
  guardarNumero();
  estado.previas = [previa(1, "¿Cuánto es el abono mínimo?")];
  await vuelta(DIA);
  await vuelta(new Date(DIA.getTime() + MIN));
  assert.equal(estado.enviados.length, 1);
  assert.ok(estado.enviados[0].text.includes("*T-77:* ¿Cuánto es el abono mínimo?"));
  assert.equal(guardado().paradas.pre1, "APROBADO|ronda 1|¿Cuánto es el abono mínimo?");
  estado.previas = [previa(2, "¿Se devuelve el abono?")];
  await vuelta(new Date(DIA.getTime() + 2 * MIN));
  assert.equal(estado.enviados.length, 2);
  estado.previas = [];
  await vuelta(new Date(DIA.getTime() + 3 * MIN));
  assert.equal(guardado().paradas?.pre1, undefined, "contestada: la marca se olvida");
});

await pruebaAsync("si falla la revisión de paradas, los demás avisos siguen", async () => {
  guardarNumero();
  estado.ajustes.set("alertas:solo-urgentes:ws1", "false");
  estado.latido = new Date(DIA.getTime() - 30 * MIN).toISOString();
  // La línea Admin se rompe (lanza en vez de devolver el error): el aviso de parada revienta, pero el barrido de siempre sigue
  // y deja la alerta del «caído» antes de intentar su propio envío.
  estado.esperando = [tarjeta()];
  falso.whatsAppChannel.findFirst = async () => {
    throw new Error("la base no responde");
  };
  await vuelta(DIA);
  assert.ok(estado.alertas.some((a) => a.clave === "auto:caido"), "el «caído» sigue su camino");
  assert.equal(guardado().paradas?.abc, undefined);
});


console.log("ok - aviso de parada, punta a punta");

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
    dudas: [],
    dueno: "Alexander Moreno",
    vista: null,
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
  workspace: { findUnique: async () => ({ owner: { name: estado.dueno } }) },
  tarjetaTablero: {
    findMany: async ({ where } = {}) => (where?.estado === "APROBADO" ? estado.previas : where?.estado?.in?.includes("APROBADO") ? estado.dudas : []),
    count: async () => 0,
    findFirst: async ({ where } = {}) => estado.dudas.find((t) => t.id === where?.id) ?? null,
    updateMany: async ({ where, data }) => {
      const t = estado.dudas.find((x) => x.id === where.id);
      if (t) t.resultado = data.resultado;
      return { count: t ? 1 : 0 };
    },
  },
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
    vistaDelCoordinador: async () => estado.vista ?? { trabajando: 10, meta: 10, motivoBajoMeta: null },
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

/* ------------------------------------------------------------------ preguntas antes de planear y fila quieta (8-dic-2026) */

const deLaFila = () => JSON.parse(estado.ajustes.get("tablero:avisos-dueno:fila:ws1") ?? "{}");
const LARGA = `¿Cuánto es el abono mínimo para reservar? ${"Detalle de la duda que no se puede cortar. ".repeat(12)}FIN-DE-LA-PREGUNTA`;

await pruebaAsync("pregunta previa: sale UN WhatsApp con T-n, título, la pregunta COMPLETA, la categoría y cómo responder; no va por el aviso de parada", async () => {
  guardarNumero();
  assert.ok(LARGA.length > 500);
  estado.previas = [previa(1, LARGA)];
  await vuelta(DIA);
  await vuelta(new Date(DIA.getTime() + MIN));
  assert.equal(estado.enviados.length, 1, "uno solo, aunque pasen dos vueltas");
  const { text, phoneNumber, instanceName } = estado.enviados[0];
  assert.equal(phoneNumber, NUMERO_DUENO);
  assert.equal(instanceName, "admin-inst");
  assert.ok(text.startsWith("👩‍💻 *COORDINADOR*"));
  assert.ok(text.includes("T-77 «Abonos»"));
  assert.ok(text.includes(LARGA.replace(/\s+/g, " ").trim()), "la pregunta va completa, sin cortar");
  assert.ok(text.includes("(plata)"));
  assert.match(text, /dile a Claude por voz «responde la pregunta de T-77/);
  assert.ok(text.includes("https://app.aizenbot.com/cliente/tablero-ia?tarjeta=pre1"));
  assert.equal(guardado().paradas?.pre1, undefined, "el aviso de parada ya no la manda");
  assert.equal(deLaFila().tarjetas.pre1.marca, "pregunta|ronda 1");
});

await pruebaAsync("pregunta previa: recordatorio cada 2 h mientras no responda, una ronda nueva avisa enseguida y al responder se olvida", async () => {
  guardarNumero();
  estado.previas = [previa(1, "¿Cuánto es el abono mínimo?", { cuando: DIA.toISOString() })];
  await vuelta(DIA);
  await vuelta(new Date(DIA.getTime() + 119 * MIN));
  assert.equal(estado.enviados.length, 1, "antes de 2 h no recuerda");
  await vuelta(new Date(DIA.getTime() + 2 * HORA));
  assert.equal(estado.enviados.length, 2);
  assert.match(estado.enviados[1].text, /recordatorio: lleva 2 h esperando/);
  await vuelta(new Date(DIA.getTime() + 3 * HORA));
  assert.equal(estado.enviados.length, 2, "máximo uno cada 2 h");
  estado.previas = [previa(2, "¿Se devuelve el abono?")];
  await vuelta(new Date(DIA.getTime() + 3 * HORA + MIN));
  assert.equal(estado.enviados.length, 3, "ronda nueva: enseguida");
  assert.ok(estado.enviados[2].text.includes("¿Se devuelve el abono?"));
  estado.previas = [];
  await vuelta(new Date(DIA.getTime() + 3 * HORA + 2 * MIN));
  assert.equal(deLaFila().tarjetas.pre1, undefined, "contestada: se olvida");
});

await pruebaAsync("pregunta previa de noche: la nueva sale, el recordatorio espera a las 7 a. m.; con el interruptor apagado, nada", async () => {
  guardarNumero();
  estado.previas = [previa(1, "¿Cuánto?")];
  await vuelta(NOCHE);
  assert.equal(estado.enviados.length, 1);
  await vuelta(new Date(NOCHE.getTime() + 3 * HORA)); // 2 a. m.
  assert.equal(estado.enviados.length, 1);
  reiniciar();
  guardarNumero();
  estado.ajustes.set("tablero:avisos-dueno:activo:ws1", "false");
  estado.previas = [previa(1, "¿Cuánto?")];
  await vuelta(DIA);
  assert.equal(estado.enviados.length, 0);
});

await pruebaAsync("pregunta previa: si el WhatsApp no sale no se anota y se reintenta; /preguntar la manda sin esperar la vuelta", async () => {
  estado.previas = [previa(1, "¿Cuánto?")];
  await vuelta(DIA);
  assert.equal(estado.enviados.length, 0);
  assert.equal(deLaFila().tarjetas?.pre1, undefined);
  assert.equal(deLaFila().ultimo.salio, false);
  guardarNumero();
  // Lo que llama la ruta /preguntar (sin la vista del Coordinador).
  assert.equal(await avisos.revisarPreguntasYFila("ws1", new Date(DIA.getTime() + MIN)), 1);
  assert.equal(estado.enviados.length, 1);
  // Dos llamadas a la vez (la ruta y el reloj) no mandan dos mensajes.
  reiniciar();
  guardarNumero();
  estado.previas = [previa(1, "¿Cuánto?")];
  await Promise.all([avisos.revisarPreguntasYFila("ws1", DIA), avisos.revisarPreguntasYFila("ws1", DIA)]);
  assert.equal(estado.enviados.length, 1);
});

const itemDeFila = (id, titulo, estadoDeLaTarjeta, horas, motivo = null, extra = {}) => ({
  tarjetaId: id, titulo, numero: 500 + horas, estado: estadoDeLaTarjeta, motivo, link: `https://app.aizenbot.com/cliente/tablero-ia?tarjeta=${id}`,
  enFilaDesde: new Date(DIA.getTime() - horas * HORA).toISOString(), ...extra,
});
const vistaCon = ({ siguientes = [], bloqueadas = [], esperando = [], ...extra }) => ({
  trabajando: 2, meta: 10, motivoBajoMeta: null, enLinea: true, tareas: [], trabaMas: null,
  sesionClaude: { vencida: false, desde: null, texto: null }, uso: { limiteAlcanzado: false, reiniciaEn: null, motor: null, texto: "sin límite" },
  fila: { siguientes, bloqueadas }, esperandoAOtra: { cantidad: esperando.length, esperanTuSiFinal: 0, tarjetas: esperando }, ...extra,
});

await pruebaAsync("fila quieta: APROBADO o PLAN_APROBADO con más de 1 hora avisa con el motivo exacto, juntas en un mensaje y máximo 1 cada 2 h", async () => {
  guardarNumero();
  estado.vista = vistaCon({
    siguientes: [itemDeFila("libre", "Libre hace 3 h", "APROBADO", 3), itemDeFila("nueva", "Recién aprobada", "APROBADO", 0.5), itemDeFila("sube", "Subiendo", "SUBIENDO", 5)],
    bloqueadas: [
      itemDeFila("dep", "Depende", "PLAN_APROBADO", 2, "Espera a la tarjeta «La base»"),
      itemDeFila("choca", "Choca", "APROBADO", 2, "toca la misma zona que otra tarea"),
      { tarjetaId: "dueno", titulo: "Plan listo", motivo: "Espera tu aprobación del plan", link: "x" },
    ],
    esperando: [itemDeFila("dep", "Depende", "PLAN_APROBADO", 2, "Esperando a «La base», que está en error")],
    motivoBajoMeta: "pausado por el uso de Claude (96 % de 95 %) — 2 de 10 trabajando",
  });
  await vuelta(DIA);
  assert.equal(estado.enviados.length, 1);
  const { text } = estado.enviados[0];
  assert.match(text, /⏳ \*T-503 «Libre hace 3 h»\* lleva 3 h en la fila sin que se tome: pausado por el uso de Claude \(96 % de 95 %\)\n/);
  assert.match(text, /«Depende»\* lleva 2 h en la fila sin que se tome: Esperando a «La base», que está en error/);
  assert.match(text, /«Choca»\* lleva 2 h en la fila sin que se tome: toca la misma zona que otra tarea/);
  for (const fuera of ["Recién aprobada", "Subiendo", "Plan listo"]) assert.ok(!text.includes(fuera), fuera);
  await vuelta(new Date(DIA.getTime() + HORA));
  assert.equal(estado.enviados.length, 2, "la de 0,5 h cumple su hora y avisa sola");
  assert.ok(estado.enviados[1].text.includes("Recién aprobada"));
  assert.ok(!estado.enviados[1].text.includes("Libre hace 3 h"), "las ya avisadas no repiten antes de 2 h");
  await vuelta(new Date(DIA.getTime() + 2 * HORA));
  assert.equal(estado.enviados.length, 3, "a las 2 h vuelven las primeras");
  assert.ok(estado.enviados[2].text.includes("Libre hace 3 h"));
  assert.ok(!estado.enviados[2].text.includes("Recién aprobada"));
  // Se tomó: se olvida.
  estado.vista = vistaCon({});
  await vuelta(new Date(DIA.getTime() + 2 * HORA + MIN));
  assert.deepEqual(deLaFila().tarjetas, {});
});

await pruebaAsync("fila quieta: el motivo de la libre (apagado, sesión vencida, límite, sin puesto) y una que espera respuesta no sale dos veces", async () => {
  const libre = (extra) => avisos.motivoDeLaFilaLibre({ enLinea: true, sesionClaude: { texto: null }, uso: { limiteAlcanzado: false, texto: "" }, motivoBajoMeta: null, ...extra });
  assert.equal(libre({ enLinea: false }), "el Coordinador está apagado o sin conexión");
  assert.equal(libre({ sesionClaude: { texto: "En pausa: sesión de Claude vencida" } }), "En pausa: sesión de Claude vencida");
  assert.match(libre({ uso: { limiteAlcanzado: true, texto: "vuelve a las 3 p. m." } }), /límite de uso \(vuelve a las 3 p\. m\.\)/);
  assert.match(libre({}), /sin puesto libre/);
  guardarNumero();
  estado.previas = [previa(1, "¿Cuánto?")];
  estado.vista = vistaCon({ siguientes: [itemDeFila("pre1", "Abonos", "APROBADO", 5)] });
  await vuelta(DIA);
  assert.equal(estado.enviados.length, 1);
  assert.equal(estado.enviados[0].text.match(/Abonos/g).length, 1, "va como pregunta, no también como quieta");
  // De noche las quietas esperan.
  reiniciar();
  guardarNumero();
  estado.vista = vistaCon({ siguientes: [itemDeFila("libre", "Libre", "APROBADO", 3)] });
  await vuelta(NOCHE);
  assert.equal(estado.enviados.filter((m) => m.text.includes("⏳")).length, 0);
});

/* ------------------------------------------------------------------ dudas que siguen (9-dic-2026, parte 2 de 4) */

const conDuda = (extra = {}, id = "duda1", numero = 77) => ({
  id, numero, titulo: "Abonos", detalle: "", estado: "PLANEANDO", plan: null, zonaProtegida: [],
  resultado: { dudasQueSiguen: [{ pregunta: "¿Cuánto es el abono mínimo?", sigueCon: "el mismo abono para todos", cuando: "2026-11-27T14:00:00Z", respondida: false, ...extra }] },
});

await pruebaAsync("duda que sigue: UN WhatsApp de persona con las 5 líneas en orden, el link al final, sin categorías ni «no se planea»", async () => {
  guardarNumero();
  estado.dudas = [conDuda()];
  await vuelta(DIA);
  assert.equal(estado.enviados.length, 1, "un solo mensaje");
  const { text, phoneNumber, instanceName } = estado.enviados[0];
  assert.equal(phoneNumber, NUMERO_DUENO);
  assert.equal(instanceName, "admin-inst");
  const lineas = text.split("\n");
  assert.equal(lineas[0], "👩‍💻 *COORDINADOR*");
  assert.equal(lineas[1], "Hola Alexander, te tengo una duda con la T-77 (Abonos), ¿me ayudas a responder?");
  assert.equal(lineas[2], "¿Cuánto es el abono mínimo?");
  assert.equal(lineas[3], "Mientras tanto sigo con: el mismo abono para todos.");
  assert.equal(lineas[4], "Si quieres otra cosa, respóndeme aquí o dile a Claude «responde la T-77: …».");
  assert.equal(lineas[5], "https://app.aizenbot.com/cliente/tablero-ia?tarjeta=duda1", "el link va solo al final");
  assert.equal(lineas.length, 6);
  assert.ok(!text.includes("Pregunta ("));
  assert.ok(!text.includes("no se planea hasta que respondas"));
  assert.ok(estado.dudas[0].resultado.dudasQueSiguen[0].avisadaEn, "queda marcada en el resultado");
});

await pruebaAsync("duda que sigue: no se repite (ni a la siguiente vuelta, ni a las 2 h ni a las 4 h) y no sale como pregunta previa ni como parada", async () => {
  guardarNumero();
  estado.dudas = [conDuda()];
  await vuelta(DIA);
  await vuelta(new Date(DIA.getTime() + MIN));
  await vuelta(new Date(DIA.getTime() + 2 * HORA));
  await vuelta(new Date(DIA.getTime() + 4 * HORA));
  assert.equal(estado.enviados.length, 1);
  assert.equal(deLaFila().tarjetas?.duda1, undefined, "no entra al recordatorio de la fila");
});

await pruebaAsync("duda que sigue: sin sigueCon dice «lo que dice el plan»; una duda por tarjeta; respondida o ya avisada no salen; sin número reintenta", async () => {
  estado.dudas = [conDuda({ sigueCon: "" }), conDuda({ respondida: true }, "duda2", 78), conDuda({ avisadaEn: "2026-11-27T14:30:00Z" }, "duda3", 79)];
  await vuelta(DIA);
  assert.equal(estado.enviados.length, 0, "sin número no sale");
  assert.equal(estado.dudas[0].resultado.dudasQueSiguen[0].avisadaEn, undefined, "y no se marca");
  guardarNumero();
  await vuelta(new Date(DIA.getTime() + MIN));
  assert.equal(estado.enviados.length, 1, "solo la que no está respondida ni avisada");
  assert.ok(estado.enviados[0].text.includes("Mientras tanto sigo con lo que dice el plan."));
  assert.ok(estado.enviados[0].text.includes("T-77"));
});

await pruebaAsync("duda que sigue: con el interruptor apagado no sale; sin nombre el saludo va sin nombre; /preguntar la manda sin esperar la vuelta", async () => {
  guardarNumero();
  estado.ajustes.set("tablero:avisos-dueno:activo:ws1", "false");
  estado.dudas = [conDuda()];
  await vuelta(DIA);
  assert.equal(estado.enviados.length, 0);
  estado.ajustes.delete("tablero:avisos-dueno:activo:ws1");
  estado.dueno = null;
  assert.equal(await avisos.revisarPreguntasYFila("ws1", DIA), 1);
  assert.ok(estado.enviados[0].text.split("\n")[1].startsWith("Hola, te tengo una duda con la T-77"));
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

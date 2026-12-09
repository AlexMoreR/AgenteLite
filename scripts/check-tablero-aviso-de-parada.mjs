// Aviso de parada. Parte 1: reglas puras (cuándo, qué pregunta y el texto de 3 líneas). Parte 2: punta a punta con un prisma
// y un WhatsApp FALSOS (cuándo sale, una vez por parada, de noche, sin tope, siempre al dueño). No necesita base ni red.
// Correr: npm run test:tablero-aviso-de-parada
import assert from "node:assert/strict";
import fs from "node:fs";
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
    equipo: [],
    vista: null,
    alertas: [],
    enviados: [],
    fallaElEnvio: false,
    liberaciones: 0,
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
    findMany: async ({ where } = {}) => (where?.estado === "APROBADO" ? estado.previas : where?.estado?.in?.includes("APROBADO") ? estado.dudas : where && !("estado" in where) ? estado.dudas : []),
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
  "./aviso-al-que-pidio": {
    destinosReales: async () => ({ personas: estado.equipo ?? [], numeroDeAlexander: null }),
    destinoDelAviso: (para) => {
      const p = (estado.equipo ?? []).find((x) => x.userId === para);
      return p ? { numero: p.numero, nombre: p.nombre.split(" ")[0] } : null;
    },
  },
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

/* ------------------------------------------------------------------ vigilante de la fila (9-dic-2026, parte 3 de 4) */

const vigilanteMocks = {
  "@/lib/prisma": { prisma: prismaFalso },
  "./avisos-al-dueno": avisos,
  "./coordinador-en-vivo": {
    vistaDelCoordinador: async () => estado.vista,
    dejarSenalRecuperate: async (workspaceId, ahora) => {
      const key = `tablero:vigilante-recuperate:${workspaceId}`;
      if (!estado.ajustes.has(key)) estado.ajustes.set(key, JSON.stringify({ cuando: ahora.toISOString() }));
    },
  },
  "./trabajador": {
    liberarCandadosSinLatido: async () => {
      estado.liberaciones = (estado.liberaciones ?? 0) + 1;
      return { liberadas: ["tarjeta-vieja"] };
    },
  },
  "./tableros": mocks["./tableros"],
};
const vigilante = cargar("src/features/tableros-inteligentes/services/vigilante-de-la-fila.ts", vigilanteMocks);
const filaReglas = cargar("src/features/tableros-inteligentes/services/aviso-de-fila.ts", { "./tableros": mocks["./tableros"] });

const itemDeFila = (id, titulo, motivo = "Lista, se toma en la próxima vuelta") => ({
  tarjetaId: id, titulo, numero: 500, estado: "APROBADO", motivo, link: `https://app.aizenbot.com/cliente/tablero-ia?tarjeta=${id}`, enFilaDesde: DIA.toISOString(),
});
const vistaCon = ({ siguientes = [], tareas = [], ...extra }) => ({
  trabajando: 2, meta: 10, motivoBajoMeta: null, enLinea: true, tareas, trabaMas: null,
  sesionClaude: { vencida: false, desde: null, texto: null }, uso: { limiteAlcanzado: false, reiniciaEn: null, motor: null, texto: "sin límite" },
  fila: { siguientes, bloqueadas: [] }, ...extra,
});
const senal = () => estado.ajustes.get("tablero:vigilante-recuperate:ws1");
const vigilar = (cuando) => vigilante.vigilarLaFila("ws1", cuando);
const delVigilante = () => estado.enviados.filter((m) => m.text.includes("nada arranca"));

await pruebaAsync("vigilante: con una tomable y puesto libre, a los 15 min deja la señal y suelta candados; a los 30 sale el WhatsApp con el motivo; a los 31 y 90 no; a las 2 h sí", async () => {
  guardarNumero();
  estado.vista = vistaCon({ siguientes: [itemDeFila("t1", "Una tarea")] });
  await vigilar(DIA);
  await vigilar(new Date(DIA.getTime() + 14 * MIN));
  assert.equal(senal(), undefined, "a los 14 min todavía no");
  assert.equal(estado.liberaciones ?? 0, 0);
  await vigilar(new Date(DIA.getTime() + 15 * MIN));
  assert.equal(JSON.parse(senal()).cuando, new Date(DIA.getTime() + 15 * MIN).toISOString(), "la señal lleva su hora");
  assert.equal(estado.liberaciones, 1, "soltó los candados sin latido");
  assert.equal(guardado().historial[0].tipo, "vigilante_recuperate", "anotado en el historial");
  assert.equal(delVigilante().length, 0, "a los 15 min no hay WhatsApp");
  await vigilar(new Date(DIA.getTime() + 20 * MIN));
  assert.equal(estado.liberaciones, 1, "la señal sale una sola vez por episodio");
  await vigilar(new Date(DIA.getTime() + 29 * MIN));
  assert.equal(delVigilante().length, 0);
  await vigilar(new Date(DIA.getTime() + 30 * MIN));
  assert.equal(delVigilante().length, 1);
  const { text, phoneNumber, instanceName } = delVigilante()[0];
  assert.equal(phoneNumber, NUMERO_DUENO);
  assert.equal(instanceName, "admin-inst");
  assert.ok(text.startsWith("👩‍💻 *COORDINADOR*"));
  assert.ok(!text.includes("Lista, se toma en la próxima vuelta"), "el motivo de relleno no sale en el WhatsApp");
  assert.ok(text.includes("ninguna sesión del Coordinador ha tomado la tarea; revisa que aizen1 esté encendido"), "la causa en palabras sencillas");
  assert.ok(text.includes("1 tarea lista para tomar") && text.includes("30 min"));
  assert.equal(text.split("\n").length, 3);
  await vigilar(new Date(DIA.getTime() + 31 * MIN));
  await vigilar(new Date(DIA.getTime() + 90 * MIN));
  assert.equal(delVigilante().length, 1, "a los 31 y a los 90 min no sale otro");
  await vigilar(new Date(DIA.getTime() + 149 * MIN));
  assert.equal(delVigilante().length, 1);
  await vigilar(new Date(DIA.getTime() + 150 * MIN)); // 2 h después del primero
  assert.equal(delVigilante().length, 2, "a las 2 h del primero sí");
  assert.ok(guardado().historial.some((h) => h.tipo === "vigilante_fila" && h.salio));
});

await pruebaAsync("vigilante: sin puesto libre, con el límite de uso, sin tomables o con algo que arranca, no hace nada", async () => {
  guardarNumero();
  const sigue = async (vista) => {
    estado.vista = vista;
    for (const minutos of [0, 15, 30, 45]) await vigilar(new Date(DIA.getTime() + minutos * MIN));
  };
  await sigue(vistaCon({ siguientes: [itemDeFila("t1", "Una")], trabajando: 10, meta: 10 }));
  await sigue(vistaCon({ siguientes: [itemDeFila("t1", "Una")], uso: { limiteAlcanzado: true, reiniciaEn: null, motor: null, texto: "vuelve a las 3 p. m." } }));
  await sigue(vistaCon({ siguientes: [] }));
  assert.equal(senal(), undefined, "ni señal");
  assert.equal(estado.enviados.length, 0, "ni WhatsApp");
  assert.equal(estado.liberaciones ?? 0, 0);
  // Algo arranca a los 14 min: la cuenta empieza de nuevo.
  reiniciar();
  guardarNumero();
  estado.vista = vistaCon({ siguientes: [itemDeFila("t1", "Una")] });
  await vigilar(DIA);
  estado.vista = vistaCon({ siguientes: [itemDeFila("t1", "Una")], tareas: [{ tarjetaId: "nueva" }] });
  await vigilar(new Date(DIA.getTime() + 14 * MIN));
  await vigilar(new Date(DIA.getTime() + 15 * MIN));
  assert.equal(senal(), undefined, "arrancó una: se reinicia la cuenta");
  await vigilar(new Date(DIA.getTime() + 29 * MIN));
  assert.equal(senal() !== undefined, true, "15 min después de la que arrancó");
});

await pruebaAsync("vigilante: de noche no avisa (sale a las 7 a. m. si sigue) pero la señal sí queda; con avisos apagados no hay WhatsApp", async () => {
  guardarNumero();
  const ocho45 = new Date("2026-11-28T01:45:00Z"); // 8:45 p. m. de Bogotá
  estado.vista = vistaCon({ siguientes: [itemDeFila("t1", "Una")] });
  await vigilar(ocho45);
  await vigilar(new Date(ocho45.getTime() + 15 * MIN)); // 9:00 p. m.
  assert.ok(senal(), "la señal no espera a la mañana");
  await vigilar(new Date(ocho45.getTime() + 40 * MIN)); // 9:25 p. m.
  await vigilar(new Date("2026-11-28T11:59:00Z")); // 6:59 a. m.
  assert.equal(delVigilante().length, 0, "en el silencio no sale");
  await vigilar(new Date("2026-11-28T12:00:00Z")); // 7:00 a. m.
  assert.equal(delVigilante().length, 1, "a las 7 a. m. sale");
  reiniciar();
  guardarNumero();
  estado.ajustes.set("tablero:avisos-dueno:activo:ws1", "false");
  estado.vista = vistaCon({ siguientes: [itemDeFila("t1", "Una")] });
  await vigilar(DIA);
  await vigilar(new Date(DIA.getTime() + 40 * MIN));
  assert.equal(estado.enviados.length, 0);
  assert.ok(senal(), "la recuperación no es un aviso: igual queda");
});

const usoPausado = (reiniciaEn, estadoDelUso = "pausado") => ({ texto: "Pausado por uso de Claude hasta lun 30 nov, 3:00 p. m. (sesión 93 %)", estado: estadoDelUso, reiniciaEn, activa: true, umbral: 90 });
const delaSemana = () => estado.enviados.filter((m) => m.text.includes("límite de uso de Claude de la semana"));

await pruebaAsync("vigilante: pausa normal por uso de Claude (reanuda en menos de 12 h): ni aviso, ni señal, ni cuenta de minutos", async () => {
  reiniciar();
  guardarNumero();
  const reinicia = new Date(DIA.getTime() + 5 * 3_600_000).toISOString();
  estado.vista = vistaCon({ siguientes: [itemDeFila("t1", "Una")], usoDeClaude: usoPausado(reinicia) });
  for (const minutos of [0, 15, 30, 60, 120]) await vigilar(new Date(DIA.getTime() + minutos * MIN));
  assert.equal(estado.enviados.length, 0, "ningún WhatsApp");
  assert.equal(senal(), undefined, "ni señal de recuperar");
  assert.equal(estado.liberaciones ?? 0, 0);
  const d = filaReglas.decidirVigilante({ estado: filaReglas.ESTADO_DEL_VIGILANTE_VACIO, tomables: 3, puestoLibre: true, limiteDeUso: false, pausaReiniciaEn: reinicia, enCurso: [], ahora: DIA, enSilencio: false });
  assert.equal(d.avisar, false);
  assert.equal(d.recuperar, false);
  assert.equal(d.avisarPausaSemanal, false);
});

await pruebaAsync("vigilante: con la pausa apagada en el panel, vencida o con el Coordinador apagado, sigue avisando como hoy", async () => {
  for (const [nombre, vista] of [
    ["interruptor apagado", vistaCon({ siguientes: [itemDeFila("t1", "Una")], usoDeClaude: usoPausado(new Date(DIA.getTime() + 5 * 3_600_000).toISOString(), "apagado") })],
    ["reanudación vencida", vistaCon({ siguientes: [itemDeFila("t1", "Una")], usoDeClaude: usoPausado(new Date(DIA.getTime() - 60 * MIN).toISOString()) })],
    ["sin hora de reanudación", vistaCon({ siguientes: [itemDeFila("t1", "Una")], usoDeClaude: usoPausado(null) })],
  ]) {
    reiniciar();
    guardarNumero();
    estado.vista = vista;
    for (const minutos of [0, 15, 30]) await vigilar(new Date(DIA.getTime() + minutos * MIN));
    assert.equal(delVigilante().length, 1, `${nombre}: avisa a los 30 min`);
    assert.ok(senal(), `${nombre}: deja la señal`);
  }
});

await pruebaAsync("vigilante: pausa de más de 12 h: un solo mensaje con el texto exacto (lunes 3:00 p. m.); no se repite; de noche espera a las 7 a. m.", async () => {
  reiniciar();
  guardarNumero();
  const reinicia = "2026-11-30T20:00:00Z"; // lunes 3:00 p. m. de Bogotá
  estado.vista = vistaCon({ siguientes: [itemDeFila("t1", "Una")], usoDeClaude: usoPausado(reinicia) });
  await vigilar(DIA);
  assert.equal(delaSemana().length, 1);
  assert.equal(delaSemana()[0].text, "👩‍💻 *COORDINADOR*\nMe pausé porque llegué al límite de uso de Claude de la semana. Sigo el lunes a las 3:00 p. m.");
  for (const minutos of [1, 30, 60, 300]) await vigilar(new Date(DIA.getTime() + minutos * MIN));
  assert.equal(delaSemana().length, 1, "con la misma pausa no manda otro");
  assert.equal(estado.enviados.length, 1, "y ningún aviso de fila parada");
  assert.ok(guardado().historial.some((h) => h.tipo === "vigilante_pausa_semanal" && h.salio));
  // De noche (9:30 p. m.): espera al fin del silencio y sale a las 7 a. m.
  reiniciar();
  guardarNumero();
  estado.vista = vistaCon({ siguientes: [], usoDeClaude: usoPausado(reinicia) });
  await vigilar(new Date("2026-11-28T02:30:00Z")); // 9:30 p. m.
  await vigilar(new Date("2026-11-28T11:59:00Z"));
  assert.equal(delaSemana().length, 0, "en el silencio no sale");
  await vigilar(new Date("2026-11-28T12:00:00Z"));
  assert.equal(delaSemana().length, 1, "a las 7 a. m. sale");
  await vigilar(new Date("2026-11-28T12:01:00Z"));
  assert.equal(delaSemana().length, 1);
  // Con avisos apagados no hay WhatsApp.
  reiniciar();
  guardarNumero();
  estado.ajustes.set("tablero:avisos-dueno:activo:ws1", "false");
  estado.vista = vistaCon({ siguientes: [], usoDeClaude: usoPausado(reinicia) });
  await vigilar(DIA);
  assert.equal(estado.enviados.length, 0);
});

prueba("vigilante: la causa de relleno se explica en palabras sencillas y lo demás se conserva", () => {
  const texto = filaReglas.textoDelAvisoDelVigilante({ tomables: 7, minutos: 30, motivo: "Lista, se toma en la próxima vuelta" }, "https://panel");
  assert.ok(!texto.includes("Lista, se toma"));
  assert.match(texto, /ninguna sesión del Coordinador ha tomado la tarea/);
  assert.match(filaReglas.causaEnPalabrasSencillas("Coordinador apagado"), /aizen1/);
  assert.equal(filaReglas.causaEnPalabrasSencillas("Espera a la tarjeta «A»"), "Espera a la tarjeta «A»");
  assert.equal(filaReglas.motivoDeLaTarjetaDeLaFila({ enLinea: true, pausaDeUsoTexto: "Pausado por uso de Claude hasta las 3:00 p. m." }), "Pausado por uso de Claude hasta las 3:00 p. m.");
});

await pruebaAsync("vigilante: el motivo sale de la primera tomable; sin motivo, el de la fila libre; el estado vacío y dañado no rompen", async () => {
  assert.equal(vigilante.motivoDelVigilante(vistaCon({ siguientes: [itemDeFila("a", "A", null), itemDeFila("b", "B", "Sesión sin señal hace 5 min (se libera a los 10)")] })), "Sesión sin señal hace 5 min (se libera a los 10)");
  assert.match(vigilante.motivoDelVigilante(vistaCon({ siguientes: [itemDeFila("a", "A", null)], enLinea: false })), /apagado/);
  estado.ajustes.set("tablero:vigilante-fila:ws1", "no es json");
  assert.deepEqual(await vigilante.leerEstadoDelVigilante("ws1"), { sinArrancarDesde: null, enCurso: [], recuperadoEn: null, avisadoEn: null });
  assert.deepEqual(filaReglas.decidirVigilante({ estado: filaReglas.ESTADO_DEL_VIGILANTE_VACIO, tomables: 0, puestoLibre: true, limiteDeUso: false, enCurso: [], ahora: DIA, enSilencio: false }).avisar, false);
});

await pruebaAsync("vigilarLaFilaDeTodos: recorre los negocios y un fallo en uno no frena al resto", async () => {
  guardarNumero();
  estado.vista = vistaCon({ siguientes: [itemDeFila("t1", "Una")] });
  await vigilante.vigilarLaFilaDeTodos(DIA);
  const resultado = await vigilante.vigilarLaFilaDeTodos(new Date(DIA.getTime() + 15 * MIN));
  assert.equal(resultado.recuperaciones, 1);
  estado.vista = null; // la vista rompe: no lanza
  assert.deepEqual(await vigilante.vigilarLaFilaDeTodos(new Date(DIA.getTime() + 16 * MIN)), { recuperaciones: 0, avisos: 0 });
});

await pruebaAsync("ya no hay aviso de «1 hora en la fila»: una tomable vieja en la fila no manda nada por ese camino", async () => {
  guardarNumero();
  estado.vista = vistaCon({ siguientes: [itemDeFila("t1", "Vieja")] });
  await vuelta(DIA);
  assert.equal(estado.enviados.filter((m) => m.text.includes("en la fila sin que se tome")).length, 0);
});

/* ------------------------------------------------------------------ regla de las 12 horas (9-dic-2026) */

prueba("regla de las 12 h: caso raro y clienta se sueltan con más de 12 h; plata y política nunca; sin fecha, sigue esperando", () => {
  const { preguntaPreviaVencida, preguntaPreviaQueEspera } = reglas;
  const hace = (h) => new Date(DIA.getTime() - h * HORA).toISOString();
  assert.equal(preguntaPreviaVencida({ categoria: "caso_raro", cuando: hace(13) }, DIA), true);
  assert.equal(preguntaPreviaVencida({ categoria: "clienta", cuando: hace(12.5) }, DIA), true);
  assert.equal(preguntaPreviaVencida({ categoria: "caso_raro", cuando: hace(11) }, DIA), false);
  assert.equal(preguntaPreviaVencida({ categoria: "plata", cuando: hace(300) }, DIA), false);
  assert.equal(preguntaPreviaVencida({ categoria: "politica", cuando: hace(300) }, DIA), false);
  assert.equal(preguntaPreviaVencida({ categoria: "caso_raro", cuando: "no es fecha" }, DIA), false);
  const tarjeta = (categoria, h) => ({ estado: "APROBADO", resultado: { preguntaPrevia: { pregunta: "¿x?", categoria, ronda: 1, cuando: hace(h) } } });
  assert.equal(preguntaPreviaQueEspera(tarjeta("caso_raro", 13), DIA), null, "vuelve a la fila tomable");
  assert.ok(preguntaPreviaQueEspera(tarjeta("caso_raro", 2), DIA));
  assert.ok(preguntaPreviaQueEspera(tarjeta("plata", 40), DIA), "plata sigue esperando");
});

prueba("regla de las 12 h en /candidatas y /tomar: el SQL suelta caso_raro y clienta, no plata ni política", () => {
  const fuente = fs.readFileSync("src/features/tableros-inteligentes/services/sql-trabajador.ts", "utf8");
  const bloque = fuente.slice(fuente.indexOf("const ESPERA_PREGUNTA_PREVIA"), fuente.indexOf("const whereSinLaVia"));
  assert.ok(bloque.includes("IN ('caso_raro', 'clienta')"));
  assert.ok(bloque.includes("interval '12 hours'"));
  assert.ok(!bloque.includes("'plata'") && !bloque.includes("'politica'"));
});

const previaDe = (categoria, horas, extra = {}) => ({
  id: "pre1", numero: 77, titulo: "Abonos", detalle: "", estado: "APROBADO", plan: null, zonaProtegida: [],
  resultado: { preguntaPrevia: { pregunta: "¿Cuánto?", categoria, ronda: 1, cuando: new Date(DIA.getTime() - horas * HORA).toISOString(), ...extra } },
});

await pruebaAsync("regla de las 12 h en los avisos: una de caso raro con más de 12 h deja de avisar y de recordarse; una de plata sigue con su recordatorio cada 2 h", async () => {
  guardarNumero();
  estado.previas = [previaDe("caso_raro", 11)];
  await vuelta(DIA);
  assert.equal(estado.enviados.length, 1, "con 11 h todavía espera y avisa");
  await vuelta(new Date(DIA.getTime() + 2 * HORA)); // ya lleva 13 h
  assert.equal(estado.enviados.length, 1, "pasó las 12 h: no hay recordatorio");
  assert.equal(deLaFila().tarjetas.pre1, undefined, "se olvida: ya no espera");
  reiniciar();
  guardarNumero();
  estado.previas = [previaDe("plata", 40)];
  await vuelta(DIA);
  await vuelta(new Date(DIA.getTime() + 2 * HORA));
  await vuelta(new Date(DIA.getTime() + 4 * HORA));
  assert.equal(estado.enviados.length, 3, "plata: sale y se recuerda cada 2 h sin límite");
  assert.match(estado.enviados[2].text, /recordatorio/);
});

await pruebaAsync("una pregunta previa nueva genera su WhatsApp con el motivo a cualquier hora (también de noche)", async () => {
  guardarNumero();
  estado.previas = [previa(1, "¿Se paga a Laura la comisión CMB008?")];
  await vuelta(NOCHE);
  assert.equal(estado.enviados.length, 1);
  assert.ok(estado.enviados[0].text.includes("¿Se paga a Laura la comisión CMB008?"));
  assert.ok(estado.enviados[0].text.includes("(plata)"));
});

/* ------------------------------------------------------------------ dudas que siguen (9-dic-2026, parte 2 de 4) */

const conDuda = (extra = {}, id = "duda1", numero = 77) => ({
  id, numero, titulo: "Abonos", detalle: "", estado: "PLANEANDO", plan: null, zonaProtegida: [],
  resultado: { dudasQueSiguen: [{ pregunta: "¿Cuánto es el abono mínimo?", sigueCon: "el mismo abono para todos", cuando: "2026-11-27T14:00:00Z", respondida: false, ...extra }] },
});

await pruebaAsync("duda que sigue: sale solo el saludo (2 líneas, sin pregunta ni link) y queda saludoEn; la tarjeta no cambia de estado", async () => {
  guardarNumero();
  estado.dudas = [conDuda()];
  await vuelta(DIA);
  assert.equal(estado.enviados.length, 1, "un solo mensaje");
  const { text, phoneNumber, instanceName } = estado.enviados[0];
  assert.equal(phoneNumber, NUMERO_DUENO);
  assert.equal(instanceName, "admin-inst");
  assert.equal(text, "👩‍💻 *COORDINADOR*\nHola Alex, ¿me ayudas con una duda?");
  assert.ok(!text.includes("abono") && !text.includes("http"));
  const duda = estado.dudas[0].resultado.dudasQueSiguen[0];
  assert.equal(duda.saludoEn, DIA.toISOString(), "queda marcado el saludo");
  assert.equal(duda.avisadaEn, undefined);
  assert.equal(estado.dudas[0].estado, "PLANEANDO");
});

await pruebaAsync("duda que sigue: no se repite en la siguiente vuelta; insiste UNA vez a las 2 h (nunca de noche) y a las 24 h se cierra", async () => {
  guardarNumero();
  estado.dudas = [conDuda()];
  await vuelta(DIA);
  await vuelta(new Date(DIA.getTime() + MIN));
  assert.equal(estado.enviados.length, 1);
  assert.equal(deLaFila().tarjetas?.duda1, undefined, "no entra al recordatorio de la fila");
  await vuelta(new Date(DIA.getTime() + 2 * HORA));
  assert.equal(estado.enviados.length, 2, "la insistencia");
  assert.equal(estado.enviados[1].text, estado.enviados[0].text, "el mismo saludo");
  assert.ok(estado.enviados[1].text.startsWith("👩‍💻 *COORDINADOR*\n"), "la insistencia lleva la firma");
  assert.ok(estado.dudas[0].resultado.dudasQueSiguen[0].insistidoEn);
  await vuelta(new Date(DIA.getTime() + 4 * HORA));
  assert.equal(estado.enviados.length, 2, "una sola insistencia");
  await vuelta(new Date(DIA.getTime() + 27 * HORA));
  assert.ok(estado.dudas[0].resultado.dudasQueSiguen[0].cerradaEn, "a las 24 h sin respuesta se cierra");
});

await pruebaAsync("duda que sigue: de noche no sale nada y a las 7 a. m. sale; la segunda de la misma persona espera a que se cierre la primera", async () => {
  guardarNumero();
  estado.dudas = [conDuda(), conDuda({ pregunta: "¿Otra?" }, "duda2", 78)];
  await vuelta(NOCHE);
  assert.equal(estado.enviados.length, 0, "de noche no sale");
  const MANANA = new Date("2026-11-28T12:00:00Z"); // 7:00 a. m. de Bogotá
  await vuelta(MANANA);
  assert.equal(estado.enviados.length, 1, "una sola conversación abierta: la otra espera");
  assert.ok(estado.dudas[0].resultado.dudasQueSiguen[0].saludoEn);
  assert.equal(estado.dudas[1].resultado.dudasQueSiguen[0].saludoEn, undefined);
});

await pruebaAsync("duda que sigue: respondida o con avisadaEn (T-1200) no reciben saludo; sin número reintenta", async () => {
  estado.dudas = [conDuda({ respondida: true }, "duda2", 78), conDuda({ avisadaEn: "2026-11-27T14:30:00Z" }, "duda3", 79), conDuda({ sigueCon: "" })];
  await vuelta(DIA);
  assert.equal(estado.enviados.length, 0, "sin número no sale");
  assert.equal(estado.dudas[2].resultado.dudasQueSiguen[0].saludoEn, undefined, "y no se marca");
  guardarNumero();
  await vuelta(new Date(DIA.getTime() + MIN));
  assert.equal(estado.enviados.length, 1, "solo la que no está respondida ni avisada");
  assert.equal(estado.dudas[0].resultado.dudasQueSiguen[0].saludoEn, undefined);
  assert.equal(estado.dudas[1].resultado.dudasQueSiguen[0].saludoEn, undefined);
});

await pruebaAsync("duda que sigue: con el interruptor apagado no sale; sin nombre el saludo va sin nombre propio; /preguntar la manda sin esperar la vuelta", async () => {
  guardarNumero();
  estado.ajustes.set("tablero:avisos-dueno:activo:ws1", "false");
  estado.dudas = [conDuda()];
  await vuelta(DIA);
  assert.equal(estado.enviados.length, 0);
  estado.ajustes.delete("tablero:avisos-dueno:activo:ws1");
  estado.dueno = null;
  assert.equal(await avisos.revisarPreguntasYFila("ws1", DIA), 1);
  assert.equal(estado.enviados[0].text.split("\n")[1], "Hola Alex, ¿me ayudas con una duda?");
});

await pruebaAsync("duda que sigue: aunque la cuenta se llame «Magilus» el dueño recibe «Hola Alex» (sin para y con para ALEXANDER); una persona del Equipo, su primer nombre", async () => {
  guardarNumero();
  estado.dueno = "Magilus";
  estado.dudas = [conDuda()];
  await vuelta(DIA);
  assert.equal(estado.enviados.length, 1);
  assert.equal(estado.enviados[0].phoneNumber, NUMERO_DUENO);
  assert.equal(estado.enviados[0].instanceName, "admin-inst");
  assert.equal(estado.enviados[0].text.split("\n")[1], "Hola Alex, ¿me ayudas con una duda?");
  assert.ok(!/magilus/i.test(estado.enviados[0].text));
  estado.enviados.length = 0;
  estado.dudas = [conDuda({ para: "ALEXANDER" })];
  await vuelta(DIA);
  assert.equal(estado.enviados[0].text.split("\n")[1], "Hola Alex, ¿me ayudas con una duda?");
  estado.enviados.length = 0;
  estado.equipo = [{ userId: "u-ingrid", nombre: "Ingrid Rojas", numero: "573001112222" }];
  estado.dudas = [conDuda({ para: "u-ingrid" })];
  await vuelta(DIA);
  assert.equal(estado.enviados.length, 1);
  assert.equal(estado.enviados[0].phoneNumber, "573001112222");
  assert.equal(estado.enviados[0].text.split("\n")[1], "Hola Ingrid, ¿me ayudas con una duda?");
  estado.equipo = [];
  estado.dueno = "Alexander Moreno";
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

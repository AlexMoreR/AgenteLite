// Duda en dos pasos, parte 2: la lectura de las respuestas por la línea Admin (base y WhatsApp simulados).
// Correr: npm run test:tablero-conversacion-de-la-duda
import assert from "node:assert/strict";
import { test } from "node:test";
import { cargar } from "../../../../scripts/supervisor-cargar.mjs";

/* eslint-disable @typescript-eslint/no-explicit-any */
const ahora = new Date();
const hace = (horas: number) => new Date(ahora.getTime() - horas * 3_600_000).toISOString();

type Mundo = { tarjetas: any[]; enviados: { numero: string; texto: string }[]; guardadas: { numero: number; texto: string }[]; paso: any; ia: any[]; fallaEnvio: boolean; fallaGuardar: boolean };
// `cargar` guarda el módulo en caché: se carga una vez y cada prueba cambia el mundo simulado que usan los mocks.
let mundo: Mundo = { tarjetas: [], enviados: [], guardadas: [], paso: null, ia: [], fallaEnvio: false, fallaGuardar: false };
const prisma = {
  tarjetaTablero: {
    findMany: async ({ where }: any) => mundo.tarjetas.filter((t) => where.numero == null || t.numero === where.numero),
    findFirst: async ({ where }: any) => mundo.tarjetas.find((t) => (where.id ? t.id === where.id : t.numero === where.numero)) ?? null,
    updateMany: async ({ where, data }: any) => {
      const t = mundo.tarjetas.find((x) => x.id === where.id);
      if (!t || t.actualizadoEn.getTime() !== where.actualizadoEn.getTime()) return { count: 0 };
      t.resultado = data.resultado;
      t.actualizadoEn = new Date(t.actualizadoEn.getTime() + 1);
      return { count: 1 };
    },
  },
};
const mocks = {
  "@/lib/prisma": { prisma },
  "@/lib/evolution": {
    sendEvolutionTextMessageWithReconnect: async ({ phoneNumber, text }: any) => {
      if (mundo.fallaEnvio) throw new Error("sin línea");
      mundo.enviados.push({ numero: phoneNumber, texto: text });
    },
  },
  "./avisos-al-dueno": {
    normalizarTelefono: (v: unknown) => String(v ?? "").replace(/\D/g, "") || null,
    telefonoGuardado: async () => "573001112233",
  },
  "./aviso-al-que-pidio": {
    destinosReales: async () => ({ personas: [{ userId: "ingrid", nombre: "Ingrid", numero: "573009998877" }], numeroDeAlexander: "573001112233" }),
    destinoDelAviso: (para: string, d: any) => {
      if (para === "ALEXANDER" || para === "AGENTE") return d.numeroDeAlexander ? { numero: d.numeroDeAlexander, nombre: "Alexander" } : null;
      const p = d.personas.find((x: any) => x.userId === para);
      return p ? { numero: p.numero, nombre: p.nombre } : null;
    },
  },
  "./conversacion-de-la-duda": {
    llamarALaIAde: () => async () => null,
    pareceUnaDuda: (t: string) => /[?¿]|no entiendo/i.test(t),
    explicacionSinIA: (p: string, s: string) => `Te explico: ${p} Por ejemplo: si me dices que sí, sigo con ${s}. ¿Te parece bien? Contéstame sí o no.`,
    textoDelTope: (s: string) => `Lo dejo así: sigo con ${s}.`,
    resumirPregunta: async (p: string) => `corta: ${p}`,
    siguientePasoDeLaConversacion: async (e: any) => {
      mundo.ia.push(e);
      return mundo.paso;
    },
  },
  "./trabajador": {
    responderPreguntaDeTarjeta: async ({ actual, cuerpo }: any) => {
      if (mundo.fallaGuardar) throw new Error("La tarjeta cambió mientras tanto.");
      mundo.guardadas.push({ numero: actual.numero, texto: cuerpo.texto });
      return { ok: true };
    },
  },
};
const modulo: any = cargar("src/features/tableros-inteligentes/services/respuesta-por-whatsapp.ts", mocks);

function armar(tarjetas: any[]) {
  mundo = { tarjetas, enviados: [], guardadas: [], paso: null, ia: [], fallaEnvio: false, fallaGuardar: false };
  const actual = mundo;
  return {
    mundo: actual,
    escribir: (telefono: string, texto: string) => modulo.respuestaDelDuenoPorWhatsapp({ workspaceId: "w", tipoDeLinea: "ADMIN", instancia: "admin", entrante: true, telefono, texto }),
  };
}

const tarjeta = (numero: number, dudas: any[]) => ({
  id: `t${numero}`, numero, titulo: `Tarjeta ${numero}`, estado: "EN_CURSO", actualizadoEn: new Date(2026, 11, 9, 10, 0, 0, numero),
  resultado: { dudasQueSiguen: dudas },
});
const duda = (extra: any = {}) => ({ pregunta: "¿Usamos A o B?", sigueCon: "A", cuando: hace(3), respondida: false, saludoEn: hace(1), ...extra });
const dueno = "573001112233";
const ingrid = "573009998877";
const dudaDe = (t: any, i = 0) => t.resultado.dudasQueSiguen[i];

test("un número que no recibió ninguna duda abierta no guarda nada", async () => {
  const { mundo, escribir } = armar([tarjeta(1, [duda({ para: "ingrid" })])]);
  await escribir("573000000000", "sí");
  await escribir(dueno, "sí");
  assert.equal(mundo.enviados.length, 0);
  assert.equal(mundo.guardadas.length, 0);
});

test("primer mensaje: pregunta corta por la línea Admin, contestoEn y preguntadaEn", async () => {
  const { mundo, escribir } = armar([tarjeta(1, [duda({ para: "ingrid" })])]);
  await escribir(ingrid, "dime");
  const d = dudaDe(mundo.tarjetas[0]);
  assert.ok(d.contestoEn && d.preguntadaEn);
  assert.equal(d.preguntaCorta, "corta: ¿Usamos A o B?");
  assert.equal(mundo.enviados.length, 1);
  assert.equal(mundo.enviados[0].numero, ingrid);
  assert.equal(mundo.enviados[0].texto, "👩‍💻 *COORDINADOR*\ncorta: ¿Usamos A o B?\nMientras tanto sigo con A.");
  assert.deepEqual(d.conversacion.map((m: any) => m.quien), ["persona", "agente"]);
  // lo guardado va SIN la firma
  assert.equal(d.conversacion[1].texto, "corta: ¿Usamos A o B?\nMientras tanto sigo con A.");
});

test("una duda con `de: TECNICO` firma como TECNICO; sin `de` firma como COORDINADOR", async () => {
  const { mundo, escribir } = armar([tarjeta(1, [duda({ para: "ingrid", de: "TECNICO" })])]);
  await escribir(ingrid, "dime");
  assert.ok(mundo.enviados[0].texto.startsWith("👩‍💻 *TECNICO*\n"));
  const otra = armar([tarjeta(1, [duda({ para: "ingrid" })])]);
  await otra.escribir(ingrid, "dime");
  assert.ok(otra.mundo.enviados[0].texto.startsWith("👩‍💻 *COORDINADOR*\n"));
});

test("sin `para` la duda es del dueño; la de Ingrid no la lee él", async () => {
  const { mundo, escribir } = armar([tarjeta(1, [duda()]), tarjeta(2, [duda({ para: "ingrid" })])]);
  await escribir(dueno, "dime");
  assert.ok(dudaDe(mundo.tarjetas[0]).preguntadaEn);
  assert.equal(dudaDe(mundo.tarjetas[1]).contestoEn, undefined);
  assert.equal(mundo.enviados[0].numero, dueno);
});

test("un «no» responde que sigue el plan y cierra", async () => {
  const { mundo, escribir } = armar([tarjeta(1, [duda({ para: "ingrid" })])]);
  await escribir(ingrid, "Ahora no");
  assert.equal(mundo.enviados[0].texto, "👩‍💻 *COORDINADOR*\nListo, sigo con lo que dice el plan.");
  assert.ok(dudaDe(mundo.tarjetas[0]).cerradaEn);
  assert.equal(mundo.guardadas.length, 0);
  await escribir(ingrid, "hola otra vez");
  assert.equal(mundo.enviados.length, 1);
});

test("el «no» también sale firmado, con la firma de `de` si la trae", async () => {
  const { mundo, escribir } = armar([tarjeta(1, [duda({ para: "ingrid", de: "TECNICO" })])]);
  await escribir(ingrid, "Ahora no");
  assert.equal(mundo.enviados[0].texto, "👩‍💻 *TECNICO*\nListo, sigo con lo que dice el plan.");
});

test("si la pregunta no salió, el siguiente mensaje la vuelve a mandar", async () => {
  const { mundo, escribir } = armar([tarjeta(1, [duda({ para: "ingrid" })])]);
  mundo.fallaEnvio = true;
  await escribir(ingrid, "sí");
  assert.ok(dudaDe(mundo.tarjetas[0]).contestoEn);
  assert.equal(dudaDe(mundo.tarjetas[0]).preguntadaEn, undefined);
  mundo.fallaEnvio = false;
  await escribir(ingrid, "sí, dime");
  assert.ok(dudaDe(mundo.tarjetas[0]).preguntadaEn);
  assert.equal(mundo.enviados.length, 1);
});

const yaPreguntada = (extra: any = {}) => duda({ para: "ingrid", contestoEn: hace(0.5), preguntadaEn: hace(0.5), preguntaCorta: "¿A o B?", conversacion: [{ quien: "agente", texto: "¿A o B?", cuando: hace(0.5) }], ...extra });

test("explicar y preguntar: manda el texto, lo agrega a la conversación y NO guarda la respuesta", async () => {
  const { mundo, escribir } = armar([tarjeta(1, [yaPreguntada()])]);
  mundo.paso = { tipo: "explicar", texto: "Es como… por ejemplo…" };
  await escribir(ingrid, "¿qué es eso?");
  assert.equal(mundo.enviados[0].texto, "👩‍💻 *COORDINADOR*\nEs como… por ejemplo…");
  assert.equal(dudaDe(mundo.tarjetas[0]).conversacion.at(-1).texto, "Es como… por ejemplo…");
  assert.equal(mundo.guardadas.length, 0);
  const d = dudaDe(mundo.tarjetas[0]);
  assert.equal(d.cerradaEn, undefined);
  assert.deepEqual(d.conversacion.map((m: any) => m.quien), ["agente", "persona", "agente"]);
  assert.equal(mundo.ia[0].conversacion.at(-1).texto, "¿qué es eso?");
});

test("respuesta: se guarda por la ruta de la T-1200, se confirma y se cierra", async () => {
  const { mundo, escribir } = armar([tarjeta(1, [yaPreguntada()])]);
  mundo.paso = { tipo: "respuesta", respuesta: "el B", texto: "Listo, queda el B." };
  await escribir(ingrid, "el B");
  assert.deepEqual(mundo.guardadas, [{ numero: 1, texto: "el B" }]);
  assert.equal(mundo.enviados[0].texto, "👩‍💻 *COORDINADOR*\nListo, queda el B.");
  assert.equal(dudaDe(mundo.tarjetas[0]).conversacion.at(-1).texto, "Listo, queda el B.");
  assert.ok(dudaDe(mundo.tarjetas[0]).cerradaEn);
});

test("al llegar a 20 mensajes NO guarda la respuesta: cierra la duda y avisa que sigue con su opción, sin llamar a la IA", async () => {
  const largo = Array.from({ length: 19 }, (_, i) => ({ quien: i % 2 ? "persona" : "agente", texto: `m${i}`, cuando: hace(0.5) }));
  const { mundo, escribir } = armar([tarjeta(1, [yaPreguntada({ conversacion: largo })])]);
  await escribir(ingrid, "mi última palabra");
  assert.equal(mundo.ia.length, 0);
  assert.deepEqual(mundo.guardadas, []);
  assert.ok(dudaDe(mundo.tarjetas[0]).cerradaEn);
  assert.ok(mundo.enviados.at(-1)?.texto.includes("Lo dejo así: sigo con"));
});

test("una duda con más de 24 h sin movimiento se cierra sin responder y no se atiende", async () => {
  const { mundo, escribir } = armar([tarjeta(1, [duda({ para: "ingrid", saludoEn: hace(30) })])]);
  await escribir(ingrid, "sí");
  assert.ok(dudaDe(mundo.tarjetas[0]).cerradaEn);
  assert.equal(mundo.enviados.length, 0);
  assert.equal(mundo.guardadas.length, 0);
});

test("dudas viejas (sin saludo) siguen con la lectura de la T-1200: este flujo no las toca", async () => {
  const { mundo, escribir } = armar([tarjeta(1, [{ pregunta: "¿A o B?", sigueCon: "A", cuando: hace(1), respondida: false, avisadaEn: hace(1) }])]);
  await escribir(dueno, "el B");
  assert.equal(mundo.ia.length, 0);
  assert.deepEqual(mundo.guardadas, [{ numero: 1, texto: "el B" }]);
  assert.equal(mundo.enviados.at(-1)?.texto, "Listo, lo anoté en la T-1 y ajusto lo que haga falta.");
});

test("camino viejo de la T-1200: si el dueño pregunta, se le explica y NO se guarda como respuesta", async () => {
  const { mundo, escribir } = armar([tarjeta(1, [{ pregunta: "¿A o B?", sigueCon: "A", cuando: hace(1), respondida: false, avisadaEn: hace(1) }])]);
  await escribir(dueno, "no entiendo?");
  assert.deepEqual(mundo.guardadas, []);
  const ultimo = mundo.enviados.at(-1)?.texto ?? "";
  assert.ok(ultimo.startsWith("Te explico:") && ultimo.includes("sigo con A"));
});

test("con «T-n» se usa esa tarjeta", async () => {
  const { mundo, escribir } = armar([tarjeta(1, [duda({ para: "ingrid", saludoEn: hace(2) })]), tarjeta(2, [duda({ para: "ingrid", saludoEn: hace(1) })])]);
  await escribir(ingrid, "T-1 dime");
  assert.ok(dudaDe(mundo.tarjetas[0]).preguntadaEn);
  assert.equal(dudaDe(mundo.tarjetas[1]).contestoEn, undefined);
});

test("si no sale el texto de explicar, no se anota el mensaje del agente", async () => {
  const { mundo, escribir } = armar([tarjeta(1, [yaPreguntada()])]);
  mundo.paso = { tipo: "explicar", texto: "Es como…" };
  mundo.fallaEnvio = true;
  await escribir(ingrid, "¿qué es eso?");
  assert.deepEqual(dudaDe(mundo.tarjetas[0]).conversacion.map((m: any) => m.quien), ["agente", "persona"]);
});

test("si no se pudo guardar la respuesta, la duda sigue abierta y no se confirma", async () => {
  const { mundo, escribir } = armar([tarjeta(1, [yaPreguntada()])]);
  mundo.paso = { tipo: "respuesta", respuesta: "el B", texto: "Listo, queda el B." };
  mundo.fallaGuardar = true;
  await escribir(ingrid, "el B");
  assert.equal(dudaDe(mundo.tarjetas[0]).cerradaEn, undefined);
  assert.equal(mundo.enviados.length, 0);
});

test("un «no» cierra la duda aunque no salga la confirmación", async () => {
  const { mundo, escribir } = armar([tarjeta(1, [duda({ para: "ingrid" })])]);
  mundo.fallaEnvio = true;
  await escribir(ingrid, "no");
  assert.ok(dudaDe(mundo.tarjetas[0]).cerradaEn);
});

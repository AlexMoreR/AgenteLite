// Respuesta del dueño por WhatsApp (parte 3): prisma, trabajador.ts y el envío van FALSOS en memoria. No necesita base ni red.
// Correr: npm run test:tablero-respuesta-por-whatsapp
import assert from "node:assert/strict";
import { cargar } from "./supervisor-cargar.mjs";

const AHORA = new Date("2026-12-09T15:00:00.000Z");
const TELEFONO_DUENO = "573001234567";
const hace = (horas) => new Date(AHORA.getTime() - horas * 3_600_000).toISOString();
const duda = (cuando, respondida = false) => ({ pregunta: "¿Lo hago solo?", sigueCon: "lo hago solo", cuando, respondida });

let tarjetas = [];
let guardadas = [];
let enviados = [];

const prismaFalso = {
  tarjetaTablero: {
    findMany: async () => tarjetas.map((t) => ({ numero: t.numero, resultado: t.resultado })),
    findFirst: async ({ where }) => {
      const t = tarjetas.find((x) => x.numero === where.numero);
      return t ? { id: t.id } : null;
    },
  },
};
const mocks = {
  "@/lib/prisma": { prisma: prismaFalso },
  "./avisos-al-dueno": {
    telefonoGuardado: async () => TELEFONO_DUENO,
    igualNumero: (a, b) => String(a).slice(-10) === String(b).slice(-10),
    enviarAlDueno: async (workspaceId, texto) => {
      enviados.push({ workspaceId, texto });
      return { salio: true, motivo: null };
    },
  },
  "./trabajador": {
    tarjetaDelTrabajador: async (_contexto, id) => ({ id, numero: tarjetas.find((t) => t.id === id).numero }),
    responderPreguntaDeTarjeta: async (pedido) => {
      guardadas.push({ numero: pedido.actual.numero, texto: pedido.cuerpo.texto });
      return { ok: true };
    },
  },
};
const { respuestaDelDuenoPorWhatsapp, numeroDeTarjetaEnElTexto } = cargar("src/features/tableros-inteligentes/services/respuesta-por-whatsapp.ts", mocks);

const mensaje = (extra = {}) => ({ workspaceId: "ws1", tipoDeLinea: "ADMIN", fromMe: false, telefono: TELEFONO_DUENO, texto: "ok", ahora: AHORA, ...extra });
const limpiar = (lista) => {
  tarjetas = lista;
  guardadas = [];
  enviados = [];
};

let pruebas = 0;
async function prueba(nombre, fn) {
  await fn();
  pruebas += 1;
  console.log(`ok - ${nombre}`);
}

await prueba("numeroDeTarjetaEnElTexto: lee T-n en cualquier parte y sin importar mayúsculas", () => {
  assert.equal(numeroDeTarjetaEnElTexto("T-77 mejor solo yo"), 77);
  assert.equal(numeroDeTarjetaEnElTexto("sí, para la t-5 dale"), 5);
  assert.equal(numeroDeTarjetaEnElTexto("sin número"), null);
  assert.equal(numeroDeTarjetaEnElTexto("CT-9"), null);
  assert.equal(numeroDeTarjetaEnElTexto(null), null);
});

await prueba("«T-77 mejor solo yo» del dueño a la línea Admin se guarda en la T-77 y la confirmación nombra «T-77»", async () => {
  limpiar([
    { id: "a", numero: 77, resultado: { dudasQueSiguen: [duda(hace(1))] } },
    { id: "b", numero: 78, resultado: { dudasQueSiguen: [duda(hace(2))] } },
  ]);
  const numero = await respuestaDelDuenoPorWhatsapp(mensaje({ texto: "T-77 mejor solo yo" }));
  assert.equal(numero, 77);
  assert.deepEqual(guardadas, [{ numero: 77, texto: "T-77 mejor solo yo" }]);
  assert.equal(enviados.length, 1);
  assert.match(enviados[0].texto, /T-77/);
  assert.equal(enviados[0].texto.split("\n").length, 1);
});

await prueba("sin «T-n», usa el «T-n» del mensaje citado si el payload lo trae", async () => {
  limpiar([
    { id: "a", numero: 10, resultado: { dudasQueSiguen: [duda(hace(1))] } },
    { id: "b", numero: 11, resultado: { dudasQueSiguen: [duda(hace(2))] } },
  ]);
  assert.equal(await respuestaDelDuenoPorWhatsapp(mensaje({ texto: "dale", textoCitado: "Duda de la T-11: ¿lo hago solo?" })), 11);
  assert.deepEqual(guardadas.map((g) => g.numero), [11]);
});

await prueba("sin «T-n» y con una sola duda abierta, va a esa", async () => {
  limpiar([
    { id: "a", numero: 20, resultado: { dudasQueSiguen: [duda(hace(3))] } },
    { id: "b", numero: 21, resultado: { dudasQueSiguen: [duda(hace(2), true)] } },
    { id: "c", numero: 22, resultado: { dudasQueSiguen: [duda(hace(30))] } },
    { id: "d", numero: 23, resultado: null },
  ]);
  assert.equal(await respuestaDelDuenoPorWhatsapp(mensaje({ texto: "sí, así" })), 20);
  assert.deepEqual(guardadas.map((g) => g.numero), [20]);
  assert.match(enviados[0].texto, /T-20/);
});

await prueba("con dos dudas abiertas y sin «T-n», no guarda nada ni confirma", async () => {
  limpiar([
    { id: "a", numero: 30, resultado: { dudasQueSiguen: [duda(hace(1))] } },
    { id: "b", numero: 31, resultado: { dudasQueSiguen: [duda(hace(2))] } },
  ]);
  assert.equal(await respuestaDelDuenoPorWhatsapp(mensaje({ texto: "sí" })), null);
  assert.equal(guardadas.length, 0);
  assert.equal(enviados.length, 0);
});

await prueba("sin ninguna duda abierta y sin «T-n», no guarda nada", async () => {
  limpiar([{ id: "a", numero: 40, resultado: {} }]);
  assert.equal(await respuestaDelDuenoPorWhatsapp(mensaje({ texto: "hola" })), null);
  assert.equal(guardadas.length, 0);
});

await prueba("un mensaje de otro teléfono o de otra línea no hace nada", async () => {
  limpiar([{ id: "a", numero: 77, resultado: { dudasQueSiguen: [duda(hace(1))] } }]);
  assert.equal(await respuestaDelDuenoPorWhatsapp(mensaje({ texto: "T-77 sí", telefono: "573119998888" })), null);
  assert.equal(await respuestaDelDuenoPorWhatsapp(mensaje({ texto: "T-77 sí", tipoDeLinea: "SALES" })), null);
  assert.equal(await respuestaDelDuenoPorWhatsapp(mensaje({ texto: "T-77 sí", tipoDeLinea: undefined })), null);
  assert.equal(await respuestaDelDuenoPorWhatsapp(mensaje({ texto: "T-77 sí", fromMe: true })), null);
  assert.equal(await respuestaDelDuenoPorWhatsapp(mensaje({ texto: "T-77 sí", telefono: null })), null);
  assert.equal(await respuestaDelDuenoPorWhatsapp(mensaje({ texto: "   " })), null);
  assert.equal(guardadas.length, 0);
  assert.equal(enviados.length, 0);
});

await prueba("una tarjeta que no existe o un error al guardar no lanza ni confirma", async () => {
  limpiar([{ id: "a", numero: 50, resultado: {} }]);
  assert.equal(await respuestaDelDuenoPorWhatsapp(mensaje({ texto: "T-999 sí" })), null);
  mocks["./trabajador"].responderPreguntaDeTarjeta = async () => {
    throw new Error("409");
  };
  assert.equal(await respuestaDelDuenoPorWhatsapp(mensaje({ texto: "T-50 sí" })), null);
  assert.equal(enviados.length, 0);
});

console.log(`\n${pruebas} pruebas OK`);

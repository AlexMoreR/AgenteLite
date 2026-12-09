// Preguntas del Coordinador por WhatsApp, parte 3: el dueño responde en la línea Admin y la respuesta llega a la tarjeta.
// Prueba src/features/tableros-inteligentes/services/respuesta-por-whatsapp.ts con la base, trabajador.ts y el envío simulados.
// Correr: npm run test:tablero-respuesta-por-whatsapp
import assert from "node:assert/strict";
import { cargar } from "./supervisor-cargar.mjs";

const DUENO = "573001112233";
const WS = "ws1";
let tarjetas = [];
let guardadas = [];
let enviados = [];
let falloElEnvio = false;

const ahora = Date.now();
const duda = (horas, extra = {}) => ({ pregunta: "¿Azul o rojo?", categoria: "decision_faltante", sigueCon: "azul", cuando: new Date(ahora - horas * 3_600_000).toISOString(), respondida: false, ...extra });
const tarjeta = (numero, dudas = []) => ({ id: `id${numero}`, numero, estado: "PLAN_APROBADO", resultado: { dudasQueSiguen: dudas }, actualizadoEn: new Date(ahora - 1000) });

const mocks = {
  "@prisma/client": { Prisma: {} },
  "@/lib/prisma": {
    prisma: {
      tarjetaTablero: {
        findFirst: async ({ where }) => tarjetas.find((t) => t.numero === where.numero) ?? null,
        findMany: async () => tarjetas,
      },
    },
  },
  "@/lib/evolution": {
    sendEvolutionTextMessageWithReconnect: async (datos) => {
      if (falloElEnvio) throw new Error("línea caída");
      enviados.push(datos);
    },
  },
  "./avisos-al-dueno": {
    normalizarTelefono: (v) => String(v ?? "").replace(/\D/g, "") || null,
    telefonoGuardado: async () => DUENO,
  },
  "./trabajador": {
    responderPreguntaDeTarjeta: async (pedido) => {
      guardadas.push({ numero: pedido.actual.numero, texto: pedido.cuerpo.texto });
      return { ok: true };
    },
  },
};
const servicio = cargar("src/features/tableros-inteligentes/services/respuesta-por-whatsapp.ts", mocks);

const mensaje = (extra = {}) => ({ workspaceId: WS, tipoDeLinea: "ADMIN", instancia: "admin-1", entrante: true, telefono: DUENO, texto: "ok", citado: null, ...extra });
const limpiar = (lista = []) => { tarjetas = lista; guardadas = []; enviados = []; falloElEnvio = false; };

let pruebas = 0;
async function prueba(nombre, fn) {
  await fn();
  pruebas += 1;
  console.log(`ok - ${nombre}`);
}

await prueba("«T-77 mejor solo yo» del dueño se guarda en la T-77 y la confirmación nombra T-77", async () => {
  limpiar([tarjeta(77, [duda(2)]), tarjeta(12, [duda(3)])]);
  await servicio.respuestaDelDuenoPorWhatsapp(mensaje({ texto: "T-77 mejor solo yo" }));
  assert.deepEqual(guardadas, [{ numero: 77, texto: "T-77 mejor solo yo" }]);
  assert.equal(enviados.length, 1);
  assert.equal(enviados[0].instanceName, "admin-1");
  assert.equal(enviados[0].phoneNumber, DUENO);
  assert.match(enviados[0].text, /T-77/);
  // la confirmación lleva la firma de quien pregunta arriba (firma + una línea)
  assert.equal(enviados[0].text.split("\n").length, 2);
  assert.ok(enviados[0].text.startsWith("👩‍💻 *COORDINADOR*\n"));
});

await prueba("sin «T-n» y con una sola duda abierta, va a esa", async () => {
  limpiar([tarjeta(5, [duda(30)]), tarjeta(8, [duda(2)]), tarjeta(9, [duda(1, { respondida: true })])]);
  await servicio.respuestaDelDuenoPorWhatsapp(mensaje({ texto: "dale, azul" }));
  assert.deepEqual(guardadas, [{ numero: 8, texto: "dale, azul" }]);
  assert.match(enviados[0].text, /T-8\b/);
});

await prueba("el «T-n» del mensaje citado sirve cuando el texto no lo trae", async () => {
  limpiar([tarjeta(40, [duda(2)]), tarjeta(41, [duda(2)])]);
  await servicio.respuestaDelDuenoPorWhatsapp(mensaje({ texto: "sí, hazlo", citado: "Duda en la T-41: ¿azul o rojo?" }));
  assert.deepEqual(guardadas, [{ numero: 41, texto: "sí, hazlo" }]);
});

await prueba("con dos dudas abiertas y sin «T-n», no guarda nada", async () => {
  limpiar([tarjeta(1, [duda(2)]), tarjeta(2, [duda(3)])]);
  await servicio.respuestaDelDuenoPorWhatsapp(mensaje({ texto: "dale" }));
  assert.equal(guardadas.length, 0);
  assert.equal(enviados.length, 0);
});

await prueba("sin ninguna duda abierta, no guarda nada", async () => {
  limpiar([tarjeta(1, [])]);
  await servicio.respuestaDelDuenoPorWhatsapp(mensaje({ texto: "hola" }));
  assert.equal(guardadas.length, 0);
});

await prueba("un mensaje de otro teléfono, de otra línea o saliente no hace nada", async () => {
  limpiar([tarjeta(77, [duda(2)])]);
  await servicio.respuestaDelDuenoPorWhatsapp(mensaje({ telefono: "573009998877", texto: "T-77 sí" }));
  await servicio.respuestaDelDuenoPorWhatsapp(mensaje({ tipoDeLinea: "SALES", texto: "T-77 sí" }));
  await servicio.respuestaDelDuenoPorWhatsapp(mensaje({ entrante: false, texto: "T-77 sí" }));
  assert.equal(guardadas.length, 0);
  assert.equal(enviados.length, 0);
});

await prueba("si no salió la confirmación o falla la base, nunca lanza", async () => {
  limpiar([tarjeta(77, [duda(2)])]);
  falloElEnvio = true;
  await servicio.respuestaDelDuenoPorWhatsapp(mensaje({ texto: "T-77 sí" }));
  assert.equal(guardadas.length, 1);
  limpiar([]);
  tarjetas = null; // findMany devuelve null y rompe adentro
  await servicio.respuestaDelDuenoPorWhatsapp(mensaje({ texto: "sí" }));
});

console.log(`\n${pruebas} pruebas OK`);

// Pruebas de la respuesta "funciona" / "no funciona" al aviso de listo (respuesta-al-aviso.ts). Sin base ni red:
// las dependencias son falsas y anotan lo que se manda y lo que se cambia.
// Correr: npm run test:tablero-respuesta-al-aviso
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import {
  atenderRespuestaAlAviso,
  interpretarRespuesta,
  RESPUESTA_NO_ENTENDIDA,
  RESPUESTA_REABIERTA,
  type DependenciasDeLaRespuesta,
  type TarjetaDelAviso,
} from "./respuesta-al-aviso";

const WS = "ws1";
const ADMIN = "canal_admin";
const ANA = "573001112233";

let tarjeta: TarjetaDelAviso;
let prendido: boolean;
let enviados: { telefono: string; texto: string }[];
let alexander: string[];
let historial: { nota: string; texto: string | null }[];
let confirmadas: string[];

const deps = (): DependenciasDeLaRespuesta => ({
  prendido: async () => prendido,
  esLineaAdmin: async (_ws, canal) => canal === ADMIN,
  quienEs: async (_ws, telefono) => (telefono === ANA ? { nombre: "Ana", pedidaPor: ["u_ana"], esAlexander: false } : null),
  tarjetaPorConfirmar: async (_ws, pedidaPor) => (tarjeta.pedidaPor && pedidaPor.includes(tarjeta.pedidaPor) && !confirmadas.includes(tarjeta.id) ? tarjeta : null),
  confirmar: async (_ws, id) => void confirmadas.push(id),
  reabrir: async (t, texto) => {
    tarjeta = { ...t, estado: "POR_APROBAR", reaperturas: t.reaperturas + 1 };
    historial.push({ nota: "reabierta", texto });
    return true;
  },
  anotarEnHistorial: async (_id, nota, texto) => void historial.push({ nota, texto }),
  enviar: async (_ws, telefono, texto) => {
    enviados.push({ telefono, texto });
    return true;
  },
  avisarAAlexander: async (_ws, texto) => void alexander.push(texto),
});

const responder = (texto: string, extra: { channelId?: string; telefono?: string } = {}) =>
  atenderRespuestaAlAviso({ workspaceId: WS, channelId: extra.channelId ?? ADMIN, telefono: extra.telefono ?? ANA, texto }, deps());

beforeEach(() => {
  tarjeta = { id: "t1", numero: 901, titulo: "Arreglar el botón", estado: "HECHO", reaperturas: 0, pedidaPor: "u_ana", requiereAprobacion: true };
  prendido = true;
  enviados = [];
  alexander = [];
  historial = [];
  confirmadas = [];
});

test("interpretarRespuesta: mayúsculas, tildes y signos; 'no funciona' antes que 'funciona'", () => {
  assert.equal(interpretarRespuesta("Funciona"), "funciona");
  assert.equal(interpretarRespuesta("¡¡FUNCIONA!!"), "funciona");
  assert.equal(interpretarRespuesta("No funciona"), "no_funciona");
  assert.equal(interpretarRespuesta("NO FUNCIONA."), "no_funciona");
  assert.equal(interpretarRespuesta("No me funciona"), "no_funciona");
  assert.equal(interpretarRespuesta("más o menos"), "otra");
  assert.equal(interpretarRespuesta(""), "otra");
});

test("'funciona' confirma", async () => {
  const resultado = await responder("Funciona");
  assert.deepEqual(resultado, { atendida: true, respuesta: "funciona", tarjetaId: "t1" });
  assert.deepEqual(confirmadas, ["t1"]);
  assert.equal(tarjeta.estado, "HECHO");
  assert.equal(historial.length, 1);
});

test("'no funciona' reabre, deja el comentario en el historial y suma 1 a reaperturas", async () => {
  const resultado = await responder("No funciona, sigue igual");
  assert.equal(resultado.atendida, true);
  assert.equal(tarjeta.estado, "POR_APROBAR");
  assert.equal(tarjeta.reaperturas, 1);
  assert.equal(historial[0].texto, "No funciona, sigue igual");
  assert.deepEqual(enviados, [{ telefono: ANA, texto: RESPUESTA_REABIERTA }]);
  assert.deepEqual(confirmadas, []);
});

test("'más o menos' no cambia el estado y pide responder bien", async () => {
  await responder("más o menos");
  assert.equal(tarjeta.estado, "HECHO");
  assert.equal(tarjeta.reaperturas, 0);
  assert.deepEqual(confirmadas, []);
  assert.equal(historial[0].texto, "más o menos");
  assert.deepEqual(enviados, [{ telefono: ANA, texto: RESPUESTA_NO_ENTENDIDA }]);
});

test("la tercera reapertura no ocurre y avisa a Alexander y a quien pidió", async () => {
  tarjeta.reaperturas = 2;
  const resultado = await responder("no funciona");
  assert.equal(resultado.atendida, true);
  assert.equal(tarjeta.estado, "HECHO");
  assert.equal(tarjeta.reaperturas, 2);
  assert.equal(alexander.length, 1);
  assert.match(alexander[0], /T-901/);
  assert.equal(enviados.length, 1);
  assert.equal(enviados[0].telefono, ANA);
});

test("después de un 'no funciona', un 'funciona' vale", async () => {
  await responder("no funciona");
  await responder("ahora sí funciona");
  assert.deepEqual(confirmadas, ["t1"]);
});

test("un cliente o una línea que no es Admin da atendida: false", async () => {
  assert.deepEqual(await responder("funciona", { telefono: "573009998877" }), { atendida: false });
  assert.deepEqual(await responder("funciona", { channelId: "ventas_1" }), { atendida: false });
  assert.deepEqual(confirmadas, []);
  assert.deepEqual(enviados, []);
});

test("sin aviso 'listo' pendiente da atendida: false", async () => {
  tarjeta.pedidaPor = "u_otra";
  assert.deepEqual(await responder("funciona"), { atendida: false });
});

test("con el interruptor apagado no se manda ni se cambia nada", async () => {
  prendido = false;
  assert.deepEqual(await responder("no funciona"), { atendida: false });
  assert.equal(tarjeta.estado, "HECHO");
  assert.deepEqual(enviados, []);
  assert.deepEqual(alexander, []);
  assert.deepEqual(historial, []);
});

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  armarResumen,
  chatCalienteSinCierre,
  claveInterruptor,
  inicioDelSilencio,
  interpretarInterruptor,
  puedeEscribir,
  toqueQueToca,
  type FotoDelChat,
} from "./reglas";

const AHORA = new Date("2026-12-11T15:00:00.000Z");
const haceDias = (d: number) => new Date(AHORA.getTime() - d * 86_400_000);
const haceHoras = (h: number) => new Date(AHORA.getTime() - h * 3_600_000);

const foto = (cambios: Partial<FotoDelChat> = {}): FotoDelChat => ({
  ultimoMensajeDelClienteEn: haceDias(3),
  ultimoMensajeDeAsesoraEn: null,
  ultimoToqueEnviadoEn: null,
  etapa: "CALIFICADO",
  ventaPagada: false,
  accion: null,
  producto: "combo-camilla",
  temperatura: null,
  leadDesde: haceDias(3),
  ...cambios,
});

test("la clave del interruptor y el apagado por defecto", () => {
  assert.equal(claveInterruptor("ws1"), "agente-area:seguimiento:ws1");
  assert.equal(interpretarInterruptor(undefined), false);
  assert.equal(interpretarInterruptor('{"activo":true}'), true);
  assert.equal(interpretarInterruptor("basura"), false);
});

test("toques 1, 3 y 7 según los días de silencio", () => {
  assert.equal(toqueQueToca(haceHoras(23), AHORA, []), null);
  assert.equal(toqueQueToca(haceDias(1), AHORA, []), 1);
  assert.equal(toqueQueToca(haceDias(2), AHORA, [1]), null);
  assert.equal(toqueQueToca(haceDias(3), AHORA, [1]), 3);
  assert.equal(toqueQueToca(haceDias(6), AHORA, [1, 3]), null);
  assert.equal(toqueQueToca(haceDias(7), AHORA, [1, 3]), 7);
  assert.equal(toqueQueToca(null, AHORA, []), null);
});

test("con atraso sale solo el toque más avanzado, y nunca se vuelve atrás", () => {
  assert.equal(toqueQueToca(haceDias(8), AHORA, []), 7);
  assert.equal(toqueQueToca(haceDias(4), AHORA, []), 3);
  assert.equal(toqueQueToca(haceDias(8), AHORA, [7]), null);
  assert.equal(toqueQueToca(haceDias(8), AHORA, [3]), 7);
  assert.equal(toqueQueToca(haceDias(5), AHORA, [3]), null);
});

test("pasado el día 10 no toca ninguno", () => {
  assert.equal(toqueQueToca(haceDias(10), AHORA, []), 7);
  assert.equal(toqueQueToca(haceDias(11), AHORA, []), null);
});

test("un chat normal puede recibir el toque", () => {
  assert.deepEqual(puedeEscribir(foto(), AHORA), { puede: true });
});

test("bloqueo: la asesora escribió hace menos de 24 h", () => {
  assert.deepEqual(puedeEscribir(foto({ ultimoMensajeDeAsesoraEn: haceHoras(23) }), AHORA), { puede: false, motivo: "asesora_24h" });
  assert.deepEqual(puedeEscribir(foto({ ultimoMensajeDeAsesoraEn: haceHoras(25) }), AHORA), { puede: true });
});

test("sin esperar a la asesora (22-dic-2026): el silencio corre desde el último mensaje, de ella o de la asesora", () => {
  const sinEsperar = { soloProducto: null, esperarALaAsesora: false };
  // La asesora escribió hace 1 h y la clienta no contestó: ya no se bloquea por las 24 h.
  assert.deepEqual(puedeEscribir(foto({ ultimoMensajeDeAsesoraEn: haceHoras(1) }), AHORA, sinEsperar), { puede: true });
  // El silencio empieza en el mensaje de la asesora si es más nuevo que el de la clienta (chat cv04ed9…: audio de Ingrid 12 min después).
  const clienta = new Date("2026-12-21T02:08:00Z");
  const asesora = new Date("2026-12-21T02:20:00Z");
  assert.equal(inicioDelSilencio(clienta, asesora, sinEsperar).toISOString(), asesora.toISOString());
  assert.equal(inicioDelSilencio(asesora, clienta, sinEsperar).toISOString(), asesora.toISOString());
  assert.equal(inicioDelSilencio(clienta, null, sinEsperar).toISOString(), clienta.toISOString());
  // Lo de antes (sin el dato): siempre desde la clienta.
  assert.equal(inicioDelSilencio(clienta, asesora).toISOString(), clienta.toISOString());
  // Respondió un seguimiento, la asesora le contestó y se volvió a callar: es un silencio nuevo.
  const respondioYLeContestaron = foto({ ultimoToqueEnviadoEn: haceDias(2), ultimoMensajeDelClienteEn: haceDias(1), ultimoMensajeDeAsesoraEn: haceHoras(20) });
  assert.deepEqual(puedeEscribir(respondioYLeContestaron, AHORA, sinEsperar), { puede: true });
  // Respondió y nadie le contestó: sigue la asesora.
  const respondioSinContestar = foto({ ultimoToqueEnviadoEn: haceDias(2), ultimoMensajeDelClienteEn: haceDias(1) });
  assert.deepEqual(puedeEscribir(respondioSinContestar, AHORA, sinEsperar), { puede: false, motivo: "ya_respondio" });
});

test("bloqueo: ya compró (GANADO o venta pagada)", () => {
  assert.deepEqual(puedeEscribir(foto({ etapa: "GANADO" }), AHORA), { puede: false, motivo: "compro" });
  assert.deepEqual(puedeEscribir(foto({ ventaPagada: true }), AHORA), { puede: false, motivo: "compro" });
});

test("bloqueo: el cliente dijo que no (perdido, descartar o no insistir)", () => {
  for (const cambios of [{ etapa: "PERDIDO" }, { accion: "descartar" }, { accion: "no_insistir" }]) {
    assert.deepEqual(puedeEscribir(foto(cambios), AHORA), { puede: false, motivo: "dijo_que_no" });
  }
  assert.deepEqual(puedeEscribir(foto({ accion: "esperar" }), AHORA), { puede: true });
});

test("bloqueo: el cliente respondió después del último toque", () => {
  const respondio = foto({ ultimoToqueEnviadoEn: haceDias(2), ultimoMensajeDelClienteEn: haceDias(1) });
  assert.deepEqual(puedeEscribir(respondio, AHORA), { puede: false, motivo: "ya_respondio" });
  const sinRespuesta = foto({ ultimoToqueEnviadoEn: haceDias(1), ultimoMensajeDelClienteEn: haceDias(3) });
  assert.deepEqual(puedeEscribir(sinRespuesta, AHORA), { puede: true });
});

test("bloqueo: otro producto, y el filtro se puede apagar", () => {
  assert.deepEqual(puedeEscribir(foto({ producto: "butacos-manicure" }), AHORA), { puede: false, motivo: "otro_producto" });
  assert.deepEqual(puedeEscribir(foto({ producto: null }), AHORA), { puede: false, motivo: "otro_producto" });
  assert.deepEqual(puedeEscribir(foto({ producto: "butacos-manicure" }), AHORA, { soloProducto: null }), { puede: true });
});

test("la IA pausada y la asesora asignada NO frenan: sí se escribe", () => {
  assert.deepEqual(puedeEscribir(foto({ iaPausada: true, asesoraAsignada: true }), AHORA), { puede: true });
});

test("chat caliente sin cierre: caliente, 24 h o más y sin venta", () => {
  assert.equal(chatCalienteSinCierre(foto({ temperatura: "CALIENTE", leadDesde: haceHoras(25) }), AHORA), true);
  assert.equal(chatCalienteSinCierre(foto({ temperatura: "CALIENTE", leadDesde: haceHoras(5) }), AHORA), false);
  assert.equal(chatCalienteSinCierre(foto({ temperatura: "TIBIO", leadDesde: haceDias(2) }), AHORA), false);
  assert.equal(chatCalienteSinCierre(foto({ temperatura: "CALIENTE", leadDesde: haceDias(2), etapa: "GANADO" }), AHORA), false);
  assert.equal(chatCalienteSinCierre(foto({ temperatura: "CALIENTE", leadDesde: haceDias(2), ventaPagada: true }), AHORA), false);
});

test("el resumen cuenta por toque y por asesora, y solo los ENVIADOS", () => {
  const resumen = armarResumen([
    { toque: 1, estado: "ENVIADO", asesoraNombre: "Ingrid", respondioEn: AHORA, compro: true },
    { toque: 1, estado: "ENVIADO", asesoraNombre: "Ingrid", respondioEn: null, compro: false },
    { toque: 3, estado: "ENVIADO", asesoraNombre: "María", respondioEn: AHORA, compro: false },
    { toque: 7, estado: "ENVIADO", asesoraNombre: null, respondioEn: null, compro: false },
    { toque: 3, estado: "BLOQUEADO", asesoraNombre: "Ingrid" },
    { toque: 1, estado: "PROPUESTO", asesoraNombre: "Ingrid" },
  ]);
  assert.deepEqual(resumen.total, { enviados: 4, respondidos: 2, ventas: 1 });
  assert.deepEqual(resumen.porToque[1], { enviados: 2, respondidos: 1, ventas: 1 });
  assert.deepEqual(resumen.porToque[3], { enviados: 1, respondidos: 1, ventas: 0 });
  assert.deepEqual(resumen.porToque[7], { enviados: 1, respondidos: 0, ventas: 0 });
  assert.deepEqual(resumen.porAsesora, [
    { asesora: "Ingrid", enviados: 2, respondidos: 1, ventas: 1 },
    { asesora: "María", enviados: 1, respondidos: 1, ventas: 0 },
    { asesora: "Sin asesora", enviados: 1, respondidos: 0, ventas: 0 },
  ]);
});

test("el resumen sin filas queda en cero", () => {
  const resumen = armarResumen([]);
  assert.deepEqual(resumen.total, { enviados: 0, respondidos: 0, ventas: 0 });
  assert.deepEqual(resumen.porAsesora, []);
});

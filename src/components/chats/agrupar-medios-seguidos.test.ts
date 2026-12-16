import { test } from "node:test";
import assert from "node:assert/strict";

import type { SharedInboxMessageItem } from "./chat-inbox-types";
import { agruparMediosSeguidos } from "./agrupar-medios-seguidos";

/* Album de fotos y videos seguidos (issue #49): solo cambia como se dibuja el hilo. */

let siguienteId = 0;
const base = new Date("2026-12-16T13:31:00Z").getTime();
const mensaje = (datos: Partial<SharedInboxMessageItem> & { segundos?: number }): SharedInboxMessageItem => {
  const { segundos = 0, ...resto } = datos;
  const id = `m${++siguienteId}`;
  return {
    id,
    content: null,
    direction: "OUTBOUND",
    createdAt: new Date(base + segundos * 1000),
    type: "IMAGE",
    mediaUrl: `/api/media/proxy?id=${id}`,
    ...resto,
  };
};
const forma = (mensajes: SharedInboxMessageItem[], sueltos?: (m: SharedInboxMessageItem) => boolean) =>
  agruparMediosSeguidos(mensajes, sueltos).map((e) => (e.tipo === "album" ? `album${e.medios.length}` : "msg"));

test("a) dos o mas fotos seguidas del mismo lado forman un album", () => {
  assert.deepEqual(forma([mensaje({}), mensaje({ segundos: 5 })]), ["album2"]);
  assert.deepEqual(forma([1, 2, 3, 4, 5, 6].map((n) => mensaje({ segundos: n }))), ["album6"]);
});

test("b) una foto sola queda como mensaje", () => {
  assert.deepEqual(forma([mensaje({})]), ["msg"]);
});

test("c) video y fotos se mezclan en el mismo album", () => {
  const elementos = agruparMediosSeguidos([
    mensaje({ type: "VIDEO", content: "Video" }),
    mensaje({ segundos: 3, content: "Foto" }),
    mensaje({ segundos: 6 }),
  ]);
  assert.equal(elementos.length, 1);
  assert.equal(elementos[0].tipo, "album");
  if (elementos[0].tipo === "album") assert.deepEqual(elementos[0].medios.map((m) => m.tipo), ["VIDEO", "IMAGE", "IMAGE"]);
});

test("d) mas de 2 minutos entre una y otra corta el album", () => {
  assert.deepEqual(forma([mensaje({}), mensaje({ segundos: 120 }), mensaje({ segundos: 241 })]), ["album2", "msg"]);
});

test("e) cambiar de lado, o un texto en medio, corta el album", () => {
  assert.deepEqual(
    forma([mensaje({}), mensaje({ segundos: 1 }), mensaje({ segundos: 2, direction: "INBOUND" }), mensaje({ segundos: 3, direction: "INBOUND" })]),
    ["album2", "album2"],
  );
  assert.deepEqual(
    forma([mensaje({}), mensaje({ type: "TEXT", content: "Hola", mediaUrl: null, segundos: 1 }), mensaje({ segundos: 2 })]),
    ["msg", "msg", "msg"],
  );
});

test("f) una foto con texto, citada, editada, eliminada o fallida queda suelta", () => {
  const sueltas = [
    mensaje({ content: "Este es el combo" }),
    mensaje({ editedAt: new Date() }),
    mensaje({ deletedAt: new Date() }),
    mensaje({ outboundStatusLabel: "error" }),
    mensaje({ rawPayload: { replyTo: { content: "x", externalId: "a_b" } } }),
  ];
  for (const suelta of sueltas) {
    assert.deepEqual(forma([mensaje({}), suelta, mensaje({})]), ["msg", "msg", "msg"]);
  }
});

test("g) un mensaje que se pide suelto (en envio, seleccionado, fijado) sale del album", () => {
  const lista = [mensaje({}), mensaje({}), mensaje({}), mensaje({})];
  assert.deepEqual(forma(lista, (m) => m.id === lista[1].id), ["msg", "msg", "album2"]);
});

test("h) otro dia no se agrupa y el indice apunta al primer mensaje", () => {
  const lista = [mensaje({ segundos: -86400 }), mensaje({}), mensaje({ segundos: 2 })];
  const elementos = agruparMediosSeguidos(lista);
  assert.deepEqual(elementos.map((e) => e.indice), [0, 1]);
  assert.deepEqual(elementos.map((e) => e.tipo), ["mensaje", "album"]);
});

test("i) una foto sin direccion de archivo queda suelta", () => {
  assert.deepEqual(forma([mensaje({}), mensaje({ mediaUrl: null }), mensaje({})]), ["msg", "msg", "msg"]);
});

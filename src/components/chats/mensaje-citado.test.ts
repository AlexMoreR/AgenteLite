import { test } from "node:test";
import assert from "node:assert/strict";

import type { SharedInboxMessageItem } from "./chat-inbox-types";
import { buscarMensajeCitado, idCitadoDeLoEnviado, idCrudoDeWhatsApp } from "./mensaje-citado";

const mensaje = (id: string, resto: Partial<SharedInboxMessageItem> = {}): SharedInboxMessageItem => ({
  id,
  content: null,
  direction: "OUTBOUND",
  createdAt: new Date("2026-12-28T15:00:00Z"),
  type: "IMAGE",
  ...resto,
});

test("encuentra la foto enviada aunque el id venga compuesto con el numero o con el LID", () => {
  const fotos = [
    mensaje("a", { externalId: "true_573001112233@c.us_3EB0AAAAAAAA" }),
    mensaje("b", { externalId: "true_573001112233@c.us_3EB0BBBBBBBB" }),
  ];
  assert.equal(buscarMensajeCitado(fotos, "3EB0BBBBBBBB")?.id, "b");
  assert.equal(buscarMensajeCitado(fotos, "true_47725961834510@lid_3EB0AAAAAAAA")?.id, "a");
});

test("sin externalId usa el id del evento guardado, en sus dos formas", () => {
  const conEvento = (key: Record<string, string>) => ({ rawPayload: { evolution: { data: { key } } } });
  assert.equal(buscarMensajeCitado([mensaje("a", conEvento({ id: "3EB0CCCCCCCC" }))], "3EB0CCCCCCCC")?.id, "a");
  assert.equal(buscarMensajeCitado([mensaje("b", conEvento({ ID: "3EB0DDDDDDDD" }))], "3EB0DDDDDDDD")?.id, "b");
});

test("si no esta cargada, o el id falta o es muy corto, no inventa un mensaje", () => {
  const fotos = [mensaje("a", { externalId: "true_57300@c.us_3EB0AAAAAAAA" }), mensaje("b")];
  assert.equal(buscarMensajeCitado(fotos, "3EB0ZZZZZZZZ"), null);
  assert.equal(buscarMensajeCitado(fotos, null), null);
  assert.equal(buscarMensajeCitado(fotos, ""), null);
  assert.equal(idCrudoDeWhatsApp("abc"), null);
});

test("lo enviado desde el CRM: el id guardado en la cita, o el que devolvio WAHA al enviar", () => {
  const deWaha = {
    replyTo: { content: "Imagen", direction: "OUTBOUND" },
    evolution: { id: "x", _data: { Message: { extendedTextMessage: { contextInfo: { stanzaID: "A539870605B6CC40" } } } } },
  };
  assert.equal(idCitadoDeLoEnviado(deWaha), "A539870605B6CC40");
  assert.equal(
    idCitadoDeLoEnviado({ ...deWaha, replyTo: { content: "Imagen", externalId: "true_57300@lid_3EB0AAAAAAAA" } }),
    "3EB0AAAAAAAA",
  );
  assert.equal(idCitadoDeLoEnviado({ replyTo: { content: "Imagen" }, evolution: { _data: { Message: { conversation: "hola" } } } }), null);
  assert.equal(idCitadoDeLoEnviado(null), null);
});

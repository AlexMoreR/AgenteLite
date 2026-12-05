import { test } from "node:test";
import assert from "node:assert/strict";
import { nombreDelDocumento } from "./buscador-de-chats-secciones";

test("quita el código del servidor y los guiones bajos", () => {
  assert.equal(
    nombreDelDocumento("", "/uploads/chat-media/1789663367353-LAVACABEZAS_DE_PORCELANA.pdf"),
    "LAVACABEZAS DE PORCELANA.pdf",
  );
});

test("si el nombre era solo un código dice el tipo", () => {
  assert.equal(
    nombreDelDocumento("", "/uploads/chat-media/1787087861303-f33ce262-5c41-4d5e-a523-579ed0f279c0.pdf"),
    "Documento PDF",
  );
});

test("con texto en el mensaje usa el texto", () => {
  assert.equal(nombreDelDocumento("Cotización COT-00123", "/uploads/x.pdf"), "Cotización COT-00123");
});

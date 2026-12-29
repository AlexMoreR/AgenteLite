import assert from "node:assert/strict";
import test from "node:test";

import {
  CON_TILDE,
  SIN_TILDE,
  contieneLoBuscado,
  fragmentoAlrededor,
  partirPorLoBuscado,
  patronDeBusqueda,
  sinTildes,
} from "./buscar-en-el-chat";

test("las dos listas de letras miden lo mismo (translate de Postgres borra las que sobran)", () => {
  assert.equal(CON_TILDE.length, SIN_TILDE.length);
});

test("no importan mayusculas ni tildes", () => {
  assert.ok(contieneLoBuscado("Te envío la COTIZACIÓN", "cotizacion"));
  assert.ok(contieneLoBuscado("te envio la cotizacion", "Cotización"));
  assert.ok(!contieneLoBuscado("hola", "camilla"));
  assert.ok(!contieneLoBuscado(null, "hola"));
});

test("sinTildes no cambia el largo, ni con emojis", () => {
  for (const texto of ["Año ÑANDÚ 👍🏽 listo", "İstanbul"]) assert.equal(sinTildes(texto).length, texto.length);
});

test("% _ y \\ se buscan como letras, no como comodines", () => {
  assert.equal(patronDeBusqueda(" 50% "), "%50\\%%");
  assert.equal(patronDeBusqueda("a_b\\c"), "%a\\_b\\\\c%");
});

test("el fragmento muestra lo encontrado aunque este al final de un texto largo", () => {
  const fragmento = fragmentoAlrededor(`${"palabra ".repeat(40)}cotización lista`, "cotizacion");
  assert.ok(fragmento.startsWith("…"));
  assert.ok(contieneLoBuscado(fragmento, "cotizacion"));
});

test("partir: junta el texto original y marca cada coincidencia", () => {
  const partes = partirPorLoBuscado("Sí, sí señora", "si");
  assert.equal(partes.map((p) => p.texto).join(""), "Sí, sí señora");
  assert.deepEqual(partes.filter((p) => p.coincide).map((p) => p.texto), ["Sí", "sí"]);
  assert.deepEqual(partirPorLoBuscado("hola", " "), [{ texto: "hola", coincide: false }]);
});

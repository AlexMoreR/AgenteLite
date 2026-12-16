import assert from "node:assert/strict";
import { test } from "node:test";

import { armarPedidoDelAgente } from "./pedido-del-agente";
import { bloqueDeLecciones, LECCIONES_MAXIMAS, leerLecciones, pedidoDeLaRevision, sumarLeccion, textoDeLasLecciones } from "./lecciones";
import { MODELO_DE_LA_REVISION_SEMANAL } from "./modelos";

test("las lecciones nuevas van primero y las vacías no se anotan", () => {
  const una = sumarLeccion([], { fecha: "2026-12-14", texto: "v1 subió de 7 % a 25 %" });
  const dos = sumarLeccion(una, { fecha: "2026-12-21", texto: "v2 igual que v1" });
  assert.equal(dos[0].fecha, "2026-12-21");
  assert.equal(sumarLeccion(dos, { fecha: "2026-12-28", texto: "  " }).length, 2);
});

test("el tope de caracteres y de semanas se respeta", () => {
  let lista = sumarLeccion([], { fecha: "2026-01-01", texto: "x".repeat(500) });
  for (let i = 0; i < 30; i += 1) lista = sumarLeccion(lista, { fecha: `2026-02-${String(i + 1).padStart(2, "0")}`, texto: "y".repeat(500) });
  assert.ok(textoDeLasLecciones(lista).length <= LECCIONES_MAXIMAS);
  assert.ok(lista.length <= 12);
});

test("lo guardado roto o vacío son cero lecciones", () => {
  assert.deepEqual(leerLecciones(null), []);
  assert.deepEqual(leerLecciones("no es json"), []);
  assert.deepEqual(leerLecciones('{"a":1}'), []);
  assert.deepEqual(leerLecciones('[{"fecha":"2026-12-14","texto":"hola"},{"x":1}]'), [{ fecha: "2026-12-14", texto: "hola" }]);
});

test("sin lecciones el pedido al redactor queda idéntico; con lecciones las lleva debajo de las instrucciones", () => {
  const base = { lineas: [], producto: null, paso: 1, yaEnviados: [], datosDelLibro: null, soloMandoElAnuncio: false, etapa: 2 as const, instruccionesDelAgente: "Habla corto", puedeMandarFoto: false };
  const sin = armarPedidoDelAgente(base as never);
  assert.deepEqual(armarPedidoDelAgente({ ...base, lecciones: [] } as never), sin);
  assert.deepEqual(armarPedidoDelAgente({ ...base, lecciones: null } as never), sin);
  const con = armarPedidoDelAgente({ ...base, lecciones: [{ fecha: "2026-12-21", texto: "v1: 25 % respondió" }] } as never);
  assert.ok(con.instrucciones.includes("v1: 25 % respondió"));
  assert.ok(con.instrucciones.indexOf("Habla corto") < con.instrucciones.indexOf("v1: 25 % respondió"));
  assert.equal(bloqueDeLecciones([]), null);
});

test("el pedido de la revisión lleva los números, las muestras y las lecciones anteriores; el modelo es Sonnet", () => {
  const pedido = pedidoDeLaRevision({
    actual: "v1: 40 enviados, 10 respondieron (25 %), 0 calientes, 2 ventas",
    anterior: "v0: 100 enviados, 7 respondieron (7 %), 3 calientes, 0 ventas",
    resumenDelCambio: "Según dónde quedó el chat",
    muestras: [{ version: 1, respondio: true, texto: "Hola Ana,\ncómo vas" }],
    leccionesAnteriores: "[2026-12-14] algo",
  });
  assert.ok(pedido.usuario.includes("v1: 40 enviados"));
  assert.ok(pedido.usuario.includes("v0: 100 enviados"));
  assert.ok(pedido.usuario.includes("RESPONDIÓ: Hola Ana, cómo vas"));
  assert.ok(pedido.usuario.includes("[2026-12-14] algo"));
  assert.equal(MODELO_DE_LA_REVISION_SEMANAL, "claude-sonnet-5-5");
});

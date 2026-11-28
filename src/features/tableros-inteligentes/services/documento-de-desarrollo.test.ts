import { test } from "node:test";
import assert from "node:assert/strict";

import { linksDelDesarrollo, seccionesDelDesarrollo } from "./documento-de-desarrollo";

test("sin nada: las tres partes dicen que falta, marcadas como vacías", () => {
  const secciones = seccionesDelDesarrollo({ detalle: "  ", plan: null, resultado: null });
  assert.deepEqual(secciones.map((s) => [s.titulo, s.vacia]), [
    ["Qué se pidió", true],
    ["Plan", true],
    ["Resultado", true],
  ]);
});

test("con todo: el pedido, el plan y el resultado con pruebas y commit", () => {
  const [pedido, plan, resultado] = seccionesDelDesarrollo({
    detalle: "Que la bandeja cargue rápido",
    plan: "Cambiar la consulta",
    resultado: { resumen: "Se cambió la consulta", pruebas: "OK", commit: "abc123", subida: { commit: "def456" } },
  });
  assert.equal(pedido.texto, "Que la bandeja cargue rápido");
  assert.equal(plan.texto, "Cambiar la consulta");
  assert.equal(resultado.texto, "Se cambió la consulta\n\nPruebas: OK\n\nCommit: def456");
  assert.equal(resultado.vacia, false);
});

test("si falló, el resultado dice dónde y por qué", () => {
  const [, , resultado] = seccionesDelDesarrollo({
    detalle: "x",
    plan: "y",
    resultado: { error: { en: "construir", causa: "no compila", motivo: "largo" } },
  });
  assert.equal(resultado.texto, "Falló en construir: no compila");
});

test("solo links http(s)", () => {
  assert.deepEqual(
    linksDelDesarrollo({ linkRama: "https://github.com/x/tree/y", linkSesion: "javascript:alert(1)", subida: { linkCommit: " https://github.com/x/commit/1 " } }),
    [
      { texto: "Ver el cambio subido", url: "https://github.com/x/commit/1" },
      { texto: "Ver la rama", url: "https://github.com/x/tree/y" },
    ],
  );
  assert.deepEqual(linksDelDesarrollo(null), []);
});

// Pruebas del SEGUNDO INTENTO del Coordinador (29-nov-2026, parte 1 de «máximo 2 intentos»): el segundo intento repara el mismo
// trabajo y solo se vuelve a planear con el plan malo. Sin CRM y sin Claude: tarjetas armadas a mano.
//   node trabajador-tablero/pruebas/probar-segundo-intento.mjs   (también corre dentro de npm run test:trabajador-tablero)
import assert from "node:assert/strict";

import { decidir, elPlanEstabaMal, resumenDeEscalada } from "../lib/diagnostico.mjs";

let pruebas = 0;
function prueba(nombre, fn) {
  fn();
  pruebas += 1;
  console.log(`ok - ${nombre}`);
}

const tarjetaNueva = { reparaciones: 0, topeReparaciones: 3, ultimosIntentos: [] };
const sinCambios = { categoria: "no_cambio_nada", causa: "Claude terminó sin cambiar ningún archivo: no había nada que cambiar", error: "" };

prueba("(a) 1 intento real con no_cambio_nada sin plan malo -> reparar + arreglo, nunca plan_nuevo", () => {
  assert.deepEqual(elPlanEstabaMal({ diagnostico: sinCambios, tarjeta: tarjetaNueva }), { malo: false });
  const d = decidir({ diagnostico: sinCambios, tarjeta: tarjetaNueva, etapa: "construir" });
  assert.equal(d.accion, "reparar");
  assert.equal(d.estrategia, "arreglo");
});

prueba("(a) 1 intento real con build, lint u otra -> reparar + arreglo", () => {
  for (const categoria of ["no_compila", "lint", "otra"]) {
    const d = decidir({ diagnostico: { categoria, causa: "falló algo en el código", error: "Error: algo falló en src/x.ts:3" }, tarjeta: tarjetaNueva, etapa: "construir" });
    assert.equal(d.accion, "reparar", categoria);
    assert.equal(d.estrategia, "arreglo", categoria);
  }
});

prueba("(a) un error normal de TypeScript («does not exist on type») no es plan malo: sigue en arreglo", () => {
  const diagnostico = { categoria: "no_compila", causa: "Error TS2339 en src/x.ts", error: "src/x.ts(3,5): error TS2339: Property 'foo' does not exist on type 'Bar'." };
  assert.deepEqual(elPlanEstabaMal({ diagnostico, tarjeta: tarjetaNueva }), { malo: false });
  const d = decidir({ diagnostico, tarjeta: tarjetaNueva, etapa: "construir" });
  assert.deepEqual([d.accion, d.estrategia], ["reparar", "arreglo"]);
});

prueba("(b) un error con archivo inexistente -> plan_nuevo con causa «Plan mal:» en una línea de 200 letras o menos", () => {
  const diagnostico = { categoria: "no_cambio_nada", causa: "Claude terminó sin cambiar ningún archivo", error: "ENOENT: no such file or directory, open 'src/lib/no-esta.ts'" };
  const d = decidir({ diagnostico, tarjeta: tarjetaNueva, etapa: "construir" });
  assert.equal(d.accion, "reparar");
  assert.equal(d.estrategia, "plan_nuevo");
  assert.ok(d.causa.startsWith("Plan mal:"), d.causa);
  assert.ok(!/\n/.test(d.causa));
  assert.ok(d.causa.length <= 200);
});

prueba("(b) un NO_CAMBIE que dice que falta una decisión -> plan_nuevo y causa corta «Plan mal:»", () => {
  const largo = "x".repeat(400);
  const diagnostico = { categoria: "no_cambio_nada", causa: `Claude terminó sin cambiar ningún archivo: falta una decisión del dueño sobre qué índices crear ${largo}`, error: "" };
  const d = decidir({ diagnostico, tarjeta: tarjetaNueva, etapa: "construir" });
  assert.equal(d.estrategia, "plan_nuevo");
  assert.ok(d.causa.startsWith("Plan mal:"));
  assert.ok(d.causa.length <= 200 && !/\n/.test(d.causa));
  assert.equal(elPlanEstabaMal({ diagnostico: { categoria: "repo_equivocado", causa: "repo equivocado" } }).malo, true);
});

prueba("(c) la segunda falla real escala con topeReal y la primera línea del resumen termina en «?»", () => {
  const previo = { accion: "reparar", etapa: "construir", categoria: "no_compila", causa: "no compiló [estrategia: arreglo]" };
  const diagnostico = { categoria: "lint", causa: "Lint: regla no-unused-vars en src/x.ts:1", error: "src/x.ts:1" };
  const d = decidir({ diagnostico, tarjeta: { reparaciones: 1, ultimosIntentos: [previo] }, etapa: "construir" });
  assert.equal(d.accion, "escalar");
  assert.equal(d.topeReal, true);
  const lineas = resumenDeEscalada({ tarjeta: { titulo: "Prueba" }, intentos: [previo], diagnostico, decision: d, etapa: "construir" }).split("\n");
  assert.equal(lineas.length, 3);
  assert.ok(lineas[0].endsWith("?"), lineas[0]);
});

prueba("(d) la misma causa que el intento anterior escala con mismaCausa", () => {
  const previo = { accion: "reparar", etapa: "construir", categoria: "no_compila", causa: "no compiló en src/x.ts" };
  const diagnostico = { categoria: "no_compila", causa: "no compiló en src/x.ts", error: "src/x.ts:2" };
  const d = decidir({ diagnostico, tarjeta: { reparaciones: 1, ultimosIntentos: [previo] }, etapa: "construir" });
  assert.equal(d.accion, "escalar");
  assert.equal(d.mismaCausa, true);
  const primera = resumenDeEscalada({ tarjeta: {}, intentos: [previo], diagnostico, decision: d, etapa: "construir" }).split("\n")[0];
  assert.ok(primera.endsWith("?"), primera);
});

console.log(`\n${pruebas} pruebas ok`);

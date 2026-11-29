// Pruebas del SEGUNDO INTENTO del Coordinador (29-nov-2026, parte 1 de «si falla, corregir solo el error exacto; máximo 2
// intentos»): el segundo intento repara el mismo trabajo y solo se vuelve a planear con plan malo. Reglas puras: tarjetas armadas
// a mano, sin CRM, sin red y sin Claude.
//   node trabajador-tablero/pruebas/probar-segundo-intento.mjs   (también corre dentro de npm run test:trabajador-tablero)
import assert from "node:assert/strict";
import { TOPE_DE_REPO_EQUIVOCADO, conElLogCompleto } from "../lib/bucle.mjs";
import { decidirRecogida } from "../lib/recoger-errores.mjs";
import { decidir as decidirConTope, diagnosticar, elPlanEstabaMal, resumenDeEscalada, TOPE_DE_INTENTOS_REALES } from "../lib/diagnostico.mjs";

let pruebas = 0;
async function prueba(nombre, fn) {
  await fn();
  pruebas += 1;
  console.log(`ok - ${nombre}`);
}

// Tarjeta sin intentos reales previos (esta es la 1.ª falla real) o con los que se le pasen.
const tarjetaCon = (ultimosIntentos = [], extra = {}) => ({ id: "cmyjn7ul5g0000000000000", titulo: "Tarea de prueba", plan: "Cambiar src/lib/a.ts", reparaciones: ultimosIntentos.filter((i) => i.accion === "reparar").length, topeReparaciones: 3, ultimosIntentos, ...extra });
const decidir = (diagnostico, tarjeta = tarjetaCon()) => decidirConTope({ diagnostico, tarjeta, etapa: "construir" });

await prueba("(a) 1 intento real con no_cambio_nada sin plan malo, o con build, da reparar + arreglo (nunca plan_nuevo)", () => {
  const sinPlanMalo = diagnosticar({ error: "Claude no cambió ningún archivo (NO_CAMBIE: el botón ya hace lo que pide la tarea).", etapa: "construir" });
  assert.equal(sinPlanMalo.categoria, "no_cambio_nada");
  assert.deepEqual(elPlanEstabaMal({ diagnostico: sinPlanMalo, tarjeta: tarjetaCon() }), { malo: false });
  const sinMotivo = { categoria: "no_cambio_nada", causa: "Claude terminó sin cambiar ningún archivo" };
  const build = { categoria: "no_compila", causa: "Error TS2322 en src/a.ts", error: "src/a.ts(12,3): error TS2322: Type 'string' is not assignable to type 'number'." };
  const buildTs2339 = { categoria: "no_compila", causa: "Error TS2339 en src/a.ts", error: "src/a.ts(7,5): error TS2339: Property 'foo' does not exist on type 'Bar'." };
  const lint = { categoria: "lint", causa: "El lint encontró errores nuevos" };
  const otra = { categoria: "otra", causa: "Falló algo raro sin archivo" };
  for (const diagnostico of [sinPlanMalo, sinMotivo, build, buildTs2339, lint, otra]) {
    const decision = decidir(diagnostico);
    assert.equal(decision.accion, "reparar", JSON.stringify(decision));
    assert.equal(decision.estrategia, "arreglo", `${diagnostico.categoria}: ${JSON.stringify(decision)}`);
    assert.notEqual(decision.estrategia, "plan_nuevo");
  }
});

await prueba("(b) archivo inexistente o decisión que faltaba: plan_nuevo y la causa «Plan mal: …» en una línea de 200 letras o menos", () => {
  const casos = [
    // El error nombra un archivo del plan que no existe.
    { categoria: "otra", causa: "Falló la compilación", error: "Error: ENOENT: no such file or directory, open 'src/lib/no-esta-en-main.ts'" },
    { categoria: "no_cambio_nada", causa: "Claude terminó sin cambiar ningún archivo: el archivo src/lib/fantasma.ts no existe en el repo" },
    // El NO_CAMBIE dice que faltaba una decisión del dueño.
    diagnosticar({ error: "Claude no cambió ningún archivo (NO_CAMBIE: falta una decisión del dueño sobre qué índices crear).", etapa: "construir" }),
  ];
  for (const diagnostico of casos) {
    const juicio = elPlanEstabaMal({ diagnostico, tarjeta: tarjetaCon() });
    assert.equal(juicio.malo, true, JSON.stringify(diagnostico));
    assert.ok(juicio.porQue, "dice por qué");
    const decision = decidir(diagnostico);
    assert.equal(decision.accion, "reparar", JSON.stringify(decision));
    assert.equal(decision.estrategia, "plan_nuevo", JSON.stringify(decision));
    assert.match(decision.causa, /^Plan mal: /);
    assert.ok(!/\n/.test(decision.causa), "una sola línea");
    assert.ok(decision.causa.length <= 200, `${decision.causa.length} letras`);
  }
  // Repo equivocado: la regla pura lo cuenta como plan malo (el cambio de repo lo hace otra pieza del Coordinador).
  assert.equal(elPlanEstabaMal({ diagnostico: { categoria: "repo_equivocado", causa: "El plan nombra archivos de otro repo" }, tarjeta: tarjetaCon() }).malo, true);
  // Un porqué larguísimo se recorta a 200 letras.
  const largo = { categoria: "otra", causa: "x", error: `ENOENT: no such file or directory, open 'src/lib/${"muy-largo-".repeat(40)}.ts'` };
  const decisionLarga = decidir(largo);
  assert.equal(decisionLarga.estrategia, "plan_nuevo");
  assert.ok(decisionLarga.causa.length <= 200 && !decisionLarga.causa.includes("\n"));
  // Sin nada de eso, el plan no estaba mal.
  assert.deepEqual(elPlanEstabaMal({ diagnostico: { categoria: "lint", causa: "El lint encontró errores nuevos" }, tarjeta: tarjetaCon() }), { malo: false });
});

await prueba("(c) la segunda falla real escala con topeReal y la primera línea del resumen es una pregunta que termina en «?»", () => {
  const primera = { accion: "reparar", etapa: "construir", categoria: "no_compila", causa: "Error TS2322 en src/a.ts [estrategia: arreglo]" };
  const diagnostico = { categoria: "lint", causa: "El lint encontró errores nuevos", error: "src/b.ts:3:1 error de lint" };
  const decision = decidir(diagnostico, tarjetaCon([primera]));
  assert.equal(decision.accion, "escalar", JSON.stringify(decision));
  assert.equal(decision.topeReal, true);
  assert.equal(TOPE_DE_INTENTOS_REALES, 2);
  const resumen = resumenDeEscalada({ tarjeta: tarjetaCon([primera]), diagnostico, decision, etapa: "construir" });
  const lineas = resumen.split("\n");
  assert.equal(lineas.length, 3, resumen);
  assert.match(lineas[0], /\?$/, lineas[0]);
  assert.match(lineas[0], /^Falló 2 veces \(/);
});

await prueba("(d) la misma causa que el intento anterior escala con mismaCausa y también pregunta", () => {
  const anterior = { accion: "reparar", etapa: "construir", categoria: "fallan_pruebas", causa: "Fallaron las pruebas que ya existían [estrategia: arreglo]" };
  const diagnostico = { categoria: "fallan_pruebas", causa: "Fallaron las pruebas que ya existían", error: "not ok 3 - suma mal" };
  const decision = decidir(diagnostico, tarjetaCon([anterior]));
  assert.equal(decision.accion, "escalar", JSON.stringify(decision));
  assert.equal(decision.mismaCausa, true);
  const resumen = resumenDeEscalada({ tarjeta: tarjetaCon([anterior]), diagnostico, decision, etapa: "construir" });
  const lineas = resumen.split("\n");
  assert.equal(lineas.length, 3, resumen);
  assert.match(lineas[0], /\?$/);
});

await prueba("(e) conElLogCompleto con un error de build lleva la ruta del log y sus últimas 30 líneas", () => {
  const log = Array.from({ length: 50 }, (_, i) => `línea ${i + 1} del log`).join("\n");
  const error = "src/a.ts(12,3): error TS2322: Type 'string' is not assignable to type 'number'.";
  const ruta = "/aizen/intentos/abc/salida-build.log";
  const texto = conElLogCompleto(error, ruta, log);
  assert.match(texto, /Log completo del intento anterior \(en aizen1\): \/aizen\/intentos\/abc\/salida-build\.log/);
  assert.match(texto, /Últimas 30 líneas del log:/);
  assert.ok(texto.includes("línea 50 del log") && texto.includes("línea 21 del log"), "las últimas 30");
  assert.ok(!texto.includes("línea 20 del log"), "y no más de 30");
  assert.ok(texto.includes(error), "y el error de siempre");
});

await prueba("(f) TOPE_DE_REPO_EQUIVOCADO es 1: con un cambio de repo ya hecho no se pide otro", () => {
  assert.equal(TOPE_DE_REPO_EQUIVOCADO, 1);
});

await prueba("(g) recogida: «no cambió nada» sin plan malo -> reintentar (no plan_nuevo)", () => {
  const tarjeta = { id: "cmyjn7ul5g0000000000001", titulo: "T", plan: "Cambiar src/a.ts", recogidas: 0, motivo: "Claude no cambió ningún archivo (NO_CAMBIE: el botón ya hace lo que pide la tarea).", ultimosIntentos: [] };
  const decision = decidirRecogida(tarjeta);
  assert.equal(decision.categoria, "no_cambio_nada");
  assert.equal(decision.accion, "reintentar");
});

await prueba("(h) recogida: NO_CAMBIE con decisión que faltaba o archivo inexistente -> plan_nuevo con «Plan mal: …»", () => {
  const base = { id: "cmyjn7ul5g0000000000002", titulo: "T", plan: "Cambiar src/a.ts", recogidas: 0, ultimosIntentos: [] };
  for (const motivo of [
    "Claude no cambió ningún archivo (NO_CAMBIE: falta una decisión del dueño sobre qué índices crear).",
    "Claude no cambió ningún archivo (NO_CAMBIE: el archivo src/lib/fantasma.ts no existe en el repo).",
  ]) {
    const decision = decidirRecogida({ ...base, motivo });
    assert.equal(decision.accion, "plan_nuevo", motivo);
    assert.match(decision.causa, /^Plan mal: /);
    assert.ok(decision.causa.length <= 200 && !/\n/.test(decision.causa));
  }
});

console.log(`\n${pruebas} pruebas OK`);

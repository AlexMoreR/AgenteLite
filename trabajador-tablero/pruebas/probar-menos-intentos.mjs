// Pruebas de «menos intentos» (11-dic-2026): el Coordinador repara como mucho 2 veces (el CRM manda 3 y gana el menor) y la tarjeta
// para ANTES de gastar otro intento si el diagnóstico escribe la misma causa que el último intento real. Un intento que murió por la
// pausa de uso de Claude o porque el Coordinador se cortó no cuenta ni sirve de comparación. Reglas puras: sin CRM, red ni Claude.
//   node trabajador-tablero/pruebas/probar-menos-intentos.mjs   (también corre dentro de npm run test:trabajador-tablero)
import assert from "node:assert/strict";

import { completarConfig } from "../lib/config.mjs";
import { TOPE_DE_REPARACIONES_DEL_COORDINADOR, conTopeDeReparaciones, decidir, intentosReales, intentosRealesDeUnaTarjetaEnError } from "../lib/diagnostico.mjs";

let pruebas = 0;
function prueba(nombre, fn) {
  fn();
  pruebas += 1;
  console.log(`ok - ${nombre}`);
}

const base = { urlCrm: "https://app.aizenbot.com", claveTrabajador: "aizen_trab_x", repos: { aizencrm: { ruta: ".", subirSolo: false } } };
const config = completarConfig(base);
const tarjeta = (extra = {}) => ({ id: "cmyjn7ul5g0000000000000", titulo: "Tarea", plan: "Cambiar src/lib/a.ts", reparaciones: 0, topeReparaciones: 3, ultimosIntentos: [], ...extra });
const intentoReal = (categoria, causa) => ({ accion: "reparar", etapa: "construir", categoria, causa, cuentaComoIntento: true });
const NO_COMPILA = { categoria: "no_compila", causa: "Error TS2322 en src/lib/a.ts: Type 'string' is not assignable to type 'number'" };

prueba("la config trae maximoReparaciones 2 y pararSiMismaCausa; se valida y se puede cambiar", () => {
  assert.equal(TOPE_DE_REPARACIONES_DEL_COORDINADOR, 2);
  assert.deepEqual([config.reparar.maximoReparaciones, config.reparar.pararSiMismaCausa], [2, true]);
  assert.equal(completarConfig({ ...base, reparar: { maximoReparaciones: 3, pararSiMismaCausa: false } }).reparar.maximoReparaciones, 3);
  assert.throws(() => completarConfig({ ...base, reparar: { maximoReparaciones: 0 } }), /reparar\.maximoReparaciones/);
  assert.throws(() => completarConfig({ ...base, reparar: { maximoReparaciones: 4 } }), /reparar\.maximoReparaciones/);
  assert.throws(() => completarConfig({ ...base, reparar: { pararSiMismaCausa: "si" } }), /reparar\.pararSiMismaCausa/);
});

prueba("el tope de reparaciones de la tarjeta baja de 3 a 2 (el menor de los dos); un CRM viejo sigue sin reparar", () => {
  assert.equal(conTopeDeReparaciones(tarjeta(), config).topeReparaciones, 2);
  assert.equal(conTopeDeReparaciones(tarjeta({ topeReparaciones: 1 }), config).topeReparaciones, 1, "si el CRM manda menos, gana el CRM");
  assert.equal(conTopeDeReparaciones(tarjeta(), completarConfig({ ...base, reparar: { maximoReparaciones: 3 } })).topeReparaciones, 3, "configurable");
  const vieja = { id: "x", titulo: "Vieja" };
  assert.equal(conTopeDeReparaciones(vieja, config), vieja, "sin topeReparaciones no se toca (CRM viejo)");
});

prueba("con tope 2: la 1.ª y la 2.ª reparación se hacen y la 3.ª ya no (escala con /error)", () => {
  const entrada = (reparaciones) => ({ diagnostico: { categoria: "otra", causa: `Falló algo raro ${reparaciones}` }, tarjeta: conTopeDeReparaciones(tarjeta({ reparaciones }), config), etapa: "construir", config: { topeDeIntentosReales: 99 } });
  assert.equal(decidir(entrada(0)).accion, "reparar");
  assert.equal(decidir(entrada(1)).accion, "reparar");
  const tercera = decidir(entrada(2));
  assert.equal(tercera.accion, "escalar", JSON.stringify(tercera));
  assert.match(tercera.motivo, /2 reparaciones/);
});

prueba("misma causa escrita que el último intento real: escala ANTES de gastar otro intento (aunque topeDeIntentosReales esté subido)", () => {
  const conLaConfig = { ...config, topeDeIntentosReales: 99 };
  const anterior = [intentoReal("no_compila", NO_COMPILA.causa)];
  const igual = decidir({ diagnostico: NO_COMPILA, tarjeta: conTopeDeReparaciones(tarjeta({ reparaciones: 1, ultimosIntentos: anterior }), config), etapa: "construir", config: conLaConfig });
  assert.equal(igual.accion, "escalar", JSON.stringify(igual));
  assert.equal(igual.mismaCausa, true);
  assert.match(igual.motivo, /misma causa|igual a la del intento real anterior/i);
  // Una causa DISTINTA sigue su camino (repara, queda una).
  const distinta = decidir({ diagnostico: { categoria: "no_compila", causa: "Error TS2339 en src/lib/b.ts: Property 'x' does not exist" }, tarjeta: conTopeDeReparaciones(tarjeta({ reparaciones: 1, ultimosIntentos: anterior }), config), etapa: "construir", config: conLaConfig });
  assert.notEqual(distinta.mismaCausa, true, JSON.stringify(distinta));
  // Apagado en la config: vuelve a su camino de siempre.
  const apagada = completarConfig({ ...base, topeDeIntentosReales: 20, reparar: { pararSiMismaCausa: false } });
  const sinParar = decidir({ diagnostico: NO_COMPILA, tarjeta: conTopeDeReparaciones(tarjeta({ reparaciones: 1, ultimosIntentos: anterior }), apagada), etapa: "construir", config: apagada });
  assert.notEqual(sinParar.mismaCausa && sinParar.motivo.includes("no se gasta otro intento"), true);
});

prueba("el intento que murió por la pausa de uso de Claude o porque el Coordinador se cortó no cuenta ni es el «anterior»", () => {
  const conLaConfig = { ...config, topeDeIntentosReales: 99 };
  const cortado = { accion: "esperar", etapa: "construir", categoria: "coordinador_cortado", causa: NO_COMPILA.causa, cuentaComoIntento: false };
  const pausa = { accion: "esperar", etapa: "construir", categoria: "limite_claude", causa: NO_COMPILA.causa, cuentaComoIntento: false };
  assert.equal(intentosReales([cortado, pausa]), 0, "ninguno cuenta como intento real");
  assert.equal(intentosReales([cortado, intentoReal("no_compila", "x")]), 1, "solo el real");
  for (const muerto of [cortado, pausa]) {
    const decision = decidir({ diagnostico: { categoria: "no_compila", causa: NO_COMPILA.causa }, tarjeta: conTopeDeReparaciones(tarjeta({ reparaciones: 0, ultimosIntentos: [muerto] }), config), etapa: "construir", config: conLaConfig });
    assert.equal(decision.accion, "reparar", `${muerto.categoria}: ${JSON.stringify(decision)}`);
    assert.notEqual(decision.mismaCausa, true);
  }
  // Un coordinador_cortado que ya agotó sus esperas y escaló (la tarjeta quedó en ERROR) sí es una falla real: sigue contando.
  assert.equal(intentosRealesDeUnaTarjetaEnError([{ accion: "escalar", etapa: "construir", categoria: "coordinador_cortado", causa: "x" }]), 1);
});

console.log(`\n${pruebas} pruebas, todas bien`);

// Responder preguntas del Coordinador, parte 1 (reglas puras + conservar la respuesta del dueño).
// Prueba las reglas de reglas-trabajador.ts y que las acciones `plan` y `resultado` de trabajador.ts (prisma FALSO en
// memoria) no pierdan resultado.respuestaDelDueno. No necesita base ni red.
// Correr: npm run test:tablero-responder
import assert from "node:assert/strict";
import { cargar } from "./supervisor-cargar.mjs";

const reglas = cargar("src/features/tableros-inteligentes/services/reglas-trabajador.ts");

let pruebas = 0;
async function prueba(nombre, fn) {
  await fn();
  pruebas += 1;
  console.log(`ok - ${nombre}`);
}

const PLAN_PREGUNTA = "APROBAR PLAN: ESPERA TU SÍ — el agente necesita una decisión: ¿usamos el color azul?\n\nRIESGO: BAJO\nUn plan.";
const RESUMEN_NECESITA = "El agente necesita una clave: ¿cuál es el token?\n\nDetalle largo.";
const RESUMEN_SESION = "La sesión de aizencrm hizo una pregunta y paró: ¿borro la tabla?\nSesión de la nube: https://claude.ai/x";

/* ------------------------------------------------------------------ reglas puras */

await prueba("respuestaDelDuenoDeEntrada: texto válido recortado, quien por defecto «dueño» y quien dado", () => {
  assert.deepEqual({ ...reglas.respuestaDelDuenoDeEntrada({ texto: "  Sí, usa azul  " }) }, { texto: "Sí, usa azul", quien: "dueño" });
  assert.deepEqual({ ...reglas.respuestaDelDuenoDeEntrada({ texto: "Sí", quien: " Alexander " }) }, { texto: "Sí", quien: "Alexander" });
  assert.deepEqual({ ...reglas.respuestaDelDuenoDeEntrada({ texto: "x".repeat(4000), quien: "" }) }.quien, "dueño");
});

await prueba("respuestaDelDuenoDeEntrada: vacío, solo espacios, sin texto, muy largo y quien largo dan un texto de error", () => {
  assert.equal(typeof reglas.respuestaDelDuenoDeEntrada({ texto: "" }), "string");
  assert.equal(typeof reglas.respuestaDelDuenoDeEntrada({ texto: "   " }), "string");
  assert.equal(typeof reglas.respuestaDelDuenoDeEntrada({}), "string");
  assert.equal(typeof reglas.respuestaDelDuenoDeEntrada({ texto: 5 }), "string");
  assert.equal(typeof reglas.respuestaDelDuenoDeEntrada({ texto: "x".repeat(4001) }), "string");
  assert.equal(typeof reglas.respuestaDelDuenoDeEntrada({ texto: "ok", quien: "q".repeat(101) }), "string");
  assert.equal(typeof reglas.respuestaDelDuenoDeEntrada({ texto: "ok", quien: "q".repeat(100) }), "object");
});

await prueba("esperaRespuestaDelDueno: ERROR siempre; PLAN_LISTO y POR_REVISAR solo con pregunta", () => {
  const espera = (estado, plan, resultado) => reglas.esperaRespuestaDelDueno({ estado, plan, resultado });
  assert.equal(espera("ERROR", null, null), true);
  assert.equal(espera("ERROR", "RIESGO: BAJO", { error: { motivo: "no compila", en: "EN_CURSO" } }), true);
  assert.equal(espera("PLAN_LISTO", PLAN_PREGUNTA, null), true);
  assert.equal(espera("PLAN_LISTO", "RIESGO: BAJO\nUn plan.", null), false);
  assert.equal(espera("POR_REVISAR", "plan", { resumen: RESUMEN_NECESITA }), true);
  assert.equal(espera("POR_REVISAR", "plan", { resumen: RESUMEN_SESION }), true);
  assert.equal(espera("POR_REVISAR", "plan", { resumen: "Se construyó bien." }), false);
  assert.equal(espera("POR_REVISAR", "plan", null), false);
  for (const estado of ["PLANEANDO", "EN_CURSO", "SUBIENDO", "APROBADO", "PLAN_APROBADO", "POR_APROBAR", "HECHO", "FALLIDO"]) {
    assert.equal(espera(estado, PLAN_PREGUNTA, { resumen: RESUMEN_NECESITA, error: { motivo: "x", en: estado } }), false, estado);
  }
});

await prueba("estadoTrasResponder: cada caso, y nunca POR_APROBAR", () => {
  const a = (estado, plan, resultado) => reglas.estadoTrasResponder({ estado, plan, resultado });
  assert.equal(a("PLAN_LISTO", PLAN_PREGUNTA, null), "APROBADO");
  assert.equal(a("POR_REVISAR", "plan", { resumen: RESUMEN_NECESITA }), "PLAN_APROBADO");
  assert.equal(a("POR_REVISAR", "plan", { resumen: RESUMEN_SESION }), "PLAN_APROBADO");
  assert.equal(a("ERROR", null, { error: { motivo: "x", en: "PLANEANDO" } }), "APROBADO");
  assert.equal(a("ERROR", "plan hecho", { error: { motivo: "x", en: "PLANEANDO" } }), "APROBADO");
  assert.equal(a("ERROR", "plan hecho", { error: { motivo: "x", en: "EN_CURSO" } }), "PLAN_APROBADO");
  assert.equal(a("ERROR", "plan hecho", { error: { motivo: "x", en: "SUBIENDO" } }), "PLAN_APROBADO");
  assert.equal(a("ERROR", null, { error: { motivo: "x", en: "EN_CURSO" } }), "APROBADO");
  assert.equal(a("ERROR", "plan hecho", { error: { motivo: "x" } }), "PLAN_APROBADO", "etapa desconocida con plan");
  assert.equal(a("ERROR", "  ", null), "APROBADO", "etapa desconocida sin plan");
  for (const estado of ["PLAN_LISTO", "POR_REVISAR", "ERROR", "EN_CURSO", "PLANEANDO"]) {
    for (const plan of [null, "plan", PLAN_PREGUNTA]) {
      for (const en of ["PLANEANDO", "EN_CURSO", "SUBIENDO", "POR_APROBAR", undefined]) {
        assert.notEqual(a(estado, plan, { resumen: RESUMEN_NECESITA, error: { motivo: "x", en } }), "POR_APROBAR");
      }
    }
  }
});

await prueba("preguntaDeLaTarjeta: del motivo, del plan o del resumen, en una línea y cortada; null si no hay", () => {
  const q = (estado, plan, resultado) => reglas.preguntaDeLaTarjeta({ estado, plan, resultado });
  assert.equal(q("ERROR", null, { error: { motivo: "no compila\nlínea 2", en: "EN_CURSO" } }), "no compila línea 2");
  assert.equal(q("ERROR", null, { error: { motivo: "x".repeat(900), en: "EN_CURSO" } }).length, 500);
  assert.equal(q("ERROR", null, null), null);
  assert.equal(q("PLAN_LISTO", PLAN_PREGUNTA, null), "una decisión: ¿usamos el color azul?");
  assert.equal(q("PLAN_LISTO", "RIESGO: BAJO", null), null);
  assert.equal(q("POR_REVISAR", "p", { resumen: RESUMEN_NECESITA }), "El agente necesita una clave: ¿cuál es el token?");
  assert.equal(q("POR_REVISAR", "p", { resumen: RESUMEN_SESION }), "La sesión de aizencrm hizo una pregunta y paró: ¿borro la tabla?");
  assert.equal(q("POR_REVISAR", "p", { resumen: "Todo bien." }), null);
  assert.equal(q("HECHO", PLAN_PREGUNTA, { resumen: RESUMEN_NECESITA }), null);
});

await prueba("reparacionesTrasResponder: sube a 3 y nunca baja", () => {
  assert.equal(reglas.REPARACIONES_TRAS_RESPONDER, reglas.TOPE_DE_REPARACIONES);
  assert.equal(reglas.REPARACIONES_TRAS_RESPONDER, 3);
  assert.equal(reglas.reparacionesTrasResponder(0), 3);
  assert.equal(reglas.reparacionesTrasResponder(2), 3);
  assert.equal(reglas.reparacionesTrasResponder(3), 3);
  assert.equal(reglas.reparacionesTrasResponder(5), 5);
});

await prueba("puedeElTrabajador(responder): null en ERROR, PLAN_LISTO y POR_REVISAR; un texto en los demás", () => {
  assert.ok(reglas.ACCIONES_DEL_TRABAJADOR.includes("responder"));
  assert.deepEqual([...reglas.TRANSICIONES_DEL_TRABAJADOR.responder.desde], ["ERROR", "PLAN_LISTO", "POR_REVISAR"]);
  assert.equal(reglas.TRANSICIONES_DEL_TRABAJADOR.responder.a, null);
  for (const estado of ["ERROR", "PLAN_LISTO", "POR_REVISAR"]) assert.equal(reglas.puedeElTrabajador("responder", estado), null, estado);
  for (const estado of ["PLANEANDO", "EN_CURSO", "SUBIENDO", "APROBADO", "PLAN_APROBADO", "POR_APROBAR", "HECHO", "FALLIDO"]) {
    assert.equal(typeof reglas.puedeElTrabajador("responder", estado), "string", estado);
  }
});

/* ------------------------------------------------------------------ el servicio, con un prisma falso */

const AHORA = new Date("2026-11-28T15:00:00Z");
let filaActual = null;
const historial = [];
const alertasCerradas = [];
let escrituras = 0;
const falso = {
  tarjetaTablero: {
    findFirst: async () => filaActual,
    findMany: async () => [],
    update: async ({ data }) => Object.assign(filaActual, data),
    updateMany: async ({ data }) => {
      escrituras += 1;
      Object.assign(filaActual, data);
      return { count: 1 };
    },
  },
  historialTarjeta: { create: async ({ data }) => { historial.push(data); }, findFirst: async () => null, findMany: async () => [] },
  intentoTarjeta: { findMany: async () => [], count: async () => 0, create: async () => undefined },
  conexionTarjeta: { findMany: async () => [], create: async () => undefined },
  tableroInteligente: { update: async () => undefined, updateMany: async () => ({ count: 1 }) },
  appSetting: { findUnique: async () => null },
  $queryRawUnsafe: async () => [],
  $transaction: async (fn) => fn(falso),
};
const DbNull = Symbol("DbNull");
const servicio = cargar("src/features/tableros-inteligentes/services/trabajador.ts", {
  "@/lib/prisma": { prisma: falso },
  "@prisma/client": { Prisma: { DbNull } },
  "@/features/alertas/servicios/alertas": { cerrarAlertasDeTarjeta: async (...args) => { alertasCerradas.push(args); } },
  "./tableros": { QUIEN_TRABAJADOR: "trabajador:", linkDeLaTarjeta: (id) => `https://crm.test/tablero/${id}` },
});
const contexto = { claveId: "k1", workspaceId: "ws1", nombre: "Coordinador" };
const RESPUESTA = { texto: "Sí, usa azul", quien: "dueño", cuando: AHORA.toISOString() };

function tarjeta(estado, resultado) {
  filaActual = {
    id: "t1", tableroId: "tab1", titulo: "Una tarea", detalle: "Detalle", estado, repo: "aizencrm", zonaProtegida: [],
    riesgo: "ALTO", riesgoMotivo: null, plan: estado === "PLANEANDO" ? null : "RIESGO: ALTO\nUn plan.", resultado,
    intentos: 1, reparaciones: 0, trabajoIniciadoEn: null, trabajoVenceEn: null, actualizadoEn: AHORA, creadoEn: AHORA,
    borradoEn: null, tipoId: "tipo1", area: null, creadoPor: "u1", orden: 1, padreId: null,
    tablero: { workspaceId: "ws1", nombre: "Empresa Magilus" },
  };
}

await prueba("servicio: la acción plan desde PLANEANDO conserva resultado.respuestaDelDueno (y lo demás del resultado se borra)", async () => {
  tarjeta("PLANEANDO", { respuestaDelDueno: RESPUESTA, error: { motivo: "viejo", en: "PLANEANDO" } });
  await servicio.accionDelTrabajador(contexto, "t1", "plan", { plan: "RIESGO: ALTO — toca el trabajador\nMigración: no.\nUn plan nuevo." }, AHORA);
  assert.deepEqual(JSON.parse(JSON.stringify(filaActual.resultado)), { respuestaDelDueno: RESPUESTA });
});

await prueba("servicio: la acción plan sin respuesta del dueño sigue dejando el resultado vacío (DbNull)", async () => {
  tarjeta("PLANEANDO", { error: { motivo: "viejo", en: "PLANEANDO" } });
  await servicio.accionDelTrabajador(contexto, "t1", "plan", { plan: "RIESGO: ALTO — toca el trabajador\nMigración: no.\nUn plan nuevo." }, AHORA);
  assert.equal(filaActual.resultado, DbNull);
});

await prueba("servicio: la acción resultado desde EN_CURSO conserva resultado.respuestaDelDueno", async () => {
  tarjeta("EN_CURSO", { respuestaDelDueno: RESPUESTA });
  await servicio.accionDelTrabajador(contexto, "t1", "resultado", { resumen: "Se construyó.", pruebas: "ok", paso: true, rama: "tablero/x", commit: "abc1234" }, AHORA);
  assert.deepEqual(JSON.parse(JSON.stringify(filaActual.resultado.respuestaDelDueno)), RESPUESTA);
  assert.equal(filaActual.resultado.resumen, "Se construyó.");
});

await prueba("servicio: la acción resultado sin respuesta del dueño no inventa el campo", async () => {
  tarjeta("EN_CURSO", null);
  await servicio.accionDelTrabajador(contexto, "t1", "resultado", { resumen: "Se construyó.", pruebas: "ok", paso: true, rama: "tablero/x", commit: "abc1234" }, AHORA);
  assert.ok(!("respuestaDelDueno" in filaActual.resultado));
});

const respondiendo = (estado, plan, resultado, cuerpo = { texto: "Usa la opción A" }) => {
  tarjeta(estado, resultado);
  filaActual.plan = plan;
  historial.length = 0;
  alertasCerradas.length = 0;
  escrituras = 0;
  return servicio.accionDelTrabajador(contexto, "t1", "responder", cuerpo, AHORA);
};
const ERROR_EN = (en) => ({ error: { motivo: "no compila\nlínea 2", en, cuando: "x" }, resumen: "viejo" });

await prueba("servicio responder: ERROR que pasó en EN_CURSO con plan vuelve a PLAN_APROBADO, con la respuesta y sin error", async () => {
  filaActual = null;
  const respuesta = await respondiendo("ERROR", "RIESGO: ALTO\nUn plan.", ERROR_EN("EN_CURSO"));
  assert.equal(respuesta.estado, "PLAN_APROBADO");
  assert.equal(filaActual.estado, "PLAN_APROBADO");
  assert.equal(filaActual.trabajoVenceEn, null);
  assert.equal(filaActual.reparaciones, 3);
  assert.equal(filaActual.intentos, 1, "no toca intentos");
  const r = JSON.parse(JSON.stringify(filaActual.resultado));
  assert.ok(!("error" in r));
  assert.equal(r.resumen, "viejo");
  assert.equal(r.respuestaDelDueno.texto, "Usa la opción A");
  assert.equal(r.respuestaDelDueno.quien, "dueño");
  assert.equal(r.respuestaDelDueno.cuando, AHORA.toISOString());
  assert.equal(r.respuestaDelDueno.pregunta, "no compila línea 2");
  assert.equal(r.respuestaDelDueno.estadoAntes, "ERROR");
});

await prueba("servicio responder: ERROR en PLANEANDO y PLAN_LISTO con pregunta vuelven a APROBADO; POR_REVISAR con pregunta a PLAN_APROBADO", async () => {
  assert.equal((await respondiendo("ERROR", null, ERROR_EN("PLANEANDO"))).estado, "APROBADO");
  assert.equal((await respondiendo("PLAN_LISTO", PLAN_PREGUNTA, null)).estado, "APROBADO");
  assert.equal(filaActual.reparaciones, 3);
  assert.equal((await respondiendo("POR_REVISAR", "plan", { resumen: RESUMEN_NECESITA })).estado, "PLAN_APROBADO");
  assert.equal(JSON.parse(JSON.stringify(filaActual.resultado)).resumen, RESUMEN_NECESITA);
  assert.notEqual(filaActual.estado, "POR_APROBAR");
});

await prueba("servicio responder: PLANEANDO, EN_CURSO, SUBIENDO y PLAN_LISTO / POR_REVISAR sin pregunta dan 409 sin escribir", async () => {
  const casos = [["PLANEANDO", null, null], ["EN_CURSO", "plan", null], ["SUBIENDO", "plan", null], ["PLAN_LISTO", "RIESGO: BAJO\nUn plan.", null], ["POR_REVISAR", "plan", { resumen: "Todo bien." }]];
  for (const [estado, plan, resultado] of casos) {
    await assert.rejects(() => respondiendo(estado, plan, resultado), (e) => e.status === 409, estado);
    assert.equal(escrituras, 0, estado);
    assert.equal(historial.length, 0, estado);
    assert.equal(alertasCerradas.length, 0, estado);
    assert.equal(filaActual.estado, estado);
  }
});

await prueba("servicio responder: un texto vacío da 400 sin escribir", async () => {
  for (const cuerpo of [{ texto: "" }, { texto: "   " }, {}]) {
    await assert.rejects(() => respondiendo("ERROR", "plan", ERROR_EN("EN_CURSO"), cuerpo), (e) => e.status === 400);
    assert.equal(escrituras, 0);
    assert.equal(filaActual.estado, "ERROR");
  }
});

await prueba("servicio responder: queda la fila de historial TRABAJADOR, sin aprobaciones, y se cierran las alertas con RESPUESTA", async () => {
  await respondiendo("ERROR", "plan", ERROR_EN("EN_CURSO"), { texto: "Usa la opción A", quien: "Alexander" });
  assert.equal(historial.length, 1);
  assert.equal(historial[0].origen, "TRABAJADOR");
  assert.equal(historial[0].antes.estado, "ERROR");
  assert.equal(historial[0].despues.estado, "PLAN_APROBADO");
  assert.equal(historial[0].despues.nota, "respuesta del dueño: Usa la opción A");
  assert.ok(historial.every((h) => h.accion !== "aprobar"));
  assert.deepEqual(alertasCerradas, [["ws1", "t1", "RESPUESTA"]]);
  assert.equal(JSON.parse(JSON.stringify(filaActual.resultado)).respuestaDelDueno.quien, "Alexander");
});

console.log(`\n${pruebas} pruebas ok`);

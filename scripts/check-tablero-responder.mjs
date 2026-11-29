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
const aprobaciones = [];
const alertasCerradas = [];
let escrituras = 0;
let perderCarrera = false;
const falso = {
  tarjetaTablero: {
    findFirst: async () => filaActual,
    findMany: async () => [],
    update: async ({ data }) => Object.assign(filaActual, data),
    updateMany: async ({ data }) => {
      if (perderCarrera) return { count: 0 };
      escrituras += 1;
      Object.assign(filaActual, data);
      return { count: 1 };
    },
  },
  historialTarjeta: { create: async ({ data }) => void historial.push(data), findFirst: async () => null, findMany: async () => [] },
  intentoTarjeta: { findMany: async () => [], count: async () => 0, create: async () => undefined },
  conexionTarjeta: { findMany: async () => [], create: async () => undefined },
  tableroInteligente: { update: async () => undefined, updateMany: async () => ({ count: 1 }) },
  aprobacionTarjeta: { create: async (a) => void aprobaciones.push(a) },
  appSetting: { findUnique: async () => null },
  $queryRawUnsafe: async () => [],
  $transaction: async (fn) => fn(falso),
};
const DbNull = Symbol("DbNull");
const servicio = cargar("src/features/tableros-inteligentes/services/trabajador.ts", {
  "@/lib/prisma": { prisma: falso },
  "@prisma/client": { Prisma: { DbNull } },
  "@/features/alertas/servicios/alertas": { cerrarAlertasDeTarjeta: async (...args) => void alertasCerradas.push(args) },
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

/* ---- responder */

const json = (v) => JSON.parse(JSON.stringify(v));
async function responder(estado, resultado, cuerpo, plan) {
  tarjeta(estado, resultado);
  if (plan !== undefined) filaActual.plan = plan;
  historial.length = 0;
  alertasCerradas.length = 0;
  escrituras = 0;
  return servicio.accionDelTrabajador(contexto, "t1", "responder", cuerpo, AHORA);
}
async function falla(estado, resultado, cuerpo, codigo, plan) {
  await assert.rejects(
    () => responder(estado, resultado, cuerpo, plan),
    (e) => e.status === codigo || e.estado === codigo || e.codigo === codigo,
  );
  assert.equal(escrituras, 0, "no escribió nada");
  assert.equal(historial.length, 0);
}

await prueba("servicio responder: ERROR que pasó en EN_CURSO vuelve a PLAN_APROBADO, con reparaciones 3 y sin error", async () => {
  const salida = await responder("ERROR", { error: { motivo: "no sé qué opción", en: "EN_CURSO" }, resumen: "x" }, { texto: "Usa la opción A", quien: "Alex" });
  assert.equal(salida.estado, "PLAN_APROBADO");
  assert.equal(filaActual.estado, "PLAN_APROBADO");
  assert.equal(filaActual.trabajoVenceEn, null);
  assert.equal(filaActual.reparaciones, 3);
  assert.equal(filaActual.intentos, 1);
  const r = json(filaActual.resultado);
  assert.ok(!("error" in r));
  assert.equal(r.resumen, "x");
  assert.equal(r.respuestaDelDueno.texto, "Usa la opción A");
  assert.equal(r.respuestaDelDueno.quien, "Alex");
  assert.equal(r.respuestaDelDueno.cuando, AHORA.toISOString());
  assert.equal(r.respuestaDelDueno.pregunta, "no sé qué opción");
  assert.equal(r.respuestaDelDueno.estadoAntes, "ERROR");
});

await prueba("servicio responder: ERROR que pasó en PLANEANDO vuelve a APROBADO", async () => {
  const salida = await responder("ERROR", { error: { motivo: "falta decidir", en: "PLANEANDO" } }, { texto: "Sí" });
  assert.equal(salida.estado, "APROBADO");
  assert.equal(filaActual.estado, "APROBADO");
  assert.equal(json(filaActual.resultado).respuestaDelDueno.quien, "dueño");
});

await prueba("servicio responder: PLAN_LISTO con «APROBAR PLAN: ESPERA TU SÍ — el agente necesita» vuelve a APROBADO", async () => {
  await responder("PLAN_LISTO", null, { texto: "Usa azul" }, PLAN_PREGUNTA);
  assert.equal(filaActual.estado, "APROBADO");
  assert.equal(filaActual.reparaciones, 3);
});

await prueba("servicio responder: POR_REVISAR con «El agente necesita…» vuelve a PLAN_APROBADO", async () => {
  await responder("POR_REVISAR", { resumen: RESUMEN_NECESITA }, { texto: "El token es X" });
  assert.equal(filaActual.estado, "PLAN_APROBADO");
  assert.equal(json(filaActual.resultado).resumen, RESUMEN_NECESITA);
});

await prueba("servicio responder: nunca queda POR_APROBAR", async () => {
  for (const [estado, resultado, plan] of [
    ["ERROR", { error: { motivo: "x", en: "SUBIENDO" } }],
    ["ERROR", { error: { motivo: "x", en: "PLANEANDO" } }],
    ["PLAN_LISTO", null, PLAN_PREGUNTA],
    ["POR_REVISAR", { resumen: RESUMEN_SESION }],
  ]) {
    await responder(estado, resultado, { texto: "ok" }, plan);
    assert.notEqual(filaActual.estado, "POR_APROBAR");
  }
});

await prueba("servicio responder: 409 sin escribir en PLANEANDO, EN_CURSO y SUBIENDO", async () => {
  for (const estado of ["PLANEANDO", "EN_CURSO", "SUBIENDO"]) await falla(estado, { error: { motivo: "x", en: estado } }, { texto: "Sí" }, 409);
});

await prueba("servicio responder: 409 sin escribir en PLAN_LISTO y POR_REVISAR sin pregunta", async () => {
  await falla("PLAN_LISTO", null, { texto: "Sí" }, 409);
  await falla("POR_REVISAR", { resumen: "Se construyó bien." }, { texto: "Sí" }, 409);
});

await prueba("servicio responder: texto vacío o sin texto da 400 sin escribir", async () => {
  await falla("ERROR", { error: { motivo: "x", en: "EN_CURSO" } }, { texto: "  " }, 400);
  await falla("ERROR", { error: { motivo: "x", en: "EN_CURSO" } }, {}, 400);
});

await prueba("servicio responder: historial TRABAJADOR con la nota, sin aprobaciones ni acción «aprobar», y se cierran las alertas con RESPUESTA", async () => {
  aprobaciones.length = 0;
  await responder("ERROR", { error: { motivo: "x", en: "EN_CURSO" } }, { texto: "Usa la opción A" });
  assert.equal(historial.length, 1);
  assert.equal(historial[0].origen, "TRABAJADOR");
  assert.equal(historial[0].antes.estado, "ERROR");
  assert.equal(historial[0].despues.estado, "PLAN_APROBADO");
  assert.equal(historial[0].despues.nota, "respuesta del dueño: Usa la opción A");
  assert.ok(historial.every((h) => h.accion !== "aprobar"));
  assert.equal(aprobaciones.length, 0);
  assert.deepEqual(alertasCerradas, [["ws1", "t1", "RESPUESTA"]]);
});

await prueba("servicio responder: si la tarjeta cambió mientras tanto (0 filas) da 409, sin historial ni cerrar alertas", async () => {
  perderCarrera = true;
  try {
    await assert.rejects(
      () => responder("ERROR", { error: { motivo: "x", en: "EN_CURSO" } }, { texto: "Sí" }),
      (e) => e.status === 409,
    );
  } finally {
    perderCarrera = false;
  }
  assert.equal(historial.length, 0);
  assert.equal(alertasCerradas.length, 0);
  assert.equal(filaActual.estado, "ERROR");
});

console.log(`\n${pruebas} pruebas ok`);

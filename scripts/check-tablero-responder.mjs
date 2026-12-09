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

await prueba("respuestaDelDuenoDelResultado: respuesta válida devuelve { texto, pregunta, cuando }", () => {
  const cuando = "2026-11-29T10:00:00.000Z";
  const r = reglas.respuestaDelDuenoDelResultado({ respuestaDelDueno: { texto: "  Sí, azul ", quien: "Alexander", cuando, pregunta: "¿Azul?", estadoAntes: "PLAN_LISTO" }, otro: 1 });
  assert.deepEqual({ ...r }, { texto: "Sí, azul", pregunta: "¿Azul?", cuando });
  assert.deepEqual({ ...reglas.respuestaDelDuenoDelResultado({ respuestaDelDueno: { texto: "ok", cuando, pregunta: null } }) }, { texto: "ok", pregunta: null, cuando });
});

await prueba("respuestaDelDuenoDelResultado: resultado null o sin respuesta devuelve null", () => {
  for (const v of [null, undefined, {}, { resumen: "x" }, { respuestaDelDueno: null }, "texto", 5, []]) assert.equal(reglas.respuestaDelDuenoDelResultado(v), null);
});

await prueba("respuestaDelDuenoDelResultado: basura devuelve null (texto vacío, tipos raros, fecha inválida)", () => {
  const cuando = "2026-11-29T10:00:00.000Z";
  const con = (r) => reglas.respuestaDelDuenoDelResultado({ respuestaDelDueno: r });
  assert.equal(con({ texto: "   ", cuando }), null);
  assert.equal(con({ texto: 5, cuando }), null);
  assert.equal(con({ cuando }), null);
  assert.equal(con("hola"), null);
  assert.equal(con([1]), null);
  assert.equal(con({ texto: "ok", cuando: "no es fecha" }), null);
  assert.equal(con({ texto: "ok", cuando: 123 }), null);
  assert.equal(con({ texto: "ok" }), null);
});

await prueba("respuestaDelDuenoDelResultado: texto y pregunta de más de 4000 letras salen recortados", () => {
  const r = reglas.respuestaDelDuenoDelResultado({ respuestaDelDueno: { texto: "a".repeat(5000), pregunta: "b".repeat(5000), cuando: "2026-11-29T10:00:00.000Z" } });
  assert.equal(r.texto.length, 4000);
  assert.equal(r.pregunta.length, 4000);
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

await prueba("puedeElTrabajador(responder): null en ERROR, PLAN_LISTO, POR_REVISAR y APROBADO (pregunta previa); un texto en los demás", () => {
  assert.ok(reglas.ACCIONES_DEL_TRABAJADOR.includes("responder"));
  assert.equal(reglas.TRANSICIONES_DEL_TRABAJADOR.responder.a, null);
  for (const estado of ["ERROR", "PLAN_LISTO", "POR_REVISAR", "APROBADO"]) assert.equal(reglas.puedeElTrabajador("responder", estado), null, estado);
  for (const estado of ["PLANEANDO", "EN_CURSO", "SUBIENDO", "PLAN_APROBADO", "POR_APROBAR", "HECHO", "FALLIDO"]) {
    assert.equal(typeof reglas.puedeElTrabajador("responder", estado), "string", estado);
  }
});

/* ------------------------------------------------------------------ el servicio, con un prisma falso */

const AHORA = new Date("2026-11-28T15:00:00Z");
let filaActual = null;
const historial = [];
const aprobaciones = [];
const alertasCerradas = [];
const tarjetasNuevas = [];
const conexionesNuevas = [];
let escrituras = 0;
let perderCarrera = false;
let areaDeLaTarjeta = "CRM Ventas";
let personaActual = null;
const falso = {
  tarjetaTablero: {
    findFirst: async () => filaActual,
    findMany: async () => [],
    create: async ({ data }) => {
      const nueva = { id: `nueva${tarjetasNuevas.length + 1}`, ...data };
      tarjetasNuevas.push(nueva);
      return nueva;
    },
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
  conexionTarjeta: { findMany: async () => [], create: async ({ data }) => void conexionesNuevas.push(data) },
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
  "@/features/alertas/servicios/alertas": {
    cerrarAlertasDeTarjeta: async (...args) => void alertasCerradas.push(args),
    leerAreasDeTarjetas: async () => new Map([["t1", areaDeLaTarjeta]]),
  },
  "./tableros": {
    QUIEN_TRABAJADOR: "trabajador:",
    linkDeLaTarjeta: (id) => `https://crm.test/tablero/${id}`,
    personaQueAprueba: async () => personaActual,
    textosDelCoordinador: () => "",
  },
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

/* ---- responder por voz (herramienta responder_pregunta_de_tarjeta, parte 5) */

const DUENO = { nombre: "Alexander", correo: "a@x.co", esDueno: true, esAdminPlataforma: false, aprobador: null, cuenta: { nombre: "Alexander" } };
const SISTEMAS = { nombre: "Emanuel", correo: "e@x.co", esDueno: false, esAdminPlataforma: false, aprobador: { alcance: "SISTEMAS", puedeSubir: false }, cuenta: { nombre: "Emanuel" } };
const OTRA = { nombre: "Ingrid", correo: "i@x.co", esDueno: false, esAdminPlataforma: false, aprobador: null, cuenta: { nombre: "Ingrid" } };
const CTX_VOZ = { workspaceId: "ws1", userId: "u9", origen: "MCP", soloDe: null };
const ANTES_DEL_VENCIMIENTO = new Date("2026-11-28T15:00:00Z");

async function porVoz(estado, resultado, texto, plan, persona = DUENO, ahora = ANTES_DEL_VENCIMIENTO) {
  tarjeta(estado, resultado);
  if (plan !== undefined) filaActual.plan = plan;
  historial.length = 0;
  alertasCerradas.length = 0;
  aprobaciones.length = 0;
  escrituras = 0;
  personaActual = persona;
  return servicio.responderPorVoz(CTX_VOZ, "t1", texto, ahora);
}
async function fallaPorVoz(estado, resultado, texto, mensaje, plan, persona, ahora) {
  await assert.rejects(
    () => porVoz(estado, resultado, texto, plan, persona, ahora),
    (e) => e.message.startsWith(mensaje),
  );
  assert.equal(escrituras, 0, "no escribió nada");
  assert.equal(historial.length, 0);
  assert.equal(alertasCerradas.length, 0);
}

await prueba("puedeResponderPorVoz: dueña sí; Sistemas sin veto sí y con veto recibe el texto; otra cuenta recibe su nombre", () => {
  const p = (estado, persona, veto = null) => reglas.puedeResponderPorVoz({ estado, persona, vetoDeSistemas: veto });
  assert.equal(p("ERROR", DUENO), null);
  assert.equal(p("ERROR", SISTEMAS, null), null);
  assert.equal(p("ERROR", SISTEMAS, reglas.MENSAJE_DINERO_O_META), reglas.MENSAJE_DINERO_O_META);
  assert.match(p("ERROR", OTRA), /^Solo responde el dueño del negocio \(o Sistemas en tarjetas de Tecnología\)\. Llegó la cuenta Ingrid\./);
  for (const estado of ["PLANEANDO", "EN_CURSO", "SUBIENDO"]) {
    for (const persona of [DUENO, SISTEMAS, OTRA]) assert.match(p(estado, persona), /^El Coordinador está trabajando esta tarjeta/, estado);
  }
});

await prueba("por voz: ERROR que falló al construir queda PLAN_APROBADO; al planear, APROBADO", async () => {
  await porVoz("ERROR", { error: { motivo: "x", en: "EN_CURSO" } }, "Sí, usa azul");
  assert.equal(filaActual.estado, "PLAN_APROBADO");
  assert.equal(json(filaActual.resultado).respuestaDelDueno.texto, "Sí, usa azul");
  assert.equal(json(filaActual.resultado).respuestaDelDueno.quien, "Alexander");
  await porVoz("ERROR", { error: { motivo: "x", en: "PLANEANDO" } }, "Sí");
  assert.equal(filaActual.estado, "APROBADO");
});

await prueba("por voz: PLAN_LISTO con pregunta queda APROBADO y POR_REVISAR con pregunta queda PLAN_APROBADO", async () => {
  const sal = await porVoz("PLAN_LISTO", null, "Usa azul", PLAN_PREGUNTA);
  assert.equal(filaActual.estado, "APROBADO");
  assert.equal(sal.antes, "PLAN_LISTO");
  assert.equal(sal.pregunta, "una decisión: ¿usamos el color azul?");
  await porVoz("POR_REVISAR", { resumen: RESUMEN_NECESITA }, "El token es X");
  assert.equal(filaActual.estado, "PLAN_APROBADO");
});

await prueba("por voz: nunca queda POR_APROBAR ni hay fila «aprobar» ni aprobaciones", async () => {
  for (const [estado, resultado, plan] of [
    ["ERROR", { error: { motivo: "x", en: "SUBIENDO" } }],
    ["ERROR", { error: { motivo: "x", en: "PLANEANDO" } }],
    ["PLAN_LISTO", null, PLAN_PREGUNTA],
    ["POR_REVISAR", { resumen: RESUMEN_SESION }],
  ]) {
    await porVoz(estado, resultado, "ok", plan);
    assert.notEqual(filaActual.estado, "POR_APROBAR");
    assert.ok(historial.every((h) => h.accion !== "aprobar"));
    assert.equal(aprobaciones.length, 0);
  }
});

await prueba("por voz: PLANEANDO, EN_CURSO y SUBIENDO dan «El Coordinador está trabajando esta tarjeta…» sin guardar nada", async () => {
  for (const estado of ["PLANEANDO", "EN_CURSO", "SUBIENDO"]) {
    await fallaPorVoz(estado, { error: { motivo: "x", en: estado } }, "Sí", "El Coordinador está trabajando esta tarjeta");
  }
});

await prueba("por voz: PLAN_LISTO o POR_REVISAR sin pregunta dan «Esta tarjeta no está esperando una respuesta del dueño.» sin guardar nada", async () => {
  await fallaPorVoz("PLAN_LISTO", null, "Sí", "Esta tarjeta no está esperando una respuesta del dueño.");
  await fallaPorVoz("POR_REVISAR", { resumen: "Se construyó bien." }, "Sí", "Esta tarjeta no está esperando una respuesta del dueño.");
});

await prueba("por voz: una cuenta que no es dueña ni Sistemas recibe el error con su nombre y no se guarda nada", async () => {
  await fallaPorVoz("ERROR", { error: { motivo: "x", en: "EN_CURSO" } }, "Sí", "Solo responde el dueño del negocio", undefined, OTRA);
});

await prueba("por voz: Sistemas responde en una tarjeta de Tecnología; con dinero, Meta Ads, zona protegida o el permiso vencido no", async () => {
  const error = { error: { motivo: "x", en: "EN_CURSO" } };
  await porVoz("ERROR", error, "Sí", undefined, SISTEMAS);
  assert.equal(filaActual.estado, "PLAN_APROBADO");
  areaDeLaTarjeta = "Ventas";
  await fallaPorVoz("ERROR", error, "Sí", "Tu permiso de Sistemas cubre solo tarjetas de Tecnología", undefined, SISTEMAS);
  areaDeLaTarjeta = "CRM Ventas";
  await fallaPorVoz("ERROR", error, "Sí", "El permiso de prueba de Sistemas ya venció", undefined, SISTEMAS, new Date("2026-12-01T15:00:00Z"));
  tarjeta("ERROR", error);
  filaActual.zonaProtegida = ["BOT_VENTAS"];
  personaActual = SISTEMAS;
  historial.length = 0;
  await assert.rejects(() => servicio.responderPorVoz(CTX_VOZ, "t1", "Sí", ANTES_DEL_VENCIMIENTO), (e) => /zona protegida/.test(e.message));
  filaActual.zonaProtegida = [];
  filaActual.titulo = "Subir las comisiones de las asesoras";
  await assert.rejects(() => servicio.responderPorVoz(CTX_VOZ, "t1", "Sí", ANTES_DEL_VENCIMIENTO), (e) => e.message === reglas.MENSAJE_DINERO_O_META);
  assert.equal(historial.length, 0);
});

await prueba("por voz: historial con origen MCP y nota «respondida por voz desde Claude…», y se cierran las alertas con RESPUESTA", async () => {
  await porVoz("ERROR", { error: { motivo: "x", en: "EN_CURSO" } }, "Usa la opción A");
  assert.equal(historial.length, 1);
  assert.equal(historial[0].origen, "MCP");
  assert.equal(historial[0].quien, "u9");
  assert.equal(historial[0].antes.estado, "ERROR");
  assert.equal(historial[0].despues.estado, "PLAN_APROBADO");
  assert.ok(historial[0].despues.nota.startsWith("respondida por voz desde Claude"));
  assert.ok(historial[0].despues.nota.includes("Usa la opción A"));
  assert.deepEqual(alertasCerradas, [["ws1", "t1", "RESPUESTA"]]);
});

await prueba("por voz: respuesta vacía da 400 sin guardar", async () => {
  await fallaPorVoz("ERROR", { error: { motivo: "x", en: "EN_CURSO" } }, "   ", "Falta la respuesta");
});

/* ---- responder una duda que sigue (sigueCon): se puede en cualquier estado y, si ya se construyó, crea la tarjeta de ajuste */

const DUDA = { pregunta: "¿El descuento aplica a mayoristas?", categoria: "politica", sigueCon: "Sigo sin descuento", cuando: AHORA.toISOString(), respondida: false };
async function respondeDuda(estado, texto) {
  tarjetasNuevas.length = 0;
  conexionesNuevas.length = 0;
  return responder(estado, { dudasQueSiguen: [{ ...DUDA }] }, { texto, quien: "Alex" });
}

await prueba("duda que sigue en PLAN_APROBADO: guarda respuestaDelDueno sin cambiar el estado ni crear tarjeta", async () => {
  const salida = await respondeDuda("PLAN_APROBADO", "Sí aplica a mayoristas, 10 %");
  assert.equal(salida.estado, "PLAN_APROBADO");
  assert.equal(filaActual.estado, "PLAN_APROBADO");
  assert.equal(filaActual.reparaciones, 0);
  const r = json(filaActual.resultado);
  assert.equal(r.respuestaDelDueno.texto, "Sí aplica a mayoristas, 10 %");
  assert.equal(r.dudasQueSiguen[0].respondida, true);
  assert.equal(tarjetasNuevas.length, 0);
});

await prueba("duda que sigue en HECHO: crea «Ajustar T-n a tu respuesta» en APROBADO, unida a la original y con la respuesta", async () => {
  filaActual = null;
  const salida = await (async () => {
    tarjetasNuevas.length = 0;
    conexionesNuevas.length = 0;
    tarjeta("HECHO", { dudasQueSiguen: [{ ...DUDA }] });
    filaActual.numero = 7;
    historial.length = 0;
    return servicio.accionDelTrabajador(contexto, "t1", "responder", { texto: "Sí aplica a mayoristas, 10 %", quien: "Alex" }, AHORA);
  })();
  assert.equal(salida.estado, "HECHO");
  assert.equal(filaActual.estado, "HECHO");
  assert.equal(tarjetasNuevas.length, 1);
  const nueva = tarjetasNuevas[0];
  assert.ok(nueva.titulo.startsWith("Ajustar T-"), nueva.titulo);
  assert.equal(nueva.titulo, "Ajustar T-7 a tu respuesta");
  assert.equal(nueva.estado, "APROBADO");
  assert.equal(nueva.repo, "aizencrm");
  assert.ok(nueva.detalle.includes("Sí aplica a mayoristas, 10 %"));
  assert.equal(conexionesNuevas.length, 1);
  assert.equal(conexionesNuevas[0].origenId, "t1");
  assert.equal(conexionesNuevas[0].destinoId, nueva.id);
  assert.equal(conexionesNuevas[0].esDependencia, false);
});

await prueba("duda que sigue en EN_CURSO, SUBIENDO y POR_REVISAR: también crea la tarjeta de ajuste y no toca el estado", async () => {
  for (const estado of ["EN_CURSO", "SUBIENDO", "POR_REVISAR"]) {
    const salida = await respondeDuda(estado, "Hazlo con 10 %");
    assert.equal(salida.estado, estado);
    assert.equal(filaActual.estado, estado);
    assert.equal(tarjetasNuevas.length, 1, estado);
  }
});

await prueba("duda que sigue con una respuesta solo «sí» / «ok» / «dale» / «de acuerdo»: la anota y no crea tarjeta", async () => {
  for (const texto of ["sí", "Ok", "dale", "De acuerdo", "Sí."]) {
    await respondeDuda("HECHO", texto);
    assert.equal(tarjetasNuevas.length, 0, texto);
    assert.equal(json(filaActual.resultado).respuestaDelDueno.texto, texto);
    assert.equal(filaActual.estado, "HECHO");
  }
});

await prueba("duda que sigue ya respondida: responder otra vez da 409 y no crea nada", async () => {
  await falla("HECHO", { dudasQueSiguen: [{ ...DUDA, respondida: true }] }, { texto: "Hazlo con 10 %" }, 409);
});

console.log(`\n${pruebas} pruebas ok`);

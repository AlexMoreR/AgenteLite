// Preguntar ANTES de planear, parte 2 (servidor): la acción `preguntar`, «esperando respuesta» sin gastar intento,
// el filtro de la fila, `responder` desde APROBADO, el tope de 3 rondas y la medición de 7 días.
// Las acciones se prueban cargando trabajador.ts con una base falsa en memoria (como scripts/check-tablero-responder.mjs).
// Correr: npm run test:pregunta-previa
import assert from "node:assert/strict";
import { test } from "node:test";
import { cargar } from "../../../../scripts/supervisor-cargar.mjs";

/* eslint-disable @typescript-eslint/no-explicit-any */
const reglas: any = cargar("src/features/tableros-inteligentes/services/reglas-trabajador.ts");
const reglasEnVivo: any = cargar("src/features/tableros-inteligentes/services/reglas-coordinador-en-vivo.ts");
const sql: any = cargar("src/features/tableros-inteligentes/services/sql-trabajador.ts");

const AHORA = new Date("2026-11-29T15:00:00Z");
const hace = (minutos: number) => new Date(AHORA.getTime() - minutos * 60_000).toISOString();

/* ------------------------------------------------------------------ la base falsa */

let fila: any = null;
const historial: any[] = [];
let filasDeIntento = 0;
let escrituras = 0;
const falso: any = {
  tarjetaTablero: {
    findFirst: async () => fila,
    findMany: async () => [],
    updateMany: async ({ data }: any) => {
      escrituras += 1;
      Object.assign(fila, data);
      return { count: 1 };
    },
  },
  historialTarjeta: { create: async ({ data }: any) => void historial.push(data), findFirst: async () => null, findMany: async () => [] },
  intentoTarjeta: { findMany: async () => [], count: async () => 0, create: async () => void (filasDeIntento += 1) },
  conexionTarjeta: { findMany: async () => [], create: async () => undefined },
  tableroInteligente: { update: async () => undefined, updateMany: async () => ({ count: 1 }) },
  aprobacionTarjeta: { create: async () => undefined },
  appSetting: { findUnique: async () => null },
  $queryRawUnsafe: async () => [],
  $transaction: async (fn: any) => fn(falso),
};
const DbNull = Symbol("DbNull");
const servicio: any = cargar("src/features/tableros-inteligentes/services/trabajador.ts", {
  "@/lib/prisma": { prisma: falso },
  "@prisma/client": { Prisma: { DbNull } },
  "@/features/alertas/servicios/alertas": { cerrarAlertasDeTarjeta: async () => undefined, leerAreasDeTarjetas: async () => new Map() },
  "./tableros": {
    QUIEN_TRABAJADOR: "trabajador:",
    linkDeLaTarjeta: (id: string) => `https://crm.test/tablero/${id}`,
    personaQueAprueba: async () => null,
    textosDelCoordinador: () => "",
  },
});
const contexto = { claveId: "k1", workspaceId: "ws1", nombre: "Coordinador" };
const json = (v: unknown) => JSON.parse(JSON.stringify(v));

function tarjeta(estado: string, resultado: unknown, extra: Record<string, unknown> = {}) {
  fila = {
    id: "t1", tableroId: "tab1", titulo: "Una tarea", detalle: "Detalle", estado, repo: "aizencrm", zonaProtegida: [],
    riesgo: "ALTO", riesgoMotivo: null, plan: estado === "PLANEANDO" || estado === "APROBADO" ? null : "RIESGO: ALTO\nUn plan.", resultado,
    intentos: 1, reparaciones: 0, trabajoIniciadoEn: AHORA, trabajoVenceEn: new Date(AHORA.getTime() + 600_000), actualizadoEn: AHORA, creadoEn: AHORA,
    borradoEn: null, tipoId: "tipo1", area: null, creadoPor: "u1", orden: 1, padreId: null,
    tablero: { workspaceId: "ws1", nombre: "Empresa Magilus" },
    ...extra,
  };
  historial.length = 0;
  filasDeIntento = 0;
  escrituras = 0;
}
const preguntar = (cuerpo: Record<string, unknown>) => servicio.accionDelTrabajador(contexto, "t1", "preguntar", cuerpo, AHORA);
const PREGUNTA = { pregunta: "¿El descuento aplica a mayoristas?", categoria: "politica" };

/* ------------------------------------------------------------------ 2: «esperando respuesta» no cuenta intento */

test("preguntar desde PLANEANDO: queda en APROBADO, sin candado, sin error, y el intento y las reparaciones no suben", async () => {
  tarjeta("PLANEANDO", null);
  const salida = await preguntar(PREGUNTA);
  assert.equal(salida.estado, "APROBADO");
  assert.equal(fila.estado, "APROBADO");
  assert.equal(fila.trabajoVenceEn, null);
  assert.equal(fila.intentos, 0, "el contador que subió al tomarla vuelve a bajar");
  assert.equal(fila.reparaciones, 0);
  assert.equal(filasDeIntento, 0, "no deja fila de intento");
  assert.ok(!("error" in fila.resultado));
  const previa = json(fila.resultado.preguntaPrevia);
  assert.equal(previa.pregunta, PREGUNTA.pregunta);
  assert.equal(previa.categoria, "politica");
  assert.equal(previa.ronda, 1);
  assert.equal(previa.cuando, AHORA.toISOString());
  assert.equal(previa.respondidaEn, undefined);
  assert.equal(json(fila.resultado.preguntasPrevias).length, 1);
  assert.equal(historial.length, 1);
  assert.equal(historial[0].despues.nota, `Esperando respuesta: ${PREGUNTA.pregunta}`);
});

test("preguntar (8-dic-2026): la pregunta se guarda completa hasta 2000 letras, en el resultado y en la nota del historial", async () => {
  const larga = `¿Se devuelve el abono? ${"Una duda larga que no se puede cortar. ".repeat(30)}FIN`;
  assert.ok(larga.length > 500 && larga.length < 2000);
  tarjeta("PLANEANDO", null);
  await preguntar({ pregunta: larga, categoria: "politica" });
  const completa = larga.replace(/\s+/g, " ").trim();
  assert.equal(json(fila.resultado.preguntaPrevia).pregunta, completa);
  assert.equal(json(fila.resultado.preguntasPrevias)[0].pregunta, completa);
  assert.equal(historial[0].despues.nota, `Esperando respuesta: ${completa}`);
  tarjeta("PLANEANDO", null);
  await preguntar({ pregunta: "x".repeat(2500), categoria: "plata" });
  assert.equal(json(fila.resultado.preguntaPrevia).pregunta.length, reglas.TOPE_DE_LETRAS_DE_LA_PREGUNTA_PREVIA);
  assert.equal(reglas.TOPE_DE_LETRAS_DE_LA_PREGUNTA_PREVIA, 2000);
});

test("preguntar quita un error viejo del resultado y no baja el intento de 0 a -1", async () => {
  tarjeta("PLANEANDO", { error: { motivo: "viejo", en: "PLANEANDO" } }, { intentos: 0 });
  await preguntar(PREGUNTA);
  assert.ok(!("error" in fila.resultado));
  assert.equal(fila.intentos, 0);
});

test("preguntar: 400 sin pregunta o con una categoría que no es plata, politica, caso_raro ni clienta", async () => {
  for (const cuerpo of [{}, { categoria: "plata" }, { pregunta: "   ", categoria: "plata" }, { pregunta: "¿Sí?" }, { pregunta: "¿Sí?", categoria: "otra" }, { pregunta: "¿Sí?", categoria: 5 }]) {
    tarjeta("PLANEANDO", null);
    await assert.rejects(() => preguntar(cuerpo), (e: any) => e.status === 400, JSON.stringify(cuerpo));
    assert.equal(escrituras, 0);
  }
  for (const categoria of ["plata", "politica", "caso_raro", "clienta"]) {
    tarjeta("PLANEANDO", null);
    assert.equal((await preguntar({ pregunta: "¿Sí?", categoria })).estado, "APROBADO", categoria);
  }
});

test("preguntar solo vale desde PLANEANDO (409 en los demás estados)", async () => {
  for (const estado of ["APROBADO", "PLAN_APROBADO", "EN_CURSO", "SUBIENDO", "ERROR", "PLAN_LISTO", "POR_REVISAR", "HECHO"]) {
    tarjeta(estado, null);
    await assert.rejects(() => preguntar(PREGUNTA), (e: any) => e.status === 409, estado);
    assert.equal(escrituras, 0);
  }
});

/* ------------------------------------------------------------------ 3: no sale en candidatas ni en /tomar */

test("las reglas: esperaPreguntaPrevia, esperaRespuestaDelDueno, preguntaDeLaTarjeta y estadoTrasResponder", () => {
  const sinResponder = { preguntaPrevia: { ...PREGUNTA, ronda: 1, cuando: hace(5) } };
  const respondida = { preguntaPrevia: { ...PREGUNTA, ronda: 1, cuando: hace(5), respondidaEn: hace(1) } };
  assert.equal(reglas.esperaPreguntaPrevia({ estado: "APROBADO", resultado: sinResponder }), true);
  assert.equal(reglas.esperaPreguntaPrevia({ estado: "APROBADO", resultado: respondida }), false);
  assert.equal(reglas.esperaPreguntaPrevia({ estado: "APROBADO", resultado: null }), false);
  assert.equal(reglas.esperaPreguntaPrevia({ estado: "PLANEANDO", resultado: sinResponder }), false);
  assert.equal(reglas.esperaRespuestaDelDueno({ estado: "APROBADO", resultado: sinResponder }), true);
  assert.equal(reglas.esperaRespuestaDelDueno({ estado: "APROBADO", resultado: respondida }), false);
  assert.equal(reglas.preguntaDeLaTarjeta({ estado: "APROBADO", resultado: sinResponder }), PREGUNTA.pregunta);
  assert.equal(reglas.estadoTrasResponder({ estado: "APROBADO", resultado: sinResponder }), "APROBADO");
  assert.ok(reglas.ACCIONES_DEL_TRABAJADOR.includes("preguntar"));
});

test("las consultas de candidatas y de tomar (también las de un Área) saltan las tarjetas con pregunta previa sin respuesta", () => {
  const condicion = `c."resultado" -> 'preguntaPrevia' ->> 'respondidaEn' IS NULL`;
  for (const nombre of ["SQL_CANDIDATAS", "SQL_CANDIDATAS_EN_AREA", "SQL_TOMAR_UNA", "SQL_TOMAR_UNA_EN_AREA"]) {
    const texto: string = sql[nombre];
    assert.ok(texto.includes(`NOT (c."estado" = 'APROBADO'`), `${nombre} lleva el NOT de la pregunta previa`);
    assert.ok(texto.includes(condicion), `${nombre} mira respondidaEn`);
    assert.ok(texto.includes(`'preguntaPrevia' ->> 'pregunta'`), `${nombre} mira la pregunta`);
  }
});

/* ------------------------------------------------------------------ 4: responder la devuelve a APROBADO */

test("responder desde APROBADO con pregunta previa: guarda la respuesta, marca respondidaEn y no suma reparación", async () => {
  tarjeta("PLANEANDO", null);
  await preguntar(PREGUNTA);
  const antes = fila.reparaciones;
  const salida = await servicio.accionDelTrabajador(contexto, "t1", "responder", { texto: "Sí, también a mayoristas", quien: "Alexander" }, new Date(AHORA.getTime() + 600_000));
  assert.equal(salida.estado, "APROBADO");
  assert.equal(fila.estado, "APROBADO");
  assert.equal(fila.reparaciones, antes, "no suma reparación");
  assert.equal(fila.resultado.respuestaDelDueno.texto, "Sí, también a mayoristas");
  assert.equal(fila.resultado.respuestaDelDueno.pregunta, PREGUNTA.pregunta);
  assert.equal(fila.resultado.preguntaPrevia.respondidaEn, new Date(AHORA.getTime() + 600_000).toISOString());
  assert.equal(json(fila.resultado.preguntasPrevias).length, 1);
  assert.ok(json(fila.resultado.preguntasPrevias)[0].respondidaEn);
  assert.equal(reglas.esperaPreguntaPrevia({ estado: fila.estado, resultado: fila.resultado }), false, "ya no espera: se puede tomar otra vez");
});

test("responder guarda el texto en `respuesta` de la ronda contestada, sin borrar respuestaDelDueno ni las rondas anteriores", async () => {
  const anterior = { ...PREGUNTA, ronda: 1, cuando: hace(60), respondidaEn: hace(50), respuesta: "Primera respuesta" };
  tarjeta("PLANEANDO", { preguntaPrevia: anterior, preguntasPrevias: [anterior] });
  await preguntar({ pregunta: "¿Y a minoristas?", categoria: "plata" });
  await servicio.accionDelTrabajador(contexto, "t1", "responder", { texto: "No, solo mayoristas", quien: "Alexander" }, new Date(AHORA.getTime() + 600_000));
  const rondas = json(fila.resultado.preguntasPrevias);
  assert.equal(rondas.length, 2);
  assert.equal(rondas[0].respuesta, "Primera respuesta", "la ronda vieja no se toca");
  assert.equal(rondas[1].ronda, 2);
  assert.equal(rondas[1].respuesta, "No, solo mayoristas");
  assert.equal(fila.resultado.preguntaPrevia.respuesta, "No, solo mayoristas");
  assert.equal(fila.resultado.respuestaDelDueno.texto, "No, solo mayoristas", "lo de la última respuesta sigue igual");
});

/* ------------------------------------------------------------------ sigueCon: una duda que no frena la tarjeta */

const SIGUE = { ...PREGUNTA, sigueCon: "Sigo con el mismo precio para todos" };

test("preguntar con sigueCon: la tarjeta sigue en PLANEANDO, sin tocar intentos, candado ni filas de intento", async () => {
  tarjeta("PLANEANDO", null);
  const salida = await preguntar(SIGUE);
  assert.equal(salida.estado, "PLANEANDO");
  assert.equal(fila.estado, "PLANEANDO");
  assert.equal(fila.intentos, 1, "no baja el contador de intentos");
  assert.ok(fila.trabajoVenceEn, "el candado sigue");
  assert.equal(filasDeIntento, 0);
  assert.equal(fila.resultado.preguntaPrevia, undefined, "no es una pregunta previa");
  assert.equal(fila.resultado.preguntasPrevias, undefined, "no cuenta para el tope de rondas");
  const duda = json(fila.resultado.dudasQueSiguen);
  assert.equal(duda.length, 1);
  assert.equal(duda[0].pregunta, PREGUNTA.pregunta);
  assert.equal(duda[0].sigueCon, SIGUE.sigueCon);
  assert.equal(duda[0].cuando, AHORA.toISOString());
  assert.equal(duda[0].respondida, false);
  assert.equal(reglas.rondasPrevias(fila.resultado), 0);
  assert.equal(reglas.esperaRespuestaDelDueno({ estado: "PLANEANDO", resultado: fila.resultado }), false, "no cuenta como esperando respuesta");
  assert.equal(reglas.esperaPreguntaPrevia({ estado: "APROBADO", resultado: fila.resultado }), false);
});

test("preguntar con sigueCon no cuenta para el tope: tras 3 rondas normales todavía se puede dejar una duda que sigue", async () => {
  const rondas = [1, 2, 3].map((ronda) => ({ ...PREGUNTA, ronda, cuando: hace(100 - ronda), respondidaEn: hace(50 - ronda) }));
  tarjeta("PLANEANDO", { preguntaPrevia: rondas[2], preguntasPrevias: rondas });
  await assert.rejects(() => preguntar(PREGUNTA), (e: any) => e.status === 409);
  const salida = await preguntar(SIGUE);
  assert.equal(salida.estado, "PLANEANDO");
  assert.equal(json(fila.resultado.preguntasPrevias).length, 3);
});

test("preguntar con sigueCon: 400 si no es un texto; vacío o ausente es el /preguntar de siempre", async () => {
  tarjeta("PLANEANDO", null);
  await assert.rejects(() => preguntar({ ...PREGUNTA, sigueCon: 5 }), (e: any) => e.status === 400);
  assert.equal(escrituras, 0);
  assert.equal((await preguntar({ ...PREGUNTA, sigueCon: "   " })).estado, "APROBADO");
  tarjeta("PLANEANDO", null);
  assert.equal((await preguntar({ ...PREGUNTA, sigueCon: null })).estado, "APROBADO");
});

test("/candidatas y /tomar no saltan una tarjeta con una duda que sigue (solo saltan la pregunta previa)", () => {
  for (const nombre of ["SQL_CANDIDATAS", "SQL_CANDIDATAS_EN_AREA", "SQL_TOMAR_UNA", "SQL_TOMAR_UNA_EN_AREA"]) {
    assert.ok(!String(sql[nombre]).includes("dudasQueSiguen"), `${nombre} no mira dudasQueSiguen`);
  }
  const conDuda = { dudasQueSiguen: [{ pregunta: "¿?", sigueCon: "algo", cuando: hace(5), respondida: false }] };
  assert.equal(reglas.esperaPreguntaPrevia({ estado: "APROBADO", resultado: conDuda }), false);
  assert.equal(reglas.esperaRespuestaDelDueno({ estado: "APROBADO", resultado: conDuda }), false);
  assert.equal(reglas.tieneDudaQueSigue(conDuda), true);
});

test("responder una duda que sigue: se puede en cualquier estado (hasta PLANEANDO) y no mueve la tarjeta", async () => {
  tarjeta("PLANEANDO", null);
  await preguntar(SIGUE);
  const salida = await servicio.accionDelTrabajador(contexto, "t1", "responder", { texto: "Sí, pero con 10 % menos", quien: "Alexander" }, new Date(AHORA.getTime() + 600_000));
  assert.equal(salida.estado, "PLANEANDO");
  assert.equal(fila.estado, "PLANEANDO");
  assert.ok(fila.trabajoVenceEn, "el candado no se toca");
  assert.equal(fila.resultado.respuestaDelDueno.texto, "Sí, pero con 10 % menos");
  assert.equal(json(fila.resultado.dudasQueSiguen)[0].respondida, true);
  // Sin duda abierta, responder vuelve a dar 409.
  await assert.rejects(() => servicio.accionDelTrabajador(contexto, "t1", "responder", { texto: "otra vez" }, AHORA), (e: any) => e.status === 409);
});

test("el plan guardado conserva la respuesta del dueño y las dudas que siguen", async () => {
  tarjeta("PLANEANDO", null);
  await preguntar(SIGUE);
  await servicio.accionDelTrabajador(contexto, "t1", "responder", { texto: "Sí", quien: "Alexander" }, new Date(AHORA.getTime() + 600_000));
  await servicio.accionDelTrabajador(contexto, "t1", "plan", { plan: "RIESGO: BAJO\nUn plan corto." }, new Date(AHORA.getTime() + 700_000));
  assert.equal(fila.resultado.respuestaDelDueno.texto, "Sí");
  assert.equal(json(fila.resultado.dudasQueSiguen).length, 1);
});

/* ------------------------------------------------------------------ decision-faltante */

const decisionFaltante = (cuerpo: Record<string, unknown>) => servicio.accionDelTrabajador(contexto, "t1", "decision-faltante", cuerpo, AHORA);
const FALTANTE = { categoria: "plata", falto: "el precio del envío", asumio: "que va incluido" };

test("decision-faltante: 400 con otra categoría o sin falto / asumio, sin escribir nada", async () => {
  for (const cuerpo of [{}, { ...FALTANTE, categoria: "otra" }, { ...FALTANTE, categoria: 5 }, { ...FALTANTE, falto: "  " }, { ...FALTANTE, asumio: "" }, { categoria: "plata", falto: "x" }]) {
    tarjeta("PLANEANDO", null);
    await assert.rejects(() => decisionFaltante(cuerpo), (e: any) => e.status === 400, JSON.stringify(cuerpo));
    assert.equal(escrituras, 0);
    assert.equal(filasDeIntento, 0);
    assert.equal(historial.length, 0);
  }
});

test("decision-faltante con categoría correcta: deja una fila decision_faltante que no cuenta, la línea del historial y no cambia el estado", async () => {
  tarjeta("PLANEANDO", null);
  const filas: any[] = [];
  falso.intentoTarjeta.create = async ({ data }: any) => void filas.push(data);
  const salida = await decisionFaltante(FALTANTE);
  assert.equal(salida.estado, "PLANEANDO");
  assert.equal(fila.estado, "PLANEANDO");
  assert.equal(escrituras, 0, "no toca la tarjeta");
  assert.equal(filas.length, 1);
  assert.equal(filas[0].categoria, "decision_faltante");
  assert.equal(filas[0].cuentaComoIntento, false);
  assert.equal(historial.length, 1);
  assert.equal(historial[0].despues.nota, "Decisión faltante (plata): faltaba el precio del envío; asumió que va incluido");
  assert.equal(reglas.cuentaComoIntentoReal(filas[0]), false);
  assert.equal(reglas.intentosReales([filas[0], filas[0], filas[0]]), 0, "no cuenta para el tope de 2 intentos");
  assert.equal(reglas.esperasSeguidas(filas), 0, "tampoco cuenta como espera seguida");
  falso.intentoTarjeta.create = async () => void (filasDeIntento += 1);
});

test("responder desde APROBADO sin pregunta previa sigue dando 409", async () => {
  tarjeta("APROBADO", null);
  await assert.rejects(() => servicio.accionDelTrabajador(contexto, "t1", "responder", { texto: "Sí" }, AHORA), (e: any) => e.status === 409);
});

test("responder desde ERROR sigue sumando la reparación como antes", async () => {
  tarjeta("ERROR", { error: { motivo: "x", en: "PLANEANDO" } });
  await servicio.accionDelTrabajador(contexto, "t1", "responder", { texto: "Sí" }, AHORA);
  assert.equal(fila.reparaciones, 3);
});

test("el plan y el resultado conservan el historial de preguntas (si no, el tope volvería a cero)", async () => {
  const historialDePreguntas = { preguntaPrevia: { ...PREGUNTA, ronda: 2, cuando: hace(9), respondidaEn: hace(3) }, preguntasPrevias: [{ ...PREGUNTA, ronda: 1 }, { ...PREGUNTA, ronda: 2 }] };
  tarjeta("PLANEANDO", { ...historialDePreguntas, error: { motivo: "viejo", en: "PLANEANDO" } });
  await servicio.accionDelTrabajador(contexto, "t1", "plan", { plan: "RIESGO: ALTO — toca el trabajador\nMigración: no.\nUn plan nuevo." }, AHORA);
  assert.deepEqual(json(fila.resultado), json(historialDePreguntas));
  tarjeta("EN_CURSO", historialDePreguntas);
  await servicio.accionDelTrabajador(contexto, "t1", "resultado", { resumen: "Se construyó.", pruebas: "ok", paso: true, rama: "tablero/x", commit: "abc1234" }, AHORA);
  assert.deepEqual(json(fila.resultado.preguntasPrevias), json(historialDePreguntas.preguntasPrevias));
  assert.equal(reglas.rondasPrevias(fila.resultado), 2);
});

/* ------------------------------------------------------------------ 5: la 4.ª ronda da 409 */

test("la 4.ª ronda da 409; las 3 primeras pasan", async () => {
  assert.equal(reglas.TOPE_DE_RONDAS_PREVIAS, 3);
  tarjeta("PLANEANDO", null);
  for (let ronda = 1; ronda <= 3; ronda += 1) {
    assert.equal(reglas.rondasPrevias(fila.resultado), ronda - 1);
    await preguntar({ pregunta: `Pregunta ${ronda}`, categoria: "plata" });
    assert.equal(fila.resultado.preguntaPrevia.ronda, ronda);
    // El dueño responde y el Coordinador la toma otra vez.
    await servicio.accionDelTrabajador(contexto, "t1", "responder", { texto: "ok" }, AHORA);
    Object.assign(fila, { estado: "PLANEANDO", intentos: fila.intentos + 1, trabajoVenceEn: new Date(AHORA.getTime() + 600_000) });
  }
  assert.equal(reglas.rondasPrevias(fila.resultado), 3);
  const antes = escrituras;
  await assert.rejects(() => preguntar({ pregunta: "Pregunta 4", categoria: "plata" }), (e: any) => e.status === 409);
  assert.equal(escrituras, antes, "no escribió nada");
  assert.equal(fila.estado, "PLANEANDO");
});

/* ------------------------------------------------------------------ 6: la medición */

test("la medición de 7 días: tarjetas preguntadas, respuestas, esperando, mediana y máximo", () => {
  const r = (preguntas: any[]) => ({ preguntasPrevias: preguntas });
  const resultados = [
    r([{ ronda: 1, cuando: hace(100), respondidaEn: hace(90) }]), // 10 min, respondida
    r([{ ronda: 1, cuando: hace(60), respondidaEn: hace(30) }, { ronda: 2, cuando: hace(20) }]), // 30 min y 20 min sin responder
    r([{ ronda: 1, cuando: hace(8 * 24 * 60), respondidaEn: hace(8 * 24 * 60 - 5) }]), // fuera de los 7 días
    { error: { motivo: "x" } }, // sin preguntas
    null,
  ];
  const m = reglasEnVivo.medicionDePreguntasPrevias(resultados, AHORA);
  assert.equal(m.dias, 7);
  assert.equal(m.tarjetasPreguntadas, 2);
  assert.equal(m.preguntas, 3);
  assert.equal(m.respuestasLlegadas, 2);
  assert.equal(m.esperando, 1);
  assert.deepEqual(m.minutosEsperando, { mediana: 20, maximo: 30 });
  const vacia = reglasEnVivo.medicionDePreguntasPrevias([], AHORA);
  assert.deepEqual(vacia, reglasEnVivo.MEDICION_DE_PREGUNTAS_VACIA);
  assert.deepEqual(vacia.minutosEsperando, { mediana: null, maximo: null });
});

test("la medición: una pregunta sin respuesta cuenta hasta ahora y la mediana de dos esperas es el promedio", () => {
  const m = reglasEnVivo.medicionDePreguntasPrevias(
    [{ preguntaPrevia: { cuando: hace(45) } }, { preguntasPrevias: [{ cuando: hace(15), respondidaEn: hace(5) }] }],
    AHORA,
  );
  assert.equal(m.esperando, 1);
  assert.equal(m.respuestasLlegadas, 1);
  assert.deepEqual(m.minutosEsperando, { mediana: 28, maximo: 45 });
});

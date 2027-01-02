import assert from "node:assert/strict";
import { test } from "node:test";

import {
  aplicarCambio,
  bloqueDelPaso,
  ejemplosDeLaVariante,
  elegirVariante,
  erroresDeLasVariantes,
  leerVariantesCrudas,
  mismasVariantes,
  ordenDelPaso,
  resultadosPorPaso,
  VARIANTES_DE_FABRICA,
  type EnvioDelPaso,
} from "./variantes";
import { respondioATiempo } from "./respuesta-a-tiempo";

const AHORA = new Date("2026-12-30T15:00:00Z");
const T0 = new Date("2026-12-20T15:00:00Z");
const en = (min: number) => new Date(T0.getTime() + min * 60_000);

test("lo de fábrica: los cuatro pasos con A y B, válido y legible", () => {
  assert.deepEqual(Object.keys(VARIANTES_DE_FABRICA.pasos), ["15 min", "1 h", "3 d", "7 d"]);
  assert.deepEqual(erroresDeLasVariantes(VARIANTES_DE_FABRICA), []);
  for (const prueba of Object.values(VARIANTES_DE_FABRICA.pasos)) assert.ok(prueba.b);
  const leido = leerVariantesCrudas(JSON.parse(JSON.stringify(VARIANTES_DE_FABRICA)));
  assert.ok(leido && mismasVariantes(leido, VARIANTES_DE_FABRICA));
  assert.equal(leerVariantesCrudas({ pasos: { "1 h": { a: null } }, siguiente: 1 }), null);
});

test("el reparto es mitad y mitad y estable para el mismo chat", () => {
  const prueba = VARIANTES_DE_FABRICA.pasos["1 h"];
  let a = 0;
  for (let i = 0; i < 2000; i += 1) if (elegirVariante(prueba, `chat-${i}`)?.letra === "A") a += 1;
  assert.ok(a > 900 && a < 1100, `A salió ${a} de 2000`);
  assert.equal(elegirVariante(prueba, "chat-7")?.letra, elegirVariante(prueba, "chat-7")?.letra);
  // Sin B, siempre la A; sin prueba para el paso, ninguna (sale sin guía).
  assert.equal(elegirVariante({ a: prueba.a, b: null }, "chat-1")?.letra, "A");
  assert.equal(elegirVariante(undefined, "chat-1"), null);
});

test("cambiar un texto le da id nuevo; declarar ganadora la deja como A sin B; cargar retadora", () => {
  const ahora = new Date("2026-12-22T20:00:00Z");
  const cambiado = aplicarCambio(VARIANTES_DE_FABRICA, { accion: "cambiar", paso: "1 h", letra: "B", texto: "Otra retadora" }, ahora);
  assert.equal(cambiado.pasos["1 h"].b?.id, "v9");
  assert.equal(cambiado.siguiente, 10);
  assert.equal(cambiado.pasos["1 h"].a.id, "v3"); // la A no cambia
  assert.equal(VARIANTES_DE_FABRICA.pasos["1 h"].b?.id, "v4"); // no toca el de entrada

  const gano = aplicarCambio(cambiado, { accion: "declarar_ganadora", paso: "1 h", letra: "B" }, ahora);
  assert.equal(gano.pasos["1 h"].a.id, "v9");
  assert.equal(gano.pasos["1 h"].b, null);
  assert.throws(() => aplicarCambio(gano, { accion: "declarar_ganadora", paso: "1 h", letra: "A" }, ahora), /no tiene variante B/);

  const retadora = aplicarCambio(gano, { accion: "cambiar", paso: "1 h", letra: "B", texto: "La nueva retadora" }, ahora);
  assert.equal(retadora.pasos["1 h"].b?.texto, "La nueva retadora");
  assert.equal(aplicarCambio(retadora, { accion: "quitar_b", paso: "1 h" }, ahora).pasos["1 h"].b, null);

  assert.throws(() => aplicarCambio(VARIANTES_DE_FABRICA, { accion: "cambiar", paso: "1 h", letra: "A", texto: "  " }, ahora), /vacío/);
  assert.throws(
    () => aplicarCambio(VARIANTES_DE_FABRICA, { accion: "cambiar", paso: "1 h", letra: "A", texto: VARIANTES_DE_FABRICA.pasos["1 h"].a.texto }, ahora),
    /ya dice eso/,
  );
  assert.throws(() => aplicarCambio(VARIANTES_DE_FABRICA, { accion: "quitar_b", paso: "2 d" }, ahora), /No hay variantes/);
});

test("la guía del paso va en el pedido a la IA", () => {
  const bloque = bloqueDelPaso("3 d", "Pídele la decisión.");
  assert.match(bloque ?? "", /PASO DE ESTE SEGUIMIENTO: 3 d/);
  assert.match(bloque ?? "", /Pídele la decisión\./);
  assert.equal(bloqueDelPaso("3 d", "  "), null);
});

test("respondió a tiempo: en 24 h y antes del siguiente seguimiento", () => {
  assert.equal(respondioATiempo({ creadoEn: en(0), respondioEn: en(30) }, null), true);
  assert.equal(respondioATiempo({ creadoEn: en(0), respondioEn: en(25 * 60) }, null), false);
  assert.equal(respondioATiempo({ creadoEn: en(0), respondioEn: en(90) }, en(60)), false); // respondió al de 1 h, no al de 15 min
  assert.equal(respondioATiempo({ creadoEn: en(0), respondioEn: null }, null), false);
});

function envio(n: number, extra: Partial<EnvioDelPaso>): EnvioDelPaso {
  return {
    id: `f${n}`,
    conversationId: `chat-${n}`,
    paso: "1 h",
    variante: "A",
    varianteId: "v3",
    estado: "ENVIADO",
    creadoEn: en(0),
    respondioEn: null,
    compro: false,
    ...extra,
  };
}

test("resultados: % solo con 30 envíos por variante, quién va ganando y los que esperan 24 h", () => {
  const envios: EnvioDelPaso[] = [];
  // A: 40 envíos, 12 respondieron, 2 compraron. B: 30 envíos, 6 respondieron.
  for (let i = 0; i < 40; i += 1) envios.push(envio(i, { respondioEn: i < 12 ? en(20) : null, compro: i < 2 }));
  for (let i = 40; i < 70; i += 1) envios.push(envio(i, { variante: "B", varianteId: "v4", respondioEn: i < 46 ? en(20) : null }));
  // Uno de hace una hora sin respuesta: todavía no cuenta. Uno bloqueado: no cuenta.
  envios.push(envio(80, { creadoEn: new Date(AHORA.getTime() - 3_600_000) }));
  envios.push(envio(81, { estado: "BLOQUEADO" }));

  const resultados = resultadosPorPaso(envios, VARIANTES_DE_FABRICA, AHORA);
  assert.deepEqual(
    resultados.map((r) => r.paso),
    ["15 min", "1 h", "3 d", "7 d"],
  );
  const hora = resultados.find((r) => r.paso === "1 h");
  assert.ok(hora);
  const [a, b] = hora.variantes;
  assert.equal(a.letra, "A");
  assert.equal(a.envios, 40);
  assert.equal(a.esperando, 1);
  assert.equal(a.porcentajeDeRespuesta, 30);
  assert.equal(a.porcentajeDeVenta, 5);
  assert.equal(b.porcentajeDeRespuesta, 20);
  assert.equal(hora.sePuedeComparar, true);
  assert.equal(hora.vaGanando, "A");

  const quince = resultados.find((r) => r.paso === "15 min");
  assert.equal(quince?.sePuedeComparar, false);
  assert.equal(quince?.variantes[0].faltanDatos, "faltan datos (0 de 30 envíos)");
});

test("una variante que ya se cambió sigue en los resultados, como no activa", () => {
  const resultados = resultadosPorPaso([envio(1, { varianteId: "v-vieja" })], VARIANTES_DE_FABRICA, AHORA);
  const vieja = resultados.find((r) => r.paso === "1 h")?.variantes.find((v) => v.varianteId === "v-vieja");
  assert.equal(vieja?.activa, false);
  assert.equal(vieja?.texto, null);
  assert.equal(vieja?.envios, 1);
});

test("orden de los pasos por duración", () => {
  assert.deepEqual(["7 d", "1 h", "15 min", "3 d"].sort((a, b) => ordenDelPaso(a) - ordenDelPaso(b)), ["15 min", "1 h", "3 d", "7 d"]);
});

test("ejemplos: los más nuevos que respondieron y los que no (sin los que todavía esperan sus 24 h)", () => {
  const envios: EnvioDelPaso[] = [];
  for (let i = 0; i < 8; i += 1) envios.push(envio(i, { creadoEn: en(i), respondioEn: en(i + 10) }));
  for (let i = 8; i < 16; i += 1) envios.push(envio(i, { creadoEn: en(i) }));
  envios.push(envio(20, { creadoEn: new Date(AHORA.getTime() - 60_000) })); // todavía esperando
  const { respondieron, noRespondieron } = ejemplosDeLaVariante(envios, "1 h", "v3", AHORA);
  assert.equal(respondieron.length, 5);
  assert.equal(respondieron[0].id, "f7"); // el más nuevo primero
  assert.equal(noRespondieron.length, 5);
  assert.ok(!noRespondieron.some((e) => e.id === "f20"));
});

test("las variantes de fábrica no traen apelativos ni suponen local o espacio (22-dic-2026)", () => {
  for (const [paso, prueba] of Object.entries(VARIANTES_DE_FABRICA.pasos)) {
    for (const v of [prueba.a, prueba.b]) {
      if (!v) continue;
      assert.doesNotMatch(v.texto, /\b(reina|amiga|amigo)\b/i, `${paso} ${v.id}`);
      assert.doesNotMatch(v.texto, /me (contaste|comentaste|dijiste)|arrancas tu espacio/i, `${paso} ${v.id}`);
    }
  }
});

test("resultados: solo cuentan los envíos con 24 h cumplidas, respondidos o no", () => {
  const ahora = new Date("2026-12-22T15:00:00Z");
  const hace = (h: number) => new Date(ahora.getTime() - h * 3_600_000);
  const envio = (id: string, conversationId: string, creadoEn: Date, respondioEn: Date | null) => ({
    id,
    conversationId,
    paso: "15 min",
    variante: "A",
    varianteId: "v1",
    estado: "ENVIADO",
    creadoEn,
    respondioEn,
    compro: false,
  });
  const envios = [
    envio("1", "c1", hace(30), null),
    envio("2", "c2", hace(30), hace(29)),
    // Menos de 24 h: no cuentan, aunque uno ya haya respondido.
    envio("3", "c3", hace(2), hace(1)),
    envio("4", "c4", hace(2), null),
  ];
  const [paso] = resultadosPorPaso(envios as never, VARIANTES_DE_FABRICA, ahora);
  const a = paso.variantes.find((v) => v.varianteId === "v1");
  assert.equal(a?.envios, 2);
  assert.equal(a?.respondieron, 1);
  assert.equal(a?.esperando, 2);
});

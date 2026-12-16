import assert from "node:assert/strict";
import { test } from "node:test";

import {
  FLUJOS_INICIALES,
  FLUJOS_MAXIMOS_POR_ETAPA,
  bloqueDeFlujos,
  erroresDeLosFlujos,
  flujosPosibles,
  leerFlujosCrudos,
  mismosFlujos,
  normalizarFlujos,
  separarMarcaDeFlujo,
  tasasPorFormato,
  textoDeLosFlujos,
  type FlujoDelCrm,
} from "./flujos";
import { armarPedidoDelAgente } from "./pedido-del-agente";
import { guardadoInicial, nuevaVersionDelAjuste, valorDeLaVersion } from "./ajustes-versionados";

const CRM: FlujoDelCrm[] = [
  { id: "evolution:l1:a", nombre: "Foto de combo de camilla" },
  { id: "evolution:l1:b", nombre: "Video combo armado" },
  { id: "evolution:l1:c", nombre: "Colores" },
  { id: "evolution:l1:d", nombre: "Medio de pago" },
  { id: "evolution:l1:e", nombre: "Catálogo de lavacabezas" },
];

test("los valores iniciales son los que pidió Alexander, por etapa", () => {
  assert.deepEqual(FLUJOS_INICIALES[1].map((f) => f.nombre), ["Foto de combo de camilla"]);
  assert.deepEqual(FLUJOS_INICIALES[2].map((f) => f.nombre), ["Video combo armado"]);
  assert.deepEqual(FLUJOS_INICIALES[3].map((f) => f.nombre), ["Colores", "Medio de pago"]);
  assert.deepEqual(erroresDeLosFlujos(FLUJOS_INICIALES), []);
});

test("elección del flujo por etapa: solo salen los conectados a la etapa del chat", () => {
  const nombres = (etapa: 1 | 2 | 3) => flujosPosibles({ etapa, conectados: FLUJOS_INICIALES, disponibles: CRM, yaEnviados: [] }).map((f) => f.nombre);
  assert.deepEqual(nombres(1), ["Foto de combo de camilla"]);
  assert.deepEqual(nombres(2), ["Video combo armado"]);
  assert.deepEqual(nombres(3), ["Colores", "Medio de pago"]);
});

test("un flujo conectado que no existe en el CRM no es candidato (sale texto)", () => {
  const sinVideo = CRM.filter((f) => f.nombre !== "Video combo armado");
  assert.deepEqual(flujosPosibles({ etapa: 2, conectados: FLUJOS_INICIALES, disponibles: sinVideo, yaEnviados: [] }), []);
});

test("el nombre se compara sin tildes ni mayúsculas, y el id manda si lo trae", () => {
  const conectados = normalizarFlujos({ 1: [{ nombre: "COLORES", id: null }], 2: [{ nombre: "otro nombre", id: "evolution:l1:d" }], 3: [] });
  assert.deepEqual(flujosPosibles({ etapa: 1, conectados, disponibles: CRM, yaEnviados: [] }).map((f) => f.id), ["evolution:l1:c"]);
  assert.deepEqual(flujosPosibles({ etapa: 2, conectados, disponibles: CRM, yaEnviados: [] }).map((f) => f.nombre), ["Medio de pago"]);
});

test("no repetir el flujo en el mismo chat: ni el que mandó el agente (nombre) ni el que mandó una asesora (id)", () => {
  const base = { etapa: 3 as const, conectados: FLUJOS_INICIALES, disponibles: CRM };
  assert.deepEqual(flujosPosibles({ ...base, yaEnviados: ["Colores"] }).map((f) => f.nombre), ["Medio de pago"]);
  assert.deepEqual(flujosPosibles({ ...base, yaEnviados: ["evolution:l1:d"] }).map((f) => f.nombre), ["Colores"]);
  assert.deepEqual(flujosPosibles({ ...base, yaEnviados: ["colores", "evolution:l1:d"] }), []);
});

test("una marca válida elige el flujo y deja la pregunta corta", () => {
  const posibles = flujosPosibles({ etapa: 3, conectados: FLUJOS_INICIALES, disponibles: CRM, yaEnviados: [] });
  const con = separarMarcaDeFlujo("[FLUJO: colores] ¿Cuál te gusta más?", posibles);
  assert.equal(con.flujo?.nombre, "Colores");
  assert.equal(con.texto, "¿Cuál te gusta más?");
  const solo = separarMarcaDeFlujo("[FLUJO: Medio de pago]", posibles);
  assert.equal(solo.flujo?.nombre, "Medio de pago");
  assert.equal(solo.texto, "");
});

test("producto distinto → texto: sin marca, o con un flujo que no está en la lista, no sale flujo", () => {
  const posibles = flujosPosibles({ etapa: 3, conectados: FLUJOS_INICIALES, disponibles: CRM, yaEnviados: [] });
  assert.equal(separarMarcaDeFlujo("Hola Ana, ¿sigues con la camilla?", posibles).flujo, null);
  // El flujo de lavacabezas no está conectado a la etapa: aunque la IA lo nombre, se ignora y queda el texto.
  const inventado = separarMarcaDeFlujo("[FLUJO: Catálogo de lavacabezas] ¿Te interesa?", posibles);
  assert.equal(inventado.flujo, null);
  assert.equal(inventado.texto, "¿Te interesa?");
  // Uno ya enviado tampoco está en la lista de posibles.
  const yaMandado = flujosPosibles({ etapa: 3, conectados: FLUJOS_INICIALES, disponibles: CRM, yaEnviados: ["Colores"] });
  assert.equal(separarMarcaDeFlujo("[FLUJO: Colores]", yaMandado).flujo, null);
});

test("el pedido a la IA lista solo los posibles y le dice que mande texto si no encaja con el producto", () => {
  const posibles = flujosPosibles({ etapa: 1, conectados: FLUJOS_INICIALES, disponibles: CRM, yaEnviados: [] });
  const bloque = bloqueDeFlujos(posibles, "Camilla");
  assert.ok(bloque?.includes("- Foto de combo de camilla"));
  assert.ok(!bloque?.includes("Colores"));
  assert.ok(bloque?.includes("lavacabezas"));
  assert.ok(bloque?.includes("texto"));
  assert.equal(bloqueDeFlujos([], "Camilla"), null);

  const pedirCon = (flujos?: typeof posibles) =>
    armarPedidoDelAgente({
      lineas: [],
      producto: "Camilla",
      paso: 1,
      yaEnviados: [],
      datosDelLibro: null,
      soloMandoElAnuncio: false,
      etapa: 1,
      instruccionesDelAgente: "",
      puedeMandarFoto: false,
      flujos,
    });
  assert.ok(pedirCon(posibles).instrucciones.includes("[FLUJO: nombre exacto]"));
  const sinFlujos = pedirCon();
  assert.ok(!sinFlujos.instrucciones.includes("[FLUJO:"));
});

test("leer lo que llega de la pantalla o del MCP: forma rara = null, repetidos se quitan", () => {
  assert.equal(leerFlujosCrudos(null), null);
  assert.equal(leerFlujosCrudos({ 1: "Colores" }), null);
  assert.equal(leerFlujosCrudos({ 1: [42] }), null);
  const leido = leerFlujosCrudos({ 1: ["Colores", { nombre: "colores", id: null }, { nombre: "Medio de pago", id: "evolution:l1:d" }] });
  assert.deepEqual(leido?.[1].map((f) => f.nombre), ["Colores", "Medio de pago"]);
  assert.deepEqual(leido?.[2], []);
});

test("errores y comparación: tope por etapa y mismos flujos", () => {
  const demasiados = { 1: Array.from({ length: FLUJOS_MAXIMOS_POR_ETAPA + 1 }, (_, i) => ({ nombre: `F${i}`, id: null })), 2: [], 3: [] };
  assert.equal(erroresDeLosFlujos(demasiados).length, 1);
  assert.ok(mismosFlujos(FLUJOS_INICIALES, normalizarFlujos(FLUJOS_INICIALES)));
  assert.ok(!mismosFlujos(FLUJOS_INICIALES, { ...FLUJOS_INICIALES, 3: [{ nombre: "Colores", id: null }] }));
  assert.equal(textoDeLosFlujos(FLUJOS_INICIALES), "Etapa 1: Foto de combo de camilla · Etapa 2: Video combo armado · Etapa 3: Colores, Medio de pago");
});

test("con versión e historial: cambiar sube la versión y volver a la 0 devuelve lo de fábrica", () => {
  const cero = guardadoInicial(FLUJOS_INICIALES);
  const nuevos = { ...FLUJOS_INICIALES, 1: [] };
  const { guardado, historial } = nuevaVersionDelAjuste({ actual: cero, valorNuevo: nuevos, historial: [], quien: "Alex", resumen: "Quitar el de la etapa 1", ahora: new Date("2026-12-16T15:00:00Z") });
  assert.equal(guardado.version, 1);
  assert.deepEqual(valorDeLaVersion({ actual: guardado, historial, inicial: FLUJOS_INICIALES, version: 0 }), FLUJOS_INICIALES);
});

test("la medición compara los toques con flujo contra los de solo texto", () => {
  const si = new Date("2026-12-16T15:00:00Z");
  const tasas = tasasPorFormato([
    { flujo: "Colores", respondioEn: si, compro: true },
    { flujo: "Colores", respondioEn: null, compro: false },
    { flujo: null, respondioEn: si, compro: false },
    { flujo: null, respondioEn: null, compro: false },
    { flujo: null, respondioEn: null, compro: false },
    { flujo: null, respondioEn: null, compro: false },
  ]);
  assert.deepEqual(tasas, [
    { formato: "Flujo", enviados: 2, respondieron: 1, porcentajeQueRespondio: 50, ventas: 1 },
    { formato: "Texto", enviados: 4, respondieron: 1, porcentajeQueRespondio: 25, ventas: 0 },
  ]);
  assert.equal(tasasPorFormato([])[0].porcentajeQueRespondio, 0);
});

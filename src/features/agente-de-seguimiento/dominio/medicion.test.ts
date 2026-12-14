import assert from "node:assert/strict";
import { test } from "node:test";

import {
  armarResultados,
  armarSerie,
  contarPorResultado,
  fechasDelRango,
  porcentaje,
  rangoDe,
  resultadoDeLaClienta,
  tasasPorEtapa,
  type EnvioDeLaClienta,
} from "./medicion";

const dia = (d: number, h = 12) => new Date(Date.UTC(2026, 11, d, h));

function envio(parcial: Partial<EnvioDeLaClienta> & { conversationId: string }): EnvioDeLaClienta {
  return {
    toque: 1,
    etapa: "CALIFICADO",
    producto: "Bolso",
    texto: "Hola, ¿sigues interesada?",
    creadoEn: dia(10),
    respondioEn: null,
    compro: false,
    etapaActual: "CALIFICADO",
    cliente: "Ana",
    ...parcial,
  };
}

test("rango: por defecto Hoy y lo raro vuelve a Hoy", () => {
  assert.equal(rangoDe(undefined).clave, "hoy");
  assert.equal(rangoDe("xx").clave, "hoy");
  assert.equal(rangoDe("30").dias, 30);
  assert.equal(rangoDe(["90"]).dias, 90);
});

test("fechas del rango: termina en hoy y tiene un día por barra", () => {
  assert.deepEqual(fechasDelRango("2026-12-14", 1), ["2026-12-14"]);
  assert.deepEqual(fechasDelRango("2026-12-14", 3), ["2026-12-12", "2026-12-13", "2026-12-14"]);
  assert.equal(fechasDelRango("2026-12-14", 90).length, 90);
});

test("serie: cuenta para seguimiento y recuperados por día, con ceros", () => {
  const fechas = fechasDelRango("2026-12-14", 3);
  const serie = armarSerie(
    [
      { fecha: "2026-12-14", respondioEn: dia(14) },
      { fecha: "2026-12-14", respondioEn: null },
      { fecha: "2026-12-12", respondioEn: null },
      { fecha: "2026-11-01", respondioEn: dia(1) },
    ],
    fechas,
  );
  assert.deepEqual(serie.puntos.map((p) => [p.paraSeguimiento, p.recuperados]), [[1, 0], [0, 0], [2, 1]]);
  assert.equal(serie.paraSeguimiento, 3);
  assert.equal(serie.recuperados, 1);
});

test("resultado: vendido gana, luego recuperado, luego perdido sin contestar", () => {
  assert.equal(resultadoDeLaClienta({ respondio: true, compro: true, etapa: "GANADO" }), "VENDIDOS");
  assert.equal(resultadoDeLaClienta({ respondio: true, compro: false, etapa: "NEGOCIACION" }), "RECUPERADOS");
  assert.equal(resultadoDeLaClienta({ respondio: false, compro: false, etapa: "PERDIDO" }), "NO_RECUPERADOS");
  assert.equal(resultadoDeLaClienta({ respondio: false, compro: false, etapa: "CALIFICADO" }), "EN_CURSO");
});

test("resultados con datos de ejemplo: recuperadas, vendidas, perdidas y en curso", () => {
  const filas = armarResultados([
    envio({ conversationId: "a", cliente: "Ana", texto: "uno", creadoEn: dia(8) }),
    envio({ conversationId: "a", cliente: "Ana", texto: "dos", toque: 3, creadoEn: dia(10), respondioEn: dia(10, 15), etapaActual: "NEGOCIACION" }),
    envio({ conversationId: "b", cliente: "Bea", respondioEn: dia(11), compro: true, etapaActual: "GANADO" }),
    envio({ conversationId: "c", cliente: "Carla", toque: 7, etapaActual: "PERDIDO" }),
    envio({ conversationId: "d", cliente: "Dora" }),
  ]);
  const cuenta = contarPorResultado(filas);
  assert.deepEqual(cuenta, { RECUPERADOS: 1, VENDIDOS: 1, NO_RECUPERADOS: 1, EN_CURSO: 1 });
  const ana = filas.find((f) => f.conversationId === "a");
  assert.equal(ana?.seguimientos, 2);
  assert.equal(ana?.mensaje, "dos"); // el que la recuperó
  assert.equal(ana?.resultado, "RECUPERADOS");
});

test("resultados: sin contestar muestra el último mensaje enviado", () => {
  const [fila] = armarResultados([
    envio({ conversationId: "z", texto: "primero", creadoEn: dia(5) }),
    envio({ conversationId: "z", texto: "último", creadoEn: dia(9) }),
  ]);
  assert.equal(fila.mensaje, "último");
});

test("tasas por etapa: recuperación y venta sobre las clientas de la etapa", () => {
  const tasas = tasasPorEtapa([
    envio({ conversationId: "a", etapa: "CALIFICADO", respondioEn: dia(11) }),
    envio({ conversationId: "b", etapa: "CALIFICADO", respondioEn: dia(11), compro: true }),
    envio({ conversationId: "c", etapa: "CALIFICADO" }),
    envio({ conversationId: "d", etapa: "CALIFICADO" }),
    envio({ conversationId: "e", etapa: "PROPUESTA" }),
  ]);
  const calificado = tasas.find((t) => t.etapa === "CALIFICADO");
  assert.equal(calificado?.clientas, 4);
  assert.equal(calificado?.tasaRecuperacion, 50);
  assert.equal(calificado?.tasaVenta, 25);
  assert.equal(tasas.find((t) => t.etapa === "PROPUESTA")?.tasaRecuperacion, 0);
});

test("porcentaje: sin base da 0", () => {
  assert.equal(porcentaje(0, 0), 0);
  assert.equal(porcentaje(1, 3), 33);
});

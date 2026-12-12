import { test } from "node:test";
import assert from "node:assert/strict";

import type { JobTablero } from "./factory-status";
import {
  COLUMNAS_VISIBLES,
  agruparPorColumna,
  badgeDeColumna,
  avisoSinSenal,
  formatearCosto,
  formatearTiempo,
  hayTarjetasActivas,
  repoCorto,
  tiempoDeTarjeta,
} from "./factory-status-tablero";

function tarjeta(extra: Partial<JobTablero> = {}): JobTablero {
  return {
    id: "AlexMoreR/AgenteLite#1",
    repo: "AlexMoreR/AgenteLite",
    issue: 1,
    issueUrl: "https://github.com/AlexMoreR/AgenteLite/issues/1",
    pr: null,
    shortName: "algo",
    title: "Algo",
    column: "construccion",
    outcome: null,
    stage: "build",
    state: "active",
    rounds: [],
    risk: null,
    costUsd: null,
    startedAt: "2026-12-11T20:00:00Z",
    finishedAt: null,
    ...extra,
  };
}

test("agrupa en las 5 columnas visibles, en el orden pedido, aunque estén vacías", () => {
  const columnas = agruparPorColumna([]);
  assert.deepEqual(
    columnas.map((c) => c.titulo),
    ["Especificación", "Construcción", "Aprobación", "Necesita humano", "Terminado"],
  );
  assert.deepEqual(columnas.map((c) => c.id), [...COLUMNAS_VISIBLES]);
  assert.ok(columnas.every((c) => c.cantidad === 0 && c.tarjetas.length === 0));
});

test("Entrada suma a Especificación y Revisión a Construcción", () => {
  const columnas = agruparPorColumna([
    tarjeta({ id: "a#1", column: "entrada" }),
    tarjeta({ id: "a#5", column: "especificacion" }),
    tarjeta({ id: "a#2", column: "construccion" }),
    tarjeta({ id: "a#3", column: "construccion" }),
    tarjeta({ id: "a#6", column: "revision" }),
    tarjeta({ id: "a#4", column: "terminado", outcome: "merged", state: "done" }),
  ]);
  const conteo = Object.fromEntries(columnas.map((c) => [c.id, c.cantidad]));
  assert.deepEqual(conteo, {
    especificacion: 2,
    construccion: 3,
    aprobacion: 0,
    necesita_humano: 0,
    terminado: 1,
  });
  assert.ok(columnas[0].tarjetas.some((t) => t.id === "a#1"));
  assert.ok(columnas[1].tarjetas.some((t) => t.id === "a#6"));
});

test("badge de la tarjeta solo para Entrada y Revisión", () => {
  assert.equal(badgeDeColumna("entrada"), "Entrada");
  assert.equal(badgeDeColumna("revision"), "En revisión");
  assert.equal(badgeDeColumna("construccion"), null);
  assert.equal(badgeDeColumna("terminado"), null);
});

test("orden: lo más reciente arriba; en terminado, por finishedAt", () => {
  const columnas = agruparPorColumna([
    tarjeta({ id: "vieja", startedAt: "2026-12-11T10:00:00Z" }),
    tarjeta({ id: "nueva", startedAt: "2026-12-11T12:00:00Z" }),
    tarjeta({ id: "t1", column: "terminado", startedAt: "2026-12-11T01:00:00Z", finishedAt: "2026-12-11T09:00:00Z" }),
    tarjeta({ id: "t2", column: "terminado", startedAt: "2026-12-11T08:00:00Z", finishedAt: "2026-12-11T08:30:00Z" }),
    tarjeta({ id: "t3", column: "terminado", startedAt: null, finishedAt: null }),
  ]);
  assert.deepEqual(columnas[1].tarjetas.map((t) => t.id), ["nueva", "vieja"]);
  assert.deepEqual(columnas[4].tarjetas.map((t) => t.id), ["t1", "t2", "t3"]);
});

test("formato de tiempo corto", () => {
  assert.equal(formatearTiempo(5), "< 1 min");
  assert.equal(formatearTiempo(12 * 60), "12 min");
  assert.equal(formatearTiempo(59 * 60 + 59), "59 min");
  assert.equal(formatearTiempo(65 * 60), "1 h 05 min");
  assert.equal(formatearTiempo(23 * 3600 + 59 * 60), "23 h 59 min");
  assert.equal(formatearTiempo(51 * 3600), "2 d 3 h");
  assert.equal(formatearTiempo(-10), "< 1 min");
});

test("tiempo de la tarjeta: hasta ahora, o hasta finishedAt si ya terminó", () => {
  const inicio = Date.parse("2026-12-11T20:00:00Z");
  assert.equal(tiempoDeTarjeta(tarjeta(), inicio + 12 * 60_000), "12 min");
  assert.equal(
    tiempoDeTarjeta(tarjeta({ finishedAt: "2026-12-11T21:05:00Z" }), inicio + 99 * 3600_000),
    "1 h 05 min",
  );
  assert.equal(tiempoDeTarjeta(tarjeta({ startedAt: null }), inicio), null);
  assert.equal(tiempoDeTarjeta(tarjeta({ startedAt: "no-fecha" }), inicio), null);
});

test("formato de costo es-CO", () => {
  assert.equal(formatearCosto(1.69), "US$ 1,69");
  assert.equal(formatearCosto(0), "US$ 0,00");
  assert.equal(formatearCosto(1234.5), "US$ 1.234,50");
  assert.equal(formatearCosto(null), "—");
  assert.equal(formatearCosto(Number.NaN), "—");
});

test("repo corto, tarjetas activas y aviso de datos viejos", () => {
  assert.equal(repoCorto("AlexMoreR/AgenteLite"), "AgenteLite");
  assert.equal(repoCorto("Gestion"), "Gestion");
  assert.equal(hayTarjetasActivas([tarjeta({ state: "stopped" })]), false);
  assert.equal(hayTarjetasActivas([tarjeta({ state: "stopped" }), tarjeta()]), true);

  const t = Date.UTC(2026, 11, 11, 20, 0, 0);
  assert.equal(avisoSinSenal(t, true, t + 4 * 60_000), null);
  assert.equal(avisoSinSenal(t, true, t + 6 * 60_000), "Sin señal de la fábrica desde hace 6 min");
  assert.equal(avisoSinSenal(t, false, t + 20 * 60_000), null);
  assert.equal(avisoSinSenal(t, false, t + 26 * 60_000), "Sin señal de la fábrica desde hace 26 min");
});

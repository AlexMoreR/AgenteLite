import assert from "node:assert/strict";
import test from "node:test";

import { ordenarPorPrioridad } from "./prioridad";
import type { Etapa } from "./tiempos";

const chat = (id: string, etapaDelChat: Etapa | null, minutos: number) => ({ id, etapaDelChat, inicioDelSilencio: new Date(Date.UTC(2026, 11, 14, 15, minutos)) });

test("la cola va: bienvenida, cotización, conversó; y dentro de cada grupo la más reciente primero", () => {
  const ordenados = ordenarPorPrioridad([
    chat("conversó", 2, 50),
    chat("cotización", 3, 40),
    chat("bienvenida-vieja", 1, 10),
    chat("sin-etapa", null, 59),
    chat("bienvenida-nueva", 1, 30),
  ]);
  assert.deepEqual(
    ordenados.map((c) => c.id),
    ["bienvenida-nueva", "bienvenida-vieja", "cotización", "conversó", "sin-etapa"],
  );
});

test("no cambia la lista que recibe", () => {
  const lista = [chat("b", 2, 1), chat("a", 1, 2)];
  ordenarPorPrioridad(lista);
  assert.deepEqual(lista.map((c) => c.id), ["b", "a"]);
});

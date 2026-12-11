// Incidente 11-dic-2026 («Ajustar T-1259 a tu respuesta», bucle de 19 planes): la tabla ConexionTarjeta es UNIQUE (origenId, destinoId)
// sin mirar si es dependencia; con una flecha simple ya puesta, crear la de dependencia daba P2002 -> 500 «No se pudo completar.».
// Correr: npm run test:flecha-de-dependencia
import assert from "node:assert/strict";
import { test } from "node:test";
import { cargar } from "../../../../scripts/supervisor-cargar.mjs";

/* eslint-disable @typescript-eslint/no-explicit-any */
const reglas: any = cargar("src/features/tableros-inteligentes/services/reglas-trabajador.ts");

test("sin flecha entre las dos: se crea", () => {
  assert.deepEqual(reglas.accionDeFlechaDeDependencia([], "T1259", "AJUSTAR"), { accion: "crear" });
  // La flecha en sentido contrario no cuenta (el UNIQUE es por origen y destino).
  assert.equal(reglas.accionDeFlechaDeDependencia([{ id: "x", origenId: "AJUSTAR", destinoId: "T1259", esDependencia: false }], "T1259", "AJUSTAR").accion, "crear");
});

test("flecha simple ya puesta: se convierte en dependencia (no se crea otra, que daba P2002)", () => {
  const conexiones = [{ id: "c1", origenId: "T1259", destinoId: "AJUSTAR", esDependencia: false }];
  assert.deepEqual(reglas.accionDeFlechaDeDependencia(conexiones, "T1259", "AJUSTAR"), { accion: "convertir", id: "c1" });
});

test("ya es dependencia: no se toca", () => {
  const conexiones = [{ id: "c1", origenId: "T1259", destinoId: "AJUSTAR", esDependencia: true }];
  assert.equal(reglas.accionDeFlechaDeDependencia(conexiones, "T1259", "AJUSTAR").accion, "ya_es");
});

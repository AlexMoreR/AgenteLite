import assert from "node:assert/strict";
import { test } from "node:test";

import { aQuienVuelve, debeResolverElChat, reabreSiNoSale, resueltoPorElAgente } from "./resolver-el-chat";

const ahora = new Date("2026-12-14T15:00:00Z");
const horasAntes = (horas: number) => new Date(ahora.getTime() - horas * 3_600_000);
const base = {
  etapaDelChat: 1 as const,
  etapaCrm: "CALIFICADO",
  ventaPagada: false,
  ultimaAsesoraEn: null,
  estadoDelChat: "OPEN",
  resueltoPorElAgente: false,
  ahora,
};

test("tras el seguimiento se resuelve un chat abierto de etapa 1 o 2", () => {
  assert.deepEqual(debeResolverElChat(base), { resolver: true });
  assert.deepEqual(debeResolverElChat({ ...base, etapaDelChat: 2 }), { resolver: true });
  assert.deepEqual(debeResolverElChat({ ...base, etapaDelChat: null }), { resolver: true });
});

test("no se resuelve con cotización enviada (etapa 3), con venta ni con asesora en 24 h", () => {
  assert.deepEqual(debeResolverElChat({ ...base, etapaDelChat: 3 }), { resolver: false, motivo: "cotizacion_enviada" });
  assert.deepEqual(debeResolverElChat({ ...base, etapaCrm: "GANADO" }), { resolver: false, motivo: "venta" });
  assert.deepEqual(debeResolverElChat({ ...base, ventaPagada: true }), { resolver: false, motivo: "venta" });
  assert.deepEqual(debeResolverElChat({ ...base, ultimaAsesoraEn: horasAntes(23) }), { resolver: false, motivo: "asesora_24h" });
  assert.deepEqual(debeResolverElChat({ ...base, ultimaAsesoraEn: horasAntes(25) }), { resolver: true });
});

test("un chat que resolvió una persona no se toca; uno del agente sigue resuelto", () => {
  assert.deepEqual(debeResolverElChat({ ...base, estadoDelChat: "CLOSED" }), { resolver: false, motivo: "resuelto_a_mano" });
  assert.deepEqual(debeResolverElChat({ ...base, estadoDelChat: "CLOSED", resueltoPorElAgente: true }), { resolver: true });
});

test("resuelto por el agente = cerrado con closedAt igual a la marca del toque", () => {
  const marca = horasAntes(5);
  assert.equal(resueltoPorElAgente({ estado: "CLOSED", closedAt: new Date(marca), marca }), true);
  assert.equal(resueltoPorElAgente({ estado: "CLOSED", closedAt: marca.toISOString(), marca }), true);
  // Alguien lo reabrió y lo volvió a resolver: otra hora.
  assert.equal(resueltoPorElAgente({ estado: "CLOSED", closedAt: horasAntes(1), marca }), false);
  // Reabierto (la clienta respondió o una persona lo abrió).
  assert.equal(resueltoPorElAgente({ estado: "OPEN", closedAt: null, marca }), false);
  assert.equal(resueltoPorElAgente({ estado: "CLOSED", closedAt: marca, marca: null }), false);
});

test("si el seguimiento no sale, el chat del agente vuelve a la bandeja; un freno (SALTADO) no lo reabre", () => {
  assert.equal(reabreSiNoSale("BLOQUEADO", true), true);
  assert.equal(reabreSiNoSale("FALLIDO", true), true);
  assert.equal(reabreSiNoSale("SALTADO", true), false);
  assert.equal(reabreSiNoSale("ENVIADO", true), false);
  assert.equal(reabreSiNoSale("BLOQUEADO", false), false);
});

test("la clienta responde: vuelve a la misma asesora si está en turno; si no, al reparto", () => {
  assert.equal(aQuienVuelve({ asesoraUserId: "u1", asesoraEnTurno: true, candado: false }), "misma_asesora");
  assert.equal(aQuienVuelve({ asesoraUserId: "u1", asesoraEnTurno: false, candado: false }), "reparto");
  assert.equal(aQuienVuelve({ asesoraUserId: "u1", asesoraEnTurno: false, candado: true }), "misma_asesora");
  assert.equal(aQuienVuelve({ asesoraUserId: null, asesoraEnTurno: false, candado: false }), "reparto");
});

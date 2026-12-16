import assert from "node:assert/strict";
import { test } from "node:test";

import { armarVersiones, lineaDeVersion, paraComparar, sePuedeComparar, versionVigenteEn, type CambioDeVersion, type EnvioPorVersion } from "./versiones";

const dia = (d: number, h = 12) => new Date(Date.UTC(2026, 11, d, h));
const cambios: CambioDeVersion[] = [{ version: 1, fecha: dia(15).toISOString(), resumen: "Según dónde quedó el chat" }];

function envio(parcial: Partial<EnvioPorVersion>): EnvioPorVersion {
  return { creadoEn: dia(10), version: null, respondioEn: null, avisoCalienteEn: null, compro: false, ...parcial };
}

test("versión vigente: antes del primer cambio es la 0 y después la del cambio", () => {
  assert.equal(versionVigenteEn(cambios, dia(14)), 0);
  assert.equal(versionVigenteEn(cambios, dia(15, 12)), 1);
  assert.equal(versionVigenteEn(cambios, dia(16)), 1);
  assert.equal(versionVigenteEn([], dia(16)), 0);
});

test("conteo por versión con datos de ejemplo: v0 con 100 enviados y 7 respondieron", () => {
  const envios: EnvioPorVersion[] = [];
  for (let i = 0; i < 100; i += 1) envios.push(envio({ version: 0, respondioEn: i < 7 ? dia(11) : null, avisoCalienteEn: i < 3 ? dia(11) : null }));
  for (let i = 0; i < 40; i += 1) envios.push(envio({ creadoEn: dia(16), version: 1, respondioEn: i < 10 ? dia(16, 15) : null, compro: i < 2 }));
  const lista = armarVersiones({ envios, cambios, versionActual: 1 });
  assert.deepEqual(
    lista.map((v) => v.version),
    [1, 0],
  );
  const [v1, v0] = lista;
  assert.equal(v0.enviados, 100);
  assert.equal(v0.respondieron, 7);
  assert.equal(v0.porcentajeQueRespondio, 7);
  assert.equal(v0.calientes, 3);
  assert.equal(v0.resumen, "De fábrica");
  assert.equal(v0.desde, null);
  assert.equal(v1.enviados, 40);
  assert.equal(v1.porcentajeQueRespondio, 25);
  assert.equal(v1.ventas, 2);
  assert.equal(v1.esLaActual, true);
  assert.equal(v1.resumen, "Según dónde quedó el chat");
});

test("un envío sin versión guardada se cuenta en la versión vigente cuando salió", () => {
  const lista = armarVersiones({ envios: [envio({ creadoEn: dia(12) }), envio({ creadoEn: dia(16) })], cambios, versionActual: 1 });
  assert.equal(lista.find((v) => v.version === 0)?.enviados, 1);
  assert.equal(lista.find((v) => v.version === 1)?.enviados, 1);
});

test("la versión guardada en el envío manda sobre la fecha", () => {
  const lista = armarVersiones({ envios: [envio({ creadoEn: dia(16), version: 0 })], cambios, versionActual: 1 });
  assert.equal(lista.find((v) => v.version === 0)?.enviados, 1);
  assert.equal(lista.find((v) => v.version === 1)?.enviados, 0);
});

test("sin envíos: 0 % y no divide entre cero; la actual aparece aunque no tenga historial", () => {
  const lista = armarVersiones({ envios: [], cambios: [], versionActual: 0 });
  assert.equal(lista.length, 1);
  assert.equal(lista[0].porcentajeQueRespondio, 0);
  assert.equal(lista[0].esLaActual, true);
});

test("para comparar: la actual contra la anterior con envíos, y solo con base suficiente", () => {
  const envios: EnvioPorVersion[] = [];
  for (let i = 0; i < 25; i += 1) envios.push(envio({ version: 0 }));
  for (let i = 0; i < 5; i += 1) envios.push(envio({ version: 1 }));
  const lista = armarVersiones({ envios, cambios, versionActual: 1 });
  const par = paraComparar(lista);
  assert.equal(par?.actual.version, 1);
  assert.equal(par?.anterior.version, 0);
  assert.equal(sePuedeComparar(par), false);
  for (let i = 0; i < 20; i += 1) envios.push(envio({ version: 1 }));
  assert.equal(sePuedeComparar(paraComparar(armarVersiones({ envios, cambios, versionActual: 1 }))), true);
  assert.equal(paraComparar(armarVersiones({ envios, cambios: [], versionActual: 0 })), null);
});

test("línea de la versión para la revisión semanal lleva los números", () => {
  const [v0] = armarVersiones({ envios: [envio({ version: 0, respondioEn: dia(11) }), envio({ version: 0 })], cambios: [], versionActual: 0 });
  assert.equal(lineaDeVersion(v0), "v0: 2 enviados, 1 respondieron (50 %), 0 calientes, 0 ventas");
});

test("cada toque que se reserva guarda la versión de instrucciones y de tiempos (revisión del código)", async () => {
  const { readFileSync } = await import("node:fs");
  const codigo = readFileSync(new URL("../servicios/ejecutar.ts", import.meta.url), "utf8");
  const inicio = codigo.indexOf("seguimientoDelAgente.create(");
  const crear = codigo.slice(inicio, codigo.indexOf("select: { id: true }", inicio));
  assert.match(crear, /versionInstrucciones/);
  assert.match(crear, /versionTiempos/);
});

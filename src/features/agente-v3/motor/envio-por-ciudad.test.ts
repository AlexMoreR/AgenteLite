// Issue #65: al dar la ciudad, el bot responde envío y total desde Gestión. Correr: npm run test:agente-v3-envio
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Accion, ReglaV3 } from "../domain/reglas";
import {
  accionesConEnvio,
  ciudadesDelMensaje,
  responderConElEnvio,
  type BusquedaDeEnvio,
  type UbicacionParaElBot,
} from "./envio-por-ciudad";

const regla: ReglaV3 = {
  id: "ciudad",
  nombre: "Dice la ciudad (ya vio fotos o precio)",
  cuando: { tipo: "intencion", descripcion: "dice su ciudad" },
  entonces: [],
  activa: true,
};
const acciones: Accion[] = [
  { tipo: "mensaje", texto: "¡Listo! Ya te comunico con la asesora" },
  { tipo: "cambiar_etapa_crm", etapa: "COTIZANDO" },
  { tipo: "avisar_asesor", motivo: "dijo su ciudad" },
  { tipo: "pausar_ia" },
];

function lugar(extra: Partial<UbicacionParaElBot> = {}): UbicacionParaElBot {
  return {
    nombre: "Canalete",
    departamento: "Córdoba",
    exacta: true,
    cotizacion: { tipo: "ADICIONAL", envio: 80_000, total: 1_280_000 },
    contraentrega: null,
    ...extra,
  };
}
const busqueda = (resultados: UbicacionParaElBot[], extra: Partial<BusquedaDeEnvio> = {}): BusquedaDeEnvio => ({
  resultados,
  precioDelProducto: 1_200_000,
  esCombo: false,
  ...extra,
});

test("la ciudad sale del mensaje, también con otra pregunta al lado", () => {
  assert.deepEqual(ciudadesDelMensaje("Canalete cordoba")[0], "Canalete cordoba");
  assert.equal(ciudadesDelMensaje("Estoy en Pasto, ¿cuánto vale el envío?")[0], "Pasto");
  assert.equal(ciudadesDelMensaje("Soy de Cali")[0], "Cali");
  assert.deepEqual(ciudadesDelMensaje("   "), []);
});

test("ADICIONAL: envío y total en 2 líneas con cierre", () => {
  const r = responderConElEnvio(busqueda([lugar()]));
  assert.equal(r.tipo, "total");
  if (r.tipo === "total") {
    assert.equal(r.texto, "Envío a Canalete: $80.000. Total $1.280.000.\n¿Te lo separo?");
    assert.ok(r.texto.split("\n").length <= 3);
  }
});

test("GRATIS: usa el total de la cotización o el precio del producto", () => {
  const r = responderConElEnvio(busqueda([lugar({ nombre: "Santiago de Cali", cotizacion: { tipo: "GRATIS", envio: 0, total: null } })]));
  assert.equal(r.tipo, "total");
  if (r.tipo === "total") assert.match(r.texto, /^Envío gratis a Santiago de Cali\. Total \$1\.200\.000\./);
});

test("combo: con contraentrega ofrece las dos formas; sin ella solo el 50 %", () => {
  const con = responderConElEnvio(
    busqueda([lugar({ contraentrega: { aplica: true, envio: 150_000, alRecibir: 1_200_000 } })], { esCombo: true }),
  );
  const sin = responderConElEnvio(busqueda([lugar()], { esCombo: true }));
  assert.ok(con.tipo === "total" && /50 % para separarlo o contraentrega \(envío contraentrega \$150\.000\)/.test(con.texto));
  assert.ok(sin.tipo === "total" && /50 %/.test(sin.texto) && !/contraentrega/.test(sin.texto));
  assert.ok(con.tipo === "total" && con.texto.split("\n").length === 3);
});

test("COTIZAR, NO_LLEGA, sin total o sin exacta: no inventa", () => {
  for (const cotizacion of [
    { tipo: "COTIZAR", envio: null, total: null },
    { tipo: "NO_LLEGA", envio: null, total: null },
    { tipo: "ADICIONAL", envio: 80_000, total: null },
    null,
  ]) {
    assert.equal(responderConElEnvio(busqueda([lugar({ cotizacion })])).tipo, "sin_precio");
  }
  assert.equal(responderConElEnvio(busqueda([lugar({ exacta: false })])).tipo, "sin_precio");
  assert.equal(responderConElEnvio(busqueda([])).tipo, "sin_precio");
  assert.equal(
    responderConElEnvio(busqueda([lugar({ cotizacion: { tipo: "GRATIS", envio: 0, total: null } })], { precioDelProducto: null })).tipo,
    "sin_precio",
  );
});

test("mismo nombre en dos departamentos: pregunta el departamento", () => {
  const r = responderConElEnvio(busqueda([lugar({ nombre: "Pasto", departamento: "Nariño" }), lugar({ nombre: "Pasto", departamento: "Cauca" })]));
  assert.equal(r.tipo, "departamento");
});

test("con precio: mensaje, Caliente, aviso «ya vio el total» y pausa, en ese orden", async () => {
  const buscadas: string[] = [];
  const r = await accionesConEnvio(regla, acciones, "Canalete cordoba", async (ciudad) => {
    buscadas.push(ciudad);
    return busqueda([lugar()]);
  });
  assert.equal(r.respondio, true);
  assert.deepEqual(buscadas, ["Canalete cordoba"]);
  assert.deepEqual(
    r.acciones.map((a) => a.tipo),
    ["mensaje", "cambiar_etapa_crm", "avisar_asesor", "pausar_ia"],
  );
  assert.equal(r.acciones.filter((a) => a.tipo === "mensaje").length, 1);
  assert.ok(!r.acciones.some((a) => a.tipo === "mensaje" && /comunico/.test(a.texto)));
  assert.deepEqual(r.acciones[1], { tipo: "cambiar_etapa_crm", etapa: "Caliente" });
  const aviso = r.acciones[2];
  assert.ok(aviso.tipo === "avisar_asesor" && /ya vio el total/.test(aviso.motivo));
});

test("varias ciudades: pregunta el departamento y no avisa ni pausa", async () => {
  const r = await accionesConEnvio(regla, acciones, "Pasto", async () =>
    busqueda([lugar({ nombre: "Pasto", departamento: "Nariño" }), lugar({ nombre: "Pasto", departamento: "Cauca" })]),
  );
  assert.equal(r.respondio, true);
  assert.deepEqual(r.acciones.map((a) => a.tipo), ["mensaje"]);
});

test("sin precio: acciones de hoy con la nota «ciudad sin precio de envío cargado»", async () => {
  const r = await accionesConEnvio(regla, acciones, "Leticia", async () =>
    busqueda([lugar({ cotizacion: { tipo: "COTIZAR", envio: null, total: null } })]),
  );
  assert.equal(r.respondio, false);
  assert.deepEqual(r.acciones.map((a) => a.tipo), acciones.map((a) => a.tipo));
  const aviso = r.acciones.find((a) => a.tipo === "avisar_asesor");
  assert.ok(aviso?.tipo === "avisar_asesor" && aviso.motivo.includes("ciudad sin precio de envío cargado"));
  assert.deepEqual(r.acciones[0], acciones[0]);
});

test("Gestión caída, lenta o sin herramienta: todo igual que hoy", async () => {
  const caida = await accionesConEnvio(regla, acciones, "Cali", async () => {
    throw new Error("caída");
  });
  assert.deepEqual(caida, { acciones, respondio: false });
  const nula = await accionesConEnvio(regla, acciones, "Cali", async () => null);
  assert.deepEqual(nula, { acciones, respondio: false });
  const lenta = await accionesConEnvio(regla, acciones, "Cali", () => new Promise(() => {}), 20);
  assert.deepEqual(lenta, { acciones, respondio: false });
  assert.deepEqual(await accionesConEnvio(regla, acciones, "Cali", undefined), { acciones, respondio: false });
});

test("otra regla o sin pasar a asesora: no consulta Gestión", async () => {
  let llamadas = 0;
  const buscar = async () => {
    llamadas += 1;
    return busqueda([lugar()]);
  };
  await accionesConEnvio({ ...regla, nombre: "Pregunta el precio" }, acciones, "Cali", buscar);
  await accionesConEnvio(null, acciones, "Cali", buscar);
  await accionesConEnvio(regla, [{ tipo: "mensaje", texto: "Hola" }], "Cali", buscar);
  assert.equal(llamadas, 0);
});

test("«Estoy en Pasto, ¿cuánto vale el envío?»: busca Pasto, sin volver a preguntar la ciudad", async () => {
  const buscadas: string[] = [];
  const r = await accionesConEnvio(regla, acciones, "Estoy en Pasto, ¿cuánto vale el envío?", async (c) => {
    buscadas.push(c);
    return busqueda([lugar({ nombre: "Pasto", departamento: "Nariño" })]);
  });
  assert.equal(buscadas[0], "Pasto");
  assert.ok(r.respondio && r.acciones[0].tipo === "mensaje" && !/ciudad/i.test(r.acciones[0].texto));
});

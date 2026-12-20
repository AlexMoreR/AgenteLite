import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { HORARIO_LUNES_A_SABADO } from "./horario";
import { clasificarFollow, PREFIJO_FOLLOW_DE_ORDEN } from "../../../lib/anti-bloqueo/reglas";
import {
  candadoDeLaOrden,
  esElProducto,
  esLaAsesora,
  estadoDelMensaje,
  etapaDelCrm,
  fechaDeLaOrden,
  filtrosPorPalabras,
  horaDelMensaje,
  instanteDelDia,
  juntarFiltros,
  leerFiltrosDeLaIA,
  numerosDeLaOrden,
  separarNoAplica,
  SIN_FILTROS,
  textoDelFreno,
  textoDeLosFiltros,
  type ChatParaLaOrden,
} from "./ordenes";
import { armarPedidoDelAgente } from "./pedido-del-agente";
import { descifrarToque, esToqueDeOrden, etiquetaDelToque, toqueDeOrden } from "./tiempos";

const HOY = "2026-12-18"; // viernes
const AHORA = new Date("2026-12-18T15:00:00Z"); // 10:00 a. m. en Colombia
const haceMinutos = (minutos: number) => new Date(AHORA.getTime() - minutos * 60_000);

const CHAT: ChatParaLaOrden = {
  ultimoDeLaClienta: haceMinutos(90),
  ultimaDireccion: "OUTBOUND",
  ultimaAsesora: null,
  etapa: "NUEVO",
  ventaPagada: false,
  accion: null,
  seguimientosApagados: false,
  yaRecibioHoy: false,
  tieneOtraOrden: false,
  lineaDeVentasConectada: true,
  conTelefono: true,
};

test("la orden del ejemplo, con la IA y sin ella: leads de hoy, del combo, con fotos", () => {
  const conIA = leerFiltrosDeLaIA('{"desde":"2026-12-18","hasta":"2026-12-18","etapa":null,"asesora":null,"producto":"combo","con_fotos":true}', HOY);
  const sinIA = filtrosPorPalabras("Escríbele a los leads de hoy que recibieron las fotos del combo y no respondieron; pídeles la ciudad", HOY);
  const esperado = { ...SIN_FILTROS, desde: HOY, hasta: HOY, producto: "combo", conFotos: true };
  assert.deepEqual(conIA, esperado);
  assert.deepEqual(sinIA, esperado);
  assert.equal(textoDeLosFiltros(esperado), "Leads que llegaron el 2026-12-18, interesados en combo, que recibieron fotos y no respondieron después");
});

test("lo que la IA inventa o responde mal no se usa", () => {
  for (const crudo of [null, "", "no sé", "[]", "null"]) assert.equal(leerFiltrosDeLaIA(crudo, HOY), null);
  assert.deepEqual(leerFiltrosDeLaIA('{"desde":"2026-02-31","etapa":"Ganado","asesora":"null","con_fotos":"si"}', HOY), SIN_FILTROS);
});

test("los filtros pedidos mandan sobre lo entendido; con lista de chats, solo esa lista", () => {
  const entendidos = { ...SIN_FILTROS, desde: HOY, hasta: HOY, producto: "combo", conFotos: true };
  assert.deepEqual(juntarFiltros(entendidos, { desde: "2026-12-17", etapa: "PROPUESTA" }), { ...entendidos, desde: "2026-12-17", hasta: "2026-12-17", etapa: "PROPUESTA" });
  assert.deepEqual(juntarFiltros(entendidos, {}), entendidos);
  assert.deepEqual(juntarFiltros(entendidos, { chats: ["a"], producto: "silla" }), { ...SIN_FILTROS, chats: ["a"] });
});

test("fechas, etapas, asesora y producto", () => {
  assert.equal(fechaDeLaOrden("ayer", HOY), "2026-12-17");
  assert.equal(fechaDeLaOrden("18/12/2026", HOY), null);
  assert.equal(instanteDelDia(HOY).toISOString(), "2026-12-18T05:00:00.000Z");
  assert.equal(instanteDelDia(HOY, true).toISOString(), "2026-12-19T05:00:00.000Z");
  assert.equal(etapaDelCrm("Tibios"), "PROPUESTA");
  assert.equal(etapaDelCrm("perdido"), null);
  assert.equal(esLaAsesora("laura", "Laura Gómez"), true);
  assert.equal(esLaAsesora("laura", null), false);
  assert.equal(esElProducto("combos", ["Combo Lavacabezas + Silla"]), true);
  assert.equal(esElProducto("combo", ["Camilla Facial"]), false);
  assert.equal(esElProducto("combo", [null, ""]), null);
});

test("candados: solo pasa el chat que calla y al que nadie más le está escribiendo", () => {
  assert.equal(candadoDeLaOrden(CHAT, AHORA), null);
  assert.equal(candadoDeLaOrden({ ...CHAT, ultimaAsesora: haceMinutos(70) }, AHORA), null);
  const frenados: Array<[Partial<ChatParaLaOrden>, RegExp]> = [
    [{ ultimaDireccion: "INBOUND" }, /esperando respuesta/],
    [{ yaRecibioHoy: true }, /ya recibió/],
    [{ tieneOtraOrden: true }, /otra orden/],
    [{ etapa: "GANADO" }, /ya compró/],
    [{ ventaPagada: true }, /ya compró/],
    [{ etapa: "PERDIDO" }, /dijo que no/],
    [{ accion: "no_insistir" }, /dijo que no/],
    [{ seguimientosApagados: true }, /apagados/],
    [{ ultimoDeLaClienta: null }, /nunca ha escrito/],
    [{ ultimaAsesora: haceMinutos(20) }, /asesora/],
    [{ lineaDeVentasConectada: false }, /línea de ventas/],
    [{ conTelefono: false }, /teléfono/],
  ];
  for (const [cambio, motivo] of frenados) assert.match(candadoDeLaOrden({ ...CHAT, ...cambio }, AHORA) ?? "pasó", motivo);
  assert.match(textoDelFreno("tope_sin_respuesta"), /tope/);
});

test("salen ya, de a 5 por minuto, y nunca de noche", () => {
  assert.equal(horaDelMensaje(AHORA, 0, "573001112233").getTime(), AHORA.getTime());
  assert.equal(horaDelMensaje(AHORA, 5, "573001112233").getTime(), AHORA.getTime() + 60_000);
  const noche = new Date("2026-12-19T01:00:00Z"); // viernes 8 p. m.
  assert.equal(horaDelMensaje(noche, 0, "573001112233", HORARIO_LUNES_A_SABADO).toISOString(), "2026-12-19T13:00:00.000Z"); // sábado 8 a. m.
  assert.equal(horaDelMensaje(noche, 0, "573196892277").getTime(), noche.getTime()); // número de prueba
  const cierre = new Date("2026-12-18T23:58:00Z"); // viernes 6:58 p. m.: lo que no alcanza, al otro día
  assert.equal(horaDelMensaje(cierre, 39, "573001112233", HORARIO_LUNES_A_SABADO).toISOString(), "2026-12-19T13:00:00.000Z");
});

test("[NO APLICA]: la IA puede decir que el chat no es de los que pide la orden", () => {
  assert.equal(separarNoAplica("[NO APLICA] no le mandaron fotos del combo"), "no le mandaron fotos del combo");
  assert.equal(separarNoAplica("NO APLICA"), "no es de las que pide");
  assert.equal(separarNoAplica("¿En qué ciudad estás?"), null);
});

test("la orden va en el pedido a la IA; sin orden, el pedido queda igual", () => {
  const entrada = {
    lineas: [],
    producto: "Combo",
    paso: 1,
    yaEnviados: [],
    datosDelLibro: null,
    soloMandoElAnuncio: false,
    etapa: 2 as const,
    instruccionesDelAgente: "habla corto",
    puedeMandarFoto: false,
  };
  const con = armarPedidoDelAgente({ ...entrada, orden: "pídeles la ciudad" });
  assert.match(con.instrucciones, /habla corto[\s\S]*ORDEN DEL DUEÑO[\s\S]*pídeles la ciudad/);
  assert.deepEqual(armarPedidoDelAgente({ ...entrada, orden: null }), armarPedidoDelAgente(entrada));
});

test("una orden tiene su propia clase y su propio código: no choca con los seguimientos del reloj", () => {
  assert.equal(clasificarFollow({ name: `${PREFIJO_FOLLOW_DE_ORDEN} #3`, followRuleId: null }), "orden");
  assert.equal(clasificarFollow({ name: "Llamar a la clienta", followRuleId: null }), "humano");
  assert.equal(esToqueDeOrden(toqueDeOrden(1)), true);
  assert.equal(descifrarToque(toqueDeOrden(12)), null);
  assert.equal(etiquetaDelToque(toqueDeOrden(12)), "Orden 12");
});

test("el resultado: enviados, respondieron y calientes", () => {
  assert.deepEqual([{ status: "PENDING" }, { status: "EXECUTED" }, { status: "CANCELLED" }, null].map(estadoDelMensaje), ["PROGRAMADO", "ENVIADO", "CANCELADO", "CANCELADO"]);
  assert.deepEqual(
    numerosDeLaOrden([
      { estado: "ENVIADO", respondio: true, caliente: true },
      { estado: "ENVIADO", respondio: true, caliente: false },
      { estado: "PROGRAMADO", respondio: false, caliente: false },
      { estado: "CANCELADO", respondio: false, caliente: false },
    ]),
    { programados: 1, enviados: 2, cancelados: 1, respondieron: 2, calientes: 1 },
  );
});

test("la migración solo agrega", () => {
  const sql = fs.readFileSync("prisma/migrations/20261218190000_ordenes_al_agente_de_seguimientos/migration.sql", "utf8");
  assert.doesNotMatch(sql, /\b(DROP|TRUNCATE|DELETE FROM|UPDATE "|ALTER TABLE)\b/i);
});

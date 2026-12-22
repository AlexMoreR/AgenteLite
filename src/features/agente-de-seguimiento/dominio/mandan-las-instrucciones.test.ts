import assert from "node:assert/strict";
import { test } from "node:test";

import { elegirTexto, revisarPropuestaDeLaIA } from "@/features/seguimientos/dominio/seguimiento-que-escucha";

import { armarPedidoDelAgente, FORMATO_Y_CANDADO } from "./pedido-del-agente";

const linea = (de: "cliente" | "negocio", texto: string) => ({ de, texto, en: new Date() });
const conversacion = [linea("cliente", "Hola, me interesa el COMBO de estética (camilla, escalera)"), linea("negocio", "[foto] Combo")];
const revision = {
  mandanLasDelDueno: true,
  conversacion,
  yaEnviados: [] as string[],
  textoDelLibro: "antes 1.199.000, hoy 989.000",
  producto: "Combo camilla",
  textoAgendado: "",
  saludoQueToca: "Buenas tardes",
};

test("pasan los ejemplos de las instrucciones del dueño", () => {
  for (const texto of [
    "Buenas tardes, ¿a qué ciudad te lo enviaríamos? Así te digo cuánto te queda con envío.",
    "Buenas tardes, a Cali el combo te queda en 989.000 más envío. ¿Te lo separo con el 50 %?",
    "Buenas tardes, ¿te animas con el combo? Lo separas con el 50 % o contraentrega.",
  ]) assert.deepEqual(revisarPropuestaDeLaIA(texto, revision), [], texto);
});

test("frena lo inventado, los supuestos y el doble saludo", () => {
  const mal = (texto: string, patron: RegExp) => assert.match(revisarPropuestaDeLaIA(texto, revision).join(" | "), patron, texto);
  mal("Buenas tardes, te queda en 750.000. ¿Te lo separo?", /750/);
  mal("Buenas tardes, el envío cuesta $40.000. ¿Te lo separo?", /envío/);
  mal("Buenas tardes, el envío es gratis. ¿Te lo separo?", /gratis/);
  mal("Buenas tardes, Hola de nuevo, ¿a qué ciudad?", /dos veces/);
  mal("Buenas tardes, ¿cómo va tu proyecto de estética?", /estética/);
});

test("sin textos de respaldo: si la IA no cumple, no sale nada", () => {
  const elegido = elegirTexto({ ...revision, propuestas: ["Reina, ¿qué tal?"], textoFijo: "¿Ya tienes fecha para empezar?" });
  assert.equal(elegido.enviar, false);
});

test("con instrucciones no va el texto global; sin ellas sí", () => {
  const entrada = { etapa: 2 as const, puedeMandarFoto: false, lineas: conversacion, producto: "Combo", paso: 1, yaEnviados: [], datosDelLibro: null, soloMandoElAnuncio: false };
  const con = armarPedidoDelAgente({ ...entrada, instruccionesDelAgente: "Pide la ciudad." }).instrucciones;
  assert.ok(con.includes(FORMATO_Y_CANDADO));
  assert.ok(!con.includes("SU PROYECTO"));
  assert.ok(armarPedidoDelAgente({ ...entrada, instruccionesDelAgente: null }).instrucciones.includes("SU PROYECTO"));
});

// Datos de cotización antes de la asesora (issue #50). Correr: npm run test:datos-de-cotizacion
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  TEXTO_DEL_FORMULARIO,
  completarConfigDeDatosAntes,
  esFormularioDeCotizacion,
  estadoDeLosDatos,
  leerConfigDeDatosAntesDeTexto,
  mandoLosDatos,
  type MensajeDeDatos,
} from "./datos-de-cotizacion";
import { decidirSiElChatNecesitaAsesora } from "./reparto-cuando-lo-necesita";

const t = (minuto: number) => new Date(Date.UTC(2026, 11, 16, 13, minuto));
const cliente = (minuto: number, content: string): MensajeDeDatos => ({ direction: "INBOUND", type: "TEXT", content, createdAt: t(minuto) });
const bot = (minuto: number, content: string): MensajeDeDatos => ({ direction: "OUTBOUND", type: "TEXT", content, createdAt: t(minuto) });

const ANUNCIO = "Hola, me interesa el COMBO de camillas";
const DATOS = "Ana Pérez\n123456789\nana@correo.com\n3001234567\nCalle 1 #2-3\nCúcuta, Atalaya\nNorte de Santander\nNegro";
const ON = { activo: true, minutos: 15 };

test("el formulario del bot se reconoce y trae los 8 campos", () => {
  assert.equal(esFormularioDeCotizacion(TEXTO_DEL_FORMULARIO), true);
  for (const campo of ["Nombre y apellido", "NIT o C.C.", "Correo", "Teléfono", "Dirección", "Ciudad y barrio", "Departamento", "Color"]) {
    assert.ok(TEXTO_DEL_FORMULARIO.includes(campo), campo);
  }
  assert.equal(esFormularioDeCotizacion("Hola, ¿cuál es tu color favorito?"), false);
  assert.equal(esFormularioDeCotizacion(null), false);
});

test("mandoLosDatos: correo, varios renglones o varios campos; un 'ok' o una pregunta no", () => {
  assert.equal(mandoLosDatos(DATOS), true);
  assert.equal(mandoLosDatos("mi correo es ana@correo.com"), true);
  assert.equal(mandoLosDatos("Nombre: Ana, cédula 123, teléfono 300, color negro"), true);
  assert.equal(mandoLosDatos("ok"), false);
  assert.equal(mandoLosDatos("¿Y el envío cuánto cuesta?"), false);
  assert.equal(mandoLosDatos(""), false);
});

test("estadoDeLosDatos: sin formulario, esperando, mandó datos y se acabó el tiempo", () => {
  const base = [cliente(0, ANUNCIO), bot(1, "Bienvenida"), cliente(2, "Soy de Cúcuta")];
  assert.equal(estadoDeLosDatos({ mensajes: base, minutos: 15, ahora: t(5) }).estado, "sin_formulario");
  const conFormulario = [...base, bot(3, TEXTO_DEL_FORMULARIO)];
  assert.deepEqual(estadoDeLosDatos({ mensajes: conFormulario, minutos: 15, ahora: t(8) }), { estado: "esperando", faltanMinutos: 10 });
  assert.equal(estadoDeLosDatos({ mensajes: conFormulario, minutos: 15, ahora: t(18) }).estado, "se_acabo_el_tiempo");
  assert.equal(estadoDeLosDatos({ mensajes: [...conFormulario, cliente(6, DATOS)], minutos: 15, ahora: t(7) }).estado, "mando_los_datos");
  // Los datos mandados ANTES del formulario no cuentan.
  assert.equal(estadoDeLosDatos({ mensajes: [cliente(0, DATOS), bot(3, TEXTO_DEL_FORMULARIO)], minutos: 15, ahora: t(4) }).estado, "esperando");
});

test("apagado (o sin config): la regla de hoy, una pregunta asigna", () => {
  const mensajes = [cliente(0, ANUNCIO), bot(1, "Bienvenida"), cliente(2, "Soy de Cúcuta")];
  assert.equal(decidirSiElChatNecesitaAsesora({ mensajes, ahora: t(3) }).asignar, true);
  assert.equal(decidirSiElChatNecesitaAsesora({ mensajes, datosAntes: { activo: false, minutos: 15 }, ahora: t(3) }).asignar, true);
  assert.equal(decidirSiElChatNecesitaAsesora({ mensajes, datosAntes: null, ahora: t(3) }).asignar, true);
});

test("prendido: tras la ciudad y el formulario no se asigna hasta que manda los datos", () => {
  const mensajes = [cliente(0, ANUNCIO), bot(1, "Bienvenida"), cliente(2, "Soy de Cúcuta"), bot(3, TEXTO_DEL_FORMULARIO)];
  const espera = decidirSiElChatNecesitaAsesora({ mensajes, datosAntes: ON, ahora: t(6) });
  assert.deepEqual(espera, { asignar: false, motivo: "esperando_datos" });
  const listo = decidirSiElChatNecesitaAsesora({ mensajes: [...mensajes, cliente(7, DATOS)], datosAntes: ON, ahora: t(8) });
  assert.equal(listo.asignar, true);
});

test("prendido: sin respuesta a los 15 minutos del formulario se asigna", () => {
  const mensajes = [cliente(0, ANUNCIO), bot(1, "Bienvenida"), cliente(2, "Soy de Cúcuta"), bot(3, TEXTO_DEL_FORMULARIO)];
  assert.equal(decidirSiElChatNecesitaAsesora({ mensajes, datosAntes: ON, ahora: t(17) }).asignar, false);
  assert.equal(decidirSiElChatNecesitaAsesora({ mensajes, datosAntes: ON, ahora: t(18) }).asignar, true);
  assert.equal(decidirSiElChatNecesitaAsesora({ mensajes, datosAntes: { activo: true, minutos: 5 }, ahora: t(9) }).asignar, true);
});

test("prendido: antes del formulario espera, y a los 30 minutos sin contestar la red la asigna", () => {
  const mensajes = [cliente(0, ANUNCIO), bot(1, "Bienvenida"), cliente(2, "¿Cuánto vale?")];
  assert.equal(decidirSiElChatNecesitaAsesora({ mensajes, datosAntes: ON, ahora: t(10) }).asignar, false);
  assert.equal(decidirSiElChatNecesitaAsesora({ mensajes, datosAntes: ON, ahora: t(33) }).asignar, true);
});

test("prendido: el agente pide asesora o la IA se pausa = se asigna de una (pide una persona, no sabe)", () => {
  const mensajes = [cliente(0, ANUNCIO), bot(1, "Bienvenida"), cliente(2, "Quiero hablar con una persona")];
  const nota: MensajeDeDatos = { direction: "OUTBOUND", type: "SYSTEM", content: "El agente pide un asesor: pidió una persona", createdAt: t(2) };
  const conNota = decidirSiElChatNecesitaAsesora({ mensajes: [...mensajes, nota], datosAntes: ON, ahora: t(3) });
  assert.equal(conNota.asignar, true);
  assert.equal(conNota.asignar && conNota.motivo, "agente_pide_asesora");
  const pausada = decidirSiElChatNecesitaAsesora({ mensajes, iaPausada: true, datosAntes: ON, ahora: t(3) });
  assert.equal(pausada.asignar && pausada.motivo, "ia_pausada");
});

test("prendido: el mensaje del anuncio solo sigue sin asignar", () => {
  assert.equal(decidirSiElChatNecesitaAsesora({ mensajes: [cliente(0, ANUNCIO), bot(1, "Bienvenida")], datosAntes: ON, ahora: t(60) }).asignar, false);
});

test("config: valores raros = apagado y 15 minutos", () => {
  assert.deepEqual(completarConfigDeDatosAntes(null), { activo: false, minutos: 15 });
  assert.deepEqual(completarConfigDeDatosAntes({ activo: true, minutos: "20" }), { activo: true, minutos: 20 });
  assert.deepEqual(completarConfigDeDatosAntes({ activo: "x", minutos: 0 }), { activo: false, minutos: 15 });
  assert.deepEqual(completarConfigDeDatosAntes({ activo: true, minutos: 999 }), { activo: true, minutos: 15 });
  assert.deepEqual(leerConfigDeDatosAntesDeTexto("{roto"), { activo: false, minutos: 15 });
  assert.deepEqual(leerConfigDeDatosAntesDeTexto(undefined), { activo: false, minutos: 15 });
});

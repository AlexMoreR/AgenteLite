import assert from "node:assert/strict";
import { test } from "node:test";

import { clasificarFollow } from "../../../lib/anti-bloqueo/reglas";
import { debePasarAPerdido, toquePorEtapa } from "./calendario";
import {
  armarElSeguimientoProgramado,
  contarRecuperadosPorPaso,
  esFollowDelAgente,
  ESCALERA,
  etiquetaDelPaso,
  horaDeEnvio,
  nombreDelFollowDelAgente,
  quienRecupero,
  textoDeLaRecuperacion,
} from "./escalera";
import { HORARIO_LUNES_A_SABADO } from "./horario";
import { enMinutos, TIEMPOS_INICIALES } from "./tiempos";

// Horas de Bogotá = UTC-5. Lunes 14-dic-2026.
const bogota = (dia: number, hora: number, minuto = 0) => new Date(Date.UTC(2026, 11, dia, hora + 5, minuto));

test("escalera: 15 min, 1 h, 3 d y 7 d, con su nombre corto", () => {
  assert.deepEqual(ESCALERA.map(enMinutos).map(etiquetaDelPaso), ["15 min", "1 h", "3 d", "7 d"]);
  // Lo que sale de fábrica: el primero (15 min o 1 h según el grupo) y después 3 y 7 días.
  assert.deepEqual(TIEMPOS_INICIALES.etapas[1].map(enMinutos).map(etiquetaDelPaso), ["15 min", "3 d", "7 d"]);
  assert.deepEqual(TIEMPOS_INICIALES.etapas[2].map(enMinutos).map(etiquetaDelPaso), ["1 h", "3 d", "7 d"]);
});

test("hora de envío: con el horario de lunes a sábado de 8 a. m. a 7 p. m., fuera de ahí espera a la próxima apertura", () => {
  assert.equal(horaDeEnvio(bogota(14, 10, 30), bogota(14, 10, 30), HORARIO_LUNES_A_SABADO).toISOString(), bogota(14, 10, 30).toISOString());
  assert.equal(horaDeEnvio(bogota(14, 21), bogota(14, 21), HORARIO_LUNES_A_SABADO).toISOString(), bogota(15, 8).toISOString(), "de noche: mañana a las 8");
  assert.equal(horaDeEnvio(bogota(14, 3), bogota(14, 3), HORARIO_LUNES_A_SABADO).toISOString(), bogota(14, 8).toISOString(), "de madrugada: hoy a las 8");
  assert.equal(horaDeEnvio(bogota(14, 19), bogota(14, 19), HORARIO_LUNES_A_SABADO).toISOString(), bogota(15, 8).toISOString(), "a las 7 p. m. ya cerró");
  assert.equal(horaDeEnvio(bogota(19, 21), bogota(19, 21), HORARIO_LUNES_A_SABADO).toISOString(), bogota(21, 8).toISOString(), "sábado de noche: el domingo no abre, lunes 8");
  // Nunca antes de ahora, aunque la deseada sea vieja.
  assert.equal(horaDeEnvio(bogota(14, 9), bogota(14, 11), HORARIO_LUNES_A_SABADO).toISOString(), bogota(14, 11).toISOString());
});

test("el agente solo programa: texto, foto y flujo salen como un Follow con hora exacta y se cancelan solos si la clienta escribe", () => {
  const ahora = bogota(14, 20); // fuera de horario
  const texto = armarElSeguimientoProgramado({ plan: { tipo: "texto", texto: "Hola, ¿sigues interesada?" }, paso: "15 min", ahora, horario: HORARIO_LUNES_A_SABADO });
  assert.equal(texto.name, "Agente de seguimientos · 15 min");
  assert.equal(esFollowDelAgente(texto.name), true);
  assert.equal(esFollowDelAgente("Seguimiento desde el chat"), false);
  assert.equal(texto.cancelOnActivity, true);
  assert.equal(texto.executeAt.toISOString(), bogota(15, 8).toISOString());
  assert.equal(texto.timeValue, 12 * 60);
  assert.deepEqual(texto.actions.map((a) => [a.messageType, a.content, a.flowId]), [["TEXT", "Hola, ¿sigues interesada?", null]]);

  const foto = armarElSeguimientoProgramado({ plan: { tipo: "foto", imageUrl: "https://x.co/a.jpg", texto: "*Bolso* - $50.000\n¿Te lo separo?" }, paso: "1 h", ahora, horario: HORARIO_LUNES_A_SABADO });
  assert.deepEqual(foto.actions.map((a) => [a.messageType, a.mediaUrl]), [["IMAGE", "https://x.co/a.jpg"]]);
  assert.equal(foto.messageType, "IMAGE");

  const flujo = armarElSeguimientoProgramado({ plan: { tipo: "flujo", flujoId: "f1", flujoNombre: "Catálogo", texto: "¿Cuál te gustó?" }, paso: "3 d", ahora, horario: HORARIO_LUNES_A_SABADO });
  assert.deepEqual(flujo.actions.map((a) => [a.messageType, a.flowId, a.content]), [["TEXT", "f1", "Catálogo"], ["TEXT", null, "¿Cuál te gustó?"]]);
  const flujoSinPregunta = armarElSeguimientoProgramado({ plan: { tipo: "flujo", flujoId: "f1", flujoNombre: "Catálogo", texto: "" }, paso: "3 d", ahora, horario: HORARIO_LUNES_A_SABADO });
  assert.equal(flujoSinPregunta.actions.length, 1);
  assert.equal(nombreDelFollowDelAgente("7 d"), "Agente de seguimientos · 7 d");
  // Para el reloj de seguimientos es uno "humano": con el agente prendido NO se cancela como los automáticos viejos.
  assert.equal(clasificarFollow({ name: texto.name, followRuleId: null }), "humano");
});

test("si la clienta escribe, los pendientes se cancelan y la escalera empieza de nuevo desde ese momento", () => {
  const escribio1 = bogota(14, 9);
  // Silencio viejo: a los 3 días toca el de 3 d (posición 2) de la etapa 1.
  assert.equal(toquePorEtapa(1, TIEMPOS_INICIALES, escribio1, new Date(escribio1.getTime() + 3.1 * 86_400_000), [11])?.codigo, 12);
  // Ella escribe de nuevo: es otro silencio (otro inicio), sin toques vistos: vuelve a tocar el de 15 min.
  const escribio2 = new Date(escribio1.getTime() + 3.2 * 86_400_000);
  assert.equal(toquePorEtapa(1, TIEMPOS_INICIALES, escribio2, new Date(escribio2.getTime() + 16 * 60_000), [])?.codigo, 11);
  assert.equal(toquePorEtapa(1, TIEMPOS_INICIALES, escribio2, new Date(escribio2.getTime() + 10 * 60_000), []), null);
});

test("sin respuesta tras el de 7 días pasa a Descarte (Perdido) a las 24 h; si respondió, no", () => {
  const silencio = bogota(14, 9);
  const dias = (n: number) => new Date(silencio.getTime() + n * 86_400_000);
  const base = { inicioDelSilencio: silencio, perdidoDias: TIEMPOS_INICIALES.perdidoDias, respondioEn: null, etapa: "CALIFICADO" };
  assert.equal(debePasarAPerdido({ ...base, ahora: dias(7.5) }), false, "el de 7 días acaba de salir");
  assert.equal(debePasarAPerdido({ ...base, ahora: dias(8.01) }), true);
  assert.equal(debePasarAPerdido({ ...base, ahora: dias(8.01), respondioEn: dias(7.2) }), false);
  assert.equal(debePasarAPerdido({ ...base, ahora: dias(9), etapa: "GANADO" }), false);
});

test("Recuperó con seguimiento: dice cuál paso la recuperó y se cuenta por paso", () => {
  const enviados = [
    { paso: "15 min", enviadoEn: bogota(14, 9, 15) },
    { paso: "1 h", enviadoEn: bogota(14, 10) },
  ];
  assert.equal(quienRecupero(enviados, bogota(14, 12))?.paso, "1 h");
  assert.equal(quienRecupero(enviados, bogota(14, 9, 30))?.paso, "15 min");
  assert.equal(quienRecupero(enviados, bogota(14, 9)), null, "escribió antes de que saliera alguno");
  assert.equal(textoDeLaRecuperacion("3 d"), "Recuperó con seguimiento: el de 3 d");

  const fila = (conversationId: string, paso: string, enviadoEn: Date, respondioEn: Date | null, inicio = bogota(14, 8)) => ({
    conversationId,
    inicioDelSilencio: inicio,
    paso,
    enviadoEn,
    respondioEn,
  });
  const cuenta = contarRecuperadosPorPaso([
    // Chat A: salieron el de 15 min y el de 1 h; ella contestó después del de 1 h.
    fila("A", "15 min", bogota(14, 9), bogota(14, 11)),
    fila("A", "1 h", bogota(14, 10), bogota(14, 11)),
    // Chat B: contestó tras el de 15 min.
    fila("B", "15 min", bogota(14, 9), bogota(14, 9, 40)),
    // Chat C: no contestó.
    fila("C", "15 min", bogota(14, 9), null),
    // Chat D: contestó tras el de 7 d.
    fila("D", "7 d", bogota(21, 9), bogota(21, 12), bogota(14, 8)),
  ]);
  assert.deepEqual(cuenta, { "1 h": 1, "15 min": 1, "7 d": 1 });
});

test("de fábrica el horario no restringe: el seguimiento programado sale en su minuto, también de noche o en domingo (issue 60)", () => {
  const domingoDeNoche = bogota(20, 23, 45);
  const programado = armarElSeguimientoProgramado({ plan: { tipo: "texto", texto: "Hola" }, paso: "15 min", ahora: domingoDeNoche });
  assert.equal(programado.executeAt.toISOString(), domingoDeNoche.toISOString());
});

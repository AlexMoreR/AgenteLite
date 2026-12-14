import assert from "node:assert/strict";
import { test } from "node:test";

import {
  armarNumeros,
  debePasarAPerdido,
  enHorarioLaboral,
  esVueltaDeLaHora,
  inicioDelDiaEnBogota,
  mandaLaFoto,
  respuestaConInteres,
  textoDelAvisoCaliente,
  toqueDelCalendario,
  yaSalioUnoHoy,
} from "./calendario";

// 2026-12-11 es viernes. 15:00 UTC = 10:00 en Bogotá.
const AHORA = new Date("2026-12-11T15:00:00.000Z");
const haceHoras = (h: number) => new Date(AHORA.getTime() - h * 3_600_000);
const haceDias = (d: number) => new Date(AHORA.getTime() - d * 86_400_000);

test("toque: menos de una hora de silencio no toca nada", () => {
  assert.equal(toqueDelCalendario(haceHoras(0.5), AHORA), null);
  assert.equal(toqueDelCalendario(null, AHORA), null);
});

test("toque: a la hora toca el de 1 hora (0) y no se repite", () => {
  assert.equal(toqueDelCalendario(haceHoras(1.2), AHORA), 0);
  assert.equal(toqueDelCalendario(haceHoras(5), AHORA), 0);
  assert.equal(toqueDelCalendario(haceHoras(5), AHORA, [0]), null);
});

test("toque: días 1, 3 y 7; con atraso sale solo el más avanzado y nunca una ráfaga", () => {
  assert.equal(toqueDelCalendario(haceDias(1.5), AHORA, [0]), 1);
  assert.equal(toqueDelCalendario(haceDias(3.2), AHORA, [0, 1]), 3);
  assert.equal(toqueDelCalendario(haceDias(3.2), AHORA, []), 3);
  assert.equal(toqueDelCalendario(haceDias(7.5), AHORA, [0, 1, 3]), 7);
  assert.equal(toqueDelCalendario(haceDias(7.5), AHORA, [0, 1, 3, 7]), null);
});

test("toque: no se vuelve atrás y pasado el día 10 no toca ninguno", () => {
  assert.equal(toqueDelCalendario(haceDias(4), AHORA, [3]), null);
  assert.equal(toqueDelCalendario(haceDias(11.5), AHORA, []), null);
});

test("horario laboral: lunes a sábado de 8 a. m. a 7 p. m. de Bogotá", () => {
  assert.equal(enHorarioLaboral(AHORA), true); // viernes 10:00
  assert.equal(enHorarioLaboral(new Date("2026-12-11T13:00:00.000Z")), true); // 8:00 en punto
  assert.equal(enHorarioLaboral(new Date("2026-12-11T12:59:00.000Z")), false); // 7:59
  assert.equal(enHorarioLaboral(new Date("2026-12-12T00:00:00.000Z")), false); // 7:00 p. m. viernes, ya cerró
  assert.equal(enHorarioLaboral(new Date("2026-12-13T16:00:00.000Z")), false); // domingo 11:00
  assert.equal(enHorarioLaboral(new Date("2026-12-12T16:00:00.000Z")), true); // sábado 11:00
});

test("la vuelta de la hora son los primeros minutos", () => {
  assert.equal(esVueltaDeLaHora(new Date("2026-12-11T15:00:00.000Z")), true);
  assert.equal(esVueltaDeLaHora(new Date("2026-12-11T15:04:59.000Z")), true);
  assert.equal(esVueltaDeLaHora(new Date("2026-12-11T15:05:00.000Z")), false);
  assert.equal(esVueltaDeLaHora(new Date("2026-12-11T15:30:00.000Z")), false);
});

test("máximo uno al día: cuenta el día de Bogotá, no el de UTC", () => {
  assert.equal(inicioDelDiaEnBogota(AHORA).toISOString(), "2026-12-11T05:00:00.000Z");
  assert.equal(yaSalioUnoHoy([haceHoras(2)], AHORA), true);
  assert.equal(yaSalioUnoHoy([haceHoras(11)], AHORA), false); // ayer en Bogotá
  assert.equal(yaSalioUnoHoy([], AHORA), false);
});

test("la foto del producto solo en el de 1 hora y solo si no contestó la bienvenida", () => {
  assert.equal(mandaLaFoto(0, false), true);
  assert.equal(mandaLaFoto(0, true), false);
  assert.equal(mandaLaFoto(0, null), false);
  assert.equal(mandaLaFoto(1, false), false);
});

test("perdido: solo el día 7 sin respuesta, 24 h después, y no si ya compró", () => {
  const base = { toqueEnviado: 7, enviadoEn: haceHoras(25), respondioEn: null, etapa: "CALIFICADO", ahora: AHORA };
  assert.equal(debePasarAPerdido(base), true);
  assert.equal(debePasarAPerdido({ ...base, enviadoEn: haceHoras(23) }), false);
  assert.equal(debePasarAPerdido({ ...base, respondioEn: haceHoras(2) }), false);
  assert.equal(debePasarAPerdido({ ...base, toqueEnviado: 3 }), false);
  assert.equal(debePasarAPerdido({ ...base, etapa: "GANADO" }), false);
  assert.equal(debePasarAPerdido({ ...base, etapa: "PERDIDO" }), false);
});

test("interés: precio, ganas de comprar o pedir fotos cuentan; un no claro gana siempre", () => {
  assert.equal(respuestaConInteres("Hola, cuánto vale?"), true);
  assert.equal(respuestaConInteres("sí, mándame las fotos"), true);
  assert.equal(respuestaConInteres("Sí"), true);
  assert.equal(respuestaConInteres("quiero comprarla"), true);
  assert.equal(respuestaConInteres("no gracias, ya no quiero"), false);
  assert.equal(respuestaConInteres("no me interesa, cuánto cuesta igual"), false);
  assert.equal(respuestaConInteres("jajaja"), false);
  assert.equal(respuestaConInteres("sino"), false);
  assert.equal(respuestaConInteres(""), false);
  assert.equal(respuestaConInteres(null), false);
});

test("el aviso a la asesora", () => {
  assert.equal(textoDelAvisoCaliente({ audio: false }), "Clienta caliente, contéstale ya");
  assert.equal(textoDelAvisoCaliente({ audio: true }), "Clienta caliente, mándale un audio");
});

test("números: solo cuentan los enviados", () => {
  const numeros = armarNumeros([
    { estado: "ENVIADO", respondioEn: AHORA, avisoCalienteEn: AHORA, compro: true },
    { estado: "ENVIADO", respondioEn: AHORA, avisoCalienteEn: null, compro: false },
    { estado: "ENVIADO", respondioEn: null, avisoCalienteEn: null, compro: false },
    { estado: "BLOQUEADO", respondioEn: null, avisoCalienteEn: null, compro: false },
    { estado: "FALLIDO", respondioEn: AHORA, avisoCalienteEn: AHORA, compro: true },
  ]);
  assert.deepEqual(numeros, { enviados: 3, respondieron: 2, calientes: 1, ventas: 1 });
});

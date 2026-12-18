import assert from "node:assert/strict";
import { test } from "node:test";

import {
  ENVIOS_POR_VUELTA,
  ENVIOS_POR_VUELTA_EL_PRIMER_DIA,
  armarNumeros,
  avisaALaAsesora,
  debePasarAPerdido,
  enHorarioLaboral,
  enviosPorVuelta,
  esNumeroDePrueba,
  esVueltaDeEscribir,
  saleFueraDeHorario,
  inicioDelDiaEnBogota,
  prendidoEnDelInterruptor,
  primerDiaDeEnvios,
  respuestaConInteres,
  silencioMasCortoEnMinutos,
  textoDelAvisoCaliente,
  toquePorEtapa,
  yaSalioUnoHoy,
} from "./calendario";
import { TIEMPOS_INICIALES, codigoDelToque, type TiemposPorEtapa } from "./tiempos";

// 2026-12-11 es viernes. 15:00 UTC = 10:00 en Bogotá.
const AHORA = new Date("2026-12-11T15:00:00.000Z");
const haceMin = (m: number) => new Date(AHORA.getTime() - m * 60_000);
const haceHoras = (h: number) => new Date(AHORA.getTime() - h * 3_600_000);
const haceDias = (d: number) => new Date(AHORA.getTime() - d * 86_400_000);
// Listas distintas por etapa: el calendario las soporta aunque desde el 14-dic-2026 la pantalla guarde una sola lista
// para las 3 (ver el test "tiempos de fábrica" abajo).
const T: TiemposPorEtapa = {
  etapas: {
    1: [
      { valor: 15, unidad: "min" },
      { valor: 1, unidad: "h" },
      { valor: 1, unidad: "d" },
      { valor: 3, unidad: "d" },
    ],
    2: [
      { valor: 1, unidad: "h" },
      { valor: 1, unidad: "d" },
      { valor: 3, unidad: "d" },
    ],
    3: [
      { valor: 1, unidad: "h" },
      { valor: 1, unidad: "d" },
      { valor: 3, unidad: "d" },
    ],
  },
  perdidoDias: 7,
};
const codigo = (etapa: 1 | 2 | 3, posicion: number) => codigoDelToque(etapa, posicion);

test("etapa 1: 15 min, 1 h, 1 día y 3 días; antes de 15 min no toca nada", () => {
  assert.equal(toquePorEtapa(1, T, haceMin(10), AHORA), null);
  assert.equal(toquePorEtapa(1, T, null, AHORA), null);
  assert.equal(toquePorEtapa(1, T, haceMin(16), AHORA)?.codigo, codigo(1, 1));
  assert.equal(toquePorEtapa(1, T, haceMin(61), AHORA)?.codigo, codigo(1, 2));
  assert.equal(toquePorEtapa(1, T, haceDias(1.2), AHORA)?.codigo, codigo(1, 3));
  assert.equal(toquePorEtapa(1, T, haceDias(3.1), AHORA)?.codigo, codigo(1, 4));
});

test("etapas 2 y 3: empiezan a la hora (no a los 15 min) y siguen 1 día y 3 días", () => {
  for (const etapa of [2, 3] as const) {
    assert.equal(toquePorEtapa(etapa, T, haceMin(30), AHORA), null);
    assert.equal(toquePorEtapa(etapa, T, haceMin(70), AHORA)?.codigo, codigo(etapa, 1));
    assert.equal(toquePorEtapa(etapa, T, haceDias(1.5), AHORA)?.codigo, codigo(etapa, 2));
    assert.equal(toquePorEtapa(etapa, T, haceDias(3.5), AHORA)?.codigo, codigo(etapa, 3));
  }
});

test("un toque no se repite, con atraso sale solo el más avanzado y no se vuelve atrás", () => {
  assert.equal(toquePorEtapa(1, T, haceMin(20), AHORA, [codigo(1, 1)]), null);
  assert.equal(toquePorEtapa(2, T, haceDias(3.2), AHORA, [])?.codigo, codigo(2, 3));
  assert.equal(toquePorEtapa(2, T, haceDias(3.2), AHORA, [codigo(2, 1), codigo(2, 2)])?.codigo, codigo(2, 3));
  assert.equal(toquePorEtapa(2, T, haceDias(3.2), AHORA, [codigo(2, 3)]), null);
  assert.equal(toquePorEtapa(1, T, haceDias(1.5), AHORA, [codigo(1, 4)]), null);
});

test("si el chat cambia de etapa, lo ya visto se compara por tiempo (no por posición)", () => {
  // En la etapa 1 ya salió el de 1 día (posición 3); en la 2 el de 1 día es la posición 2 y no se repite.
  assert.equal(toquePorEtapa(2, T, haceDias(1.5), AHORA, [codigo(1, 3)]), null);
  // El de 3 días de la etapa 2 sí toca después.
  assert.equal(toquePorEtapa(2, T, haceDias(3.5), AHORA, [codigo(1, 3)])?.codigo, codigo(2, 3));
});

test("los códigos viejos (0, 1, 3, 7) no estorban", () => {
  assert.equal(toquePorEtapa(2, T, haceMin(70), AHORA, [0, 1, 3, 7])?.codigo, codigo(2, 1));
});

test("al llegar a Perdido ya no toca ningún toque", () => {
  assert.equal(toquePorEtapa(2, T, haceDias(6.9), AHORA)?.codigo, codigo(2, 3));
  assert.equal(toquePorEtapa(2, T, haceDias(7.1), AHORA), null);
});

test("tiempos cambiados: un solo tiempo, o un perdido más largo", () => {
  const propios = { etapas: { 1: [{ valor: 2, unidad: "h" as const }], 2: T.etapas[2], 3: T.etapas[3] }, perdidoDias: 10 };
  assert.equal(toquePorEtapa(1, propios, haceMin(61), AHORA), null);
  assert.equal(toquePorEtapa(1, propios, haceHoras(2.1), AHORA)?.codigo, codigo(1, 1));
  assert.equal(toquePorEtapa(2, propios, haceDias(8), AHORA)?.codigo, codigo(2, 3));
  assert.equal(silencioMasCortoEnMinutos(T), 15);
});

test("solo la etapa 3 avisa a la asesora", () => {
  assert.equal(avisaALaAsesora(3), true);
  assert.equal(avisaALaAsesora(2), false);
  assert.equal(avisaALaAsesora(1), false);
});

test("horario laboral: lunes a sábado de 8 a. m. a 7 p. m. de Bogotá", () => {
  assert.equal(enHorarioLaboral(AHORA), true); // viernes 10:00
  assert.equal(enHorarioLaboral(new Date("2026-12-11T13:00:00.000Z")), true); // 8:00 en punto
  assert.equal(enHorarioLaboral(new Date("2026-12-11T12:59:00.000Z")), false); // 7:59
  assert.equal(enHorarioLaboral(new Date("2026-12-12T00:00:00.000Z")), false); // 7:00 p. m. viernes, ya cerró
  assert.equal(enHorarioLaboral(new Date("2026-12-13T16:00:00.000Z")), false); // domingo 11:00
  assert.equal(enHorarioLaboral(new Date("2026-12-12T16:00:00.000Z")), true); // sábado 11:00
});

test("escribe cada 5 minutos", () => {
  assert.equal(esVueltaDeEscribir(new Date("2026-12-11T15:00:00.000Z")), true);
  assert.equal(esVueltaDeEscribir(new Date("2026-12-11T15:15:30.000Z")), true);
  assert.equal(esVueltaDeEscribir(new Date("2026-12-11T15:07:00.000Z")), false);
});

test("máximo uno al día: cuenta el día de Bogotá, no el de UTC", () => {
  assert.equal(inicioDelDiaEnBogota(AHORA).toISOString(), "2026-12-11T05:00:00.000Z");
  assert.equal(yaSalioUnoHoy([haceHoras(2)], AHORA), true);
  assert.equal(yaSalioUnoHoy([haceHoras(11)], AHORA), false); // ayer en Bogotá
  assert.equal(yaSalioUnoHoy([], AHORA), false);
});

test("perdido: a los X días de silencio sin respuesta, y no si ya compró", () => {
  const base = { inicioDelSilencio: haceDias(7.2), perdidoDias: 7, respondioEn: null, etapa: "CALIFICADO", ahora: AHORA };
  assert.equal(debePasarAPerdido(base), true);
  assert.equal(debePasarAPerdido({ ...base, inicioDelSilencio: haceDias(6.5) }), false);
  assert.equal(debePasarAPerdido({ ...base, perdidoDias: 10 }), false);
  assert.equal(debePasarAPerdido({ ...base, respondioEn: haceHoras(2) }), false);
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

test("tiempos de fábrica: el primero según el grupo (15 min bienvenida, 1 h conversando o cotización), después 3 y 7 días", () => {
  // Etapa 1 (solo bienvenida): 15 min, 3 días, 7 días.
  assert.equal(toquePorEtapa(1, TIEMPOS_INICIALES, haceMin(10), AHORA), null);
  assert.equal(toquePorEtapa(1, TIEMPOS_INICIALES, haceMin(16), AHORA)?.codigo, codigo(1, 1));
  assert.equal(toquePorEtapa(1, TIEMPOS_INICIALES, haceDias(1.1), AHORA)?.codigo, codigo(1, 1));
  assert.equal(toquePorEtapa(1, TIEMPOS_INICIALES, haceDias(3.1), AHORA)?.codigo, codigo(1, 2));
  assert.equal(toquePorEtapa(1, TIEMPOS_INICIALES, haceDias(7.1), AHORA)?.codigo, codigo(1, 3));
  // Etapas 2 y 3 (venía conversando): nada a los 16 min, el primero a la 1 h.
  for (const etapa of [2, 3] as const) {
    assert.equal(toquePorEtapa(etapa, TIEMPOS_INICIALES, haceMin(16), AHORA), null);
    assert.equal(toquePorEtapa(etapa, TIEMPOS_INICIALES, haceMin(61), AHORA)?.codigo, codigo(etapa, 1));
    assert.equal(toquePorEtapa(etapa, TIEMPOS_INICIALES, haceDias(3.1), AHORA)?.codigo, codigo(etapa, 2));
    assert.equal(toquePorEtapa(etapa, TIEMPOS_INICIALES, haceDias(7.1), AHORA)?.codigo, codigo(etapa, 3));
  }
});

test("tope del primer día: 5 por vuelta el primer día laboral después de prenderlo, 20 desde el siguiente", () => {
  // Lunes 14-dic-2026, 7:16 p. m. de Bogotá (00:16 UTC del martes): ya cerró, el primer día es el martes 15.
  const prendido = new Date("2026-12-15T00:16:00Z");
  assert.equal(prendidoEnDelInterruptor(JSON.stringify({ activo: true, prendidoEn: prendido.toISOString() }))?.getTime(), prendido.getTime());
  assert.equal(prendidoEnDelInterruptor(JSON.stringify({ activo: true })), null);
  assert.equal(prendidoEnDelInterruptor(JSON.stringify({ activo: false, prendidoEn: prendido.toISOString() })), null);
  assert.equal(prendidoEnDelInterruptor("basura"), null);
  assert.equal(primerDiaDeEnvios(prendido).toISOString(), "2026-12-15T05:00:00.000Z");
  assert.equal(enviosPorVuelta(prendido, new Date("2026-12-15T13:00:00Z")), ENVIOS_POR_VUELTA_EL_PRIMER_DIA); // martes 8 a. m.
  assert.equal(enviosPorVuelta(prendido, new Date("2026-12-15T23:59:00Z")), ENVIOS_POR_VUELTA_EL_PRIMER_DIA);
  assert.equal(enviosPorVuelta(prendido, new Date("2026-12-16T13:00:00Z")), ENVIOS_POR_VUELTA); // miércoles
  // Prendido un sábado a las 8 p. m.: el domingo no escribe, el primer día es el lunes.
  assert.equal(primerDiaDeEnvios(new Date("2026-12-20T01:00:00Z")).toISOString(), "2026-12-21T05:00:00.000Z");
  // Prendido un martes a las 10 a. m.: ese mismo martes.
  assert.equal(primerDiaDeEnvios(new Date("2026-12-15T15:00:00Z")).toISOString(), "2026-12-15T05:00:00.000Z");
  // Sin fecha (prendido antes de esto): el tope de siempre.
  assert.equal(enviosPorVuelta(null, new Date("2026-12-15T13:00:00Z")), ENVIOS_POR_VUELTA);
});

test("números de prueba: el 305 712 7409 y el 319 689 2277, con o sin 57; una clienta no", () => {
  assert.equal(esNumeroDePrueba("573057127409"), true);
  assert.equal(esNumeroDePrueba("3057127409"), true);
  assert.equal(esNumeroDePrueba("+57 319 689 2277"), true);
  assert.equal(esNumeroDePrueba("573102855199"), false);
  assert.equal(esNumeroDePrueba(null), false);
  assert.equal(esNumeroDePrueba("2277"), false);
});

test("fuera del horario: el de los 15 minutos sale si está fresco; los demás toques y los vencidos de la tarde, no", () => {
  const ahora = new Date("2026-12-15T02:30:00Z"); // lunes 9:30 p. m. en Colombia
  const hace = (minutos: number) => new Date(ahora.getTime() - minutos * 60_000);
  const clienta = "573102855199";
  assert.equal(saleFueraDeHorario({ toque: 11, inicioDelSilencio: hace(16), telefono: clienta }, ahora), true);
  assert.equal(saleFueraDeHorario({ toque: 11, inicioDelSilencio: hace(60), telefono: clienta }, ahora), true);
  assert.equal(saleFueraDeHorario({ toque: 11, inicioDelSilencio: hace(180), telefono: clienta }, ahora), false);
  assert.equal(saleFueraDeHorario({ toque: 12, inicioDelSilencio: hace(16), telefono: clienta }, ahora), false);
  assert.equal(saleFueraDeHorario({ toque: 21, inicioDelSilencio: hace(65), telefono: clienta }, ahora), false);
  assert.equal(saleFueraDeHorario({ toque: 13, inicioDelSilencio: hace(3000), telefono: "573057127409" }, ahora), true);
});

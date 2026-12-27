import assert from "node:assert/strict";
import { test } from "node:test";

import {
  ENVIOS_POR_VUELTA,
  ENVIOS_POR_VUELTA_EL_PRIMER_DIA,
  armarNumeros,
  avisaALaAsesora,
  corteDeAtrasados,
  debePasarAPerdido,
  enHorarioLaboral,
  enviosPorVuelta,
  esNumeroDePrueba,
  esVueltaDeEscribir,
  horaDeSalida,
  horaProgramadaDelToque,
  programadoPara,
  MINUTOS_ENTRE_VUELTAS,
  ENVIOS_A_LA_VEZ,
  saleFueraDeHorario,
  minutosDelToque,
  minutosDelMasAvanzado,
  respetaLaDistancia,
  toqueSaleAhora,
  inicioDelDiaEnBogota,
  prendidoEnDelInterruptor,
  primerDiaDeEnvios,
  respuestaConInteres,
  silencioMasCortoEnMinutos,
  textoDelAvisoCaliente,
  toquePorEtapa,
  yaSalioUnoHoy,
} from "./calendario";
import { TIEMPOS_INICIALES, armarTiempos, codigoDelToque, type TiemposPorEtapa } from "./tiempos";

// Estas pruebas miran el horario, no los tiempos de fábrica (15 min / 1 h / 3 d / 7 d desde #58): usan 1 y 3 días.
const TIEMPOS_DE_1_Y_3_DIAS = armarTiempos({
  primeroBienvenida: { valor: 15, unidad: "min" },
  primeroConversando: { valor: 1, unidad: "h" },
  despues: [
    { valor: 1, unidad: "d" },
    { valor: 3, unidad: "d" },
  ],
  perdidoDias: 7,
});
import {
  HORARIO_DE_FABRICA,
  HORARIO_LUNES_A_SABADO,
  diasDeLaSemana,
  esSinRestriccion,
  textoCortoDelHorario,
  erroresDelHorario,
  leerHorarioCrudo,
  mismoHorario,
  numeroDelDia,
  textoDeLaHora,
  textoDelHorario,
  type HorarioDelAgente,
} from "./horario";
import { horaDelMensaje } from "./ordenes";

// El horario de antes del issue 60 (lunes a sábado): las pruebas que miran el domingo apagado lo pasan explícito.
const LS = HORARIO_LUNES_A_SABADO;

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

test("horario de lunes a sábado (el de antes del issue 60): de 8 a. m. a 7 p. m. de Bogotá", () => {
  assert.equal(enHorarioLaboral(AHORA, LS), true); // viernes 10:00
  assert.equal(enHorarioLaboral(new Date("2026-12-11T13:00:00.000Z"), LS), true); // 8:00 en punto
  assert.equal(enHorarioLaboral(new Date("2026-12-11T12:59:00.000Z"), LS), false); // 7:59
  assert.equal(enHorarioLaboral(new Date("2026-12-12T00:00:00.000Z"), LS), false); // 7:00 p. m. viernes, ya cerró
  assert.equal(enHorarioLaboral(new Date("2026-12-13T16:00:00.000Z"), LS), false); // domingo 11:00
  assert.equal(enHorarioLaboral(new Date("2026-12-12T16:00:00.000Z"), LS), true); // sábado 11:00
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

test("tiempos de fábrica: 15 min, 1 h, 3 días y 7 días para todas (Alexander, 22-dic-2026)", () => {
  for (const etapa of [1, 2, 3] as const) {
    assert.equal(toquePorEtapa(etapa, TIEMPOS_INICIALES, haceMin(10), AHORA), null);
    assert.equal(toquePorEtapa(etapa, TIEMPOS_INICIALES, haceMin(16), AHORA)?.codigo, codigo(etapa, 1));
    assert.equal(toquePorEtapa(etapa, TIEMPOS_INICIALES, haceMin(61), AHORA, [codigo(etapa, 1)])?.codigo, codigo(etapa, 2));
    assert.equal(toquePorEtapa(etapa, TIEMPOS_INICIALES, haceDias(1.1), AHORA)?.codigo, codigo(etapa, 2));
    assert.equal(toquePorEtapa(etapa, TIEMPOS_INICIALES, haceDias(3.1), AHORA)?.codigo, codigo(etapa, 3));
    assert.equal(toquePorEtapa(etapa, TIEMPOS_INICIALES, haceDias(7.1), AHORA)?.codigo, codigo(etapa, 4));
  }
});

test("tope del primer día: 5 por vuelta el primer día laboral después de prenderlo, 20 desde el siguiente", () => {
  // Lunes 14-dic-2026, 7:16 p. m. de Bogotá (00:16 UTC del martes): ya cerró, el primer día es el martes 15.
  const prendido = new Date("2026-12-15T00:16:00Z");
  assert.equal(prendidoEnDelInterruptor(JSON.stringify({ activo: true, prendidoEn: prendido.toISOString() }))?.getTime(), prendido.getTime());
  assert.equal(prendidoEnDelInterruptor(JSON.stringify({ activo: true })), null);
  assert.equal(prendidoEnDelInterruptor(JSON.stringify({ activo: false, prendidoEn: prendido.toISOString() })), null);
  assert.equal(prendidoEnDelInterruptor("basura"), null);
  assert.equal(primerDiaDeEnvios(prendido, LS).toISOString(), "2026-12-15T05:00:00.000Z");
  assert.equal(enviosPorVuelta(prendido, new Date("2026-12-15T13:00:00Z"), LS), ENVIOS_POR_VUELTA_EL_PRIMER_DIA); // martes 8 a. m.
  assert.equal(enviosPorVuelta(prendido, new Date("2026-12-15T23:59:00Z"), LS), ENVIOS_POR_VUELTA_EL_PRIMER_DIA);
  assert.equal(enviosPorVuelta(prendido, new Date("2026-12-16T13:00:00Z"), LS), ENVIOS_POR_VUELTA); // miércoles
  // Prendido un sábado a las 8 p. m.: el domingo no escribe, el primer día es el lunes.
  assert.equal(primerDiaDeEnvios(new Date("2026-12-20T01:00:00Z"), LS).toISOString(), "2026-12-21T05:00:00.000Z");
  // Prendido un martes a las 10 a. m.: ese mismo martes.
  assert.equal(primerDiaDeEnvios(new Date("2026-12-15T15:00:00Z"), LS).toISOString(), "2026-12-15T05:00:00.000Z");
  // Sin fecha (prendido antes de esto): el tope de siempre.
  assert.equal(enviosPorVuelta(null, new Date("2026-12-15T13:00:00Z"), LS), ENVIOS_POR_VUELTA);
});

test("números de prueba: el 305 712 7409 y el 319 689 2277, con o sin 57; una clienta no", () => {
  assert.equal(esNumeroDePrueba("573057127409"), true);
  assert.equal(esNumeroDePrueba("3057127409"), true);
  assert.equal(esNumeroDePrueba("+57 319 689 2277"), true);
  assert.equal(esNumeroDePrueba("573102855199"), false);
  assert.equal(esNumeroDePrueba(null), false);
  assert.equal(esNumeroDePrueba("2277"), false);
});


test("el reloj escribe en cada minuto: ya no hay vuelta de cada 5 minutos", () => {
  assert.equal(MINUTOS_ENTRE_VUELTAS, 1);
  for (const minuto of ["00", "01", "07", "15", "59"]) {
    assert.equal(esVueltaDeEscribir(new Date(`2026-12-11T15:${minuto}:30.000Z`)), true);
  }
  assert.ok(ENVIOS_A_LA_VEZ > 1);
  assert.ok(ENVIOS_POR_VUELTA >= 20); // 20 chats que se vencen juntos salen en la misma vuelta
});

test("fuera del horario no sale nada a una clienta, ni el de los 15 minutos; los números de prueba sí", () => {
  const clienta = "573102855199";
  assert.equal(saleFueraDeHorario({ telefono: clienta }), false);
  assert.equal(saleFueraDeHorario({ telefono: "573057127409" }), true);
});

test("horaDeSalida: en horario sale en su minuto; de noche o en domingo, a las 8:00 a. m. del siguiente día hábil", () => {
  const sale = (iso: string) => horaDeSalida(new Date(iso), LS).toISOString();
  assert.equal(sale("2026-12-11T15:15:00Z"), "2026-12-11T15:15:00.000Z"); // viernes 10:15, en su minuto
  assert.equal(sale("2026-12-11T23:59:00Z"), "2026-12-11T23:59:00.000Z"); // viernes 6:59 p. m., aún en horario
  assert.equal(sale("2026-12-12T00:00:00Z"), "2026-12-12T13:00:00.000Z"); // viernes 7:00 p. m. -> sábado 8:00
  assert.equal(sale("2026-12-12T06:30:00Z"), "2026-12-12T13:00:00.000Z"); // viernes 1:30 a. m. de madrugada (sábado) -> 8:00 del mismo día
  assert.equal(sale("2026-12-13T01:00:00Z"), "2026-12-14T13:00:00.000Z"); // sábado 8:00 p. m. -> lunes 8:00 (domingo no)
  assert.equal(sale("2026-12-13T16:00:00Z"), "2026-12-14T13:00:00.000Z"); // domingo 11:00 -> lunes 8:00
});

test("nada de lo programado cae entre las 7 p. m. y las 8 a. m. ni en domingo (cada 7 minutos durante dos semanas)", () => {
  const inicio = new Date("2026-12-11T00:00:00Z").getTime();
  for (let minutos = 0; minutos < 14 * 24 * 60; minutos += 7) {
    const salida = horaDeSalida(new Date(inicio + minutos * 60_000), LS);
    assert.equal(enHorarioLaboral(salida, LS), true, salida.toISOString());
    assert.ok(salida.getTime() >= inicio + minutos * 60_000);
  }
});

test("20 clientas que llegan juntas reciben su seguimiento de 15 minutos en el minuto 15 (no uno cada 5 minutos)", () => {
  const llegada = new Date("2026-12-11T15:00:00Z"); // viernes 10:00 a. m.
  const salidas = Array.from({ length: 20 }, () => programadoPara(llegada, 15).getTime());
  assert.ok(salidas.every((salida) => salida === llegada.getTime() + 15 * 60_000));
  // Con el reloj cada minuto, todas salen en la vuelta del minuto 15, con tope por vuelta de sobra.
  assert.ok(esVueltaDeEscribir(new Date(salidas[0])));
  assert.ok(ENVIOS_POR_VUELTA >= salidas.length);
});

test("una clienta que escribe a las 6:50 p. m. recibe el de 15 minutos a las 7:05 p. m., no al otro día (issue 60)", () => {
  const llegada = new Date("2026-12-11T23:50:00Z"); // viernes 6:50 p. m.
  assert.equal(horaProgramadaDelToque(codigoDelToque(1, 1), llegada, TIEMPOS_INICIALES, LS)?.toISOString(), "2026-12-12T00:05:00.000Z");
  // Un horario limitado solo corre lo genérico (y los de días): programadoPara sin saber el toque usa el horario tal cual.
  assert.equal(programadoPara(llegada, 15, LS).toISOString(), "2026-12-12T13:00:00.000Z");
});

test("horaProgramadaDelToque lee el tiempo de la etapa del toque; un código viejo no tiene hora", () => {
  const silencio = new Date("2026-12-11T15:00:00Z");
  assert.equal(horaProgramadaDelToque(codigoDelToque(1, 1), silencio, TIEMPOS_INICIALES)?.toISOString(), "2026-12-11T15:15:00.000Z");
  assert.equal(horaProgramadaDelToque(7, silencio, TIEMPOS_INICIALES), null);
});

/* ------------------------------------------------------------------------------------------------
   El horario como ajuste del negocio (20-dic-2026): se cambia por MCP y calendario.ts lo recibe.
------------------------------------------------------------------------------------------------ */

// "Que también envíe los domingos de 9 a 6": todos los días, de 9 a. m. a 6 p. m.
const CON_DOMINGOS: HorarioDelAgente = { dias: [0, 1, 2, 3, 4, 5, 6], desdeHora: 9, hastaHora: 18 };

test("horario de fábrica (issue 60): sin restricción, todos los días a cualquier hora", () => {
  assert.deepEqual(HORARIO_DE_FABRICA, { dias: [0, 1, 2, 3, 4, 5, 6], desdeHora: 0, hastaHora: 24 });
  assert.ok(esSinRestriccion(HORARIO_DE_FABRICA));
  assert.ok(!esSinRestriccion(LS));
  assert.equal(textoDelHorario(LS), "De lunes a sábado, de 8 a. m. a 7 p. m. (hora de Colombia)");
  // Sin pasar horario, el calendario usa el de fábrica: cualquier día y cualquier hora.
  assert.equal(enHorarioLaboral(new Date("2026-12-20T16:00:00.000Z")), true); // domingo 11:00
  assert.equal(enHorarioLaboral(new Date("2026-12-21T08:00:00.000Z")), true); // lunes 3:00 a. m.
  assert.equal(enHorarioLaboral(new Date("2026-12-20T16:00:00.000Z"), LS), false); // con lunes a sábado, el domingo no
});

test("con los domingos de 9 a 6: escribe el domingo, y fuera de 9 a 6 no escribe ningún día", () => {
  assert.equal(textoDelHorario(CON_DOMINGOS), "Todos los días, de 9 a. m. a 6 p. m. (hora de Colombia)");
  assert.equal(enHorarioLaboral(new Date("2026-12-13T16:00:00.000Z"), CON_DOMINGOS), true); // domingo 11:00
  assert.equal(enHorarioLaboral(new Date("2026-12-13T14:00:00.000Z"), CON_DOMINGOS), true); // domingo 9:00 en punto
  assert.equal(enHorarioLaboral(new Date("2026-12-13T13:59:00.000Z"), CON_DOMINGOS), false); // domingo 8:59
  assert.equal(enHorarioLaboral(new Date("2026-12-13T22:59:00.000Z"), CON_DOMINGOS), true); // domingo 5:59 p. m.
  assert.equal(enHorarioLaboral(new Date("2026-12-13T23:00:00.000Z"), CON_DOMINGOS), false); // domingo 6:00 p. m., ya cerró
  assert.equal(enHorarioLaboral(new Date("2026-12-11T13:30:00.000Z"), CON_DOMINGOS), false); // viernes 8:30: antes abría a las 8
  assert.equal(enHorarioLaboral(new Date("2026-12-11T23:30:00.000Z"), CON_DOMINGOS), false); // viernes 6:30 p. m.
});

test("lo que se vence fuera del horario sale al inicio del siguiente día permitido", () => {
  const sabadoNoche = new Date("2026-12-13T00:00:00.000Z"); // sábado 7:00 p. m.
  // De fábrica el domingo está apagado: sale el lunes a las 8:00.
  assert.equal(horaDeSalida(sabadoNoche, LS).toISOString(), "2026-12-14T13:00:00.000Z");
  // Con domingos: sale el domingo a las 9:00.
  assert.equal(horaDeSalida(sabadoNoche, CON_DOMINGOS).toISOString(), "2026-12-13T14:00:00.000Z");
  // Antes de abrir el mismo día: a la hora de inicio de ese día.
  assert.equal(horaDeSalida(new Date("2026-12-11T13:30:00.000Z"), CON_DOMINGOS).toISOString(), "2026-12-11T14:00:00.000Z");
  // Solo lunes, miércoles y viernes: un martes a las 10:00 pasa al miércoles a las 8:00.
  const lmv: HorarioDelAgente = { dias: [1, 3, 5], desdeHora: 8, hastaHora: 19 };
  assert.equal(textoDelHorario(lmv), "De lunes, miércoles y viernes, de 8 a. m. a 7 p. m. (hora de Colombia)");
  assert.equal(horaDeSalida(new Date("2026-12-15T15:00:00.000Z"), lmv).toISOString(), "2026-12-16T13:00:00.000Z");
  // Un solo día (domingo): del lunes salta seis días.
  const soloDomingo: HorarioDelAgente = { dias: [0], desdeHora: 10, hastaHora: 12 };
  assert.equal(horaDeSalida(new Date("2026-12-14T15:00:00.000Z"), soloDomingo).toISOString(), "2026-12-20T15:00:00.000Z");
});

test("con cualquier horario guardado, nada de lo programado cae fuera de él (cada 7 minutos durante dos semanas)", () => {
  const inicio = new Date("2026-12-11T00:00:00Z").getTime();
  for (const horario of [CON_DOMINGOS, { dias: [1, 3, 5], desdeHora: 6, hastaHora: 22 }, { dias: [0], desdeHora: 0, hastaHora: 24 }]) {
    for (let minutos = 0; minutos < 14 * 24 * 60; minutos += 7) {
      const salida = horaDeSalida(new Date(inicio + minutos * 60_000), horario);
      assert.equal(enHorarioLaboral(salida, horario), true, `${JSON.stringify(horario)} ${salida.toISOString()}`);
      assert.ok(salida.getTime() >= inicio + minutos * 60_000);
    }
  }
});

test("los seguimientos programados y el primer día después de prenderlo siguen el horario guardado", () => {
  const sabado650 = new Date("2026-12-12T23:50:00Z"); // sábado 6:50 p. m.
  assert.equal(programadoPara(sabado650, 15, LS).toISOString(), "2026-12-14T13:00:00.000Z"); // lunes 8:00
  assert.equal(programadoPara(sabado650, 15, CON_DOMINGOS).toISOString(), "2026-12-13T14:00:00.000Z"); // domingo 9:00
  // El de 15 minutos no mira el horario (issue 60): sábado 7:05 p. m. El de 1 día sí: el domingo a la misma hora
  // (6:50 p. m.) cae fuera de 9 a 6, así que pasa al lunes a las 9:00.
  assert.equal(horaProgramadaDelToque(codigoDelToque(1, 1), sabado650, TIEMPOS_INICIALES, CON_DOMINGOS)?.toISOString(), "2026-12-13T00:05:00.000Z");
  assert.equal(horaProgramadaDelToque(codigoDelToque(1, 2), sabado650, TIEMPOS_DE_1_Y_3_DIAS, CON_DOMINGOS)?.toISOString(), "2026-12-14T14:00:00.000Z");
  // Prendido el sábado a las 8 p. m.: de fábrica el primer día es el lunes; con domingos, el domingo.
  const prendido = new Date("2026-12-20T01:00:00Z");
  assert.equal(primerDiaDeEnvios(prendido, LS).toISOString(), "2026-12-21T05:00:00.000Z");
  assert.equal(primerDiaDeEnvios(prendido, CON_DOMINGOS).toISOString(), "2026-12-20T05:00:00.000Z");
  assert.equal(enviosPorVuelta(prendido, new Date("2026-12-20T15:00:00Z"), CON_DOMINGOS), ENVIOS_POR_VUELTA_EL_PRIMER_DIA);
  assert.equal(enviosPorVuelta(prendido, new Date("2026-12-21T15:00:00Z"), CON_DOMINGOS), ENVIOS_POR_VUELTA);
});

test("los mensajes de una orden dada de noche salen al abrir según el horario guardado", () => {
  const sabadoNoche = new Date("2026-12-13T01:00:00.000Z"); // sábado 8:00 p. m.
  assert.equal(horaDelMensaje(sabadoNoche, 0, "573001112233", LS).toISOString(), "2026-12-14T13:00:00.000Z"); // lunes 8:00
  assert.equal(horaDelMensaje(sabadoNoche, 0, "573001112233", CON_DOMINGOS).toISOString(), "2026-12-13T14:00:00.000Z"); // domingo 9:00
  assert.equal(horaDelMensaje(sabadoNoche, 5, "573001112233", CON_DOMINGOS).toISOString(), "2026-12-13T14:01:00.000Z");
  assert.equal(horaDelMensaje(sabadoNoche, 0, "573196892277", CON_DOMINGOS).getTime(), sabadoNoche.getTime()); // número de prueba
});

test("el horario guardado se lee y se valida: días por nombre, al menos uno, y la hora de fin después de la de inicio", () => {
  assert.equal(numeroDelDia("Sábado"), 6);
  assert.equal(numeroDelDia("miercoles"), 3);
  assert.equal(numeroDelDia("DOM"), 0);
  assert.equal(numeroDelDia("ma"), null);
  assert.equal(numeroDelDia("feriado"), null);
  assert.deepEqual(leerHorarioCrudo({ dias: ["domingo", "lunes", 2, "lunes"], desdeHora: 9, hastaHora: 18 }), { dias: [1, 2, 0], desdeHora: 9, hastaHora: 18 });
  assert.equal(leerHorarioCrudo({ dias: ["feriado"], desdeHora: 9, hastaHora: 18 }), null);
  assert.equal(leerHorarioCrudo("lunes a sábado"), null);
  assert.deepEqual(erroresDelHorario(HORARIO_DE_FABRICA), []);
  assert.deepEqual(erroresDelHorario(CON_DOMINGOS), []);
  assert.equal(erroresDelHorario({ dias: [], desdeHora: 8, hastaHora: 19 }).length, 1);
  assert.equal(erroresDelHorario({ dias: [1], desdeHora: 18, hastaHora: 9 }).length, 1);
  assert.equal(erroresDelHorario({ dias: [1], desdeHora: 8, hastaHora: 25 }).length, 1);
  assert.equal(erroresDelHorario({ dias: [1], desdeHora: 8.5, hastaHora: 19 }).length, 1);
  assert.ok(mismoHorario({ dias: [0, 1], desdeHora: 9, hastaHora: 18 }, { dias: [1, 0], desdeHora: 9, hastaHora: 18 }));
  assert.ok(!mismoHorario(HORARIO_DE_FABRICA, CON_DOMINGOS));
  assert.deepEqual(
    diasDeLaSemana(LS).map((d) => `${d.dia}:${d.prendido ? "sí" : "no"}`),
    ["lunes:sí", "martes:sí", "miércoles:sí", "jueves:sí", "viernes:sí", "sábado:sí", "domingo:no"],
  );
  assert.equal(textoDeLaHora(12), "12 m.");
  assert.equal(textoDeLaHora(24), "medianoche");
});

/* ------------------------------------------------------------------------------------------------
   Issue 60 (comentario del 20-dic-2026, 5:06 p. m.): los de 15 minutos y 1 hora salen sin restricción, a cualquier hora
   y cualquier día; los de días, a la misma hora en que escribió la clienta. Ninguno queda vencido sin salir.
------------------------------------------------------------------------------------------------ */

const T60 = TIEMPOS_DE_1_Y_3_DIAS; // 15 min (bienvenida) / 1 h (conversando), después 1 día y 3 días
const DE_15 = codigoDelToque(1, 1);
const DE_1_HORA = codigoDelToque(2, 1);
const DE_1_DIA = codigoDelToque(1, 2);
const DE_3_DIAS = codigoDelToque(1, 3);
const CLIENTA = "573001112233";

test("un lead que escribe el domingo a las 3 p. m. recibe el de 15 minutos a las 3:15 p. m. del domingo", () => {
  const domingo3pm = new Date("2026-12-20T20:00:00.000Z");
  const domingo315 = "2026-12-20T20:15:00.000Z";
  assert.equal(horaProgramadaDelToque(DE_15, domingo3pm, T60)?.toISOString(), domingo315);
  assert.equal(toqueSaleAhora({ toque: DE_15, telefono: CLIENTA }, new Date(domingo315), HORARIO_DE_FABRICA, T60), true);
  // Aunque el negocio limite el horario a lunes a sábado de 8 a 7, el de 15 minutos sale igual a las 3:15 p. m. del domingo.
  assert.equal(horaProgramadaDelToque(DE_15, domingo3pm, T60, LS)?.toISOString(), domingo315);
  assert.equal(toqueSaleAhora({ toque: DE_15, telefono: CLIENTA }, new Date(domingo315), LS, T60), true);
});

test("15 minutos y 1 hora: sin restricción, a cualquier hora y cualquier día (también de noche)", () => {
  const domingo1050pm = new Date("2026-12-21T03:50:00.000Z"); // domingo 10:50 p. m.
  assert.equal(horaProgramadaDelToque(DE_15, domingo1050pm, T60, LS)?.toISOString(), "2026-12-21T04:05:00.000Z"); // 11:05 p. m.
  assert.equal(horaProgramadaDelToque(DE_1_HORA, domingo1050pm, T60, LS)?.toISOString(), "2026-12-21T04:50:00.000Z"); // 11:50 p. m.
  const madrugada = new Date("2026-12-21T08:30:00.000Z"); // lunes 3:30 a. m.
  for (const horario of [HORARIO_DE_FABRICA, LS, CON_DOMINGOS]) {
    assert.equal(toqueSaleAhora({ toque: DE_15, telefono: CLIENTA }, madrugada, horario, T60), true);
    assert.equal(toqueSaleAhora({ toque: DE_1_HORA, telefono: CLIENTA }, madrugada, horario, T60), true);
  }
});

test("los de días salen a la misma hora en que escribió la clienta, y ya no hay 'lunes a sábado 8–7' ni 'lo vencido a las 8:00'", () => {
  assert.equal(textoDelHorario(HORARIO_DE_FABRICA), "Todos los días, a cualquier hora (sin restricción)");
  assert.equal(textoCortoDelHorario(HORARIO_DE_FABRICA), "Todos los días · a cualquier hora");
  assert.equal(textoCortoDelHorario(LS), "Lunes a sábado · 8 a. m. a 7 p. m.");
  const sabado1030pm = new Date("2026-12-20T03:30:00.000Z"); // sábado 10:30 p. m.
  assert.equal(horaProgramadaDelToque(DE_1_DIA, sabado1030pm, T60)?.toISOString(), "2026-12-21T03:30:00.000Z"); // domingo 10:30 p. m.
  assert.equal(horaProgramadaDelToque(DE_3_DIAS, sabado1030pm, T60)?.toISOString(), "2026-12-23T03:30:00.000Z"); // martes 10:30 p. m.
  assert.equal(toqueSaleAhora({ toque: DE_3_DIAS, telefono: CLIENTA }, new Date("2026-12-23T03:30:00.000Z"), HORARIO_DE_FABRICA, T60), true);
  // Solo si el dueño limita el horario por MCP, los de días se corren a la próxima apertura.
  assert.equal(horaProgramadaDelToque(DE_1_DIA, sabado1030pm, T60, LS)?.toISOString(), "2026-12-21T13:00:00.000Z"); // lunes 8:00
  assert.equal(toqueSaleAhora({ toque: DE_1_DIA, telefono: CLIENTA }, new Date("2026-12-21T03:30:00.000Z"), LS, T60), false);
});

test("las órdenes con el horario de fábrica salen ya, a cualquier hora", () => {
  const noche = new Date("2026-12-21T04:00:00.000Z"); // domingo 11:00 p. m.
  assert.equal(horaDelMensaje(noche, 0, CLIENTA).getTime(), noche.getTime());
  assert.equal(horaDelMensaje(noche, 5, CLIENTA).getTime(), noche.getTime() + 60_000);
});

test("ningún seguimiento queda vencido sin salir: a su hora programada el reloj lo deja pasar, y sin restricción sale en su minuto exacto", () => {
  const inicio = new Date("2026-12-11T00:00:00Z").getTime();
  for (const horario of [HORARIO_DE_FABRICA, LS, CON_DOMINGOS]) {
    // Si el dueño limita el horario, los de días esperan como mucho una noche (de la hora de cierre a la de apertura).
    const MAXIMA_ESPERA_MS = (24 - (horario.hastaHora - horario.desdeHora)) * 3_600_000 + 86_400_000;
    for (const toque of [DE_15, DE_1_HORA, DE_1_DIA, DE_3_DIAS, codigoDelToque(3, 3)]) {
      const minutos = minutosDelToque(toque, T60) as number;
      for (let paso = 0; paso < 14 * 24 * 60; paso += 7) {
        const silencio = new Date(inicio + paso * 60_000);
        const vencimiento = silencio.getTime() + minutos * 60_000;
        const programado = horaProgramadaDelToque(toque, silencio, T60, horario);
        assert.ok(programado, `${toque}`);
        assert.ok(programado.getTime() >= vencimiento);
        // A la hora programada el reloj (cada minuto) lo deja salir: nunca queda una hora que el reloj rechaza.
        assert.equal(toqueSaleAhora({ toque, telefono: CLIENTA }, programado, horario, T60), true, `${JSON.stringify(horario)} ${toque} ${programado.toISOString()}`);
        // Sin restricción, o un toque de menos de un día: sale en su minuto exacto.
        if (esSinRestriccion(horario) || minutos < 24 * 60) assert.equal(programado.getTime(), vencimiento, `${toque} ${programado.toISOString()}`);
        else assert.ok(programado.getTime() - vencimiento <= MAXIMA_ESPERA_MS);
      }
    }
  }
});

test("distancia entre pasos (22-dic-2026): entre el de 15 min y el de 1 h pasan al menos 45 minutos", () => {
  const envio = new Date("2026-12-22T13:58:00Z");
  const a = (min: number) => new Date(envio.getTime() + min * 60_000);
  // El de 1 h, 7 minutos después del de 15 min: no sale (cv91eb4446280982d615f79952, 8:58 y 9:05).
  assert.equal(respetaLaDistancia({ minutosDelToque: 60, minutosDelUltimo: 15, ultimoEnvioEn: envio, ahora: a(7) }), false);
  assert.equal(respetaLaDistancia({ minutosDelToque: 60, minutosDelUltimo: 15, ultimoEnvioEn: envio, ahora: a(44) }), false);
  assert.equal(respetaLaDistancia({ minutosDelToque: 60, minutosDelUltimo: 15, ultimoEnvioEn: envio, ahora: a(45) }), true);
  // Sin seguimiento antes, sale.
  assert.equal(respetaLaDistancia({ minutosDelToque: 60, minutosDelUltimo: null, ultimoEnvioEn: null, ahora: a(0) }), true);
  // El de 3 d, después del de 1 h: 3 días menos 1 hora.
  assert.equal(respetaLaDistancia({ minutosDelToque: 4320, minutosDelUltimo: 60, ultimoEnvioEn: envio, ahora: a(4320 - 61) }), false);
  assert.equal(respetaLaDistancia({ minutosDelToque: 4320, minutosDelUltimo: 60, ultimoEnvioEn: envio, ahora: a(4320 - 60) }), true);
});

test("minutosDelMasAvanzado: el paso más avanzado que ya salió, con los tiempos de hoy", () => {
  const tiempos = armarTiempos({
    primeroBienvenida: { valor: 15, unidad: "min" },
    primeroConversando: { valor: 15, unidad: "min" },
    despues: [{ valor: 1, unidad: "h" }, { valor: 3, unidad: "d" }, { valor: 7, unidad: "d" }],
    perdidoDias: 8,
  });
  assert.equal(minutosDelMasAvanzado([21, 22], tiempos), 60);
  assert.equal(minutosDelMasAvanzado([], tiempos), null);
});

test("chat viejo (22-dic-2026, cv18743091b92ab3945c186409): ya salió el de 1 h, no vuelve al de 15 min", () => {
  const tiempos = armarTiempos({
    primeroBienvenida: { valor: 15, unidad: "min" },
    primeroConversando: { valor: 15, unidad: "min" },
    despues: [{ valor: 1, unidad: "h" }, { valor: 3, unidad: "d" }, { valor: 7, unidad: "d" }],
    perdidoDias: 8,
  });
  const cliente = new Date("2026-12-22T01:37:00Z");
  const ahora = new Date("2026-12-22T14:40:00Z");
  // Sin nada visto, con 13 h de silencio sale SOLO el de 1 h (no el de 15 min y después el de 1 h).
  assert.equal(toquePorEtapa(2, tiempos, cliente, ahora, [])?.codigo, 22);
  // Con el de 1 h ya visto, no toca ninguno hasta el de 3 d.
  assert.equal(toquePorEtapa(2, tiempos, cliente, ahora, [22]), null);
});

/* Issue 71 (26-dic-2026): lo que ya estaba vencido al prender el agente no sale; lo que vence después, sí. */
const T71 = armarTiempos({
  primeroBienvenida: { valor: 15, unidad: "min" },
  primeroConversando: { valor: 15, unidad: "min" },
  despues: [{ valor: 1, unidad: "h" }, { valor: 3, unidad: "d" }, { valor: 7, unidad: "d" }],
  perdidoDias: 8,
});
const PRENDIDO = new Date("2026-12-26T20:00:00Z");
const desde71 = (fecha: Date | null) => ({ desde: fecha, horario: HORARIO_DE_FABRICA });
const masMin = (fecha: Date, minutos: number) => new Date(fecha.getTime() + minutos * 60_000);

test("issue 71: el toque vencido antes de prenderlo no sale, ni ese día ni después", () => {
  const silencio = masMin(PRENDIDO, -5 * 60);
  for (const minutos of [0, 1, 60, 24 * 60, 2 * 24 * 60]) {
    assert.equal(toquePorEtapa(1, T71, silencio, masMin(PRENDIDO, minutos), [], desde71(PRENDIDO)), null);
  }
  // Sin corte (prendido sin `prendidoEn`), igual que antes.
  assert.equal(toquePorEtapa(1, T71, silencio, PRENDIDO, [], desde71(null))?.codigo, 12);
  assert.equal(toquePorEtapa(1, T71, silencio, PRENDIDO)?.codigo, 12);
});

test("issue 71: el que vence justo al prenderlo o después sale a su hora", () => {
  assert.equal(toquePorEtapa(1, T71, masMin(PRENDIDO, -15), PRENDIDO, [], desde71(PRENDIDO))?.codigo, 11);
  // Escribió 30 min antes de prenderlo: el de 15 min se salta y el de 1 h sale a su hora, no antes.
  const silencio = masMin(PRENDIDO, -30);
  assert.equal(toquePorEtapa(1, T71, silencio, masMin(PRENDIDO, 29), [], desde71(PRENDIDO)), null);
  assert.equal(toquePorEtapa(1, T71, silencio, masMin(PRENDIDO, 30), [], desde71(PRENDIDO))?.codigo, 12);
});

test("issue 71: con el de 1 h vencido antes, el de 3 días sale a su hora", () => {
  const silencio = masMin(PRENDIDO, -24 * 60);
  const tresDias = masMin(silencio, 3 * 24 * 60);
  assert.equal(toquePorEtapa(1, T71, silencio, masMin(tresDias, -1), [], desde71(PRENDIDO)), null);
  assert.equal(toquePorEtapa(1, T71, silencio, tresDias, [], desde71(PRENDIDO))?.codigo, 13);
});

test("issue 71: apagado cuenta este momento; prendido, la fecha en que se prendió (la nueva si se volvió a prender)", () => {
  const ahora = masMin(PRENDIDO, 60);
  assert.equal(corteDeAtrasados(false, PRENDIDO, ahora), ahora);
  assert.equal(corteDeAtrasados(true, PRENDIDO, ahora), PRENDIDO);
  assert.equal(corteDeAtrasados(true, null, ahora), null);
  // Venció entre la primera y la segunda vez que se prendió: ya no sale.
  const silencio = masMin(PRENDIDO, 10);
  const otraVez = masMin(PRENDIDO, 40);
  assert.equal(toquePorEtapa(1, T71, silencio, otraVez, [], desde71(PRENDIDO))?.codigo, 11);
  assert.equal(toquePorEtapa(1, T71, silencio, otraVez, [], desde71(otraVez)), null);
});

/**
 * AGENTE DE SEGUIMIENTOS: el calendario por etapa, el horario laboral y las reglas de la respuesta.
 * Código puro, sin base y sin Next: lo prueba `npm run test:agente-de-seguimiento`.
 *
 * V2: cada etapa del chat (ver etapas.ts) tiene su lista de tiempos de silencio de la clienta (tiempos.ts). El toque se
 * guarda en `SeguimientoDelAgente.toque` como etapa * 10 + posición (la columna es un entero; no hace falta migración).
 */
import { diasDeSilencio } from "./reglas";
import { HORARIO_DE_FABRICA, type HorarioDelAgente } from "./horario";
import { SIN_RESTRICCION } from "./horario";
import { codigoDelToque, descifrarToque, enMinutos, type Etapa, type TiemposPorEtapa } from "./tiempos";

const MS_MINUTO = 60_000;
const MS_HORA = 3_600_000;
const MS_DIA = 86_400_000;
const DESFASE_BOGOTA_MS = -5 * MS_HORA;

/**
 * El horario en que escribe el agente ya no es fijo: es un ajuste del negocio (dominio/horario.ts, se cambia por MCP).
 * Cada función de abajo lo recibe; sin pasarlo vale el de fábrica: sin restricción (todos los días, a cualquier hora).
 */
export type { HorarioDelAgente } from "./horario";

/** Un toque de menos de esto (15 min, 1 h) es "corto": sale sin restricción. Desde un día en adelante, "de días". */
export const MINUTOS_DE_UN_DIA_COMPLETO = 24 * 60;

/**
 * El horario de un toque según su tiempo (issue 60, comentario del 20-dic-2026 5:06 p. m.): los de menos de un día
 * (15 minutos, 1 hora) salen a su minuto sin restricción, a cualquier hora y cualquier día; los de días (1 d, 3 d...)
 * salen a la misma hora en que escribió la clienta, y solo miran el horario del negocio, que de fábrica no restringe nada.
 */
export function horarioDelToque(minutosDelToque: number | null, horario: HorarioDelAgente = HORARIO_DE_FABRICA): HorarioDelAgente {
  return minutosDelToque !== null && minutosDelToque < MINUTOS_DE_UN_DIA_COMPLETO ? SIN_RESTRICCION : horario;
}

/** Los minutos de silencio de un toque con los tiempos de hoy; null si el código no es de una etapa (una orden, uno viejo). */
export function minutosDelToque(codigo: number | null, tiempos: TiemposPorEtapa): number | null {
  const cifrado = codigo === null ? null : descifrarToque(codigo);
  const tiempo = cifrado ? tiempos.etapas[cifrado.etapa][cifrado.posicion - 1] : undefined;
  return tiempo ? enMinutos(tiempo) : null;
}

/** ¿Este toque puede salir en este minuto? Dentro de su horario (los cortos, siempre), o a un número de prueba. */
export function toqueSaleAhora(
  input: { toque: number | null; telefono: string | null },
  ahora: Date,
  horario: HorarioDelAgente,
  tiempos: TiemposPorEtapa,
): boolean {
  return esNumeroDePrueba(input.telefono) || enHorarioLaboral(ahora, horarioDelToque(minutosDelToque(input.toque, tiempos), horario));
}

/**
 * Números de prueba de Alexander (14-dic-2026): el agente les escribe a cualquier hora y cualquier día, para probar los
 * tiempos sin esperar al horario. Con las clientas el horario sigue igual. Son números del negocio, no de clientas.
 */
export const NUMEROS_DE_PRUEBA: readonly string[] = ["573196892277", "573057127409"];

export function esNumeroDePrueba(telefono: string | null | undefined): boolean {
  const digitos = (telefono ?? "").replace(/\D/g, "");
  if (digitos.length < 10) return false;
  return NUMEROS_DE_PRUEBA.some((numero) => numero.slice(-10) === digitos.slice(-10));
}

/**
 * Fuera del horario no sale nada (Alexander, 18-dic-2026, #56): ni el de los 15 minutos. Lo que se venza fuera del
 * horario sale al inicio del siguiente día permitido (ver `horaDeSalida`). La única excepción son los números de
 * prueba del negocio, que reciben a cualquier hora.
 */
export function saleFueraDeHorario(c: { telefono: string | null }): boolean {
  return esNumeroDePrueba(c.telefono);
}

/** El reloj corre cada minuto y cada seguimiento sale en su minuto: ya no hay una vuelta de cada 5 minutos. */
export const MINUTOS_ENTRE_VUELTAS = 1;
/** Cuántos seguimientos se escriben a la vez dentro de una vuelta (unos segundos entre uno y otro, no minutos). */
export const ENVIOS_A_LA_VEZ = 5;

function enBogota(fecha: Date): Date {
  return new Date(fecha.getTime() + DESFASE_BOGOTA_MS);
}

export function enHorarioLaboral(ahora: Date, horario: HorarioDelAgente = HORARIO_DE_FABRICA): boolean {
  const local = enBogota(ahora);
  const dia = local.getUTCDay();
  const hora = local.getUTCHours() + local.getUTCMinutes() / 60;
  return horario.dias.includes(dia) && hora >= horario.desdeHora && hora < horario.hastaHora;
}

/** ¿Esta vuelta del reloj (cada minuto) es de escribir? Con `MINUTOS_ENTRE_VUELTAS` = 1, todas. */
export function esVueltaDeEscribir(ahora: Date): boolean {
  return ahora.getUTCMinutes() % MINUTOS_ENTRE_VUELTAS === 0;
}

/**
 * La hora en que sale un seguimiento que se vence en `vencimiento`: ese mismo minuto si cae en el horario; si no (antes
 * de abrir, después de cerrar o en un día apagado), la hora de inicio del siguiente día permitido.
 */
export function horaDeSalida(vencimiento: Date, horario: HorarioDelAgente = HORARIO_DE_FABRICA): Date {
  if (enHorarioLaboral(vencimiento, horario)) return vencimiento;
  let dia = inicioDelDiaEnBogota(vencimiento);
  for (let i = 0; i < 9; i += 1) {
    const apertura = new Date(dia.getTime() + horario.desdeHora * MS_HORA);
    if (apertura.getTime() > vencimiento.getTime() && enHorarioLaboral(apertura, horario)) return apertura;
    dia = new Date(dia.getTime() + MS_DIA);
  }
  return vencimiento;
}

/** Cuándo está programado un seguimiento: el silencio de la clienta más los minutos del toque, ajustado al horario. */
export function programadoPara(inicioDelSilencio: Date, minutosDelToque: number, horario: HorarioDelAgente = HORARIO_DE_FABRICA): Date {
  return horaDeSalida(new Date(inicioDelSilencio.getTime() + minutosDelToque * MS_MINUTO), horario);
}

/** La hora exacta de un toque (código etapa * 10 + posición); null si el código es de los viejos o ya no está en los tiempos. */
export function horaProgramadaDelToque(
  toque: number,
  inicioDelSilencio: Date,
  tiempos: TiemposPorEtapa,
  horario: HorarioDelAgente = HORARIO_DE_FABRICA,
): Date | null {
  const minutos = minutosDelToque(toque, tiempos);
  return minutos === null ? null : programadoPara(inicioDelSilencio, minutos, horarioDelToque(minutos, horario));
}

/** Medianoche de Bogotá del día de `fecha`, en UTC. */
export function inicioDelDiaEnBogota(fecha: Date): Date {
  const local = enBogota(fecha).getTime();
  return new Date(local - (((local % MS_DIA) + MS_DIA) % MS_DIA) - DESFASE_BOGOTA_MS);
}

/** Tope de envíos por vuelta (cada minuto): lo que sobra sale en la vuelta siguiente. */
export const ENVIOS_POR_VUELTA = 60;
/** El primer día que escribe después de prenderlo, para no mandar de golpe todo lo que estaba esperando. */
export const ENVIOS_POR_VUELTA_EL_PRIMER_DIA = 5;

/** Cuándo se prendió (la fila del interruptor guarda `prendidoEn`); null si no lo dice (prendido antes del 14-dic-2026). */
export function prendidoEnDelInterruptor(valor: string | null | undefined): Date | null {
  try {
    const leido = JSON.parse(valor ?? "") as { activo?: unknown; prendidoEn?: unknown } | null;
    if (!leido || typeof leido !== "object" || leido.activo !== true || typeof leido.prendidoEn !== "string") return null;
    const fecha = new Date(leido.prendidoEn);
    return Number.isFinite(fecha.getTime()) ? fecha : null;
  } catch {
    return null;
  }
}

/** Medianoche (Bogotá, en UTC) del primer día laboral en que puede escribir después de prenderlo. */
export function primerDiaDeEnvios(prendidoEn: Date, horario: HorarioDelAgente = HORARIO_DE_FABRICA): Date {
  let dia = inicioDelDiaEnBogota(prendidoEn);
  for (let i = 0; i < 8; i += 1) {
    const diaDeLaSemana = enBogota(dia).getUTCDay();
    const cierre = dia.getTime() + horario.hastaHora * MS_HORA;
    if (horario.dias.includes(diaDeLaSemana) && prendidoEn.getTime() < cierre) return dia;
    dia = new Date(dia.getTime() + MS_DIA);
  }
  return dia;
}

/** El tope de esta vuelta: 5 el primer día laboral después de prenderlo, 20 desde el siguiente. */
export function enviosPorVuelta(prendidoEn: Date | null, ahora: Date, horario: HorarioDelAgente = HORARIO_DE_FABRICA): number {
  if (!prendidoEn) return ENVIOS_POR_VUELTA;
  return inicioDelDiaEnBogota(ahora).getTime() <= primerDiaDeEnvios(prendidoEn, horario).getTime() ? ENVIOS_POR_VUELTA_EL_PRIMER_DIA : ENVIOS_POR_VUELTA;
}

/**
 * LO QUE YA ESTABA VENCIDO AL PRENDERLO (issue 71, 26-dic-2026): no sale nunca. Devuelve desde cuándo cuentan los toques:
 * el momento en que se prendió. Apagado, `ahora`: así la pantalla muestra lo que pasaría si se prende en este momento.
 * null = no se salta nada (prendido antes de que se guardara `prendidoEn`).
 */
export function corteDeAtrasados(activo: boolean, prendidoEn: Date | null, ahora: Date): Date | null {
  return activo ? prendidoEn : ahora;
}

/** El silencio más corto que le toca a alguna etapa: antes de eso no hace falta ni clasificar el chat. */
export function silencioMasCortoEnMinutos(tiempos: TiemposPorEtapa): number {
  return Math.min(...([1, 2, 3] as const).flatMap((etapa) => tiempos.etapas[etapa].map(enMinutos)));
}

export type ToqueQueToca = { codigo: number; etapa: Etapa; posicion: number };

/**
 * ¿Qué toque toca ahora, para la etapa del chat? Con atraso sale SOLO el más avanzado que ya venció, nunca una ráfaga, y no
 * se vuelve atrás a uno más corto que otro ya visto (de cualquier etapa: se comparan los minutos). Al llegar a "Perdido a
 * los X días" no toca ninguno. `toquesYaVistos` son los códigos de este silencio (enviados, bloqueados o fallidos).
 * `corte` (issue 71): un toque cuya hora de salida es anterior no toca; los siguientes salen a su hora normal.
 */
export function toquePorEtapa(
  etapa: Etapa,
  tiempos: TiemposPorEtapa,
  ultimoMensajeDelCliente: Date | null,
  ahora: Date,
  toquesYaVistos: readonly number[] = [],
  corte: { desde: Date | null; horario: HorarioDelAgente } | null = null,
): ToqueQueToca | null {
  if (!ultimoMensajeDelCliente) return null;
  const ms = ahora.getTime() - ultimoMensajeDelCliente.getTime();
  if (!Number.isFinite(ms) || ms < 0) return null;
  if (ms >= tiempos.perdidoDias * MS_DIA) return null;
  const minutos = ms / MS_MINUTO;

  // Hasta dónde llegó lo ya visto, en minutos de silencio (según los tiempos de hoy; un código que ya no existe no cuenta).
  let masAvanzado = -1;
  for (const codigo of toquesYaVistos) {
    const visto = descifrarToque(codigo);
    const tiempo = visto ? tiempos.etapas[visto.etapa][visto.posicion - 1] : undefined;
    if (tiempo) masAvanzado = Math.max(masAvanzado, enMinutos(tiempo));
  }

  let elegido: ToqueQueToca | null = null;
  let minutosDelElegido = -1;
  const lista = tiempos.etapas[etapa];
  for (let indice = 0; indice < lista.length; indice += 1) {
    const necesarios = enMinutos(lista[indice]);
    const codigo = codigoDelToque(etapa, indice + 1);
    if (minutos < necesarios || necesarios <= masAvanzado || toquesYaVistos.includes(codigo)) continue;
    if (corte?.desde && programadoPara(ultimoMensajeDelCliente, necesarios, horarioDelToque(necesarios, corte.horario)) < corte.desde) continue;
    if (necesarios > minutosDelElegido) {
      elegido = { codigo, etapa, posicion: indice + 1 };
      minutosDelElegido = necesarios;
    }
  }
  return elegido;
}

/**
 * LA DISTANCIA ENTRE DOS PASOS (Alexander, 22-dic-2026: chats con el de 15 min y el de 1 h a 3 y 7 minutos uno del otro).
 * Un paso sale recién cuando, desde el último seguimiento del agente, pasó lo que separa a los dos pasos en la escalera:
 * entre el de 15 min y el de 1 h, 45 minutos; entre el de 1 h y el de 3 d, 3 días menos 1 hora. Sin seguimiento antes, sale.
 * `minutosDelUltimo` son los minutos del paso más avanzado que ya salió (con los tiempos de hoy).
 */
export function respetaLaDistancia(input: {
  minutosDelToque: number;
  minutosDelUltimo: number | null;
  ultimoEnvioEn: Date | null;
  ahora: Date;
}): boolean {
  if (!input.ultimoEnvioEn || input.minutosDelUltimo === null) return true;
  const distancia = Math.max(0, input.minutosDelToque - input.minutosDelUltimo);
  return input.ahora.getTime() - input.ultimoEnvioEn.getTime() >= distancia * MS_MINUTO;
}

/** Los minutos del paso más avanzado de estos códigos (con los tiempos de hoy); null si ninguno existe hoy. */
export function minutosDelMasAvanzado(codigos: readonly number[], tiempos: TiemposPorEtapa): number | null {
  let mayor: number | null = null;
  for (const codigo of codigos) {
    const minutos = minutosDelToque(codigo, tiempos);
    if (minutos !== null && (mayor === null || minutos > mayor)) mayor = minutos;
  }
  return mayor;
}

/** Máximo un mensaje por clienta al día: ¿ya salió uno hoy (hora de Bogotá)? */
export function yaSalioUnoHoy(enviadosEn: readonly Date[], ahora: Date): boolean {
  const desde = inicioDelDiaEnBogota(ahora).getTime();
  return enviadosEn.some((en) => en.getTime() >= desde && en.getTime() <= ahora.getTime());
}

/** Etapa 3 (cotización enfriada): además de escribirle a la clienta se avisa a la asesora dueña del lead para que mande un audio. */
export function avisaALaAsesora(etapa: Etapa): boolean {
  return etapa === 3;
}

/**
 * "Pasa a Perdido a los X días": ya pasaron X días completos desde el último mensaje de la clienta y no contestó.
 * Quien ya compró o ya está en Perdido no se toca.
 */
export function debePasarAPerdido(input: {
  inicioDelSilencio: Date;
  perdidoDias: number;
  respondioEn: Date | null;
  etapa: string | null;
  ahora: Date;
}): boolean {
  if (input.respondioEn) return false;
  if (input.etapa === "GANADO" || input.etapa === "PERDIDO") return false;
  return diasDeSilencio(input.inicioDelSilencio, input.ahora) >= input.perdidoDias;
}

const SIN_INTERES = /(no gracias|no me interesa|ya no|no quiero|no estoy interesad[ao]|dejen? de escribir|no (me )?escriban|no molest|bloque)/iu;
const CON_INTERES =
  /(me interesa|interesad[ao]|quiero|cu[aá]nto|precio|valor|c[oó]mo (compro|pago|puedo comprar|hago)|env[ií]a(me|r)|m[aá]nda(me|r)|fotos?|d[oó]nde|cu[aá]ndo|disponible|cat[aá]logo|medidas?|apart(ar|e)|(^|[^\p{L}])s[ií](?![\p{L}])|dale|listo|claro|por favor|pago|compro|contraentrega)/iu;

/** ¿La respuesta de la clienta muestra interés? Conservador: un "no" claro siempre gana. */
export function respuestaConInteres(texto: string | null | undefined): boolean {
  const limpio = (texto ?? "").trim();
  if (!limpio) return false;
  if (SIN_INTERES.test(limpio)) return false;
  return CON_INTERES.test(limpio);
}

/** El aviso a la asesora dueña del lead cuando la clienta responde con interés. */
export function textoDelAvisoCaliente(input: { audio: boolean }): string {
  return input.audio ? "Clienta caliente, mándale un audio" : "Clienta caliente, contéstale ya";
}

/** El aviso a la asesora dueña del lead cuando el agente le escribe a una clienta de la etapa 3. */
export const AVISO_DE_COTIZACION_ENFRIADA = "Cotización enfriada: ya le escribí, mándale un audio";

export type Numeros = { enviados: number; respondieron: number; calientes: number; ventas: number };

export function armarNumeros(
  filas: ReadonlyArray<{ estado: string; respondioEn: Date | string | null; avisoCalienteEn: Date | string | null; compro: boolean }>,
): Numeros {
  const numeros: Numeros = { enviados: 0, respondieron: 0, calientes: 0, ventas: 0 };
  for (const fila of filas) {
    if (fila.estado !== "ENVIADO") continue;
    numeros.enviados += 1;
    if (fila.respondioEn) numeros.respondieron += 1;
    if (fila.avisoCalienteEn) numeros.calientes += 1;
    if (fila.compro) numeros.ventas += 1;
  }
  return numeros;
}

/**
 * AGENTE DE SEGUIMIENTOS, parte 2 (tarjeta T-1277): el calendario, el horario laboral y las reglas de la respuesta.
 * Código puro, sin base y sin Next: lo prueba `npm run test:agente-de-seguimiento`.
 *
 * Los toques son 1 hora, día 1, día 3 y día 7 de silencio de la clienta. El de 1 hora se guarda como toque 0 en
 * `SeguimientoDelAgente.toque` (la columna es un entero; no hace falta migración).
 */
import { DIAS_MAXIMOS_DE_SILENCIO, TOQUES, diasDeSilencio, type Toque } from "./reglas";

export const TOQUE_UNA_HORA = 0;
export const TOQUES_DEL_CALENDARIO = [TOQUE_UNA_HORA, ...TOQUES] as const;
export type ToqueDelCalendario = (typeof TOQUES_DEL_CALENDARIO)[number];

const MS_HORA = 3_600_000;
const MS_DIA = 86_400_000;
const DESFASE_BOGOTA_MS = -5 * MS_HORA;

export const ETIQUETA_DEL_TOQUE: Record<ToqueDelCalendario, string> = {
  0: "1 hora",
  1: "Día 1",
  3: "Día 3",
  7: "Día 7",
};

/** Lunes a sábado, de 8 a. m. a 7 p. m. (hora de Bogotá). Fuera de ahí el agente no escribe. */
export const HORARIO_LABORAL = { desdeHora: 8, hastaHora: 19, diasDeLaSemana: [1, 2, 3, 4, 5, 6] } as const;

/** Solo las vueltas de los primeros minutos de cada hora escriben: "revisa cada hora". */
export const MINUTOS_DE_LA_VUELTA = 5;

function enBogota(fecha: Date): Date {
  return new Date(fecha.getTime() + DESFASE_BOGOTA_MS);
}

export function enHorarioLaboral(ahora: Date): boolean {
  const local = enBogota(ahora);
  const dia = local.getUTCDay();
  const hora = local.getUTCHours() + local.getUTCMinutes() / 60;
  return (HORARIO_LABORAL.diasDeLaSemana as readonly number[]).includes(dia) && hora >= HORARIO_LABORAL.desdeHora && hora < HORARIO_LABORAL.hastaHora;
}

/** ¿Esta vuelta del reloj (cada minuto) es la de la hora? Es true en los primeros minutos de cada hora. */
export function esVueltaDeLaHora(ahora: Date): boolean {
  return enBogota(ahora).getUTCMinutes() < MINUTOS_DE_LA_VUELTA;
}

/** Medianoche de Bogotá del día de `fecha`, en UTC. */
export function inicioDelDiaEnBogota(fecha: Date): Date {
  const local = enBogota(fecha).getTime();
  return new Date(local - (((local % MS_DIA) + MS_DIA) % MS_DIA) - DESFASE_BOGOTA_MS);
}

/**
 * ¿Qué toque toca ahora? 0 (1 hora), 1, 3, 7 o null. Con atraso sale SOLO el más avanzado que ya venció,
 * nunca una ráfaga, y no se vuelve atrás a uno más viejo que otro ya enviado. Pasado el día 10 no toca ninguno.
 */
export function toqueDelCalendario(
  ultimoMensajeDelCliente: Date | null,
  ahora: Date,
  toquesYaVistos: readonly number[] = [],
): ToqueDelCalendario | null {
  if (!ultimoMensajeDelCliente) return null;
  const ms = ahora.getTime() - ultimoMensajeDelCliente.getTime();
  if (!Number.isFinite(ms) || ms < MS_HORA) return null;
  const dias = diasDeSilencio(ultimoMensajeDelCliente, ahora);
  if (dias > DIAS_MAXIMOS_DE_SILENCIO) return null;
  const masAvanzado = toquesYaVistos.reduce((mayor, t) => Math.max(mayor, t), -1);
  let elegido: ToqueDelCalendario | null = null;
  for (const toque of TOQUES_DEL_CALENDARIO) {
    const vencio = toque === TOQUE_UNA_HORA ? ms >= MS_HORA : dias >= toque;
    if (vencio && toque > masAvanzado) elegido = toque;
  }
  return elegido;
}

/** Máximo un mensaje por clienta al día: ¿ya salió uno hoy (hora de Bogotá)? */
export function yaSalioUnoHoy(enviadosEn: readonly Date[], ahora: Date): boolean {
  const desde = inicioDelDiaEnBogota(ahora).getTime();
  return enviadosEn.some((en) => en.getTime() >= desde && en.getTime() <= ahora.getTime());
}

/** El de 1 hora, si la clienta no contestó la bienvenida, manda la foto del producto con su precio y no vuelve a preguntar. */
export function mandaLaFoto(toque: ToqueDelCalendario, respondioLaBienvenida: boolean | null): boolean {
  return toque === TOQUE_UNA_HORA && respondioLaBienvenida === false;
}

/** Pasó el día 7: el último toque salió hace 24 h o más y la clienta no contestó. */
export const HORAS_PARA_PASAR_A_PERDIDO = 24;

export function debePasarAPerdido(input: {
  toqueEnviado: number;
  enviadoEn: Date;
  respondioEn: Date | null;
  etapa: string | null;
  ahora: Date;
}): boolean {
  if (input.toqueEnviado !== 7 || input.respondioEn) return false;
  if (input.etapa === "GANADO" || input.etapa === "PERDIDO") return false;
  return input.ahora.getTime() - input.enviadoEn.getTime() >= HORAS_PARA_PASAR_A_PERDIDO * MS_HORA;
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

export type { Toque };

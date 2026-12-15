/**
 * AGENTE DE SEGUIMIENTOS: el calendario por etapa, el horario laboral y las reglas de la respuesta.
 * Código puro, sin base y sin Next: lo prueba `npm run test:agente-de-seguimiento`.
 *
 * V2: cada etapa del chat (ver etapas.ts) tiene su lista de tiempos de silencio de la clienta (tiempos.ts). El toque se
 * guarda en `SeguimientoDelAgente.toque` como etapa * 10 + posición (la columna es un entero; no hace falta migración).
 */
import { diasDeSilencio } from "./reglas";
import { codigoDelToque, descifrarToque, enMinutos, type Etapa, type TiemposPorEtapa } from "./tiempos";

const MS_MINUTO = 60_000;
const MS_HORA = 3_600_000;
const MS_DIA = 86_400_000;
const DESFASE_BOGOTA_MS = -5 * MS_HORA;

/** Lunes a sábado, de 8 a. m. a 7 p. m. (hora de Bogotá). Fuera de ahí el agente no escribe. */
export const HORARIO_LABORAL = { desdeHora: 8, hastaHora: 19, diasDeLaSemana: [1, 2, 3, 4, 5, 6] } as const;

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
 * El seguimiento de los 15 minutos (el primero de las que solo recibieron la bienvenida) sale a cualquier hora (Alex,
 * 14-dic-2026): si la clienta escribe de noche, a los 15 minutos le llega igual. Los demás, solo en horario. Fuera del
 * horario solo sale si está fresco: hasta una hora después del último mensaje de la clienta. Uno que se venció en la
 * tarde no sale a las 9 p. m.: espera al horario como los demás.
 */
export const MINUTOS_PARA_EL_PRIMERO_DE_NOCHE = 60;

export function esElPrimeroDeLaBienvenida(toque: number | null): boolean {
  return toque === codigoDelToque(1, 1);
}

/** ¿Este toque puede salir fuera del horario? Los números de prueba siempre; el de los 15 minutos, si está fresco. */
export function saleFueraDeHorario(c: { toque: number | null; inicioDelSilencio: Date; telefono: string | null }, ahora: Date): boolean {
  if (esNumeroDePrueba(c.telefono)) return true;
  if (!esElPrimeroDeLaBienvenida(c.toque)) return false;
  const minutos = (ahora.getTime() - c.inicioDelSilencio.getTime()) / 60_000;
  return minutos >= 0 && minutos <= MINUTOS_PARA_EL_PRIMERO_DE_NOCHE;
}

/** El agente mira a quién escribirle cada 5 minutos (el primer tiempo de la etapa 1 es de 15 minutos). */
export const MINUTOS_ENTRE_VUELTAS = 5;

function enBogota(fecha: Date): Date {
  return new Date(fecha.getTime() + DESFASE_BOGOTA_MS);
}

export function enHorarioLaboral(ahora: Date): boolean {
  const local = enBogota(ahora);
  const dia = local.getUTCDay();
  const hora = local.getUTCHours() + local.getUTCMinutes() / 60;
  return (HORARIO_LABORAL.diasDeLaSemana as readonly number[]).includes(dia) && hora >= HORARIO_LABORAL.desdeHora && hora < HORARIO_LABORAL.hastaHora;
}

/** ¿Esta vuelta del reloj (cada minuto) es una de las de cada 5 minutos? */
export function esVueltaDeEscribir(ahora: Date): boolean {
  return ahora.getUTCMinutes() % MINUTOS_ENTRE_VUELTAS === 0;
}

/** Medianoche de Bogotá del día de `fecha`, en UTC. */
export function inicioDelDiaEnBogota(fecha: Date): Date {
  const local = enBogota(fecha).getTime();
  return new Date(local - (((local % MS_DIA) + MS_DIA) % MS_DIA) - DESFASE_BOGOTA_MS);
}

/** Tope de envíos por vuelta (cada 5 minutos): lo que sobra sale en la vuelta siguiente. */
export const ENVIOS_POR_VUELTA = 20;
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
export function primerDiaDeEnvios(prendidoEn: Date): Date {
  let dia = inicioDelDiaEnBogota(prendidoEn);
  for (let i = 0; i < 8; i += 1) {
    const diaDeLaSemana = enBogota(dia).getUTCDay();
    const cierre = dia.getTime() + HORARIO_LABORAL.hastaHora * MS_HORA;
    if ((HORARIO_LABORAL.diasDeLaSemana as readonly number[]).includes(diaDeLaSemana) && prendidoEn.getTime() < cierre) return dia;
    dia = new Date(dia.getTime() + MS_DIA);
  }
  return dia;
}

/** El tope de esta vuelta: 5 el primer día laboral después de prenderlo, 20 desde el siguiente. */
export function enviosPorVuelta(prendidoEn: Date | null, ahora: Date): number {
  if (!prendidoEn) return ENVIOS_POR_VUELTA;
  return inicioDelDiaEnBogota(ahora).getTime() <= primerDiaDeEnvios(prendidoEn).getTime() ? ENVIOS_POR_VUELTA_EL_PRIMER_DIA : ENVIOS_POR_VUELTA;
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
 */
export function toquePorEtapa(
  etapa: Etapa,
  tiempos: TiemposPorEtapa,
  ultimoMensajeDelCliente: Date | null,
  ahora: Date,
  toquesYaVistos: readonly number[] = [],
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
    if (necesarios > minutosDelElegido) {
      elegido = { codigo, etapa, posicion: indice + 1 };
      minutosDelElegido = necesarios;
    }
  }
  return elegido;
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

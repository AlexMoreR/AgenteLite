/**
 * AGENTE DE SEGUIMIENTOS: el horario en que escribe (días de la semana y horas, hora de Colombia). Código puro.
 *
 * Desde el 20-dic-2026 se guarda como ajuste del negocio (AppSetting, con versión, historial y volver; ver
 * servicios/ajustes.ts) y se cambia por MCP sin tocar código. calendario.ts lo recibe en cada función; sin fila guardada
 * vale el de fábrica: SIN RESTRICCIÓN, todos los días a cualquier hora (issue 60, comentario del 20-dic-2026 5:06 p. m.:
 * se quitó "lunes a sábado de 8 a 7" y "lo vencido sale a las 8:00"). Los toques de menos de un día (15 min, 1 h) nunca
 * miran el horario; los de días y las órdenes lo miran, pero de fábrica no restringe nada (ver `horarioDelToque`).
 */

/** Días con el número de `Date.getUTCDay()` sobre la hora de Bogotá: 0 = domingo, 1 = lunes ... 6 = sábado. */
export type HorarioDelAgente = { dias: number[]; desdeHora: number; hastaHora: number };

/** Todos los días, a cualquier hora (de medianoche a medianoche). */
export const SIN_RESTRICCION: HorarioDelAgente = { dias: [0, 1, 2, 3, 4, 5, 6], desdeHora: 0, hastaHora: 24 };

/** El horario de fábrica (versión 0): sin restricción (issue 60). */
export const HORARIO_DE_FABRICA: HorarioDelAgente = SIN_RESTRICCION;

export function esSinRestriccion(horario: HorarioDelAgente): boolean {
  return ordenarDias(horario.dias).length === 7 && horario.desdeHora === 0 && horario.hastaHora === 24;
}

/** El de antes del issue 60 (fijo en calendario.ts hasta el 20-dic-2026): lunes a sábado, de 8 a. m. a 7 p. m. */
export const HORARIO_LUNES_A_SABADO: HorarioDelAgente = { dias: [1, 2, 3, 4, 5, 6], desdeHora: 8, hastaHora: 19 };



/** Lunes primero, domingo al final: así lo piensa el equipo. */
export const ORDEN_DE_LOS_DIAS = [1, 2, 3, 4, 5, 6, 0] as const;

export const NOMBRE_DEL_DIA: Record<number, string> = {
  0: "domingo",
  1: "lunes",
  2: "martes",
  3: "miércoles",
  4: "jueves",
  5: "viernes",
  6: "sábado",
};

function sinTildes(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/** "Lunes", "miercoles", "sáb" → número del día; null si no se entiende. */
export function numeroDelDia(texto: unknown): number | null {
  if (typeof texto === "number") return Number.isInteger(texto) && texto >= 0 && texto <= 6 ? texto : null;
  if (typeof texto !== "string") return null;
  const limpio = sinTildes(texto);
  if (!limpio) return null;
  for (const [numero, nombre] of Object.entries(NOMBRE_DEL_DIA)) {
    const completo = sinTildes(nombre);
    if (limpio === completo || (limpio.length >= 3 && completo.startsWith(limpio))) return Number(numero);
  }
  return null;
}

/** Días sin repetir y en el orden de la semana (lunes primero). */
export function ordenarDias(dias: readonly number[]): number[] {
  return ORDEN_DE_LOS_DIAS.filter((dia) => dias.includes(dia));
}

export function normalizarHorario(horario: HorarioDelAgente): HorarioDelAgente {
  return { dias: ordenarDias(horario.dias), desdeHora: horario.desdeHora, hastaHora: horario.hastaHora };
}

export function erroresDelHorario(horario: HorarioDelAgente): string[] {
  const errores: string[] = [];
  if (!Array.isArray(horario.dias) || horario.dias.some((dia) => !Number.isInteger(dia) || dia < 0 || dia > 6)) {
    errores.push("Los días tienen que ser de lunes a domingo.");
  } else if (ordenarDias(horario.dias).length === 0) {
    errores.push("Tiene que quedar al menos un día prendido (si no, el agente no escribiría nunca; para pararlo está el interruptor).");
  }
  if (!Number.isInteger(horario.desdeHora) || horario.desdeHora < 0 || horario.desdeHora > 23) {
    errores.push("La hora de inicio tiene que ser una hora entera entre 0 (medianoche) y 23 (11 p. m.).");
  }
  if (!Number.isInteger(horario.hastaHora) || horario.hastaHora < 1 || horario.hastaHora > 24) {
    errores.push("La hora de fin tiene que ser una hora entera entre 1 (1 a. m.) y 24 (medianoche).");
  }
  if (Number.isInteger(horario.desdeHora) && Number.isInteger(horario.hastaHora) && horario.hastaHora <= horario.desdeHora) {
    errores.push("La hora de fin tiene que ser después de la de inicio (el horario no cruza la medianoche).");
  }
  return errores;
}

/** Lo guardado en la base (o lo que llega por MCP) → horario; null si no tiene la forma. No valida rangos: eso es erroresDelHorario. */
export function leerHorarioCrudo(crudo: unknown): HorarioDelAgente | null {
  if (!crudo || typeof crudo !== "object") return null;
  const dato = crudo as { dias?: unknown; desdeHora?: unknown; hastaHora?: unknown };
  if (!Array.isArray(dato.dias) || typeof dato.desdeHora !== "number" || typeof dato.hastaHora !== "number") return null;
  const dias: number[] = [];
  for (const dia of dato.dias) {
    const numero = numeroDelDia(dia);
    if (numero === null) return null;
    if (!dias.includes(numero)) dias.push(numero);
  }
  return { dias: ordenarDias(dias), desdeHora: dato.desdeHora, hastaHora: dato.hastaHora };
}

export function mismoHorario(a: HorarioDelAgente, b: HorarioDelAgente): boolean {
  const da = ordenarDias(a.dias);
  const db = ordenarDias(b.dias);
  return a.desdeHora === b.desdeHora && a.hastaHora === b.hastaHora && da.length === db.length && da.every((dia, i) => dia === db[i]);
}

/** 8 → "8 a. m.", 12 → "12 m.", 19 → "7 p. m.", 0 y 24 → "medianoche". */
export function textoDeLaHora(hora: number): string {
  if (hora === 0 || hora === 24) return "medianoche";
  if (hora === 12) return "12 m.";
  return hora < 12 ? `${hora} a. m.` : `${hora - 12} p. m.`;
}

/** "lunes a sábado", "todos los días", "lunes, miércoles y viernes". */
export function textoDeLosDias(dias: readonly number[]): string {
  const orden = ordenarDias(dias);
  if (orden.length === 7) return "todos los días";
  if (orden.length === 0) return "ningún día";
  // Seguidos en el orden de la semana (lunes primero): "lunes a viernes".
  const posiciones = orden.map((dia) => ORDEN_DE_LOS_DIAS.indexOf(dia as (typeof ORDEN_DE_LOS_DIAS)[number]));
  const seguidos = posiciones.every((posicion, i) => i === 0 || posicion === posiciones[i - 1] + 1);
  const nombres = orden.map((dia) => NOMBRE_DEL_DIA[dia]);
  if (seguidos && orden.length >= 3) return `${nombres[0]} a ${nombres[nombres.length - 1]}`;
  if (nombres.length === 1) return nombres[0];
  return `${nombres.slice(0, -1).join(", ")} y ${nombres[nombres.length - 1]}`;
}

/** "De lunes a sábado, de 8 a. m. a 7 p. m. (hora de Colombia)"; sin restricción, "Todos los días, a cualquier hora (sin restricción)". */
export function textoDelHorario(horario: HorarioDelAgente): string {
  if (esSinRestriccion(horario)) return "Todos los días, a cualquier hora (sin restricción)";
  const dias = textoDeLosDias(horario.dias);
  const inicio = dias === "todos los días" ? "Todos los días" : `De ${dias}`;
  return `${inicio}, de ${textoDeLaHora(horario.desdeHora)} a ${textoDeLaHora(horario.hastaHora)} (hora de Colombia)`;
}

/** Cada día de la semana (lunes primero) con si está prendido: para la pantalla y el MCP. */
export function diasDeLaSemana(horario: HorarioDelAgente): Array<{ dia: string; prendido: boolean }> {
  return ORDEN_DE_LOS_DIAS.map((dia) => ({ dia: NOMBRE_DEL_DIA[dia], prendido: horario.dias.includes(dia) }));
}

/** Para la tarjeta de la pantalla: "Lunes a sábado · 8 a. m. a 7 p. m." o "Todos los días · a cualquier hora". */
export function textoCortoDelHorario(horario: HorarioDelAgente): string {
  const dias = textoDeLosDias(horario.dias);
  const conMayuscula = dias.charAt(0).toUpperCase() + dias.slice(1);
  const horas = horario.desdeHora === 0 && horario.hastaHora === 24 ? "a cualquier hora" : `${textoDeLaHora(horario.desdeHora)} a ${textoDeLaHora(horario.hastaHora)}`;
  return `${conMayuscula} · ${horas}`;
}

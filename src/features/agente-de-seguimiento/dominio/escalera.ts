/**
 * AGENTE DE SEGUIMIENTOS, parte 2 (#58): la escalera 15 min → 1 h → 3 d → 7 d, la hora de envío y "Recuperó con seguimiento".
 * Código puro, sin base y sin Next: lo prueba `npm run test:agente-de-seguimiento`.
 *
 * El agente SOLO programa: cada toque se vuelve un `Follow` (el sistema de seguimientos de siempre) con su hora exacta, y
 * ese sistema es el que envía. Aquí solo están las reglas de qué se programa y cuándo.
 */
import { horaDeSalida } from "./calendario";
import { HORARIO_DE_FABRICA, type HorarioDelAgente } from "./horario";
import type { Tiempo } from "./tiempos";


/** Los cuatro pasos de la escalera, en minutos de silencio de la clienta. */
export const ESCALERA: readonly Tiempo[] = [
  { valor: 15, unidad: "min" },
  { valor: 1, unidad: "h" },
  { valor: 3, unidad: "d" },
  { valor: 7, unidad: "d" },
];

/** El nombre corto del paso: "15 min", "1 h", "3 d", "7 d". */
export function etiquetaDelPaso(minutos: number): string {
  if (minutos % 1_440 === 0) return `${minutos / 1_440} d`;
  if (minutos % 60 === 0) return `${minutos / 60} h`;
  return `${minutos} min`;
}

/** El nombre del Follow que programa el agente: así se ve quién lo programó y de qué paso es. */
export const PREFIJO_DEL_FOLLOW_DEL_AGENTE = "Agente de seguimientos";

export function nombreDelFollowDelAgente(paso: string): string {
  return `${PREFIJO_DEL_FOLLOW_DEL_AGENTE} · ${paso}`;
}

export function esFollowDelAgente(nombre: string | null | undefined): boolean {
  return (nombre ?? "").trim().startsWith(PREFIJO_DEL_FOLLOW_DEL_AGENTE);
}

/**
 * La hora exacta en que sale: la deseada o, si cae fuera del horario del agente, el inicio del siguiente día permitido
 * (dominio/calendario.ts `horaDeSalida`). Sin horario vale el de fábrica: sin restricción. Nunca antes de `ahora`.
 */
export function horaDeEnvio(deseada: Date, ahora: Date, horario: HorarioDelAgente = HORARIO_DE_FABRICA): Date {
  return horaDeSalida(new Date(Math.max(deseada.getTime(), ahora.getTime())), horario);
}

/**
 * ¿Qué seguimiento recuperó a la clienta? El último que salió ANTES de que ella escribiera. null = escribió sin que hubiera
 * salido ninguno.
 */
export function quienRecupero<T extends { enviadoEn: Date }>(toques: readonly T[], respondioEn: Date): T | null {
  const antes = toques.filter((toque) => toque.enviadoEn.getTime() < respondioEn.getTime());
  if (antes.length === 0) return null;
  return antes.reduce((ultimo, toque) => (toque.enviadoEn.getTime() > ultimo.enviadoEn.getTime() ? toque : ultimo));
}

export function textoDeLaRecuperacion(paso: string): string {
  return `Recuperó con seguimiento: el de ${paso}`;
}

/** Cuántas clientas recuperó cada paso: una por chat y silencio (el último seguimiento antes de su respuesta). */
export function contarRecuperadosPorPaso(
  filas: ReadonlyArray<{ conversationId: string; inicioDelSilencio: Date; paso: string; enviadoEn: Date; respondioEn: Date | null }>,
): Record<string, number> {
  const grupos = new Map<string, typeof filas[number][]>();
  for (const fila of filas) {
    if (!fila.respondioEn) continue;
    const clave = `${fila.conversationId}|${fila.inicioDelSilencio.getTime()}`;
    grupos.set(clave, [...(grupos.get(clave) ?? []), fila]);
  }
  const cuenta: Record<string, number> = {};
  for (const grupo of grupos.values()) {
    const respuesta = new Date(Math.min(...grupo.map((fila) => (fila.respondioEn as Date).getTime())));
    const recupero = quienRecupero(grupo, respuesta);
    if (recupero) cuenta[recupero.paso] = (cuenta[recupero.paso] ?? 0) + 1;
  }
  return cuenta;
}

export type PlanDelMensajeProgramado =
  | { tipo: "texto"; texto: string }
  | { tipo: "foto"; imageUrl: string; texto: string }
  /** Un flujo del CRM (fotos y videos); `texto` es la pregunta corta que va después ("" = ninguna). */
  | { tipo: "flujo"; flujoId: string; flujoNombre: string; texto: string };

export type SeguimientoProgramado = {
  name: string;
  messageType: "TEXT" | "IMAGE";
  content: string;
  mediaUrl: string | null;
  actions: Array<{ order: number; messageType: "TEXT" | "IMAGE"; content: string; mediaUrl: string | null; flowId: string | null }>;
  executeAt: Date;
  timeType: "MINUTES";
  timeValue: number;
  /** Siempre: si la clienta escribe antes de la hora, el sistema de seguimientos lo cancela solo. */
  cancelOnActivity: true;
};

/** Lo que el agente le entrega al sistema de seguimientos: el mensaje, la hora exacta (dentro del horario) y quién lo programó. */
export function armarElSeguimientoProgramado(input: { plan: PlanDelMensajeProgramado; paso: string; ahora: Date; deseada?: Date; horario?: HorarioDelAgente }): SeguimientoProgramado {
  const { plan, paso, ahora } = input;
  const executeAt = horaDeEnvio(input.deseada ?? ahora, ahora, input.horario);
  const acciones: SeguimientoProgramado["actions"] = [];
  if (plan.tipo === "flujo") acciones.push({ order: 1, messageType: "TEXT", content: plan.flujoNombre, mediaUrl: null, flowId: plan.flujoId });
  if (plan.tipo === "foto") acciones.push({ order: 1, messageType: "IMAGE", content: plan.texto, mediaUrl: plan.imageUrl, flowId: null });
  if (plan.tipo === "texto" || (plan.tipo === "flujo" && plan.texto)) {
    acciones.push({ order: acciones.length + 1, messageType: "TEXT", content: plan.texto, mediaUrl: null, flowId: null });
  }
  const primera = acciones[0];
  return {
    name: nombreDelFollowDelAgente(paso),
    messageType: primera.messageType,
    content: primera.content,
    mediaUrl: primera.mediaUrl,
    actions: acciones,
    executeAt,
    timeType: "MINUTES",
    timeValue: Math.max(1, Math.ceil((executeAt.getTime() - ahora.getTime()) / 60_000)),
    cancelOnActivity: true,
  };
}

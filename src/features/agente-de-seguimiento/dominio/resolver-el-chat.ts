/**
 * AGENTE DE SEGUIMIENTOS: resolver el chat tras el seguimiento (decisión de Alexander, 14-dic-2026). Código puro.
 *
 * 1. Cuando el agente manda un seguimiento, RESUELVE el chat (sale de la bandeja de la asesora). La asesora se queda
 *    guardada en el chat: es a quien vuelve si la clienta responde.
 * 2. Queda "programado": la búsqueda de candidatos también mira los chats que resolvió el agente, y cuando toca el
 *    siguiente seguimiento se manda y se vuelve a resolver. Si el seguimiento no sale (la IA no lo aprobó o falló el
 *    envío), el chat se reabre y vuelve a la bandeja.
 * 3. Si la clienta responde, el chat se reabre (lo hace el webhook al llegar el mensaje) y vuelve a la misma asesora si
 *    está en turno; si no, entra al autoasignador normal.
 * 4. Si no responde nunca, a los días configurados pasa a Perdido sin reabrirse.
 * 5. No se resuelven: los chats con venta, con cotización enviada (etapa 3) o con una asesora que escribió hace menos
 *    de 24 horas. En esos el agente sigue como antes (en la etapa 3, el aviso a la asesora).
 *
 * Cómo se sabe que lo resolvió el agente: la fila del toque guarda `resolvioElChatEn` con la MISMA hora que queda en
 * `Conversation.closedAt`. Si alguien lo reabre o lo resuelve a mano, `closedAt` cambia y el chat deja de ser del agente.
 */
import { estaResuelto } from "@/lib/chat-resuelto";

import type { Etapa } from "./tiempos";

const MS_HORA = 3_600_000;

export type NoSeResuelve = "cotizacion_enviada" | "venta" | "asesora_24h" | "resuelto_a_mano";

export const TEXTO_DE_NO_SE_RESUELVE: Record<NoSeResuelve, string> = {
  cotizacion_enviada: "tiene cotización enviada (etapa 3): solo se avisa a la asesora",
  venta: "tiene venta",
  asesora_24h: "la asesora le escribió hace menos de 24 horas",
  resuelto_a_mano: "alguien del equipo lo resolvió a mano",
};

export type DecisionDeResolver = { resolver: true } | { resolver: false; motivo: NoSeResuelve };

/** ¿Se resuelve el chat después de mandar el seguimiento? */
export function debeResolverElChat(input: {
  /** La etapa en la que se quedó el chat (1, 2 o 3); null = no se clasificó. */
  etapaDelChat: Etapa | null;
  /** La etapa del CRM (GANADO = venta). */
  etapaCrm: string | null;
  ventaPagada: boolean;
  /** El último mensaje de una persona del equipo (no del bot ni del agente). */
  ultimaAsesoraEn: Date | null;
  /** El estado del chat antes de resolverlo y si ya estaba resuelto por el agente. */
  estadoDelChat: string | null;
  resueltoPorElAgente: boolean;
  ahora: Date;
}): DecisionDeResolver {
  if (input.etapaCrm === "GANADO" || input.ventaPagada) return { resolver: false, motivo: "venta" };
  if (input.etapaDelChat === 3) return { resolver: false, motivo: "cotizacion_enviada" };
  if (input.ultimaAsesoraEn && input.ahora.getTime() - input.ultimaAsesoraEn.getTime() < 24 * MS_HORA) {
    return { resolver: false, motivo: "asesora_24h" };
  }
  // Un chat que resolvió una persona no se toca: ni se marca como del agente ni se vuelve a abrir.
  if (estaResuelto(input.estadoDelChat) && !input.resueltoPorElAgente) return { resolver: false, motivo: "resuelto_a_mano" };
  return { resolver: true };
}

const hora = (valor: Date | string | null | undefined): number | null => {
  if (!valor) return null;
  const ms = valor instanceof Date ? valor.getTime() : Date.parse(valor);
  return Number.isFinite(ms) ? ms : null;
};

/** ¿El chat está resuelto y lo resolvió el agente? (su `closedAt` es exactamente la marca del último toque). */
export function resueltoPorElAgente(input: {
  estado: string | null | undefined;
  closedAt: Date | string | null | undefined;
  /** La marca más nueva de los toques de este chat (`resolvioElChatEn`). */
  marca: Date | string | null | undefined;
}): boolean {
  if (!estaResuelto(input.estado)) return false;
  const cerrado = hora(input.closedAt);
  const marca = hora(input.marca);
  return cerrado !== null && marca !== null && cerrado === marca;
}

/** Si un toque no sale en un chat que resolvió el agente: BLOQUEADO o FALLIDO lo reabren; SALTADO (un freno) no. */
export function reabreSiNoSale(estadoDelToque: string, resueltoPorElAgenteAntes: boolean): boolean {
  return resueltoPorElAgenteAntes && (estadoDelToque === "BLOQUEADO" || estadoDelToque === "FALLIDO");
}

export type AQuienVuelve = "misma_asesora" | "reparto";

/**
 * La clienta respondió: ¿a quién vuelve el chat? A la misma asesora si está en turno (o si el chat tiene el candado
 * "No reasignar"); si no, o si no tenía asesora, al autoasignador normal.
 */
export function aQuienVuelve(input: { asesoraUserId: string | null; asesoraEnTurno: boolean; candado: boolean }): AQuienVuelve {
  if (!input.asesoraUserId) return "reparto";
  if (input.asesoraEnTurno || input.candado) return "misma_asesora";
  return "reparto";
}

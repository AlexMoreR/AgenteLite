import { minutosHabilesEntre } from "./demora-de-asesora";

/**
 * QUIÉN PUEDE MOVER UN CHAT, sin base de datos (para probarlo solo).
 *
 * - OWNER/ADMIN: mueven cualquier chat a quien quieran, sin restricción.
 * - La supervisora reparte (se lo pasa a otra asesora) y toma chats SIN asesora, pero NO se asigna
 *   a sí misma un chat que ya tiene asesora, salvo que esa asesora lleve `minutosReasignar` o más
 *   sin contestar el último mensaje de la clienta (la misma regla de la reasignación por demora).
 * - Una asesora normal: sus chats y los que no tienen dueña (como siempre).
 */

export const MOTIVO_MANUAL = "manual";
export const MOTIVO_ADMIN = "admin";
export const MOTIVO_SUPERVISORA_POR_DEMORA = "supervisora-por-demora";

export const ERROR_CHAT_DE_OTRA_PERSONA = "Ese chat es de otra persona. Pidele a un administrador que lo mueva.";

export type EntradaTomarChatAjeno = {
  /** OWNER o ADMIN del negocio. */
  esAdmin: boolean;
  esSupervisora: boolean;
  actorId: string;
  /** Asesora actual del chat (null = sin asesora). */
  asesoraActualId: string | null;
  asesoraActualNombre?: string | null;
  /** A quién queda (null = soltar). */
  destinoId: string | null;
  /** ¿El último mensaje del chat es de la clienta? (ultimoMensajeEsDeLaClienta) */
  ultimoEsDeLaClienta: boolean;
  /** Primer mensaje de la clienta sin respuesta (ms); null si no hay espera. */
  esperaDesde: number | null;
  /** Última asignación del chat a la asesora actual (ms), si hay nota. */
  ultimaAsignacion: number | null;
  ahora: Date;
  /** `minutosReasignar` de la configuración. */
  minutosReasignar: number;
};

export type DecisionTomarChatAjeno =
  | { permitido: true; motivo: string; deQuien: string | null }
  | { permitido: false; error: string };

export function mensajeDeChatAjeno(nombre: string | null | undefined, minutos: number): string {
  const quien = nombre?.trim() || "otra asesora";
  return `Este chat es de ${quien}. Solo puedes tomarlo si lleva ${minutos} minutos sin contestar.`;
}

/** ¿La asesora lleva `minutosReasignar` o más (hábiles) sin contestar el último mensaje de la clienta? */
export function llevaDemoraSinContestar(entrada: EntradaTomarChatAjeno): boolean {
  if (!entrada.ultimoEsDeLaClienta || entrada.esperaDesde === null) return false;
  const inicio = Math.max(entrada.esperaDesde, entrada.ultimaAsignacion ?? Number.NEGATIVE_INFINITY);
  return minutosHabilesEntre(inicio, entrada.ahora.getTime()) >= entrada.minutosReasignar;
}

export function puedeTomarChatAjeno(entrada: EntradaTomarChatAjeno): DecisionTomarChatAjeno {
  const { actorId, asesoraActualId, destinoId } = entrada;
  const cambiaDeAsesora = destinoId !== asesoraActualId;
  const quitaChatAjeno = !!asesoraActualId && asesoraActualId !== actorId && cambiaDeAsesora;
  const deQuien = quitaChatAjeno ? asesoraActualId : null;

  if (entrada.esAdmin) {
    return { permitido: true, motivo: quitaChatAjeno ? MOTIVO_ADMIN : MOTIVO_MANUAL, deQuien };
  }

  if (entrada.esSupervisora) {
    // Solo se bloquea que ella misma se quede con el chat de otra asesora.
    if (quitaChatAjeno && destinoId === actorId) {
      if (llevaDemoraSinContestar(entrada)) {
        return { permitido: true, motivo: MOTIVO_SUPERVISORA_POR_DEMORA, deQuien };
      }
      return { permitido: false, error: mensajeDeChatAjeno(entrada.asesoraActualNombre, entrada.minutosReasignar) };
    }
    return { permitido: true, motivo: MOTIVO_MANUAL, deQuien };
  }

  // Asesora normal: sus chats y los sin dueña. Pasarlo a otra o soltarlo solo con uno propio o libre.
  const esChatPropio = !asesoraActualId || asesoraActualId === actorId;
  const seLoDaAOtra = destinoId !== null && destinoId !== actorId;
  if ((seLoDaAOtra || destinoId === null) && !esChatPropio) {
    return { permitido: false, error: ERROR_CHAT_DE_OTRA_PERSONA };
  }
  return { permitido: true, motivo: MOTIVO_MANUAL, deQuien: null };
}

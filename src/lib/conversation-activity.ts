import { registrarDesdeActividad } from "@/features/embudo/servicios/eventos";
import type { CambioDelCandado } from "@/features/chats/domain/candado-no-reasignar";
import { prisma } from "@/lib/prisma";

// Tipos de evento de actividad que se registran en la línea de tiempo del chat
// como mensajes de tipo SYSTEM (badges centrados con popover de fecha).
export type ConversationActivityKind =
  | "assigned"
  | "unassigned"
  | "resolved"
  | "reopened"
  | "tag_added"
  | "tag_removed"
  | "stage_changed"
  // Segundo asesor del chat (ver chats-asignacion-compartida.ts).
  | "segundo_asesor_agregado"
  | "segundo_asesor_quitado"
  // Candado "No reasignar" (ver features/chats/domain/candado-no-reasignar.ts).
  | CambioDelCandado
  // Nota interna que escribe una asesora. No se envia al cliente: vive solo en el chat.
  | "note";

/**
 * Registra un evento de actividad como mensaje SYSTEM en la conversación.
 * NO actualiza lastMessageAt (para que la conversación no salte en la lista) y se
 * marca con rawPayload.source = "activity" para distinguirlo y excluirlo de previews/contadores.
 */
export async function recordConversationActivity(input: {
  workspaceId: string;
  conversationId: string;
  channelId?: string | null;
  contactId?: string | null;
  kind: ConversationActivityKind;
  text: string;
  /*
    QUIEN lo hizo, como dato y no como texto.

    Hasta ahora el autor solo vivia dentro de `text` ("Magilus asigno a Maria"), asi que para saber
    que hizo cada persona habia que adivinar leyendo nombres: dos Marias, un cambio de nombre o una
    nota sin autor y ya estaba mal. Con el id se puede contar de verdad (Alex, 28-09-2026).

    Es opcional porque no todo tiene autor: lo que hace el agente, o un reloj del servidor, no lo
    hizo nadie. Va en rawPayload para no migrar la base de produccion.
  */
  actorUserId?: string | null;
  /**
   * A QUIEN se le asigno el chat, como dato (en "assigned"; en las del segundo asesor, a quien se
   * agrego o quito). Antes solo estaba en el texto
   * ("Magilus asigno a Genesis Moreno") y para contar "asignados hoy" por vendedora habia que
   * adivinar por el nombre (Alex, 02-10-2026).
   */
  assigneeUserId?: string | null;
  /** Con que control se hizo, cuando importa distinguirlo (ver assignChatAction). */
  origen?: string | null;
  /**
   * En una reasignacion ("assigned" que le quita el chat a alguien): a QUIEN se le quito, como dato,
   * para contar despues por asesora sin leer nombres (ver services/demora-de-asesora.ts).
   */
  reasignadoDeUserId?: string | null;
  /** Por qué se movió el chat: manual, admin, supervisora-por-demora (ver tomar-chat-ajeno.ts). */
  motivo?: string | null;
  /** Android, iPhone, Windows... Sale de la cabecera del navegador. */
  dispositivo?: string | null;
}) {
  const text = input.text.trim();
  if (!text || !input.conversationId) {
    return;
  }

  try {
    await prisma.message.create({
      data: {
        workspaceId: input.workspaceId,
        conversationId: input.conversationId,
        channelId: input.channelId ?? null,
        contactId: input.contactId ?? null,
        direction: "OUTBOUND",
        type: "SYSTEM",
        status: "SENT",
        content: text,
        rawPayload: {
          source: "activity",
          kind: input.kind,
          actorUserId: input.actorUserId ?? null,
          ...(input.assigneeUserId ? { assigneeUserId: input.assigneeUserId } : {}),
          ...(input.origen ? { origen: input.origen } : {}),
          ...(input.reasignadoDeUserId ? { reasignadoDeUserId: input.reasignadoDeUserId } : {}),
          ...(input.motivo ? { motivo: input.motivo } : {}),
          ...(input.dispositivo ? { dispositivo: input.dispositivo } : {}),
        } as never,
      },
    });
    /*
      Embudo F1: toda asignación y todo cambio de etapa pasan por acá, así que acá se miden
      (ASIGNADA, ETAPA_CRM). Va en segundo plano y no lanza: no cambia nada de la acción.
    */
    if (input.kind === "assigned" || input.kind === "stage_changed") {
      registrarDesdeActividad({ ...input, text });
    }
  } catch {
    // El registro de actividad nunca debe romper la acción principal.
  }
}

/**
 * Texto de la actividad del segundo asesor, con el mismo estilo que la de asignacion
 * ("Magilus asignó a Maria"): "Magilus agregó a Maria al chat" / "Magilus quitó a Maria del chat".
 */
export function textoDeSegundoAsesor(
  kind: "segundo_asesor_agregado" | "segundo_asesor_quitado",
  actorName: string,
  asesorName: string,
): string {
  return kind === "segundo_asesor_agregado"
    ? `${actorName} agregó a ${asesorName} al chat`
    : `${actorName} quitó a ${asesorName} del chat`;
}

/**
 * Texto de la nota gris del candado "No reasignar". Es interna del chat: nunca se manda por WhatsApp.
 * "Maria prendió el candado (no reasignar)" / "Maria apagó el candado" / "Magilus quitó el candado".
 */
export function textoDelCandado(kind: CambioDelCandado, actorName: string): string {
  if (kind === "candado_prendido") return `${actorName} prendió el candado (no reasignar)`;
  if (kind === "candado_apagado") return `${actorName} apagó el candado`;
  return `${actorName} quitó el candado`;
}

// Detecta si un payload corresponde a una actividad (no a una llamada u otro SYSTEM).
export function isActivityRawPayload(rawPayload: unknown): boolean {
  return Boolean(
    rawPayload &&
      typeof rawPayload === "object" &&
      !Array.isArray(rawPayload) &&
      (rawPayload as { source?: unknown }).source === "activity",
  );
}

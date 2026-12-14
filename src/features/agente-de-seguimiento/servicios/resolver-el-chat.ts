import { candadoVigente } from "@/features/chats/domain/candado-no-reasignar";
import { alCambiarEstadoDelChat } from "@/lib/al-resolver-chat";
import { calcularReparto } from "@/lib/channel-collaborators";
import { ESTADOS_ABIERTOS, ESTADOS_RESUELTOS } from "@/lib/chat-resuelto";
import { recordConversationActivity } from "@/lib/conversation-activity";
import { filtrarSinPausaManual } from "@/lib/en-linea";
import { filtrarPorHorario } from "@/lib/horario-de-reparto";
import { prisma } from "@/lib/prisma";
import { notifyRealtimeUpdate } from "@/lib/realtime-notify";
import { autoAssignConversationToCollaborator } from "@/lib/reparto-de-leads";

import type { Etapa } from "../dominio/tiempos";
import { aQuienVuelve, debeResolverElChat, resueltoPorElAgente, TEXTO_DE_NO_SE_RESUELVE } from "../dominio/resolver-el-chat";

/**
 * AGENTE DE SEGUIMIENTOS: la parte con base de datos de "resolver el chat tras el seguimiento" (las reglas están en
 * dominio/resolver-el-chat.ts). Nada de esto manda mensajes a la clienta.
 */

const MS_HORA = 3_600_000;
const PREFIJO = "Agente de seguimientos";

/**
 * Los ids de los chats que resolvió el agente y siguen así (para la búsqueda de candidatos). Solo los marcados desde
 * `desde`; los que alguien reabrió o resolvió a mano no salen.
 */
export async function chatsResueltosPorElAgente(workspaceId: string, desde: Date): Promise<Set<string>> {
  const filas = await prisma.seguimientoDelAgente.findMany({
    where: { workspaceId, resolvioElChatEn: { not: null, gte: desde } },
    select: { conversationId: true, resolvioElChatEn: true },
  });
  if (filas.length === 0) return new Set();
  const marcaDe = new Map<string, Date>();
  for (const fila of filas) {
    const previa = marcaDe.get(fila.conversationId);
    if (fila.resolvioElChatEn && (!previa || fila.resolvioElChatEn.getTime() > previa.getTime())) marcaDe.set(fila.conversationId, fila.resolvioElChatEn);
  }
  const chats = await prisma.conversation.findMany({
    where: { workspaceId, id: { in: [...marcaDe.keys()] }, status: { in: [...ESTADOS_RESUELTOS] } },
    select: { id: true, status: true, closedAt: true },
  });
  return new Set(chats.filter((chat) => resueltoPorElAgente({ estado: chat.status, closedAt: chat.closedAt, marca: marcaDe.get(chat.id) })).map((chat) => chat.id));
}

/** ¿Este chat lo tiene resuelto el agente ahora mismo? */
export async function estaResueltoPorElAgente(workspaceId: string, conversationId: string): Promise<boolean> {
  const [chat, marca] = await Promise.all([
    prisma.conversation.findFirst({ where: { id: conversationId, workspaceId }, select: { status: true, closedAt: true } }),
    prisma.seguimientoDelAgente.findFirst({
      where: { workspaceId, conversationId, resolvioElChatEn: { not: null } },
      orderBy: { resolvioElChatEn: "desc" },
      select: { resolvioElChatEn: true },
    }),
  ]);
  return Boolean(chat && resueltoPorElAgente({ estado: chat.status, closedAt: chat.closedAt, marca: marca?.resolvioElChatEn }));
}

/** El último mensaje de una persona del equipo en el chat (manual del CRM, o desde el celular pasado el primer minuto). */
async function ultimaAsesoraEn(conversationId: string, ahora: Date): Promise<Date | null> {
  const desde = new Date(ahora.getTime() - 24 * MS_HORA);
  const [chat, manual] = await Promise.all([
    prisma.conversation.findUnique({ where: { id: conversationId }, select: { startedAt: true } }),
    prisma.message.findFirst({
      where: {
        conversationId,
        direction: "OUTBOUND",
        deletedAt: null,
        createdAt: { gte: desde },
        OR: [{ rawPayload: { path: ["source"], equals: "manual" } }, { rawPayload: { path: ["source"], equals: "instance" } }],
      },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true, rawPayload: true },
    }),
  ]);
  if (!manual) return null;
  const origen = (manual.rawPayload as { source?: unknown } | null)?.source;
  // Lo del primer minuto desde el celular es el automático de la línea (la misma regla de la búsqueda de candidatos).
  if (origen === "instance" && chat?.startedAt && manual.createdAt.getTime() < chat.startedAt.getTime() + 60_000) return null;
  return manual.createdAt;
}

async function avisarEstado(workspaceId: string, conversationId: string, resuelto: boolean) {
  await notifyRealtimeUpdate({ workspaceId, conversationId, type: "chat-estado", data: { source: "agent", resolved: resuelto } }).catch(() => undefined);
}

/**
 * Después de un seguimiento ENVIADO: resuelve el chat (o, si ya lo tenía resuelto el agente, corre la marca a este
 * toque). Devuelve si quedó resuelto por el agente. Nunca lanza.
 */
export async function resolverTrasElToque(input: {
  workspaceId: string;
  filaId: string;
  conversationId: string;
  contactId: string;
  channelId: string | null;
  etapaDelChat: Etapa | null;
  etapaCrm: string | null;
  ahora: Date;
}): Promise<boolean> {
  try {
    const { workspaceId, conversationId, ahora } = input;
    const [chat, deAgente, asesora, venta] = await Promise.all([
      prisma.conversation.findFirst({ where: { id: conversationId, workspaceId }, select: { status: true } }),
      estaResueltoPorElAgente(workspaceId, conversationId),
      ultimaAsesoraEn(conversationId, ahora),
      prisma.ventaDePauta.count({ where: { workspaceId, contactId: input.contactId } }),
    ]);
    if (!chat) return false;
    const decision = debeResolverElChat({
      etapaDelChat: input.etapaDelChat,
      etapaCrm: input.etapaCrm,
      ventaPagada: venta > 0,
      ultimaAsesoraEn: asesora,
      estadoDelChat: chat.status,
      resueltoPorElAgente: deAgente,
      ahora,
    });
    if (!decision.resolver) {
      // Ya lo tenía resuelto el agente y ahora no corresponde (p. ej. pasó a etapa 3): vuelve a la bandeja.
      if (deAgente) await reabrirElChat({ ...input, motivo: TEXTO_DE_NO_SE_RESUELVE[decision.motivo] });
      return false;
    }
    if (deAgente) {
      // Sigue resuelto: solo se corre la marca a la hora de este toque (closedAt y la fila con la misma hora).
      await prisma.$transaction([
        prisma.conversation.update({ where: { id: conversationId }, data: { closedAt: ahora } }),
        prisma.seguimientoDelAgente.update({ where: { id: input.filaId }, data: { resolvioElChatEn: ahora } }),
      ]);
      return true;
    }
    const cerrado = await prisma.conversation.updateMany({
      where: { id: conversationId, workspaceId, status: { in: [...ESTADOS_ABIERTOS] } },
      data: { status: "CLOSED", closedAt: ahora },
    });
    if (cerrado.count === 0) return false;
    await prisma.seguimientoDelAgente.update({ where: { id: input.filaId }, data: { resolvioElChatEn: ahora } });
    await recordConversationActivity({
      workspaceId,
      conversationId,
      channelId: input.channelId,
      contactId: input.contactId,
      kind: "resolved",
      actorUserId: null,
      text: `${PREFIJO} resolvió el chat tras el seguimiento. Vuelve a la bandeja si la clienta responde.`,
    }).catch(() => null);
    // Igual que el botón Resolver: fuera las tareas y los automáticos pendientes (lib/al-resolver-chat).
    alCambiarEstadoDelChat({ workspaceId, conversationId, contactId: input.contactId, anterior: chat.status, nuevo: "CLOSED" });
    await avisarEstado(workspaceId, conversationId, true);
    return true;
  } catch (error) {
    console.warn("[agente-de-seguimiento] no se pudo resolver el chat", {
      conversationId: input.conversationId,
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

/** Reabre un chat que tenía resuelto el agente (vuelve a la bandeja de su asesora). Nunca lanza. */
export async function reabrirElChat(input: {
  workspaceId: string;
  conversationId: string;
  contactId: string;
  channelId: string | null;
  motivo: string;
}): Promise<boolean> {
  try {
    const abierto = await prisma.conversation.updateMany({
      where: { id: input.conversationId, workspaceId: input.workspaceId, status: { in: [...ESTADOS_RESUELTOS] } },
      data: { status: "OPEN", closedAt: null },
    });
    if (abierto.count === 0) return false;
    await recordConversationActivity({
      workspaceId: input.workspaceId,
      conversationId: input.conversationId,
      channelId: input.channelId,
      contactId: input.contactId,
      kind: "reopened",
      actorUserId: null,
      text: `${PREFIJO} reabrió el chat: ${input.motivo}.`,
    }).catch(() => null);
    alCambiarEstadoDelChat({ workspaceId: input.workspaceId, conversationId: input.conversationId, contactId: input.contactId, anterior: "CLOSED", nuevo: "OPEN" });
    await avisarEstado(input.workspaceId, input.conversationId, false);
    return true;
  } catch (error) {
    console.warn("[agente-de-seguimiento] no se pudo reabrir el chat", {
      conversationId: input.conversationId,
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

/** ¿La asesora está en turno en esta línea? (colaboradora que recibe, miembro activo, en su horario y sin pausa a mano). */
async function asesoraEnTurno(workspaceId: string, channelId: string | null, userId: string, ahora: Date): Promise<boolean> {
  if (!channelId) return false;
  const [canal, miembro] = await Promise.all([
    prisma.whatsAppChannel.findUnique({ where: { id: channelId }, select: { metadata: true } }),
    prisma.workspaceMember.findFirst({ where: { workspaceId, userId, isActive: true }, select: { userId: true } }),
  ]);
  if (!miembro || !calcularReparto(canal?.metadata).includes(userId)) return false;
  const enHorario = await filtrarPorHorario(workspaceId, [userId], ahora);
  if (!enHorario.includes(userId)) return false;
  return (await filtrarSinPausaManual(workspaceId, [userId], ahora)).has(userId);
}

/**
 * La clienta respondió a un seguimiento que resolvió el chat: se asegura de que el chat esté abierto (el webhook ya lo
 * reabre al llegar el mensaje) y decide a quién vuelve: la misma asesora si está en turno; si no, el autoasignador.
 * Nunca lanza.
 */
export async function alResponderLaClienta(input: { workspaceId: string; conversationId: string; ahora: Date }): Promise<void> {
  const { workspaceId, conversationId, ahora } = input;
  try {
    const chat = await prisma.conversation.findFirst({
      where: { id: conversationId, workspaceId },
      select: { status: true, closedAt: true, contactId: true, channelId: true, assignedToUserId: true, noReasignarAt: true, contact: { select: { crmStage: true } } },
    });
    if (!chat) return;
    if (await estaResueltoPorElAgente(workspaceId, conversationId)) {
      await reabrirElChat({ workspaceId, conversationId, contactId: chat.contactId, channelId: chat.channelId, motivo: "la clienta respondió" });
    }
    if (!chat.channelId) return;
    const asesora = chat.assignedToUserId;
    const enTurno = asesora ? await asesoraEnTurno(workspaceId, chat.channelId, asesora, ahora) : false;
    const destino = aQuienVuelve({
      asesoraUserId: asesora,
      asesoraEnTurno: enTurno,
      candado: candadoVigente({ noReasignarAt: chat.noReasignarAt, crmStage: chat.contact.crmStage }, ahora),
    });
    if (destino === "misma_asesora") return;
    if (asesora) {
      // Solo si sigue siendo de ella: si alguien la reasignó mientras tanto, no se toca.
      const soltado = await prisma.conversation.updateMany({ where: { id: conversationId, assignedToUserId: asesora }, data: { assignedToUserId: null } });
      if (soltado.count === 0) return;
      const nombre = (await prisma.user.findUnique({ where: { id: asesora }, select: { name: true } }))?.name?.trim() || "La asesora";
      await recordConversationActivity({
        workspaceId,
        conversationId,
        channelId: chat.channelId,
        contactId: chat.contactId,
        kind: "note",
        actorUserId: null,
        text: `${PREFIJO}: la clienta respondió y ${nombre} no está en turno. El chat pasa al reparto.`,
      }).catch(() => null);
    }
    await autoAssignConversationToCollaborator({ conversationId, channelId: chat.channelId, workspaceId, ahora });
  } catch (error) {
    console.warn("[agente-de-seguimiento] no se pudo devolver el chat a una asesora", {
      conversationId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

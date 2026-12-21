import { prisma } from "@/lib/prisma";
import { avisarAsignacionPorPush } from "@/lib/reparto-de-leads";

import { PREFIJO_CONFIG_DEMORA, leerConfigDemoraDeTexto, ultimoMensajeEsDeLaClienta } from "../domain/demora-de-asesora";
import {
  puedeTomarChatAjeno,
  type DecisionTomarChatAjeno,
  type EntradaTomarChatAjeno,
} from "../domain/tomar-chat-ajeno";

/*
  La parte con base de datos de `puedeTomarChatAjeno`: lee lo que la regla necesita (minutos de la
  configuración de demora, último mensaje, desde cuándo espera la clienta, última asignación) y
  decide. Solo se consulta cuando la supervisora se quiere quedar con el chat de otra asesora.
  Lo usan assignChatAction y assignOfficialApiChat.
*/

type Quien = {
  workspaceId: string;
  actorId: string;
  esAdmin: boolean;
  esSupervisora: boolean;
};

type Chat = {
  id: string;
  source: "agent" | "official";
  assignedToUserId: string | null;
};

export async function decidirTomaDeChat(
  quien: Quien,
  chat: Chat,
  destinoId: string | null,
  ahora = new Date(),
): Promise<DecisionTomarChatAjeno> {
  const base = {
    esAdmin: quien.esAdmin,
    esSupervisora: quien.esSupervisora,
    actorId: quien.actorId,
    asesoraActualId: chat.assignedToUserId,
    destinoId,
    ahora,
  };
  const seQuedaConElChatDeOtra =
    !quien.esAdmin && quien.esSupervisora && !!chat.assignedToUserId && chat.assignedToUserId !== quien.actorId && destinoId === quien.actorId;

  let extra: Pick<
    EntradaTomarChatAjeno,
    "asesoraActualNombre" | "ultimoEsDeLaClienta" | "esperaDesde" | "ultimaAsignacion" | "minutosReasignar"
  > = {
    asesoraActualNombre: null,
    ultimoEsDeLaClienta: false,
    esperaDesde: null,
    ultimaAsignacion: null,
    minutosReasignar: leerConfigDemoraDeTexto(null).minutosReasignar,
  };

  if (seQuedaConElChatDeOtra && chat.assignedToUserId) {
    const [configFila, asesora] = await Promise.all([
      prisma.appSetting.findUnique({ where: { key: `${PREFIJO_CONFIG_DEMORA}${quien.workspaceId}` } }),
      prisma.user.findUnique({ where: { id: chat.assignedToUserId }, select: { name: true, email: true } }),
    ]);
    const minutosReasignar = leerConfigDemoraDeTexto(configFila?.value).minutosReasignar;
    const espera = await leerEspera(chat);
    const ultimaAsignacion = await leerUltimaAsignacion(quien.workspaceId, chat, chat.assignedToUserId);
    extra = {
      asesoraActualNombre: asesora?.name?.trim() || asesora?.email || null,
      ultimoEsDeLaClienta: ultimoMensajeEsDeLaClienta(espera.ultimaDireccion),
      esperaDesde: espera.desde,
      ultimaAsignacion,
      minutosReasignar,
    };
  }

  return puedeTomarChatAjeno({ ...base, ...extra });
}

/** Dirección del último mensaje real y desde cuándo la clienta espera (su primer mensaje tras la última respuesta nuestra). */
async function leerEspera(chat: Chat): Promise<{ ultimaDireccion: string | null; desde: number | null }> {
  const mensajes =
    chat.source === "official"
      ? await prisma.officialApiMessage.findMany({
          where: { conversationId: chat.id, failedAt: null, status: { not: "FAILED" } },
          orderBy: { createdAt: "desc" },
          take: 200,
          select: { direction: true, createdAt: true },
        })
      : await prisma.message.findMany({
          where: {
            conversationId: chat.id,
            type: { not: "SYSTEM" },
            isStatusBroadcast: false,
            deletedAt: null,
            failedAt: null,
            status: { not: "FAILED" },
          },
          orderBy: { createdAt: "desc" },
          take: 200,
          select: { direction: true, createdAt: true },
        });
  const ultimaDireccion = mensajes[0]?.direction ?? null;
  if (!ultimoMensajeEsDeLaClienta(ultimaDireccion)) return { ultimaDireccion, desde: null };
  let desde = mensajes[0].createdAt.getTime();
  for (const mensaje of mensajes) {
    if (mensaje.direction !== "INBOUND") break;
    desde = mensaje.createdAt.getTime();
  }
  return { ultimaDireccion, desde };
}

/** La última nota "assigned" de este chat a la asesora actual (si se lo acaban de pasar, no tiene la culpa). */
async function leerUltimaAsignacion(workspaceId: string, chat: Chat, asesoraId: string): Promise<number | null> {
  if (chat.source !== "agent") return null;
  const nota = await prisma.message.findFirst({
    where: {
      workspaceId,
      conversationId: chat.id,
      type: "SYSTEM",
      AND: [{ rawPayload: { path: ["kind"], equals: "assigned" } }, { rawPayload: { path: ["assigneeUserId"], equals: asesoraId } }],
    },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  return nota?.createdAt.getTime() ?? null;
}

/** Push a la asesora a la que le quitaron el chat. Nunca lanza y nunca escribe a la clienta. */
export function avisarChatQuitado(input: { conversationId: string; asesoraId: string; quienLoMovio: string }): void {
  void avisarAsignacionPorPush({
    conversationId: input.conversationId,
    userId: input.asesoraId,
    titulo: "Te quitaron un chat",
    cuerpoPrefijo: `${input.quienLoMovio} lo movió`,
  });
}

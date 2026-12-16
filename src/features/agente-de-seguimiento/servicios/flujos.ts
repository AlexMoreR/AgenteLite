import { getCreatedFlowItems } from "@/features/flows/services/getCreatedFlowItems";
import { getFlowReply, type FlowStep } from "@/lib/agent-product-flow";
import {
  sendEvolutionDocumentMessage,
  sendEvolutionImageMessage,
  sendEvolutionTextMessageWithReconnect,
  sendEvolutionVideoMessage,
} from "@/lib/evolution";
import { PAUSAS } from "@/lib/flujos/envio-de-flujo";
import { prisma } from "@/lib/prisma";

import type { FlujoDelCrm } from "../dominio/flujos";

/**
 * AGENTE DE SEGUIMIENTOS (#45): lo que toca la base y el gateway para mandar un flujo (fotos y videos del CRM).
 * Se manda directo por la línea de ventas de la clienta, paso por paso y en orden (el audio no se manda, igual que desde el chat).
 */

/** El origen de cada paso del flujo en el chat. Distinto del de los textos del agente: un paso no cuenta como "seguimiento ya enviado". */
export const ORIGEN_DEL_PASO_DE_FLUJO = "agente-de-seguimiento-flujo";

const esperar = (ms: number) => new Promise((resolver) => setTimeout(resolver, ms));

/** Los flujos que existen en el CRM y que el agente puede mandar (los de las líneas de WhatsApp normales; no la API oficial). */
export async function leerFlujosDelCrm(workspaceId: string): Promise<FlujoDelCrm[]> {
  const items = await getCreatedFlowItems({ workspaceId, includeOfficialApi: false });
  return items.filter((item) => item.sourceType === "evolution").map((item) => ({ id: item.id, nombre: item.title.trim() || "Flujo sin nombre" }));
}

/** Los flujos que ya le llegaron a este chat: los del agente (nombre) y los que una asesora o el bot mandó (id). */
export async function flujosYaEnviados(workspaceId: string, conversationId: string): Promise<string[]> {
  const [delAgente, manuales] = await Promise.all([
    prisma.seguimientoDelAgente.findMany({
      where: { workspaceId, conversationId, flujo: { not: null } },
      select: { flujo: true },
    }),
    prisma.envioDeFlujo.findMany({ where: { workspaceId, conversationId }, select: { flowId: true } }),
  ]);
  return [...delAgente.map((fila) => fila.flujo as string), ...manuales.map((fila) => fila.flowId)];
}

/** Los pasos de un flujo, sin el audio. Vacío = no se puede mandar. */
export async function pasosDelFlujo(workspaceId: string, flowId: string): Promise<FlowStep[]> {
  const respuesta = await getFlowReply({ workspaceId, flowId, includeOfficialApi: false }).catch(() => null);
  return (respuesta?.steps ?? []).filter((paso) => paso.kind !== "audio");
}

type Destino = { workspaceId: string; conversationId: string; channelId: string; contactId: string; instancia: string; telefono: string };

async function mandarUnPaso(paso: FlowStep, destino: Destino) {
  switch (paso.kind) {
    case "text":
      return sendEvolutionTextMessageWithReconnect({ instanceName: destino.instancia, phoneNumber: destino.telefono, text: paso.content });
    case "image":
      return sendEvolutionImageMessage({ instanceName: destino.instancia, phoneNumber: destino.telefono, imageUrl: paso.url, caption: paso.caption });
    case "video":
      return sendEvolutionVideoMessage({ instanceName: destino.instancia, phoneNumber: destino.telefono, videoUrl: paso.url, caption: paso.caption });
    case "document":
      return sendEvolutionDocumentMessage({
        instanceName: destino.instancia,
        phoneNumber: destino.telefono,
        documentUrl: paso.url,
        caption: paso.caption,
        fileName: paso.fileName,
      });
    default:
      return null;
  }
}

async function guardarElPaso(paso: FlowStep, destino: Destino, enviado: unknown, nombreDelFlujo: string) {
  if (paso.kind === "audio") return;
  const externalId = (enviado as { externalId?: string | null } | null)?.externalId?.trim() || "";
  const datos = {
    workspaceId: destino.workspaceId,
    conversationId: destino.conversationId,
    channelId: destino.channelId,
    contactId: destino.contactId,
    direction: "OUTBOUND" as const,
    type: paso.kind === "text" ? ("TEXT" as const) : paso.kind === "image" ? ("IMAGE" as const) : paso.kind === "video" ? ("VIDEO" as const) : ("DOCUMENT" as const),
    status: "SENT" as const,
    content: paso.kind === "text" ? paso.content : (paso.caption ?? ""),
    ...(paso.kind === "text" ? {} : { mediaUrl: paso.url }),
    sentAt: new Date(),
    rawPayload: { source: ORIGEN_DEL_PASO_DE_FLUJO, flujo: nombreDelFlujo, evolution: enviado } as never,
  };
  if (externalId) {
    await prisma.message.upsert({
      where: { channelId_externalId: { channelId: destino.channelId, externalId } },
      create: { ...datos, externalId },
      update: { ...datos, externalId },
    });
  } else {
    await prisma.message.create({ data: datos });
  }
}

export type ResultadoDelFlujo = { enviados: number; fallidos: number; error: string | null };

/**
 * Manda los pasos en orden. Si uno falla se corta ahí: lo que ya salió no se deshace y no se reintenta (no se le manda dos veces
 * el mismo video a una clienta).
 */
export async function mandarElFlujo(pasos: readonly FlowStep[], destino: Destino, nombreDelFlujo: string): Promise<ResultadoDelFlujo> {
  const resultado: ResultadoDelFlujo = { enviados: 0, fallidos: 0, error: null };
  for (const [indice, paso] of pasos.entries()) {
    try {
      const enviado = await mandarUnPaso(paso, destino);
      resultado.enviados += 1;
      await guardarElPaso(paso, destino, enviado, nombreDelFlujo).catch((error) =>
        console.warn("[agente-de-seguimiento] el paso del flujo salió pero no se pudo guardar en el chat", {
          conversationId: destino.conversationId,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    } catch (error) {
      resultado.fallidos += 1;
      resultado.error = `no salió el paso ${indice + 1} del flujo: ${error instanceof Error ? error.message : String(error)}`.slice(0, 300);
      console.error("[agente-de-seguimiento] no se pudo mandar un paso del flujo", { conversationId: destino.conversationId, paso: indice });
      break;
    }
    if (indice < pasos.length - 1) await esperar(paso.kind === "text" ? PAUSAS.PAUSA_TRAS_TEXTO_MS : PAUSAS.PAUSA_TRAS_ARCHIVO_MS);
  }
  return resultado;
}

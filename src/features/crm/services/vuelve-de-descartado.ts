import { randomUUID } from "node:crypto";

import { prisma } from "@/lib/prisma";
import { recordConversationActivity } from "@/lib/conversation-activity";
import { registrarCambioDeEtapa } from "@/lib/historial-etapa";
import {
  ETIQUETA_VOLVIO,
  NOTA_HISTORIAL_VOLVIO,
  ORIGEN_NOTA_VOLVIO,
  decidirVueltaDeDescartado,
  type MarcaDeVuelta,
} from "@/features/crm/domain/vuelve-de-descartado";

/**
 * Pone en marcha la regla de `domain/vuelve-de-descartado.ts` cuando entra un mensaje de la clienta.
 *
 * Se ESPERA en el webhook, antes del agente y del reparto: así, si el agente pide asesora en ese
 * mismo mensaje, el chat ya está sin dueña y la rueda lo reparte (sin la que la descartó).
 * Nunca lanza: si algo falla, el mensaje sigue su curso como antes.
 *
 * `conversacion` es el chat de Evolution/WAHA. Por la API oficial (Ventas 2) no hay chat de esa
 * tabla: ahí solo se cambia la etapa y se pone la etiqueta.
 */
export async function sacarDeDescartadoSiVolvio(input: {
  workspaceId: string;
  contactId: string;
  /** El mensaje entró por un anuncio de Meta. */
  vieneDeAnuncio?: boolean;
  conversacion?: { id: string; channelId: string | null; repartir: boolean } | null;
}): Promise<boolean> {
  try {
    const contacto = await prisma.contact.findFirst({
      where: { id: input.contactId, workspaceId: input.workspaceId },
      select: { crmStage: true, lostReason: true, bloqueadoEn: true, excludedFromCrm: true, metadata: true },
    });
    if (!contacto || contacto.crmStage !== "PERDIDO") return false;

    const descarte = await prisma.historialEtapa.findFirst({
      where: { workspaceId: input.workspaceId, contactId: input.contactId, etapaNueva: "PERDIDO" },
      orderBy: { creadoEn: "desc" },
      select: { etapaAnterior: true, quien: true, creadoEn: true },
    });
    const vuelta = decidirVueltaDeDescartado({
      etapa: contacto.crmStage,
      motivoDelDescarte: contacto.lostReason,
      bloqueado: Boolean(contacto.bloqueadoEn),
      fueraDelCrm: contacto.excludedFromCrm,
      etapaAntesDelDescarte: descarte?.etapaAnterior ?? null,
      horasDesdeElDescarte: descarte ? (Date.now() - descarte.creadoEn.getTime()) / 3_600_000 : null,
      vieneDeAnuncio: Boolean(input.vieneDeAnuncio),
    });
    if (!vuelta) return false;

    // Con el WHERE de la etapa otra vez: dos mensajes seguidos llegan casi a la vez y solo uno mueve.
    const movidos = await prisma.$executeRaw`
      UPDATE "Contact" SET "crmStage" = ${vuelta.destino}::"CrmStage", "lostReason" = NULL, "updatedAt" = NOW()
      WHERE "id" = ${input.contactId} AND "workspaceId" = ${input.workspaceId} AND "crmStage"::text = 'PERDIDO'
    `;
    if (movidos === 0) return false;

    await registrarCambioDeEtapa({
      workspaceId: input.workspaceId,
      contactId: input.contactId,
      conversationId: input.conversacion?.id ?? null,
      etapaAnterior: "PERDIDO",
      etapaNueva: vuelta.destino,
      origen: "AUTOMATICO",
      nota: NOTA_HISTORIAL_VOLVIO,
    });

    // La etiqueta "Volvió" (se crea la primera vez).
    const etiqueta =
      (await prisma.tag.findFirst({ where: { workspaceId: input.workspaceId, slug: ETIQUETA_VOLVIO.slug }, select: { id: true } })) ??
      (await prisma.tag.create({
        data: { id: randomUUID(), workspaceId: input.workspaceId, ...ETIQUETA_VOLVIO, updatedAt: new Date() },
        select: { id: true },
      }));
    await prisma.contactTag.createMany({
      data: [{ contactId: input.contactId, tagId: etiqueta.id, workspaceId: input.workspaceId }],
      skipDuplicates: true,
    });

    const conversacion = input.conversacion;
    if (conversacion) {
      const chat = await prisma.conversation.findUnique({
        where: { id: conversacion.id },
        select: { assignedToUserId: true },
      });
      // Quién no la vuelve a recibir: la que la tenía y la que la descartó.
      const noAsignarA = [...new Set([chat?.assignedToUserId, descarte?.quien].filter((id): id is string => Boolean(id)))];

      await prisma.conversation.update({
        where: { id: conversacion.id },
        data: {
          seguimientosApagados: false,
          seguimientosApagadosAt: null,
          seguimientosApagadosPor: null,
          // Solo en líneas de ventas se reparte; en la Administrativa la dueña de siempre la sigue teniendo.
          ...(conversacion.repartir ? { assignedToUserId: null } : {}),
        },
      });

      if (conversacion.repartir && noAsignarA.length > 0) {
        const metadata =
          contacto.metadata && typeof contacto.metadata === "object" && !Array.isArray(contacto.metadata)
            ? (contacto.metadata as Record<string, unknown>)
            : {};
        const marca: MarcaDeVuelta = { el: new Date().toISOString(), noAsignarA };
        await prisma.contact.update({
          where: { id: input.contactId },
          data: { metadata: { ...metadata, volvioDeDescartado: marca } as object },
        });
      }

      await recordConversationActivity({
        workspaceId: input.workspaceId,
        conversationId: conversacion.id,
        channelId: conversacion.channelId,
        contactId: input.contactId,
        kind: "stage_changed",
        actorUserId: null,
        origen: ORIGEN_NOTA_VOLVIO,
        text: vuelta.nota,
      });
    }
    return true;
  } catch (error) {
    console.error("[vuelve-de-descartado] no se pudo sacar de Descartado", {
      contactId: input.contactId,
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

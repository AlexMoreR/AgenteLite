import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { after } from "next/server";
import { NextRequest, NextResponse } from "next/server";
import { analyzeImageForAgent, generateAgentReply, transcribeAudioForAgent } from "@/lib/agent-ai";
import { summarizeContactHistory } from "@/lib/contact-summary";
import { buildSnoozeMetadata, readSnoozedUntil } from "@/lib/lead-snooze";
import { lookupEvolutionLidForPhone, lookupEvolutionPhoneForLid } from "@/lib/evolution";
import { mergeLidContactIntoPhoneContact } from "@/lib/lid-contact-merge";
import {
  CONTACT_LID_ID_METADATA_PATH,
  buildDiscoveredPhoneMetadata,
  buildLidContactMetadata,
  buildLinkedLidMetadata,
  extractPhoneFromText,
  isLidJid,
  lidDigits,
  looksLikeLidNumber,
  readDiscoveredPhone,
  readLinkedLid,
} from "@/lib/whatsapp-lid";
import { marcarCierreDeCompra, moverEtapaDesdeAgente, syncCrmStageFromCommercialStage } from "@/lib/crm-stage-sync";
import { syncFunnelStageFromCommercialStage } from "@/lib/funnel-stage-sync";
import { recalentarLeadSiRespondio } from "@/features/crm/services/lead-temperature";
import { sacarDeDescartadoSiVolvio } from "@/features/crm/services/vuelve-de-descartado";
import { etapaPorLectura } from "@/features/crm/services/etapa-por-lectura";
import { agendarSeguimientoDeEtapa } from "@/features/crm/services/stage-follow-up";
import {
  buildActiveProductContextNote,
  getFlowReply,
  resolveAgentProductFlowReply,
  resolveProductScopedFlowIds,
  type ActiveProductContext,
} from "@/lib/agent-product-flow";
import { composeAgentWelcomeReply } from "@/lib/agent-reply-composer";
import { atenderConAgenteV3 } from "@/features/agente-v3/motor/ejecutar";
import {
  registrarAsesoraRespondio,
  registrarEntradaSiEsNueva,
  registrarSenalesDelMensaje,
  registrarTurnoV3,
} from "@/features/embudo/servicios/eventos";
import { claveDeEstado, leerEstado, serializarEstado } from "@/features/agente-v3/motor/estado";
import {
  enviarAvisoDePausaUnaVez,
  sqlLiberarAvisoDePausa,
  sqlReclamarAvisoDePausa,
} from "@/features/agente-v3/motor/aviso-pausa";
import { esChatDeLaAsesora, hayPersonaEnElChat } from "@/lib/chat-de-la-asesora";
import { leerPausaParaElBot, setConversationAutomationPaused } from "@/lib/conversation-automation";
import {
  persistEvolutionMessage,
  sendAndPersistEvolutionFlowStep,
  sendAndPersistEvolutionFlowStepResilient,
} from "@/lib/evolution-envio";
import { recordConversationActivity } from "@/lib/conversation-activity";
// idDeConversacion vive al lado: el webhook ya no la llama directo, solo a traves de esta.
import { resolveConversationWithLock } from "@/lib/conversacion-por-contacto";
import { aplicarReglaDeAnuncio } from "@/lib/reparto-por-anuncio";
import { etapaAlAsignar } from "@/lib/etapa-automatica-crm";
import { prisma } from "@/lib/prisma";
import { avisarAsesorPorWhatsApp, esNumeroDelEquipo } from "@/features/agente-v3/servicios/avisos";
import { responderConElRedactor } from "@/features/agente-v3/servicios/redactor";
import { buscarEnvioParaElV3 } from "@/features/agente-v3/servicios/envio-gestion";
import {
  buscarFlujoDeLaLinea,
  resultadoParaElMotor,
} from "@/features/agente-v3/servicios/flujos-de-la-linea";
import { leerFotoParaElV3, transcribirAudioParaElV3 } from "@/features/agente-v3/servicios/medios";
import { sendChatPushToWorkspace } from "@/lib/web-push";
import { respuestaDelDuenoPorWhatsapp } from "@/features/tableros-inteligentes/services/respuesta-por-whatsapp";
import { quienesNoSeEnteran } from "@/lib/quien-se-entera-del-mensaje";
import {
  cancelPendingFollowsByContact,
  createFollow,
  createFollowsFromRulesForSource,
  scheduleFollowRuleForContact,
} from "@/features/seguimientos/services/follows";
import { resolveAgentV2StageFollowRuleIds } from "@/lib/agent-v2-stage-follows";
import { resolveEvolutionQuickResponseFlow } from "@/features/flows/services/resolveEvolutionQuickResponseFlow";
import {
  extractEvolutionConnectionState,
  extractEvolutionInstanceKey,
  extractEvolutionCallDirection,
  extractEvolutionCallStatus,
  extractEvolutionEventName,
  extractEvolutionFromMe,
  extractEvolutionInstanceName,
  extractEvolutionMessageId,
  extractEvolutionMessageText,
  extractEvolutionQuotedText,
  extractEvolutionMessageType,
  extractEvolutionMediaUrl,
  extractEvolutionPairingCode,
  extractEvolutionPhoneNumber,
  extractEvolutionPushName,
  extractEvolutionQrCode,
  extractEvolutionReaction,
  extractEvolutionRemoteJid,
  extractEvolutionSenderAltJid,
  hasEvolutionCallPayload,
  hasEvolutionDeletedMessagePayload,
  hasEvolutionEditedMessagePayload,
  hasEvolutionProtocolMessage,
  isEvolutionStatusBroadcastPayload,
  isInboundMessageEvent,
  normalizePhoneFromJid,
  extractWahaSource,
} from "@/lib/evolution-webhook";
import {
  ensureEvolutionInstanceReady,
  sendEvolutionImageMessage,
  sendEvolutionPresence,
  sendEvolutionTextMessageWithReconnect,
  resolveEvolutionMessageMediaUrl,
} from "@/lib/evolution";
import { resolveAgentKnowledgeBaseReply } from "@/lib/agent-knowledge-media";
import {
  AD_CAMPAIGN_ROUTING_METADATA_KEY,
  adLeadMatchesRouting,
  pickNextAdCampaignAssignee,
  readAdCampaignRouting,
} from "@/lib/ad-campaign-routing";
import { buildProductPlaybookPrompt, getProductPlaybook } from "@/lib/product-playbook";
import { reconocerProductoDelLead } from "@/lib/product-auto-tag";
import { recordContactMatch } from "@/lib/contact-matches";
import { detectarOrigenMarketplace, registrarOrigenMarketplace } from "@/lib/origen-marketplace";
import { detectarOrigenWeb } from "@/lib/origen-de-venta";
import { registrarOrigenWeb } from "@/lib/origen-web";
import { leerMonitores, leerPausadosDeReparto } from "@/lib/channel-collaborators";
import { filtrarPorHorario } from "@/lib/horario-de-reparto";
import { filtrarEnLinea } from "@/lib/en-linea";
import { repartirSiElTurnoLoAmerita } from "@/lib/reparto-por-turno";
import { asignarPorqueElAgentePide } from "@/lib/asignar-porque-el-agente-pide";
import { leerConfigDeDatosAntes } from "@/lib/datos-de-cotizacion-config";
import { avisarPasoAAsesoraSiToca } from "@/lib/reparto-aviso-a-la-clienta";
import {
  marcarRespuestaExteriorEnviada,
  revisarExteriorEnWebhook,
  type DecisionExterior,
} from "@/features/seguimiento-inteligente/servicios/exterior";
import { revisarLeadAlEscribir } from "@/features/seguimiento-inteligente/servicios/motor";
import { buildConversationMatchContextNote, getLatestConversationMatch } from "@/lib/contact-matches";
import { buildFlowExecutionContextNote, getConversationExecutedFlowSlugs, getFlowSlug } from "@/lib/flow-execution-history";
import {
  buildCommercialConversationContext,
  buildCommercialConversationContextPromptSection,
  buildCommercialStagePromptSection,
  buildNegotiationAdvanceReply,
  classifyCommercialStage,
  parseCommercialConversationContext,
  shouldOverrideCommercialReply,
  shouldPrioritizeCommercialStageOverFaq,
} from "@/lib/commercial-stage";
import { enforceWorkspacePlanAccess } from "@/lib/workspace-plan-access";
import { getEvolutionSettings } from "@/lib/system-settings";
import { buildHandoffMessage, parseAgentTrainingConfig } from "@/lib/agent-training";
import {
  CONSULTAR_FLUJOS_TOOL,
  CONSULTAR_PRODUCTOS_TOOL,
  ENVIAR_FLUJO_TOOL,
  resolveEnviarFlujoTool,
  resolveNotifyHumanAction,
  NOTIFICAR_ASESOR_TOOL,
  executeConsultarFlujosTool,
  executeConsultarProductosTool,
  sendNotificarAsesorNotification,
} from "@/features/agent-actions";
import { getCreatedFlowItems } from "@/features/flows/services/getCreatedFlowItems";
import { persistEvolutionHistorySync, syncEvolutionMessagesSince } from "@/lib/evolution-chat-sync";
import { persistChatMediaFromDataUrl } from "@/lib/chat-media-storage";
import { dependenciasReales, recuperarArchivoDeWaha } from "@/lib/recuperar-archivo-de-waha";
import { reabreAlLlegar } from "@/lib/chat-resuelto";
import { lineaDeFalla } from "@/lib/linea-de-falla";

/*
  Registro de una falla atrapada en UNA linea (src/lib/linea-de-falla.ts). Un corte de red pasajero
  (EAI_AGAIN, "The operation was aborted due to timeout") va como informativo, con la etiqueta
  terminada en "corte" y sin la palabra error: la vigilancia de 30 minutos lo contaba como falla
  nueva y deshacia subidas sanas. Una falla de verdad sale con el nivel de siempre y el texto corto.
  Solo escribe la linea: no cambia que se hace despues de la falla.
*/
function registrarFalla(
  etiqueta: string,
  datos: Record<string, unknown>,
  error: unknown,
  nivel: "warn" | "error",
  prefijo = "[EVOLUTION]",
) {
  const { linea, nivel: consola } = lineaDeFalla(prefijo, etiqueta, datos, error, nivel);
  if (consola === "info") console.info(linea);
  else if (consola === "warn") console.warn(linea);
  else console.error(linea);
}

function mapChannelStatus(eventName: string | null, rawState: string | null) {
  const state = rawState?.toLowerCase() ?? "";

  if (eventName === "QRCODE_UPDATED" || eventName === "QRCODE") {
    return "QRCODE" as const;
  }

  if (eventName === "PAIRSUCCESS") {
    return "CONNECTING" as const;
  }

  if (["open", "connected", "connection_open", "online"].includes(state)) {
    return "CONNECTED" as const;
  }

  if (["close", "closed", "disconnected", "connection_close", "offline"].includes(state)) {
    return "DISCONNECTED" as const;
  }

  if (["connecting", "starting", "syncing"].includes(state)) {
    return "CONNECTING" as const;
  }

  return null;
}

function buildInboundExternalId(input: {
  messageExternalId: string | null;
  eventName: string | null;
  instanceName: string | null;
  remoteJid: string | null;
  messageText: string | null;
  payload: unknown;
}) {
  if (input.messageExternalId) {
    return input.messageExternalId;
  }

  // Keep retries idempotent even when the provider omits a message id.
  return createHash("sha256")
    .update(
      JSON.stringify({
        eventName: input.eventName,
        instanceName: input.instanceName,
        remoteJid: input.remoteJid,
        messageText: input.messageText,
        payload: input.payload,
      }),
    )
    .digest("hex");
}

function buildCallMessageContent(input: { direction: "INBOUND" | "OUTBOUND"; status: string | null }) {
  const directionLabel = input.direction === "OUTBOUND" ? "saliente" : "entrante";
  const statusLabel = input.status?.trim().toLowerCase() || "";

  if (!statusLabel) {
    return `Llamada ${directionLabel}`;
  }

  const statusMap: Record<string, string> = {
    answered: "respondida",
    accepted: "respondida",
    connected: "respondida",
    missed: "perdida",
    rejected: "rechazada",
    declined: "rechazada",
    canceled: "cancelada",
    cancelled: "cancelada",
    ended: "finalizada",
    completed: "finalizada",
  };

  const normalizedStatus = statusMap[statusLabel] ?? statusLabel;
  return `Llamada ${directionLabel} ${normalizedStatus}`;
}



function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// F0 — Origen del lead desde un anuncio (Click-to-WhatsApp). El dato del anuncio (externalAdReply)
// viene ANIDADO en el payload, no en la raíz: lo buscamos recursivamente.
function findExternalAdReply(value: unknown, depth = 0): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || depth > 8) {
    return null;
  }
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (/externalAdReply/i.test(key) && child && typeof child === "object" && !Array.isArray(child)) {
      return child as Record<string, unknown>;
    }
    if (child && typeof child === "object") {
      const found = findExternalAdReply(child, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

type AdLeadOrigin = {
  title: string;
  sourceApp: string; // facebook | instagram
  body: string;
  ctwaClid: string;
  sourceId: string;
  sourceUrl: string;
};

// Devuelve el origen del anuncio si el mensaje entró por un anuncio; null si no.
function extractAdLeadOrigin(payload: unknown): AdLeadOrigin | null {
  const ad = findExternalAdReply(payload);
  if (!ad) {
    return null;
  }
  const s = (value: unknown) => (typeof value === "string" ? value.trim() : "");
  const title = s(ad.title) || s(ad.Title);
  const sourceType = (s(ad.sourceType) || s(ad.SourceType)).toLowerCase();
  // Solo cuenta como anuncio si trae título o sourceType "ad".
  if (!title && sourceType !== "ad") {
    return null;
  }
  return {
    title,
    body: s(ad.body) || s(ad.Body),
    sourceApp: (s(ad.sourceApp) || s(ad.SourceApp)).toLowerCase(),
    ctwaClid: s(ad.ctwaClid),
    sourceId: s(ad.sourceID) || s(ad.sourceId),
    sourceUrl: s(ad.sourceURL) || s(ad.sourceUrl),
  };
}

// Normaliza un texto para comparar repeticiones: sin acentos, minúsculas, sin emojis/puntuación/
// asteriscos de WhatsApp, espacios colapsados. Así "¡Perfecto! ¿Qué *servicios*...?" y una segunda
// versión idéntica caen al mismo string aunque cambie algún signo.
/**
 * La vista previa que WhatsApp adjunto a un enlace, si vino en el evento.
 *
 * Se guarda aparte (linkPreview) y no adentro del payload traducido: el mensaje ya esta guardado
 * con SU forma y meterle campos a mano seria pelear con esa estructura por cada gateway.
 */
function leerVistaPreviaDeEnlace(payload: unknown): Record<string, unknown> | null {
  const raiz = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : null;
  const data = raiz?.data && typeof raiz.data === "object" ? (raiz.data as Record<string, unknown>) : null;
  const message =
    data?.message && typeof data.message === "object" ? (data.message as Record<string, unknown>) : null;
  const extended =
    message?.extendedTextMessage && typeof message.extendedTextMessage === "object"
      ? (message.extendedTextMessage as Record<string, unknown>)
      : null;
  if (!extended || typeof extended.matchedText !== "string" || typeof extended.title !== "string") {
    return null;
  }
  return {
    matchedText: extended.matchedText,
    title: extended.title,
    ...(typeof extended.description === "string" ? { description: extended.description } : {}),
    ...(typeof extended.jpegThumbnail === "string" ? { jpegThumbnail: extended.jpegThumbnail } : {}),
    ...(typeof extended.JPEGThumbnail === "string" ? { jpegThumbnail: extended.JPEGThumbnail } : {}),
  };
}

function normalizeForRepeatCheck(text: string): string {
  return text
    /*
      NFKD y no NFD: hay clientes que escriben con las fuentes raras de WhatsApp
      -"𝑩𝒖𝒆𝒏𝒂𝒔 𝒏𝒊𝒄𝒉𝒆𝒔"-, que son letras matematicas de Unicode, no la "b" comun. NFD no
      las toca, el filtro de abajo se las come, y el mensaje ENTERO quedaba en blanco: sus
      palabras eran invisibles para todos los buscadores. NFKD las devuelve a letras normales.
    */
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// ¿El texto a enviar es (casi) idéntico a un mensaje que el bot YA mandó hace poco? Compara contra
// los últimos mensajes SALIENTES de texto. Ignora textos muy cortos ("ok", "listo") para no marcar
// confirmaciones legítimas como repeticiones.
function isDuplicateBotReply(
  reply: string,
  recentMessages: Array<{ direction: "INBOUND" | "OUTBOUND"; content: string | null; type?: string | undefined }>,
): boolean {
  const normReply = normalizeForRepeatCheck(reply);
  if (normReply.length < 12) {
    return false;
  }
  const recentBotTexts = recentMessages
    .filter((m) => m.direction === "OUTBOUND" && m.type !== "SYSTEM" && (m.content || "").trim().length > 0)
    .slice(-6)
    .map((m) => normalizeForRepeatCheck(m.content || ""));
  return recentBotTexts.some((prev) => prev.length >= 12 && prev === normReply);
}


type AutoReplyBufferMessage = {
  content: string;
  type: string;
  createdAt: string;
};

type AutoReplyBufferState = {
  token: string;
  startedAt: string;
  dueAt: string;
  messages: AutoReplyBufferMessage[];
};

function parseAutoReplyBuffer(value: Prisma.JsonValue | null | undefined): AutoReplyBufferState | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  const raw = value as Record<string, unknown>;
  const token = typeof raw.token === "string" ? raw.token.trim() : "";
  const startedAt = typeof raw.startedAt === "string" ? raw.startedAt.trim() : "";
  const dueAt = typeof raw.dueAt === "string" ? raw.dueAt.trim() : "";
  const messages = Array.isArray(raw.messages)
    ? raw.messages
        .map((message) => {
          if (!message || typeof message !== "object" || Array.isArray(message)) {
            return null;
          }

          const rawMessage = message as Record<string, unknown>;
          const content = typeof rawMessage.content === "string" ? rawMessage.content : "";
          const type = typeof rawMessage.type === "string" ? rawMessage.type : "TEXT";
          const createdAt = typeof rawMessage.createdAt === "string" ? rawMessage.createdAt : "";

          if (!createdAt) {
            return null;
          }

          return {
            content,
            type,
            createdAt,
          } satisfies AutoReplyBufferMessage;
        })
        .filter((message): message is AutoReplyBufferMessage => Boolean(message))
    : [];

  if (!token || !startedAt || !dueAt || messages.length === 0) {
    return null;
  }

  return {
    token,
    startedAt,
    dueAt,
    messages,
  };
}

function buildAutoReplyBufferText(
  messages: AutoReplyBufferMessage[],
  latestIncomingAudioTranscript: string | null,
  latestIncomingImageAnalysis: string | null,
) {
  return messages
    .map((item, index) => {
      const textContent = (item.content ?? "").trim();
      if (textContent) {
        return textContent;
      }

      if (index === messages.length - 1) {
        if (item.type === "AUDIO" && latestIncomingAudioTranscript) {
          return latestIncomingAudioTranscript.trim();
        }

        if ((item.type === "IMAGE" || item.type === "STICKER") && latestIncomingImageAnalysis) {
          return latestIncomingImageAnalysis.trim();
        }
      }

      if (item.type === "AUDIO") {
        return "[AUDIO]";
      }

      if (item.type === "IMAGE" || item.type === "STICKER") {
        return "[IMAGEN]";
      }

      if (item.type === "DOCUMENT") {
        return "[DOCUMENTO]";
      }

      return "";
    })
    .filter((value) => value.trim().length > 0)
    .join("\n");
}

async function readConversationBufferState(conversationId: string) {
  return prisma.conversation.findUnique({
    where: { id: conversationId },
    select: {
      autoReplyBuffer: true,
      autoReplyBatchDueAt: true,
      autoReplyBatchToken: true,
    },
  });
}

async function appendConversationBuffer(args: {
  conversationId: string;
  bufferedMessage: AutoReplyBufferMessage;
  responseDelayMs: number;
}) {
  const now = new Date();

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const liveConversationState = await readConversationBufferState(args.conversationId);
    const existingBuffer = parseAutoReplyBuffer(liveConversationState?.autoReplyBuffer ?? null);
    const currentBufferStillOpen =
      Boolean(existingBuffer) &&
      liveConversationState?.autoReplyBatchToken === existingBuffer?.token &&
      Boolean(liveConversationState?.autoReplyBatchDueAt && liveConversationState.autoReplyBatchDueAt > now);

    const nextBuffer: AutoReplyBufferState = currentBufferStillOpen && existingBuffer
      ? {
          token: existingBuffer.token,
          startedAt: existingBuffer.startedAt,
          dueAt: new Date(now.getTime() + args.responseDelayMs).toISOString(),
          messages: [...existingBuffer.messages, args.bufferedMessage],
        }
      : {
          token: randomUUID(),
          startedAt: now.toISOString(),
          dueAt: new Date(now.getTime() + args.responseDelayMs).toISOString(),
          messages: [args.bufferedMessage],
        };

    const updateResult = await prisma.conversation.updateMany({
      where: {
        id: args.conversationId,
        autoReplyBatchToken: liveConversationState?.autoReplyBatchToken ?? null,
        autoReplyBatchDueAt: liveConversationState?.autoReplyBatchDueAt ?? null,
      },
      data: {
        autoReplyBuffer: nextBuffer as unknown as Prisma.InputJsonValue,
        autoReplyBatchStartedAt: new Date(nextBuffer.startedAt),
        autoReplyBatchDueAt: new Date(nextBuffer.dueAt),
        autoReplyBatchToken: nextBuffer.token,
      },
    });

    if (updateResult.count > 0) {
      return nextBuffer;
    }

    await sleep(25);
  }

  throw new Error("Unable to append conversation buffer after multiple retries");
}

async function finalizeConversationBuffer(args: { conversationId: string; batchToken: string }) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const liveConversationState = await readConversationBufferState(args.conversationId);
    const currentBuffer = parseAutoReplyBuffer(liveConversationState?.autoReplyBuffer ?? null);

    if (
      !currentBuffer ||
      liveConversationState?.autoReplyBatchToken !== args.batchToken ||
      !liveConversationState?.autoReplyBatchDueAt ||
      liveConversationState.autoReplyBatchDueAt > new Date()
    ) {
      return null;
    }

    const updateResult = await prisma.conversation.updateMany({
      where: {
        id: args.conversationId,
        autoReplyBatchToken: args.batchToken,
        autoReplyBatchDueAt: liveConversationState.autoReplyBatchDueAt,
      },
      data: {
        autoReplyBuffer: Prisma.DbNull,
        autoReplyBatchStartedAt: null,
        autoReplyBatchDueAt: null,
        autoReplyBatchToken: null,
      },
    });

    if (updateResult.count > 0) {
      return { currentBuffer };
    }

    await sleep(25);
  }

  return null;
}

// Auto-asignación round-robin entre los colaboradores del canal.
// Solo asigna si la conversación está SIN asignar (no toca las que ya tienen dueño).
// El turno se guarda en channel.metadata.lastAutoAssignedUserId.
/**
 * Asignar un lead de PAUTA a quien le corresponde por la campana de la que vino.
 *
 * Corre ANTES del reparto por turnos, en el mismo primer mensaje: el titulo del anuncio llega
 * dentro del propio mensaje, asi que se puede decidir sin esperar a que el agente identifique el
 * producto (esa etiqueta se escribe despues, cuando el lead ya fue repartido).
 *
 * Nunca le saca un chat a nadie: si ya tiene dueno, no se toca.
 */
async function assignAdLeadByCampaign(args: {
  conversationId: string;
  channelId: string;
  workspaceId: string;
  adTitle: string;
  adBody: string;
  messageText: string;
}): Promise<boolean> {

  const [conversation, channel] = await Promise.all([
    prisma.conversation.findUnique({
      where: { id: args.conversationId },
      select: { assignedToUserId: true },
    }),
    prisma.whatsAppChannel.findUnique({
      where: { id: args.channelId },
      select: { metadata: true },
    }),
  ]);

  if (!conversation || conversation.assignedToUserId) {
    return false;
  }

  const routing = readAdCampaignRouting(channel?.metadata);
  const coincide =
    routing !== null &&
    adLeadMatchesRouting(
      { title: args.adTitle, body: args.adBody, messageText: args.messageText },
      routing,
    );
  if (!routing || !coincide) {
    return false;
  }

  // Quienes de la regla siguen en el equipo: si alguien se fue, sus leads no pueden quedar
  // esperando a nadie.
  const miembrosActivos = await prisma.workspaceMember.findMany({
    where: { workspaceId: args.workspaceId, isActive: true, userId: { in: routing.userIds } },
    select: { userId: true },
  });

  /*
    La PAUSA de reparto tambien manda acá.

    Solo se miraba que la persona siguiera en el equipo, asi que una asesora pausada seguia
    recibiendo leads si alguna regla de campaña la nombraba: se pausaba en Colaboradores y le
    llegaban igual (Alex, 24-sep-2026, con María). El reparto por turnos si la respetaba, asi que
    el bug solo se veia en las lineas con campañas, que son justo las que traen el volumen.

    Quien solo monitorea tampoco recibe, por lo mismo que en `calcularReparto`: no puede contestar.
  */
  const fueraDelReparto = new Set([
    ...leerPausadosDeReparto(channel?.metadata),
    ...leerMonitores(channel?.metadata),
  ]);
  // Y el horario de reparto: fuera de su horario, la regla de campaña tampoco le da leads. Ni a
  // quien no está "Recibiendo clientes" (ver en-linea-reglas.ts).
  const disponibles = await filtrarEnLinea(
    args.workspaceId,
    await filtrarPorHorario(
      args.workspaceId,
      miembrosActivos.map((miembro) => miembro.userId).filter((userId) => !fueraDelReparto.has(userId)),
    ),
  );

  const elegido = pickNextAdCampaignAssignee(routing, disponibles);
  // Si toda la regla está pausada, no se fuerza: cae al reparto por turnos, que ya sabe a quién sí.
  if (!elegido) {
    return false;
  }

  await prisma.conversation.update({
    where: { id: args.conversationId },
    data: { assignedToUserId: elegido },
  });

  // Con varias personas en la regla, se turnan: queda anotado a quien le toco para saber a quien
  // le sigue. Con una sola persona esto no cambia nada.
  if (routing.userIds.length > 1) {
    const base =
      channel?.metadata && typeof channel.metadata === "object" && !Array.isArray(channel.metadata)
        ? (channel.metadata as Record<string, unknown>)
        : {};
    const reglaGuardada =
      base[AD_CAMPAIGN_ROUTING_METADATA_KEY] &&
      typeof base[AD_CAMPAIGN_ROUTING_METADATA_KEY] === "object" &&
      !Array.isArray(base[AD_CAMPAIGN_ROUTING_METADATA_KEY])
        ? (base[AD_CAMPAIGN_ROUTING_METADATA_KEY] as Record<string, unknown>)
        : {};
    await prisma.whatsAppChannel.update({
      where: { id: args.channelId },
      data: {
        metadata: {
          ...base,
          [AD_CAMPAIGN_ROUTING_METADATA_KEY]: { ...reglaGuardada, lastAssignedUserId: elegido },
        } as Prisma.InputJsonValue,
      },
    });
  }

  const persona = await prisma.user.findUnique({
    where: { id: elegido },
    select: { name: true, email: true },
  });
  const nombre = persona?.name?.trim() || persona?.email || "Colaborador";

  await recordConversationActivity({
    workspaceId: args.workspaceId,
    conversationId: args.conversationId,
    channelId: args.channelId,
    kind: "assigned",
    // Queda escrito POR QUE le toco a esa persona: si manana el reparto parece raro, la
    // conversacion misma lo explica sin tener que revisar configuraciones.
    text: `${nombre} asignado por la campaña "${args.adTitle || "anuncio"}"`,
  });

  // Si el lead seguía en "---", sale solo a Frío (nunca lanza; ver etapa-automatica-crm).
  await etapaAlAsignar({
    workspaceId: args.workspaceId,
    source: "agent",
    conversationId: args.conversationId,
    asesora: nombre,
  });

  console.log("[EVOLUTION] ad_campaign_assign", {
    conversationId: args.conversationId,
    channelId: args.channelId,
    adTitle: args.adTitle,
    userId: elegido,
  });

  return true;
}

/**
 * Mueve la etapa del CRM desde una regla del V3.
 *
 * Las reglas hablan en palabras del negocio ("Tibio", "Descartado") porque las dicta una persona,
 * no un programador. Aca se traducen a las etapas reales; si el nombre no se reconoce, no se toca
 * nada y queda en el log: mejor no mover una etapa que moverla a la equivocada.
 */
/*
  El V3 mueve la etapa SOLO por `moverEtapaDesdeAgente`.

  Antes esta funcion traducia la etapa y escribia `contact.crmStage` ella misma, saltandose el
  candado de crm-stage-sync.ts: su tabla incluia "ganado", asi que una regla del libro podia cerrar
  una venta sola. Le paso a una clienta que solo habia dicho su ciudad (22-sep-2026).

  Cerrar es decision humana. El candado vive en un solo lugar para que ninguna regla nueva -que
  las dicta cualquiera hablando- pueda volver a saltarselo.
*/
async function cambiarEtapaDesdeV3(args: {
  workspaceId: string;
  conversationId: string;
  channelId: string;
  contactId: string;
  etapa: string;
}) {
  await moverEtapaDesdeAgente({
    workspaceId: args.workspaceId,
    contactId: args.contactId,
    conversationId: args.conversationId,
    channelId: args.channelId,
    etapa: args.etapa,
  });
}


/**
 * Saca el archivo en base64 del payload antes de archivarlo en WebhookEventLog.
 *
 * El gateway manda la media adentro del evento (`data.base64`), y ESA sola clave es el 99.9% del
 * peso del log: medido el 19-sep-2026, hasta 20 MB en una fila mientras el resto del payload
 * —key, message, mimetype, pushName— no llegaba a 9 KB. Guardandola, la tabla se comio 49 GB en
 * seis meses (20 GB solo en la primera quincena de septiembre) y encaminaba el disco del servidor
 * al 100%. No se pierde nada util: el archivo ya se persiste por su camino normal, y lo unico que
 * lee esta tabla es el "Cargar historial" de evogo (readEvolutionGoHistoryChats), que solo mira
 * eventos HISTORYSYNC y ni toca esta clave.
 */
function stripMediaFromWebhookPayload(payload: unknown) {
  const record = payload as Record<string, unknown> | null;
  const data = record?.data as Record<string, unknown> | undefined;
  if (!data || typeof data.base64 !== "string") {
    return payload;
  }

  return {
    ...record,
    data: { ...data, base64: `[omitido: ${data.base64.length} bytes de media]` },
  };
}

export async function POST(request: NextRequest) {
  const payload = await request.json().catch(() => null);

  if (!payload) {
    return NextResponse.json({ ok: false, message: "Invalid JSON payload" }, { status: 400 });
  }

  const settings = await getEvolutionSettings();
  const providedSecret =
    request.headers.get("x-webhook-secret") ||
    request.headers.get("x-evolution-secret") ||
    request.headers.get("authorization") ||
    request.nextUrl.searchParams.get("token") ||
    request.nextUrl.searchParams.get("secret");

  if (settings.webhookSecret) {
    const normalizedSecret = providedSecret?.replace(/^Bearer\s+/i, "").trim();
    if (normalizedSecret !== settings.webhookSecret) {
      return NextResponse.json({ ok: false, message: "Unauthorized webhook" }, { status: 401 });
    }
  }

  const eventName = extractEvolutionEventName(payload);
  const instanceName = extractEvolutionInstanceName(payload);
  const instanceKey = extractEvolutionInstanceKey(payload);
  const channelPhoneNumber = normalizePhoneFromJid(extractEvolutionPhoneNumber(payload));

  const isConnectionEvent =
    eventName === "QRCODE_UPDATED" ||
    eventName === "CONNECTION_UPDATE" ||
    eventName === "QRCODE" ||
    eventName === "CONNECTED" ||
    eventName === "PAIRSUCCESS" ||
    eventName === "OFFLINESYNCCOMPLETED" ||
    eventName === "LOGGEDOUT";
  const isCallEvent = hasEvolutionCallPayload(payload);

  const channelSelect = {
    id: true,
    workspaceId: true,
    agentId: true,
    name: true,
    isActive: true,
    // "ADMIN" = numero administrativo con el CRM apagado: sus contactos no son leads.
    purpose: true,
    evolutionInstanceName: true,
    evolutionExternalKey: true,
    metadata: true,
    status: true,
    phoneNumber: true,
    qrCode: true,
    // Para saber desde cuando rellenar cuando el canal vuelve (ver el gap sync mas abajo).
    lastDisconnectionAt: true,
  } as const;

  let channel = instanceKey
    ? await prisma.whatsAppChannel.findFirst({
        where: {
          provider: "EVOLUTION",
          OR: [{ evolutionExternalKey: instanceKey }, { metadata: { path: ["instanceToken"], equals: instanceKey } }],
        },
        select: channelSelect,
      })
    : null;

  if (!channel && instanceName) {
    channel = await prisma.whatsAppChannel.findUnique({
      where: { evolutionInstanceName: instanceName },
      select: channelSelect,
    });
  }

  // Rescate: la instancia del evento no existe en nuestra BD, asi que buscamos el canal por el
  // telefono. Sirve para no perder MENSAJES cuando el instanceName no cuadra, pero es un match
  // debil: dos instancias pueden compartir el mismo numero de WhatsApp (justo lo que pasa al
  // migrar de gateway, o al dejar la instancia vieja viva). Por eso se marca.
  let channelMatchedByPhoneOnly = false;
  if (!channel && channelPhoneNumber) {
    channel = await prisma.whatsAppChannel.findFirst({
      where: {
        provider: "EVOLUTION",
        phoneNumber: channelPhoneNumber,
      },
      orderBy: [{ updatedAt: "desc" }],
      select: channelSelect,
    });
    channelMatchedByPhoneOnly = Boolean(channel);
  }

  await prisma.webhookEventLog.create({
    data: {
      provider: "EVOLUTION",
      event: eventName,
      instanceName,
      channelId: channel?.id ?? null,
      workspaceId: channel?.workspaceId ?? null,
      status: channel ? "matched" : "unmatched",
      payload: stripMediaFromWebhookPayload(payload) as never,
    },
  });

  if (!channel) {
    console.warn("[EVOLUTION] channel_not_found", {
      eventName,
      instanceName,
      instanceKey,
      channelPhoneNumber,
    });
    return NextResponse.json({
      ok: true,
      message: "Webhook received but no matching channel was found",
      instanceName,
      event: eventName,
    });
  }

  if (isConnectionEvent) {
    // Un aviso de conexion habla de UNA instancia. Si al canal solo lo encontramos por telefono,
    // el evento puede venir de otra instancia que comparte ese numero, y aplicarselo lo marca
    // conectado/desconectado por algo que no le paso.
    //
    // Paso de verdad el 16-jul-2026: al borrar una instancia vieja de Evolution API que tenia el
    // numero de Ventas, su CONNECTION_UPDATE cayo aca, no encontro esa instancia, hizo match por
    // telefono con Ventas (que ya estaba en otra instancia, en evogo, y andando) y lo dejo en
    // DISCONNECTED. El canal funcionaba; la app decia que no.
    //
    // El rescate por telefono se conserva para los MENSAJES, que es donde salva datos: perder un
    // mensaje es peor que anotarlo en el canal equivocado. Un estado de conexion mentiroso, no.
    if (channelMatchedByPhoneOnly) {
      console.warn("[EVOLUTION] connection_event_ignorado_match_debil", {
        eventName,
        instanceName,
        canal: channel.name,
        instanciaDelCanal: channel.evolutionInstanceName,
        motivo: "el evento es de otra instancia que comparte el numero",
      });

      return NextResponse.json({
        ok: true,
        message: "Connection event ignored: channel matched by phone only",
        instanceName,
        event: eventName,
      });
    }

    const qrCode = extractEvolutionQrCode(payload);
    const pairingCode = extractEvolutionPairingCode(payload);
    const phoneNumber = normalizePhoneFromJid(extractEvolutionPhoneNumber(payload));
    const nextStatus = mapChannelStatus(eventName, extractEvolutionConnectionState(payload));
    const channelMetadata =
      channel.metadata && typeof channel.metadata === "object" && !Array.isArray(channel.metadata)
        ? (channel.metadata as Record<string, unknown>)
        : null;

    await prisma.whatsAppChannel.update({
      where: { id: channel.id },
      data: {
        ...(qrCode ? { qrCode, status: "QRCODE" } : {}),
        ...(phoneNumber ? { phoneNumber } : {}),
        ...(pairingCode ? { metadata: { ...(channelMetadata ?? {}), pairingCode } } : {}),
        ...(instanceKey && !channel.evolutionExternalKey ? { evolutionExternalKey: instanceKey } : {}),
        ...(nextStatus ? { status: nextStatus } : {}),
        ...(nextStatus === "CONNECTED"
          ? {
              lastConnectionAt: new Date(),
              qrCode: null,
            }
          : {}),
        ...(nextStatus === "DISCONNECTED"
          ? {
              lastDisconnectionAt: new Date(),
            }
          : {}),
      },
    });

    // El canal VOLVIO despues de estar caido: rellenar lo que entro mientras no estabamos.
    //
    // Este es el hueco por el que se pierden los chats, y es la razon de fondo por la que las
    // asesoras no confian en el CRM y abren WhatsApp para verificar: un mensaje que nunca llego
    // no deja rastro, asi que nadie puede pedirlo a mano (el boton del chat solo sirve cuando
    // alguien NOTA que falta algo).
    //
    // Solo se traen los chats con movimiento dentro del hueco (findChats trae updatedAt), asi
    // que no revive conversaciones viejas ni ensucia el CRM como hacia el backfill ciego que se
    // quito. Se marca el hueco ya rellenado para no repetirlo en cada reconexion.
    if (nextStatus === "CONNECTED" && channel.lastDisconnectionAt) {
      const disconnectedAt = channel.lastDisconnectionAt;
      const alreadySyncedRaw = channelMetadata?.gapSyncedAt;
      const alreadySyncedMs =
        typeof alreadySyncedRaw === "string" ? new Date(alreadySyncedRaw).getTime() : 0;

      if (!Number.isFinite(alreadySyncedMs) || alreadySyncedMs < disconnectedAt.getTime()) {
        const gapChannel = channel;
        after(async () => {
          try {
            const result = await syncEvolutionMessagesSince({
              workspaceId: gapChannel.workspaceId,
              channelId: gapChannel.id,
              since: disconnectedAt,
            });

            if (result.ok) {
              console.log("[EVOLUTION] gap_sync", {
                instanceName,
                channelId: gapChannel.id,
                desde: disconnectedAt.toISOString(),
                chats: result.chats,
                mensajes: result.imported,
                ...(result.skippedTooOld ? { omitido: "hueco mayor a 7 dias" } : {}),
              });
            } else {
              console.warn("[EVOLUTION] gap_sync_failed", {
                instanceName,
                channelId: gapChannel.id,
                reason: result.reason,
              });
            }

            // Se marca aunque haya fallado: si el gateway no responde, reintentar en cada
            // reconexion solo lo golpearia mas. Queda el boton manual como salida.
            await prisma.whatsAppChannel.update({
              where: { id: gapChannel.id },
              data: {
                metadata: {
                  ...(gapChannel.metadata && typeof gapChannel.metadata === "object" && !Array.isArray(gapChannel.metadata)
                    ? (gapChannel.metadata as Record<string, unknown>)
                    : {}),
                  gapSyncedAt: disconnectedAt.toISOString(),
                },
              },
            });
          } catch (error) {
            registrarFalla("gap_sync_error", {
              instanceName,
              channelId: gapChannel.id,
            }, error, "error");
          }
        });
      }
    }

    return NextResponse.json({
      ok: true,
      message: "Channel state updated",
      instanceName,
      event: eventName,
    });
  }

  // Historial pedido a mano (evogo responde el POST /chat/history-sync con este evento). Se
  // atiende ANTES del camino de mensajes y se corta aca a proposito: si siguiera de largo, el
  // agente le contestaria a conversaciones de hace semanas. Es el mismo daño que hacia el
  // backfill automatico que se quito, y la razon por la que estos mensajes se guardan por
  // separado (persistEvolutionHistorySync) en vez de reusar el pipeline normal.
  if ((eventName ?? "").toUpperCase().replace(/[^A-Z]/g, "").includes("HISTORYSYNC")) {
    const historyChannel = channel;
    after(async () => {
      try {
        const result = await persistEvolutionHistorySync({
          workspaceId: historyChannel.workspaceId,
          channelId: historyChannel.id,
          instanceName: historyChannel.evolutionInstanceName ?? instanceName ?? "",
          payload,
        });
        console.log("[EVOLUTION] history_sync", {
          instanceName,
          channelId: historyChannel.id,
          chats: result.chats,
          mensajes: result.imported,
          adjuntos: result.media,
        });
      } catch (error) {
        registrarFalla("history_sync_error", {
          instanceName,
          channelId: historyChannel.id,
        }, error, "error");
      }
    });

    return NextResponse.json({
      ok: true,
      message: "History sync received",
      instanceName,
      event: eventName,
    });
  }

  /**
   * Lo que la asesora escribe desde SU CELULAR llega como evento "SENDMESSAGE".
   *
   * No estaba en la lista, asi que el webhook lo respondia con "Event logged" y lo tiraba: el
   * mensaje salia al cliente por WhatsApp pero en el CRM no aparecia nunca. La conversacion
   * quedaba cortada —se veia la pregunta del cliente y ninguna respuesta— y la siguiente asesora
   * la retomaba sin saber que ya la habian atendido.
   *
   * El resto del camino ya estaba preparado para estos mensajes: los guarda como OUTBOUND, no le
   * hace contestar al agente (eso solo pasa con los entrantes) y descarta los repetidos por su
   * id. Por eso los que enviamos desde la app tampoco se duplican: llegan con el mismo id que ya
   * guardamos al enviarlos.
   */
  const isOutgoingEchoEvent = (eventName ?? "").toUpperCase().replace(/[^A-Z]/g, "").includes("SENDMESSAGE");

  const isMessageEvent =
    isInboundMessageEvent(eventName) ||
    isOutgoingEchoEvent ||
    isCallEvent ||
    hasEvolutionEditedMessagePayload(payload) ||
    hasEvolutionDeletedMessagePayload(payload);

  if (!isMessageEvent) {
    // Aca vivia un backfill AUTOMATICO: ante un evento de contacto/chat de Evolution se pedia
    // el historial reciente de ese numero para rellenar huecos. Se quito a proposito.
    //
    // El costo era peor que el beneficio: importaba conversaciones viejas sin que nadie lo
    // pidiera, revivia chats que se habian borrado y hacia que una conversacion nueva
    // pareciera "ya contestada", suprimiendo el mensaje de bienvenida.
    //
    // La importacion de historial ahora es SIEMPRE manual y deliberada:
    //   - por contacto, desde el chat (lo usan las asesoras cuando ven el historial cortado)
    //   - masiva por canal, desde Conexion (solo administradores)
    //
    // Contrapartida asumida: si el webhook se pierde un mensaje (servidor caido, gateway
    // reiniciandose), ese hueco ya no se rellena solo. Hay que sincronizar el contacto a mano.

    return NextResponse.json({
      ok: true,
      message: "Event logged",
      instanceName,
      event: eventName,
    });
  }

  // A message arrived → the channel is definitely connected. Auto-correct stale status.
  if (channel && channel.status !== "CONNECTED") {
    await prisma.whatsAppChannel.update({
      where: { id: channel.id },
      data: { status: "CONNECTED", qrCode: null, lastConnectionAt: new Date() },
    });
    channel = { ...channel, status: "CONNECTED", qrCode: null };
  }

  const remoteJid = extractEvolutionRemoteJid(payload);
  if (isEvolutionStatusBroadcastPayload(payload) || remoteJid?.trim().toLowerCase() === "status@broadcast") {
    return NextResponse.json({
      ok: true,
      message: "Status broadcast ignored",
      instanceName,
      event: eventName,
    });
  }

  let phoneNumber = normalizePhoneFromJid(remoteJid);

  /**
   * Reconocer a la persona cuando vuelve identificada SOLO con su LID.
   *
   * WhatsApp manda una de dos formas: o el telefono en `Chat` con el LID en `SenderAlt`, o solo
   * el LID y `SenderAlt` vacio. Si ya la vimos de la primera forma, su LID quedo anotado en la
   * ficha (mas abajo), asi que aca se busca por ese LID y se sigue con SU telefono de siempre.
   *
   * Sin esto, la misma clienta terminaba con dos fichas y dos chats: uno con su numero y otro
   * con el LID, y la asesora le escribia al que tuviera a mano sin ver la mitad de la historia.
   */
  const lidEntrante = lidDigits(remoteJid);
  if (lidEntrante) {
    try {
      const yaConocida = await prisma.contact.findFirst({
        where: {
          workspaceId: channel.workspaceId,
          metadata: { path: CONTACT_LID_ID_METADATA_PATH, equals: lidEntrante },
        },
        select: { phoneNumber: true },
      });
      if (yaConocida?.phoneNumber) {
        phoneNumber = yaConocida.phoneNumber;
      } else if (channel.evolutionInstanceName) {
        /**
         * Todavia no conocemos a esta persona: se le pregunta el telefono al gateway.
         *
         * Es lo que hace que el lead NAZCA con su numero en vez de con el LID. Sin esto la ficha
         * se creaba con el id en el lugar del telefono —no se le podia llamar— y cuando la misma
         * persona escribia despues con su numero se le abria una segunda ficha.
         *
         * Va aca y no en after() a proposito: el telefono tiene que estar ANTES de crear la
         * ficha, si no ya nacio mal. Es una sola llamada y solo la primera vez, porque despues
         * la busqueda de arriba la encuentra sin salir a la red.
         */
        const telefonoReal = await lookupEvolutionPhoneForLid({
          instanceName: channel.evolutionInstanceName,
          lid: lidEntrante,
        });
        if (telefonoReal) {
          phoneNumber = telefonoReal;
          console.log("[EVOLUTION] LID resuelto a telefono", { lid: lidEntrante });
        }
      }
    } catch (error) {
      // Si la busqueda falla se sigue con el LID: peor es no guardar el mensaje.
      registrarFalla("no se pudo resolver el LID contra una ficha existente", {
        lid: lidEntrante,
      }, error, "warn");
    }
  }
  const callDirection = isCallEvent ? extractEvolutionCallDirection(payload) : null;
  const fromMe = extractEvolutionFromMe(payload);
  /*
    El eco de un envio NUESTRO (el agente, los seguimientos, los flujos, el CRM), no de una persona
    escribiendo desde el celular. Solo WAHA lo dice -ver `wahaSource` en waha.ts-; en las lineas de
    Evolution queda en false y todo sigue como antes.
  */
  const enviadoPorNosotros = fromMe && extractWahaSource(payload) === "api";
  // Nombre de perfil de WhatsApp del remitente. Solo para mensajes ENTRANTES: en los
  // salientes (fromMe) el pushName es el del negocio, no el del cliente.
  const contactPushName = !fromMe ? (extractEvolutionPushName(payload)?.trim() || "") : "";
  const direction = (callDirection ?? (fromMe ? "OUTBOUND" : "INBOUND")) as Prisma.MessageUncheckedCreateInput["direction"];
  const callStatus = isCallEvent ? extractEvolutionCallStatus(payload) : null;
  const messageText = isCallEvent
    ? buildCallMessageContent({ direction, status: callStatus })
    : extractEvolutionMessageText(payload);
  const messageType = isCallEvent ? ("SYSTEM" as const) : extractEvolutionMessageType(payload);
  const mediaUrl = extractEvolutionMediaUrl(payload);
  const messageExternalId = extractEvolutionMessageId(payload);
  const inboundExternalId = buildInboundExternalId({
    messageExternalId,
    eventName,
    instanceName,
    remoteJid,
    messageText,
    payload,
  });
  const messageWasEdited = hasEvolutionEditedMessagePayload(payload);
  const messageWasDeleted = hasEvolutionDeletedMessagePayload(payload);

  // Mensaje de PROTOCOLO sin contenido (p.ej. ajuste de "mensajes temporales"/ephemeral, sync):
  // NO es un mensaje de chat. Se ignora para no guardarlo como una burbuja vacía ni dispararle una
  // respuesta. Los borrados (REVOKE) y ediciones siguen su propio camino y no entran acá.
  if (
    !isCallEvent &&
    !messageWasDeleted &&
    !messageWasEdited &&
    hasEvolutionProtocolMessage(payload) &&
    !(messageText && messageText.trim()) &&
    !mediaUrl
  ) {
    console.log("[EVOLUTION] protocol_message_ignored", {
      instanceName,
      event: eventName,
      channelId: channel.id,
      phoneNumber,
    });
    return NextResponse.json({
      ok: true,
      message: "Protocol message ignored",
      instanceName,
      event: eventName,
    });
  }

  // REACCION (👍 ❤️ …) del cliente sobre un mensaje ya enviado. WhatsApp la manda como si fuera un
  // mensaje mas pero sin texto: guardarla asi dejaba una burbuja vacia y la lista mostraba "Sin
  // mensajes visibles aun". Se pega a la burbuja del mensaje reaccionado (como WhatsApp) y se
  // corta el flujo: NO es un mensaje nuevo, no mueve la conversacion ni despierta al agente.
  const reaction = !isCallEvent && !messageWasDeleted && !messageWasEdited
    ? extractEvolutionReaction(payload)
    : null;
  if (reaction) {
    /*
      Tambien se guarda la reaccion NUESTRA, no solo la del cliente.

      Antes se ignoraba lo que sale de nuestra linea, asi que Alex reaccionaba desde su celular y
      en el CRM no aparecia nada. La reaccion se pega a la burbuja del mensaje reaccionado, igual
      que en WhatsApp: quien reacciono se ve por CUAL burbuja la tiene.
    */
    // Emoji vacio = se quito la reaccion.
    const nextEmoji = reaction.emoji.trim() || null;
    /*
      El id del mensaje reaccionado se busca tambien por su parte final.

      Es el mismo desencuentro que ya tuvimos con el doble check: al enviar, el id se arma con el
      numero y en el aviso viene armado con el LID. Nunca coinciden como texto, y la reaccion no
      encontraria su mensaje.
    */
    const crudoDelObjetivo = reaction.targetExternalId.split("_").pop() ?? "";
    await prisma.message
      .updateMany({
        where: {
          channelId: channel.id,
          OR: [
            { externalId: reaction.targetExternalId },
            ...(crudoDelObjetivo.length >= 8
              ? [{ externalId: { endsWith: `_${crudoDelObjetivo}` } }]
              : []),
          ],
        },
        data: { reactionEmoji: nextEmoji },
      })
      .catch((error) => {
        registrarFalla("reaction_update_failed", { targetExternalId: reaction.targetExternalId }, error, "error");
      });

    console.log("[EVOLUTION] reaction_received", {
      instanceName,
      event: eventName,
      channelId: channel.id,
      phoneNumber,
      fromMe,
      emoji: reaction.emoji,
    });

    return NextResponse.json({
      ok: true,
      message: "Reaction handled",
      instanceName,
      event: eventName,
    });
  }

  let shouldTouchConversation = !messageWasEdited && !messageWasDeleted;

  if (messageType === "STICKER") {
    console.log("[EVOLUTION] sticker_received", {
      eventName,
      instanceName,
      channelId: channel.id,
      fromMe,
      direction,
      messageExternalId,
      hasMediaUrl: Boolean(mediaUrl),
      messageWasEdited,
      messageWasDeleted,
    });
  }
  const callFallbackConversation =
    isCallEvent && !phoneNumber
      ? await prisma.conversation.findFirst({
          where: {
            workspaceId: channel.workspaceId,
            channelId: channel.id,
            messages: {
              some: {
                type: {
                  not: "SYSTEM",
                },
              },
            },
          },
          orderBy: {
            updatedAt: "desc",
          },
          select: {
            id: true,
            status: true,
            activeProductContext: true,
            commercialContext: true,
            contact: {
              select: {
                id: true,
                name: true,
                phoneNumber: true,
              },
            },
          },
        })
      : null;

  if (isCallEvent && !phoneNumber && callFallbackConversation?.contact.phoneNumber) {
    phoneNumber = callFallbackConversation.contact.phoneNumber;
  }
  const existingMessage = messageExternalId
    ? await prisma.message.findFirst({
        where: {
          workspaceId: channel.workspaceId,
          channelId: channel.id,
          externalId: messageExternalId,
        },
        select: {
          id: true,
          conversationId: true,
          contactId: true,
          agentId: true,
          rawPayload: true,
        },
      })
    : null;

  if (existingMessage && !messageWasEdited && !messageWasDeleted) {
    /*
      El eco de un mensaje NUESTRO trae la vista previa del enlace que armo WhatsApp.

      Al mandar un texto con un link, WAHA le genera la tarjeta -titulo y miniatura- y el cliente la
      recibe. Nosotros guardamos el mensaje antes de eso, con el texto pelado, asi que en nuestro
      chat quedaba la URL cruda mientras el cliente veia la tarjeta.

      Cuando el mensaje vuelve por el webhook ya lo tenemos guardado y se descarta por repetido.
      Antes de descartarlo se le copia esa vista previa a lo que ya esta guardado: es gratis y evita
      tener que salir a leer la pagina desde nuestro servidor.
    */
    const vistaPrevia = leerVistaPreviaDeEnlace(payload);
    const guardado =
      existingMessage.rawPayload && typeof existingMessage.rawPayload === "object" && !Array.isArray(existingMessage.rawPayload)
        ? (existingMessage.rawPayload as Record<string, unknown>)
        : null;
    if (vistaPrevia && guardado && !guardado.linkPreview) {
      await prisma.message
        .update({
          where: { id: existingMessage.id },
          data: { rawPayload: { ...guardado, linkPreview: vistaPrevia } as never },
        })
        .catch(() => undefined);
    }

    return NextResponse.json({
      ok: true,
      message: "Duplicate inbound event ignored",
      instanceName,
      event: eventName,
    });
  }

  if (!phoneNumber) {
    return NextResponse.json({
      ok: true,
      message: "Inbound event logged without identifiable phone number",
      instanceName,
      event: eventName,
    });
  }

  const existingContact = callFallbackConversation?.contact
    ? callFallbackConversation.contact
    : existingMessage?.contactId
      ? await prisma.contact.findFirst({
          where: {
            id: existingMessage.contactId,
            workspaceId: channel.workspaceId,
          },
          select: {
            id: true,
            name: true,
            phoneNumber: true,
          },
        })
      : await prisma.contact.findUnique({
          where: {
            workspaceId_phoneNumber: {
              workspaceId: channel.workspaceId,
              phoneNumber,
            },
          },
          select: {
            id: true,
            name: true,
            phoneNumber: true,
          },
        });

  let contact = existingContact;

  if (!contact && existingMessage?.contactId) {
    contact = await prisma.contact.findFirst({
      where: {
        id: existingMessage.contactId,
        workspaceId: channel.workspaceId,
      },
      select: { id: true, name: true, phoneNumber: true },
    });
  }

  if (!contact) {
    try {
      contact = await prisma.contact.upsert({
        where: {
          workspaceId_phoneNumber: {
            workspaceId: channel.workspaceId,
            phoneNumber,
          },
        },
        update: {},
        create: {
          workspaceId: channel.workspaceId,
          phoneNumber,
          // Entro por un numero administrativo: nace fuera del CRM. Se decide al CREARLO y no
          // despues porque un proveedor no tiene que aparecer ni un minuto en el embudo. Excepcion:
          // el cliente que escribe desde el boton de magilus.com ("vengo de magilus.com") es un lead.
          ...(channel.purpose === "ADMIN" && !detectarOrigenWeb(messageText) ? { excludedFromCrm: true } : {}),
          // Si el cliente llego identificado solo con un LID, ese "numero" NO se puede marcar.
          // Se deja anotado en la ficha para que el CRM diga "sin numero para llamar" en vez de
          // mostrarle a la asesora 15 digitos que no existen.
          ...(isLidJid(remoteJid) ? { metadata: buildLidContactMetadata() as Prisma.InputJsonValue } : {}),
        },
        select: { id: true, name: true, phoneNumber: true },
      });
    } catch (error) {
      const isDuplicateContact =
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002";

      if (!isDuplicateContact) {
        throw error;
      }

      contact = await prisma.contact.findUnique({
        where: {
          workspaceId_phoneNumber: {
            workspaceId: channel.workspaceId,
            phoneNumber,
          },
        },
        select: { id: true, name: true, phoneNumber: true },
      });
    }
  }

  // Usa el nombre de perfil de WhatsApp (pushName) como nombre del contacto/lead cuando
  // todavía no tiene uno (contactos nuevos, o creados antes sin nombre). No sobrescribe
  // un nombre ya definido, ni usa el pushName si coincide con el propio número.
  if (contact && contactPushName && !contact.name?.trim() && contactPushName !== phoneNumber) {
    try {
      await prisma.contact.update({
        where: { id: contact.id },
        data: { name: contactPushName },
      });
      contact = { ...contact, name: contactPushName };
    } catch {
      // best-effort: no debe bloquear el procesamiento del mensaje
    }
  }

  if (!contact) {
    return NextResponse.json(
      {
        ok: false,
        message: "Unable to resolve contact for inbound Evolution webhook",
        instanceName,
        event: eventName,
      },
      { status: 500 },
    );
  }

  // F0 — Origen del lead (CRM): si el mensaje entró desde un anuncio de Meta (Click-to-WhatsApp),
  // guardamos de qué anuncio/red vino, UNA sola vez (primer toque). Alimenta el origen del CRM
  // ("de dónde vienen los leads"). En after() best-effort: no demora ni bloquea la respuesta.
  const adLeadOrigin = extractAdLeadOrigin(payload);
  if (adLeadOrigin) {
    const adOriginContactId = contact.id;
    after(async () => {
      try {
        const existing = await prisma.contact.findUnique({
          where: { id: adOriginContactId },
          select: { metadata: true },
        });
        const meta =
          existing?.metadata && typeof existing.metadata === "object" && !Array.isArray(existing.metadata)
            ? (existing.metadata as Record<string, unknown>)
            : {};
        // No re-escribir: solo el primer toque del anuncio define el origen.
        if (meta.adCapturedAt) {
          return;
        }
        await prisma.contact.update({
          where: { id: adOriginContactId },
          data: {
            metadata: {
              ...meta,
              // getContactOriginFromMetadata mapea "meta ads" -> FACEBOOK (bucket Meta: fb + ig).
              source: "meta ads",
              sourceType: "ad",
              campaign: adLeadOrigin.title,
              adTitle: adLeadOrigin.title,
              adSourceApp: adLeadOrigin.sourceApp,
              adCtwaClid: adLeadOrigin.ctwaClid,
              adSourceId: adLeadOrigin.sourceId,
              adSourceUrl: adLeadOrigin.sourceUrl,
              adCapturedAt: new Date().toISOString(),
            } as Prisma.InputJsonValue,
          },
        });
        console.log("[EVOLUTION] ad_origin_captured", {
          contactId: adOriginContactId,
          adTitle: adLeadOrigin.title,
          sourceApp: adLeadOrigin.sourceApp,
        });
      } catch (error) {
        registrarFalla("ad_origin_capture_failed", {
          contactId: adOriginContactId,
        }, error, "warn");
      }
    });
  }

  // Origen MARKETPLACE: el comprador llego por el enlace wa.me de la extension NETMAGI, con el
  // texto pre-llenado "Hola, vengo de Marketplace 🛒 (ref MK-XXXXX)". Si es su PRIMER mensaje, se
  // etiqueta "Marketplace" y se guarda metadata.origen. En after(): no demora la respuesta ni el
  // agente, y registrarOrigenMarketplace se traga sus propios errores. Ver src/lib/origen-marketplace.ts.
  const origenMarketplace = !fromMe && !isCallEvent ? detectarOrigenMarketplace(messageText) : null;
  if (origenMarketplace) {
    const datosOrigen = {
      workspaceId: channel.workspaceId,
      contactId: contact.id,
      channelId: channel.id,
      origen: origenMarketplace,
      contactoRecienCreado: !existingContact,
    };
    after(() => registrarOrigenMarketplace(datosOrigen));
  }

  // Origen WEB: el cliente llego por el boton de WhatsApp de magilus.com, con el texto pre-llenado
  // "vengo de magilus.com". Si es su PRIMER mensaje, se etiqueta "Web", se guarda metadata.origen y
  // la ficha queda visible en el CRM. No manda mensajes. Ver src/lib/origen-web.ts.
  if (!fromMe && !isCallEvent && detectarOrigenWeb(messageText)) {
    const datosOrigenWeb = {
      workspaceId: channel.workspaceId,
      contactId: contact.id,
      channelId: channel.id,
      texto: messageText,
      contactoRecienCreado: !existingContact,
    };
    after(() => registrarOrigenWeb(datosOrigenWeb));
  }

  let existingConversation = callFallbackConversation
    ? {
        id: callFallbackConversation.id,
        status: callFallbackConversation.status,
        activeProductContext: callFallbackConversation.activeProductContext ?? null,
        commercialContext: null,
      }
      : existingMessage
      ? {
          id: existingMessage.conversationId,
          status: "CLOSED" as const,
          activeProductContext: null,
          commercialContext: null,
        }
      : await resolveConversationWithLock({
          workspaceId: channel.workspaceId,
          channelId: channel.id,
          contactId: contact.id,
          agentId: channel.agentId ?? null,
        });

  if (!existingConversation) {
    existingConversation = await resolveConversationWithLock({
      workspaceId: channel.workspaceId,
      channelId: channel.id,
      contactId: contact.id,
      agentId: channel.agentId ?? null,
    });
  }

  const conversation: { id: string; activeProductContext: Prisma.InputJsonValue | null; commercialContext: Prisma.InputJsonValue | null } = existingConversation
    ? {
        id: existingConversation.id,
        activeProductContext: existingConversation.activeProductContext ?? null,
        commercialContext: existingConversation.commercialContext ?? null,
      }
    : {
        id: "",
        activeProductContext: null,
        commercialContext: null,
      };

  /*
    Un chat RESUELTO se reabre solo cuando el CLIENTE vuelve a escribir (ver lib/chat-resuelto).
    Antes lo reabria cualquier cosa que entrara por aca, tambien el eco de lo que mandamos nosotros
    o un automatico: la asesora lo resolvia y a los segundos volvia a la bandeja. Un mensaje que ya
    estaba guardado (`existingMessage`: un reenvio, un borrado) tampoco es "volvio a escribir".
  */
  if (
    existingConversation &&
    !existingMessage &&
    reabreAlLlegar({ direccion: direction, editado: messageWasEdited, borrado: messageWasDeleted }, existingConversation.status)
  ) {
    await prisma.conversation.update({
      where: { id: conversation.id },
      data: {
        status: "OPEN",
        closedAt: null,
        lastMessageAt: new Date(),
      },
    });
  }

  /*
    La clienta DESCARTADA que vuelve a escribir sale de Descartado (Alex, 20-dic-2026): pasa a Frío,
    se le quita la asesora para que la rueda la reparta (sin la que la descartó), se le prenden los
    seguimientos y lleva la etiqueta "Volvió". Se ESPERA aquí, antes del agente y del reparto, para
    que si el agente pide asesora en este mismo mensaje el chat ya esté sin dueña.
  */
  if (direction === "INBOUND" && !fromMe && !isCallEvent && !existingMessage && !messageWasEdited && !messageWasDeleted) {
    await sacarDeDescartadoSiVolvio({
      workspaceId: channel.workspaceId,
      contactId: contact.id,
      vieneDeAnuncio: Boolean(adLeadOrigin),
      conversacion: conversation.id
        ? { id: conversation.id, channelId: channel.id, repartir: channel.purpose !== "ADMIN" }
        : null,
    });
  }

  // Reparto por anuncio con "Sin bienvenida": el bot queda en pausa y en ESTE mensaje tampoco sale
  // el acuse de pausa (ver src/lib/reparto-por-anuncio.ts y el bloque del V3 más abajo).
  let reglaDelAnuncioSinBienvenida = false;

  // Auto-asignación round-robin: en un mensaje entrante, si la conversación está sin
  // asignar, se asigna al siguiente colaborador del canal. No toca las ya asignadas.
  if (direction === "INBOUND" && !messageWasEdited && !messageWasDeleted && conversation.id) {
    try {
      /**
       * Etiquetar el lead con su producto apenas entra.
       *
       * Antes esta etiqueta solo la ponia el agente al reconocer el producto respondiendo. Si una
       * asesora tomaba el chat, la IA quedaba en pausa, el agente nunca corria y el lead se
       * quedaba sin producto: despues no aparecia en ningun conteo. Se usa la MISMA regla que el
       * producto declara para reconocerse, asi hay un solo lugar donde eso se define.
       *
       * Best-effort: si falla, el mensaje sigue su curso. Una etiqueta que falta es un detalle;
       * un mensaje que no entra es un cliente perdido.
       */
      after(async () => {
        try {
          const producto = await reconocerProductoDelLead({
            workspaceId: channel.workspaceId,
            messageText: messageText ?? "",
            adTitle: adLeadOrigin?.title ?? "",
          });
          if (!producto) {
            return;
          }
          await recordContactMatch({
            workspaceId: channel.workspaceId,
            contactId: contact.id,
            contactName: contact.name,
            conversationId: conversation.id,
            matchType: "PRODUCT",
            sourceType: "KNOWLEDGE",
            targetName: producto.productName,
            targetId: producto.productId,
          });
        } catch (error) {
          registrarFalla("product_auto_tag_failed", {
            conversationId: conversation.id,
          }, error, "warn");
        }
      });

      /*
        Vuelto a como estaba antes (Alex, 22-sep-2026): "por el momento no abran asignaciones,
        dejalo como antes". El reparto por Tibio dependia de que el Agente V3 (o el V2) moviera la
        etapa, y mientras el V3 este en pruebas con fallos, las asesoras se quedaban sin chats
        nuevos. Se vuelve a repartir apenas entra el lead, como funcionaba siempre.
      */
      /*
        El reparto YA NO pasa al entrar el lead: pasa cuando el agente levanta la mano.

        Decision de Alex (25-09-2026), y es el mismo problema de siempre visto desde el angulo
        bueno. Repartir al entrar le llena la bandeja a una asesora de gente que escribe una vez y
        desaparece; repartir "cuando llegue a Tibio" -lo que probamos el 21-sep- dependia de que el
        agente moviera bien la etapa, y si no la movia nadie recibia nada.

        Ahora el gatillo es un HECHO, no una interpretacion: el momento en que el agente pide un
        asesor -eligio color despues de las fotos, pidio hablar con alguien, pregunto algo que el
        libro no tiene-. Ahi se asigna por turnos y ahi mismo le llega el WhatsApp a esa asesora.
        Vive en `avisarAsesorPorWhatsApp`.

        La red: si un chat lleva media hora sin dueño y con el cliente esperando, el reloj lo
        reparte igual. Ver `rescatarChatsHuerfanos`.
      */
      /*
        Reparto por ANUNCIO o CAMPAÑA de Meta (dueño, 3-nov-2026): si el anuncio tiene regla con una
        asesora, el chat es de ella ya, sin pasar por el reparto normal, y el reparto por palabras de
        abajo no corre. Se ESPERA aquí, antes del bot, para que "Sin bienvenida" lo encuentre en
        pausa. Sin reglas guardadas no hace nada (y no le pregunta nada a Meta).
      */
      const reglaDelAnuncio =
        adLeadOrigin && !fromMe && !isCallEvent
          ? await aplicarReglaDeAnuncio({
              workspaceId: channel.workspaceId,
              channelId: channel.id,
              conversationId: conversation.id,
              contactId: contact.id,
              anuncio: {
                id: adLeadOrigin.sourceId,
                titulo: adLeadOrigin.title,
                red: adLeadOrigin.sourceApp,
                ctwaClid: adLeadOrigin.ctwaClid,
              },
              cliente: contact.name?.trim() || phoneNumber,
              telefonoDelCliente: phoneNumber,
              enSegundoPlano: (tarea) => after(tarea),
            })
          : null;
      reglaDelAnuncioSinBienvenida = reglaDelAnuncio?.aplicada === true && reglaDelAnuncio.sinBienvenida;

      if (adLeadOrigin && !reglaDelAnuncio?.aplicada) {
        await assignAdLeadByCampaign({
          conversationId: conversation.id,
          channelId: channel.id,
          workspaceId: channel.workspaceId,
          adTitle: adLeadOrigin.title,
          adBody: adLeadOrigin.body,
          messageText: messageText ?? "",
        });
      }

      // El cliente volvio a escribir: si el reloj lo habia enfriado, vuelve a Tibio. Va ACA y no
      // en el bloque del agente a proposito: cuando una asesora toma el chat la IA queda en pausa
      // y aquel bloque no corre, asi que justo los chats atendidos por una persona nunca
      // recuperarian su temperatura.
      after(async () => {
        await recalentarLeadSiRespondio({
          workspaceId: channel.workspaceId,
          contactId: contact.id,
        }).catch(() => false);
        // Lo que dijo el cliente pone la etapa sola (Caliente, Tibio o Descartado). Va después del
        // recalentamiento para leer la etapa ya devuelta. Nunca lanza ni le escribe al cliente.
        if (messageType === "TEXT") {
          await etapaPorLectura({
            workspaceId: channel.workspaceId,
            source: "agent",
            conversationId: conversation.id,
            texto: messageText ?? null,
          });
        }
      });
    } catch {
      // La auto-asignación nunca debe romper el procesamiento del mensaje.
    }
  }

  try {
    const status = (direction === "OUTBOUND" ? "SENT" : "RECEIVED") as Prisma.MessageUncheckedCreateInput["status"];

    const messageData = {
      workspaceId: channel.workspaceId,
      conversationId: conversation.id,
      channelId: channel.id,
      contactId: contact.id,
      agentId: channel.agentId ?? null,
      externalId: inboundExternalId,
      direction,
      type: messageType,
      status,
      content: messageText,
      mediaUrl,
      rawPayload: {
        // "instance" = salio del celular. Un eco de un envio nuestro NO lo es: marcarlo asi lo hacia
        // pasar por un mensaje de una asesora en el MCP y en el resto del CRM.
        source: direction === "OUTBOUND" ? (enviadoPorNosotros ? "api" : "instance") : "webhook",
        evolution: payload,
      } as never,
      // Los broadcasts ya se descartan antes de persistir (ver guard de status@broadcast),
      // pero lo calculamos igual para que la columna sea siempre consistente con rawPayload.
      isStatusBroadcast: isEvolutionStatusBroadcastPayload(payload),
      ...(direction === "OUTBOUND" ? { sentAt: new Date() } : {}),
    };

    if (messageType === "STICKER") {
      console.log("[EVOLUTION] sticker_persist", {
        conversationId: conversation.id,
        channelId: channel.id,
        externalId: inboundExternalId,
        fromMe,
        direction,
        hasContent: Boolean(messageText && messageText.trim()),
        hasMediaUrl: Boolean(mediaUrl),
        messageWasEdited,
        messageWasDeleted,
        isCallEvent,
      });
    }

    if (messageWasDeleted && messageExternalId) {
      const existingMessageRecord = await prisma.message.findFirst({
        where: {
          workspaceId: channel.workspaceId,
          channelId: channel.id,
          externalId: messageExternalId,
        },
        select: { id: true },
      });

      if (existingMessageRecord) {
        await prisma.message.update({
          where: { id: existingMessageRecord.id },
          data: {
            deletedAt: new Date(),
            rawPayload: {
              source: direction === "OUTBOUND" ? "instance" : "webhook",
              evolution: payload,
            } as never,
          },
        });
      } else {
        // No creamos una burbuja nueva para un borrado cuyo mensaje original no
        // tenemos: Evolution reenvia el "revoke" de mensajes que ya marcamos como
        // eliminados (p. ej. al borrar desde el CRM) y crear uno nuevo generaba
        // burbujas "Eliminado" duplicadas.
        console.warn("[EVOLUTION] delete_without_match_ignored", {
          instanceName,
          channelId: channel.id,
          messageExternalId,
        });
      }
    } else if (isCallEvent && messageExternalId) {
      const callMessageWhere = {
        channelId_externalId: {
          channelId: channel.id,
          externalId: messageExternalId,
        },
      } as const;

      const existingCallMessage = await prisma.message.findUnique({
        where: callMessageWhere,
        select: {
          id: true,
          content: true,
          direction: true,
          type: true,
          status: true,
          mediaUrl: true,
          deletedAt: true,
        },
      });

      if (existingCallMessage) {
        const callAlreadyStored =
          existingCallMessage.content === messageText &&
          existingCallMessage.direction === direction &&
          existingCallMessage.type === messageType &&
          existingCallMessage.status === status &&
          existingCallMessage.mediaUrl === mediaUrl &&
          existingCallMessage.deletedAt === null;

        if (callAlreadyStored) {
          shouldTouchConversation = false;
        } else {
          await prisma.message.upsert({
            where: callMessageWhere,
            create: messageData,
            update: {
              ...messageData,
              content: messageText,
            },
          });
          shouldTouchConversation = true;
        }
      } else {
        await prisma.message.upsert({
          where: callMessageWhere,
          create: messageData,
          update: {
            ...messageData,
            content: messageText,
          },
        });
        shouldTouchConversation = true;
      }
    } else if (messageWasEdited && messageExternalId) {
      const existingMessage = await prisma.message.findFirst({
        where: {
          workspaceId: channel.workspaceId,
          channelId: channel.id,
          externalId: messageExternalId,
        },
        select: { id: true },
      });

      if (existingMessage) {
        await prisma.message.update({
          where: { id: existingMessage.id },
          data: {
            ...messageData,
            editedAt: new Date(),
          },
        });
      } else {
        await persistEvolutionMessage({
          data: {
            ...messageData,
            editedAt: new Date(),
          },
        });
        shouldTouchConversation = true;
      }
    } else {
      /**
       * El ECO de un mensaje que enviamos nosotros.
       *
       * El gateway nos reenvia por webhook lo que acabamos de enviar (asi entran tambien los
       * mensajes que las asesoras escriben desde su celular). Normalmente se reconoce por el id
       * de WhatsApp: ya lo guardamos al enviar, y la base rechaza el repetido.
       *
       * Pero si ese envio quedo SIN id (pasaba con evogo, que lo devuelve en otra ruta), nada
       * lo emparejaba y el mismo mensaje entraba una segunda vez: el chat lo mostraba dos veces
       * aunque a la clienta le llego una sola. Aca se busca ese mensaje nuestro, recien
       * guardado y sin id, y en vez de crear otra burbuja se le pega el id que faltaba.
       */
      const nuestroMensajeSinId =
        fromMe && !isCallEvent && inboundExternalId
          ? await prisma.message.findFirst({
              where: {
                conversationId: conversation.id,
                direction: "OUTBOUND",
                externalId: null,
                type: messageType,
                content: messageText,
                createdAt: { gte: new Date(Date.now() - 5 * 60 * 1000) },
              },
              orderBy: { createdAt: "desc" },
              select: { id: true },
            })
          : null;

      if (nuestroMensajeSinId) {
        await prisma.message.update({
          where: { id: nuestroMensajeSinId.id },
          data: { externalId: inboundExternalId },
        });
        console.log("[EVOLUTION] outbound_echo_matched", {
          instanceName,
          channelId: channel.id,
          conversationId: conversation.id,
          messageId: nuestroMensajeSinId.id,
          externalId: inboundExternalId,
        });

        return NextResponse.json({
          ok: true,
          message: "Outbound echo matched to our own message",
          instanceName,
          event: eventName,
        });
      }

      await persistEvolutionMessage({
        data: messageData,
      });
    }
  } catch (error) {
    const isDuplicateMessage =
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002";

    if (isDuplicateMessage) {
      console.log("[EVOLUTION] inbound_duplicate_ignored", {
        eventName,
        instanceName,
        channelId: channel.id,
        conversationId: conversation.id,
        externalId: inboundExternalId,
      });

      return NextResponse.json({
        ok: true,
        message: fromMe ? "Duplicate outbound/self event ignored" : "Duplicate inbound event ignored",
        instanceName,
        event: eventName,
      });
    }

    throw error;
  }

  if (shouldTouchConversation) {
    await prisma.conversation.update({
      where: { id: conversation.id },
      data: {
        lastMessageAt: new Date(),
        // Solo lo del cliente lo deja abierto: lo nuestro no reabre un chat resuelto (ver arriba).
        ...(direction === "INBOUND" ? { status: "OPEN" as const, closedAt: null } : {}),
      },
    });
  }

  /*
    Embudo F1 (solo mide, en segundo plano): ENTRADA si este es el primer mensaje de la clienta en
    el chat, y ASESORA_RESPONDIO la primera vez que alguien le escribe desde su celular. No cambia
    nada de lo que sigue; si el registro falla, se anota en el log y ya.
  */
  if (conversation.id && !isCallEvent && !messageWasEdited && !messageWasDeleted && !isEvolutionStatusBroadcastPayload(payload)) {
    if (!fromMe) {
      registrarEntradaSiEsNueva({
        workspaceId: channel.workspaceId,
        conversationId: conversation.id,
        contactId: contact.id,
        channelId: channel.id,
        externalId: inboundExternalId ?? null,
        primerMensaje: messageText ?? null,
        anuncio: adLeadOrigin
          ? { titulo: adLeadOrigin.title, red: adLeadOrigin.sourceApp, id: adLeadOrigin.sourceId }
          : null,
      });
      registrarSenalesDelMensaje({
        workspaceId: channel.workspaceId,
        conversationId: conversation.id,
        contactId: contact.id,
        channelId: channel.id,
        externalId: inboundExternalId ?? null,
        texto: messageText ?? null,
      });
    } else if (!enviadoPorNosotros) {
      registrarAsesoraRespondio({
        workspaceId: channel.workspaceId,
        conversationId: conversation.id,
        contactId: contact.id,
        channelId: channel.id,
        via: "celular",
      });
    }
  }

  /*
    Seguimiento inteligente (src/features/seguimiento-inteligente), APAGADO por defecto:
    - fuera de Colombia (interruptor `exterior`): se marca el contacto y no se reparte; mas abajo
      el V3 le contesta UNA vez y no sigue.
    - el motor recalcula la temperatura y la siguiente accion del lead en segundo plano.
    Con todo apagado es una lectura de configuracion en memoria y nada cambia.
  */
  let exteriorDelSeguimiento: DecisionExterior = { excluir: false, responder: false, texto: "" };
  if (
    conversation.id &&
    !fromMe &&
    !isCallEvent &&
    !messageWasEdited &&
    !messageWasDeleted &&
    !isEvolutionStatusBroadcastPayload(payload)
  ) {
    const lineaConV3 =
      channel.metadata !== null &&
      typeof channel.metadata === "object" &&
      !Array.isArray(channel.metadata) &&
      (channel.metadata as Record<string, unknown>).agenteV3 === true;
    if (lineaConV3) {
      exteriorDelSeguimiento = await revisarExteriorEnWebhook({
        workspaceId: channel.workspaceId,
        contactId: contact.id,
        conversationId: conversation.id,
        channelId: channel.id,
        telefono: phoneNumber,
        esLidSinResolver: Boolean(lidEntrante) && phoneNumber === lidEntrante,
        texto: messageText ?? null,
      });
    }
    if (!exteriorDelSeguimiento.excluir) {
      revisarLeadAlEscribir({ workspaceId: channel.workspaceId, conversationId: conversation.id });
    }
  }

  /*
    Reparto por turno (Alex, 02-10-2026): si la clienta contesto CON CONTENIDO a algo del agente o
    de un flujo y el chat no tiene asesora, se reparte. Va despues de guardar el mensaje -es parte
    del turno que se mira- y en segundo plano: el webhook no espera al reparto. Ver
    lib/reparto-por-turno.ts.
  */
  if (
    !fromMe &&
    !isCallEvent &&
    !messageWasEdited &&
    !messageWasDeleted &&
    !isEvolutionStatusBroadcastPayload(payload) &&
    // Un cliente de fuera de Colombia no se le pasa a ninguna asesora.
    !exteriorDelSeguimiento.excluir
  ) {
    const conversacionDelReparto = conversation.id;
    const telefonoDelReparto = phoneNumber;
    const mensajeDelReparto = inboundExternalId;
    const instanciaDelReparto = channel.evolutionInstanceName;
    after(async () => {
      try {
        await repartirSiElTurnoLoAmerita({
          conversationId: conversacionDelReparto,
          channelId: channel.id,
          workspaceId: channel.workspaceId,
        });
      } catch (error) {
        registrarFalla("fallo", {
          conversationId: conversacionDelReparto,
        }, error, "error", "[reparto-por-turno]");
      }
      /*
        Aviso a la clienta (12-nov-2026): si el chat pasó a una asesora en este turno, al final de lo
        que respondió el bot sale una sola vez "Te paso con una asesora…". Con su propio try: si
        falla, el reparto ya quedó hecho. Ver lib/reparto-aviso-a-la-clienta.ts.
      */
      // Sin instancia de Evolution no hay por dónde mandarlo: el bot tampoco pudo contestar.
      if (!instanciaDelReparto) return;
      try {
        await avisarPasoAAsesoraSiToca({
          conversationId: conversacionDelReparto,
          channelId: channel.id,
          workspaceId: channel.workspaceId,
          contactId: contact.id,
          agentId: channel.agentId ?? undefined,
          instanceName: instanciaDelReparto,
          phoneNumber: telefonoDelReparto,
          externalIdDeEstePaso: mensajeDelReparto,
        });
      } catch (error) {
        registrarFalla("fallo", {
          conversationId: conversacionDelReparto,
        }, error, "error", "[reparto-aviso-a-la-clienta]");
      }
    });
  }

  const resolvedCurrentMediaUrl =
    messageType === "IMAGE" || messageType === "STICKER" || messageType === "AUDIO"
      ? await resolveEvolutionMessageMediaUrl({
          instanceName: channel.evolutionInstanceName,
          messageId: messageExternalId,
          mediaType: messageType,
          mediaUrl,
          rawPayload: payload,
        })
      : null;

  if (messageType === "AUDIO") {
    console.log("[EVOLUTION] audio_resolution", {
      conversationId: conversation.id,
      agentId: channel.agentId,
      messageExternalId,
      hasResolvedMediaUrl: Boolean(resolvedCurrentMediaUrl),
      resolvedMediaUrlType: resolvedCurrentMediaUrl?.startsWith("data:")
        ? "data"
        : resolvedCurrentMediaUrl
          ? "url"
          : "none",
    });
  }

  // Persistir el binario del medio en el almacenamiento propio de AgenteLite en el
  // momento de la ingesta (unico instante en que esta garantizado disponible en
  // WhatsApp), guardando una URL permanente y renderable en message.mediaUrl. Asi el
  // chat lee una URL estable en vez de re-resolver contra Evolution en cada carga.
  // La resolucion perezosa del live route se mantiene como fallback.
  if (
    !messageWasDeleted &&
    !messageWasEdited &&
    !isCallEvent &&
    (messageType === "IMAGE" ||
      messageType === "STICKER" ||
      messageType === "VIDEO" ||
      messageType === "AUDIO" ||
      messageType === "DOCUMENT")
  ) {
    try {
      // Reutiliza el binario ya resuelto para la IA (IMAGE/STICKER/AUDIO); para
      // VIDEO/DOCUMENT lo resuelve aqui (la IA no los consume).
      const mediaDataUrl =
        resolvedCurrentMediaUrl ??
        (await resolveEvolutionMessageMediaUrl({
          instanceName: channel.evolutionInstanceName,
          messageId: messageExternalId,
          mediaType: messageType,
          mediaUrl,
          rawPayload: payload,
        }));

      const persistedMediaUrl = await persistChatMediaFromDataUrl({
        dataUrl: mediaDataUrl,
        mediaType: messageType,
      });

      if (persistedMediaUrl) {
        /**
         * El archivo se guardaba DOS veces: en disco (bien, es lo que lee el chat) y otra vez
         * entero, en base64, adentro del payload del mensaje. Un catalogo de 14 MB ocupaba
         * ~20 MB mas dentro de la base por cada envio. Eso es lo que la inflaba, y una base
         * inflada es la que se quedaba sin memoria y ponia lento el CRM.
         *
         * Se borra esa copia SOLO aca, cuando `persistedMediaUrl` confirma que el archivo ya
         * esta a salvo en disco. Si el guardado falla, no se toca nada: el base64 sigue siendo
         * el ultimo respaldo para recuperar ese archivo.
         *
         * Las rutas conocidas: evogo guarda en "Message", Evolution API en "message", y WAHA en
         * `data.base64` -lo pone ahi nuestro webhook de WAHA para que este codigo lo guarde-. Esa
         * tercera faltaba: con WAHA el archivo entero quedaba en la base, ~62 KB promedio por
         * mensaje, y abrir un chat traia hasta 600 KB de la base (medido el 05-10-2026).
         * Borrar una ruta que no existe no hace nada.
         */
        await prisma.message.update({
          where: {
            channelId_externalId: {
              channelId: channel.id,
              externalId: inboundExternalId,
            },
          },
          data: { mediaUrl: persistedMediaUrl },
        });

        // Aparte y con su propio try: guardar la mediaUrl es lo que hace que el archivo se VEA
        // en el chat, y no puede quedar colgado de que esta limpieza salga bien.
        try {
          await prisma.$executeRaw`
            UPDATE "Message"
            SET "rawPayload" = (("rawPayload" #- '{evolution,data,Message,base64}') #- '{evolution,data,message,base64}') #- '{evolution,data,base64}'
            WHERE "channelId" = ${channel.id}
              AND "externalId" = ${inboundExternalId}
          `;
        } catch (error) {
          registrarFalla("no se pudo soltar el base64 duplicado del payload", {
            channelId: channel.id,
            externalId: inboundExternalId,
          }, error, "warn");
        }
      } else {
        /*
          No quedó en nuestro disco (23-nov-2026: los videos de las clientas quedaban apuntando a WAHA
          y no se veían). Se anota POR QUÉ, para cortarlo de raíz, y se intenta recuperar ya, sin
          esperar a que alguien abra el chat.
        */
        console.warn("[EVOLUTION] media_no_persistida", {
          channelId: channel.id,
          externalId: inboundExternalId,
          messageType,
          resuelto: mediaDataUrl ? (mediaDataUrl.startsWith("data:") ? "data" : "url") : "nada",
          largo: mediaDataUrl?.length ?? 0,
        });
        const channelIdDelArchivo = channel.id;
        const externalIdDelArchivo = inboundExternalId;
        after(async () => {
          const fila = await prisma.message
            .findUnique({
              where: { channelId_externalId: { channelId: channelIdDelArchivo, externalId: externalIdDelArchivo } },
              select: { id: true, externalId: true, mediaUrl: true, type: true },
            })
            .catch(() => null);
          if (!fila || !["IMAGE", "AUDIO", "VIDEO", "STICKER", "DOCUMENT"].includes(fila.type)) return;
          await recuperarArchivoDeWaha(
            { ...fila, type: fila.type as "IMAGE" | "AUDIO" | "VIDEO" | "STICKER" | "DOCUMENT" },
            await dependenciasReales(),
          );
        });
      }
    } catch (error) {
      // No bloquear la ingesta: si falla, queda la resolucion perezosa como fallback.
      registrarFalla("media_persist_failed", {
        conversationId: conversation.id,
        channelId: channel.id,
        externalId: inboundExternalId,
        messageType,
      }, error, "warn");
    }
  }

  /**
   * Llego con LID y lo resolvimos a un telefono: se anota el par y, si ya existia una ficha
   * fantasma con el LID como numero, se unen.
   *
   * Anotarlo evita volver a salir a la red por esta persona. Unir limpia lo que quedo de antes
   * del arreglo: los leads que nacieron con el id en el lugar del telefono.
   */
  if (contact?.id && lidEntrante && phoneNumber && phoneNumber !== lidEntrante) {
    const contactId = contact.id;
    const workspaceId = channel.workspaceId;
    const lid = lidEntrante;
    after(async () => {
      try {
        const ficha = await prisma.contact.findUnique({
          where: { id: contactId },
          select: { metadata: true },
        });
        if (ficha && readLinkedLid(ficha.metadata) !== lid) {
          await prisma.contact.update({
            where: { id: contactId },
            data: { metadata: buildLinkedLidMetadata(ficha.metadata, lid) as Prisma.InputJsonValue },
          });
        }

        const resultado = await mergeLidContactIntoPhoneContact({
          workspaceId,
          lid,
          phoneContactId: contactId,
        });
        if (resultado.merged) {
          console.log("[EVOLUTION] se unio la ficha del LID con la del telefono", { contactId, lid });
        }
      } catch (error) {
        registrarFalla("no se pudo anotar/unir el LID resuelto", {
          contactId,
        }, error, "warn");
      }
    });
  }

  /**
   * Si llego con TELEFONO y todavia no sabemos su LID, se lo preguntamos al gateway.
   *
   * WhatsApp solo manda el par (telefono + LID) en algunos mensajes, asi que esperar a que venga
   * solo dejaba a la mayoria de las fichas sin LID anotado — y sin eso, cuando esa misma persona
   * escribe un dia identificada solo con su LID, se le abre una ficha NUEVA: la misma clienta
   * duplicada, con dos chats, y la asesora contesta en uno sin ver el otro.
   *
   * El gateway resuelve telefono -> LID (al reves no: preguntando por el LID devuelve null).
   * Con esto alcanza: anotado el LID, el mensaje que llegue solo con LID encuentra la ficha que
   * ya existe.
   *
   * Va en after() y una sola vez por ficha: es una llamada de red al gateway y no puede demorar
   * la entrada del mensaje ni repetirse en cada uno.
   */
  if (contact?.id && !isLidJid(remoteJid) && channel.evolutionInstanceName && !looksLikeLidNumber(phoneNumber)) {
    const contactId = contact.id;
    const instanceName = channel.evolutionInstanceName;
    const telefono = phoneNumber ?? "";
    const channelWorkspaceId = channel.workspaceId;
    after(async () => {
      try {
        const ficha = await prisma.contact.findUnique({
          where: { id: contactId },
          select: { metadata: true },
        });
        if (!ficha || readLinkedLid(ficha.metadata)) {
          return;
        }

        const lid = await lookupEvolutionLidForPhone({ instanceName, phoneNumber: telefono });
        if (!lid) {
          return;
        }

        await prisma.contact.update({
          where: { id: contactId },
          data: {
            metadata: buildLinkedLidMetadata(ficha.metadata, lid) as Prisma.InputJsonValue,
          },
        });

        /**
         * Recien ahora sabemos que ESE LID es ESTA persona. Si mientras tanto se le habia abierto
         * una ficha aparte con el LID como telefono (pasa con los leads nuevos, que WhatsApp
         * manda solo con LID), se unen: queda una sola con la historia completa.
         */
        const resultado = await mergeLidContactIntoPhoneContact({
          workspaceId: channelWorkspaceId,
          lid,
          phoneContactId: contactId,
        });
        if (resultado.merged) {
          console.log("[EVOLUTION] se unio la ficha del LID con la del telefono", { contactId, lid });
        }
      } catch (error) {
        registrarFalla("no se pudo resolver el LID del telefono", {
          contactId,
        }, error, "warn");
      }
    });
  }

  /**
   * Anotar el LID de esta persona mientras WhatsApp todavia nos lo esta diciendo.
   *
   * Es la unica ventana que hay: cuando el mensaje llega con el telefono en `Chat`, `SenderAlt`
   * trae el LID. Si mañana esa misma clienta escribe identificada solo con el LID, esto es lo
   * que permite reconocerla y seguir en SU chat, con su numero, en vez de abrirle una ficha
   * nueva sin telefono. Se anota una sola vez y no se vuelve a tocar.
   */
  if (contact?.id && !isLidJid(remoteJid)) {
    const lidDeLaPersona = lidDigits(extractEvolutionSenderAltJid(payload));
    if (lidDeLaPersona) {
      const contactId = contact.id;
      after(async () => {
        try {
          const ficha = await prisma.contact.findUnique({
            where: { id: contactId },
            select: { metadata: true },
          });
          if (!ficha || readLinkedLid(ficha.metadata) === lidDeLaPersona) {
            return;
          }
          await prisma.contact.update({
            where: { id: contactId },
            data: {
              metadata: buildLinkedLidMetadata(ficha.metadata, lidDeLaPersona) as Prisma.InputJsonValue,
            },
          });
        } catch (error) {
          registrarFalla("no se pudo anotar el LID de la ficha", {
            contactId,
          }, error, "warn");
        }
      });
    }
  }

  /**
   * El cliente escribio: si el lead estaba pospuesto, se despierta.
   *
   * Posponer es "no hay nada que hacer con esto por ahora". Que el cliente conteste es
   * exactamente lo que cambia eso, y es el momento MAS importante para atenderlo. Dejarlo
   * escondido hasta que se cumpla el plazo seria perder la venta por una decision que tomamos
   * cuando todavia no habia respondido.
   */
  if (!fromMe && contact?.id) {
    const contactId = contact.id;
    after(async () => {
      try {
        const ficha = await prisma.contact.findUnique({
          where: { id: contactId },
          select: { metadata: true },
        });
        if (!ficha || !readSnoozedUntil(ficha.metadata)) {
          return;
        }
        await prisma.contact.update({
          where: { id: contactId },
          data: { metadata: buildSnoozeMetadata(ficha.metadata, null) as Prisma.InputJsonValue },
        });
      } catch (error) {
        registrarFalla("no se pudo despertar el lead pospuesto", {
          contactId,
        }, error, "warn");
      }
    });
  }

  /**
   * Rescatar el telefono cuando el cliente lo escribe.
   *
   * Si la persona llego con un LID, WhatsApp no nos va a dar nunca su numero. La unica fuente
   * que queda es la conversacion misma: "mi numero es 3001234567", "escribime al 300...".
   * Se guarda la PRIMERA vez que aparece y no se vuelve a pisar, asi un numero que la asesora
   * corrigio a mano no lo tapa despues un numero suelto que menciono el cliente.
   *
   * Va en after(): es un lujo, no puede demorar la entrada del mensaje ni romperla si falla.
   */
  if (!fromMe && messageText?.trim() && contact?.id && looksLikeLidNumber(contact.phoneNumber)) {
    const contactId = contact.id;
    const texto = messageText;
    after(async () => {
      try {
        const telefono = extractPhoneFromText(texto);
        if (!telefono) {
          return;
        }

        const ficha = await prisma.contact.findUnique({
          where: { id: contactId },
          select: { metadata: true },
        });
        if (!ficha || readDiscoveredPhone(ficha.metadata)) {
          return;
        }

        await prisma.contact.update({
          where: { id: contactId },
          data: {
            metadata: buildDiscoveredPhoneMetadata(ficha.metadata, telefono) as Prisma.InputJsonValue,
          },
        });
        console.log("[EVOLUTION] telefono rescatado de la conversacion", { contactId });
      } catch (error) {
        registrarFalla("no se pudo rescatar el telefono de la conversacion", {
          contactId,
        }, error, "warn");
      }
    });
  }

  const response = NextResponse.json({
    ok: true,
    message: "Inbound message processed",
    instanceName,
    event: eventName,
  });

  // Notificación push "tipo WhatsApp": suena/vibra en el celular del equipo aunque la
  // PWA esté cerrada o en segundo plano. Solo para mensajes ENTRANTES nuevos (no
  // salientes, ni ediciones/borrados). Best-effort: nunca bloquea ni rompe la ingesta.
  if (direction === "INBOUND" && !messageWasEdited && !messageWasDeleted && !isCallEvent) {
    const pushContactName = contact.name?.trim() || phoneNumber;
    const pushBody =
      messageText?.trim() ||
      (messageType === "AUDIO"
        ? "🎤 Audio"
        : messageType === "IMAGE"
          ? "📷 Foto"
          : messageType === "VIDEO"
            ? "🎥 Video"
            : messageType === "DOCUMENT"
              ? "📄 Documento"
              : messageType === "STICKER"
                ? "Sticker"
                : "Nuevo mensaje");

    after(async () => {
      try {
        /*
          La foto del cliente en el aviso, como WhatsApp.

          Antes salia el logo de Magilus en cada notificacion, que no dice nada: uno ya sabe de que
          app es el aviso. Lo util es la cara de quien escribe.

          La consulta va aca adentro, en el after(): es una busqueda por clave primaria y no demora
          la respuesta al webhook. Si no hay foto, el Service Worker pone el logo como antes.
        */
        const fotoDelContacto = contact.id
          ? await prisma.contact
              .findUnique({ where: { id: contact.id }, select: { avatarUrl: true } })
              .then((fila) => fila?.avatarUrl?.trim() || "")
              .catch(() => "")
          : "";

        await sendChatPushToWorkspace({
          workspaceId: channel.workspaceId,
          // Cada quien se entera solo de lo suyo: la misma regla que su bandeja de Chats.
          excludeUserIds: await quienesNoSeEnteran({
            workspaceId: channel.workspaceId,
            channelId: channel.id,
            conversationId: conversation.id || null,
          }).catch(() => []),
          payload: {
            title: pushContactName,
            body: pushBody,
            tag: `chat:${conversation.id || phoneNumber}`,
            /*
              Al tocar la notificacion se abre ESE chat, no la lista.

              Antes caia en /cliente/chats a secas, y la bandeja abre por defecto en "Mias": si el
              mensaje era de un chat de otra asesora -y el aviso les llega a todos-, se tocaba y no
              aparecia nada. Se veia como una notificacion fantasma.

              La clave `agent:<id>` es la misma que usa el buscador, y la pagina ya sabe abrir un
              chat que no venga en el lote cargado.
            */
            /*
              assigned=all: sin eso el aviso abre la bandeja filtrada en "Mias".

              El aviso le llega a TODO el equipo, asi que la mayoria de las veces el chat es de otra
              asesora o no esta asignado: se tocaba la notificacion, se abria la bandeja en "Mias" y
              el chat no estaba ahi. Parecia que el enlace no llevaba a ningun lado. A quien no es
              jefe el servidor le fuerza "Mias" igual, asi que esto no le abre nada que no deba ver.
            */
            url: conversation.id
              ? `/cliente/chats?chatKey=agent:${conversation.id}&assigned=all`
              : "/cliente/chats",
            ...(fotoDelContacto ? { icon: fotoDelContacto } : {}),
          },
        });
      } catch (error) {
        registrarFalla("web_push_failed", {
          channelId: channel.id,
          conversationId: conversation.id,
        }, error, "warn");
      }
    });
  }

  after(async () => {
    try {
      // Ya no se cuentan los salientes ni se lee la configuracion del negocio: eran para la
      // etiqueta automatica "Nuevo lead", que se quito el 06-dic-2026. Si el contacto es nuevo lo
      // dice Contact.primerMensajeEn, que llena la base sola (ver la migracion
      // 20261206000000_primer_mensaje_del_contacto).
      const pausaDelChat = await leerPausaParaElBot({
        conversationId: conversation.id,
        workspaceId: channel.workspaceId,
      });
      // Solo "libre" deja hablar al bot: si no se pudo leer la pausa, se trata como pausado.
      const conversationAutomationPaused = pausaDelChat !== "libre";

      if (messageWasEdited || messageWasDeleted) {
        return;
      }

      if (isCallEvent) {
        return;
      }

      if (!fromMe && !isCallEvent) {
        await cancelPendingFollowsByContact({
          workspaceId: channel.workspaceId,
          contactId: contact.id,
          reason: "Respuesta del cliente",
        });
      }

      if (fromMe && channel.agentId && channel.isActive && channel.evolutionInstanceName && messageText) {
        await cancelPendingFollowsByContact({
          workspaceId: channel.workspaceId,
          contactId: contact.id,
          reason: "Actividad del agente",
        });

        const ownerTriggeredFlow = await resolveEvolutionQuickResponseFlow({
          workspaceId: channel.workspaceId,
          channelId: channel.id,
          manualMessage: messageText,
        });

        if (ownerTriggeredFlow) {
          console.log("[EVOLUTION] owner_triggered_flow", {
            conversationId: conversation.id,
            agentId: channel.agentId,
            keyword: ownerTriggeredFlow.keyword,
            scenarioTitle: ownerTriggeredFlow.scenarioTitle,
            phoneNumber,
          });

          await createFollowsFromRulesForSource({
            workspaceId: channel.workspaceId,
            contactId: contact.id,
            sourceType: "FLOW",
            sourceId: ownerTriggeredFlow.flowId,
            channelId: channel.id,
          });

          try {
            await sendEvolutionPresence({
              instanceName: channel.evolutionInstanceName,
              phoneNumber,
              presence: "composing",
              delay: 800,
            }).catch(() => null);

            for (const step of ownerTriggeredFlow.reply.steps) {
              await sendAndPersistEvolutionFlowStep({
                step,
                workspaceId: channel.workspaceId,
                conversationId: conversation.id,
                channelId: channel.id,
                contactId: contact.id,
                agentId: channel.agentId,
                instanceName: channel.evolutionInstanceName,
                phoneNumber,
              });
            }
      } catch (error) {
        registrarFalla("owner_triggered_flow_failed", {
          conversationId: conversation.id,
          keyword: ownerTriggeredFlow.keyword,
        }, error, "error");
      }

      return NextResponse.json({
        ok: true,
        message: "Owner-triggered flow executed",
        instanceName,
        event: eventName,
      });
    }
  }

  /*
    Que una asesora conteste desde su celular apaga la IA de ese chat. Pero solo si fue ELLA.

    Medido el 8-sep-2026 en Vacantes: 53 conversaciones quedaron pausadas en 8 horas, y las de
    los leads de anuncios se apagaban SOLAS al primer mensaje. El culpable es un mensaje que la
    propia linea manda automaticamente cuando entra un lead de anuncio -"Hola Magilus, QUIERO
    APLICAR..."-, que llega como `fromMe` con el nombre del negocio y a nombre de nadie:

      fromMe: true · Sender: 116643191648471@lid (nuestra linea) · PushName: "Aizenproyects"

    Para el CRM era indistinguible de una asesora escribiendo, asi que apagaba el agente 4
    segundos despues de que el lead escribia. El lead contestaba y ya nadie le respondia: el bot
    seguia "prendido" en la pantalla, pero mudo en ese chat.

    El corte es el tiempo, que es lo unico que los separa de verdad: una persona no lee y contesta
    un lead nuevo en menos de un minuto; un automatismo si. Si igual llegara a pasar, la asesora
    tiene el interruptor de "Pausar agente" a mano.
  */
  /*
    ¿Esta línea trabaja con el V3? Se calcula aparte de `canalUsaV3` -que mira ESTE mensaje- porque
    la pausa automática de acá abajo también lo necesita: una línea de V3 no tiene `agentId`, y sin
    esto una asesora escribía y el agente le seguía contestando encima (Alex, 22-sep-2026).
  */
  const canalTieneV3 =
    channel.metadata !== null &&
    typeof channel.metadata === "object" &&
    !Array.isArray(channel.metadata) &&
    (channel.metadata as Record<string, unknown>).agenteV3 === true;

  /*
    Y el eco de un envio NUESTRO tampoco: lo mando el sistema, no una persona.

    Paso el 30-09-2026 con WAHA: el agente contesto, WhatsApp devolvio el eco antes de que el agente
    terminara de guardar su propio mensaje, el eco no encontro con quien emparejarse y se tomo por
    una asesora escribiendo desde el celular. La IA se apago y el cliente pregunto dos veces "¿es
    portatil?" sin respuesta. Lo mismo podia pasar con cada seguimiento automatico.
  */
  if (enviadoPorNosotros && (channel.agentId || canalTieneV3) && !isCallEvent) {
    console.log("[EVOLUTION] pausa_automatica_evitada", {
      conversationId: conversation.id,
      instanceName,
      motivo: "eco de un envio nuestro (WAHA source=api)",
    });
  }

  if (fromMe && !enviadoPorNosotros && (channel.agentId || canalTieneV3) && !isCallEvent) {
    const primerMensaje = conversation.id
      ? await prisma.message.findFirst({
          where: { conversationId: conversation.id },
          orderBy: { createdAt: "asc" },
          select: { createdAt: true },
        })
      : null;
    const conversacionRecienNacida =
      !primerMensaje || Date.now() - primerMensaje.createdAt.getTime() < 60_000;

    if (conversacionRecienNacida) {
      console.log("[EVOLUTION] pausa_automatica_evitada", {
        conversationId: conversation.id,
        instanceName,
        motivo: "saliente automatico en una conversacion recien abierta",
      });
    } else {
      await setConversationAutomationPaused({ conversationId: conversation.id, paused: true });
    }
  }

  /*
    AGENTE V3: se prende por canal, y atiende ESTE mensaje sin pasar por el V2.

    Va antes que todo el bloque del agente viejo a proposito: mientras el V3 esta en prueba, el V2
    sigue intacto en las lineas que venden. Se prende poniendo `agenteV3: true` en el metadata del
    canal (Alex lo pidio para una "linea de pruebas", 21-sep-2026).

    Si el libro esta vacio o ninguna regla encaja, `atendido` vuelve false y el mensaje sigue su
    camino normal: nunca deja a un cliente sin respuesta por estar probando.
  */
  /*
    Audios y fotos tambien (Alex, 03-10-2026). El V3 solo miraba mensajes con texto: desde que tomo
    las lineas de venta, los audios y fotos de clientas nuevas quedaban esperando a una asesora,
    porque el que los entendia era el V2. Abajo se transcribe el audio y se describe la foto.
  */
  const llegoAudioFotoOVideo = messageType === "AUDIO" || messageType === "IMAGE" || messageType === "VIDEO";
  /*
    Una persona del EQUIPO no es una clienta.

    Los avisos a las asesoras salen por la misma linea del chat (ver avisos.ts), asi que su
    respuesta -"ok", "ya lo tomo"- entra por una linea de ventas. El agente no le contesta, y el chat
    queda pausado para cualquier automatico (seguimientos, V2).
  */
  const escribeAlguienDelEquipo =
    !fromMe && canalTieneV3 && (await esNumeroDelEquipo(channel.workspaceId, phoneNumber).catch(() => false));
  if (escribeAlguienDelEquipo && conversation.id) {
    await setConversationAutomationPaused({ conversationId: conversation.id, paused: true }).catch(() => undefined);
  }
  const canalUsaV3 =
    !fromMe &&
    !isCallEvent &&
    !escribeAlguienDelEquipo &&
    (Boolean(messageText?.trim()) || llegoAudioFotoOVideo) &&
    canalTieneV3;

  /*
    Un chat pausado el V3 NO lo contesta. Punto.

    Se pausa de dos formas: una asesora escribió (arriba), o una regla pidió `pausar_ia` para que
    cierre una persona. Hasta hoy el V3 ni miraba la bandera: `pausar_ia` la guardaba y nadie la
    leía, asi que el agente decia "un asesor te contacta" y seguia hablando igual, encima de la
    asesora (Alex, 22-sep-2026: "el asesor escribe y no esta parando el agente tampoco").

    Se consulta ANTES de la espera y del "escribiendo...", para no marcar leido ni aparentar que va
    a contestar un chat que ya tomo una persona. Si la linea ademas tiene agente V2, el mensaje
    sigue su camino y el V2 respeta la misma pausa por su cuenta.
  */
  const pausaV3 = canalUsaV3
    ? await leerPausaParaElBot({
        conversationId: conversation.id,
        workspaceId: channel.workspaceId,
      })
    : "libre";
  // Solo "libre" deja hablar al bot: si no se pudo leer la pausa, se trata como pausado (sin aviso).
  const v3Pausado = pausaV3 !== "libre";
  /*
    Fuera de Colombia (seguimiento inteligente, interruptor `exterior`): una sola respuesta amable y
    nada mas: ni producto, ni asesora, ni el acuse de pausa, ni seguimientos.

    Va DESPUES de leer la pausa y antes del acuse, la espera y el "escribiendo...": si el chat ya es de
    la asesora (pausado, o asignado y una persona ya escribio), la respuesta no sale, para no hablarle
    encima (tarjeta veotoze6, 27-11-2026). La marca del contacto y el `return` quedan igual: tampoco
    sale el acuse de pausa.
  */
  if (canalUsaV3 && exteriorDelSeguimiento.excluir && channel.evolutionInstanceName) {
    const frenadoPorLaAsesora = exteriorDelSeguimiento.responder && (await esChatDeLaAsesora(conversation.id));
    if (exteriorDelSeguimiento.responder && !frenadoPorLaAsesora) {
      try {
        await sendAndPersistEvolutionFlowStepResilient({
          step: { kind: "text", content: exteriorDelSeguimiento.texto },
          workspaceId: channel.workspaceId,
          conversationId: conversation.id,
          channelId: channel.id,
          contactId: contact.id,
          agentId: channel.agentId ?? undefined,
          instanceName: channel.evolutionInstanceName,
          phoneNumber,
        });
        await marcarRespuestaExteriorEnviada(contact.id);
      } catch (error) {
        registrarFalla("no se pudo responder al cliente de fuera de Colombia", {
          conversationId: conversation.id,
        }, error, "warn");
      }
    }
    console.log("[EVOLUTION] v3_fuera_de_colombia", {
      conversationId: conversation.id,
      respondio: exteriorDelSeguimiento.responder && !frenadoPorLaAsesora,
      frenadoPorLaAsesora,
    });
    return NextResponse.json({ ok: true, message: "V3: cliente fuera de Colombia (solo vendemos en Colombia)" });
  }

  /*
    Chat pausado: el bot NO retoma la conversacion, pero tampoco deja a la clienta en visto.

    Una clienta eligio color, el agente le anuncio la llamada y se paso a una asesora. Ella
    contesto dos veces mas -"No" y "Ahora reviso lo enviado y te aviso"- y no recibio nada: el bot
    callado y la asesora todavia sin entrar (Alex, 25-09-2026). Para quien esta del otro lado eso
    es que la dejaron hablando sola.

    Sale UN solo acuse por pausa, y solo si la asesora todavia no escribio. Si ya escribio, quien
    contesta es ella y un mensaje automatico encima sobraria.
  */
  // Con "Sin bienvenida" (reparto por anuncio) el chat se pausó en ESTE mensaje: no sale el acuse;
  // contesta la asesora. Desde el segundo mensaje vuelve el acuse de siempre.
  if (
    pausaV3 === "pausado" &&
    !reglaDelAnuncioSinBienvenida &&
    channel.evolutionInstanceName &&
    !fromMe &&
    !isCallEvent
  ) {
    console.log("[EVOLUTION] v3_chat_pausado", { conversationId: conversation.id });
    const instanciaPausa = channel.evolutionInstanceName;
    after(async () => {
      try {
        /*
          ¿Hace falta el acuse? Solo si NADIE contesto hace un rato.

          Antes se comparaba contra `automationPausedAt`, y estaba mal: cada mensaje de la asesora
          vuelve a marcar la pausa, asi que la pregunta "¿ya contesto una persona desde que se
          pauso?" daba siempre que no. Resultado: el acuse salia pisandole el mensaje a Ingrid, 13
          segundos despues de que ella escribiera (25-09-2026).

          Ahora la pregunta es la que de verdad importa: ¿hay alguna respuesta nuestra reciente? Si
          la hay, la clienta no esta esperando a nadie y el acuse sobra.
        */
        /*
          Si una PERSONA esta atendiendo este chat, el bot no abre la boca.

          Los mensajes escritos desde el CRM quedan marcados con `source: manual`; los del agente
          no. Esa es la unica señal confiable de que alguien del equipo esta adentro.

          Hacia falta: Ingrid mando un audio a las 20:06, la clienta pregunto por metodos de pago a
          las 20:09 y el bot solto "en un momento una asesora te contacta" -a alguien que ya estaba
          hablando con una asesora- porque el unico freno era una ventana de 3 minutos y habian
          pasado tres (Alex, 25-09-2026: "si ya respondio Ingrid por que sigue escribiendo la IA").
        */
        /*
          Cuenta tambien lo que la asesora escribe desde el CELULAR (`source: instance`), no solo desde
          el CRM: si ella ya esta hablando por WhatsApp, el acuse sobra igual (13-10-2026).
        */
        /*
          Sin limite de tiempo: si una persona escribio ALGUNA VEZ en este chat, el acuse no sale. Antes
          solo se miraban las ultimas 6 horas, y no alcanzaba: Ingrid le habia escrito a la clienta hacia
          mas de 24 horas y el acuse salio igual (26-11-2026, 15:45), a alguien que ya tenia asesora.
          Sigue saliendo cuando el bot pasa el chat y nadie del equipo ha escrito todavia (tarjeta
          veotoze6, ver lib/chat-de-la-asesora.ts).
        */
        const SILENCIO_MINIMO_MS = 3 * 60_000;
        const clavePausa = claveDeEstado(conversation.id);
        let valorSiNoHayFila = "";
        /*
          Una sola vez por pausa aunque lleguen varios mensajes juntos: la marca se reclama de forma
          atomica ANTES de enviar (ver aviso-pausa.ts). Dos webhooks casi simultaneos mandaron el acuse
          dos veces (13-10-2026, 10:36). Si el envio falla, la marca se suelta.
        */
        await enviarAvisoDePausaUnaVez({
          personaAtendiendo: () => hayPersonaEnElChat(conversation.id),
          // Y tampoco se habla encima de algo que se acaba de decir, sea de quien sea.
          respuestaReciente: async () =>
            (await prisma.message.count({
              where: {
                conversationId: conversation.id,
                direction: "OUTBOUND",
                type: { not: "SYSTEM" },
                createdAt: { gt: new Date(Date.now() - SILENCIO_MINIMO_MS) },
              },
            })) > 0,
          avisoYaEnviado: async () => {
            const estadoPausa = await leerEstado(conversation.id);
            valorSiNoHayFila = serializarEstado({ ...estadoPausa, avisoDePausaEnviado: true });
            return estadoPausa.avisoDePausaEnviado === true;
          },
          reclamar: async () => {
            const filas = await prisma.$queryRaw<Array<{ insertado: boolean }>>(
              sqlReclamarAvisoDePausa(clavePausa, valorSiNoHayFila),
            );
            return filas[0] ? { insertado: filas[0].insertado === true } : null;
          },
          liberar: async (reclamo) => {
            await prisma.$executeRaw(sqlLiberarAvisoDePausa(clavePausa, { ...reclamo, valor: valorSiNoHayFila }));
          },
          enviar: () =>
            sendAndPersistEvolutionFlowStepResilient({
              step: { kind: "text", content: "En un momento una de nuestras asesoras te contacta 🙌" },
              workspaceId: channel.workspaceId,
              conversationId: conversation.id,
              channelId: channel.id,
              contactId: contact.id,
              agentId: channel.agentId ?? undefined,
              instanceName: instanciaPausa,
              phoneNumber,
            }),
        });
      } catch (error) {
        registrarFalla("v3_aviso_pausa_fallo", {
          conversationId: conversation.id,
        }, error, "warn");
      }
    });
  }

  if (canalUsaV3 && !v3Pausado && channel.evolutionInstanceName) {
    const instancia = channel.evolutionInstanceName;

    /*
      Antes de contestar: esperar, juntar y comportarse como una persona.

      El V3 contestaba al instante y mensaje por mensaje. Dos problemas, los dos serios (Alex,
      21-sep-2026): se nota que es un bot -nadie responde en medio segundo-, y si el cliente
      escribe tres mensajes seguidos, recibe tres respuestas cruzadas.

      Se reusa el MISMO agrupador del V2 (`appendConversationBuffer`): el ultimo mensaje de la
      tanda es el que contesta, los anteriores se van juntando, y el que no gano la tanda se
      calla. Asi los dos agentes se comportan igual y hay un solo mecanismo que mantener.
    */
    /*
      El audio se pasa a texto ACA, antes de juntar la tanda: lo que dijo entra a las reglas igual que
      si lo hubiera escrito. Y queda guardado en el mensaje, asi el chat muestra la transcripcion sin
      esperar al reloj del servidor.

      La foto se describe, pero NO entra como texto de la clienta: las reglas por frase engancharian
      palabras de la descripcion ("camilla", "silla") como si ella las hubiera dicho. Va aparte, como
      contexto para el redactor.
    */
    let textoParaElV3 = (messageText ?? "").trim();
    let fotoParaElV3: string | null = null;

    // Lo que no responde el agente lo toma una persona: nota en el chat + aviso por WhatsApp.
    const pasarAUnaAsesora = async (motivo: string) => {
      await recordConversationActivity({
        workspaceId: channel.workspaceId,
        conversationId: conversation.id,
        channelId: channel.id,
        contactId: contact.id,
        kind: "note",
        text: `El agente pide un asesor: ${motivo}`,
      }).catch(() => {});
      await avisarAsesorPorWhatsApp({
        workspaceId: channel.workspaceId,
        conversationId: conversation.id,
        motivo,
        cliente: contact.name?.trim() || phoneNumber,
        telefonoDelCliente: phoneNumber,
      }).catch(() => 0);
      // T-772 parte 2: con (a) prendido y el chat sin asesora, se reparte aunque el aviso no esté configurado.
      await asignarPorqueElAgentePide({
        conversationId: conversation.id,
        channelId: channel.id,
        workspaceId: channel.workspaceId,
      }).catch((error) => {
        registrarFalla("v3_asignar_fallo", {
          conversationId: conversation.id,
        }, error, "warn");
      });
    };

    /*
      El archivo se lee de NUESTRO servidor, como lo hace el reloj de transcripciones: el mensaje ya
      quedo guardado con su copia en /uploads. Leerlo de la direccion de WhatsApp fallo con el primer
      audio de prueba ("¡Todos!", 03-10-2026) y la clienta se quedo sin respuesta.
    */
    const archivoGuardado =
      messageType === "AUDIO" || messageType === "IMAGE"
        ? ((
            await prisma.message
              .findFirst({
                where: { conversationId: conversation.id, externalId: inboundExternalId },
                select: { mediaUrl: true },
              })
              .catch(() => null)
          )?.mediaUrl ?? resolvedCurrentMediaUrl)
        : null;

    // Video: el agente no lo mira. Avisa de una a una asesora y no contesta.
    if (messageType === "VIDEO") {
      await pasarAUnaAsesora("La clienta mandó un video: el agente no responde videos");
      console.log("[EVOLUTION] v3_video", { conversationId: conversation.id });
      return NextResponse.json({ ok: true, message: "V3: llego un video, se aviso a una asesora" });
    }

    // Audio: se transcribe y se contesta igual que si lo hubiera escrito.
    if (messageType === "AUDIO") {
      const transcripcion = await transcribirAudioParaElV3(archivoGuardado);
      if (transcripcion) {
        textoParaElV3 = transcripcion;
        await prisma.message
          .updateMany({
            where: { conversationId: conversation.id, externalId: inboundExternalId },
            data: { transcripcion, transcritoEn: new Date() },
          })
          .catch(() => {});
      }
      console.log("[EVOLUTION] v3_audio", { conversationId: conversation.id, transcrito: Boolean(transcripcion) });
      if (!textoParaElV3) {
        await pasarAUnaAsesora("La clienta mandó un audio que el agente no pudo escuchar");
        return NextResponse.json({ ok: true, message: "V3: audio sin entender, se aviso a una asesora" });
      }
    }

    /*
      Foto: si es de mobiliario de salon, el agente la contesta; si es otra cosa (un comprobante de
      pago, un documento, una foto del local, algo que no se entiende) no responde y avisa.

      La descripcion NO entra como texto de la clienta: las reglas por frase engancharian palabras
      de la descripcion ("camilla", "silla") como si ella las hubiera dicho. Va aparte, como contexto
      para el redactor; lo que ella escribio junto a la foto si va a las reglas.
    */
    if (messageType === "IMAGE") {
      const foto = await leerFotoParaElV3(archivoGuardado, channel.workspaceId);
      console.log("[EVOLUTION] v3_foto", {
        conversationId: conversation.id,
        vista: Boolean(foto),
        esMobiliario: foto?.esMobiliario ?? null,
        descripcion: foto?.descripcion ?? null,
      });
      if (!foto) {
        await pasarAUnaAsesora("La clienta mandó una foto que el agente no pudo ver");
        return NextResponse.json({ ok: true, message: "V3: foto sin ver, se aviso a una asesora" });
      }
      if (!foto.esMobiliario) {
        await pasarAUnaAsesora(
          `La clienta mandó una foto que no es de mobiliario${foto.descripcion ? ` (${foto.descripcion})` : ""}: la revisa una persona`,
        );
        return NextResponse.json({ ok: true, message: "V3: foto que no es de mobiliario, se aviso a una asesora" });
      }
      fotoParaElV3 = foto.descripcion || "una foto de mobiliario para salón";
    }

    const ESPERA_V3_MS = 10_000;
    const tanda = await appendConversationBuffer({
      conversationId: conversation.id,
      bufferedMessage: {
        content: textoParaElV3,
        type: messageType,
        createdAt: new Date().toISOString(),
      },
      responseDelayMs: ESPERA_V3_MS,
    });

    await sleep(ESPERA_V3_MS);

    const tandaCerrada = await finalizeConversationBuffer({
      conversationId: conversation.id,
      batchToken: tanda.token,
    });

    /*
      La asesora pudo TOMAR el chat durante la espera.

      El agente junta mensajes 10 segundos antes de contestar, y la pausa se miraba solo al
      empezar. Si una asesora entraba en esos 10 segundos, el agente le contestaba encima igual:
      le paso a Ingrid, que escribio a las 15:56:21 y el bot solto su respuesta a las 15:56:24
      (25-09-2026). Por eso se vuelve a mirar ACA, que es el ultimo momento antes de hablar.
    */
    const pausaDuranteLaEspera = await leerPausaParaElBot({
      conversationId: conversation.id,
      workspaceId: channel.workspaceId,
    });
    // Solo "libre" deja hablar: si no se pudo leer la pausa, el bot se calla.
    if (pausaDuranteLaEspera !== "libre") {
      console.log("[EVOLUTION] v3_pausado_durante_la_espera", { conversationId: conversation.id });
      return NextResponse.json({ ok: true, message: "V3: una persona tomo el chat mientras esperabamos" });
    }

    // Otro mensaje del cliente llego mientras esperabamos: esa peticion es la que contesta.
    if (!tandaCerrada) {
      console.log("[EVOLUTION] v3_tanda_cedida", { conversationId: conversation.id });
      return NextResponse.json({ ok: true, message: "V3: la tanda la contesta otro mensaje" });
    }

    /*
      Todo lo que escribio en la tanda, junto.

      Si mando "hola", "tienen camillas?" y "de que material", el motor tiene que ver las tres
      cosas: contestar solo la ultima seria ignorar lo que pregunto.
    */
    const textoDeLaTanda = tandaCerrada.currentBuffer.messages
      .map((mensaje) => (mensaje.content ?? "").trim())
      .filter(Boolean)
      .join("\n");

    /*
      El visto y el "escribiendo...", antes de responder.

      No es maquillaje: la documentacion de WAHA lo recomienda contra bloqueos, y un numero que
      contesta sin haber leido nada es de los patrones que WhatsApp castiga. `sendEvolutionPresence`
      ya hace las tres cosas en las lineas WAHA -marca leido, muestra escribiendo y devuelve la
      linea a desconectada- que es lo que evita que la asesora deje de recibir notificaciones.
    */
    await sendEvolutionPresence({
      instanceName: instancia,
      phoneNumber,
      presence: "composing",
      delay: 2000,
    }).catch(() => {});

    const ultimos = await prisma.message.findMany({
      where: { conversationId: conversation.id },
      orderBy: { createdAt: "desc" },
      take: 8,
      select: { content: true, direction: true, type: true, createdAt: true },
    });

    /*
      Lo que usan las herramientas del V3 y el redactor, en un solo lugar: mandar un texto, pedir
      una asesora (nota en el chat + WhatsApp a quien le toca) y el candado de no repetir.
    */
    const enviarTextoDelV3 = (texto: string) =>
      sendAndPersistEvolutionFlowStepResilient({
        step: { kind: "text", content: texto },
        workspaceId: channel.workspaceId,
        conversationId: conversation.id,
        channelId: channel.id,
        contactId: contact.id,
        agentId: channel.agentId ?? undefined,
        instanceName: instancia,
        phoneNumber,
      });
    const avisarAsesorDelV3 = async (motivo: string) => {
      await recordConversationActivity({
        workspaceId: channel.workspaceId,
        conversationId: conversation.id,
        channelId: channel.id,
        contactId: contact.id,
        kind: "note",
        text: `El agente pide un asesor: ${motivo}`,
      }).catch(() => {});
      await avisarAsesorPorWhatsApp({
        workspaceId: channel.workspaceId,
        conversationId: conversation.id,
        motivo,
        cliente: contact.name?.trim() || phoneNumber,
        telefonoDelCliente: phoneNumber,
      });
      // T-772 parte 2: con (a) prendido y el chat sin asesora, se reparte aunque el aviso no esté configurado.
      await asignarPorqueElAgentePide({
        conversationId: conversation.id,
        channelId: channel.id,
        workspaceId: channel.workspaceId,
      }).catch((error) => {
        registrarFalla("v3_asignar_fallo", {
          conversationId: conversation.id,
        }, error, "warn");
      });
    };
    // Pausar la IA en este chat: la accion `pausar_ia` del libro y el redactor cuando pasa a una asesora.
    const pausarIaDelV3 = async () => {
      await setConversationAutomationPaused({ conversationId: conversation.id, paused: true }).catch(() => {});
      // T-772 parte 2: la IA pausada también reparte el chat sin asesora, con (a) prendido.
      await asignarPorqueElAgentePide({
        conversationId: conversation.id,
        channelId: channel.id,
        workspaceId: channel.workspaceId,
      }).catch((error) => {
        registrarFalla("v3_asignar_fallo", {
          conversationId: conversation.id,
        }, error, "warn");
      });
    };
    /*
      El candado de "no repetir". La ventana es de un DIA, no de toda la conversacion: una charla que
      se retoma la semana siguiente no puede dejar al agente mudo.
    */
    const yaLoDijimosEnElChat = async (texto: string) => {
      const limpio = texto.trim();
      if (!limpio) {
        return false;
      }
      const veces = await prisma.message
        .count({
          where: {
            conversationId: conversation.id,
            direction: "OUTBOUND",
            content: limpio,
            createdAt: { gte: new Date(Date.now() - 24 * 60 * 60_000) },
          },
        })
        .catch(() => 0);
      return veces > 0;
    };

    const resultado = await atenderConAgenteV3({
      workspaceId: channel.workspaceId,
      conversationId: conversation.id,
      mensaje: textoDeLaTanda || textoParaElV3,
      foto: fotoParaElV3,
      /*
        A QUE mensaje le respondio, cuando uso "responder" de WhatsApp.

        Un "No" suelto no se puede contestar con sentido: puede ser "no quiero", "no tengo" o "no
        me llames". El caso que lo destapo fue justo ese -una clienta contesto "No" citando el
        mensaje donde le anunciabamos la llamada- y el agente no tenia como saberlo (25-09-2026).

        Va SEPARADO del mensaje a proposito: pegado, las palabras de nuestro propio texto citado
        entrarian al comparador de frases como si las hubiera dicho el cliente y dispararian
        reglas que nadie pidio. Solo lo ve la IA que reconoce intenciones.
      */
      citado: extractEvolutionQuotedText(payload) ?? undefined,
      historial: ultimos
        .filter((mensaje) => mensaje.type !== "SYSTEM" && mensaje.content?.trim())
        .reverse()
        .map((mensaje) => ({
          de: mensaje.direction === "INBOUND" ? ("cliente" as const) : ("negocio" as const),
          texto: (mensaje.content ?? "").slice(0, 300),
        })),
      /*
        Con tipo y hora, incluidas las fotos SIN texto (que el historial descarta): "¿que valor tiene
        asi?" justo despues de una foto de la clienta pregunta por la foto (caso del 08-10-2026).
      */
      recientes: ultimos
        .filter((mensaje) => mensaje.type !== "SYSTEM")
        .reverse()
        .map((mensaje) => ({
          de: mensaje.direction === "INBOUND" ? ("cliente" as const) : ("negocio" as const),
          tipo: mensaje.type,
          texto: mensaje.content,
          cuando: mensaje.createdAt,
        })),
      herramientas: {
        enviarPaso: (paso) =>
          sendAndPersistEvolutionFlowStepResilient({
            step: paso,
            workspaceId: channel.workspaceId,
            conversationId: conversation.id,
            channelId: channel.id,
            contactId: contact.id,
            // Sin agente V2 asignado, el mensaje se guarda sin agente: agentId es opcional y un
            // texto vacio romperia la relacion. La linea de pruebas no tiene agente a proposito.
            agentId: channel.agentId ?? undefined,
            instanceName: instancia,
            phoneNumber,
          }),
        avisarAsesor: avisarAsesorDelV3,
        // Issue #50: con «Datos antes de la asesora» prendido, tras la ciudad se pide el formulario.
        pedirDatosDeCotizacion: async () => (await leerConfigDeDatosAntes(channel.workspaceId)).activo,
        // Issue #65: la ciudad que dijo la clienta, con envío y total desde Gestión (nunca lanza).
        buscarEnvio: (ciudad, productoId) => buscarEnvioParaElV3(channel.workspaceId, ciudad, productoId),
        cambiarEtapa: async (etapa) => {
          await cambiarEtapaDesdeV3({
            workspaceId: channel.workspaceId,
            conversationId: conversation.id,
            channelId: channel.id,
            contactId: contact.id,
            etapa,
          }).catch(() => {});
        },
        pausarIa: pausarIaDelV3,
        // "Responder con IA" del libro: el redactor de la estrella, con la guia de la regla.
        responderConIa: async (guia) => {
          const resultado = await responderConElRedactor({
            workspaceId: channel.workspaceId,
            conversationId: conversation.id,
            guia,
            foto: fotoParaElV3,
            enviarTexto: enviarTextoDelV3,
            avisarAsesor: avisarAsesorDelV3,
            yaLoDijimos: yaLoDijimosEnElChat,
            pausarIa: pausarIaDelV3,
            // El motor avisa a la asesora y pausa DESPUÉS del respaldo.
            avisoDelMotor: true,
          });
          console.log("[EVOLUTION] v3_responder_con_ia", {
            conversationId: conversation.id,
            porque: resultado.porque,
            causa: resultado.causa,
          });
          return resultadoParaElMotor(resultado, "conIa");
        },
        // Ninguna regla aplica: tambien el redactor, en vez de dejar el mensaje sin respuesta.
        responderSinRegla: async ({ foto }) =>
          resultadoParaElMotor(
            await responderConElRedactor({
              workspaceId: channel.workspaceId,
              conversationId: conversation.id,
              foto,
              enviarTexto: enviarTextoDelV3,
              avisarAsesor: avisarAsesorDelV3,
              yaLoDijimos: yaLoDijimosEnElChat,
              pausarIa: pausarIaDelV3,
              // El motor avisa a la asesora y pausa DESPUÉS del respaldo.
              avisoDelMotor: true,
            }),
            "sinRegla",
          ),
        // La ficha del respaldo se busca solo entre los flujos de la línea de este chat.
        buscarFlujo: (titulo) =>
          buscarFlujoDeLaLinea({ workspaceId: channel.workspaceId, channelId: channel.id, titulo }),
        // Entro a un paso del embudo: los seguimientos de ese paso (dia 1, dia 3...), como hacia el V2.
        alEntrarAlPaso: async (productoId, paso) => {
          if (channel.purpose === "ADMIN") return;
          const { agendados } = await agendarSeguimientoDeEtapa({
            workspaceId: channel.workspaceId,
            contactId: contact.id,
            productId: productoId,
            stage: paso,
            channelId: channel.id,
            // Solo dia 1 en adelante: los de 15 min y 1 h ya los manda el libro del V3.
            desdeMinutos: 24 * 60,
          });
          console.log("[EVOLUTION] v3_seguimientos_del_paso", { conversationId: conversation.id, paso, agendados });
        },
        /*
          El candado de "no repetir". La ventana es de un DIA, no de toda la conversacion.

          Sin ventana, una charla que se retoma la semana siguiente dejaria al agente mudo: volver
          a preguntar "en que ciudad estas?" siete dias despues no es repetirse, es empezar de
          nuevo. Un dia cubre el caso real -dos mensajes seguidos, o la misma tarde- sin prohibir
          una frase para siempre.
        */
        yaLoDijimos: yaLoDijimosEnElChat,
        // Embudo F1: solo mide. Agenda el registro en segundo plano y vuelve al instante.
        registrarTraza: (traza, { atendido }) =>
          registrarTurnoV3({
            workspaceId: channel.workspaceId,
            conversationId: conversation.id,
            contactId: contact.id,
            channelId: channel.id,
            traza,
            atendido,
            mensajeCliente: textoDeLaTanda || textoParaElV3,
            tipoMensaje: messageType,
          }),
      },
    }).catch((error) => {
      registrarFalla("v3_error", {
        conversationId: conversation.id,
      }, error, "error");
      return null;
    });

    // La traza: que regla gano y por que. Es lo que permite responder "¿por que contesto eso?"
    // mirando el chat, en vez de leer la base media hora.
    console.log("[EVOLUTION] v3_decidio", {
      conversationId: conversation.id,
      atendido: resultado?.atendido ?? false,
      regla: resultado?.regla ?? null,
      porque: resultado?.porque ?? null,
    });

    if (resultado?.atendido) {
      await recordConversationActivity({
        workspaceId: channel.workspaceId,
        conversationId: conversation.id,
        channelId: channel.id,
        contactId: contact.id,
        kind: "note",
        text: `Agente V3: ${resultado.porque}`,
      }).catch(() => {});

      return NextResponse.json({
        ok: true,
        message: "Atendido por el agente V3",
        instanceName,
        event: eventName,
      });
    }
  }

      if (!fromMe && channel.agentId && !isCallEvent) {
    const workspaceAccess = await enforceWorkspacePlanAccess(channel.workspaceId);

    if (workspaceAccess.planState.blockClientArea) {
      return NextResponse.json({
        ok: true,
        message: "Inbound message logged but auto reply blocked by expired plan",
        instanceName,
        event: eventName,
      });
    }

    const agent = await prisma.agent.findUnique({
      where: { id: channel.agentId },
      select: {
        id: true,
        name: true,
        status: true,
        isActive: true,
        model: true,
        systemPrompt: true,
        welcomeMessage: true,
        fallbackMessage: true,
        trainingConfig: true,
        graph: true,
      },
    });

    if (!agent) {
      console.warn("[EVOLUTION] agent_not_found", {
        channelId: channel.id,
        agentId: channel.agentId,
      });
      return NextResponse.json({
        ok: true,
        message: "Inbound message logged but no matching agent was found",
        instanceName,
        event: eventName,
      });
    }

    const responseDelaySeconds =
      agent.trainingConfig &&
      typeof agent.trainingConfig === "object" &&
      !Array.isArray(agent.trainingConfig) &&
      typeof (agent.trainingConfig as { responseDelaySeconds?: unknown }).responseDelaySeconds === "number" &&
      Number.isFinite((agent.trainingConfig as { responseDelaySeconds?: number }).responseDelaySeconds)
        ? Math.max(
            0,
            Math.min(120, Math.round((agent.trainingConfig as { responseDelaySeconds?: number }).responseDelaySeconds ?? 10)),
          )
        : 10;
    const responseDelayMs = responseDelaySeconds * 1000;

    console.log("[EVOLUTION] agent_loaded", {
      agentId: channel.agentId,
      exists: true,
      status: agent?.status,
      isActive: agent?.isActive,
      hasWelcomeMessage: Boolean(agent?.welcomeMessage),
      hasFallbackMessage: Boolean(agent?.fallbackMessage),
      hasSystemPrompt: Boolean(agent?.systemPrompt),
      model: agent?.model ?? null,
      responseDelaySeconds,
    });

    const bufferNow = new Date();
    const bufferedMessage: AutoReplyBufferMessage = {
      content: (messageText ?? "").trim(),
      type: messageType,
      createdAt: bufferNow.toISOString(),
    };

    const bufferedState = await appendConversationBuffer({
      conversationId: conversation.id,
      bufferedMessage,
      responseDelayMs,
    });

    const batchToken = bufferedState.token;
    const batchStartedAt = new Date(bufferedState.startedAt);
    const batchDueAt = new Date(bufferedState.dueAt);

    if (responseDelayMs > 0) {
      await sleep(responseDelayMs);
    }

    const latestBatchState = await finalizeConversationBuffer({
      conversationId: conversation.id,
      batchToken,
    });

    if (!latestBatchState) {
      console.log("[EVOLUTION] reply_batch_skipped", {
        conversationId: conversation.id,
        agentId: agent.id,
        currentToken: batchToken,
        latestToken: null,
        dueAt: batchDueAt.toISOString(),
      });
      return;
    }

    const latestIncomingAudioTranscript =
      resolvedCurrentMediaUrl && messageType === "AUDIO"
        ? await transcribeAudioForAgent({
            audioUrl: resolvedCurrentMediaUrl,
            model: agent.model,
          })
        : null;

    if (resolvedCurrentMediaUrl && messageType === "AUDIO") {
      console.log("[EVOLUTION] audio_input", {
        conversationId: conversation.id,
        agentId: agent.id,
        messageType,
        mediaUrl: resolvedCurrentMediaUrl,
      });
    }

    if (latestIncomingAudioTranscript) {
      console.log("[EVOLUTION] audio_transcription", {
        conversationId: conversation.id,
        agentId: agent.id,
        messageType,
        transcript: latestIncomingAudioTranscript,
      });
    } else if (resolvedCurrentMediaUrl && messageType === "AUDIO") {
      console.log("[EVOLUTION] audio_transcription_missing", {
        conversationId: conversation.id,
        agentId: agent.id,
        messageType,
        mediaUrl: resolvedCurrentMediaUrl,
      });
    }

    // No analizar imagenes de stickers, ni cuando el agente esta apagado.
    const agentIsActive = Boolean(agent?.isActive && agent.status === "ACTIVE");
    const shouldAnalyzeImage = Boolean(
      resolvedCurrentMediaUrl && messageType === "IMAGE" && agentIsActive,
    );

    let latestIncomingImageAnalysis: string | null = null;
    latestIncomingImageAnalysis = shouldAnalyzeImage && resolvedCurrentMediaUrl
      ? await analyzeImageForAgent({
          workspaceId: channel.workspaceId,
          imageUrl: resolvedCurrentMediaUrl,
          model: agent.model,
        })
      : null;

    if (latestIncomingImageAnalysis) {
      console.log("[EVOLUTION] image_analysis", {
        conversationId: conversation.id,
        agentId: agent.id,
        messageType,
        analysis: latestIncomingImageAnalysis,
      });
    } else if (shouldAnalyzeImage) {
      console.log("[EVOLUTION] image_analysis_missing", {
        conversationId: conversation.id,
        agentId: agent.id,
        messageType,
      });
    }

    const batchedInboundMessages = latestBatchState.currentBuffer.messages;
    const batchedInboundText = buildAutoReplyBufferText(
      batchedInboundMessages,
      latestIncomingAudioTranscript,
      latestIncomingImageAnalysis,
    );

    const inboundTextForProcessing = (batchedInboundText.trim() || messageText?.trim() || latestIncomingAudioTranscript || "").trim();

    /*
      Lo que el cliente ESCRIBIO, sin la descripcion de la foto.

      Cuando llega una foto sin texto, la descripcion que arma la IA ocupa el lugar del mensaje.
      Para la IA esta bien -lee "muebles para pedicura" y entiende-, pero para los buscadores por
      palabras es veneno: son parrafos de adjetivos genericos -asiento, espaldar, vidrio, color
      negro- y en un catalogo donde TODO es mueble negro acolchado, siempre le pegan a algo.

      Caso real (3-sep-2026, 573161619022): mando la foto de una mesa de manicura y la descripcion
      saco 55 puntos contra "Combo Lavacabezas+Silla Neumatica" -umbral 18- por compartir
      "asiento", "espaldar", "vidrio" y "color negro". El producto quedo fijado y el agente le
      ofrecio un lavacabezas a una manicurista.

      Los buscadores por palabra usan esto; la IA sigue recibiendo la descripcion aparte.
    */
    const textoEscritoPorElCliente = (
      buildAutoReplyBufferText(batchedInboundMessages, latestIncomingAudioTranscript, null).trim() ||
      messageText?.trim() ||
      latestIncomingAudioTranscript ||
      ""
    )
      // Sin la foto, un mensaje de solo-imagen queda como "[IMAGEN]": un cartel nuestro, no algo
      // que el cliente haya dicho. Se saca para que no sume palabras al buscador.
      .replace(/\[(?:IMAGEN|AUDIO|DOCUMENTO)\]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const hasInboundContent = Boolean(inboundTextForProcessing || resolvedCurrentMediaUrl);

    if (process.env.NODE_ENV !== "production") {
      console.info("[EVOLUTION] inbound_batch_debug", {
        conversationId: conversation.id,
        batchToken,
        batchWindowStart: batchStartedAt.toISOString(),
        batchWindowEnd: batchDueAt.toISOString(),
        batchedInboundCount: batchedInboundMessages.length,
        batchedInboundText: batchedInboundText.trim(),
        inboundTextForProcessing,
        messageText: messageText?.trim() || "",
        latestIncomingAudioTranscript: latestIncomingAudioTranscript?.trim() || "",
        latestIncomingImageAnalysis: latestIncomingImageAnalysis?.trim() || "",
      });
    }

      let quickResponseFlow = channel.isActive && !conversationAutomationPaused && channel.evolutionInstanceName && inboundTextForProcessing
        ? await resolveEvolutionQuickResponseFlow({
            workspaceId: channel.workspaceId,
            channelId: channel.id,
            manualMessage: textoEscritoPorElCliente,
          })
        : null;

      if (
        channel.isActive &&
        !conversationAutomationPaused &&
        channel.evolutionInstanceName &&
        hasInboundContent &&
        (quickResponseFlow || (agent?.isActive && agent.status === "ACTIVE"))
      ) {
      const existingOutbound = await prisma.message.findFirst({
        where: {
          conversationId: conversation.id,
          direction: "OUTBOUND",
          // Las notas de timeline (auto-asignación, tags, etapas, etc.) se
          // guardan como OUTBOUND/SYSTEM y NO son respuestas reales del bot.
          // Si las contáramos, la bienvenida quedaría suprimida en toda
          // conversación nueva (siempre hay una nota de auto-asignación).
          type: { not: "SYSTEM" },
        },
        select: { id: true },
      });

        let replyText: string | null = null;

      const recentMessages = (await prisma.message.findMany({
        where: {
          conversationId: conversation.id,
        },
        orderBy: {
          createdAt: "desc",
        },
        take: 12,
        select: {
          direction: true,
          content: true,
          type: true,
          mediaUrl: true,
        },
      }))
        .reverse()
        .map((m) => ({
          direction: m.direction,
          content: m.content,
          type: m.type as "TEXT" | "IMAGE" | "AUDIO" | "VIDEO" | "STICKER" | "DOCUMENT" | "TEMPLATE" | "INTERACTIVE" | "SYSTEM" | undefined,
          mediaUrl: m.mediaUrl,
        }));
      const recentMessagesForModel =
        resolvedCurrentMediaUrl && recentMessages.length > 0
          ? recentMessages.map((message, index) =>
              index === recentMessages.length - 1 && (message.type === "IMAGE" || message.type === "STICKER")
                ? { ...message, mediaUrl: resolvedCurrentMediaUrl }
                : message,
            )
          : recentMessages;
      const executedFlowSlugs = await getConversationExecutedFlowSlugs({
        workspaceId: channel.workspaceId,
        conversationId: conversation.id,
      });
      const aiContextNotes = new Set<string>();
      const activeProductContextNote = buildActiveProductContextNote(
        (existingConversation?.activeProductContext as ActiveProductContext | null | undefined) ?? null,
      );
      if (activeProductContextNote) {
        aiContextNotes.add(activeProductContextNote);
      }

      const agentTraining = parseAgentTrainingConfig(agent.trainingConfig);

      const notifyHumanAction = resolveNotifyHumanAction({
        trainingConfig: agent.trainingConfig,
        agentName: agent.name,
        customerPhoneNumber: phoneNumber,
        customerName: contact.name,
        latestUserMessage: inboundTextForProcessing,
        history: recentMessagesForModel,
        commercialContext: conversation.commercialContext,
      });
      const notifyHumanPromise = notifyHumanAction && channel.evolutionInstanceName
        ? sendEvolutionTextMessageWithReconnect({
            instanceName: channel.evolutionInstanceName,
            phoneNumber: notifyHumanAction.destinationPhoneNumber,
            text: notifyHumanAction.message,
            delayMs: 0,
          }).catch((error) => {
            registrarFalla("human_notification_failed", {
              conversationId: conversation.id,
              agentId: agent.id,
              phoneNumber,
              destinationPhoneNumber: notifyHumanAction.destinationPhoneNumber,
            }, error, "warn");
            return null;
          })
        : null;
      const shouldHandoffToHuman = Boolean(notifyHumanAction);

      if (shouldHandoffToHuman) {
        await setConversationAutomationPaused({ conversationId: conversation.id, paused: true });
      }

      /*
        Cierre: el cliente entrego datos de compra.

        Hasta ahora esto solo mandaba un WhatsApp a la asesora y pausaba la IA; en el CRM el lead
        se quedaba donde estaba. Ahora ademas pasa a Caliente y queda anotado para preguntarle a
        la asesora, en el chat, si se cerro. La venta la sigue marcando una persona.

        Va en after() y con su propio try: es contabilidad interna y no puede demorar ni romper la
        respuesta al cliente.
      */
      // El canal administrativo no alimenta el CRM (mismo criterio que el puente de abajo).
      if (notifyHumanAction?.reason === "closing" && channel.purpose !== "ADMIN") {
        after(async () => {
          try {
            await marcarCierreDeCompra({
              workspaceId: channel.workspaceId,
              contactId: contact.id,
              conversationId: conversation.id,
              channelId: channel.id,
            });
          } catch (error) {
            registrarFalla("cierre_no_marcado", {
              conversationId: conversation.id,
            }, error, "warn");
          }
        });
      }

      if (quickResponseFlow && !quickResponseFlow.replyEveryMessageEnabled) {
      const quickFlowSlug = getFlowSlug(quickResponseFlow.scenarioTitle);
        if (executedFlowSlugs.has(quickFlowSlug)) {
          const note = buildFlowExecutionContextNote({
            flowTitle: quickResponseFlow.scenarioTitle,
            modeLabel: "flujo",
          });
          if (note) {
            aiContextNotes.add(note);
          }
          quickResponseFlow = null;
        }
      }

      if (quickResponseFlow?.flowId) {
        await createFollowsFromRulesForSource({
          workspaceId: channel.workspaceId,
          contactId: contact.id,
          sourceType: "FLOW",
          sourceId: quickResponseFlow.flowId,
          channelId: channel.id,
        });
      }

      const previousCommercialContext = parseCommercialConversationContext(conversation.commercialContext);
      const previousActiveProductContext = (existingConversation?.activeProductContext as ActiveProductContext | null | undefined) ?? null;

      // Motor IA-primero (HÍBRIDO): con aiDrivenFlows el motor SIGUE corriendo para lo
      // determinístico —activación por KEYWORD (chatbot, la pauta) y las CONDICIONES cableadas—,
      // pero adentro NO adivina catálogos con selectFlowByAI. Ese hueco (lo ambiguo) lo maneja la
      // IA con la tool enviar_flujo. NO se apaga el motor entero: eso rompía la pauta.
      const aiDrivenFlows = agentTraining?.aiDrivenFlows === true;
      const hardFlowResolution = shouldHandoffToHuman || quickResponseFlow
        ? null
        : await resolveAgentProductFlowReply({
            agentId: agent.id,
            workspaceId: channel.workspaceId,
            latestUserMessage: textoEscritoPorElCliente,
            history: recentMessagesForModel,
            includeOfficialApi: true,
            commercialContext: previousCommercialContext,
            activeProductContext: previousActiveProductContext,
            aiDrivenFlows,
            /*
              Se relee aca, no se reusa el de arriba.

              El de arriba se pide al empezar el turno, y cuando el cliente contesta rapido -dentro
              del mismo minuto- el turno anterior todavia no habia anotado el flujo que acababa de
              mandar. Resultado: la condicion lo mandaba de nuevo. Una consulta mas por mensaje es
              barata al lado de mandarle dos veces un PDF de 15 MB al cliente.
            */
            flujosYaEnviados: await getConversationExecutedFlowSlugs({
              workspaceId: channel.workspaceId,
              conversationId: conversation.id,
            }).catch(() => executedFlowSlugs),
          });
      let hardFlowReply = hardFlowResolution?.steps
        ? hardFlowResolution
        : null;

      /*
        Si el flujo de bienvenida tiene prendido "Responder final con IA", despues de los pasos
        habla la IA. Se anota aca porque abajo hay que dejarla correr: sin esto el flujo cierra el
        turno y el cierre que se configuro nunca sale.
      */
      let saludoConCierreDeIa = false;

      /*
        La bienvenida por flujo: se manda ACA, no se le pide a la IA.

        Cuando en el nodo Bienvenida se escribe "/nombre", ese flujo ES el saludo. Se intento
        primero como una regla del prompt y no sirvio: el Prompt principal del agente puede traer
        su propia frase de apertura ("usa exactamente esta frase... sin agregar nada mas antes ni
        despues") y esa orden le gana a la nuestra. El cliente terminaba recibiendo la frase suelta
        y el flujo nunca salia.

        Aca no hay nada que convencer: es el primer mensaje de la conversacion, hay flujo de
        bienvenida, se manda. Se reusa hardFlowReply a proposito -es el mismo carril por el que ya
        salen los flujos por palabra clave-, asi que abajo se envian los pasos, no se antepone
        saludo y no se llama a la IA este turno.

        No pisa nada: solo entra si NO hubo respuesta previa del bot en esta conversacion y si el
        motor no resolvio ya otro flujo para este mensaje.
      */
      if (!existingOutbound && !shouldHandoffToHuman && !quickResponseFlow) {
        const flujoDeBienvenida = agentTraining?.welcomeFlowId?.trim() || "";
        if (flujoDeBienvenida) {
          const saludo = await getFlowReply({
            workspaceId: channel.workspaceId,
            flowId: flujoDeBienvenida,
            includeOfficialApi: true,
          }).catch((error) => {
            registrarFalla("welcome_flow_failed", {
              conversationId: conversation.id,
              flowId: flujoDeBienvenida,
            }, error, "warn");
            return null;
          });
          if (saludo?.steps?.length) {
            // El titulo solo se busca aca -primer mensaje y con saludo configurado-, que es donde
            // hace falta para el evento de la linea de tiempo; no se paga en cada mensaje.
            const tituloDelSaludo = await getCreatedFlowItems({
              workspaceId: channel.workspaceId,
              includeOfficialApi: true,
            })
              .then((items) => items.find((item) => item.id === flujoDeBienvenida)?.title ?? null)
              .catch(() => null);
            /*
              Si el primer mensaje ya disparo otro flujo, el saludo va ADELANTE, no se pierde.

              Pasa siempre que el cliente arranca diciendo que busca: manda la foto de una poltrona
              y una Condicion resuelve el catalogo en el mismo turno. Antes esta parte pedia que NO
              hubiera otro flujo, asi que el catalogo salia y la bienvenida se saltaba: el negocio
              nunca se presentaba. Visto el 4-sep-2026 apenas se prendieron las Condicion sueltas.

              Se pegan los pasos en orden -primero saluda, despues responde- y se conserva el titulo
              del OTRO flujo: es el que importa para la linea de tiempo y para no reenviarlo despues.
              La bienvenida no necesita esa marca porque solo puede salir en el primer mensaje.
            */
            if (hardFlowReply?.steps) {
              hardFlowReply = {
                ...hardFlowReply,
                steps: [...saludo.steps, ...hardFlowReply.steps],
              };
              console.log("[EVOLUTION] welcome_flow_prepended", {
                conversationId: conversation.id,
                flowId: flujoDeBienvenida,
                pasosDelSaludo: saludo.steps.length,
                flujoDelTurno: hardFlowReply.flowTitle,
              });
            } else {
              hardFlowReply = {
                steps: saludo.steps,
                flowTitle: tituloDelSaludo,
                productName: null,
                flowId: flujoDeBienvenida,
                aiFollowUpEnabled: saludo.aiFollowUpEnabled,
                activeProductContext: null,
              };
              // El cierre con IA solo cuando el saludo es TODA la respuesta: si ademas salio un
              // catalogo, ese ya contesta y agregar un remate de la IA es hablar de mas.
              saludoConCierreDeIa = saludo.aiFollowUpEnabled;
              console.log("[EVOLUTION] welcome_flow_sent", {
                conversationId: conversation.id,
                flowId: flujoDeBienvenida,
                pasos: saludo.steps.length,
                cierreConIa: saludo.aiFollowUpEnabled,
              });
            }
          } else {
            // Sin pasos el flujo esta vacio o lo borraron: se avisa y se sigue con la IA, que es
            // mejor que dejar al cliente sin respuesta.
            console.warn("[EVOLUTION] welcome_flow_empty", {
              conversationId: conversation.id,
              flowId: flujoDeBienvenida,
            });
          }
        }
      }

      const previousCommercialStage = previousCommercialContext?.currentStage ?? null;
      const commercialStageResolution = classifyCommercialStage({
        latestUserMessage: inboundTextForProcessing,
        history: recentMessagesForModel,
        activeProductContext: hardFlowResolution?.activeProductContext ?? previousActiveProductContext,
        previousStage: previousCommercialStage,
        commercialContext: previousCommercialContext,
      });
      const commercialConversationContext = buildCommercialConversationContext({
        stage: commercialStageResolution,
        latestUserMessage: inboundTextForProcessing,
        history: recentMessagesForModel,
        activeProductContext: hardFlowResolution?.activeProductContext ?? previousActiveProductContext,
        previousContext: previousCommercialContext,
      });
      const conversationUpdateData: Prisma.ConversationUpdateInput = {
        commercialContext: commercialConversationContext as unknown as Prisma.InputJsonValue,
      };
      if (hardFlowResolution?.activeProductContext) {
        conversationUpdateData.activeProductContext = hardFlowResolution.activeProductContext as Prisma.InputJsonValue;
      }

      await prisma.conversation.update({
        where: { id: conversation.id },
        data: conversationUpdateData,
      });

      // Puente embudo del bot -> embudo del CRM. El bot ya venia clasificando la etapa comercial
      // y guardandola, pero nadie la llevaba a Contact.crmStage: lo unico que lo escribia era el
      // arrastre manual del kanban, y por eso el 92% de los leads quedaba en NUEVO aunque ya se
      // les hubiera mandado catalogo y precio. Con after() para no demorar la respuesta al
      // cliente; el helper solo avanza y nunca toca un lead ya cerrado por una persona.
      /**
       * Canal administrativo: el CRM no se toca.
       *
       * Un proveedor no es un lead. Sin esto, el numero de logistica movia etapas, entraba al
       * Kanban y contaba en cada metrica del negocio, que es exactamente lo que deforma el
       * embudo. El chat y la ficha se siguen viendo igual: lo unico que no pasa es que alimente
       * el CRM.
       */
      const canalAlimentaElCrm = channel.purpose !== "ADMIN";

      after(async () => {
        if (!canalAlimentaElCrm) {
          return;
        }
        await syncCrmStageFromCommercialStage({
          workspaceId: channel.workspaceId,
          contactId: contact.id,
          conversationId: conversation.id,
          channelId: channel.id,
          commercialContext: commercialConversationContext,
        }).catch(() => {});
      });

      // Anotar en que etapa del embudo quedo la conversacion. El motor ya la sabia (la etapa
      // comercial de arriba); lo que faltaba era dejarla escrita en la conversacion, con el
      // vocabulario de 5 etapas que ve el equipo. Sin esto no hay seguimiento por etapa ni
      // porcentaje real del embudo. Tambien en after(): el cliente no espera por esto.
      after(async () => {
        if (!canalAlimentaElCrm) {
          return;
        }
        const etapaDelEmbudo = await syncFunnelStageFromCommercialStage({
          conversationId: conversation.id,
          commercialContext: commercialConversationContext,
        }).catch(() => null);
        if (!etapaDelEmbudo?.changed) {
          return;
        }
        console.log("[EVOLUTION] funnel_stage_anotada", {
          conversationId: conversation.id,
          etapa: etapaDelEmbudo.stage,
        });

        // Entro a una etapa nueva: se agenda el "si no contesta" que alguien escribio para ESA
        // etapa de ESTE producto. Solo al cambiar, no en cada mensaje: si no, cada respuesta
        // reprogramaria el mismo aviso.
        const productoDelSeguimiento =
          hardFlowResolution?.activeProductContext?.productId ??
          previousActiveProductContext?.productId ??
          "";
        if (productoDelSeguimiento) {
          await agendarSeguimientoDeEtapa({
            workspaceId: channel.workspaceId,
            contactId: contact.id,
            productId: productoDelSeguimiento,
            stage: etapaDelEmbudo.stage,
            channelId: channel.id,
          }).catch(() => null);
        }
      });

      // Agente V2: al llegar el lead a una etapa nueva (con el producto activo),
      // agenda los nodos Seguimiento anclados a esa etapa. Reglas AGENT_NODE; el
      // helper deduplica (no re-agenda si ya hay un follow PENDING de esa regla).
      const stageFollowProductId =
        hardFlowResolution?.activeProductContext?.productId ??
        previousActiveProductContext?.productId ??
        "";
      const newCommercialStage = commercialConversationContext.currentStage;
      if (
        agent.graph &&
        stageFollowProductId &&
        newCommercialStage &&
        newCommercialStage !== previousCommercialStage
      ) {
        try {
          const stageFollowRuleIds = resolveAgentV2StageFollowRuleIds({
            graph: agent.graph,
            productId: stageFollowProductId,
            currentStage: newCommercialStage,
          });
          for (const ruleId of stageFollowRuleIds) {
            await scheduleFollowRuleForContact({
              workspaceId: channel.workspaceId,
              contactId: contact.id,
              ruleId,
              channelId: channel.id,
            });
          }
          if (stageFollowRuleIds.length) {
            console.log("[EVOLUTION] agent_v2_stage_follows", {
              conversationId: conversation.id,
              productId: stageFollowProductId,
              stage: newCommercialStage,
              scheduled: stageFollowRuleIds.length,
            });
          }
        } catch (error) {
          registrarFalla("agent_v2_stage_follows_error", {
            conversationId: conversation.id,
          }, error, "error");
        }
      }

      // Los modos default/ia enganchan en dos turnos: el contexto del producto
      // solo se inyecta cuando el producto ya estaba activo. En modo CHATBOT
      // (activacion por palabras clave) el envio es deterministico, asi que si
      // no hubo un flujo que enviar le damos el contexto a la IA desde el primer
      // turno para que responda sobre el producto y no solo con el saludo.
      const resolvedActiveProductContext = hardFlowResolution?.activeProductContext ?? null;
      const resolvedProductIsChatbot = /Activacion:\s*chatbot/i.test(
        resolvedActiveProductContext?.instructions ?? "",
      );
      if (
        resolvedActiveProductContext &&
        (previousActiveProductContext || (resolvedProductIsChatbot && !hardFlowReply))
      ) {
        const activeProductContextNote = buildActiveProductContextNote(resolvedActiveProductContext);
        if (activeProductContextNote) {
          aiContextNotes.add(activeProductContextNote);
        }
      }

      /**
       * El playbook de ventas del producto activo.
       *
       * Se lee AHORA, al responder, y no cuando se publica el agente. Esa es la diferencia entre
       * un guion y un sistema que aprende: una regla que se agrega hoy a las 3 de la tarde
       * —porque se perdio una venta a las 2— aplica en la conversacion de las 3 y un minuto, sin
       * republicar nada.
       *
       * Si falla la lectura no se corta la respuesta: el cliente esperando importa mas que el
       * playbook.
       */
      const productoDelPlaybook = resolvedActiveProductContext ?? previousActiveProductContext;
      if (productoDelPlaybook?.productId) {
        try {
          const playbook = await getProductPlaybook({
            workspaceId: channel.workspaceId,
            productId: productoDelPlaybook.productId,
          });
          const bloquePlaybook = buildProductPlaybookPrompt(
            playbook,
            productoDelPlaybook.productName || "este producto",
          );
          if (bloquePlaybook) {
            aiContextNotes.add(bloquePlaybook);
          }

        } catch (error) {
          registrarFalla("playbook_read_failed", {
            productId: productoDelPlaybook.productId,
          }, error, "warn");
        }
      }

      aiContextNotes.add(buildCommercialStagePromptSection(commercialStageResolution));
      aiContextNotes.add(buildCommercialConversationContextPromptSection(commercialConversationContext));

      const hasActiveProductContext = Boolean(hardFlowResolution?.activeProductContext);
      if (hardFlowReply) {
        const hardFlowSlug = getFlowSlug(hardFlowReply.flowTitle ?? "");
        if (executedFlowSlugs.has(hardFlowSlug)) {
          const note = buildFlowExecutionContextNote({
            flowTitle: hardFlowReply.flowTitle ?? "flujo",
            modeLabel: "flujo",
          });
          if (note) {
            aiContextNotes.add(note);
          }
          hardFlowReply = null;
        }
      }

      if (
        hardFlowResolution?.activeProductContext?.productId &&
        previousActiveProductContext?.productId !== hardFlowResolution.activeProductContext.productId
      ) {
        await createFollowsFromRulesForSource({
          workspaceId: channel.workspaceId,
          contactId: contact.id,
          sourceType: "PRODUCT",
          sourceId: hardFlowResolution.activeProductContext.productId,
          channelId: channel.id,
        });
      }

      if (hardFlowReply?.flowId) {
        await createFollowsFromRulesForSource({
          workspaceId: channel.workspaceId,
          contactId: contact.id,
          sourceType: "FLOW",
          sourceId: hardFlowReply.flowId,
          channelId: channel.id,
        });
      }

      const knowledgeBaseReply = hardFlowReply
        ? null
        : shouldHandoffToHuman
          ? null
          : shouldPrioritizeCommercialStageOverFaq(commercialStageResolution.currentStage)
            ? null
          : await resolveAgentKnowledgeBaseReply({
              agentId: agent.id,
              workspaceId: channel.workspaceId,
              conversationId: conversation.id,
              latestUserMessage: inboundTextForProcessing,
              history: recentMessagesForModel,
            });

      /**
       * Se saco el aviso automatico por "producto desconocido".
       *
       * Se disparaba con un matcher de palabras: "catalogo", "producto", "modelo", "referencia"
       * — que aparecen en cualquier conversacion de venta normal. Notificaba al asesor y cortaba
       * la charla con "un asesor te atendera en breve" sin que la IA mirara nada.
       *
       * Ahora eso lo decide la IA con la herramienta Notificar_asesor, guiada por la instruccion
       * que se escribe en el nodo "Notificar asesor" del diagrama. Un texto que se lee y se
       * corrige, en vez de una lista de palabras escondida en el codigo.
       */
      /*
        El embudo comercial solo se le pega al prompt si el agente VENDE.

        En cada turno el motor le agrega al prompt un bloque -"ETAPA COMERCIAL ACTUAL"- que le
        ordena detectar necesidad, presupuesto, plazo y uso del producto. Para un agente de ventas
        es exactamente lo que se quiere. Para el de Vacantes era una contraorden: su guion pide
        tres preguntas, una prueba y una decision, y el embudo le mandaba otra cosa en el MISMO
        mensaje. Ganaba el embudo -es mas concreto y llega al final del prompt- y termino
        preguntandole a una candidata que presupuesto tenia para comprar muebles.

        Se apaga desde el agente. Encendido por defecto: los que ya existen siguen igual.
      */


      let shouldComposeWelcome = true;

      if (shouldHandoffToHuman) {
        replyText = notifyHumanAction?.customerMessage ?? buildHandoffMessage();
        shouldComposeWelcome = false;
      } else if (quickResponseFlow) {
        replyText = null;
        shouldComposeWelcome = false;
      } else if (hardFlowReply && !saludoConCierreDeIa) {
        // steps executed directly in the flow engine block below
        replyText = null;
        shouldComposeWelcome = false;
      } else if (knowledgeBaseReply) {
        replyText = knowledgeBaseReply.text ?? null;
        shouldComposeWelcome = Boolean(replyText);
      } else {
        const latestConversationMatch = await getLatestConversationMatch({
          workspaceId: channel.workspaceId,
          conversationId: conversation.id,
        });
        const matchContextNote = latestConversationMatch ? buildConversationMatchContextNote(latestConversationMatch) : null;
        if (matchContextNote) {
          aiContextNotes.add(matchContextNote);
        }
        /*
          Cuando la IA habla DESPUES del saludo, tiene que saber que el saludo ya salio.

          Sin esta nota vuelve a presentarse -es el primer mensaje de la conversacion, no
          tiene con que darse cuenta- y el cliente recibe la bienvenida dos veces.
        */
        if (saludoConCierreDeIa && hardFlowReply) {
          aiContextNotes.add(
            `Al cliente ya se le envio la bienvenida completa${
              hardFlowReply.flowTitle ? ` (el flujo "${hardFlowReply.flowTitle}")` : ""
            }. NO vuelvas a saludar, NO te presentes y NO repitas ese contenido: escribi solo ` +
              `el mensaje que sigue para arrancar la conversacion.`,
          );
        }
        const aiLatestUserMessage = aiContextNotes.size > 0
          ? `${Array.from(aiContextNotes).join("\n")}\n\nMensaje del cliente: ${inboundTextForProcessing}`
          : inboundTextForProcessing;
        const aiLatestUserMessageWithImageContext =
          latestIncomingImageAnalysis
            ? `${aiLatestUserMessage}\n\nAnalisis visual de la imagen del cliente: ${latestIncomingImageAnalysis}`
            : aiLatestUserMessage;
        /*
          El prompt es el del agente y nada mas.
        
          Aca se le pegaba, en CADA turno, un bloque "ETAPA COMERCIAL ACTUAL" que le ordenaba detectar
          necesidad, presupuesto, plazo y uso del producto. Es la otra mitad del guion que el sistema
          escribia por su cuenta: el agente de Vacantes terminaba preguntandole a una candidata que
          presupuesto tenia para comprar muebles.
        
          La etapa comercial se sigue calculando -mueve la etapa del CRM, que si sirve-, pero ya no se
          le dicta al modelo. Lo que el agente hace lo decide su guion.
        */
        const effectiveSystemPrompt =
          agentTraining?.useCustomPrompt && agentTraining.customSystemPrompt?.trim()
            ? agentTraining.customSystemPrompt.trim()
            : agent.systemPrompt;
        const toolHandlers = {
          Notificar_asesor: async (args: Record<string, unknown>) => {
            const result = await sendNotificarAsesorNotification({
              trainingConfig: agent.trainingConfig,
              agentName: agent.name,
              customerPhoneNumber: phoneNumber,
              customerName: contact.name,
              latestUserMessage: inboundTextForProcessing,
              toolInput: args,
              sendMessage: async (destinationPhoneNumber, text) => {
                if (!channel.evolutionInstanceName) {
                  throw new Error("La instancia de Evolution no esta disponible");
                }

                return sendEvolutionTextMessageWithReconnect({
                  instanceName: channel.evolutionInstanceName,
                  phoneNumber: destinationPhoneNumber,
                  text,
                  delayMs: 0,
                });
              },
            });

            if (result.ok && agentTraining?.actions.notify.pauseConversationAfterNotify) {
              await setConversationAutomationPaused({ conversationId: conversation.id, paused: true });
            }

            return result;
          },
          consultar_productos: async (args: Record<string, unknown>) => {
            const result = await executeConsultarProductosTool({
              agentId: agent.id,
              toolInput: args,
            });

            return result ?? { found: false, matches: [], bestMatch: null, recommendation: "No hay coincidencias suficientes." };
          },
          consultar_flujos: async (args: Record<string, unknown>) => {
            const currentActiveProductContext =
              (hardFlowResolution?.activeProductContext ?? (existingConversation?.activeProductContext as ActiveProductContext | null | undefined) ?? null);
            const result = await executeConsultarFlujosTool({
              workspaceId: channel.workspaceId,
              includeOfficialApi: true,
              toolInput: args,
              allowedFlowIds: agentTraining?.knowledgeFlowIds?.length ? agentTraining.knowledgeFlowIds : undefined,
              enabledChildFlowIds: currentActiveProductContext?.followUpFlowId?.trim()
                ? [currentActiveProductContext.followUpFlowId.trim()]
                : undefined,
            });

            /**
             * Sin este log no hay forma de saber si la IA busco un flujo y no lo encontro, o si ni
             * siquiera lo intento. Para el cliente las dos terminan igual —"no pude enviar las
             * fotos"— pero se arreglan distinto: una es el filtro de flujos, la otra es el prompt.
             */
            console.log("[EVOLUTION] consultar_flujos", {
              conversationId: conversation.id,
              busqueda: typeof args?.query === "string" ? args.query : args,
              productoActivo: currentActiveProductContext?.productName ?? null,
              flujoDelProducto: currentActiveProductContext?.followUpFlowId ?? null,
              encontrados: result?.matches?.length ?? 0,
              titulos: (result?.matches ?? []).map((match) => match.title),
            });

            return result ?? { found: false, matches: [], bestMatch: null, recommendation: "No hay coincidencias suficientes." };
          },
          // Solo existe con aiDrivenFlows: la IA MANDA el flujo (catalogo/fotos/PDFs). Reusa la
          // misma maquina de ejecucion del motor (getFlowReply + sendAndPersist...), solo cambia
          // quien la dispara. Valida contra los flujos permitidos: la IA no puede mandar un id que
          // no corresponde.
          enviar_flujo: async (args: Record<string, unknown>) => {
            // Par del log de consultar_flujos: con los dos se ve la cadena completa —busco, encontro,
            // mando— o donde se corto.
            console.log("[EVOLUTION] enviar_flujo_pedido", {
              conversationId: conversation.id,
              args,
            });
            if (!channel.evolutionInstanceName) {
              return { enviados: [], error: "El canal no esta disponible para enviar." };
            }

            // Flujos permitidos + sus titulos, cargados aca (solo cuando la IA usa la tool).
            const flowItems = await getCreatedFlowItems({
              workspaceId: channel.workspaceId,
              includeOfficialApi: true,
            });
            const selectedIds = agentTraining?.knowledgeFlowIds?.length
              ? new Set(agentTraining.knowledgeFlowIds)
              : null; // null = todos permitidos (config V1)
            const allowedFlowIds = new Set(
              flowItems
                .filter((item) => !selectedIds || selectedIds.has(item.id))
                .map((item) => item.id),
            );
            const flowTitleById = new Map(flowItems.map((item) => [item.id, item.title] as const));

            // Candado de un-solo-producto (señal CONFIABLE: títulos de flujo). Con un producto
            // activo, la IA solo puede mandar SUS flujos (los que en su título/intención traen la
            // palabra distintiva del producto, p.ej. "camilla"); frena el catálogo de otro producto
            // (p.ej. manicura en una charla de camillas) y le pide confirmar. Fail-safe: si no hay
            // producto activo o no tiene palabra distintiva, no frena nada.
            const lockActiveProduct =
              hardFlowResolution?.activeProductContext ?? previousActiveProductContext ?? null;
            let productScopedFlowIds: Set<string> | null = null;
            let lockedProductName = "";
            if (lockActiveProduct?.productName) {
              lockedProductName = lockActiveProduct.productName;
              const productRows = await prisma.agentKnowledgeProduct.findMany({
                where: { agentId: agent.id },
                select: { product: { select: { name: true } } },
              });
              const otherProductNames = [
                ...new Set(
                  productRows
                    .map((row) => row.product?.name?.trim() || "")
                    .filter((name) => name && name !== lockActiveProduct.productName),
                ),
              ];
              productScopedFlowIds = resolveProductScopedFlowIds({
                activeProductName: lockActiveProduct.productName,
                otherProductNames,
                followUpFlowId: lockActiveProduct.followUpFlowId,
                flows: flowItems.map((item) => ({ id: item.id, title: item.title, intent: item.intent })),
              });
            }

            const resolution = await resolveEnviarFlujoTool({
              workspaceId: channel.workspaceId,
              includeOfficialApi: true,
              toolInput: args,
              allowedFlowIds,
              flowTitleById,
              productScopedFlowIds,
            });

            const otherProductBlocked = resolution.rejectedOtherProduct;
            if (otherProductBlocked.length > 0) {
              console.log("[EVOLUTION] enviar_flujo_bloqueo_otro_producto", {
                conversationId: conversation.id,
                agentId: agent.id,
                lockedProductName,
                bloqueados: otherProductBlocked.map((f) => f.title || f.flowId),
              });
            }

            // Enviar de verdad, paso por paso, con la maquina del motor.
            const enviados: string[] = [];
            for (const flow of resolution.toSend) {
              let allOk = true;
              for (const [stepIndex, step] of flow.steps.entries()) {
                if (stepIndex > 0) {
                  const isMediaStep = step.kind === "document" || step.kind === "image" || step.kind === "video" || step.kind === "audio";
                  await sleep(isMediaStep ? 3000 : 700);
                }
                const ok = await sendAndPersistEvolutionFlowStepResilient({
                  step,
                  workspaceId: channel.workspaceId,
                  conversationId: conversation.id,
                  channelId: channel.id,
                  contactId: contact.id,
                  agentId: agent.id,
                  instanceName: channel.evolutionInstanceName,
                  phoneNumber,
                });
                if (!ok) allOk = false;
              }
              if (allOk) enviados.push(flow.title || flow.flowId);
            }

            const notaOtroProducto =
              otherProductBlocked.length > 0
                ? ` NO envié ${otherProductBlocked
                    .map((f) => `"${f.title || f.flowId}"`)
                    .join(", ")}: es de OTRO producto distinto al que estamos viendo${
                    lockedProductName ? ` (${lockedProductName})` : ""
                  }. NO lo mandes. Si el cliente quiere ver ese otro producto, PREGÚNTALE primero para confirmar antes de cambiar; no cambies de producto por tu cuenta.`
                : "";
            const notaEnviados = enviados.length
              ? "Los flujos ya fueron ENVIADOS al cliente. No los describas de nuevo ni los reenvies; solo continua la conversacion (p.ej. pregunta cual le interesa si enviaste varios)."
              : otherProductBlocked.length > 0
                ? "No se envio ningun flujo."
                : "No se envio ningun flujo. Revisa los flow_id o continua sin enviar.";

            return {
              enviados,
              rechazados: resolution.rejected,
              // Le decimos a la IA que ya se enviaron, para que arme su texto (p.ej. preguntar cual)
              // sin volver a describir el catalogo ni reenviarlo.
              nota: `${notaEnviados}${notaOtroProducto}`,
            };
          },
        } satisfies Record<string, (args: Record<string, unknown>) => Promise<unknown>>;
        // Los toggles "Consultar productos/flujos" (Agente V2) deciden qué tools se
        // ofrecen. En V1/configs antiguas ambos flags son true => se ofrecen las tres.
        const agentTools = [
          NOTIFICAR_ASESOR_TOOL,
          ...(agentTraining?.enableProductLookup !== false ? [CONSULTAR_PRODUCTOS_TOOL] : []),
          ...(agentTraining?.enableFlowLookup !== false ? [CONSULTAR_FLUJOS_TOOL] : []),
          // enviar_flujo solo cuando la IA maneja los flujos Y el motor NO disparó un flujo este
          // turno (keyword/condición). Si el motor ya mandó el embudo, la IA no debe reenviar:
          // evita el doble envío.
          ...(aiDrivenFlows && !hardFlowReply ? [ENVIAR_FLUJO_TOOL] : []),
        ];
        replyText = await generateAgentReply({
          workspaceId: channel.workspaceId,
          model: agent.model,
          systemPrompt: effectiveSystemPrompt,
          fallbackMessage: agent.fallbackMessage,
          history: recentMessagesForModel,
          latestUserMessage: aiLatestUserMessageWithImageContext,
          tools: agentTools,
          toolHandlers,
        });

        if (shouldOverrideCommercialReply(replyText ?? "", commercialConversationContext)) {
          replyText = buildNegotiationAdvanceReply({
            latestUserMessage: inboundTextForProcessing,
            activeProductContext: (hardFlowResolution?.activeProductContext ?? (existingConversation?.activeProductContext as ActiveProductContext | null | undefined) ?? null),
          });
        }
      }

      // Con saludo por flujo no hay nada que anteponer: el flujo YA fue la bienvenida.
      if (shouldComposeWelcome && !saludoConCierreDeIa) {
        replyText = composeAgentWelcomeReply({
          welcomeMessage: agent.welcomeMessage,
          reply: replyText,
          // Usamos el historial saliente real como señal de primer contacto.
          // Eso evita volver a anteponer el saludo si la conversación ya tuvo una respuesta del bot.
          hasConversationHistory: Boolean(existingOutbound),
        });
      }

      // GUARDA ANTI-REPETICIÓN (determinística). La regla del prompt ("NUNCA repitas un mensaje ya
      // enviado") a veces no la respeta la IA: el bot manda la MISMA pregunta/mensaje otra vez y el
      // cliente se va con sensación de "bot roto" (visto en chats de camillas: repetía "¿qué
      // servicios ofreces?" sin avanzar). Si el texto que vamos a enviar es casi idéntico a uno que
      // el bot YA mandó hace poco, NO lo repetimos: escalamos a un asesor (regla no-negociable de
      // Alex: "no repitas, escala"). Solo en la ruta IA (no en handoff/flujo, que ya son deterministas).
      if (
        !shouldHandoffToHuman &&
        !quickResponseFlow &&
        !hardFlowReply &&
        replyText &&
        agentTraining?.actions.notify.enabled &&
        channel.evolutionInstanceName &&
        isDuplicateBotReply(replyText, recentMessages)
      ) {
        const escalation = await sendNotificarAsesorNotification({
          trainingConfig: agent.trainingConfig,
          agentName: agent.name,
          customerPhoneNumber: phoneNumber,
          customerName: contact.name,
          latestUserMessage: inboundTextForProcessing,
          toolInput: {
            motivo: "El bot se estaba repitiendo (iba a mandar el mismo mensaje otra vez) sin poder avanzar el embudo",
            prioridad: "alta",
            resumen_cliente: inboundTextForProcessing,
            ultimo_mensaje: inboundTextForProcessing,
          },
          sendMessage: async (destinationPhoneNumber, text) => {
            if (!channel.evolutionInstanceName) {
              throw new Error("La instancia de Evolution no esta disponible");
            }
            return sendEvolutionTextMessageWithReconnect({
              instanceName: channel.evolutionInstanceName,
              phoneNumber: destinationPhoneNumber,
              text,
              delayMs: 0,
            });
          },
        }).catch((error) => {
          registrarFalla("repeat_escalation_failed", {
            conversationId: conversation.id,
            agentId: agent.id,
            phoneNumber,
          }, error, "warn");
          return null;
        });

        if (escalation?.ok) {
          // En vez del repetido, le avisamos al cliente que un asesor lo atiende, y pausamos la IA.
          replyText = "👨🏻‍💻 Un asesor te atenderá en breve ⏰";
          await setConversationAutomationPaused({ conversationId: conversation.id, paused: true }).catch(() => {});
          console.log("[EVOLUTION] repeat_guard_escalated", {
            conversationId: conversation.id,
            agentId: agent.id,
          });
        }
      }

      console.log("[EVOLUTION] auto_reply_mode", {
        conversationId: conversation.id,
        agentId: agent.id,
        mode: shouldHandoffToHuman ? "handoff" : quickResponseFlow ? "quick_flow" : !existingOutbound ? "first_turn_ai" : "ai",
        hardFlow: shouldHandoffToHuman ? null : quickResponseFlow?.scenarioTitle ?? hardFlowReply?.flowTitle ?? null,
        usedFallback:
          replyText?.trim() === (agent.fallbackMessage?.trim() || "").trim(),
        historyCount: recentMessages.length,
      });

      const knowledgeImageReply = shouldHandoffToHuman ? null : knowledgeBaseReply?.image ?? null;
      const imageReply = knowledgeImageReply;
      const contactMatchTasks: Array<Promise<unknown>> = [];
      if (quickResponseFlow?.scenarioTitle) {
        contactMatchTasks.push(
          recordContactMatch({
            workspaceId: channel.workspaceId,
            contactId: contact.id,
            conversationId: conversation.id,
            matchType: "FLOW",
            sourceType: "QUICK_RESPONSE",
            targetName: quickResponseFlow.scenarioTitle,
            targetId: null,
          }),
        );
      }
      if (hardFlowReply?.flowTitle) {
        contactMatchTasks.push(
          recordContactMatch({
            workspaceId: channel.workspaceId,
            contactId: contact.id,
            conversationId: conversation.id,
            matchType: "FLOW",
            sourceType: "FLOW",
            targetName: hardFlowReply.flowTitle,
            targetId: null,
          }),
        );
      }
      if (hardFlowReply?.productName) {
        contactMatchTasks.push(
          recordContactMatch({
            workspaceId: channel.workspaceId,
            contactId: contact.id,
            conversationId: conversation.id,
            matchType: "PRODUCT",
            sourceType: "FLOW",
            targetName: hardFlowReply.productName,
            targetId: null,
          }),
        );
      }
      if (knowledgeBaseReply?.productName) {
        contactMatchTasks.push(
          recordContactMatch({
            workspaceId: channel.workspaceId,
            contactId: contact.id,
            conversationId: conversation.id,
            matchType: "PRODUCT",
            sourceType: "KNOWLEDGE",
            targetName: knowledgeBaseReply.productName,
            targetId: null,
          }),
        );
      }

      if (contactMatchTasks.length > 0) {
        await Promise.allSettled(contactMatchTasks);
      }


      // Flow engine: execute quick/hard flow steps in exact order.
      const orderedFlowSteps = shouldHandoffToHuman ? [] : quickResponseFlow?.reply.steps ?? hardFlowReply?.steps ?? [];
      const orderedFlowMode = quickResponseFlow ? "quick_flow" : "hard_flow";
      if (orderedFlowSteps.length > 0) {
        try {
          console.log("[EVOLUTION] auto_reply_sending", {
            conversationId: conversation.id,
            agentId: agent.id,
            phoneNumber,
            instanceName: channel.evolutionInstanceName,
            mode: orderedFlowMode,
            steps: orderedFlowSteps.map((s) => s.kind),
          });

          try {
            await sendEvolutionPresence({
              instanceName: channel.evolutionInstanceName,
              phoneNumber,
              presence: "composing",
              delay: responseDelayMs,
            });
          } catch {
            // presence is best-effort
          }

          // La bienvenida (solo en el primer contacto) se envía como SU PROPIO mensaje
          // ANTES del flujo. Antes se anteponía al primer paso de TEXTO del flujo, lo que
          // la dejaba al final y desordenada cuando el flujo manda media (PDF/foto) antes
          // del texto. Ahora cualquier flujo se entrega ordenado: bienvenida → pasos del
          // flujo en su orden exacto.
          if (!existingOutbound && agent.welcomeMessage?.trim()) {
            const welcomeText = agent.welcomeMessage.trim();
            const welcomeOutbound = await sendEvolutionTextMessageWithReconnect({
              instanceName: channel.evolutionInstanceName,
              phoneNumber,
              text: welcomeText,
              delayMs: 0,
            });
            await persistEvolutionMessage({
              data: {
                workspaceId: channel.workspaceId,
                conversationId: conversation.id,
                channelId: channel.id,
                contactId: contact.id,
                agentId: agent.id,
                externalId: welcomeOutbound.externalId,
                direction: "OUTBOUND",
                type: "TEXT",
                status: "SENT",
                content: welcomeText,
                sentAt: new Date(),
                rawPayload: welcomeOutbound.raw as never,
              },
            });
          }

          for (const [flowStepIndex, step] of orderedFlowSteps.entries()) {
            // Respiro entre pasos: mandar medios pesados seguidos (p.ej. PDFs de 7-15MB) tumba
            // la WS de evogo y los siguientes archivos no salen. Damos una pausa GRANDE antes de
            // cada medio (para que la conexión se estabilice tras la subida anterior) y una
            // corta entre textos.
            if (flowStepIndex > 0) {
              const isMediaStep =
                step.kind === "document" ||
                step.kind === "image" ||
                step.kind === "video" ||
                step.kind === "audio";
              await sleep(isMediaStep ? 3000 : 700);
            }
            await sendAndPersistEvolutionFlowStepResilient({
              step,
              workspaceId: channel.workspaceId,
              conversationId: conversation.id,
              channelId: channel.id,
              contactId: contact.id,
              agentId: agent.id,
              instanceName: channel.evolutionInstanceName,
              phoneNumber,
            });
          }

          /*
            El cierre con IA, DESPUES de los pasos del flujo.

            Va aca y no en el envio normal porque ese es un "else": si el flujo mando pasos, el
            texto de la IA no se enviaba nunca. Por eso "Responder final con IA" quedaba prendido
            en el flujo y no pasaba nada.

            Es un mensaje aparte, no pegado al ultimo paso: asi lo pidio Alex y ademas es lo que
            se ve bien cuando el flujo termina en un audio o una foto.
          */
          if (saludoConCierreDeIa && replyText?.trim()) {
            await sleep(700);
            const cierre = replyText.trim();
            const cierreOutbound = await sendEvolutionTextMessageWithReconnect({
              instanceName: channel.evolutionInstanceName,
              phoneNumber,
              text: cierre,
              delayMs: 0,
            });
            await persistEvolutionMessage({
              data: {
                workspaceId: channel.workspaceId,
                conversationId: conversation.id,
                channelId: channel.id,
                contactId: contact.id,
                agentId: agent.id,
                externalId: cierreOutbound.externalId,
                direction: "OUTBOUND",
                type: "TEXT",
                status: "SENT",
                content: cierre,
                sentAt: new Date(),
                rawPayload: cierreOutbound.raw as never,
              },
            });
          }

          if (notifyHumanPromise) await notifyHumanPromise;
          await prisma.conversation.update({
            where: { id: conversation.id },
            data: { lastMessageAt: new Date(), status: "OPEN" },
          });

          console.log("[EVOLUTION] auto_reply_sent", {
            conversationId: conversation.id,
            agentId: agent.id,
            phoneNumber,
            mode: orderedFlowMode,
            stepsCount: orderedFlowSteps.length,
          });
        } catch (error) {
          const errorMessage = error instanceof Error ? (error.stack || error.message) : JSON.stringify(error);
          if (errorMessage.toLowerCase().includes("connection closed")) {
            const recovery = await ensureEvolutionInstanceReady(channel.evolutionInstanceName);
            console.warn("[EVOLUTION] auto_reply_connection_closed", {
              conversationId: conversation.id,
              agentId: agent.id,
              instanceName: channel.evolutionInstanceName,
              recovered: recovery.recovered,
              state: recovery.state,
            });
          }
          registrarFalla("auto_reply_failed", {
            conversationId: conversation.id,
            agentId: agent.id,
            phone: phoneNumber,
            instance: channel.evolutionInstanceName,
          }, error, "error");
          await persistEvolutionMessage({
            data: {
              workspaceId: channel.workspaceId,
              conversationId: conversation.id,
              channelId: channel.id,
              contactId: contact.id,
              agentId: agent.id,
              direction: "OUTBOUND",
              type: "TEXT",
              status: "FAILED",
              content: orderedFlowSteps.find((s) => s.kind === "text")?.content ?? null,
              failedAt: new Date(),
            },
          });
        }
      } else if (replyText || knowledgeImageReply) {
        try {
          console.log("[EVOLUTION] auto_reply_sending", {
            conversationId: conversation.id,
            agentId: agent.id,
            phoneNumber,
            instanceName: channel.evolutionInstanceName,
            preview: replyText?.slice(0, 80) ?? "",
            withImage: Boolean(knowledgeImageReply),
          });

            try {
              await sendEvolutionPresence({
                instanceName: channel.evolutionInstanceName,
                phoneNumber,
                presence: "composing",
                delay: responseDelayMs,
              });
            } catch (presenceError) {
              registrarFalla("presence_failed", {
                conversationId: conversation.id,
                agentId: agent.id,
                phoneNumber,
                instanceName: channel.evolutionInstanceName,
              }, presenceError, "warn");
            }

            const sendText = async () => {
              if (!replyText || !channel.evolutionInstanceName) return;
              const outbound = await sendEvolutionTextMessageWithReconnect({
                instanceName: channel.evolutionInstanceName,
                phoneNumber,
                text: replyText,
                delayMs: 0,
              });
              await persistEvolutionMessage({
                data: {
                  workspaceId: channel.workspaceId,
                  conversationId: conversation.id,
                  channelId: channel.id,
                  contactId: contact.id,
                  agentId: agent.id,
                  externalId: outbound.externalId,
                  direction: "OUTBOUND",
                  type: "TEXT",
                  status: "SENT",
                  content: replyText,
                  sentAt: new Date(),
                  rawPayload: outbound.raw as never,
                },
              });
            };

            if (imageReply) {
              const imageOutbound = await sendEvolutionImageMessage({
                instanceName: channel.evolutionInstanceName,
                phoneNumber,
                imageUrl: imageReply.url,
                caption: imageReply.caption,
                delayMs: 0,
              });
              await persistEvolutionMessage({
                data: {
                  workspaceId: channel.workspaceId,
                  conversationId: conversation.id,
                  channelId: channel.id,
                  contactId: contact.id,
                  agentId: agent.id,
                  externalId: imageOutbound.externalId,
                  direction: "OUTBOUND",
                  type: "IMAGE",
                  status: "SENT",
                  content: imageReply.caption,
                  mediaUrl: imageReply.url,
                  sentAt: new Date(),
                  rawPayload: imageOutbound.raw as never,
                },
              });
              await sendText();
            } else {
              await sendText();
            }


            if (notifyHumanPromise) {
              await notifyHumanPromise;
            }

            await prisma.conversation.update({
              where: { id: conversation.id },
              data: {
                lastMessageAt: new Date(),
                status: "OPEN",
              },
            });

          console.log("[EVOLUTION] auto_reply_sent", {
            conversationId: conversation.id,
            agentId: agent.id,
            phoneNumber,
            sentText: Boolean(replyText),
            sentImage: Boolean(knowledgeImageReply),
          });
        } catch (error) {
          const errorMessage =
            error instanceof Error ? (error.stack || error.message) : JSON.stringify(error);

          if (errorMessage.toLowerCase().includes("connection closed")) {
            const recovery = await ensureEvolutionInstanceReady(channel.evolutionInstanceName);

            console.warn("[EVOLUTION] auto_reply_connection_closed", {
              conversationId: conversation.id,
              agentId: agent.id,
              instanceName: channel.evolutionInstanceName,
              recovered: recovery.recovered,
              state: recovery.state,
              hasQrCode: Boolean(recovery.qrCode),
              hasPairingCode: Boolean(recovery.pairingCode),
            });
          }

          registrarFalla("auto_reply_failed", {
            conversationId: conversation.id,
            agentId: agent.id,
            phone: phoneNumber,
            instance: channel.evolutionInstanceName,
          }, error, "error");

          await persistEvolutionMessage({
            data: {
              workspaceId: channel.workspaceId,
              conversationId: conversation.id,
              channelId: channel.id,
              contactId: contact.id,
              agentId: agent.id,
              direction: "OUTBOUND",
              type: knowledgeImageReply ? "IMAGE" : "TEXT",
              status: "FAILED",
              content: replyText || knowledgeImageReply?.caption || null,
              mediaUrl: knowledgeImageReply?.url ?? null,
              failedAt: new Date(),
            },
          });
        }
        } else {
        // noop: no reply generated
      }

      /*
        La escalera "si no contesta" del diagrama, agendada al primer contacto.

        Se dibujaba en el nodo Bienvenida -"5 minutos sin responder", "1 hora"...- y no hacia nada:
        el grafo se guardaba y el motor no lo miraba. Ahora cada escalon se agenda como un
        Seguimiento normal, asi que hereda todo lo que ya funciona: el envio del cron, el candado
        para que dos procesos no lo manden dos veces y, sobre todo, la CANCELACION -el webhook
        cancela lo pendiente en cuanto entra un mensaje del cliente-. Sin eso "si no contesta"
        seria "escribile igual".

        Solo en el primer contacto: la escalera cuelga de la Bienvenida, que es lo unico que pasa
        una vez por conversacion.
      */
      /*
        La escalera del FLUJO que acaba de salir.

        Mandar un catalogo es el momento en que mas gente se calla: si no contesta en una hora,
        insistir es la diferencia entre un lead perdido y una venta. Se agenda cada vez que sale ese
        flujo, no solo en el primer contacto -a diferencia de la del saludo, que cuelga de la
        Bienvenida y pasa una vez-.

        Si ya hay algo pendiente para este contacto no se agenda: dos escaleras vivas serian dos
        tandas de mensajes por el mismo silencio. Es el mismo candado del seguimiento por etapa.
      */
      const escaleraDelFlujo = hardFlowReply?.flowId
        ? agentTraining?.flowNoReplyFollowUps?.find((fila) => fila.flowId === hardFlowReply?.flowId)
        : undefined;
      if (escaleraDelFlujo?.followUps.length) {
        const flujoDeLaEscalera = escaleraDelFlujo;
        after(async () => {
          try {
            const pendiente = await prisma.follow.findFirst({
              where: { workspaceId: channel.workspaceId, contactId: contact.id, status: "PENDING" },
              select: { id: true },
            });
            if (pendiente) {
              return;
            }
            let agendados = 0;
            for (const [indice, escalon] of flujoDeLaEscalera.followUps.entries()) {
              const creado = await createFollow({
                workspaceId: channel.workspaceId,
                contactId: contact.id,
                name: `Sin responder al flujo ${indice + 1}`,
                channelId: channel.id,
                timeType: escalon.timeType,
                timeValue: escalon.timeValue,
                messageType: "TEXT",
                content: escalon.content,
                cancelOnActivity: true,
              });
              if (creado) {
                agendados += 1;
              }
            }
            console.log("[EVOLUTION] escalera_de_flujo_agendada", {
              conversationId: conversation.id,
              flowId: flujoDeLaEscalera.flowId,
              agendados,
            });
          } catch (error) {
            registrarFalla("escalera_de_flujo_fallo", {
              conversationId: conversation.id,
            }, error, "warn");
          }
        });
      }

      if (!existingOutbound && agentTraining?.noReplyFollowUps?.length) {
        after(async () => {
          try {
            let agendados = 0;
            for (const [indice, escalon] of agentTraining.noReplyFollowUps.entries()) {
              const creado = await createFollow({
                workspaceId: channel.workspaceId,
                contactId: contact.id,
                name: `Sin responder ${indice + 1}`,
                channelId: channel.id,
                timeType: escalon.timeType,
                timeValue: escalon.timeValue,
                messageType: "TEXT",
                content: escalon.content,
                cancelOnActivity: true,
              });
              if (creado) {
                agendados += 1;
              }
            }
            console.log("[EVOLUTION] escalera_sin_responder_agendada", {
              conversationId: conversation.id,
              contactId: contact.id,
              agendados,
            });
          } catch (error) {
            registrarFalla("escalera_sin_responder_fallo", {
              conversationId: conversation.id,
            }, error, "warn");
          }
        });
      }
    } else {
      // noop: auto-reply intentionally skipped
    }

    // Resumen IA del historial del cliente para el CRM (best-effort, no bloquea la respuesta).
    try {
      await summarizeContactHistory({
        workspaceId: channel.workspaceId,
        contactId: contact.id,
      });
    } catch (summaryError) {
      registrarFalla("contact_summary_failed", {
        conversationId: conversation.id,
        contactId: contact.id,
      }, summaryError, "error");
    }
  } else {
    // noop: channel without agent
  }

    } catch (error) {
      registrarFalla("post_response_processing_failed", {
        conversationId: conversation.id,
        contactId: contact.id,
        phoneNumber,
      }, error, "error");
    }
  });

  // Si el dueño le responde al Coordinador por la línea Admin, la respuesta llega a la tarjeta. Sin esperar y sin frenar el webhook.
  void respuestaDelDuenoPorWhatsapp({
    workspaceId: channel.workspaceId,
    tipoDeLinea: channel.purpose,
    instancia: instanceName,
    entrante: direction === "INBOUND" && !messageWasEdited && !messageWasDeleted && !isCallEvent,
    telefono: phoneNumber,
    texto: messageText,
    citado: extractEvolutionQuotedText(payload),
  }).catch((error) => console.warn("[EVOLUTION] respuesta del dueño por WhatsApp falló", error instanceof Error ? error.message : error));

  return response;
}

export async function GET() {
  return NextResponse.json({
    ok: true,
    message: "Evolution webhook endpoint is ready",
  });
}



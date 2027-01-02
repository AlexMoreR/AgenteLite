import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import {
  sendEvolutionAudioMessage,
  sendEvolutionDocumentMessage,
  sendEvolutionImageMessage,
  sendEvolutionTextMessageWithReconnect,
  sendEvolutionVideoMessage,
} from "@/lib/evolution";
import { prisma } from "@/lib/prisma";
import { esAutomaticoPendiente, estaResuelto } from "@/lib/chat-resuelto";
import { esChatDeLaAsesoraDelContacto } from "@/lib/chat-de-la-asesora";
import { revisarFrenoDeAutomatico } from "@/lib/freno-de-automaticos";
import { getCreatedFlowItems } from "@/features/flows/services/getCreatedFlowItems";
import { getFlowReply, type FlowStep } from "@/lib/agent-product-flow";
import { registrarSeguimientoEnviado } from "@/features/embudo/servicios/eventos";
import { parseAgentTrainingConfig } from "@/lib/agent-training";
import {
  clasificarFollow,
  decidirTextoVigente,
  dentroDelHorario,
  firmaDeAccion,
  reprogramarFueraDeHorario,
  firmasDe,
  MOTIVOS_QUE_REPROGRAMAN,
  type ClaseDeFollow,
  type MotivoAntiBloqueo,
} from "@/lib/anti-bloqueo/reglas";
import {
  anotarFrenado,
  leerConfigAntiBloqueo,
  marcarEnvioAutomatico,
  revisarAntiBloqueo,
} from "@/lib/anti-bloqueo/servicio";
import { PREFIJO_FOLLOW_INTELIGENTE, revisarConvivencia } from "@/features/seguimiento-inteligente/servicios/convivencia";
import { PREFIJO_FOLLOW_TRAS_ASESORA } from "@/features/seguimiento-inteligente/dominio/tras-asesora";
import { tipoDeSeguimiento, type TipoDeSeguimiento } from "@/features/seguimientos/dominio/apagado";
import { esFollowDelAgente } from "@/features/agente-de-seguimiento/dominio/escalera";
import { conTextoNuevo } from "@/features/seguimientos/dominio/seguimientos-del-cliente";
import { anotarSeguimientosApagados, revisarApagadoDelChat } from "@/features/seguimientos/services/apagado";
import { seguimientoDelV2EnPausa } from "@/features/seguimientos/services/motores-viejos";
import { agenteDeSeguimientoActivo } from "@/features/agente-de-seguimiento/servicios/candidatos";
import { revisarDiaSiguienteAlEnviar } from "@/features/seguimiento-inteligente/servicios/dia-siguiente-al-enviar";
import { revisarAntesDeEnviar, revisarPuertaDelAgente } from "@/features/seguimientos/dominio/seguimiento-que-escucha";
import { pideLaCiudad } from "@/features/seguimientos/dominio/fotos-y-ciudad";
import { leerHechosDelChat } from "@/features/seguimientos/services/hechos-del-chat";
import { revisarTextosAlEnviar } from "@/features/seguimientos/services/revisor-al-enviar";
import {
  marcaDelSeguimiento,
  MOTIVO_PROMESA_DE_ENVIO,
  redactarSeguimientoQueEscucha,
  type MotivoDelRedactor,
  type SeguimientoRedactado,
} from "@/features/seguimientos/services/seguimiento-que-escucha";
import { resolverSinRespuesta, sinRepetirElCombo } from "@/features/seguimientos/services/sin-respuesta-a-la-bienvenida";

export type FollowSourceType = "FLOW" | "PRODUCT" | "TAG" | "CRM_STAGE" | "MANUAL" | "AGENT_NODE";
export type FollowTimeType = "MINUTES" | "HOURS" | "DAYS";
export type FollowMessageType = "TEXT" | "AUDIO" | "IMAGE" | "VIDEO" | "DOC";
export type FollowStatus = "PENDING" | "EXECUTED" | "CANCELLED";
export type FollowProvider = "EVOLUTION";
export type FollowActionStatus = "PENDING" | "EXECUTED" | "FAILED" | "CANCELLED";

export type FollowActionInput = {
  order?: number;
  messageType: FollowMessageType;
  content?: string | null;
  mediaUrl?: string | null;
  /** Mandar un FLUJO entero en vez del mensaje (ver enviarFlujoDelSeguimiento). */
  flowId?: string | null;
};

export type FollowActionRecord = {
  order: number;
  messageType: FollowMessageType;
  content: string | null;
  mediaUrl: string | null;
  /**
   * Si viene, la accion manda ese flujo (sus textos, fotos y videos en orden) y `content` es solo
   * la etiqueta que se ve en las listas. El flujo se arma al ENVIAR, no al agendar: si alguien lo
   * edita mientras el seguimiento espera, sale la version nueva.
   */
  flowId?: string | null;
  status: FollowActionStatus;
  executedAt: string | null;
  executionError: string | null;
  lockedAt: string | null;
  lockedBy: string | null;
};

export type FollowRuleInput = {
  workspaceId: string;
  channelId?: string | null;
  name: string;
  sourceType: FollowSourceType;
  sourceId?: string | null;
  timeType: FollowTimeType;
  timeValue: number;
  messageType: FollowMessageType;
  content?: string | null;
  mediaUrl?: string | null;
  actions?: FollowActionInput[];
  cancelOnActivity?: boolean;
  isActive?: boolean;
};

export type FollowInput = {
  workspaceId: string;
  contactId: string;
  name?: string | null;
  followRuleId?: string | null;
  channelId?: string | null;
  timeType: FollowTimeType;
  timeValue: number;
  messageType: FollowMessageType;
  content?: string | null;
  mediaUrl?: string | null;
  actions?: FollowActionInput[];
  executeAt?: Date | string | null;
  cancelOnActivity?: boolean;
};

type RawFollowRuleRow = {
  id: string;
  workspaceId: string;
  channelId: string | null;
  name: string;
  sourceType: FollowSourceType;
  sourceId: string | null;
  timeType: FollowTimeType;
  timeValue: number;
  messageType: FollowMessageType;
  content: string | null;
  mediaUrl: string | null;
  actions: Prisma.JsonValue | null;
  cancelOnActivity: boolean;
  provider: FollowProvider;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  channel__id: string | null;
  channel__name: string | null;
  channel__provider: string | null;
  channel__status: string | null;
  channel__evolutionInstanceName: string | null;
  followCount: number | string | bigint;
};

type ClaimedFollowRow = {
  id: string;
  workspaceId: string;
  contactId: string;
  name: string | null;
  followRuleId: string | null;
  channelId: string | null;
  timeType: FollowTimeType;
  timeValue: number;
  executeAt: Date;
  messageType: FollowMessageType;
  content: string | null;
  mediaUrl: string | null;
  actions: Prisma.JsonValue | null;
  status: FollowStatus;
  provider: FollowProvider;
  cancelOnActivity: boolean;
  executionError: string | null;
  executedAt: Date | null;
  cancelledAt: Date | null;
  lockedAt: Date | null;
  lockedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
};

type RawFollowRow = ClaimedFollowRow & {
  followRule__id: string | null;
  followRule__name: string | null;
  followRule__sourceType: FollowSourceType | null;
  followRule__sourceId: string | null;
  channel__id: string | null;
  channel__name: string | null;
  channel__provider: string | null;
  channel__status: string | null;
  channel__evolutionInstanceName: string | null;
};

function normalizeText(value: string | null | undefined) {
  return value?.trim() || "";
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function normalizeFollowActionStatus(value: unknown): FollowActionStatus {
  if (value === "EXECUTED" || value === "FAILED" || value === "CANCELLED") {
    return value;
  }

  return "PENDING";
}

function normalizeFollowActionRecord(
  value: Record<string, unknown>,
  fallbackOrder: number,
): FollowActionRecord {
  return {
    order: Number.isFinite(Number(value.order)) ? Math.max(1, Math.round(Number(value.order))) : fallbackOrder,
    messageType:
      value.messageType === "AUDIO" ||
      value.messageType === "IMAGE" ||
      value.messageType === "VIDEO" ||
      value.messageType === "DOC"
        ? value.messageType
        : "TEXT",
    content: normalizeText(typeof value.content === "string" ? value.content : null) || null,
    mediaUrl: normalizeText(typeof value.mediaUrl === "string" ? value.mediaUrl : null) || null,
    flowId: normalizeText(typeof value.flowId === "string" ? value.flowId : null) || null,
    status: normalizeFollowActionStatus(value.status),
    executedAt: typeof value.executedAt === "string" ? value.executedAt : null,
    executionError: normalizeText(typeof value.executionError === "string" ? value.executionError : null) || null,
    lockedAt: typeof value.lockedAt === "string" ? value.lockedAt : null,
    lockedBy: normalizeText(typeof value.lockedBy === "string" ? value.lockedBy : null) || null,
  };
}

function buildLegacyFollowAction(input: {
  messageType: FollowMessageType;
  content?: string | null;
  mediaUrl?: string | null;
  flowId?: string | null;
  order?: number;
}): FollowActionRecord {
  return {
    order: Math.max(1, Math.round(input.order ?? 1)),
    messageType: input.messageType,
    content: normalizeText(input.content) || null,
    mediaUrl: normalizeText(input.mediaUrl) || null,
    flowId: normalizeText(input.flowId) || null,
    status: "PENDING",
    executedAt: null,
    executionError: null,
    lockedAt: null,
    lockedBy: null,
  };
}

function buildPersistedFollowActions(input: {
  actions?: FollowActionInput[] | null;
  messageType: FollowMessageType;
  content?: string | null;
  mediaUrl?: string | null;
}): FollowActionRecord[] {
  const normalizedActions =
    input.actions?.length
      ? input.actions
          .map((action, index) =>
            buildLegacyFollowAction({
              messageType: action.messageType,
              content: action.content ?? null,
              mediaUrl: action.mediaUrl ?? null,
              flowId: action.flowId ?? null,
              order: action.order ?? index + 1,
            }),
          )
      : [buildLegacyFollowAction(input)];

  return normalizedActions.map((action, index) => ({
    ...action,
    order: Math.max(1, action.order || index + 1),
  }));
}

function parseStoredFollowActions(value: Prisma.JsonValue | null | undefined): FollowActionRecord[] {
  if (!value) {
    return [];
  }

  const items = Array.isArray(value)
    ? value
    : isPlainRecord(value) && Array.isArray(value.actions)
      ? value.actions
      : [];

  const records = items.reduce<Record<string, unknown>[]>((acc, item) => {
    if (isPlainRecord(item)) {
      acc.push(item);
    }

    return acc;
  }, []);

  return records
    .map((item, index) => normalizeFollowActionRecord(item, index + 1))
    .sort((left, right) => left.order - right.order);
}

function buildExecutionErrorSummary(errors: Array<{ order: number; message: string }>) {
  if (!errors.length) {
    return null;
  }

  return errors
    .map((item) => `Acción ${item.order}: ${item.message}`)
    .join(" | ");
}

function buildCancelledFollowActions(input: {
  actions: Prisma.JsonValue | null | undefined;
  messageType: FollowMessageType;
  content: string | null;
  mediaUrl: string | null;
  reason: string;
}) {
  const existingActions = parseStoredFollowActions(input.actions);
  if (existingActions.length) {
    return existingActions.map((action) => ({
      ...action,
      status: action.status === "EXECUTED" ? action.status : "CANCELLED",
      executionError:
        action.status === "EXECUTED" ? action.executionError : input.reason,
      lockedAt: null,
      lockedBy: null,
    }));
  }

  return [
    {
      ...buildLegacyFollowAction({
        messageType: input.messageType,
        content: input.content,
        mediaUrl: input.mediaUrl,
      }),
      status: "CANCELLED" as const,
      executionError: input.reason,
    },
  ];
}

let followNameColumnExistsPromise: Promise<boolean> | null = null;

async function hasFollowNameColumn() {
  if (!followNameColumnExistsPromise) {
    followNameColumnExistsPromise = prisma.$queryRaw<Array<{ exists: boolean }>>(Prisma.sql`
      SELECT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'Follow'
          AND column_name = 'name'
      ) AS "exists"
    `).then((rows) => Boolean(rows[0]?.exists));
  }

  return followNameColumnExistsPromise;
}

const followActionsColumnExistsPromises = new Map<string, Promise<boolean>>();

async function hasFollowActionsColumn(tableName: "FollowRule" | "Follow") {
  if (!followActionsColumnExistsPromises.has(tableName)) {
    followActionsColumnExistsPromises.set(
      tableName,
      prisma.$queryRaw<Array<{ exists: boolean }>>(Prisma.sql`
        SELECT EXISTS (
          SELECT 1
          FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = ${tableName}
            AND column_name = 'actions'
        ) AS "exists"
      `).then((rows) => Boolean(rows[0]?.exists)),
    );
  }

  return followActionsColumnExistsPromises.get(tableName)!;
}

function normalizePositiveInt(value: number) {
  if (!Number.isFinite(value)) {
    return 1;
  }

  return Math.max(1, Math.round(value));
}

function resolveExecuteAt(timeType: FollowTimeType, timeValue: number, baseDate = new Date()) {
  const safeValue = normalizePositiveInt(timeValue);
  const next = new Date(baseDate);

  if (timeType === "HOURS") {
    next.setHours(next.getHours() + safeValue);
    return next;
  }

  if (timeType === "DAYS") {
    next.setDate(next.getDate() + safeValue);
    return next;
  }

  next.setMinutes(next.getMinutes() + safeValue);
  return next;
}

function normalizePhoneNumber(value: string) {
  return value.replace(/[^\d]/g, "");
}

function toCount(value: number | string | bigint) {
  if (typeof value === "number") return value;
  if (typeof value === "bigint") return Number(value);
  return Number.parseInt(value, 10) || 0;
}

function mapChannelRow(channel: {
  id: string | null;
  name: string | null;
  provider: string | null;
  status: string | null;
  evolutionInstanceName: string | null;
} | null | undefined) {
  if (!channel?.id) {
    return null;
  }

  return {
    id: channel.id,
    name: channel.name || "",
    provider: channel.provider || "EVOLUTION",
    status: channel.status || "DISCONNECTED",
    evolutionInstanceName: channel.evolutionInstanceName,
  };
}

function mapFollowRuleRow(row: RawFollowRuleRow) {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    channelId: row.channelId,
    name: row.name,
    sourceType: row.sourceType,
    sourceId: row.sourceId,
    timeType: row.timeType,
    timeValue: row.timeValue,
    messageType: row.messageType,
    content: row.content,
    mediaUrl: row.mediaUrl,
    actions: parseStoredFollowActions(row.actions),
    cancelOnActivity: row.cancelOnActivity,
    provider: row.provider,
    isActive: row.isActive,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    channel: mapChannelRow({
      id: row.channel__id,
      name: row.channel__name,
      provider: row.channel__provider,
      status: row.channel__status,
      evolutionInstanceName: row.channel__evolutionInstanceName,
    }),
    _count: {
      follows: toCount(row.followCount),
    },
  };
}

function mapFollowRow(row: RawFollowRow) {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    contactId: row.contactId,
    name: row.name,
    followRuleId: row.followRuleId,
    channelId: row.channelId,
    timeType: row.timeType,
    timeValue: row.timeValue,
    executeAt: row.executeAt,
    messageType: row.messageType,
    content: row.content,
    mediaUrl: row.mediaUrl,
    actions: parseStoredFollowActions(row.actions),
    status: row.status,
    provider: row.provider,
    cancelOnActivity: row.cancelOnActivity,
    executionError: row.executionError,
    executedAt: row.executedAt,
    cancelledAt: row.cancelledAt,
    createdAt: row.createdAt,
    followRule: row.followRule__id
      ? {
          id: row.followRule__id,
          name: row.followRule__name || "",
          sourceType: row.followRule__sourceType || "MANUAL",
          sourceId: row.followRule__sourceId,
        }
      : null,
    channel: mapChannelRow({
      id: row.channel__id,
      name: row.channel__name,
      provider: row.channel__provider,
      status: row.channel__status,
      evolutionInstanceName: row.channel__evolutionInstanceName,
    }),
  };
}

async function resolveDefaultEvolutionChannel(workspaceId: string, preferredChannelId?: string | null) {
  const normalizedPreferredChannelId = normalizeText(preferredChannelId);

  if (normalizedPreferredChannelId) {
    const preferred = await prisma.whatsAppChannel.findFirst({
      where: {
        id: normalizedPreferredChannelId,
        workspaceId,
        provider: "EVOLUTION",
      },
      select: {
        id: true,
        name: true,
        provider: true,
        agentId: true,
        evolutionInstanceName: true,
        phoneNumber: true,
        isActive: true,
        status: true,
      },
    });

    if (preferred?.evolutionInstanceName?.trim()) {
      return preferred;
    }
  }

  const activeChannel = await prisma.whatsAppChannel.findFirst({
    where: {
      workspaceId,
      provider: "EVOLUTION",
      isActive: true,
      evolutionInstanceName: {
        not: null,
      },
    },
    orderBy: [
      { status: "desc" },
      { updatedAt: "desc" },
      { createdAt: "desc" },
    ],
    select: {
      id: true,
      name: true,
      provider: true,
      agentId: true,
      evolutionInstanceName: true,
      phoneNumber: true,
      isActive: true,
      status: true,
    },
  });

  return activeChannel ?? null;
}

function mapCreateFollowRuleData(input: FollowRuleInput) {
  const now = new Date();
  const actions = buildPersistedFollowActions(input);
  return {
    id: randomUUID(),
    workspaceId: input.workspaceId,
    channelId: normalizeText(input.channelId) || null,
    name: normalizeText(input.name),
    sourceType: input.sourceType,
    sourceId: normalizeText(input.sourceId) || null,
    timeType: input.timeType,
    timeValue: normalizePositiveInt(input.timeValue),
    messageType: input.messageType,
    content: normalizeText(input.content) || null,
    mediaUrl: normalizeText(input.mediaUrl) || null,
    actions,
    cancelOnActivity: input.cancelOnActivity ?? true,
    provider: "EVOLUTION" as const,
    isActive: input.isActive ?? true,
    createdAt: now,
    updatedAt: now,
  };
}

function mapCreateFollowData(input: FollowInput & { executeAt: Date; channelId: string | null }) {
  const now = new Date();
  const actions = buildPersistedFollowActions(input);
  return {
    id: randomUUID(),
    workspaceId: input.workspaceId,
    contactId: input.contactId,
    name: normalizeText((input as FollowInput & { name?: string | null }).name) || null,
    followRuleId: normalizeText(input.followRuleId) || null,
    channelId: normalizeText(input.channelId) || null,
    timeType: input.timeType,
    timeValue: normalizePositiveInt(input.timeValue),
    executeAt: input.executeAt,
    messageType: input.messageType,
    content: normalizeText(input.content) || null,
    mediaUrl: normalizeText(input.mediaUrl) || null,
    actions,
    status: "PENDING" as const,
    provider: "EVOLUTION" as const,
    cancelOnActivity: input.cancelOnActivity ?? true,
    executionError: null,
    executedAt: null,
    cancelledAt: null,
    lockedAt: null,
    lockedBy: null,
    createdAt: now,
    updatedAt: now,
  };
}

function buildExecutionErrorMessage(error: unknown) {
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim();
  }

  return "No se pudo ejecutar el seguimiento";
}

function buildMediaFileName(mediaUrl: string, fallback: string) {
  try {
    const pathname = new URL(mediaUrl).pathname;
    return pathname.split("/").pop()?.trim() || fallback;
  } catch {
    return fallback;
  }
}

type FollowSendResult = {
  channel: { id: string; agentId: string | null; evolutionInstanceName: string };
  externalId: string | null;
  raw: unknown;
};

async function sendFollowMessage(input: {
  workspaceId: string;
  contactId: string;
  channelId?: string | null;
  messageType: FollowMessageType;
  content: string | null;
  mediaUrl: string | null;
}): Promise<FollowSendResult> {
  const contact = await prisma.contact.findFirst({
    where: {
      id: input.contactId,
      workspaceId: input.workspaceId,
    },
    select: {
      phoneNumber: true,
    },
  });

  if (!contact?.phoneNumber?.trim()) {
    throw new Error("El contacto no tiene numero de telefono valido");
  }

  const channel = await resolveDefaultEvolutionChannel(input.workspaceId, input.channelId);
  if (!channel?.evolutionInstanceName?.trim()) {
    throw new Error("No hay un canal Evolution disponible para enviar el seguimiento");
  }

  const phoneNumber = normalizePhoneNumber(contact.phoneNumber);
  if (phoneNumber.length < 8) {
    throw new Error("El numero del contacto no es valido para Evolution");
  }

  const caption = input.content?.trim() || null;
  const resolvedChannel = {
    id: channel.id,
    agentId: channel.agentId ?? null,
    evolutionInstanceName: channel.evolutionInstanceName,
  };

  const sent = await (async () => {
    if (input.messageType === "TEXT") {
      const text = caption?.trim();
      if (!text) {
        throw new Error("El seguimiento de texto no tiene contenido");
      }

      return sendEvolutionTextMessageWithReconnect({
        instanceName: resolvedChannel.evolutionInstanceName,
        phoneNumber,
        text,
        delayMs: 0,
      });
    }

    if (!input.mediaUrl?.trim()) {
      throw new Error("El seguimiento multimedia no tiene mediaUrl");
    }

    if (input.messageType === "AUDIO") {
      return sendEvolutionAudioMessage({
        instanceName: resolvedChannel.evolutionInstanceName,
        phoneNumber,
        audioUrl: input.mediaUrl,
        caption,
        delayMs: 0,
      });
    }

    if (input.messageType === "IMAGE") {
      return sendEvolutionImageMessage({
        instanceName: resolvedChannel.evolutionInstanceName,
        phoneNumber,
        imageUrl: input.mediaUrl,
        caption,
        delayMs: 0,
      });
    }

    if (input.messageType === "VIDEO") {
      return sendEvolutionVideoMessage({
        instanceName: resolvedChannel.evolutionInstanceName,
        phoneNumber,
        videoUrl: input.mediaUrl,
        caption,
        delayMs: 0,
      });
    }

    return sendEvolutionDocumentMessage({
      instanceName: resolvedChannel.evolutionInstanceName,
      phoneNumber,
      documentUrl: input.mediaUrl,
      caption,
      fileName: buildMediaFileName(input.mediaUrl, "documento.pdf"),
      delayMs: 0,
    });
  })();

  return {
    channel: resolvedChannel,
    externalId: sent?.externalId ?? null,
    raw: sent?.raw ?? null,
  };
}

const FOLLOW_MESSAGE_TYPE_TO_DB: Record<FollowMessageType, "TEXT" | "IMAGE" | "AUDIO" | "VIDEO" | "DOCUMENT"> = {
  TEXT: "TEXT",
  IMAGE: "IMAGE",
  AUDIO: "AUDIO",
  VIDEO: "VIDEO",
  DOC: "DOCUMENT",
};

// Resuelve (o crea) la conversacion del contacto en el canal usado para enviar el
// seguimiento, replicando la logica del webhook (find-or-create con reintento ante
// carreras de unicidad). Sin esto el mensaje del seguimiento no tendria conversationId
// y nunca aparecería en la vista de chats.
async function resolveFollowConversation(input: {
  workspaceId: string;
  channelId: string;
  contactId: string;
  agentId: string | null;
}) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const existing = await prisma.conversation.findFirst({
        where: {
          workspaceId: input.workspaceId,
          channelId: input.channelId,
          contactId: input.contactId,
        },
        orderBy: { updatedAt: "desc" },
        select: { id: true },
      });

      if (existing) {
        return existing;
      }

      return await prisma.conversation.create({
        data: {
          workspaceId: input.workspaceId,
          channelId: input.channelId,
          agentId: input.agentId,
          contactId: input.contactId,
          status: "OPEN",
          lastMessageAt: new Date(),
        },
        select: { id: true },
      });
    } catch (error) {
      const isDuplicateConversation =
        error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

      if (isDuplicateConversation && attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 50 * (attempt + 1)));
        continue;
      }

      throw error;
    }
  }

  return null;
}

// Persiste el mensaje saliente del seguimiento en la conversacion del chat. Usa upsert
// idempotente por (channelId, externalId) para reconciliarse sin duplicar si Evolution
// llega a emitir el webhook `fromMe` del mismo mensaje.
async function persistFollowMessage(input: {
  workspaceId: string;
  contactId: string;
  messageType: FollowMessageType;
  content: string | null;
  mediaUrl: string | null;
  result: FollowSendResult;
  /** Seguimientos que escuchan: lo que se guarda si el texto no es el fijo (ver marcaDelSeguimiento). */
  marca?: Record<string, unknown> | null;
  /** El Follow que lo mandó: queda en el mensaje para medir sin adivinar por la hora (22-dic-2026). */
  followId?: string | null;
}) {
  const conversation = await resolveFollowConversation({
    workspaceId: input.workspaceId,
    channelId: input.result.channel.id,
    contactId: input.contactId,
    agentId: input.result.channel.agentId,
  });

  if (!conversation) {
    throw new Error("No se pudo resolver la conversacion del seguimiento");
  }

  const now = new Date();
  const externalId = input.result.externalId?.trim() || "";
  const data = {
    workspaceId: input.workspaceId,
    conversationId: conversation.id,
    channelId: input.result.channel.id,
    contactId: input.contactId,
    agentId: input.result.channel.agentId,
    direction: "OUTBOUND" as const,
    type: FOLLOW_MESSAGE_TYPE_TO_DB[input.messageType],
    status: "SENT" as const,
    content: input.content?.trim() || null,
    mediaUrl: input.mediaUrl?.trim() || null,
    sentAt: now,
    rawPayload: {
      source: "follow",
      ...(input.followId ? { followId: input.followId } : {}),
      evolution: input.result.raw,
      ...(input.marca ?? {}),
    } as Prisma.InputJsonValue,
  };

  if (externalId) {
    await prisma.message.upsert({
      where: {
        channelId_externalId: {
          channelId: input.result.channel.id,
          externalId,
        },
      },
      create: { ...data, externalId },
      update: { ...data, externalId },
    });
  } else {
    await prisma.message.create({ data });
  }

  await prisma.conversation.update({
    where: { id: conversation.id },
    data: { lastMessageAt: now, status: "OPEN" },
  });
}

export async function createFollowRule(input: FollowRuleInput) {
  const data = mapCreateFollowRuleData(input);
  const hasActionsColumn = await hasFollowActionsColumn("FollowRule");
  const [row] = await prisma.$queryRaw<RawFollowRuleRow[]>(Prisma.sql`
    INSERT INTO public."FollowRule" (
      "id",
      "workspaceId",
      "channelId",
      "name",
      "sourceType",
      "sourceId",
      "timeType",
      "timeValue",
      "messageType",
      "content",
      "mediaUrl",
      ${hasActionsColumn ? Prisma.sql`"actions",` : Prisma.empty}
      "cancelOnActivity",
      "provider",
      "isActive",
      "createdAt",
      "updatedAt"
    ) VALUES (
      ${data.id},
      ${data.workspaceId},
      ${data.channelId},
      ${data.name},
      ${data.sourceType},
      ${data.sourceId},
      ${data.timeType},
      ${data.timeValue},
      ${data.messageType},
      ${data.content},
      ${data.mediaUrl},
      ${hasActionsColumn ? Prisma.sql`${JSON.stringify(data.actions)}::jsonb,` : Prisma.empty}
      ${data.cancelOnActivity},
      ${data.provider},
      ${data.isActive},
      ${data.createdAt},
      ${data.updatedAt}
    )
    RETURNING
      "id",
      "workspaceId",
      "channelId",
      "name",
      "sourceType",
      "sourceId",
      "timeType",
      "timeValue",
      "messageType",
      "content",
      "mediaUrl",
      ${hasActionsColumn ? Prisma.sql`"actions",` : Prisma.sql`NULL::jsonb AS "actions",`}
      "cancelOnActivity",
      "provider",
      "isActive",
      "createdAt",
      "updatedAt",
      NULL::text AS "channel__id",
      NULL::text AS "channel__name",
      NULL::text AS "channel__provider",
      NULL::text AS "channel__status",
      NULL::text AS "channel__evolutionInstanceName",
      0::integer AS "followCount"
  `);

  return row ? mapFollowRuleRow(row) : null;
}

export async function updateFollowRule(
  input: FollowRuleInput & { followRuleId: string },
) {
  const hasActionsColumn = await hasFollowActionsColumn("FollowRule");
  const now = new Date();
  const actions = buildPersistedFollowActions(input);
  const channelId = normalizeText(input.channelId) || null;
  const sourceId = normalizeText(input.sourceId) || null;

  const [row] = await prisma.$queryRaw<RawFollowRuleRow[]>(Prisma.sql`
    UPDATE public."FollowRule"
    SET
      "channelId" = ${channelId},
      "name" = ${normalizeText(input.name)},
      "sourceType" = ${input.sourceType},
      "sourceId" = ${sourceId},
      "timeType" = ${input.timeType},
      "timeValue" = ${normalizePositiveInt(input.timeValue)},
      "messageType" = ${input.messageType},
      "content" = ${normalizeText(input.content) || null},
      "mediaUrl" = ${normalizeText(input.mediaUrl) || null},
      ${hasActionsColumn ? Prisma.sql`"actions" = ${JSON.stringify(actions)}::jsonb,` : Prisma.empty}
      "cancelOnActivity" = ${input.cancelOnActivity ?? true},
      "isActive" = ${input.isActive ?? true},
      "updatedAt" = ${now}
    WHERE "id" = ${input.followRuleId}
      AND "workspaceId" = ${input.workspaceId}
    RETURNING
      "id",
      "workspaceId",
      "channelId",
      "name",
      "sourceType",
      "sourceId",
      "timeType",
      "timeValue",
      "messageType",
      "content",
      "mediaUrl",
      ${hasActionsColumn ? Prisma.sql`"actions",` : Prisma.sql`NULL::jsonb AS "actions",`}
      "cancelOnActivity",
      "provider",
      "isActive",
      "createdAt",
      "updatedAt",
      NULL::text AS "channel__id",
      NULL::text AS "channel__name",
      NULL::text AS "channel__provider",
      NULL::text AS "channel__status",
      NULL::text AS "channel__evolutionInstanceName",
      0::integer AS "followCount"
  `);

  return row ? mapFollowRuleRow(row) : null;
}

export async function deleteFollowRule(input: {
  workspaceId: string;
  followRuleId: string;
}) {
  const [deleted] = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    DELETE FROM public."FollowRule"
    WHERE "id" = ${input.followRuleId}
      AND "workspaceId" = ${input.workspaceId}
    RETURNING "id"
  `);

  return deleted?.id ?? null;
}

export async function listFollowRulesByWorkspace(workspaceId: string) {
  const hasActionsColumn = await hasFollowActionsColumn("FollowRule");
  const rows = await prisma.$queryRaw<RawFollowRuleRow[]>(Prisma.sql`
    SELECT
      fr."id",
      fr."workspaceId",
      fr."channelId",
      fr."name",
      fr."sourceType",
      fr."sourceId",
      fr."timeType",
      fr."timeValue",
      fr."messageType",
      fr."content",
      fr."mediaUrl",
      ${hasActionsColumn ? Prisma.sql`fr."actions",` : Prisma.sql`NULL::jsonb AS "actions",`}
      fr."cancelOnActivity",
      fr."provider",
      fr."isActive",
      fr."createdAt",
      fr."updatedAt",
      c."id" AS "channel__id",
      c."name" AS "channel__name",
      c."provider" AS "channel__provider",
      c."status" AS "channel__status",
      c."evolutionInstanceName" AS "channel__evolutionInstanceName",
      COALESCE(fc."followCount", 0)::int AS "followCount"
    FROM public."FollowRule" fr
    LEFT JOIN public."WhatsAppChannel" c ON c."id" = fr."channelId"
    LEFT JOIN (
      SELECT "followRuleId", COUNT(*)::int AS "followCount"
      FROM "Follow"
      GROUP BY "followRuleId"
    ) fc ON fc."followRuleId" = fr."id"
    WHERE fr."workspaceId" = ${workspaceId}
    ORDER BY fr."isActive" DESC, fr."createdAt" DESC
  `);

  return rows.map(mapFollowRuleRow);
}

export async function createFollow(input: FollowInput) {
  const executeAt =
    input.executeAt instanceof Date
      ? input.executeAt
      : input.executeAt
        ? new Date(input.executeAt)
        : resolveExecuteAt(input.timeType, input.timeValue);

  const channel = await resolveDefaultEvolutionChannel(input.workspaceId, input.channelId ?? null);
  const hasNameColumn = await hasFollowNameColumn();
  const hasActionsColumn = await hasFollowActionsColumn("Follow");
  const data = mapCreateFollowData({
    ...input,
    executeAt,
    channelId: channel?.id ?? null,
  });

  const [row] = await prisma.$queryRaw<RawFollowRow[]>(Prisma.sql`
    INSERT INTO public."Follow" (
      "id",
      "workspaceId",
      "contactId",
      ${hasNameColumn ? Prisma.sql`"name",` : Prisma.empty}
      "followRuleId",
      "channelId",
      "timeType",
      "timeValue",
      "executeAt",
      "messageType",
      "content",
      "mediaUrl",
      ${hasActionsColumn ? Prisma.sql`"actions",` : Prisma.empty}
      "status",
      "provider",
      "cancelOnActivity",
      "executionError",
      "executedAt",
      "cancelledAt",
      "lockedAt",
      "lockedBy",
      "createdAt",
      "updatedAt"
    ) VALUES (
      ${data.id},
      ${data.workspaceId},
      ${data.contactId},
      ${hasNameColumn ? Prisma.sql`${data.name},` : Prisma.empty}
      ${data.followRuleId},
      ${data.channelId},
      ${data.timeType},
      ${data.timeValue},
      ${data.executeAt},
      ${data.messageType},
      ${data.content},
      ${data.mediaUrl},
      ${hasActionsColumn ? Prisma.sql`${JSON.stringify(data.actions)}::jsonb,` : Prisma.empty}
      ${data.status},
      ${data.provider},
      ${data.cancelOnActivity},
      ${data.executionError},
      ${data.executedAt},
      ${data.cancelledAt},
      ${data.lockedAt},
      ${data.lockedBy},
      ${data.createdAt},
      ${data.updatedAt}
    )
    RETURNING
      "id",
      "workspaceId",
      "contactId",
      ${hasNameColumn ? Prisma.sql`"name",` : Prisma.sql`NULL::text AS "name",`}
      "followRuleId",
      "channelId",
      "timeType",
      "timeValue",
      "executeAt",
      "messageType",
      "content",
      "mediaUrl",
      ${hasActionsColumn ? Prisma.sql`"actions",` : Prisma.sql`NULL::jsonb AS "actions",`}
      "status",
      "provider",
      "cancelOnActivity",
      "executionError",
      "executedAt",
      "cancelledAt",
      "lockedAt",
      "lockedBy",
      "createdAt",
      "updatedAt",
      NULL::text AS "followRule__id",
      NULL::text AS "followRule__name",
      NULL::text AS "followRule__sourceType",
      NULL::text AS "followRule__sourceId",
      ${channel?.id ?? null}::text AS "channel__id",
      ${channel?.name ?? null}::text AS "channel__name",
      ${channel?.provider ?? null}::text AS "channel__provider",
      ${channel?.status ?? null}::text AS "channel__status",
      ${channel?.evolutionInstanceName ?? null}::text AS "channel__evolutionInstanceName"
  `);

  return row ? mapFollowRow(row) : null;
}

export async function createFollowsFromRulesForSource(input: {
  workspaceId: string;
  contactId: string;
  sourceType: FollowSourceType;
  sourceId?: string | null;
  channelId?: string | null;
  executeAt?: Date | string | null;
}) {
  const normalizedSourceId = normalizeText(input.sourceId) || null;
  const rules = (await listFollowRulesByWorkspace(input.workspaceId)).filter((rule) => {
    if (!rule.isActive) {
      return false;
    }

    if (rule.sourceType !== input.sourceType) {
      return false;
    }

    if (normalizedSourceId && rule.sourceId !== normalizedSourceId) {
      return false;
    }

    return true;
  });

  if (!rules.length) {
    return { created: 0, followIds: [] as string[] };
  }

  const followIds: string[] = [];
  for (const rule of rules) {
    const follow = await createFollow({
      workspaceId: input.workspaceId,
      contactId: input.contactId,
      followRuleId: rule.id,
      channelId: input.channelId ?? rule.channelId ?? null,
      timeType: rule.timeType,
      timeValue: rule.timeValue,
      messageType: rule.messageType,
      content: rule.content,
      mediaUrl: rule.mediaUrl,
      actions: rule.actions as FollowActionInput[] | undefined,
      cancelOnActivity: rule.cancelOnActivity,
      executeAt: input.executeAt ?? resolveExecuteAt(rule.timeType, rule.timeValue),
    });

    if (!follow) {
      continue;
    }

    followIds.push(follow.id);
  }

  return { created: followIds.length, followIds };
}

// Agenda UNA regla específica (por id) para un contacto, sin importar su sourceType.
// Lo usan los nodos Seguimiento de Agente V2 (reglas de origen AGENT_NODE). Dedup:
// no agenda si ya hay un follow PENDING de esa misma regla para ese contacto.
export async function scheduleFollowRuleForContact(input: {
  workspaceId: string;
  contactId: string;
  ruleId: string;
  channelId?: string | null;
}): Promise<{ scheduled: boolean; followId?: string }> {
  const ruleId = normalizeText(input.ruleId);
  if (!ruleId) {
    return { scheduled: false };
  }

  const rule = (await listFollowRulesByWorkspace(input.workspaceId)).find(
    (candidate) => candidate.id === ruleId && candidate.isActive,
  );
  if (!rule) {
    return { scheduled: false };
  }

  const existing = await prisma.follow.findFirst({
    where: { contactId: input.contactId, followRuleId: rule.id, status: "PENDING" },
    select: { id: true },
  });
  if (existing) {
    return { scheduled: false };
  }

  const follow = await createFollow({
    workspaceId: input.workspaceId,
    contactId: input.contactId,
    followRuleId: rule.id,
    channelId: input.channelId ?? rule.channelId ?? null,
    timeType: rule.timeType,
    timeValue: rule.timeValue,
    messageType: rule.messageType,
    content: rule.content,
    mediaUrl: rule.mediaUrl,
    actions: rule.actions as FollowActionInput[] | undefined,
    cancelOnActivity: rule.cancelOnActivity,
    executeAt: resolveExecuteAt(rule.timeType, rule.timeValue),
  });

  return { scheduled: Boolean(follow), followId: follow?.id };
}

export async function listFollowsByContact(input: {
  workspaceId: string;
  contactId: string;
  limit?: number;
}) {
  const hasNameColumn = await hasFollowNameColumn();
  const hasActionsColumn = await hasFollowActionsColumn("Follow");
  const rows = await prisma.$queryRaw<RawFollowRow[]>(Prisma.sql`
    SELECT
      f."id",
      f."workspaceId",
      f."contactId",
      ${hasNameColumn ? Prisma.sql`f."name",` : Prisma.sql`NULL::text AS "name",`}
      f."followRuleId",
      f."channelId",
      f."timeType",
      f."timeValue",
      f."executeAt",
      f."messageType",
      f."content",
      f."mediaUrl",
      ${hasActionsColumn ? Prisma.sql`f."actions",` : Prisma.sql`NULL::jsonb AS "actions",`}
      f."status",
      f."provider",
      f."cancelOnActivity",
      f."executionError",
      f."executedAt",
      f."cancelledAt",
      f."lockedAt",
      f."lockedBy",
      f."createdAt",
      f."updatedAt",
      fr."id" AS "followRule__id",
      fr."name" AS "followRule__name",
      fr."sourceType" AS "followRule__sourceType",
      fr."sourceId" AS "followRule__sourceId",
      c."id" AS "channel__id",
      c."name" AS "channel__name",
      c."provider" AS "channel__provider",
      c."status" AS "channel__status",
      c."evolutionInstanceName" AS "channel__evolutionInstanceName"
    FROM public."Follow" f
    LEFT JOIN public."FollowRule" fr ON fr."id" = f."followRuleId"
    LEFT JOIN public."WhatsAppChannel" c ON c."id" = f."channelId"
    WHERE f."workspaceId" = ${input.workspaceId}
      AND f."contactId" = ${input.contactId}
    ORDER BY f."executeAt" ASC, f."createdAt" DESC
    LIMIT ${Math.max(1, Math.min(100, input.limit ?? 25))}
  `);

  return rows.map(mapFollowRow);
}

export async function countFollowsByContact(input: {
  workspaceId: string;
  contactId: string;
}) {
  const [counts] = await prisma.$queryRaw<Array<{
    total: number | string | bigint;
    pending: number | string | bigint;
    executed: number | string | bigint;
    cancelled: number | string | bigint;
  }>>(Prisma.sql`
    SELECT
      COUNT(*)::int AS "total",
      COUNT(*) FILTER (WHERE "status" = 'PENDING')::int AS "pending",
      COUNT(*) FILTER (WHERE "status" = 'EXECUTED')::int AS "executed",
      COUNT(*) FILTER (WHERE "status" = 'CANCELLED')::int AS "cancelled"
    FROM public."Follow"
    WHERE "workspaceId" = ${input.workspaceId}
      AND "contactId" = ${input.contactId}
  `);

  return {
    total: counts ? toCount(counts.total) : 0,
    pending: counts ? toCount(counts.pending) : 0,
    executed: counts ? toCount(counts.executed) : 0,
    cancelled: counts ? toCount(counts.cancelled) : 0,
  };
}

export async function cancelPendingFollowsByContact(input: {
  workspaceId: string;
  contactId: string;
  reason?: string;
}) {
  const now = new Date();
  const reason = input.reason?.trim() || "Cancelado por actividad";
  const hasActionsColumn = await hasFollowActionsColumn("Follow");
  const pendingFollows = (await listFollowsByContact({
    workspaceId: input.workspaceId,
    contactId: input.contactId,
    limit: 100,
  })).filter((follow) => follow.status === "PENDING" && follow.cancelOnActivity);

  for (const follow of pendingFollows) {
    const actions = buildCancelledFollowActions({
      actions: follow.actions as Prisma.JsonValue | null,
      messageType: follow.messageType as FollowMessageType,
      content: follow.content,
      mediaUrl: follow.mediaUrl,
      reason,
    });

    await prisma.$executeRaw(Prisma.sql`
      UPDATE public."Follow"
      SET
        "status" = 'CANCELLED',
        "cancelledAt" = ${now},
        "executionError" = ${reason},
        "lockedAt" = NULL,
        "lockedBy" = NULL,
        ${hasActionsColumn ? Prisma.sql`"actions" = ${JSON.stringify(actions)}::jsonb,` : Prisma.empty}
        "updatedAt" = ${now}
      WHERE "id" = ${follow.id}
    `);
  }

  return { cancelled: pendingFollows.length };
}

/**
 * Cancela UN seguimiento pendiente de este negocio (botón "Cancelar" de "Ver seguimientos" en el chat).
 * Si ya salió, ya estaba cancelado o lo está mandando el reloj en este momento, no lo toca.
 */
export async function cancelarSeguimientoPendiente(input: {
  workspaceId: string;
  followId: string;
  reason: string;
}): Promise<boolean> {
  const hasActionsColumn = await hasFollowActionsColumn("Follow");
  const [fila] = await prisma.$queryRaw<Array<{ messageType: FollowMessageType; content: string | null; mediaUrl: string | null; actions: Prisma.JsonValue | null }>>(Prisma.sql`
    SELECT "messageType", "content", "mediaUrl", ${hasActionsColumn ? Prisma.sql`"actions"` : Prisma.sql`NULL::jsonb AS "actions"`}
    FROM public."Follow"
    WHERE "id" = ${input.followId} AND "workspaceId" = ${input.workspaceId} AND "status" = 'PENDING' AND "lockedAt" IS NULL
  `);
  if (!fila) return false;
  const now = new Date();
  const actions = buildCancelledFollowActions({
    actions: fila.actions,
    messageType: fila.messageType,
    content: fila.content,
    mediaUrl: fila.mediaUrl,
    reason: input.reason,
  });
  // El candado (status PENDING y sin lockedAt) va también en el UPDATE: si el reloj lo tomó entre
  // la lectura y acá, no se marca cancelado uno que ya está saliendo.
  const cambiadas = await prisma.$executeRaw(Prisma.sql`
    UPDATE public."Follow"
    SET
      "status" = 'CANCELLED',
      "cancelledAt" = ${now},
      "executionError" = ${input.reason},
      ${hasActionsColumn ? Prisma.sql`"actions" = ${JSON.stringify(actions)}::jsonb,` : Prisma.empty}
      "updatedAt" = ${now}
    WHERE "id" = ${input.followId} AND "workspaceId" = ${input.workspaceId} AND "status" = 'PENDING' AND "lockedAt" IS NULL
  `);
  return cambiadas > 0;
}

/**
 * Edita UN seguimiento pendiente de este negocio: la hora y, si lleva texto propio, el texto (botón "Editar" de "Ver seguimientos"
 * en el chat). Si ya salió, se canceló o lo está mandando el reloj en este momento, no lo toca.
 */
export async function editarSeguimientoPendiente(input: {
  workspaceId: string;
  followId: string;
  executeAt: Date;
  /** null = dejar el texto como está. */
  texto: string | null;
}): Promise<"ok" | "no-esta-pendiente" | "sin-texto"> {
  const hasActionsColumn = await hasFollowActionsColumn("Follow");
  const [fila] = await prisma.$queryRaw<Array<{ messageType: FollowMessageType; content: string | null; mediaUrl: string | null; actions: Prisma.JsonValue | null }>>(Prisma.sql`
    SELECT "messageType", "content", "mediaUrl", ${hasActionsColumn ? Prisma.sql`"actions"` : Prisma.sql`NULL::jsonb AS "actions"`}
    FROM public."Follow"
    WHERE "id" = ${input.followId} AND "workspaceId" = ${input.workspaceId} AND "status" = 'PENDING' AND "lockedAt" IS NULL
  `);
  if (!fila) return "no-esta-pendiente";
  const guardadas = parseStoredFollowActions(fila.actions);
  const acciones = guardadas.length ? guardadas : [buildLegacyFollowAction({ messageType: fila.messageType, content: fila.content, mediaUrl: fila.mediaUrl })];
  let nuevas = acciones;
  if (input.texto !== null) {
    const conTexto = conTextoNuevo(acciones, input.texto);
    if (!conTexto) return "sin-texto";
    nuevas = conTexto;
  }
  const principal = nuevas[0];
  const now = new Date();
  // El candado (status PENDING y sin lockedAt) va también en el UPDATE: si el reloj lo tomó entre la lectura y acá, no se toca.
  const cambiadas = await prisma.$executeRaw(Prisma.sql`
    UPDATE public."Follow"
    SET
      "executeAt" = ${input.executeAt},
      "content" = ${normalizeText(principal.content) || null},
      ${hasActionsColumn ? Prisma.sql`"actions" = ${JSON.stringify(nuevas)}::jsonb,` : Prisma.empty}
      "updatedAt" = ${now}
    WHERE "id" = ${input.followId} AND "workspaceId" = ${input.workspaceId} AND "status" = 'PENDING' AND "lockedAt" IS NULL
  `);
  return cambiadas > 0 ? "ok" : "no-esta-pendiente";
}

async function claimDueFollowsForExecution(input: {
  workspaceId?: string;
  limit: number;
  workerId: string;
}) {
  const now = new Date();
  const staleBefore = new Date(now.getTime() - 10 * 60 * 1000);
  const workspaceWhere = input.workspaceId
    ? Prisma.sql`AND f."workspaceId" = ${input.workspaceId}`
    : Prisma.empty;

  return prisma.$queryRaw<ClaimedFollowRow[]>(Prisma.sql`
    WITH candidates AS (
      SELECT f."id"
      FROM public."Follow" f
      WHERE f."status" = 'PENDING'
        AND f."executeAt" <= ${now}
        AND (f."lockedAt" IS NULL OR f."lockedAt" < ${staleBefore})
        ${workspaceWhere}
      ORDER BY f."executeAt" ASC, f."createdAt" ASC
      LIMIT ${input.limit}
      FOR UPDATE SKIP LOCKED
    ),
    claimed AS (
      UPDATE public."Follow" f
      SET
        "lockedAt" = ${now},
        "lockedBy" = ${input.workerId},
        "updatedAt" = CURRENT_TIMESTAMP
      FROM candidates
      WHERE f."id" = candidates."id"
      RETURNING f.*
    )
    SELECT * FROM claimed
  `);
}

async function persistFollowActionProgress(followId: string, actions: FollowActionRecord[]) {
  const now = new Date();
  const hasActionsColumn = await hasFollowActionsColumn("Follow");
  await prisma.$executeRaw(Prisma.sql`
    UPDATE public."Follow"
    SET
      ${hasActionsColumn ? Prisma.sql`"actions" = ${JSON.stringify(actions)}::jsonb,` : Prisma.empty}
      "updatedAt" = ${now}
    WHERE "id" = ${followId}
  `);
}

async function finalizeFollowExecution(
  followId: string,
  actions: FollowActionRecord[],
  executionError: string | null,
) {
  const now = new Date();
  const hasActionsColumn = await hasFollowActionsColumn("Follow");
  await prisma.$executeRaw(Prisma.sql`
    UPDATE public."Follow"
    SET
      "status" = 'EXECUTED',
      "executedAt" = ${now},
      "executionError" = ${executionError},
      "lockedAt" = NULL,
      "lockedBy" = NULL,
      ${hasActionsColumn ? Prisma.sql`"actions" = ${JSON.stringify(actions)}::jsonb,` : Prisma.empty}
      "updatedAt" = ${now}
    WHERE "id" = ${followId}
  `);
}

function resolveFollowExecutionActions(follow: Pick<ClaimedFollowRow, "actions" | "messageType" | "content" | "mediaUrl">) {
  const storedActions = parseStoredFollowActions(follow.actions);
  if (storedActions.length) {
    return storedActions;
  }

  return [buildLegacyFollowAction({
    messageType: follow.messageType,
    content: follow.content,
    mediaUrl: follow.mediaUrl,
  })];
}

/**
 * Un seguimiento que no sale por el freno de automaticos (ver lib/freno-de-automaticos) queda
 * CANCELADO con el motivo, no se borra: asi se ve en la ficha del contacto por que no salio.
 */
/** Un paso del flujo, en el idioma de los seguimientos. */
function pasoComoMensajeDeSeguimiento(paso: FlowStep): {
  messageType: FollowMessageType;
  content: string | null;
  mediaUrl: string | null;
} {
  switch (paso.kind) {
    case "text":
      return { messageType: "TEXT", content: paso.content, mediaUrl: null };
    case "image":
      return { messageType: "IMAGE", content: paso.caption, mediaUrl: paso.url };
    case "audio":
      return { messageType: "AUDIO", content: paso.caption, mediaUrl: paso.url };
    case "video":
      return { messageType: "VIDEO", content: paso.caption, mediaUrl: paso.url };
    default:
      return { messageType: "DOC", content: paso.caption, mediaUrl: paso.url };
  }
}

/**
 * Manda un FLUJO como seguimiento (Alex, 02-10-2026): sus textos, fotos y videos en orden.
 *
 * El flujo se arma con `getFlowReply`, el mismo camino por el que lo mandan el agente V2 y el V3,
 * y cada paso sale y se guarda como cualquier seguimiento (`source: "follow"`). Eso importa: el
 * freno de automaticos cuenta esos mensajes, y un flujo de seguimiento sin contestar suma para el
 * "dos automaticos seguidos" igual que uno de texto.
 */
async function enviarFlujoDelSeguimiento(input: {
  workspaceId: string;
  contactId: string;
  channelId: string | null;
  flowId: string;
  /** Seguimientos que escuchan: el redactor de los textos (solo en los automáticos). */
  redactar?: RedactorDelFollow | null;
  /** La puerta de envío (solo en los automáticos): revisa el texto de cada paso antes de mandar el primero. */
  puerta?: boolean;
  /** Para el registro de la puerta. */
  followId?: string;
  /** Los flujos que manda el Agente de seguimientos pasan por el revisor al enviar. */
  revisarAlEnviar?: boolean;
}) {
  const flujo = await getFlowReply({
    workspaceId: input.workspaceId,
    flowId: input.flowId,
    includeOfficialApi: false,
  });
  const pasos = flujo?.steps ?? [];
  if (pasos.length === 0) {
    throw new Error("El flujo ya no existe o no tiene nada para enviar");
  }
  const mensajes = pasos.map((paso) => pasoComoMensajeDeSeguimiento(paso));
  /*
    Seguimientos que escuchan: solo un flujo de PUROS textos (uno con fotos, audios o documentos
    sale igual que siempre). Se redactan todos ANTES de mandar el primero: si alguno no puede salir,
    no sale ninguno.
  */
  const redactados: Array<SeguimientoRedactado | null> = mensajes.map(() => null);
  if (input.redactar && mensajes.every((mensaje) => mensaje.messageType === "TEXT" && mensaje.content?.trim())) {
    for (const [indice, mensaje] of mensajes.entries()) {
      const redactado = await input.redactar(mensaje.content!.trim(), "flujo");
      if (redactado && !redactado.enviar) throw new FrenoDelRedactor(redactado);
      redactados[indice] = redactado;
    }
  }
  // La puerta de envío: si un paso (texto o pie de foto/video) promete lo que no debe, no sale ninguno.
  if (input.puerta) {
    for (const [indice, original] of mensajes.entries()) {
      const redactado = redactados[indice];
      const texto = redactado?.enviar ? redactado.texto : original.content;
      const freno = frenoDeLaPuerta(texto, original.content, { followId: input.followId ?? null, origen: "flujo" });
      if (freno) throw freno;
    }
  }
  if (input.revisarAlEnviar) {
    // Los pasos los escribió el dueño: aquí solo se frenan apelativos y "me contaste".
    const problema = await revisarTextosAlEnviar({
      workspaceId: input.workspaceId,
      contactId: input.contactId,
      textos: mensajes.map((mensaje) => mensaje.content),
      soloApelativos: true,
    });
    if (problema) throw new FrenoDelRevisor(problema);
  }
  // El flujo de fotos termina en «¿En qué ciudad estás?»: si el cliente ya la dio, salen las fotos sin esa pregunta (issue 74).
  const ciudadDada = input.revisarAlEnviar ? (await leerHechosDelChat(input.workspaceId, input.contactId)).ciudad : null;
  for (const [indice, original] of mensajes.entries()) {
    if (ciudadDada && mensajes.length > 1 && original.messageType === "TEXT" && pideLaCiudad(original.content ?? "")) continue;
    const redactado = redactados[indice];
    const mensaje = redactado?.enviar ? { ...original, content: redactado.texto } : original;
    const enviado = await sendFollowMessage({
      workspaceId: input.workspaceId,
      contactId: input.contactId,
      channelId: input.channelId,
      ...mensaje,
    });
    try {
      await persistFollowMessage({
        workspaceId: input.workspaceId,
        contactId: input.contactId,
        ...mensaje,
        result: enviado,
        marca: marcaDelSeguimiento(redactado),
        followId: input.followId ?? null,
      });
    } catch (persistError) {
      // Igual que con un texto: el paso ya salio; no se marca como fallido para no reenviarlo.
      console.error("[follows] No se pudo guardar un paso del flujo en el chat", {
        flowId: input.flowId,
        error: persistError,
      });
    }
  }
}

/**
 * Corre un seguimiento a otra hora sin cancelarlo (anti-bloqueo: fuera de horario o espaciado).
 * Suelta el candado para que lo tome la vuelta del cron que corresponda.
 */
async function reprogramarFollow(follow: ClaimedFollowRow, fecha: Date) {
  await prisma.$executeRaw(Prisma.sql`
    UPDATE public."Follow"
    SET
      "executeAt" = ${fecha},
      "lockedAt" = NULL,
      "lockedBy" = NULL,
      "updatedAt" = ${new Date()}
    WHERE "id" = ${follow.id} AND "status" = 'PENDING'
  `);
}

type DefinicionVigente = Parameters<typeof decidirTextoVigente>[0]["vigente"];

/**
 * Lo que HOY dice la definición de la que salió este seguimiento (anti-bloqueo, medida 4).
 *
 * El Follow guarda el texto del momento en que se agendó; si después alguien apagó o cambió ese
 * seguimiento, lo agendado sale igual con el texto viejo (pasó el 9-oct: el de 3 días "inactivo"
 * siguió saliendo con la contraentrega). Se compara contra:
 *  - la regla (FollowRule), si vino de una;
 *  - los seguimientos ACTIVOS de las etapas del embudo del negocio ("Etapa …");
 *  - la escalera "si no contesta" del agente de la línea ("Sin responder …").
 * "no_aplica" = no se sabe de dónde salió: no se toca.
 */
async function definicionVigenteDelFollow(follow: ClaimedFollowRow): Promise<DefinicionVigente | "no_aplica"> {
  /*
    Motores viejos (24-nov-2026): un "Sin responder …" o uno de una regla del diagrama del V2 (AGENT_NODE)
    cuyo agente de línea está en pausa ya no tiene definición vigente (null = "seguimiento apagado"):
    no sale. Los "Etapa …", los del V3 y los de una asesora no pasan por acá con este freno.
  */
  if (await seguimientoDelV2EnPausa(follow)) {
    return null;
  }

  if (follow.followRuleId) {
    const regla = (await listFollowRulesByWorkspace(follow.workspaceId)).find((fila) => fila.id === follow.followRuleId);
    if (!regla || !regla.isActive) {
      return null;
    }
    return {
      tipo: "regla",
      firmas: firmasDe(
        buildPersistedFollowActions({
          actions: regla.actions.length ? (regla.actions as FollowActionInput[]) : null,
          messageType: regla.messageType,
          content: regla.content,
          mediaUrl: regla.mediaUrl,
        }),
      ),
    };
  }

  const nombre = (follow.name ?? "").trim();
  if (nombre.startsWith("Etapa ")) {
    const vigentes = await prisma.productStageFollowUp.findMany({
      where: { isActive: true, stage: { playbook: { workspaceId: follow.workspaceId } } },
      select: { content: true, flowId: true, messageType: true, mediaUrl: true },
    });
    // Los de etapa se agendan siempre como TEXTO (con el flujo en la acción si lo tienen).
    return {
      tipo: "conjunto",
      firmas: new Set(
        vigentes.map((fila) =>
          firmaDeAccion({ messageType: "TEXT", content: fila.content, flowId: fila.flowId }),
        ),
      ),
    };
  }

  if (nombre.startsWith("Sin responder")) {
    if (!follow.channelId) return "no_aplica";
    const linea = await prisma.whatsAppChannel.findUnique({
      where: { id: follow.channelId },
      select: { agent: { select: { trainingConfig: true } } },
    });
    const config = linea?.agent ? parseAgentTrainingConfig(linea.agent.trainingConfig) : null;
    if (!config) return "no_aplica";
    const textos = [
      ...config.noReplyFollowUps.map((escalon) => escalon.content),
      ...config.flowNoReplyFollowUps.flatMap((fila) => fila.followUps.map((escalon) => escalon.content)),
    ];
    return { tipo: "conjunto", firmas: new Set(textos.map((content) => firmaDeAccion({ messageType: "TEXT", content }))) };
  }

  return "no_aplica";
}

/**
 * Cancela los seguimientos AUTOMÁTICOS pendientes de un contacto (anti-bloqueo, un solo dueño):
 * al pausar el chat, al pasarlo a PERDIDO o GANADO. No toca los que agendó una asesora ni las
 * campañas. No hace nada si la medida está apagada.
 *
 * `aunqueEsteApagado`: al RESOLVER el chat se cancelan siempre (decisión de Alex, 16-10-2026: el
 * chat resuelto sale del CRM de trabajo), con la misma regla de qué es automático.
 */
export async function cancelarAutomaticosPendientesDelContacto(input: {
  workspaceId: string;
  contactId: string;
  motivo: MotivoAntiBloqueo;
  aunqueEsteApagado?: boolean;
}): Promise<{ cancelados: number }> {
  try {
    if (!input.aunqueEsteApagado) {
      const config = await leerConfigAntiBloqueo(input.workspaceId);
      if (!config.unDueno.activo) {
        return { cancelados: 0 };
      }
    }
    const pendientes = (
      await listFollowsByContact({ workspaceId: input.workspaceId, contactId: input.contactId, limit: 100 })
    ).filter((follow) =>
      esAutomaticoPendiente({
        status: follow.status,
        clase: clasificarFollow({ name: follow.name, followRuleId: follow.followRuleId }),
      }),
    );
    for (const follow of pendientes) {
      await cancelarFollowFrenado(
        {
          ...(follow as unknown as ClaimedFollowRow),
          actions: follow.actions as unknown as Prisma.JsonValue,
        },
        input.motivo,
      );
      anotarFrenado({
        workspaceId: input.workspaceId,
        contactId: input.contactId,
        channelId: follow.channelId,
        motor: "follow",
        motivo: input.motivo,
        claveUnica: `follow:${follow.id}:${input.motivo}`,
        reglaId: follow.followRuleId,
        reglaNombre: follow.name,
        datos: { followId: follow.id, alCancelar: true },
      });
    }
    return { cancelados: pendientes.length };
  } catch (error) {
    console.error("[follows] no se pudieron cancelar los automaticos del contacto", {
      contactId: input.contactId,
      error: error instanceof Error ? error.message : String(error),
    });
    return { cancelados: 0 };
  }
}

/**
 * Revisa si los seguimientos automáticos de este contacto deben apagarse (ver dominio/apagado.ts). Si sí,
 * cancela TODOS los pendientes automáticos del contacto (sin borrar el historial), deja la nota interna
 * "Seguimientos apagados: <motivo>" en el chat y devuelve el id del chat. Si no, devuelve null.
 */
export async function apagarSiCorresponde(input: {
  workspaceId: string;
  contactId: string;
  channelId?: string | null;
  conversationId?: string | null;
  tipo: TipoDeSeguimiento;
  soloInterruptor?: boolean;
}): Promise<string | null> {
  const revision = await revisarApagadoDelChat(input);
  if (!revision) return null;
  if (input.soloInterruptor && revision.motivo.codigo !== "interruptor") return null;
  await cancelarAutomaticosPendientesDelContacto({
    workspaceId: input.workspaceId,
    contactId: input.contactId,
    motivo: "seguimientos_apagados",
    aunqueEsteApagado: true,
  });
  await anotarSeguimientosApagados({
    workspaceId: input.workspaceId,
    conversationId: revision.conversationId,
    channelId: revision.channelId,
    contactId: input.contactId,
    motivo: revision.motivo.texto,
  });
  return revision.conversationId;
}

/**
 * Las medidas anti-bloqueo de un seguimiento, antes de enviarlo. Devuelve null si puede salir.
 * Cada clase de seguimiento tiene las suyas (ver clasificarFollow).
 */
async function revisarAntiBloqueoDelFollow(
  follow: ClaimedFollowRow,
  clase: ClaseDeFollow,
): Promise<{ motivo: MotivoAntiBloqueo; reprogramarPara: Date | null; conversationId: string | null } | null> {
  const config = await leerConfigAntiBloqueo(follow.workspaceId);
  const esAutomatico = clase === "automatico";

  /*
    Chat RESUELTO (Alex, 16-10-2026): un automático no le escribe a un chat que la asesora dio por
    terminado, aunque se haya agendado después de resolverlo. Siempre, sin interruptor. Los que
    agendó una persona sí salen. Si el cliente vuelve a escribir, el chat se reabre y sale normal.
  */
  if (esAutomatico) {
    const charla = await prisma.conversation
      .findFirst({
        where: { workspaceId: follow.workspaceId, contactId: follow.contactId, ...(follow.channelId ? { channelId: follow.channelId } : {}) },
        orderBy: { lastMessageAt: "desc" },
        select: { id: true, status: true },
      })
      .catch(() => null);
    if (charla && estaResuelto(charla.status)) {
      return { motivo: "chat_resuelto", reprogramarPara: null, conversationId: charla.id };
    }
  }

  // Horario primero: lo de la noche se corre a la mañana y recién ahí se mira lo demás.
  const ahora = new Date();
  // El agente de seguimientos tiene su propio horario (dominio/horario.ts, issue 60): sus seguimientos no esperan al general.
  const delAgente = esFollowDelAgente(follow.name);
  if (!delAgente && config.horario.activo && !dentroDelHorario(ahora, config.horario)) {
    return {
      motivo: "fuera_de_horario",
      reprogramarPara: reprogramarFueraDeHorario(ahora, config.horario),
      conversationId: null,
    };
  }

  // 4. Texto vigente (solo los automáticos: los de una asesora o una campaña no tienen "definición").
  if (config.textoVigente.activo && esAutomatico) {
    const vigente = await definicionVigenteDelFollow(follow);
    if (vigente !== "no_aplica") {
      const motivo = decidirTextoVigente({ agendado: firmasDe(resolveFollowExecutionActions(follow)), vigente });
      if (motivo) {
        return { motivo, reprogramarPara: null, conversationId: null };
      }
    }
  } else if (esAutomatico && (await seguimientoDelV2EnPausa(follow))) {
    // Con la medida 4 apagada, el freno del V2 en pausa (el de definicionVigenteDelFollow) igual vale.
    return { motivo: "seguimiento_apagado", reprogramarPara: null, conversationId: null };
  }

  // 3, 1 y 5: dueño, tope y espaciado (el horario ya se miró).
  /*
    Un toque de la cadencia del seguimiento inteligente ("Inteligente: … · dia_3") sale justamente
    DESPUÉS de que la asesora escribió y el cliente se calló: "un solo dueño" no lo frena (lo decidió
    el motor por la asesora), pero el tope y el resto de las medidas sí.
  */
  const esToqueDeCadencia = (follow.name ?? "").startsWith(PREFIJO_FOLLOW_INTELIGENTE) && (follow.name ?? "").includes("· dia_");
  /*
    "Tras asesora: …" (12-10-2026): sale a propósito con el chat pausado porque escribió la asesora.
    Tampoco lo frena "un solo dueño" (sí la etapa cerrada, el tope y el resto). Si la asesora volvió a
    escribir después de que se agendó, ya no sale: su mensaje es más nuevo que el recordatorio.
  */
  const esTrasAsesora = (follow.name ?? "").startsWith(PREFIJO_FOLLOW_TRAS_ASESORA);
  /*
    "Automatización: …" (13-10-2026): nunca a Ganado / Descartado / oculto del CRM (aunque "un solo
    dueño" esté apagado), y tampoco si una persona le escribió después de agendado (ya lo atendió).
    Tope total sí; "un solo dueño" no (sale a propósito sobre chats con asesora).
  */
  const esAutomatizacion = clase === "automatizacion";
  if (esAutomatizacion) {
    const contacto = await prisma.contact
      .findUnique({ where: { id: follow.contactId }, select: { crmStage: true, excludedFromCrm: true } })
      .catch(() => null);
    if (!contacto || contacto.excludedFromCrm || contacto.crmStage === "GANADO" || contacto.crmStage === "PERDIDO") {
      return { motivo: "etapa_cerrada", reprogramarPara: null, conversationId: null };
    }
  }
  if (esTrasAsesora || esAutomatizacion) {
    const humanosDespues = await prisma.message
      .count({
        where: {
          workspaceId: follow.workspaceId,
          contactId: follow.contactId,
          ...(follow.channelId ? { channelId: follow.channelId } : {}),
          direction: "OUTBOUND",
          createdAt: { gt: follow.createdAt },
          OR: [{ rawPayload: { path: ["source"], equals: "manual" } }, { rawPayload: { path: ["source"], equals: "instance" } }],
        },
      })
      .catch(() => 0);
    if (humanosDespues > 0) return { motivo: "asesora_escribio", reprogramarPara: null, conversationId: null };
  }
  const resultado = await revisarAntiBloqueo({
    workspaceId: follow.workspaceId,
    contactId: follow.contactId,
    channelId: follow.channelId,
    medidas: { dueno: esAutomatico && !esToqueDeCadencia && !esTrasAsesora, tope: esAutomatico || esAutomatizacion, etapa: esTrasAsesora, sinHorario: delAgente },
    ahora,
  });
  return resultado.enviar ? null : resultado;
}

async function cancelarFollowFrenado(follow: ClaimedFollowRow, motivo: string, detalle?: string) {
  // El detalle es el que lee la persona en la pantalla del agente («el revisor lo frenó al enviar: ...»).
  const porque = (detalle ?? motivo).slice(0, 300);
  const now = new Date();
  const hasActionsColumn = await hasFollowActionsColumn("Follow");
  const actions = buildCancelledFollowActions({
    actions: follow.actions,
    messageType: follow.messageType,
    content: follow.content,
    mediaUrl: follow.mediaUrl,
    reason: porque,
  });
  await prisma.$executeRaw(Prisma.sql`
    UPDATE public."Follow"
    SET
      "status" = 'CANCELLED',
      "cancelledAt" = ${now},
      "executionError" = ${porque},
      "lockedAt" = NULL,
      "lockedBy" = NULL,
      ${hasActionsColumn ? Prisma.sql`"actions" = ${JSON.stringify(actions)}::jsonb,` : Prisma.empty}
      "updatedAt" = ${now}
    WHERE "id" = ${follow.id}
  `);
}

type RedactorDelFollow = (textoFijo: string, origen: string) => Promise<SeguimientoRedactado | null>;

/** El redactor no dejó salir el texto: se cancela con el motivo o se corre a la vuelta siguiente. */
class FrenoDelRedactor extends Error {
  constructor(readonly redactado: Extract<SeguimientoRedactado, { enviar: false }>) {
    super(redactado.motivo);
  }
}

/**
 * La puerta de envío de un seguimiento AUTOMÁTICO (6-nov-2026, chat 8927): justo antes de mandarlo,
 * venga de la IA, del texto agendado, del día siguiente del combo o del pie de una foto. Si promete
 * envío gratis, o llegada, pago o contraentrega que el texto agendado no dice, no sale nada: se
 * cancela y queda anotado como frenado. null = puede salir.
 */
function frenoDeLaPuerta(
  texto: string | null | undefined,
  textoAgendado: string | null | undefined,
  registro: { followId: string | null; origen: string },
): FrenoDelRedactor | null {
  if (!texto?.trim()) return null;
  const problemas = revisarAntesDeEnviar(texto, textoAgendado ?? null);
  if (!problemas.length) return null;
  console.info("[follows] la puerta de envío frenó un seguimiento automático", { ...registro, problemas });
  return new FrenoDelRedactor({
    enviar: false,
    texto: null,
    deIA: false,
    textoReemplazado: null,
    motivo: MOTIVO_PROMESA_DE_ENVIO,
    reprogramar: false,
  });
}

/**
 * Seguimientos que escuchan al cliente (parte 2): el texto de un seguimiento AUTOMÁTICO lo escribe el
 * redactor leyendo la conversación. Si el contacto no tiene chat, devuelve null y sale el texto agendado.
 *
 * Si el cliente NO respondió la bienvenida, sale sin IA (sin-respuesta-a-la-bienvenida.ts): el texto
 * del Combo Camillas en su día siguiente, o el agendado. El del combo sale UNA sola vez por Follow:
 * si tiene varias acciones de puro texto, reemplaza solo a la primera y las demás salen con su texto.
 */
function redactorDelFollow(follow: ClaimedFollowRow, actions: FollowActionRecord[]): RedactorDelFollow {
  let conversationId: string | null | undefined;
  // Si una acción de texto ya salió en una vuelta anterior, el combo ya tuvo su turno.
  let comboYaSalio = actions.some(
    (accion) => accion.status === "EXECUTED" && !accion.flowId && accion.messageType === "TEXT",
  );
  return async (textoFijo, origen) => {
    if (conversationId === undefined) {
      const charla = await prisma.conversation
        .findFirst({
          where: { workspaceId: follow.workspaceId, contactId: follow.contactId, ...(follow.channelId ? { channelId: follow.channelId } : {}) },
          orderBy: { lastMessageAt: "desc" },
          select: { id: true },
        })
        .catch(() => null);
      conversationId = charla?.id ?? null;
    }
    if (!conversationId) return null;
    const sinRespuesta = await resolverSinRespuesta({
      workspaceId: follow.workspaceId,
      conversationId,
      follow: { name: follow.name, timeType: follow.timeType, timeValue: follow.timeValue },
      textoFijo,
      origen,
    });
    if (sinRespuesta) {
      const unaVez = sinRepetirElCombo(sinRespuesta, comboYaSalio, textoFijo);
      comboYaSalio = unaVez.comboYaSalio;
      return unaVez.redactado;
    }
    return redactarSeguimientoQueEscucha({
      conversationId,
      workspaceId: follow.workspaceId,
      textoFijo,
      paso: null,
      origen,
    });
  };
}

/** Lo que pasa cuando el redactor frena: igual que los otros frenos (cancelar y anotar), o correrlo un minuto. */
async function frenarPorElRedactor(
  follow: ClaimedFollowRow,
  actions: FollowActionRecord[],
  action: FollowActionRecord,
  freno: FrenoDelRedactor,
  clase: ClaseDeFollow,
) {
  const { motivo, reprogramar } = freno.redactado;
  action.lockedAt = null;
  action.lockedBy = null;
  const reprogramarPara = reprogramar ? new Date(Date.now() + 60_000) : null;
  if (reprogramarPara) {
    await persistFollowActionProgress(follow.id, actions);
    await reprogramarFollow(follow, reprogramarPara);
  } else {
    await cancelarFollowFrenado(
      { ...follow, actions: actions as unknown as Prisma.JsonValue },
      motivo as MotivoDelRedactor,
    );
  }
  anotarFrenado({
    workspaceId: follow.workspaceId,
    contactId: follow.contactId,
    channelId: follow.channelId,
    motor: "follow",
    motivo,
    claveUnica: `follow:${follow.id}:${motivo}`,
    reglaId: follow.followRuleId,
    reglaNombre: follow.name,
    reprogramadoPara: reprogramarPara,
    datos: { followId: follow.id, clase },
  });
  return { ok: true as const, executionError: null, frenado: motivo };
}

class FrenoDelRevisor extends Error {}

/** El revisor al enviar no lo deja salir: se cancela (no se borra) y queda anotado. */
async function frenarPorElRevisor(
  follow: ClaimedFollowRow,
  actions: FollowActionRecord[],
  action: FollowActionRecord,
  problema: string,
  clase: ClaseDeFollow,
) {
  action.lockedAt = null;
  action.lockedBy = null;
  console.info("[follows] el revisor frenó un seguimiento al enviar", { followId: follow.id, problema });
  await cancelarFollowFrenado({ ...follow, actions: actions as unknown as Prisma.JsonValue }, "revisor_al_enviar", `el revisor lo frenó al enviar: ${problema}`);
  anotarFrenado({
    workspaceId: follow.workspaceId,
    contactId: follow.contactId,
    channelId: follow.channelId,
    motor: "follow",
    motivo: "revisor_al_enviar",
    claveUnica: `follow:${follow.id}:revisor_al_enviar`,
    reglaId: follow.followRuleId,
    reglaNombre: follow.name,
    datos: { followId: follow.id, clase, problema },
  });
  return { ok: true as const, executionError: null, frenado: "revisor_al_enviar" as const };
}

async function executeFollowRecord(follow: ClaimedFollowRow) {
  /*
    Anti-bloqueo (ver lib/anti-bloqueo): horario, texto vigente, un solo dueño, tope total y
    espaciado. Cada medida tiene su interruptor y vienen apagadas: así, esto no cambia nada hasta
    que Alex las prenda. Si la revisión falla (base caída), se sigue como antes.
  */
  const clase = clasificarFollow({ name: follow.name, followRuleId: follow.followRuleId });
  /*
    Orden del dueño al agente de seguimientos (18-12-2026): la manda el agente, con SUS candados (horario, uno por clienta al
    día, no si la clienta escribió...). Import dinámico: ordenes.ts importa este archivo.
  */
  if (clase === "orden") {
    const { enviarMensajeDeOrden } = await import("@/features/agente-de-seguimiento/servicios/ordenes");
    const acciones = resolveFollowExecutionActions(follow);
    const salida = await enviarMensajeDeOrden({ followId: follow.id, workspaceId: follow.workspaceId, texto: acciones[0]?.content ?? follow.content });
    if (salida.resultado === "reprogramado") {
      await reprogramarFollow(follow, salida.para);
      return { ok: true as const, executionError: null, frenado: "reprogramado" };
    }
    if (salida.resultado === "cancelado") {
      await cancelarFollowFrenado(follow, salida.motivo);
      return { ok: true as const, executionError: null, frenado: salida.motivo };
    }
    const ahora = new Date().toISOString();
    await finalizeFollowExecution(follow.id, acciones.map((accion) => ({ ...accion, status: "EXECUTED" as const, executedAt: ahora, executionError: null })), null);
    return { ok: true as const, executionError: null };
  }
  /*
    Con el agente APAGADO tampoco sale lo que él dejó programado (issue 67, 22-12-2026: siguieron saliendo después de
    apagarlo). Se cancela, no se borra.
  */
  if (esFollowDelAgente(follow.name) && !(await agenteDeSeguimientoActivo(follow.workspaceId))) {
    await cancelarFollowFrenado(follow, "agente_de_seguimiento_apagado");
    return { ok: true as const, executionError: null, frenado: "agente_de_seguimiento_apagado" as const };
  }
  /*
    Agente de seguimientos (T-1277): con él PRENDIDO, los seguimientos automáticos viejos (el menú Seguimientos, los de
    producto y paso, tras asesora, inteligentes) se apagan para que la clienta nunca reciba dos mensajes. Se cancelan,
    no se borran. Los que agendó una persona y las campañas siguen como siempre. Con el agente apagado esto no hace nada.
  */
  if (
    (clase === "automatico" || clase === "reactivacion" || clase === "automatizacion") &&
    (await agenteDeSeguimientoActivo(follow.workspaceId))
  ) {
    await cancelarFollowFrenado(follow, "agente_de_seguimiento");
    return { ok: true as const, executionError: null, frenado: "agente_de_seguimiento" as const };
  }
  let antiBloqueo: Awaited<ReturnType<typeof revisarAntiBloqueoDelFollow>> = null;
  try {
    /*
      Seguimiento inteligente (apagado por defecto): con el motor ACTIVO, un automático genérico no
      sale encima de una tarea humana, un lead caliente o dormido, ni a un cliente de fuera de
      Colombia; a un Frío que maneja el motor se le reemplaza por el mensaje útil. Ver
      features/seguimiento-inteligente/servicios/convivencia.ts.
    */
    /*
      "Etapa <paso> · día siguiente" (re-armado en cada silencio, 13-10-2026): además de todo lo de
      abajo, no sale con el interruptor apagado, el chat pausado, la etapa cerrada, un chat que el
      V3 nunca atendió o si después se agendó un "Tras asesora". Ver seguimiento-inteligente/dominio/dia-siguiente.ts.
    */
    const frenoDiaSiguiente = await revisarDiaSiguienteAlEnviar(follow);
    if (frenoDiaSiguiente) antiBloqueo = { motivo: frenoDiaSiguiente, reprogramarPara: null, conversationId: null };
    if (!antiBloqueo && clase === "automatico") {
      const motivo = await revisarConvivencia({
        workspaceId: follow.workspaceId,
        contactId: follow.contactId,
        channelId: follow.channelId,
        motor: "follow",
        reglaId: follow.followRuleId,
        nombre: follow.name,
      });
      if (motivo) antiBloqueo = { motivo, reprogramarPara: null, conversationId: null };
    }
    /*
      Seguimientos apagados (28-10-2026): interruptor del chat, etapa de venta, el cliente confirmó la compra,
      la asesora escribió a mano (solo los del paso/producto) o prometió enviar algo (solo "Tras asesora").
      Cancela TODOS los pendientes automáticos del contacto y deja la nota interna en el chat. Ver dominio/apagado.ts.
    */
    if (!antiBloqueo && (clase === "automatico" || clase === "reactivacion" || clase === "automatizacion")) {
      const apagado = await apagarSiCorresponde({
        workspaceId: follow.workspaceId,
        contactId: follow.contactId,
        channelId: follow.channelId,
        tipo: clase === "automatico" ? tipoDeSeguimiento(follow) : "otro",
        // Una "Automatización" o la reactivación son decisión de una persona: solo las frena el interruptor.
        soloInterruptor: clase !== "automatico",
      });
      if (apagado) antiBloqueo = { motivo: "seguimientos_apagados", reprogramarPara: null, conversationId: apagado };
    }
    antiBloqueo ??= await revisarAntiBloqueoDelFollow(follow, clase);
  } catch (error) {
    console.error("[follows] fallo la revision anti-bloqueo; se sigue como antes", {
      followId: follow.id,
      error: error instanceof Error ? error.message : String(error),
    });
  }
  if (antiBloqueo) {
    const reprogramarPara =
      MOTIVOS_QUE_REPROGRAMAN.includes(antiBloqueo.motivo) && antiBloqueo.reprogramarPara
        ? antiBloqueo.reprogramarPara
        : null;
    if (reprogramarPara) {
      await reprogramarFollow(follow, reprogramarPara);
    } else {
      await cancelarFollowFrenado(follow, antiBloqueo.motivo);
    }
    anotarFrenado({
      workspaceId: follow.workspaceId,
      conversationId: antiBloqueo.conversationId,
      contactId: follow.contactId,
      channelId: follow.channelId,
      motor: "follow",
      motivo: antiBloqueo.motivo,
      claveUnica: `follow:${follow.id}:${antiBloqueo.motivo}`,
      reglaId: follow.followRuleId,
      reglaNombre: follow.name,
      reprogramadoPara: reprogramarPara,
      datos: { followId: follow.id, clase },
    });
    return { ok: true as const, executionError: null, frenado: antiBloqueo.motivo };
  }

  // Ni un tercero seguido sin respuesta (el freno "no leido" solo si su interruptor esta prendido).
  const freno = await revisarFrenoDeAutomatico({
    workspaceId: follow.workspaceId,
    contactId: follow.contactId,
    channelId: follow.channelId,
  });
  if (!freno.enviar) {
    await cancelarFollowFrenado(follow, freno.motivo);
    // Se mide tambien el freno de siempre: es la linea de base del antes/despues.
    anotarFrenado({
      workspaceId: follow.workspaceId,
      contactId: follow.contactId,
      channelId: follow.channelId,
      motor: "follow",
      motivo: freno.motivo,
      claveUnica: `follow:${follow.id}:${freno.motivo}`,
      reglaId: follow.followRuleId,
      reglaNombre: follow.name,
      datos: { followId: follow.id, clase },
    });
    return { ok: true as const, executionError: null, frenado: freno.motivo };
  }

  /*
    Chat de la asesora (tarjeta 8yvjdvpw, 27-11-2026): ningún automático le escribe a un chat que ya
    atiende una persona (pausado, o asignado y ya le escribió alguien). Vale para todas las clases
    (Etapa, Sin responder, Inteligente, Tras asesora, campañas, automatizaciones y reactivación),
    salvo los que agendó una persona a mano. Si no se puede leer, no sale.
  */
  if (clase !== "humano") {
    const delChat = await esChatDeLaAsesoraDelContacto({
      workspaceId: follow.workspaceId,
      contactId: follow.contactId,
      channelId: follow.channelId,
    });
    if (delChat.deLaAsesora) {
      const motivo: MotivoAntiBloqueo = "chat_de_la_asesora";
      await cancelarFollowFrenado(follow, motivo);
      anotarFrenado({
        workspaceId: follow.workspaceId,
        conversationId: delChat.conversationId,
        contactId: follow.contactId,
        channelId: follow.channelId,
        motor: "follow",
        motivo,
        claveUnica: `follow:${follow.id}:${motivo}`,
        reglaId: follow.followRuleId,
        reglaNombre: follow.name,
        datos: { followId: follow.id, clase },
      });
      return { ok: true as const, executionError: null, frenado: motivo };
    }
  }

  const actions = resolveFollowExecutionActions(follow);
  const workerId = follow.lockedBy || randomUUID();
  const actionErrors: Array<{ order: number; message: string }> = [];
  let lineaUsada: string | null = follow.channelId;
  /*
    Seguimientos que escuchan al cliente: ya pasaron TODOS los frenos de arriba. Solo los automáticos;
    los de una persona, las campañas y las automatizaciones salen con su texto de siempre.
  */
  const redactar = clase === "automatico" ? redactorDelFollow(follow, actions) : null;

  for (const action of actions) {
    if (action.status !== "PENDING") {
      continue;
    }

    const now = new Date().toISOString();
    action.lockedAt = now;
    action.lockedBy = workerId;
    await persistFollowActionProgress(follow.id, actions);

    try {
      if (action.flowId) {
        await enviarFlujoDelSeguimiento({
          workspaceId: follow.workspaceId,
          contactId: follow.contactId,
          channelId: follow.channelId,
          flowId: action.flowId,
          redactar,
          puerta: clase === "automatico",
          followId: follow.id,
          revisarAlEnviar: esFollowDelAgente(follow.name),
        });
        action.status = "EXECUTED";
        action.executedAt = new Date().toISOString();
        action.executionError = null;
        action.lockedAt = null;
        action.lockedBy = null;
        await persistFollowActionProgress(follow.id, actions);
        continue;
      }

      // Solo los de puro texto: un seguimiento con foto, audio o documento sale igual que siempre.
      const redactado =
        redactar && action.messageType === "TEXT" && !action.mediaUrl?.trim() && action.content?.trim()
          ? await redactar(action.content.trim(), "follow")
          : null;
      if (redactado && !redactado.enviar) throw new FrenoDelRedactor(redactado);
      const contenido = redactado?.enviar ? redactado.texto : action.content;
      // La puerta de envío: también cubre el texto sin IA y el pie de una foto o video.
      if (clase === "automatico") {
        const freno = frenoDeLaPuerta(contenido, action.content, { followId: follow.id, origen: "follow" });
        if (freno) throw freno;
      }
      // Lo que programó el agente se revisa otra vez al salir (issue 67).
      if (esFollowDelAgente(follow.name)) {
        const problema = revisarPuertaDelAgente(contenido ?? "", "")[0]
          ?? (await revisarTextosAlEnviar({ workspaceId: follow.workspaceId, contactId: follow.contactId, textos: [contenido], fotosYCiudad: { llevaFotos: action.messageType !== "TEXT" } }));
        if (problema) return frenarPorElRevisor(follow, actions, action, problema, clase);
      }

      const sendResult = await sendFollowMessage({
        workspaceId: follow.workspaceId,
        contactId: follow.contactId,
        channelId: follow.channelId,
        messageType: action.messageType,
        content: contenido,
        mediaUrl: action.mediaUrl,
      });
      lineaUsada = sendResult.channel.id;

      // El mensaje ya se envió a WhatsApp; persistirlo en la conversación es lo que lo
      // hace visible en la vista de chats. Si esta escritura falla NO marcamos la acción
      // como fallida (provocaría un reenvío duplicado), solo lo registramos.
      try {
        await persistFollowMessage({
          workspaceId: follow.workspaceId,
          contactId: follow.contactId,
          messageType: action.messageType,
          content: contenido,
          mediaUrl: action.mediaUrl,
          result: sendResult,
          marca: marcaDelSeguimiento(redactado),
          followId: follow.id,
        });
      } catch (persistError) {
        console.error("[follows] No se pudo persistir el mensaje de seguimiento en chats", {
          followId: follow.id,
          actionOrder: action.order,
          error: persistError,
        });
      }

      action.status = "EXECUTED";
      action.executedAt = new Date().toISOString();
      action.executionError = null;
      action.lockedAt = null;
      action.lockedBy = null;
    } catch (error) {
      if (error instanceof FrenoDelRevisor) {
        return frenarPorElRevisor(follow, actions, action, error.message, clase);
      }
      if (error instanceof FrenoDelRedactor) {
        return frenarPorElRedactor(follow, actions, action, error, clase);
      }
      const errorMessage = buildExecutionErrorMessage(error);
      action.status = "FAILED";
      action.executionError = errorMessage;
      action.executedAt = null;
      action.lockedAt = null;
      action.lockedBy = null;
      actionErrors.push({ order: action.order, message: errorMessage });
    }

    await persistFollowActionProgress(follow.id, actions);
  }

  const executionError = buildExecutionErrorSummary(actionErrors);
  await finalizeFollowExecution(follow.id, actions, executionError);
  // Embudo F1: solo mide (en segundo plano, no lanza). Cuenta si salió al menos una acción.
  const salieron = actions.filter((action) => action.status === "EXECUTED").length;
  if (salieron > 0) {
    // Espaciado: el próximo automático de esta línea espera (solo si la medida está prendida).
    await marcarEnvioAutomatico({ workspaceId: follow.workspaceId, lineaId: lineaUsada });
    registrarSeguimientoEnviado({
      workspaceId: follow.workspaceId,
      contactId: follow.contactId,
      channelId: follow.channelId,
      motor: "follow",
      reglaId: follow.followRuleId,
      reglaNombre: follow.name,
      datos: { followId: follow.id, acciones: salieron, clase },
    });
    /*
      Un envío de una AUTOMATIZACIÓN que salió: si el lead tenía vencida la tarea de la Recuperación
      72 h, queda hecha (sale de las listas de llamadas). Import dinámico: recuperacion.ts importa
      este archivo. No lanza.
    */
    if (clase === "automatizacion") {
      const nombre = (follow.name ?? "").replace(/^Automatización:\s*/, "").replace(/\s*#[A-Za-z0-9-]+$/, "");
      await import("@/features/seguimiento-inteligente/servicios/recuperacion")
        .then(({ cerrarRecuperacionPorAutomatizacion }) =>
          cerrarRecuperacionPorAutomatizacion({
            workspaceId: follow.workspaceId,
            contactId: follow.contactId,
            channelId: follow.channelId,
            automatizacion: nombre || "automatización",
          }),
        )
        .catch(() => false);
    }
  }
  return { ok: true as const, executionError };
}

export async function executePendingFollows(input: {
  workspaceId?: string;
  limit?: number;
  workerId?: string;
}) {
  const workerId = input.workerId?.trim() || randomUUID();
  const limit = Math.max(1, Math.min(100, input.limit ?? 25));
  const claimed = await claimDueFollowsForExecution({
    workspaceId: input.workspaceId,
    limit,
    workerId,
  });

  const results: Array<{ followId: string; ok: boolean; error?: string }> = [];
  let warningCount = 0;
  for (const follow of claimed) {
    const result = await executeFollowRecord(follow);
    if (result.executionError) {
      warningCount += 1;
    }
    results.push({
      followId: follow.id,
      ok: result.ok,
      error: result.executionError ?? undefined,
    });
  }

  return {
    claimed: claimed.length,
    executed: results.filter((item) => item.ok).length,
    failed: results.filter((item) => !item.ok).length,
    warnings: warningCount,
    results,
  };
}

export async function getFollowOverview(input: {
  workspaceId: string;
  contactId?: string;
}) {
  const hasNameColumn = await hasFollowNameColumn();
  const hasActionsColumn = await hasFollowActionsColumn("Follow");
  const [rules, follows] = await Promise.all([
    listFollowRulesByWorkspace(input.workspaceId),
    input.contactId
      ? listFollowsByContact({ workspaceId: input.workspaceId, contactId: input.contactId, limit: 50 })
      : prisma.$queryRaw<RawFollowRow[]>(Prisma.sql`
          SELECT
            f."id",
            f."workspaceId",
            f."contactId",
            ${hasNameColumn ? Prisma.sql`f."name",` : Prisma.sql`NULL::text AS "name",`}
            f."followRuleId",
            f."channelId",
            f."timeType",
            f."timeValue",
            f."executeAt",
            f."messageType",
            f."content",
            f."mediaUrl",
            ${hasActionsColumn ? Prisma.sql`f."actions",` : Prisma.sql`NULL::jsonb AS "actions",`}
            f."status",
            f."provider",
            f."cancelOnActivity",
            f."executionError",
            f."executedAt",
            f."cancelledAt",
            f."lockedAt",
            f."lockedBy",
            f."createdAt",
            f."updatedAt",
            fr."id" AS "followRule__id",
            fr."name" AS "followRule__name",
            fr."sourceType" AS "followRule__sourceType",
            fr."sourceId" AS "followRule__sourceId",
            c."id" AS "channel__id",
            c."name" AS "channel__name",
            c."provider" AS "channel__provider",
            c."status" AS "channel__status",
            c."evolutionInstanceName" AS "channel__evolutionInstanceName"
          FROM public."Follow" f
          LEFT JOIN public."FollowRule" fr ON fr."id" = f."followRuleId"
          LEFT JOIN public."WhatsAppChannel" c ON c."id" = f."channelId"
          WHERE f."workspaceId" = ${input.workspaceId}
          ORDER BY f."executeAt" DESC, f."createdAt" DESC
          LIMIT 50
        `).then((rows) => rows.map(mapFollowRow)),
  ]);

  const counts = input.contactId
    ? await countFollowsByContact({
        workspaceId: input.workspaceId,
        contactId: input.contactId,
      })
    : {
        total: toCount((await prisma.$queryRaw<Array<{ total: number | string | bigint }>>(Prisma.sql`
          SELECT COUNT(*)::int AS "total"
          FROM public."Follow"
          WHERE "workspaceId" = ${input.workspaceId}
        `))[0]?.total ?? 0),
        pending: toCount((await prisma.$queryRaw<Array<{ pending: number | string | bigint }>>(Prisma.sql`
          SELECT COUNT(*)::int AS "pending"
          FROM public."Follow"
          WHERE "workspaceId" = ${input.workspaceId} AND "status" = 'PENDING'
        `))[0]?.pending ?? 0),
        executed: toCount((await prisma.$queryRaw<Array<{ executed: number | string | bigint }>>(Prisma.sql`
          SELECT COUNT(*)::int AS "executed"
          FROM public."Follow"
          WHERE "workspaceId" = ${input.workspaceId} AND "status" = 'EXECUTED'
        `))[0]?.executed ?? 0),
        cancelled: toCount((await prisma.$queryRaw<Array<{ cancelled: number | string | bigint }>>(Prisma.sql`
          SELECT COUNT(*)::int AS "cancelled"
          FROM public."Follow"
          WHERE "workspaceId" = ${input.workspaceId} AND "status" = 'CANCELLED'
        `))[0]?.cancelled ?? 0),
      };

  return {
    rules,
    follows,
    counts,
  };
}

export async function resolveFollowSourceLabel(input: {
  workspaceId: string;
  sourceType: FollowSourceType;
  sourceId?: string | null;
}) {
  const sourceId = normalizeText(input.sourceId);

  if (!sourceId) {
    if (input.sourceType === "MANUAL") return "Manual";
    if (input.sourceType === "AGENT_NODE") return "Agente V2";
    return "Sin origen";
  }

  if (input.sourceType === "CRM_STAGE") {
    return sourceId;
  }

  if (input.sourceType === "TAG") {
    const tag = await prisma.tag.findFirst({
      where: {
        id: sourceId,
        workspaceId: input.workspaceId,
      },
      select: {
        name: true,
      },
    });

    return tag?.name?.trim() || sourceId;
  }

  if (input.sourceType === "PRODUCT") {
    const product = await prisma.product.findFirst({
      // De este negocio: un id de otro catalogo no puede poner su nombre en un seguimiento ajeno.
      where: { id: sourceId, workspaceId: input.workspaceId },
      select: {
        name: true,
      },
    });

    return product?.name?.trim() || sourceId;
  }

  if (input.sourceType === "FLOW") {
    const flowItems = await getCreatedFlowItems({
      workspaceId: input.workspaceId,
      includeOfficialApi: true,
    });
    const matchedFlow = flowItems.find((item) => item.id === sourceId);
    return matchedFlow?.title?.trim() || sourceId;
  }

  return sourceId;
}

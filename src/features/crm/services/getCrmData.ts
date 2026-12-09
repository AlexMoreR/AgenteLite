import { Prisma } from "@prisma/client";
import { contactosInternos } from "@/features/chats/services/contactos-internos";
import { saleDelKanban } from "@/lib/chat-resuelto";
import { idsExcluidos, leerKanbanConfig } from "@/lib/kanban-config";
import { prisma } from "@/lib/prisma";
import { getContactTags } from "@/lib/chat-conversation-summary";
import { enmascararSiEsTelefono, enmascararTelefono } from "@/lib/modo-monitoreo";
import { groupCrmRecordsByStage, sortCrmRecords } from "../domain/crm-config";
import type { CrmData, CrmRecord } from "../types";

type GetCrmDataInput = {
  // El workspace ya resuelto y autorizado por la capa de acceso (filtra isActive).
  // Antes esto re-resolvia el workspace por su cuenta y podia diferir del resto de la app.
  workspaceId: string;
  workspaceName: string;
  /**
   * Cuando viene, el informe deja de ser el del NEGOCIO y pasa a ser el de esa persona: solo
   * sus leads. Una asesora abriendo el informe veia los numeros de toda la empresa, que no le
   * dicen nada sobre su propio trabajo (y de paso le mostraban las ventas de las demas).
   */
  assignedToUserId?: string | null;
  /** Solo los leads con chat en estos canales (la monitora ve el canal que monitorea). */
  channelIds?: string[] | null;
  /** Solo para el Kanban: los contactos que tengan esta etiqueta (tablero filtrado por etiqueta). */
  etiquetaId?: string | null;
  /** Tapar los telefonos desde aca, no en pantalla. Ver `modo-monitoreo.ts`. */
  enmascararTelefonos?: boolean;
};

function filtroDeConversaciones(assignedToUserId: string | null, channelIds: string[] | null) {
  if (!assignedToUserId && !channelIds) {
    return {};
  }
  // En un solo `some`: el lead tiene que tener UNA conversacion que cumpla las dos cosas.
  return {
    conversations: {
      some: {
        ...(assignedToUserId ? { assignedToUserId } : {}),
        ...(channelIds ? { channelId: { in: channelIds } } : {}),
      },
    },
  };
}

function getContactDisplayName(contact: { name: string | null; phoneNumber: string }) {
  return contact.name?.trim() || contact.phoneNumber;
}

function getContactLastActivity(contact: {
  updatedAt: Date;
  conversations: Array<{ lastMessageAt: Date | null; updatedAt: Date }>;
}) {
  const latestConversation = contact.conversations[0] ?? null;

  return latestConversation?.lastMessageAt ?? latestConversation?.updatedAt ?? contact.updatedAt;
}

const CRM_DETAIL_MAX_LENGTH = 300;

function truncateDetail(text: string) {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length <= CRM_DETAIL_MAX_LENGTH) {
    return normalized;
  }

  return `${normalized.slice(0, CRM_DETAIL_MAX_LENGTH - 1).trimEnd()}…`;
}

// Cantidad de mensajes del transcript de respaldo. Antes se pedian 40 POR contacto DENTRO de la
// consulta principal (cargaba ~4000 mensajes para usarlos en un puñado de casos y estresaba la
// base). Ahora el transcript se trae aparte, solo para los contactos que lo necesitan.
const TRANSCRIPT_MESSAGE_COUNT = 6;

function resolveContactDetail(input: { aiSummary: string | null; notes: string | null; transcript?: string }) {
  // Prioridad: resumen IA del historial (generado en el webhook) -> nota manual -> transcript -> fallback.
  const aiSummary = input.aiSummary?.trim();
  if (aiSummary) {
    return truncateDetail(aiSummary);
  }

  const note = input.notes?.trim();
  if (note) {
    return truncateDetail(note);
  }

  if (input.transcript) {
    return truncateDetail(input.transcript);
  }

  return "Sin detalle registrado";
}

/**
 * Transcript de respaldo SOLO para los contactos sin resumen IA ni nota (el unico caso donde se
 * usa). Antes la consulta principal cargaba 40 mensajes de CADA contacto aunque casi ninguno los
 * usara; con 382 contactos eran ~4000 mensajes por carga del CRM, y eso pesaba sobre la base cada
 * vez que las asesoras la abrian. Medido: baja la consulta del CRM de ~3.1s a ~1.2s y de ~4000
 * mensajes a ~130. Devuelve un mapa conversationId -> texto del transcript.
 */
async function buildContactTranscripts(
  contacts: Array<{
    aiSummary: string | null;
    notes: string | null;
    conversations: Array<{ id: string }>;
  }>,
) {
  const conversationIds = contacts
    .filter((contact) => !(contact.aiSummary?.trim() || contact.notes?.trim()))
    .map((contact) => contact.conversations[0]?.id)
    .filter((id): id is string => Boolean(id));

  if (conversationIds.length === 0) {
    return new Map<string, string>();
  }

  /*
    Solo los ultimos N de CADA chat, en la base. Antes se traian TODOS los mensajes de estos chats
    y se tiraban en JS todos menos 6: con historiales largos eran miles de filas armadas en Node
    para nada. El LATERAL entra por el indice (conversationId, createdAt) y se detiene en N.
    Mismo filtro y mismo orden que antes, asi que la tarjeta sale igual.
  */
  const messages = await prisma.$queryRaw<
    Array<{ conversationId: string; content: string | null; direction: "INBOUND" | "OUTBOUND" }>
  >(Prisma.sql`
    SELECT x."conversationId", x."content", x."direction"
    FROM unnest(${[...new Set(conversationIds)]}::text[]) AS c(id)
    CROSS JOIN LATERAL (
      SELECT m."conversationId", m."content", m."direction"::text AS "direction", m."createdAt", m."id"
      FROM "Message" m
      WHERE m."conversationId" = c.id
        AND m."type"::text <> 'SYSTEM'
        AND m."content" IS NOT NULL
      ORDER BY m."createdAt" DESC, m."id" DESC
      LIMIT ${TRANSCRIPT_MESSAGE_COUNT}
    ) x
    ORDER BY x."createdAt" DESC, x."id" DESC
  `);

  // Los mensajes vienen del mas reciente al mas viejo: tomamos los primeros N por conversacion.
  const byConversation = new Map<string, Array<{ content: string | null; direction: "INBOUND" | "OUTBOUND" }>>();
  for (const message of messages) {
    const list = byConversation.get(message.conversationId) ?? [];
    if (list.length < TRANSCRIPT_MESSAGE_COUNT) {
      list.push(message);
      byConversation.set(message.conversationId, list);
    }
  }

  const transcripts = new Map<string, string>();
  for (const [conversationId, list] of byConversation) {
    const text = list
      .slice()
      .reverse() // a orden cronologico
      .map((message) => `${message.direction === "INBOUND" ? "Cliente" : "Bot"}: ${message.content!.trim()}`)
      .join(" · ");
    if (text) {
      transcripts.set(conversationId, text);
    }
  }

  return transcripts;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function readString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function normalizeOriginLabel(value: string): CrmRecord["origin"] {
  const normalized = value.trim().toLowerCase();

  if (/(marketplace|market place|market-place)/i.test(normalized)) {
    return "MARKETPLACE";
  }

  if (/(recomendad|referid|referenc|sugerid)/i.test(normalized)) {
    return "RECOMENDADO";
  }

  // Página web: va antes de facebook/meta para que crmOrigin "web" (lo guarda el webhook web)
  // no caiga en GENERICO ni lo atrape otra regla.
  if (normalized === "web" || normalized.includes("magilus.com") || /p[aá]gina web/i.test(normalized)) {
    return "WEB";
  }

  if (/(facebook|meta ads|meta|ads)/i.test(normalized)) {
    return "FACEBOOK";
  }

  return "GENERICO";
}

function getContactOriginFromMetadata(metadata: unknown): CrmRecord["origin"] {
  if (!isRecord(metadata)) {
    return "GENERICO";
  }

  const explicitOrigin =
    readString(metadata.crmOrigin) ||
    readString(metadata.origin) ||
    readString(metadata.leadOrigin) ||
    readString(metadata.source) ||
    readString(metadata.sourceType) ||
    readString(metadata.campaign) ||
    readString(metadata.campaignSource) ||
    readString(metadata.marketingSource) ||
    readString(metadata.sourceApp);

  return explicitOrigin ? normalizeOriginLabel(explicitOrigin) : "GENERICO";
}

function getContactCollapsedState(metadata: unknown) {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return false;
  }

  const value = (metadata as { crmKanbanCollapsed?: unknown }).crmKanbanCollapsed;
  return value === true;
}

/**
 * Chat del canal de API OFICIAL de cada contacto, para los que NO tienen chat del canal viejo.
 *
 * Un cliente que escribio al numero nuevo no tiene fila en Conversation: su chat vive en
 * OfficialApiConversation. Sin esto, su ficha en el Kanban salia sin boton "Abrir chat" -- la
 * asesora veia el lead pero no tenia como escribirle sin ir a buscarlo a mano a la bandeja.
 */
async function getOfficialChatKeysByCrmContact(workspaceId: string, contactIds: string[]) {
  const mapa = new Map<string, string>();
  if (contactIds.length === 0) {
    return mapa;
  }

  try {
    const filas = await prisma.$queryRaw<Array<{ crmContactId: string; conversationId: string }>>`
      SELECT DISTINCT ON (ct."crmContactId")
        ct."crmContactId" AS "crmContactId",
        c."id" AS "conversationId"
      FROM "OfficialApiContact" ct
      INNER JOIN "OfficialApiConversation" c ON c."contactId" = ct."id"
      INNER JOIN "OfficialApiClientConfig" cfg ON cfg."id" = ct."configId"
      WHERE cfg."workspaceId" = ${workspaceId}
        AND ct."crmContactId" IN (${Prisma.join(contactIds)})
      ORDER BY ct."crmContactId", c."lastMessageAt" DESC NULLS LAST, c."updatedAt" DESC
    `;

    for (const fila of filas) {
      mapa.set(fila.crmContactId, fila.conversationId);
    }
  } catch (error) {
    // Nunca puede tumbar el CRM: sin esto solo falta el boton de abrir chat.
    console.error("[crm] no se pudieron resolver los chats del canal oficial", error);
  }

  return mapa;
}

/**
 * Quien es del equipo y la configuracion del Kanban, pedidos UNA vez por carga. Si la consulta del
 * equipo falla se sigue sin esa parte: el CRM se muestra como antes y no se cae.
 */
function cargarExclusiones(workspaceId: string) {
  return [
    contactosInternos(workspaceId).catch((error) => {
      console.error("[crm] no se pudo saber quien es del equipo; se muestra sin esa exclusion", error);
      return null;
    }),
    leerKanbanConfig(workspaceId),
  ] as const;
}

/** Saca del Kanban y del Registro al equipo y a los numeros excluidos, ANTES de armar columnas y contadores. */
function sacarExcluidos<T extends { id: string; phoneNumber: string }>(
  contactos: T[],
  internos: Awaited<ReturnType<typeof contactosInternos>> | null,
  config: Awaited<ReturnType<typeof leerKanbanConfig>>,
): T[] {
  const fuera = idsExcluidos({ internos, config, contactos });
  return fuera.size === 0 ? contactos : contactos.filter((contacto) => !fuera.has(contacto.id));
}

export async function getCrmData({
  workspaceId,
  workspaceName,
  assignedToUserId = null,
  channelIds = null,
  enmascararTelefonos = false,
}: GetCrmDataInput): Promise<CrmData | null> {
  const [contactosCrudos, internos, kanbanConfig] = await Promise.all([
  prisma.contact.findMany({
    where: {
      workspaceId,
      // Los contactos marcados como ocultos (proveedores, personales, etc.) no entran al CRM.
      excludedFromCrm: false,
      ...filtroDeConversaciones(assignedToUserId, channelIds),
    },
    orderBy: [{ updatedAt: "desc" }],
    select: {
      id: true,
      name: true,
      phoneNumber: true,
      avatarUrl: true,
      notes: true,
      aiSummary: true,
      metadata: true,
      crmStage: true,
      lostReason: true,
      wonAt: true,
      wonQuoteRef: true,
      createdAt: true,
      updatedAt: true,
      ContactTag: {
        select: {
          Tag: {
            select: {
              name: true,
              color: true,
            },
          },
        },
      },
      conversations: {
        orderBy: [{ lastMessageAt: "desc" }, { updatedAt: "desc" }],
        take: 1,
        select: {
          id: true,
          lastMessageAt: true,
          updatedAt: true,
        },
      },
    },
  }),
  ...cargarExclusiones(workspaceId),
  ]);
  const rawContacts = sacarExcluidos(contactosCrudos, internos, kanbanConfig);

  const transcripts = await buildContactTranscripts(rawContacts);
  // Solo para los que NO tienen chat del canal viejo: son los unicos que pueden necesitarlo.
  const chatsOficiales = await getOfficialChatKeysByCrmContact(
    workspaceId,
    rawContacts.filter((contact) => !contact.conversations[0]?.id).map((contact) => contact.id),
  );

  const records: CrmRecord[] = rawContacts.map((contact) => ({
    id: contact.id,
    number: enmascararTelefonos ? enmascararTelefono(contact.phoneNumber) : contact.phoneNumber,
    avatarUrl: contact.avatarUrl,
    name: enmascararTelefonos ? enmascararSiEsTelefono(getContactDisplayName(contact)) : getContactDisplayName(contact),
    // En GANADO la fecha mostrada es la de la VENTA (wonAt), no la última actividad. En el resto
    // de etapas sigue siendo la última actividad (cuándo se movió/habló por última vez).
    date: (contact.crmStage === "GANADO" && contact.wonAt ? contact.wonAt : getContactLastActivity(contact)).toISOString(),
    enteredAt: contact.createdAt.toISOString(),
    tags: getContactTags(contact.ContactTag.map((item) => item.Tag)),
    detail: resolveContactDetail({
      aiSummary: contact.aiSummary,
      notes: contact.notes,
      transcript: transcripts.get(contact.conversations[0]?.id ?? ""),
    }),
    status: (contact.crmStage as CrmRecord["status"]) ?? "NUEVO",
    lostReason: contact.lostReason ?? null,
    wonQuoteRef: contact.wonQuoteRef ?? null,
    conversationId: contact.conversations[0]?.id ?? null,
    chatKey: contact.conversations[0]?.id
      ? `agent:${contact.conversations[0].id}`
      : chatsOficiales.get(contact.id)
        ? `official:${chatsOficiales.get(contact.id)}`
        : null,
    isCollapsed: getContactCollapsedState(contact.metadata),
    origin: getContactOriginFromMetadata(contact.metadata),
  }));

  const sortedRecords = sortCrmRecords(records);
  const columns = groupCrmRecordsByStage(sortedRecords);
  const active = sortedRecords.filter((record) => record.status !== "GANADO" && record.status !== "PERDIDO").length;
  const won = sortedRecords.filter((record) => record.status === "GANADO").length;
  const lost = sortedRecords.filter((record) => record.status === "PERDIDO").length;

  return {
    workspaceName,
    records: sortedRecords,
    columns,
    stats: {
      total: sortedRecords.length,
      active,
      won,
      lost,
    },
    generatedAt: new Date().toISOString(),
  };
}

export async function getCrmKanbanData({
  workspaceId,
  workspaceName,
  assignedToUserId = null,
  channelIds = null,
  enmascararTelefonos = false,
  etiquetaId = null,
}: GetCrmDataInput): Promise<CrmData | null> {
  const [contactosCrudos, internos, kanbanConfig] = await Promise.all([
  prisma.contact.findMany({
    where: {
      workspaceId,
      // Los contactos marcados como ocultos (proveedores, personales, etc.) no entran al CRM.
      excludedFromCrm: false,
      // Para una asesora, el kanban es SU embudo. Ver los 1146 del negocio no le sirve para
      // trabajar y ademas le muestra los leads de las companeras.
      ...filtroDeConversaciones(assignedToUserId, channelIds),
      // Tablero con etiqueta: solo quienes la tienen. La exclusion del equipo se aplica igual despues.
      ...(etiquetaId ? { ContactTag: { some: { tagId: etiquetaId } } } : {}),
    },
    orderBy: [{ updatedAt: "desc" }],
    select: {
      id: true,
      name: true,
      phoneNumber: true,
      avatarUrl: true,
      notes: true,
      aiSummary: true,
      metadata: true,
      crmStage: true,
      lostReason: true,
      wonAt: true,
      wonQuoteRef: true,
      createdAt: true,
      updatedAt: true,
      ContactTag: {
        select: {
          Tag: {
            select: {
              name: true,
              color: true,
            },
          },
        },
      },
      conversations: {
        orderBy: [{ lastMessageAt: "desc" }, { updatedAt: "desc" }],
        take: 1,
        select: {
          id: true,
          lastMessageAt: true,
          updatedAt: true,
          status: true,
        },
      },
    },
  }),
  ...cargarExclusiones(workspaceId),
  ]);
  const rawContacts = sacarExcluidos(contactosCrudos, internos, kanbanConfig);

  /*
    Chat RESUELTO = fuera del Kanban de trabajo (ver lib/chat-resuelto). Solo sale de las columnas
    de trabajo (Nuevo … Negociación): Ganado y Descartado son el resultado del lead y se quedan.
    El estado es el del chat más reciente del contacto, el mismo que abre la tarjeta.
  */
  const deTrabajo = rawContacts.filter(
    (contact) => !saleDelKanban({ etapa: contact.crmStage, estadoDelChat: contact.conversations[0]?.status ?? null }),
  );

  const transcripts = await buildContactTranscripts(deTrabajo);
  // Solo para los que NO tienen chat del canal viejo: son los unicos que pueden necesitarlo.
  const chatsOficiales = await getOfficialChatKeysByCrmContact(
    workspaceId,
    deTrabajo.filter((contact) => !contact.conversations[0]?.id).map((contact) => contact.id),
  );

  const records: CrmRecord[] = deTrabajo.map((contact) => ({
    id: contact.id,
    number: enmascararTelefonos ? enmascararTelefono(contact.phoneNumber) : contact.phoneNumber,
    avatarUrl: contact.avatarUrl,
    name: enmascararTelefonos ? enmascararSiEsTelefono(getContactDisplayName(contact)) : getContactDisplayName(contact),
    // En GANADO la fecha mostrada es la de la VENTA (wonAt), no la última actividad. En el resto
    // de etapas sigue siendo la última actividad (cuándo se movió/habló por última vez).
    date: (contact.crmStage === "GANADO" && contact.wonAt ? contact.wonAt : getContactLastActivity(contact)).toISOString(),
    enteredAt: contact.createdAt.toISOString(),
    tags: getContactTags(contact.ContactTag.map((item) => item.Tag)),
    detail: resolveContactDetail({
      aiSummary: contact.aiSummary,
      notes: contact.notes,
      transcript: transcripts.get(contact.conversations[0]?.id ?? ""),
    }),
    status: (contact.crmStage as CrmRecord["status"]) ?? "NUEVO",
    lostReason: contact.lostReason ?? null,
    wonQuoteRef: contact.wonQuoteRef ?? null,
    conversationId: contact.conversations[0]?.id ?? null,
    chatKey: contact.conversations[0]?.id
      ? `agent:${contact.conversations[0].id}`
      : chatsOficiales.get(contact.id)
        ? `official:${chatsOficiales.get(contact.id)}`
        : null,
    isCollapsed: getContactCollapsedState(contact.metadata),
    origin: getContactOriginFromMetadata(contact.metadata),
  }));

  const sortedRecords = sortCrmRecords(records);
  const columns = groupCrmRecordsByStage(sortedRecords);
  const active = sortedRecords.filter((record) => record.status !== "GANADO" && record.status !== "PERDIDO").length;
  const won = sortedRecords.filter((record) => record.status === "GANADO").length;
  const lost = sortedRecords.filter((record) => record.status === "PERDIDO").length;

  return {
    workspaceName,
    records: sortedRecords,
    columns,
    stats: {
      total: sortedRecords.length,
      active,
      won,
      lost,
    },
    generatedAt: new Date().toISOString(),
  };
}

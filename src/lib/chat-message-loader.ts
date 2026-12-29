import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { sacarMiniaturasPesadas } from "@/lib/miniaturas-aparte";
import { sqlPayloadSinArchivos } from "@/lib/payload-sin-archivos";
import { PREFIJO_NOTA_INTERNA_DEL_AGENTE } from "@/lib/notas-internas-del-agente";
import { extractEvolutionMessageText } from "@/lib/evolution-webhook";
import { armarMensajeFijado, type MensajeFijado } from "@/lib/chats/mensaje-fijado";

export type AgentConversationMessageRecord = {
  id: string;
  externalId: string | null;
  content: string | null;
  direction: "INBOUND" | "OUTBOUND";
  createdAt: Date;
  editedAt: Date | null;
  deletedAt: Date | null;
  type: "TEXT" | "IMAGE" | "AUDIO" | "VIDEO" | "STICKER" | "DOCUMENT" | "LOCATION" | "BUTTON" | "TEMPLATE" | "SYSTEM" | "INTERACTIVE" | null;
  mediaUrl: string | null;
  // Reaccion del cliente sobre ESTE mensaje (se dibuja pegada a la burbuja, como en WhatsApp).
  reactionEmoji: string | null;
  /** La nota de voz pasada a texto. "" = se intento y no habia voz; null = todavia no. */
  transcripcion: string | null;
  /** Estado del envio: dibuja el check simple, el doble y el doble azul. */
  status: "RECEIVED" | "QUEUED" | "SENT" | "DELIVERED" | "READ" | "FAILED";
  rawPayload: unknown;
};

export type LoadedAgentConversationDetail = {
  id: string;
  agentId: string | null;
  automationPaused: boolean;
  /** Quien tiene el chat. Viaja al cliente para que la fila de la bandeja se entere de los cambios. */
  assignedTo: { id: string; name: string | null; email: string | null } | null;
  /** El segundo asesor del chat, si lo tiene (ver chats-asignacion-compartida.ts). */
  segundoAsesorId: string | null;
  segundoAsesorNombre: string | null;
  /** Candado "No reasignar" (ISO): desde cuando y quien lo prendio. Null = sin candado. */
  noReasignarAt: string | null;
  noReasignarPor: string | null;
  /** Abierto o resuelto: de aca sale si la cabecera dice "Resolver" o "Reabrir". */
  status: "OPEN" | "PENDING" | "CLOSED" | "ARCHIVED";
  contact: {
    id: string;
    name: string | null;
    phoneNumber: string;
    avatarUrl: string | null;
    /** De aca sale si falta responder "¿se cerro la venta?" (ver crm-stage-sync). */
    metadata: unknown;
  };
  /*
    Sin `metadata`: eran ~26 KB por apertura (la clave del gateway, el token y los flujos) que se
    leian de la base para tirarlos. La presencia, la unica que lo usaba, lo lee ella misma despues
    de responder (ver /api/cliente/chats/live).
  */
  channel: {
    id: string;
    evolutionInstanceName: string | null;
  } | null;
  messages: AgentConversationMessageRecord[];
  hasMoreMessages: boolean;
  loadMoreCursor: string | null;
  /** El mensaje fijado del chat (solo CRM). null = no hay, o se elimino o ya no existe. */
  mensajeFijado: MensajeFijado | null;
};

const DEFAULT_MESSAGE_BATCH_SIZE = 10;
const MAX_MESSAGE_BATCH_SIZE = 100;
/** Ir a un mensaje del buscador: hasta cuantos mensajes se traen, y cuantos antes de el. */
const TOPE_PARA_IR_A_UN_MENSAJE = 1000;
const MENSAJES_DE_CONTEXTO = 10;

function clampBatchSize(value?: number) {
  if (!value || !Number.isFinite(value)) {
    return DEFAULT_MESSAGE_BATCH_SIZE;
  }

  return Math.max(1, Math.min(Math.floor(value), MAX_MESSAGE_BATCH_SIZE));
}

function isValidCursor(value?: string | null) {
  return Boolean(value && value.trim());
}

/**
 * Saca del payload guardado el ARCHIVO en base64 antes de mandarlo al navegador.
 *
 * El webhook de Evolution esta configurado con `base64: true`, asi que cada mensaje con
 * media guarda el archivo COMPLETO codificado dentro de `rawPayload`
 * (`evolution.data.Message.base64`). Eso viajaba al navegador en cada apertura de chat:
 * medido en produccion el 29-jul-2026, abrir un chat de 10 mensajes bajaba **37 MB** y
 * tardaba **10 a 28 segundos**. Era, de lejos, lo mas lento del CRM -- y lo que las asesoras
 * reportaban como "los chats estan lentisimos".
 *
 * La pantalla NUNCA lee ese campo: la foto sale de `mediaUrl` (el archivo ya guardado en
 * /uploads) y, como respaldo, de la miniatura `jpegThumbnail`, que es chica y se conserva.
 *
 * Se borra solo la clave `base64` cuando pasa de 4 KB, para no tocar nada mas del payload:
 * el resto lo usa la pantalla (texto de respaldo, nombre de archivo, tarjeta del anuncio,
 * ubicacion, si es nota de actividad...).
 */
const MAX_BASE64_INLINE = 4096;

function stripHeavyBase64(value: unknown, depth = 0): unknown {
  if (depth > 8 || !value || typeof value !== "object") {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => stripHeavyBase64(item, depth + 1));
  }

  const out: Record<string, unknown> = {};
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    if (key === "base64" && typeof nested === "string" && nested.length > MAX_BASE64_INLINE) {
      continue;
    }
    out[key] = stripHeavyBase64(nested, depth + 1);
  }

  return out;
}

/**
 * El rawPayload de los mensajes de la tanda, sin el archivo en base64, en UNA consulta por id.
 *
 * Antes el `select` pedia `rawPayload: true` y el base64 se tiraba recien aca en Node: igual salia
 * de la base (un PDF de 24 MB = 25 MB por apertura). Ahora Postgres recorta las rutas conocidas en las
 * filas pesadas (`sqlPayloadSinArchivos`) y el archivo no viaja. `stripHeavyBase64` sigue como segunda
 * red para rutas raras y para las filas de 4 a 64 KB.
 */
async function conPayloadsSinArchivos<F extends { id: string }>(filas: F[]): Promise<Array<F & { rawPayload: unknown }>> {
  if (filas.length === 0) {
    return [];
  }
  const payloads = await prisma.$queryRaw<Array<{ id: string; rawPayload: unknown }>>`
    SELECT "id", ${Prisma.raw(sqlPayloadSinArchivos('"rawPayload"'))} AS "rawPayload"
    FROM "Message"
    WHERE "id" = ANY(${filas.map((fila) => fila.id)}::text[])
  `;
  const porId = new Map(payloads.map((fila) => [fila.id, fila.rawPayload] as const));
  return filas.map((fila) => ({ ...fila, rawPayload: porId.get(fila.id) ?? null }));
}

export async function loadAgentConversationDetail(input: {
  workspaceId: string;
  conversationId: string;
  beforeMessageId?: string | null;
  batchSize?: number;
  /**
   * Abrir el chat EN este mensaje (el buscador, seccion "Mensajes"). Se trae la pagina mas nueva,
   * pero lo bastante grande para llegar hasta el: desde el mensaje hasta el ultimo, mas unos de
   * contexto. Queda continua con lo nuevo, asi el tiempo real, la cache y "cargar anteriores"
   * siguen igual. Si el mensaje esta muy atras (mas de TOPE_PARA_IR_A_UN_MENSAJE), se abre normal.
   */
  desdeMessageId?: string | null;
  /** Lo mismo, pero con el id de WhatsApp CRUDO: es lo unico que trae una cita. */
  desdeIdDeWhatsApp?: string | null;
}) {
  const beforeMessageId = isValidCursor(input.beforeMessageId) ? input.beforeMessageId!.trim() : null;
  let batchSize = clampBatchSize(input.batchSize);
  const desdeMessageId = !beforeMessageId && isValidCursor(input.desdeMessageId) ? input.desdeMessageId!.trim() : null;
  const desdeIdDeWhatsApp = !beforeMessageId && !desdeMessageId ? input.desdeIdDeWhatsApp?.trim() || null : null;
  if (desdeMessageId || desdeIdDeWhatsApp) {
    const objetivo = await prisma.message.findFirst({
      where: {
        // Dentro de UN chat (indice por conversationId): el endsWith solo recorre sus mensajes.
        ...(desdeMessageId ? { id: desdeMessageId } : { externalId: { endsWith: desdeIdDeWhatsApp! } }),
        conversationId: input.conversationId,
        workspaceId: input.workspaceId,
      },
      select: { createdAt: true },
    });
    if (objetivo) {
      const desdeElHastaHoy = await prisma.message.count({
        where: {
          workspaceId: input.workspaceId,
          conversationId: input.conversationId,
          isStatusBroadcast: false,
          createdAt: { gte: objetivo.createdAt },
        },
      });
      batchSize = Math.max(batchSize, Math.min(desdeElHastaHoy + MENSAJES_DE_CONTEXTO, TOPE_PARA_IR_A_UN_MENSAJE));
    }
  }

  /*
    La conversacion y los mensajes salen EN PARALELO: los dos se buscan solo por workspaceId y
    conversationId, asi que no hace falta esperar a uno para pedir el otro. Antes eran tres idas y
    vueltas en fila al abrir un chat (conversacion, mensajes, llamadas); ahora dos. Si la
    conversacion no existe, los mensajes se descartan. Al subir, el mensaje de referencia se sigue
    comprobando antes de usarlo como cursor, igual que antes.
  */
  const cursorPromise = beforeMessageId
    ? prisma.message.findFirst({
        where: {
          id: beforeMessageId,
          conversationId: input.conversationId,
          workspaceId: input.workspaceId,
        },
        select: {
          id: true,
        },
      })
    : Promise.resolve(null);
  const messagesPromise = cursorPromise.then((cursorMessage) =>
    prisma.message.findMany({
      where: {
        workspaceId: input.workspaceId,
        conversationId: input.conversationId,
        // Los broadcasts/estados se excluyen vía columna indexada (antes era un
        // filtro en JS sobre rawPayload). El rawPayload lo usa el UI para resolver
        // media y previews de anuncios: llega aparte, sin el base64 (conPayloadsSinArchivos).
        isStatusBroadcast: false,
        /*
          Sin las notas internas del Agente V3 (ver notas-internas-del-agente): siguen en la base,
          pero el chat no las muestra. Se filtran aca, en la consulta, para que cada tanda traiga sus
          mensajes completos en vez de llegar con huecos.

          Va como OR de tres y no como un NOT de "SYSTEM y empieza con": en SQL, un NOT sobre una
          comparacion con content NULL da NULL y la fila se pierde. Los audios y las fotos no tienen
          texto, y con la forma corta desaparecian del chat.
        */
        OR: [
          { type: { not: "SYSTEM" } },
          { content: null },
          { NOT: { content: { startsWith: PREFIJO_NOTA_INTERNA_DEL_AGENTE } } },
        ],
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: batchSize + 1,
      ...(cursorMessage ? { cursor: { id: cursorMessage.id }, skip: 1 } : {}),
      select: {
        id: true,
        externalId: true,
        content: true,
        direction: true,
        createdAt: true,
        editedAt: true,
        deletedAt: true,
        // Sin rawPayload: sale aparte, ya recortado en SQL (ver la funcion conPayloadsSinArchivos, arriba).
        type: true,
        mediaUrl: true,
        reactionEmoji: true,
        transcripcion: true,
        // El estado del envio: es lo que dibuja el check simple, el doble y el doble azul.
        // Sin traerlo, la burbuja no podia mostrar acuse alguno por mas que la base lo supiera.
        status: true,
      },
    })
      .then(conPayloadsSinArchivos)
      .then((filas) => ({ cursorMessage, filas })),
  );

  const [conversation, { cursorMessage, filas: messages }] = await Promise.all([
    prisma.conversation.findFirst({
      where: {
        id: input.conversationId,
        workspaceId: input.workspaceId,
      },
      select: {
        id: true,
        agentId: true,
        automationPaused: true,
        // Datos que necesitan los controles de la cabecera (etapa del CRM, resolver, asignar).
        // Antes solo los tenia el server component de /cliente/chats, asi que esos botones se
        // armaban en el servidor por chat. Al abrir un chat sin navegar quedaban congelados en
        // el chat con el que cargo la pagina —o directamente no aparecian—, y la vendedora
        // perdia justo los botones que usa. Viajando aca se pueden dibujar en el cliente.
        status: true,
        assignedToUserId: true,
        assignedTo: { select: { id: true, name: true, email: true } },
        segundoAsesorId: true,
        segundoAsesor: { select: { id: true, name: true } },
        // Candado "No reasignar": viaja para que el encabezado lo muestre sin recargar.
        noReasignarAt: true,
        noReasignarPor: true,
        // El mensaje fijado (Fijar del menu del mensaje, solo CRM).
        mensajeFijadoId: true,
        contact: {
          select: {
            id: true,
            name: true,
            phoneNumber: true,
            avatarUrl: true,
            crmStage: true,
            metadata: true,
          },
        },
        channel: {
          select: {
            // El id hace falta para saber por que numero sale una llamada hecha desde este chat.
            id: true,
            evolutionInstanceName: true,
            // El nombre (Ventas 1, Admin...) va al encabezado del chat. Nada de claves.
            name: true,
            // Sin los datos del canal: ver el tipo LoadedAgentConversationDetail.
          },
        },
      },
    }),
    messagesPromise,
  ]);

  if (!conversation) {
    return null;
  }

  const visibleMessages = messages.slice(0, batchSize);
  const orderedMessages = [...visibleMessages].sort((left, right) => {
    const diff = left.createdAt.getTime() - right.createdAt.getTime();
    if (diff !== 0) {
      return diff;
    }

    return left.id.localeCompare(right.id);
  }).map((message) => ({
    ...message,
    content: message.content?.trim() || extractEvolutionMessageText(message.rawPayload) || null,
    // Las miniaturas grandes (enlaces, videos, fotos, anuncios) salen aparte: eran el 90 % de lo que
    // bajaba el navegador al subir a ver mensajes viejos (ver lib/miniaturas-aparte.ts).
    rawPayload: sacarMiniaturasPesadas(stripHeavyBase64(message.rawPayload), message.id),
  }));

  const mensajeFijado = await leerMensajeFijado({
    workspaceId: input.workspaceId,
    conversationId: conversation.id,
    mensajeFijadoId: conversation.mensajeFijadoId,
    enLaTanda: orderedMessages,
  });

  return {
    id: conversation.id,
    agentId: conversation.agentId,
    automationPaused: conversation.automationPaused,
    // Se selecciona arriba y hasta ahora no salia de aca: sin esto la fila de la bandeja no podia
    // enterarse de un cambio de dueño sin recargar la lista entera.
    assignedTo: conversation.assignedTo,
    // El segundo asesor: la ficha muestra su nombre con la "x" para quitarlo.
    segundoAsesorId: conversation.segundoAsesorId ?? null,
    segundoAsesorNombre: conversation.segundoAsesor?.name?.trim() || null,
    noReasignarAt: conversation.noReasignarAt?.toISOString() ?? null,
    noReasignarPor: conversation.noReasignarPor ?? null,
    // Lo mismo con el estado: se leia y no salia, y la cabecera caia en "OPEN" por defecto. Un
    // chat resuelto mostraba "Resolver" en vez de "Reabrir" (Alex, 02-10-2026).
    status: conversation.status,
    contact: conversation.contact,
    channel: conversation.channel,
    messages: await conLlamadas({
      workspaceId: input.workspaceId,
      contactId: conversation.contact.id,
      mensajes: orderedMessages,
      // La pagina mas nueva no tiene tope superior: una llamada de hace un minuto es posterior
      // al ultimo mensaje y tiene que aparecer igual.
      esPaginaMasNueva: !cursorMessage,
    }),
    hasMoreMessages: messages.length > batchSize,
    loadMoreCursor: orderedMessages.at(0)?.id ?? null,
    mensajeFijado,
  } satisfies LoadedAgentConversationDetail;
}

/**
 * El mensaje fijado del chat. Si esta en la tanda que ya se trajo, sale de ahi sin otra consulta; si
 * es mas viejo, se lee solo ese (de este chat y de este negocio). Si falla la lectura, sale null: la
 * franja no se ve, pero el chat abre igual.
 */
async function leerMensajeFijado(input: {
  workspaceId: string;
  conversationId: string;
  mensajeFijadoId: string | null;
  enLaTanda: Array<{ id: string; content: string | null; type: string | null; deletedAt: Date | null }>;
}): Promise<MensajeFijado | null> {
  const id = input.mensajeFijadoId?.trim();
  if (!id) {
    return null;
  }
  const enLaTanda = input.enLaTanda.find((mensaje) => mensaje.id === id);
  if (enLaTanda) {
    return armarMensajeFijado(id, enLaTanda);
  }
  try {
    const filas = await prisma.message.findMany({
      where: { id, conversationId: input.conversationId, workspaceId: input.workspaceId },
      select: { id: true, content: true, type: true, deletedAt: true },
      take: 1,
    });
    const fila = filas[0];
    if (!fila) {
      return null;
    }
    if (fila.content?.trim() || fila.deletedAt) {
      return armarMensajeFijado(id, fila);
    }
    // Sin texto guardado: el pie de foto puede estar solo en el payload (recortado, sin el archivo).
    const [conPayload] = await conPayloadsSinArchivos(filas);
    return armarMensajeFijado(id, {
      ...fila,
      content: extractEvolutionMessageText(conPayload?.rawPayload) || null,
    });
  } catch {
    return null;
  }
}

/**
 * Mete las llamadas del lead en la conversacion, en su lugar cronologico.
 *
 * Van como mensajes de tipo SYSTEM con el texto "Llamada saliente/entrante · ...", que es el
 * formato que el chat ya dibuja como nota de llamada con su iconito (getCallMessageSummary). No
 * se guardan como Message en la base a proposito: son un CallAttempt, y duplicarlas obligaria a
 * mantener dos copias sincronizadas de lo mismo.
 *
 * Se acotan a la ventana de la pagina —entre el mensaje mas viejo y el mas nuevo que se estan
 * mostrando— para que al pedir "ver mas" no reaparezcan las mismas arriba.
 */
async function conLlamadas(input: {
  workspaceId: string;
  contactId: string;
  mensajes: AgentConversationMessageRecord[];
  esPaginaMasNueva: boolean;
}): Promise<AgentConversationMessageRecord[]> {
  const desde = input.mensajes.at(0)?.createdAt;
  if (!desde) {
    return input.mensajes;
  }
  const hasta = input.esPaginaMasNueva ? null : input.mensajes.at(-1)?.createdAt ?? null;

  const llamadas = await prisma.callAttempt
    .findMany({
      where: {
        workspaceId: input.workspaceId,
        contactId: input.contactId,
        calledAt: { gte: desde, ...(hasta ? { lte: hasta } : {}) },
      },
      select: { id: true, calledAt: true, summary: true, result: true },
      take: 50,
    })
    .catch(() => []);

  if (llamadas.length === 0) {
    return input.mensajes;
  }

  /*
    Las llamadas que ya estan guardadas como mensaje no se vuelven a agregar.

    Desde el 13-sep-2026 el aviso de WaCalls deja la llamada como Message (asi aparece en la lista y
    en vivo). Esas llamadas TAMBIEN tienen su CallAttempt, y el chat las mostraba dos veces. Se
    reconocen por tiempo: una nota de llamada guardada a menos de 2 minutos del intento es la misma.
    Las viejas, que no tienen mensaje, se siguen armando desde el intento como antes.
  */
  const notasGuardadas = input.mensajes
    .filter((mensaje) => mensaje.type === "SYSTEM" && /^llamada\s/i.test(mensaje.content ?? ""))
    .map((mensaje) => mensaje.createdAt.getTime());
  const yaEstaGuardada = (calledAt: Date) =>
    notasGuardadas.some((instante) => Math.abs(instante - calledAt.getTime()) <= 2 * 60 * 1000);

  const comoMensajes: AgentConversationMessageRecord[] = llamadas
    .filter((llamada) => !yaEstaGuardada(llamada.calledAt))
    .map((llamada) => {
    const contenido = comoNotaDeLlamada(llamada.summary, llamada.result);

    return {
      id: `llamada:${llamada.id}`,
      externalId: null,
      // Una llamada no es un envio de WhatsApp: no lleva acuse, y RECEIVED no dibuja check.
      status: "RECEIVED" as const,
      content: contenido,
      direction: /^llamada\s+entrante/i.test(contenido) ? "INBOUND" : "OUTBOUND",
      createdAt: llamada.calledAt,
      editedAt: null,
      deletedAt: null,
      type: "SYSTEM",
      mediaUrl: null,
      reactionEmoji: null,
      transcripcion: null,
      rawPayload: null,
    };
  });

  return [...input.mensajes, ...comoMensajes].sort((izq, der) => {
    const diff = izq.createdAt.getTime() - der.createdAt.getTime();
    return diff !== 0 ? diff : izq.id.localeCompare(der.id);
  });
}

/**
 * El texto de la nota de llamada en el chat.
 *
 * Tiene que empezar con "Llamada saliente/entrante" porque es lo que el chat reconoce para
 * dibujarla con su iconito. Ademas normaliza los registros VIEJOS: los primeros que escribio el
 * buzon decian "Llamada atendida ... (WaCalls)", con el nombre del servicio colgando y un
 * "Llamada" que quedaba repetido al anteponerle la cabecera. El nombre del programa no le dice
 * nada a la asesora: lo que necesita saber es si hablaron y cuanto.
 */
function comoNotaDeLlamada(summary: string | null, result: string): string {
  const texto = (summary ?? "")
    .replace(/\s*\([^)]*wacalls[^)]*\)\s*$/i, "")
    .trim();

  if (/^llamada\s+(entrante|saliente)/i.test(texto)) {
    return texto;
  }

  if (/^el cliente llam/i.test(texto)) {
    return `Llamada entrante · ${texto.replace(/^el cliente llamó y /i, "").trim() || "perdida"}`;
  }

  // "Llamada atendida · 15s" → "Llamada saliente · atendida · 15s"
  const sinCabecera = texto.replace(/^llamada\s+/i, "").trim();
  return `Llamada saliente · ${sinCabecera || result.replace(/_/g, " ")}`;
}

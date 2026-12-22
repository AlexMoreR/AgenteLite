import { idsDeContactosInternos, sqlSinInternos } from "@/features/chats/services/contactos-fuera-del-seguimiento";
import { Prisma } from "@prisma/client";
import { WHERE_CHAT_ABIERTO } from "@/lib/chat-resuelto-sql";
import { prisma } from "@/lib/prisma";
import { consultaPesada } from "@/lib/consulta-pesada";
import { extractEvolutionMessageText } from "@/lib/evolution-webhook";
import type { CrmStage } from "../types";
import { getCallResultLabel } from "../domain/crm-config";
import { isSnoozed } from "@/lib/lead-snooze";

/**
 * "Mi día" — la lista de a QUIÉN contactar HOY para la vendedora.
 *
 * No sale de tareas de seguimiento programadas (no hay ninguna agendada) ni de asignacion (nadie
 * asigna leads): sale de lo unico que si tenemos poblado ahora que el agente mueve las etapas —
 * la ETAPA + hace cuanto no se le escribe. Ataca el problema #1 del negocio: los leads se enfrian
 * justo despues de mandar fotos y precio y nadie los retoma.
 *
 * Entran los del embudo activo (Calificado / Cotizado / Negociacion). Se dejan afuera:
 *  - NUEVO: todavia no enganchan, no hay nada que retomar.
 *  - GANADO / PERDIDO: cerrados.
 * Y solo los que necesitan un empujon: sin actividad hace mas de MIN_HORAS (no molestar a los que
 * estan chateando ahora) y no mas de MAX_DIAS (mas viejo = probablemente muerto).
 */

// Tope de las dos consultas pesadas de Mi Dia (decision aprobada): mas que el de una pagina comun
// (8 s) porque es la primera pantalla que ve todo el mundo al entrar.
const TOPE_MI_DIA_SEGUNDOS = 15;

const PIPELINE_STAGES: CrmStage[] = ["CALIFICADO", "PROPUESTA", "NEGOCIACION"];

// Prioridad por etapa: cuanto mas avanzado, mas plata en juego, primero en la lista.
const STAGE_PRIORITY: Record<string, number> = {
  NEGOCIACION: 3,
  PROPUESTA: 2,
  CALIFICADO: 1,
};

const MIN_HOURS_SINCE_CONTACT = 2; // no mostrar leads con los que se esta hablando ahora mismo
const MAX_DAYS_SINCE_CONTACT = 30; // mas viejo que esto: probablemente perdido, no ensucia la lista
const MAX_ITEMS = 60;
// Margen hacia atras, desde el chat mas viejo de la lista, para buscar el ultimo mensaje de cada chat.
const MARGEN_DIAS_MENSAJES = 30;

export type MiDiaLead = {
  contactId: string;
  conversationId: string;
  chatKey: string;
  name: string;
  phoneNumber: string;
  avatarUrl: string | null;
  stage: CrmStage;
  lastMessageAt: string; // ISO
  hoursSinceContact: number;
  lastMessagePreview: string;
  // Quien hablo ultimo: si fue el cliente, es MAS urgente (esta esperando respuesta).
  waitingOnUs: boolean;
  /**
   * Hay una llamada AGENDADA para hoy o ya vencida.
   *
   * Es lo mas urgente de la lista: la asesora se comprometio a volver a llamar ese dia. Antes
   * eso vivia solo en el modulo de Llamadas, asi que tenia que mirar en dos pantallas para
   * saber que le tocaba — y lo que estaba en la otra se pasaba.
   */
  callDue: boolean;
  nextContactAt: string | null;
  // Como termino la ultima llamada, para que sepa con que retomar.
  lastCallResultLabel: string | null;
  // Este lead es MIO (me lo asignaron) o esta sin dueno. No entran los de otra persona.
  esMio: boolean;
};

/** Un chat suyo que sigue en NUEVO ("---"), para que lo clasifique. */
export type MiDiaChatSinEtapa = {
  chatKey: string;
  name: string;
};

export type MiDiaData = {
  generatedAt: string;
  leads: MiDiaLead[];
  /** Chats abiertos suyos, de las dos lineas, que siguen sin etapa. null = no se pudo leer. */
  sinEtapa?: { total: number; chats: MiDiaChatSinEtapa[] } | null;
};

const MAX_SIN_ETAPA = 50;

/**
 * Cuantos chats ABIERTOS de la asesora siguen en NUEVO, en las dos lineas (WhatsApp de siempre y API
 * oficial). Los asigna el reparto y salen solos a Frio, asi que lo que queda aqui son los que
 * entraron antes o no se pudieron mover. Si la consulta falla, "Mi dia" sale igual sin el aviso.
 */
async function leerChatsSinEtapa(input: {
  workspaceId: string;
  userId: string;
  visibleChannelIds?: string[] | null;
}): Promise<MiDiaData["sinEtapa"]> {
  try {
    const internos = await idsDeContactosInternos(input.workspaceId);
    const [agente, oficial] = await Promise.all([
      prisma.conversation.findMany({
        where: {
          workspaceId: input.workspaceId,
          assignedToUserId: input.userId,
          contact: { crmStage: "NUEVO", excludedFromCrm: false, id: { notIn: internos } },
          ...WHERE_CHAT_ABIERTO,
          ...(input.visibleChannelIds ? { channelId: { in: input.visibleChannelIds } } : {}),
        },
        orderBy: { lastMessageAt: "desc" },
        select: { id: true, contact: { select: { name: true, phoneNumber: true } } },
      }),
      prisma.$queryRaw<Array<{ id: string; name: string | null; phone: string | null }>>`
        SELECT oc."id" AS "id", COALESCE(NULLIF(ct."name", ''), ct."phoneNumber", ct."waId") AS "name", ct."waId" AS "phone"
        FROM "OfficialApiConversation" oc
        INNER JOIN "OfficialApiClientConfig" cfg ON cfg."id" = oc."configId"
        INNER JOIN "OfficialApiContact" ct ON ct."id" = oc."contactId"
        INNER JOIN "Contact" c ON c."id" = ct."crmContactId"
        WHERE cfg."workspaceId" = ${input.workspaceId}
          AND oc."assignedToUserId" = ${input.userId}
          AND oc."status"::text IN ('OPEN', 'PENDING')
          AND c."crmStage"::text = 'NUEVO'
          AND c."excludedFromCrm" = false
          ${sqlSinInternos(Prisma.sql`c."id"`, internos)}
        ORDER BY oc."lastMessageAt" DESC NULLS LAST
      `,
    ]);
    const chats: MiDiaChatSinEtapa[] = [
      ...agente.map((fila) => ({
        chatKey: `agent:${fila.id}`,
        name: fila.contact.name?.trim() || fila.contact.phoneNumber,
      })),
      ...oficial.map((fila) => ({ chatKey: `official:${fila.id}`, name: fila.name?.trim() || fila.phone || "Sin nombre" })),
    ];
    return { total: chats.length, chats: chats.slice(0, MAX_SIN_ETAPA) };
  } catch (error) {
    console.error("[mi-dia] no se pudo contar los chats sin etapa:", error);
    return null;
  }
}

function previewFromMessage(content: string | null, rawPayload: unknown, type: string | null) {
  const text = content?.trim() || extractEvolutionMessageText(rawPayload) || "";
  if (text) {
    return text.length > 90 ? `${text.slice(0, 89).trimEnd()}…` : text;
  }
  if (type === "AUDIO") return "🎤 Audio";
  if (type === "IMAGE") return "📷 Foto";
  if (type === "VIDEO") return "🎥 Video";
  if (type === "DOCUMENT") return "📄 Documento";
  return "Sin mensajes visibles.";
}

export async function getMiDiaData(input: {
  workspaceId: string;
  userId: string;
  visibleChannelIds?: string[] | null;
}): Promise<MiDiaData> {
  try {
    const [datos, sinEtapa] = await Promise.all([computeMiDiaData(input), leerChatsSinEtapa(input)]);
    return { ...datos, sinEtapa };
  } catch (error) {
    // Una vista de trabajo no debe tumbar la pantalla si la consulta falla (timeout, etc.):
    // preferimos mostrar el estado vacio antes que un 500 en toda la seccion CRM.
    console.error("[mi-dia] fallo al calcular la lista de prioridad:", error);
    return { generatedAt: new Date().toISOString(), leads: [] };
  }
}

async function computeMiDiaData(input: {
  workspaceId: string;
  userId: string;
  visibleChannelIds?: string[] | null;
}): Promise<MiDiaData> {
  const now = Date.now();
  const maxAge = new Date(now - MAX_DAYS_SINCE_CONTACT * 24 * 60 * 60 * 1000);
  const minAge = new Date(now - MIN_HOURS_SINCE_CONTACT * 60 * 60 * 1000);

  // El equipo, los proveedores y los ocultos del CRM no son clientes por atender (issue #69).
  const internos = await idsDeContactosInternos(input.workspaceId);

  const conversations = await prisma.conversation.findMany({
    where: {
      workspaceId: input.workspaceId,
      contact: { crmStage: { in: PIPELINE_STAGES }, excludedFromCrm: false, id: { notIn: internos } },
      lastMessageAt: { lte: minAge, gte: maxAge },
      /*
        Un chat RESUELTO no es trabajo de hoy (ver lib/chat-resuelto). Si la asesora le agendo una
        llamada, esa SI entra (abajo): es un compromiso suyo, como un seguimiento que agendo a mano.
      */
      ...WHERE_CHAT_ABIERTO,
      /**
       * SU dia, no el de la empresa.
       *
       * Antes la lista era la misma para todas: con tres personas ya se pisaban (dos le
       * escribian al mismo cliente) y ninguna se hacia cargo del resto -- "pense que lo hacias
       * vos". Con vendedores nuevos entrando eso se rompe del todo, y ademas hace imposible
       * medir a nadie: si la lista es de todos, el resultado no es de nadie.
       *
       * Entran los MIOS y los que no tienen dueno. Los de otra persona NO: para eso esta el
       * Kanban, que sigue mostrando el embudo completo.
       *
       * El filtro es por ASIGNACION, no por rol: hoy las tres figuran como "Administrador",
       * asi que separar por rol no separaria nada.
       */
      OR: [{ assignedToUserId: input.userId }, { assignedToUserId: null }],
      // Canales que no puede ver (p. ej. la linea administrativa) no le meten leads en el dia.
      ...(input.visibleChannelIds ? { channelId: { in: input.visibleChannelIds } } : {}),
    },
    orderBy: { lastMessageAt: "desc" },
    take: 300,
    select: {
      id: true,
      lastMessageAt: true,
      startedAt: true,
      assignedToUserId: true,
      contact: {
        select: { id: true, name: true, phoneNumber: true, avatarUrl: true, crmStage: true, metadata: true },
      },
    },
  });

  /**
   * Las llamadas AGENDADAS entran igual, aunque el lead no pase los filtros de arriba.
   *
   * Los filtros de la lista (etapa del embudo, no mas de 30 dias, no menos de 2 horas) tienen
   * sentido para "a quien retomar", pero una llamada agendada es OTRA cosa: la asesora se
   * comprometio a llamar ese dia. Si el lead quedo fuera del corte por viejo o por etapa, el
   * compromiso desaparecia de la vista — y estaba solo en el modulo de Llamadas, que es la otra
   * pantalla que tenia que mirar.
   */
  const finDeHoyBogota = (() => {
    const OFFSET = 5 * 60 * 60 * 1000;
    const enBogota = new Date(now - OFFSET);
    const medianoche = Date.UTC(enBogota.getUTCFullYear(), enBogota.getUTCMonth(), enBogota.getUTCDate());
    return new Date(medianoche + OFFSET + 24 * 60 * 60 * 1000);
  })();

  const llamadasPendientes = await consultaPesada({ modo: "pagina", topeSegundos: TOPE_MI_DIA_SEGUNDOS }, (tx) =>
    tx.$queryRaw<Array<{ contactId: string; nextContactAt: Date; result: string }>>`
    SELECT DISTINCT ON (ca."contactId")
      ca."contactId" AS "contactId",
      ca."nextContactAt" AS "nextContactAt",
      ca."result" AS "result"
    FROM "CallAttempt" ca
    WHERE ca."workspaceId" = ${input.workspaceId}
      AND ca."nextContactAt" IS NOT NULL
    ORDER BY ca."contactId", ca."calledAt" DESC
  `,
  );

  const pendientePorContacto = new Map(llamadasPendientes.map((fila) => [fila.contactId, fila]));

  /**
   * Agendado para MAS ADELANTE = no es de hoy.
   *
   * La asesora llamo, no le contestaron y dejo "vuelvo a contactar mañana". Eso es trabajo hecho:
   * ya decidio cuando sigue. Igual el lead le quedaba en el dia, asi que la lista le pedia algo
   * que ella ya habia resuelto. Vuelve solo el dia que agendo.
   */
  const agendadosParaDespues = new Set(
    llamadasPendientes
      .filter((fila) => fila.nextContactAt.getTime() >= finDeHoyBogota.getTime())
      .map((fila) => fila.contactId),
  );

  // Los agendados PARA HOY que no estaban en la lista se traen aparte, con las mismas reglas de dueño.
  const yaEnLista = new Set(conversations.map((conversation) => conversation.contact.id));
  const faltantes = llamadasPendientes
    .filter((fila) => fila.nextContactAt.getTime() < finDeHoyBogota.getTime())
    .map((fila) => fila.contactId)
    .filter((contactId) => !yaEnLista.has(contactId));

  if (faltantes.length > 0) {
    const extra = await prisma.conversation.findMany({
      where: {
        workspaceId: input.workspaceId,
        contactId: { in: faltantes.filter((id) => !internos.includes(id)) },
        // Cerrado es cerrado: una llamada agendada de un lead Ganado o Perdido no lo revive.
        // Sin esto aparecia "Llamada vencida - Cerrado/Perdido" arriba de todo, que no se hace.
        contact: { excludedFromCrm: false, crmStage: { notIn: ["GANADO", "PERDIDO"] } },
        OR: [{ assignedToUserId: input.userId }, { assignedToUserId: null }],
        ...(input.visibleChannelIds ? { channelId: { in: input.visibleChannelIds } } : {}),
      },
      orderBy: { lastMessageAt: "desc" },
      select: {
        id: true,
        lastMessageAt: true,
        startedAt: true,
        assignedToUserId: true,
        contact: {
          select: { id: true, name: true, phoneNumber: true, avatarUrl: true, crmStage: true, metadata: true },
        },
      },
    });
    conversations.push(...extra.filter((fila) => !conversations.some((c) => c.id === fila.id)));
  }

  if (conversations.length === 0) {
    return { generatedAt: new Date(now).toISOString(), leads: [] };
  }

  // Ultimo mensaje real de cada conversacion (preview + quien hablo ultimo), en UNA sola consulta
  // con DISTINCT ON. Antes era una findFirst por conversacion en paralelo (N+1): con ~40 leads
  // saturaba el pool de conexiones y la pagina daba 500 intermitente. type SYSTEM se excluye: son
  // notas internas ("el agente movió la etapa a Caliente") que se guardan como mensaje y se colaban
  // como ultimo mensaje, ademas de contaminar la senal de "te escribio" (van como OUTBOUND).
  type LastMessageRow = {
    conversationId: string;
    content: string | null;
    direction: "INBOUND" | "OUTBOUND";
    type: string | null;
    rawPayload: unknown;
  };
  const conversationIds = conversations.map((conversation) => conversation.id);
  /*
    Desde cuando mirar mensajes: la fecha mas vieja de los chats de la lista, menos 30 dias de margen.

    Antes el DISTINCT ON leia TODA la historia de cada chat para quedarse con el ultimo mensaje. El
    ultimo mensaje de un chat es de cerca de su lastMessageAt, asi que con el chat mas viejo de la
    lista menos 30 dias sobra (el margen cubre las notas SYSTEM y los estados, que mueven
    lastMessageAt pero no cuentan aca). Un chat sin lastMessageAt usa la fecha en que empezo.
  */
  const fechaMasVieja = Math.min(
    ...conversations.map((conversation) => (conversation.lastMessageAt ?? conversation.startedAt).getTime()),
  );
  const desdeMensajes = new Date(fechaMasVieja - MARGEN_DIAS_MENSAJES * 24 * 60 * 60 * 1000);
  const lastMessageRows = await consultaPesada({ modo: "pagina", topeSegundos: TOPE_MI_DIA_SEGUNDOS }, (tx) =>
    tx.$queryRawUnsafe<LastMessageRow[]>(
    // OJO con rawPayload: el webhook guarda el ARCHIVO en base64 adentro (foto, audio, video).
    // Traerlo entero para el ultimo mensaje de hasta 300 conversaciones hacia que esta pantalla
    // tardara ~4s -- y es la primera que ve todo el mundo al entrar. Se borra esa clave en la
    // consulta misma, asi el archivo no viaja de la base a la app: del payload solo se necesita
    // el texto de respaldo cuando el mensaje no trae `content`.
    // Se limpian las tres rutas conocidas (evogo usa "Message", Evolution API "message" y WAHA
    // `data.base64`, que faltaba); borrar una ruta que no existe no hace nada.
    `SELECT DISTINCT ON (m."conversationId")
        m."conversationId", m."content", m."direction"::text AS "direction", m."type"::text AS "type",
        CASE WHEN COALESCE(m."content", '') = ''
             THEN ((m."rawPayload" #- '{evolution,data,Message,base64}') #- '{evolution,data,message,base64}') #- '{evolution,data,base64}'
             ELSE NULL END AS "rawPayload"
     FROM "Message" m
     WHERE m."conversationId" = ANY($1::text[])
       AND m."isStatusBroadcast" = false
       AND (m."type" IS NULL OR m."type"::text <> 'SYSTEM')
       AND m."createdAt" >= $2
     ORDER BY m."conversationId", m."createdAt" DESC, m."id" DESC`,
    conversationIds,
    desdeMensajes,
    ),
  );
  const latestByConversation = new Map(lastMessageRows.map((row) => [row.conversationId, row] as const));

  const leads: MiDiaLead[] = conversations
    .filter((conversation) => !isSnoozed(conversation.contact.metadata, new Date(now)))
    .filter((conversation) => !agendadosParaDespues.has(conversation.contact.id))
    .map((conversation) => {
    const pendiente = pendientePorContacto.get(conversation.contact.id) ?? null;
    const lastMessageAt = conversation.lastMessageAt ?? new Date(now);
    const hoursSinceContact = Math.floor((now - lastMessageAt.getTime()) / (60 * 60 * 1000));
    const message = latestByConversation.get(conversation.id) ?? null;
    return {
      contactId: conversation.contact.id,
      conversationId: conversation.id,
      chatKey: `agent:${conversation.id}`,
      name: conversation.contact.name?.trim() || conversation.contact.phoneNumber,
      phoneNumber: conversation.contact.phoneNumber,
      avatarUrl: conversation.contact.avatarUrl ?? null,
      stage: conversation.contact.crmStage as CrmStage,
      lastMessageAt: lastMessageAt.toISOString(),
      esMio: conversation.assignedToUserId === input.userId,
      hoursSinceContact,
      lastMessagePreview: previewFromMessage(message?.content ?? null, message?.rawPayload, message?.type ?? null),
      waitingOnUs: message?.direction === "INBOUND",
      callDue: Boolean(pendiente) && !agendadosParaDespues.has(conversation.contact.id),
      nextContactAt: pendiente ? pendiente.nextContactAt.toISOString() : null,
      lastCallResultLabel: pendiente ? getCallResultLabel(pendiente.result) ?? pendiente.result : null,
    };
  });

  // Orden: primero los que ESPERAN respuesta (el cliente escribio ultimo), luego por etapa mas
  // caliente, y dentro de eso el mas abandonado primero. Es el orden en que un vendedor atacaria.
  leads.sort((a, b) => {
    // Lo MIO primero: es "mi dia", no la bolsa comun. Los sin dueno quedan abajo, disponibles
    // para quien tenga hueco, pero sin empujar hacia el fondo el trabajo que ya es de uno.
    if (a.esMio !== b.esMio) {
      return a.esMio ? -1 : 1;
    }
    // Una llamada agendada gana: es un compromiso con fecha, no una corazonada de prioridad.
    if (a.callDue !== b.callDue) {
      return a.callDue ? -1 : 1;
    }
    if (a.waitingOnUs !== b.waitingOnUs) {
      return a.waitingOnUs ? -1 : 1;
    }
    const stageDiff = (STAGE_PRIORITY[b.stage] ?? 0) - (STAGE_PRIORITY[a.stage] ?? 0);
    if (stageDiff !== 0) {
      return stageDiff;
    }
    return b.hoursSinceContact - a.hoursSinceContact;
  });

  return { generatedAt: new Date(now).toISOString(), leads: leads.slice(0, MAX_ITEMS) };
}

import { NextResponse, after } from "next/server";
import { auth } from "@/auth";
import { loadAgentConversationDetail } from "@/lib/chat-message-loader";
import { getOfficialApiChatsData } from "@/features/official-api/services/getOfficialApiChatsData";
import { canAccessClientModule, getClientWorkspaceAccessForUserCached } from "@/lib/client-workspace-access";
import { readGatewayConnection, resolveEvolutionMessageMediaUrl } from "@/lib/evolution";
import { WAHA_GATEWAY_KIND, suscribirPresenciaWaha } from "@/lib/waha";
import { canalesQueMonitorea, enmascararSiEsTelefono, enmascararTelefono } from "@/lib/modo-monitoreo";
import { getVisibleChannelIds } from "@/lib/channel-visibility";
import { esJefeDelNegocio } from "@/lib/permisos-del-crm";
import { esSupervisora } from "@/lib/permisos-del-equipo";
import { puedeAbrirChatPorClave } from "@/lib/chats-acceso-por-enlace";
import { scheduleSingleContactAvatarRefresh } from "@/lib/contact-avatar-refresh";
import { persistChatMediaFromDataUrl } from "@/lib/chat-media-storage";
import {
  dependenciasReales,
  hayQueRecuperar,
  recuperarArchivoDeWaha,
  seEstaRecuperando,
} from "@/lib/recuperar-archivo-de-waha";
import { prisma } from "@/lib/prisma";
import { tieneCierrePendiente } from "@/lib/crm-stage-sync";
import { conServerTiming, type MedidorServerTiming } from "@/lib/server-timing";
import { leerUltimaLlamada } from "@/lib/ultima-llamada";
import { leerFichaDelContacto, type FichaDelContacto } from "@/lib/ficha-del-contacto";

const INITIAL_MESSAGE_BATCH_SIZE = 10;
// Al subir se traen 30: con 10 habia que esperar una vuelta al servidor cada pocos mensajes.
const HISTORY_MESSAGE_BATCH_SIZE = 30;
// Presupuesto de tiempo para resolver el medio de un mensaje DENTRO de la respuesta. Si
// Evolution tarda más, devolvemos el mensaje sin el medio (placeholder) para que el chat
// aparezca rápido, y terminamos de resolver/persistir en segundo plano (`after`) para que
// la PRÓXIMA apertura ya lo tenga listo. Antes el endpoint bloqueaba la respuesta entera
// (incluido el texto) hasta descargar TODOS los binarios → apertura de 8-9s.
// Presupuesto para resolver un medio DENTRO de la respuesta. Es corto a proposito: los medios ya
// persistidos (/uploads) se resuelven por fast-path sin red y entran de sobra; lo que este limite
// corta es la descarga contra Evolution, que puede tardar segundos.
//
// Estuvo en 3500ms cuando el chat lo pintaba el SSR de la pagina y /live solo refrescaba por
// detras (la espera no se veia). Ahora abrir un chat no navega, asi que /live es la PRIMERA
// pintada de un chat sin cache: esperar ahi bloquea tambien el texto, y con cientos de medios sin
// persistir bastaba abrir un chat con una foto vieja para comerse los 3,5s. Los lentos se
// resuelven/persisten en segundo plano y el refetch de seguimiento (2,5s) los recoge.
const MEDIA_RESOLVE_RESPONSE_BUDGET_MS = 300;

type ResolvableMediaType = "IMAGE" | "AUDIO" | "VIDEO" | "STICKER";

function isResolvableMediaType(type?: string | null): type is ResolvableMediaType {
  return type === "IMAGE" || type === "AUDIO" || type === "VIDEO" || type === "STICKER";
}

// Persiste un data: URL resuelto en /uploads (igual que el webhook) y devuelve la ruta
// corta y renderable; si no es data:, devuelve la url tal cual. Así la respuesta no carga
// base64 gigante y la fila puede sanearse en BD para que la próxima apertura sea instantánea.
async function persistResolvedMediaUrl(resolvedUrl: string | null, mediaType: ResolvableMediaType) {
  if (!resolvedUrl) {
    return null;
  }

  if (resolvedUrl.startsWith("data:")) {
    const persisted = await persistChatMediaFromDataUrl({ dataUrl: resolvedUrl, mediaType }).catch(() => null);
    // Si no se pudo persistir, devolvemos el data: igualmente para no perder el medio.
    return persisted ?? resolvedUrl;
  }

  return resolvedUrl;
}

function parseChatKey(input: string) {
  if (!input) {
    return null;
  }

  const [source, ...rest] = input.split(":");
  const conversationId = rest.join(":");

  if (!conversationId || (source !== "agent" && source !== "official")) {
    return null;
  }

  return {
    source: source as "agent" | "official",
    conversationId,
  };
}

export const GET = conServerTiming(manejarGet);

async function manejarGet(request: Request, t: MedidorServerTiming) {
  const session = await auth();
  if (!session?.user?.id || !session.user.role || !["ADMIN", "CLIENTE", "EMPLEADO"].includes(session.user.role)) {
    return NextResponse.json({ ok: false, error: "No autorizado" }, { status: 401 });
  }

  // Una sola lectura de acceso por pedido, y de la cache del proceso (45 s, se vacia sola al
  // cambiar usuarios, miembros o negocios: ver cache-de-permisos.ts).
  const access = await getClientWorkspaceAccessForUserCached(session.user.id);
  if (!access || !canAccessClientModule(access, "chats")) {
    return NextResponse.json({ ok: false, error: "No autorizado" }, { status: 403 });
  }

  /*
    Antes aca se volvia a leer la membresia con getPrimaryWorkspaceForUser: la MISMA que ya trae
    `access` (la primera activa por fecha de alta), mas los conteos de agentes, canales y TODAS
    las conversaciones del negocio, que esta ruta no usa. Eran 2-5 consultas mas por pedido.
  */
  const membership = { role: access.membershipRole, workspace: { id: access.workspaceId } };

  const requestUrl = new URL(request.url);
  const chatKey = requestUrl.searchParams.get("chatKey")?.trim() || "";
  const beforeMessageId = requestUrl.searchParams.get("beforeMessageId")?.trim() || "";
  const batchSizeParam = requestUrl.searchParams.get("batchSize")?.trim() || "";
  // Abrir el chat en un mensaje del buscador (ver loadAgentConversationDetail).
  const desdeMessageId = requestUrl.searchParams.get("desde")?.trim() || "";
  // Tocar una cita: llegar hasta el mensaje citado, que solo se conoce por su id de WhatsApp.
  const citadoParam = requestUrl.searchParams.get("citado")?.trim() || "";
  const desdeIdDeWhatsApp = /^[A-Za-z0-9.:-]{8,128}$/.test(citadoParam) ? citadoParam : "";
  /*
    PRECARGA: traer el chat sin "abrirlo".

    La lista lo pide antes de que la asesora toque (al pasar el mouse, y los primeros de la lista)
    para que se vea al instante. Eso NO es abrirlo: no marca leidos -si no, el contador de no leidos
    se borraba con solo pasar el mouse- ni suscribe la presencia ni refresca la foto.
  */
  const esPrecarga = requestUrl.searchParams.get("precarga") === "1";
  const parsed = parseChatKey(chatKey);

  if (!parsed) {
    return NextResponse.json({ ok: false, error: "Chat invalido" }, { status: 400 });
  }

  /*
    Los mensajes salen YA, en paralelo con la verificacion de acceso de abajo: antes se esperaba a
    terminar los permisos (4 o 5 consultas en fila) para recien empezar a leer el chat. Si el acceso
    se niega, lo leido se tira sin responder nada de el: la respuesta es la misma que antes.
  */
  const detallePromesa =
    parsed.source === "agent"
      ? loadAgentConversationDetail({
          workspaceId: membership.workspace.id,
          conversationId: parsed.conversationId,
          beforeMessageId: beforeMessageId || null,
          desdeMessageId: desdeMessageId || null,
          desdeIdDeWhatsApp: desdeIdDeWhatsApp || null,
          batchSize: batchSizeParam
            ? Number.parseInt(batchSizeParam, 10)
            : (beforeMessageId ? HISTORY_MESSAGE_BATCH_SIZE : INITIAL_MESSAGE_BATCH_SIZE),
        })
      : null;
  // Si se responde antes de esperarla (acceso negado), un error de la base no queda suelto.
  void detallePromesa?.catch(() => null);

  /*
    Modo monitoreo: los telefonos salen tapados tambien por aca.

    Esta ruta es la que carga el chat abierto cuando se hace clic en la lista, sin recargar la
    pagina. Tapando solo en el render del servidor, bastaba con abrir un chat para que el numero
    real volviera entero. Ver `modo-monitoreo.ts`.

    Quien pide el chat tiene que poder abrirlo (mismas reglas que la lista de la bandeja).

    Sin esto, llamando directo a esta ruta con la clave de un chat ajeno se leian sus mensajes
    aunque la pantalla ya no lo abriera. Se responde igual que con un chat que no existe.

    Las tres lecturas no dependen una de otra: van juntas.
  */
  const [canalesMonitoreados, esJefe, canalesVisibles] = await Promise.all([
    canalesQueMonitorea({
      workspaceId: membership.workspace.id,
      userId: session.user.id,
    }),
    esJefeDelNegocio(access) ? Promise.resolve(true) : esSupervisora(membership.workspace.id, session.user.id),
    getVisibleChannelIds({
      workspaceId: membership.workspace.id,
      userId: session.user.id,
      esJefe: access.isOwner || access.role === "ADMIN",
    }),
  ]);
  const taparTelefonos = canalesMonitoreados.length > 0;
  t.marca("auth");

  const permitido = await puedeAbrirChatPorClave({
    workspaceId: membership.workspace.id,
    userId: session.user.id,
    fuente: parsed.source,
    conversationId: parsed.conversationId,
    esJefe,
    canalesVisibles,
    canalesMonitoreados,
  });
  if (!permitido) {
    return NextResponse.json({ ok: false, error: "Conversacion no encontrada" }, { status: 404 });
  }

  /**
   * Chats del canal de API OFICIAL.
   *
   * Este endpoint es el que se llama al hacer CLIC en un chat (abrir un chat ya no navega al
   * servidor). Solo aceptaba claves "agent:", asi que con un chat oficial devolvia 400 y los
   * mensajes NO llegaban por aca: aparecian recien cuando el servidor volvia a armar la
   * pantalla entera, o sea hasta 8 segundos despues. En el canal viejo eso tarda ~300ms.
   *
   * Se reutiliza el MISMO cargador que usa la pantalla (getOfficialApiChatsData), no una copia:
   * asi el chat sale igual por los dos caminos, y de paso hereda lo que ese cargador ya hace al
   * abrir un chat (marcar leidos, recuperar fotos que falten).
   *
   * Paginar hacia arriba todavia no aplica aca: el cargador trae los ultimos 20 mensajes.
   */
  if (parsed.source === "official") {
    // Ir a un mensaje viejo ("Buscar mensajes"): desde el hasta el ultimo, con el mismo tope del otro canal.
    const objetivo = desdeMessageId
      ? await prisma.officialApiMessage.findFirst({
          where: { id: desdeMessageId, conversationId: parsed.conversationId },
          select: { createdAt: true },
        })
      : null;
    const mensajesDelChat = objetivo
      ? Math.min(
          (await prisma.officialApiMessage.count({
            where: { conversationId: parsed.conversationId, createdAt: { gte: objetivo.createdAt } },
          })) + 10,
          1000,
        )
      : undefined;
    const data = await getOfficialApiChatsData({
      workspaceId: membership.workspace.id,
      conversationId: parsed.conversationId,
      includeSelectedConversation: true,
      // Para que solo la dueña del chat lo marque leido.
      currentUserId: session.user.id,
      mensajesDelChat,
    });
    t.marca("oficial");

    const detalle = data.selectedConversation;
    if (!detalle) {
      return NextResponse.json({ ok: false, error: "Conversacion no encontrada" }, { status: 404 });
    }

    const etiqueta =
      detalle.contact.name?.trim() || detalle.contact.phoneNumber?.trim() || detalle.contact.waId;

    return NextResponse.json({
      ok: true,
      conversation: {
        id: detalle.id,
        agentId: null,
        status: detalle.status,
        automationPaused: detalle.automationPaused,
        label: taparTelefonos ? enmascararSiEsTelefono(etiqueta) : etiqueta,
        secondaryLabel: taparTelefonos
          ? enmascararTelefono(detalle.contact.phoneNumber?.trim() || detalle.contact.waId)
          : detalle.contact.phoneNumber?.trim() || detalle.contact.waId,
        avatarUrl: null,
        // La ficha del CRM, no la de la tabla oficial: es la que usan etapa, etiquetas y guiones.
        contactId: detalle.contact.crmContactId ?? null,
        crmStage: detalle.contact.crmStage ?? null,
        // Quien lo tiene: sin esto la ficha no podia mostrar la asesora del chat oficial abierto con
        // un toque, y mostraba la del chat anterior hasta que se volvia a pedir la pantalla entera.
        assignedTo: detalle.assignedTo ?? null,
        // El canal oficial no guarda historial de WhatsApp: el boton no debe aparecer.
        canImportHistory: false,
        hasMoreMessages: false,
        loadMoreCursor: null,
        // El mensaje fijado (solo CRM). Siempre viaja, null incluido: si faltara, la pantalla se
        // quedaria con el fijado viejo.
        mensajeFijado: detalle.mensajeFijado ?? null,
        messages: detalle.messages.map((mensaje) => ({
          id: mensaje.id,
          content: mensaje.content,
          direction: mensaje.direction,
          createdAt: mensaje.createdAt,
          editedAt: null,
          deletedAt: null,
          authorType: mensaje.direction === "OUTBOUND" ? "bot" : "user",
          outboundStatusLabel: mensaje.direction === "OUTBOUND" ? mensaje.status : null,
          type: mensaje.type,
          mediaUrl: mensaje.mediaUrl,
          rawPayload: mensaje.rawPayload,
          errorDetail: mensaje.errorDetail ?? null,
        })),
      },
    });
  }

  const conversation = await detallePromesa;

  t.marca("mensajes");

  if (!conversation) {
    return NextResponse.json({ ok: false, error: "Conversacion no encontrada" }, { status: 404 });
  }

  // Marcar como leidos los entrantes al ABRIR el chat. Antes lo hacia el server component de
  // /cliente/chats, pero abrir un chat ya no navega alli, asi que el marcado vive aca: este
  // endpoint es el que se llama al abrir. Solo en la carga INICIAL (sin beforeMessageId):
  // paginar historial hacia arriba no debe marcar nada. Diferido con after() para no bloquear.
  if (!beforeMessageId && !esPrecarga) {
    const conversationIdForRead = parsed.conversationId;
    const workspaceIdForRead = membership.workspace.id;
    const quienMira = session.user.id;
    after(async () => {
      try {
        await prisma.message.updateMany({
          where: {
            workspaceId: workspaceIdForRead,
            conversationId: conversationIdForRead,
            direction: "INBOUND",
            readAt: null,
            /*
              Solo la DUEÑA del chat lo marca leido (Alex, 05-10-2026).

              El leido es uno solo para todo el equipo: si un administrador tenia abierto el chat de
              Genesis, cada mensaje se marcaba leido al instante y a ella el globo verde le aparecia y
              se le borraba sin haberlo visto. Un chat sin dueña lo marca cualquiera, como siempre.
            */
            conversation: {
              OR: [{ assignedToUserId: null }, { assignedToUserId: quienMira }, { segundoAsesorId: quienMira }],
            },
          },
          data: { readAt: new Date() },
        });
      } catch {
        // Si falla, el badge se recalcula en la proxima carga: no rompemos la apertura del chat.
      }
    });
  }

  const instanceName = conversation.channel?.evolutionInstanceName?.trim() || null;

  /*
    Suscribir la presencia de ESTE contacto, cada vez que se abre el chat.

    WhatsApp solo avisa "esta escribiendo" de los contactos suscritos, y la suscripcion CADUCA a
    los pocos minutos. Hacerlo una sola vez daria una funcion que anda al principio y despues deja
    de andar sin motivo aparente, que es peor que no tenerla.

    Va en segundo plano y solo al ABRIR el chat: paginar hacia arriba no tiene por que resuscribir.
  */
  /*
    El `metadata` de la linea (a que gateway pertenece) ya no viene con el chat: eran ~26 KB por
    apertura que se leian solo para esto. Se lee aca, despues de responder, fuera de lo que espera
    la asesora.
  */
  const canalPresencia = conversation.channel?.id ?? null;
  const telefonoPresencia = conversation.contact?.phoneNumber?.trim();
  if (instanceName && canalPresencia && telefonoPresencia && !beforeMessageId && !esPrecarga) {
    after(async () => {
      const linea = await prisma.whatsAppChannel
        .findUnique({ where: { id: canalPresencia }, select: { metadata: true } })
        .catch(() => null);
      const conexionPresencia = readGatewayConnection(linea?.metadata ?? null);
      if (conexionPresencia?.kind !== WAHA_GATEWAY_KIND) {
        return;
      }
      await suscribirPresenciaWaha({
        connection: {
          baseUrl: conexionPresencia.baseUrl,
          apiToken: conexionPresencia.apiToken,
        },
        sesion: instanceName,
        telefono: telefonoPresencia,
      });
    });
  }
  /*
    La ultima llamada viaja CON los mensajes, solo al ABRIR el chat.

    Antes el aviso "Llamada saliente · ¿Cómo quedó?" la pedia aparte con una server action
    (sesion + acceso + esta misma consulta) que esperaba a que el navegador quedara libre y en
    fila detras de las otras: llegaba 1-3 s despues y empujaba los mensajes hacia abajo. Aca es
    una sola consulta, en paralelo con los medios, y entra en el mismo cuadro que los mensajes.

    Solo la pide quien ABRE el chat (`conLlamada=1`): los refrescos en vivo, la precarga, el
    menu del contacto, paginar hacia arriba y el refresco de medios no la piden, asi ninguno de
    ellos suma una consulta. Sin el modulo de Llamadas no hay aviso (null), igual que la action.
  */
  const incluirLlamada =
    !beforeMessageId &&
    !esPrecarga &&
    requestUrl.searchParams.get("conLlamada") === "1" &&
    canAccessClientModule(access, "llamadas");
  const ultimaLlamadaPromesa = incluirLlamada
    ? leerUltimaLlamada(membership.workspace.id, conversation.contact.id).catch(() => undefined)
    : Promise.resolve(undefined);
  /*
    LA FICHA Y EL INTERRUPTOR DE SEGUIMIENTOS, EN ESTA MISMA RESPUESTA (velocidad, 10-nov-2026).

    Se pedian con dos acciones de servidor al abrir el chat, en fila detras de las demas (medido en
    produccion: 0,6-1,4 s cada una y el servidor ocupado ~3 s por apertura). Solo al ABRIR (la misma
    condicion que la llamada, sin pedir el modulo de Llamadas): ni la precarga, ni los refrescos, ni
    paginar hacia arriba las piden. undefined = no viajan y el navegador las pide como antes.
  */
  const abriendoElChat = !beforeMessageId && !esPrecarga && requestUrl.searchParams.get("conLlamada") === "1";
  const fichaPromesa: Promise<FichaDelContacto | null | undefined> = abriendoElChat
    ? leerFichaDelContacto({
        workspaceId: membership.workspace.id,
        userId: session.user.id,
        contactId: conversation.contact.id,
      }).catch(() => undefined)
    : Promise.resolve(undefined);
  const seguimientosPromesa: Promise<boolean | undefined> = abriendoElChat
    ? prisma.conversation
        .findFirst({
          where: { id: parsed.conversationId, workspaceId: membership.workspace.id },
          select: { seguimientosApagados: true },
        })
        .then((fila) => (fila ? fila.seguimientosApagados : undefined))
        .catch(() => undefined)
    : Promise.resolve(undefined);

  // Saneos de BD (mediaUrl → ruta persistida) y resoluciones lentas que se terminan
  // después de responder, para que la próxima apertura del chat sea instantánea.
  const mediaUrlDbUpdates: Array<{ id: string; mediaUrl: string }> = [];
  const backgroundMediaTasks: Array<() => Promise<void>> = [];

  const messages = await Promise.all(
    conversation.messages.map(async (message) => {
      const base = {
        ...message,
        createdAt: message.createdAt.toISOString(),
        /*
          El acuse, con el nombre que espera la burbuja.

          Sin esta linea el refresco en vivo devolvia el estado crudo y no el campo que la burbuja
          mira, asi que el check aparecia al abrir el chat -eso lo pinta el servidor- y desaparecia
          un segundo despues, cuando el refresco pisaba los mensajes con una version sin acuse.
        */
        outboundStatusLabel: message.direction === "OUTBOUND" ? message.status : null,
      };

      if (!isResolvableMediaType(message.type)) {
        return { ...base, mediaUrl: message.mediaUrl };
      }

      const mediaType = message.type;
      const resolution = resolveEvolutionMessageMediaUrl({
        instanceName,
        messageId: message.externalId ?? message.id,
        mediaType,
        mediaUrl: message.mediaUrl,
        rawPayload: message.rawPayload,
      });

      // Esperamos la resolución solo hasta el presupuesto; si tarda más, no bloqueamos.
      const raced = await Promise.race([
        resolution.then((value) => ({ inTime: true as const, value })),
        new Promise<{ inTime: false }>((resolve) => {
          setTimeout(() => resolve({ inTime: false }), MEDIA_RESOLVE_RESPONSE_BUDGET_MS);
        }),
      ]);

      if (raced.inTime) {
        const finalUrl = await persistResolvedMediaUrl(raced.value, mediaType);
        if (finalUrl && finalUrl !== message.mediaUrl && !finalUrl.startsWith("data:")) {
          mediaUrlDbUpdates.push({ id: message.id, mediaUrl: finalUrl });
        }
        return { ...base, mediaUrl: finalUrl ?? message.mediaUrl };
      }

      // Resolución lenta: respondemos con el valor ya guardado (lo mismo que muestra el
      // SSR, nunca peor) para que el chat aparezca rápido, y terminamos de resolver +
      // persistir en segundo plano para curar la fila de cara a la PRÓXIMA apertura.
      backgroundMediaTasks.push(async () => {
        const resolved = await resolution.catch(() => null);
        const persisted = await persistResolvedMediaUrl(resolved, mediaType);
        if (persisted && persisted !== message.mediaUrl && !persisted.startsWith("data:")) {
          await prisma.message.update({ where: { id: message.id }, data: { mediaUrl: persisted } }).catch(() => {});
        }
      });
      return { ...base, mediaUrl: message.mediaUrl };
    }),
  );
  t.marca("medios");

  /*
    Un archivo que quedó apuntando a WAHA no se ve (esa dirección pide la clave de la línea): se
    recupera en segundo plano y la fila pasa a /uploads. El navegador vuelve a pedir el chat a los
    2,5 s y ya lo trae (Alex, 23-nov-2026: los videos de las clientas no se veían en el celular).
  */
  let archivoDeWahaEnCurso = false;
  for (const message of messages) {
    if (!isResolvableMediaType(message.type) && message.type !== "DOCUMENT") continue;
    const conArchivo = { id: message.id, externalId: message.externalId ?? null, mediaUrl: message.mediaUrl ?? null, type: message.type };
    if (seEstaRecuperando(message.id)) archivoDeWahaEnCurso = true;
    if (!hayQueRecuperar(conArchivo)) continue;
    backgroundMediaTasks.push(async () => {
      await recuperarArchivoDeWaha(conArchivo, await dependenciasReales());
    });
  }

  const [ultimaLlamada, ficha, seguimientosApagados] = await Promise.all([
    ultimaLlamadaPromesa,
    fichaPromesa,
    seguimientosPromesa,
  ]);
  /*
    Quedaron medios resolviendose en segundo plano. Solo en ese caso el navegador vuelve a pedir
    el chat a los 2,5 s para recogerlos; antes lo hacia SIEMPRE, en cada apertura.
  */
  const mediosPendientes = backgroundMediaTasks.length > 0 || archivoDeWahaEnCurso;

  if (mediaUrlDbUpdates.length > 0 || backgroundMediaTasks.length > 0) {
    after(async () => {
      await Promise.allSettled([
        ...mediaUrlDbUpdates.map((update) =>
          prisma.message.update({ where: { id: update.id }, data: { mediaUrl: update.mediaUrl } }).catch(() => {}),
        ),
        ...backgroundMediaTasks.map((task) => task()),
      ]);
    });
  }

  // Al abrir la conversación, refresca la foto de perfil de ESTE contacto (sin esperar el
  // turno del refresco en segundo plano), para que la foto aparezca pronto en el CRM. Al subir a
  // ver mensajes viejos (beforeMessageId) no: el chat ya estaba abierto y la foto ya se pidio.
  if (instanceName && conversation.contact.phoneNumber && !esPrecarga && !beforeMessageId) {
    scheduleSingleContactAvatarRefresh({
      contactId: conversation.contact.id,
      phoneNumber: conversation.contact.phoneNumber,
      instanceName,
    });
  }

  /*
    La linea NO viaja al navegador.

    `...conversation` arrastraba `channel.metadata` entero: la clave del gateway de WhatsApp, el
    token de la instancia y los flujos completos (26 de los 40 KB de cada apertura). El navegador no
    lo usa -le alcanza con `channelId`- y cualquier asesora podia leer las claves con las
    herramientas del navegador (medido el 05-10-2026).
  */
  const { channel, ...conversacionSinLinea } = conversation;

  return NextResponse.json({
    ok: true,
    conversation: {
      ...conversacionSinLinea,
      /*
        El contacto se reescribe entero, no solo las etiquetas.

        Arriba hay un `...conversation` que arrastra el contacto COMPLETO, con su telefono real
        adentro. Tapar `secondaryLabel` y dejar eso seria tapar la puerta y abrir la ventana: el
        numero viajaba igual y se leia con las herramientas del navegador.
      */
      ...(taparTelefonos
        ? {
            contact: {
              ...conversation.contact,
              phoneNumber: enmascararTelefono(conversation.contact.phoneNumber),
            },
          }
        : {}),
      label: taparTelefonos
        ? enmascararSiEsTelefono(conversation.contact.name?.trim() || conversation.contact.phoneNumber)
        : conversation.contact.name?.trim() || conversation.contact.phoneNumber,
      secondaryLabel: taparTelefonos
        ? enmascararTelefono(conversation.contact.phoneNumber)
        : conversation.contact.phoneNumber,
      avatarUrl: conversation.contact.avatarUrl ?? null,
      contactId: conversation.contact.id,
      // Se suben al nivel de la conversacion para que el cliente pueda dibujar los controles de
      // la cabecera sin conocer la forma anidada. canImportHistory sigue la misma regla que el
      // server component: solo los canales con instancia de Evolution guardan historial (evogo
      // responde 404), y sin esto el boton aparecia y fallaba en la cara de la asesora.
      crmStage: conversation.contact.crmStage ?? null,
      // Si al abrir el chat hay que preguntarle a la asesora si se cerro la venta. Viaja por ACA
      // ademas de por el render del servidor: abrir un chat con clic no recarga la pagina, asi que
      // lo que solo arma el servidor en la carga inicial no existe en el uso real.
      cierrePendiente: tieneCierrePendiente(conversation.contact.metadata),
      channelId: channel?.id ?? null,
      // Solo el nombre de la linea (Ventas 1, Admin...), para el encabezado del chat.
      channelName: channel?.name?.trim() || null,
      canImportHistory: Boolean(channel?.evolutionInstanceName),
      /*
        QUIEN TIENE EL CHAT. Se cargaba y no se devolvia.

        Por eso la fila de la lista y el panel de la derecha se contradecian: el panel decia
        "Ingrid Sanchez" y la fila seguia diciendo "Maria Bautista" (Alex, 28-09-2026). Abrir un
        chat no recarga la pagina, asi que la fila solo se enteraba de un cambio de dueño cuando
        se volvia a pedir la lista entera. Ahora viaja en cada refresco del chat abierto.
      */
      assignedTo: conversation.assignedTo ?? null,
      // El segundo asesor, para el boton "Agregar asesor" de la ficha.
      segundoAsesorId: conversation.segundoAsesorId ?? null,
      segundoAsesorNombre: conversation.segundoAsesorNombre ?? null,
      // Candado "No reasignar" (ISO). Siempre viaja, null incluido: al apagarlo se va sin recargar.
      noReasignarAt: conversation.noReasignarAt ?? null,
      noReasignarPor: conversation.noReasignarPor ?? null,
      // El mensaje fijado (solo CRM). Siempre viaja, null incluido, para que la franja se vaya sola.
      mensajeFijado: conversation.mensajeFijado ?? null,
      // undefined = no se pidio (sin conLlamada=1): el JSON no la lleva y el navegador conserva la
      // que ya tenia.
      ...(ultimaLlamada !== undefined ? { ultimaLlamada } : {}),
      // Al abrir: la ficha del contacto y si los seguimientos automaticos estan apagados (ver arriba).
      ...(ficha ? { ficha } : {}),
      ...(seguimientosApagados !== undefined ? { seguimientosApagados } : {}),
      messages,
    },
    mediosPendientes,
  });
}

import type { ReactNode } from "react";
import type { PreferenciaDePastillas } from "@/features/chats/domain/orden-de-las-pastillas";
import type { UltimaLlamada } from "@/lib/ultima-llamada";
import type { MensajeFijado } from "@/lib/chats/mensaje-fijado";

export type SharedInboxConversationItemLike = Partial<Omit<SharedInboxConversationItem, "lastMessageAt">> & {
  id?: string;
  key?: string;
  conversationId?: string;
  href?: string;
  lastMessageAt?: Date | string | null;
};

export type SharedInboxConversationItem = {
  id: string;
  source: "agent" | "official";
  agentId?: string | null;
  // Canal de la conversacion. Se usa para descartar los chats que llegan por realtime de
  // un canal distinto al que se esta viendo (se colaban en la lista filtrada).
  channelId?: string | null;
  /** El nombre de la linea (Ventas 1, Ventas 2...), para distinguirlas viendo "Todas" juntas. */
  channelName?: string | null;
  contactId?: string | null;
  label: string;
  secondaryLabel: string;
  tags?: Array<{
    label: string;
    color: string;
  }>;
  channelType?: "whatsapp" | "whatsapp_official" | "instagram" | "facebook";
  incomingCount?: number | null;
  avatarUrl?: string | null;
  assignedToName?: string | null;
  /**
   * Id de quien tiene el chat (null = sin asignar; undefined = la fila no lo trae). Junto con
   * `automationPaused`, `crmStage` y `status` alcanza para dibujar la barra del chat al tocar la
   * fila, sin esperar a /live. Salen de la misma consulta de la lista: 0 consultas mas.
   */
  assignedToUserId?: string | null;
  /** El segundo asesor del chat (null = no tiene; undefined = la fila no lo trae). */
  segundoAsesorId?: string | null;
  segundoAsesorNombre?: string | null;
  automationPaused?: boolean | null;
  /**
   * Candado "No reasignar" (ISO): desde cuando lo tiene prendido y quien lo prendio. Null = sin
   * candado; undefined = la fila no lo trae (chats oficiales). Si esta vigente lo dice candadoVigente.
   */
  noReasignarAt?: string | null;
  noReasignarPor?: string | null;
  // Etapa del CRM del contacto, para mostrar el badge de etapa en la fila de la lista.
  crmStage?: string | null;
  // Abierta o resuelta: el menu de la fila necesita saberlo para ofrecer "Resolver" o "Reabrir".
  status?: "OPEN" | "PENDING" | "CLOSED" | "ARCHIVED" | null;
  lastMessage: string | null;
  lastMessageType?: SharedInboxMessageItem["type"] | null;
  lastMessageDirection?: "INBOUND" | "OUTBOUND" | null;
  /**
   * Desde cuando el cliente espera respuesta (el primero sin contestar). OJO con la diferencia:
   * undefined = la fila no trae el dato; null = ya contestado.
   */
  sinResponderDesde?: Date | string | null;
  /**
   * Desde cuando espera respuesta de una PERSONA (ISO), sacado del `espera.chats` del ultimo
   * /counts. No se guarda en la lista: la bandeja lo agrega al dibujar, asi el tiempo real no lo
   * pisa. undefined = no esta esperando (o no se pudo saber).
   */
  esperaDesde?: string;
  /** Acuse del ultimo mensaje. Solo se dibuja si es NUESTRO: al del cliente no le corresponde. */
  lastMessageStatus?: string | null;
  lastMessageAt?: Date | null;
  /**
   * True = es el chat abierto y NO cumple el filtro de la lista: viene solo para que el panel lo
   * abra, y la lista no lo debe contar ni dibujar (ver features/chats/domain/chat-abierto-fuera-de-la-vista).
   * false = la fila cumple el filtro (vino en la tanda o de /list). undefined = la fila no lo dice.
   */
  fueraDeLaVista?: boolean;
  href: string;
};

export type SharedInboxMessageItem = {
  id: string;
  /** Id de WhatsApp. Es lo que trae una cita para decir a que mensaje responde. */
  externalId?: string | null;
  content: string | null;
  direction: "INBOUND" | "OUTBOUND";
  createdAt: Date;
  editedAt?: Date | null;
  deletedAt?: Date | null;
  authorType?: "user" | "bot";
  outboundStatusLabel?: string | null;
  // Motivo del rechazo cuando el envio fallo: la burbuja lo muestra en vez de un icono mudo.
  errorDetail?: string | null;
  type?: "TEXT" | "IMAGE" | "AUDIO" | "VIDEO" | "STICKER" | "DOCUMENT" | "LOCATION" | "CONTACTS" | "BUTTON" | "TEMPLATE" | "SYSTEM" | "INTERACTIVE";
  mediaUrl?: string | null;
  // Reaccion del cliente sobre este mensaje (👍 ❤️ …). Se dibuja pegada a la burbuja, abajo a la
  // derecha, como en WhatsApp; NO es un mensaje aparte.
  reactionEmoji?: string | null;
  /** La nota de voz pasada a texto (ver transcripcion-de-audios). "" = no habia voz. */
  transcripcion?: string | null;
  rawPayload?: unknown;
};

export type SharedInboxSelectedConversation = {
  id: string;
  label: string;
  secondaryLabel: string;
  tags?: Array<{
    label: string;
    color: string;
  }>;
  avatarUrl?: string | null;
  contactId?: string | null;
  contactName?: string | null;
  messages: SharedInboxMessageItem[];
  automationPaused?: boolean;
  // Datos de los controles de la cabecera (etapa, resolver, asignar, importar historial). Los
  // trae /api/cliente/chats/live para poder dibujar esos botones en el CLIENTE: antes los armaba
  // el servidor por chat y, al abrir un chat sin navegar, quedaban congelados o desaparecian.
  crmStage?: string | null;
  /** El cliente entrego datos de compra y falta que una persona diga si se cerro. */
  cierrePendiente?: boolean;
  // Canal al que pertenece el chat: define por QUE numero sale una llamada hecha desde aca.
  channelId?: string | null;
  channelName?: string | null;
  status?: "OPEN" | "PENDING" | "CLOSED" | "ARCHIVED" | null;
  assignedTo?: { id: string; name: string | null; email: string | null } | null;
  /** El segundo asesor (ver chats-asignacion-compartida). undefined = no vino y se conserva el de antes. */
  segundoAsesorId?: string | null;
  segundoAsesorNombre?: string | null;
  /** Candado "No reasignar" (ISO). Null = sin candado; undefined = no vino y se conserva el de antes. */
  noReasignarAt?: string | null;
  noReasignarPor?: string | null;
  canImportHistory?: boolean;
  loadMoreHref?: string | null;
  loadMoreCursor?: string | null;
  hasMoreMessages?: boolean;
  cacheKey?: string | null;
  isPreview?: boolean;
  /**
   * La ultima llamada con el contacto, para el aviso de arriba de los mensajes. La trae /live al
   * abrir el chat (conLlamada=1). undefined = no llego por ahi y el aviso la pide por su cuenta.
   */
  ultimaLlamada?: UltimaLlamada | null;
  /**
   * El mensaje fijado del chat (Fijar del menu del mensaje, solo CRM). Lo trae /live siempre: null =
   * no hay, o se elimino o ya no existe. undefined = no vino (cache vieja) y se conserva el de antes.
   */
  mensajeFijado?: MensajeFijado | null;
};

export type OptimisticDraftMessage = SharedInboxMessageItem & {
  conversationId: string;
  isOptimistic: true;
  /**
   * Texto tal como lo escribio la persona, SIN firma. `content` puede llevar la firma arriba
   * (para que la burbuja se vea igual que la real); la conciliacion con el mensaje guardado se
   * hace contra este texto ("el real termina con esto"), asi no se duplica aunque la firma haya
   * cambiado en otra pestaña.
   */
  matchContent?: string;
  /**
   * Con que se mando: la clave del chat (para el candado anti doble envio) y los campos del
   * formulario tal cual. "Reintentar" los reusa: vuelve al MISMO chat, aunque la asesora haya
   * cambiado de chat entre medio.
   */
  envio?: { chatKey: string; campos: Array<[string, string]> };
};

export type ComposerReplyTarget = {
  id: string;
  /** Id de WhatsApp, para que tocar la cita lleve al mensaje apenas se envia. */
  externalId?: string | null;
  content: string;
  type: SharedInboxMessageItem["type"];
  direction: "INBOUND" | "OUTBOUND";
};

export type LiveConversationSnapshot = SharedInboxSelectedConversation & {
  messages: Array<SharedInboxMessageItem & { createdAt: Date }>;
};

export type LiveConversationListSnapshot = SharedInboxConversationItem & {
  lastMessageAt: Date | null;
};

export type ConversationContactUpdateDetail = {
  contactId: string;
  name: string;
};

export type ConversationTagsUpdateDetail = {
  contactId: string;
  tags: Array<{
    label: string;
    color: string;
  }>;
};

export type SharedInboxSidebarItem = {
  id: string;
  label: string;
  helper?: string;
  href: string;
  isActive?: boolean;
  channelType?: SharedInboxConversationItem["channelType"];
};

/**
 * A quién pertenecen los chats que se ven.
 *
 * `user:<id>` es para los jefes: mirar la bandeja de UNA asesora en particular, que es como se
 * revisa si alguien está atendiendo bien (Alex, 25-09-2026). A una asesora el servidor le impone
 * "mine" pase lo que pase.
 */
export type AssignedFilter = "all" | "mine" | "unassigned" | `user:${string}`;
export type StatusFilter = "all" | "open" | "resolved";

export type SharedInboxProps = {
  searchAction: string;
  selectedConversationId: string;
  mobileConversationActive?: boolean;
  searchQuery: string;
  selectedConnectionKey?: string;
  assignedFilter?: AssignedFilter;
  statusFilter?: StatusFilter;
  /**
   * Los filtros nuevos con los que el SERVIDOR armo `conversations` (paramsDeFiltros unidos con
   * "&"). Junto con assignedFilter/statusFilter dicen de que vista es la lista que vino del servidor.
   */
  filtrosDelServidor?: string;
  /** El servidor armo `conversations` como la lista "Esperando" (`espera=1`), en su orden. */
  esperaDelServidor?: boolean;
  isManager?: boolean;
  /**
   * Pestañas y filtros de jefe (Todas, Sin asignar, Por asesora) SIN serlo: es la monitora. Solo
   * cambia lo que se puede filtrar en la bandeja; los permisos de la ficha siguen con isManager.
   */
  veTodoElEquipo?: boolean;
  /** Claves (`agent:<id>` / `official:<id>`) que quien mira fijo arriba de su bandeja. */
  chatsFijados?: string[];
  /**
   * Las listas y el orden de las pastillas de quien mira, leidos con la pagina (ver AppSidebar):
   * la fila sale completa sin esperar otro pedido.
   */
  /** Quien mira (para pintar "Mías" al instante con la lista que ya esta en memoria). */
  usuarioActualId?: string | null;
  pastillasIniciales?: {
    listas: Array<{ id: string; nombre: string; query: string }>;
    preferencia: PreferenciaDePastillas;
  } | null;
  /** Dueño o admin: ve "Bloquear contacto" en el menú de cada fila. */
  puedeBloquear?: boolean;
  /** La firma de quien escribe, para dejarla visible en el compositor. */
  chatSignature?: string;
  conversationListApiPath?: string;
  initialConversationBatchSize?: number;
  initialHasMoreConversations?: boolean;
  /**
   * Desde que fila de la BASE sigue la proxima pagina.
   *
   * No es lo mismo que la cantidad de chats que se ven: el servidor descarta los leads pospuestos
   * despues de leer, asi que muestra menos filas de las que consumio. Contando los mostrados el
   * offset se corre hacia atras y la pagina siguiente devuelve chats repetidos.
   */
  initialConversationOffset?: number;
  sidebarItems?: SharedInboxSidebarItem[];
  conversations: SharedInboxConversationItem[];
  selectedConversation: SharedInboxSelectedConversation | null;
  selectedConversationTags?: Array<{
    label: string;
    color: string;
  }>;
  backHref: string;
  headerBadge?: ReactNode;
  headerActions?: ReactNode;
  /** La barra de abajo de la cabecera angosta (etapa, agente, resolver, posponer, asignar). */
  headerBar?: ReactNode;
  contactPanelActions?: ReactNode;
  // Acciones de la cabecera del panel de contacto (al lado del titulo "Contacto").
  contactPanelHeaderActions?: ReactNode;
  composer?: {
    action: (formData: FormData) => void | Promise<{ ok: boolean; error?: string; suppressOptimistic?: boolean } | void>;
    hiddenFields: Array<{ name: string; value: string }>;
    placeholder?: string;
    audio?: {
      uploadPath: string;
      conversationId: string;
      source: string;
      agentId: string;
      returnTo: string;
      sendAction: (input: {
        source: string;
        conversationId: string;
        agentId: string;
        audioUrl: string;
        returnTo: string;
      }) => Promise<{ ok: true } | { error: string }>;
    };
    media?: {
      uploadPath: string;
      conversationId: string;
      source: string;
      agentId: string;
      returnTo: string;
      sendAction: (input: {
        source: string;
        conversationId: string;
        agentId: string;
        mediaUrl: string;
        mediaType: "IMAGE" | "VIDEO" | "DOCUMENT";
        fileName: string;
        mimeType: string;
        caption?: string;
        returnTo: string;
        /** Numero unico del envio: con el, un reintento no sale dos veces (fotos-en-envio.ts). */
        clientMessageId?: string;
      }) => Promise<{ ok: true } | { error: string }>;
    };
  };
  emptyListTitle: string;
  emptyListDescription: string;
  emptySelectionTitle: string;
  emptySelectionDescription: string;
  messageScrollBehavior?: "bottom" | "preserve";
};

/**
 * Aviso de que un chat se resolvio (o se reabrio) desde el panel.
 *
 * La lista de la bandeja solo hace upsert —nunca quita— asi que un chat resuelto seguia a la
 * vista hasta recargar la pagina: la asesora le daba a "Resolver" y ahi seguia. El boton avisa
 * por este evento y la bandeja lo saca si ya no corresponde al filtro que se esta viendo.
 */
export const CHAT_STATUS_CHANGED_EVENT = "chat:status-changed";

export type ChatStatusChangedDetail = {
  conversationId: string;
  source: "agent" | "official";
  resolved: boolean;
};

/**
 * Se pospuso un chat: sale de la bandeja EN EL ACTO.
 *
 * Va aparte de "chat:status-changed" porque posponer NO es resolver: la conversacion sigue
 * abierta. Y tiene que salir con cualquier filtro puesto (Abiertas, Resueltas o Todas), cosa que
 * el evento de estado no hace — mira si el chat "ya no corresponde" al filtro, y un pospuesto
 * sigue correspondiendo.
 */
export const CHAT_SNOOZED_EVENT = "chat:snoozed";

export type ChatSnoozedDetail = {
  conversationId: string;
  source: "agent" | "official";
};

/** "Buscar mensajes" del menu de tres puntos: el panel del chat abre su buscador. */
export const BUSCAR_EN_EL_CHAT_EVENT = "chat:buscar-mensajes";

/** Un mensaje que coincide con lo buscado (seccion "Mensajes" del buscador, ver buscar-mensajes). */
export type MensajeEncontrado = {
  id: string;
  chatKey: string;
  nombre: string;
  telefono: string;
  avatarUrl: string | null;
  fragmento: string;
  esDeUnAudio: boolean;
  deQuien: "cliente" | "nosotros";
  createdAt: string;
};

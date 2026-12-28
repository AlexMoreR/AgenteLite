import type { SharedInboxMessageItem } from "./chat-inbox-types";

/*
  A que mensaje lleva una cita ("Responder"), como en WhatsApp.

  La cita trae el id de WhatsApp del mensaje original; aca se compara siempre CRUDO (sin el
  `<fromMe>_<chat>_` que agrega WAHA adelante), porque el pedazo del chat cambia entre el numero y el LID.
*/

/** El ultimo pedazo del id, o null si es tan corto que podria coincidir por casualidad. */
export function idCrudoDeWhatsApp(id: string | null | undefined): string | null {
  const crudo = (id ?? "").trim().split("_").pop() ?? "";
  return crudo.length >= 8 ? crudo : null;
}

/**
 * El id de WhatsApp de un mensaje del chat, crudo.
 *
 * Primero el externalId: los mensajes que enviamos desde el CRM (manuales y de flujos) no guardan el
 * evento de WhatsApp, solo el id. Y son justo los que mas se citan: la foto del catalogo, la pregunta
 * de la asesora. El evento queda de respaldo para lo que llego sin externalId.
 */
export function idCrudoDelMensajeWhatsApp(
  message: Pick<SharedInboxMessageItem, "externalId" | "rawPayload">,
): string | null {
  const raw = message.rawPayload as { evolution?: { data?: { key?: { id?: unknown; ID?: unknown } } } } | null;
  const key = raw?.evolution?.data?.key;
  const id =
    (typeof message.externalId === "string" && message.externalId) ||
    (typeof key?.id === "string" ? key.id : typeof key?.ID === "string" ? key.ID : "");
  return idCrudoDeWhatsApp(id);
}

/**
 * A que mensaje responde uno enviado DESDE el CRM.
 *
 * Hasta el 28-dic-2026 `replyTo` guardaba solo el texto ("Imagen") y no cual mensaje era. El id esta
 * igual en lo que contesto WAHA al enviar, asi que de ahi salen las citas ya enviadas.
 */
export function idCitadoDeLoEnviado(rawPayload: unknown): string | null {
  const raw = rawPayload as {
    replyTo?: { externalId?: unknown } | null;
    evolution?: { _data?: { Message?: Record<string, unknown> | null } | null } | null;
  } | null;
  if (typeof raw?.replyTo?.externalId === "string") return idCrudoDeWhatsApp(raw.replyTo.externalId);
  for (const parte of Object.values(raw?.evolution?._data?.Message ?? {})) {
    const contexto = (parte as { contextInfo?: { stanzaID?: unknown; stanzaId?: unknown } } | null)?.contextInfo;
    const id = contexto?.stanzaID ?? contexto?.stanzaId;
    if (typeof id === "string" && id) return idCrudoDeWhatsApp(id);
  }
  return null;
}

/** El mensaje citado entre los que ya estan cargados, o null si hay que traerlo. */
export function buscarMensajeCitado(
  mensajes: SharedInboxMessageItem[],
  idCitado: string | null | undefined,
): SharedInboxMessageItem | null {
  const crudo = idCrudoDeWhatsApp(idCitado);
  if (!crudo) return null;
  return mensajes.find((mensaje) => idCrudoDelMensajeWhatsApp(mensaje) === crudo) ?? null;
}

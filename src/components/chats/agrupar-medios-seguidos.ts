import type { SharedInboxMessageItem } from "./chat-inbox-types";
import { collectImagePreviewUrls, extraerMiniaturaDelVideo, extractMediaUrlFromPayload } from "./chat-inbox-media";
import { chatDateFormatter } from "./chat-inbox-format";

/*
  Fotos y videos seguidos en un solo cuadrito, como el album de WhatsApp (issue #49).

  Solo cambia como se DIBUJA el hilo: los mensajes se siguen guardando y mandando uno por uno. Se
  agrupan los que son foto o video, del mismo lado, del mismo dia, con poco tiempo entre uno y el
  siguiente y sin texto en medio. Lo que necesita su propia burbuja (texto, cita, editado,
  eliminado, envio fallido o en curso, seleccionado, fijado) queda suelto, con todas sus acciones.
*/

export const SEGUNDOS_ENTRE_MEDIOS_DE_UN_ALBUM = 120;

export type MedioDelAlbum = {
  message: SharedInboxMessageItem;
  tipo: "IMAGE" | "VIDEO";
  url: string;
  /** La miniatura del video (se ve sin bajarlo). */
  poster: string | null;
};

export type ElementoDelHilo =
  | { tipo: "mensaje"; message: SharedInboxMessageItem; indice: number }
  | { tipo: "album"; medios: MedioDelAlbum[]; indice: number };

function mismoDia(a: Date, b: Date) {
  return chatDateFormatter.format(new Date(a)) === chatDateFormatter.format(new Date(b));
}

function textoReal(message: SharedInboxMessageItem) {
  const texto = message.content?.trim() ?? "";
  return texto !== "" && texto !== "Foto" && texto !== "Video";
}

function tieneCita(message: SharedInboxMessageItem) {
  const crudo = message.rawPayload;
  if (!crudo || typeof crudo !== "object") return false;
  const registro = crudo as Record<string, unknown>;
  if (registro.replyTo && typeof registro.replyTo === "object") return true;
  const datos = (registro.evolution as Record<string, unknown> | undefined)?.data as
    | Record<string, unknown>
    | undefined;
  const cuerpo = datos?.message as Record<string, unknown> | undefined;
  if (!cuerpo) return false;
  return Object.values(cuerpo).some((valor) => {
    if (!valor || typeof valor !== "object") return false;
    const contexto = (valor as Record<string, unknown>).contextInfo as Record<string, unknown> | undefined;
    return Boolean(contexto?.quotedMessage);
  });
}

/** El medio de un mensaje que puede ir en un album, o null si necesita su propia burbuja. */
export function medioParaAlbum(message: SharedInboxMessageItem): MedioDelAlbum | null {
  if (message.type !== "IMAGE" && message.type !== "VIDEO") return null;
  if (message.deletedAt || message.editedAt || message.reactionEmoji) return null;
  if (message.id.startsWith("optimistic")) return null;
  if (message.outboundStatusLabel === "FAILED" || message.outboundStatusLabel === "error") return null;
  if (textoReal(message) || tieneCita(message)) return null;

  if (message.type === "IMAGE") {
    const url = collectImagePreviewUrls(message)[0];
    return url ? { message, tipo: "IMAGE", url, poster: null } : null;
  }
  const url = extractMediaUrlFromPayload(message, "VIDEO");
  return url ? { message, tipo: "VIDEO", url, poster: extraerMiniaturaDelVideo(message.rawPayload) } : null;
}

function sePuedeUnir(anterior: MedioDelAlbum, siguiente: MedioDelAlbum) {
  if (anterior.message.direction !== siguiente.message.direction) return false;
  const diferencia = Math.abs(
    new Date(siguiente.message.createdAt).getTime() - new Date(anterior.message.createdAt).getTime(),
  );
  if (diferencia > SEGUNDOS_ENTRE_MEDIOS_DE_UN_ALBUM * 1000) return false;
  return mismoDia(anterior.message.createdAt, siguiente.message.createdAt);
}

/**
 * `mensajes` en orden. `sueltos(m)` dice si un mensaje debe quedarse solo (en envio, seleccionado,
 * fijado...). `indice` es la posicion del primer mensaje del elemento en `mensajes`.
 */
export function agruparMediosSeguidos(
  mensajes: SharedInboxMessageItem[],
  sueltos: (message: SharedInboxMessageItem) => boolean = () => false,
): ElementoDelHilo[] {
  const resultado: ElementoDelHilo[] = [];
  let racha: MedioDelAlbum[] = [];
  let inicioDeLaRacha = 0;

  const cerrarRacha = () => {
    if (racha.length === 1) {
      resultado.push({ tipo: "mensaje", message: racha[0].message, indice: inicioDeLaRacha });
    } else if (racha.length > 1) {
      resultado.push({ tipo: "album", medios: racha, indice: inicioDeLaRacha });
    }
    racha = [];
  };

  mensajes.forEach((message, indice) => {
    const medio = sueltos(message) ? null : medioParaAlbum(message);
    if (medio && racha.length > 0 && sePuedeUnir(racha[racha.length - 1], medio)) {
      racha.push(medio);
      return;
    }
    cerrarRacha();
    if (medio) {
      racha = [medio];
      inicioDeLaRacha = indice;
      return;
    }
    resultado.push({ tipo: "mensaje", message, indice });
  });
  cerrarRacha();
  return resultado;
}

import { File as FileIcon, FileSpreadsheet, FileText } from "lucide-react";
import type { SharedInboxMessageItem } from "./chat-inbox-types";
import { esMiniaturaAparte } from "@/lib/miniaturas-aparte";

export function isMediaSourceUrl(url?: string | null) {
  if (!url) {
    return false;
  }

  const normalized = url.trim().toLowerCase();
  if (isWhatsAppCdnMediaSourceUrl(normalized)) {
    return false;
  }

  return (
    normalized.startsWith("data:") ||
    normalized.startsWith("blob:") ||
    normalized.startsWith("/api/media/proxy") ||
    normalized.startsWith("/") ||
    normalized.startsWith("http://") ||
    normalized.startsWith("https://")
  );
}

export function isWhatsAppCdnMediaSourceUrl(value: string) {
  try {
    const host = new URL(value).hostname.toLowerCase();
    return host === "whatsapp.net" || host.endsWith(".whatsapp.net");
  } catch {
    return false;
  }
}

/*
  Un archivo NUESTRO con la direccion completa (`https://app.aizenbot.com/uploads/...`).

  Las fotos y videos de los flujos se guardan asi, y por no empezar con "/uploads/" pasaban por el
  proxy, que responde sin cache: la oficina bajo la misma foto 48 veces y un video de 5,5 MB 16
  veces en una mañana, 73 MB en 15 minutos (05-10-2026). Directo, el navegador lo guarda para
  siempre (los nombres son unicos, ver next.config).
*/
const HOSTS_PROPIOS = new Set(["app.aizenbot.com"]);

function rutaPropiaDeUploads(url: string): string | null {
  if (!/^https?:\/\//i.test(url)) {
    return null;
  }
  try {
    const destino = new URL(url);
    const esPropio =
      HOSTS_PROPIOS.has(destino.hostname.toLowerCase()) ||
      (typeof window !== "undefined" && destino.host === window.location.host);
    return esPropio && destino.pathname.startsWith("/uploads/") ? `${destino.pathname}${destino.search}` : null;
  } catch {
    return null;
  }
}

export function toProxiedMediaUrl(url: string, fileName?: string | null) {
  // Los documentos siguen por el proxy: ahi viaja su nombre para la descarga, y solo se bajan al tocarlos.
  const propia = fileName?.trim() ? null : rutaPropiaDeUploads(url);
  if (propia) {
    return propia;
  }

  if (
    url.startsWith("data:") ||
    url.startsWith("blob:") ||
    url.startsWith("/api/media/proxy") ||
    // Medios ya persistidos en nuestro almacenamiento: los sirve Next directo desde
    // /public, no deben pasar por el proxy (que resolveria "/..." contra Evolution).
    url.startsWith("/uploads/")
  ) {
    return url;
  }

  // El nombre viaja para que la descarga no se llame "proxy" (el navegador la nombra con la
  // ultima parte de la URL). Solo se manda cuando lo tenemos: en una foto de una burbuja no hace
  // falta y ensuciaria la URL.
  const nombre = fileName?.trim();
  return `/api/media/proxy?url=${encodeURIComponent(url)}${
    nombre ? `&name=${encodeURIComponent(nombre)}` : ""
  }`;
}

export function uniquePush(values: string[], candidate?: string | null) {
  if (!candidate) {
    return;
  }

  const normalized = candidate.trim();
  if (!normalized || values.includes(normalized)) {
    return;
  }

  values.push(normalized);
}

export type MediaUrlType = "IMAGE" | "AUDIO" | "VIDEO" | "STICKER" | "DOCUMENT";

export const mediaUrlExtractionCache = new WeakMap<object, Map<MediaUrlType, string | null>>();
export const imagePreviewUrlCache = new WeakMap<object, string[]>();

export function getMediaUrlExtractionCacheEntry(rawPayload: unknown) {
  if (!isObjectRecord(rawPayload)) {
    return null;
  }

  let cacheEntry = mediaUrlExtractionCache.get(rawPayload);

  if (!cacheEntry) {
    cacheEntry = new Map<MediaUrlType, string | null>();
    mediaUrlExtractionCache.set(rawPayload, cacheEntry);
  }

  return cacheEntry;
}

export function extractMediaUrlFromPayload(message: SharedInboxMessageItem, type: "IMAGE" | "AUDIO" | "VIDEO" | "STICKER" | "DOCUMENT") {
  /*
    Solo a los documentos se les manda el nombre.

    Es lo unico que la gente baja a su computadora, y sin nombre la descarga se llama "proxy". Una
    foto se mira en la burbuja: agregarle el nombre a la URL no cambia nada y la ensucia.
  */
  const nombreDelArchivo =
    type === "DOCUMENT" ? getDocumentMetaFromMessage(message).fileName : null;

  if (typeof message.mediaUrl === "string" && isMediaSourceUrl(message.mediaUrl)) {
    return toProxiedMediaUrl(message.mediaUrl, nombreDelArchivo);
  }

  const cacheEntry = getMediaUrlExtractionCacheEntry(message.rawPayload);
  const cachedValue = cacheEntry?.get(type);

  if (cachedValue !== undefined) {
    return cachedValue;
  }

  const rootPayload = getNestedRecord(message.rawPayload, "evolution") ?? (isObjectRecord(message.rawPayload) ? message.rawPayload : null);
  const data = getNestedRecord(rootPayload, "data");
  const messageData = getNestedRecord(data, "message") ?? getNestedRecord(rootPayload, "message");
  const nestedMessage =
    type === "IMAGE"
      ? getNestedRecord(messageData, "imageMessage")
      : type === "AUDIO"
        ? getNestedRecord(messageData, "audioMessage")
        : type === "VIDEO"
          ? getNestedRecord(messageData, "videoMessage")
          : type === "STICKER"
            ? getNestedRecord(messageData, "stickerMessage")
          : getNestedRecord(messageData, "documentMessage");

  const candidate =
    getNestedString(nestedMessage, "url") ||
    getNestedString(nestedMessage, "URL") ||
    getNestedString(nestedMessage, "directPath") ||
    getNestedString(data, "mediaUrl") ||
    getNestedString(data, "media") ||
    getNestedString(data, "url") ||
    message.mediaUrl ||
    null;

  const resolvedUrl =
    typeof candidate === "string" && isMediaSourceUrl(candidate)
      ? toProxiedMediaUrl(candidate, nombreDelArchivo)
      : null;

  cacheEntry?.set(type, resolvedUrl);

  return resolvedUrl;
}

export function formatDocumentSize(bytes?: number | null) {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) {
    return null;
  }
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} kB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function getDocumentTypeLabel(fileName: string, mimeType?: string | null) {
  const ext = fileName.includes(".") ? fileName.split(".").pop()!.trim().toUpperCase() : "";
  if (ext && ext.length <= 5) return ext;
  if (mimeType?.toLowerCase().includes("pdf")) return "PDF";
  const subtype = mimeType?.split("/")[1]?.trim();
  if (subtype) return subtype.toUpperCase().slice(0, 5);
  return "ARCHIVO";
}

// Ícono coloreado según el tipo de documento (PDF rojo, Word azul, Excel verde, etc.).
export function getDocumentIcon(typeLabel: string) {
  const type = typeLabel.toUpperCase();
  if (type === "PDF") return { Icon: FileText, color: "#e2433a" };
  if (type === "DOC" || type === "DOCX") return { Icon: FileText, color: "#2b7cd3" };
  if (type === "XLS" || type === "XLSX" || type === "CSV") return { Icon: FileSpreadsheet, color: "#1d8f4e" };
  if (type === "PPT" || type === "PPTX") return { Icon: FileText, color: "#d24726" };
  return { Icon: FileIcon, color: "#64748b" };
}

/**
 * Busca el bloque `document` de la API OFICIAL de Meta dentro del mensaje guardado.
 *
 * Meta usa OTROS nombres que el canal viejo: `filename` en minúscula (no `fileName`) y
 * `mime_type` con guión bajo (no `mimetype`). Y cuelga muy adentro, en rutas distintas según
 * el mensaje sea entrante, saliente, o un eco de lo que la asesora mandó desde su celular
 * (`entry[].changes[].value.message_echoes[].document`).
 *
 * Por eso se BUSCA el bloque en vez de leerlo por una ruta fija: es la misma lección de los
 * payloads de evogo, donde leer por ruta fija hacía que la tarjeta saliera vacía.
 *
 * Sin esto, un PDF mandado por el canal oficial se veía como "Documento / ARCHIVO" y el
 * nombre real quedaba colgando abajo como si fuera un mensaje de texto aparte.
 */
function findMetaDocumentBlock(value: unknown, depth = 0): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || depth > 12) {
    return null;
  }

  if (!Array.isArray(value)) {
    const doc = (value as Record<string, unknown>).document;
    if (isObjectRecord(doc) && typeof doc.filename === "string") {
      return doc;
    }
  }

  for (const nested of Object.values(value as Record<string, unknown>)) {
    const found = findMetaDocumentBlock(nested, depth + 1);
    if (found) {
      return found;
    }
  }

  return null;
}

// Extrae nombre / tipo / tamaño del documento desde el mensaje, soportando el envío
// manual (lo que guarda sendChatMediaReplyAction: fileName/mimeType/fileSize), el
// payload de Evolution (entrante: documentMessage.{fileName, mimetype, fileLength}) y el
// de la API oficial de Meta (document.{filename, mime_type}).
export function getDocumentMetaFromMessage(message: SharedInboxMessageItem) {
  const raw = message.rawPayload;

  const metaDoc = findMetaDocumentBlock(raw);
  const metaName = getNestedString(metaDoc, "filename");
  const metaMime = getNestedString(metaDoc, "mime_type");

  const manualName = getNestedString(raw, "fileName");
  const manualMime = getNestedString(raw, "mimeType");
  const manualSizeValue = isObjectRecord(raw) ? raw.fileSize : null;
  const manualSize = typeof manualSizeValue === "number" ? manualSizeValue : null;

  const root = getNestedRecord(raw, "evolution") ?? (isObjectRecord(raw) ? raw : null);
  const data = getNestedRecord(root, "data");
  const messageData = getNestedRecord(data, "message") ?? getNestedRecord(root, "message");
  const captionWrapper = getNestedRecord(messageData, "documentWithCaptionMessage");
  const captionMessage = getNestedRecord(captionWrapper, "message");
  const doc =
    getNestedRecord(messageData, "documentMessage") ??
    getNestedRecord(captionMessage, "documentMessage");
  const docName = getNestedString(doc, "fileName") || getNestedString(doc, "title");
  const docMime = getNestedString(doc, "mimetype");
  const docLengthRaw = doc?.fileLength;
  const docSize =
    typeof docLengthRaw === "number"
      ? docLengthRaw
      : typeof docLengthRaw === "string" && /^\d+$/.test(docLengthRaw)
        ? Number(docLengthRaw)
        : null;

  const fileName = (manualName || docName || metaName || "Documento").trim() || "Documento";
  const mimeType = manualMime || docMime || metaMime || null;
  // Meta no manda el peso del archivo en el aviso, así que ahí la tarjeta muestra solo el tipo.
  const size = manualSize ?? docSize ?? null;

  return {
    fileName,
    typeLabel: getDocumentTypeLabel(fileName, mimeType),
    sizeLabel: formatDocumentSize(size),
  };
}

export type ChatAdPreview = {
  title: string;
  body?: string | null;
  sourceUrl?: string | null;
  thumbnailUrl?: string | null;
  sourceApp?: string | null;
};

export function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function getNestedRecord(value: unknown, key: string) {
  if (!isObjectRecord(value)) {
    return null;
  }

  const nested = value[key];
  return isObjectRecord(nested) ? nested : null;
}

export function getNestedString(value: unknown, key: string) {
  if (!isObjectRecord(value)) {
    return null;
  }

  const nested = value[key];
  return typeof nested === "string" && nested.trim().length > 0 ? nested : null;
}

export function getNestedValue(value: unknown, key: string) {
  if (!isObjectRecord(value) || !(key in value)) {
    return null;
  }

  return value[key];
}

export function bytesLikeToBase64(value: unknown) {
  const toBase64 = (bytes: number[]) => {
    if (bytes.length === 0) {
      return null;
    }

    let binary = "";
    for (const byte of bytes) {
      binary += String.fromCharCode(byte);
    }

    if (typeof window !== "undefined" && typeof window.btoa === "function") {
      return window.btoa(binary);
    }

    if (typeof Buffer !== "undefined") {
      return Buffer.from(binary, "binary").toString("base64");
    }

    return null;
  };

  if (value instanceof Uint8Array) {
    return toBase64(Array.from(value));
  }

  if (Array.isArray(value)) {
    const bytes = value.filter((item): item is number => typeof item === "number");
    return toBase64(bytes);
  }

  if (!isObjectRecord(value)) {
    return null;
  }

  const numericEntries = Object.entries(value)
    .filter(([key, entryValue]) => /^\d+$/.test(key) && typeof entryValue === "number")
    .sort((left, right) => Number(left[0]) - Number(right[0]))
    .map(([, entryValue]) => entryValue as number);

  return toBase64(numericEntries);
}

/*
  El tamaño de una foto o un video, para reservarle el lugar ANTES de que cargue.

  Sin esto la burbuja nacia chica y crecia al llegar la foto -en ancho y en alto-, y el hilo
  saltaba. WhatsApp manda el ancho y el alto dentro del mensaje (`width`/`height` del nodo
  `imageMessage` o `videoMessage`); se leen de ahi, sin guardar nada nuevo en la base.

  Solo el nodo PRINCIPAL del mensaje: una busqueda a cualquier profundidad encontraria la foto
  del mensaje citado (`contextInfo.quotedMessage`) y daria un tamaño equivocado.

  Los gateways cambian las mayusculas: Evolution guarda `data.message.imageMessage` y evogo
  `data.Message.ImageMessage` o `data.Message.imageMessage`. Se aceptan todas.
*/
export type TamanoDelMedio = { ancho: number; alto: number };

/** Un lado de mas de esto no es una foto de WhatsApp, es un dato roto. */
const LADO_MAXIMO_CREIBLE = 20_000;
/*
  La miniatura del video viaja a la copia del navegador, que no tiene tope en bytes y ya tuvo
  problemas por tamaño: una de mas de ~45 KB no se usa (las de WhatsApp pesan unos 5 KB).
*/
export const MINIATURA_MAXIMA_CARACTERES = 60_000;

function registroSinMayusculas(valor: unknown, clave: string): Record<string, unknown> | null {
  if (!isObjectRecord(valor)) {
    return null;
  }
  const directo = getNestedRecord(valor, clave);
  if (directo) {
    return directo;
  }
  const buscada = clave.toLowerCase();
  for (const [nombre, dentro] of Object.entries(valor)) {
    if (nombre.toLowerCase() === buscada && isObjectRecord(dentro)) {
      return dentro;
    }
  }
  return null;
}

function valorSinMayusculas(valor: Record<string, unknown> | null, ...claves: string[]): unknown {
  if (!valor) {
    return undefined;
  }
  const buscadas = new Set(claves.map((clave) => clave.toLowerCase()));
  for (const [nombre, dentro] of Object.entries(valor)) {
    if (buscadas.has(nombre.toLowerCase())) {
      return dentro;
    }
  }
  return undefined;
}

/** El nodo `imageMessage` o `videoMessage` del mensaje principal, venga como venga escrito. */
function nodoPrincipalDelMedio(rawPayload: unknown, tipo: "IMAGE" | "VIDEO") {
  const raiz = registroSinMayusculas(rawPayload, "evolution") ?? (isObjectRecord(rawPayload) ? rawPayload : null);
  const data = registroSinMayusculas(raiz, "data");
  const mensaje = registroSinMayusculas(data, "message") ?? registroSinMayusculas(raiz, "message");
  return registroSinMayusculas(mensaje, tipo === "IMAGE" ? "imageMessage" : "videoMessage");
}

function ladoValido(valor: unknown): number | null {
  const numero =
    typeof valor === "number"
      ? valor
      : typeof valor === "string" && /^\d+$/.test(valor.trim())
        ? Number(valor.trim())
        : NaN;
  return Number.isFinite(numero) && numero >= 1 && numero <= LADO_MAXIMO_CREIBLE ? Math.round(numero) : null;
}

export function extraerTamanoDelMedio(rawPayload: unknown, tipo: "IMAGE" | "VIDEO"): TamanoDelMedio | null {
  /*
    Lo que manda la asesora desde el CRM usa siempre la caja fija. La burbuja optimista no sabe
    el tamaño, y si la respuesta del gateway (guardada en `evolution`) lo trajera, la burbuja
    cambiaria de alto al guardarse: justo el salto que se quiere evitar.
  */
  if (isObjectRecord(rawPayload) && rawPayload.source === "manual") {
    return null;
  }
  const nodo = nodoPrincipalDelMedio(rawPayload, tipo);
  const ancho = ladoValido(valorSinMayusculas(nodo, "width"));
  const alto = ladoValido(valorSinMayusculas(nodo, "height"));
  return ancho && alto ? { ancho, alto } : null;
}

/**
 * La miniatura del video como `data:image/jpeg;base64,...`, para usarla de póster.
 *
 * Llega como texto en base64 (evogo, y lo que guarda la traduccion de WAHA) o como bytes
 * (Baileys/Evolution). Sin miniatura, o si es demasiado grande, el video queda en su caja negra.
 */
export function extraerMiniaturaDelVideo(rawPayload: unknown): string | null {
  const nodo = nodoPrincipalDelMedio(rawPayload, "VIDEO");
  const crudo = valorSinMayusculas(nodo, "jpegThumbnail");
  // Las grandes llegan como direccion aparte (lib/miniaturas-aparte.ts): se usa tal cual.
  if (esMiniaturaAparte(crudo)) {
    return crudo;
  }
  let base64: string | null = null;
  if (typeof crudo === "string") {
    const limpio = crudo.trim();
    // Solo base64 de verdad: va dentro de un atributo `poster`.
    base64 = /^[A-Za-z0-9+/]+={0,2}$/.test(limpio) ? limpio : null;
  } else if (isObjectRecord(crudo) && Array.isArray(crudo.data)) {
    // Un Buffer de Node pasado a JSON: { type: "Buffer", data: [...] }.
    base64 = bytesLikeToBase64(crudo.data);
  } else {
    base64 = bytesLikeToBase64(crudo);
  }
  if (!base64 || base64.length > MINIATURA_MAXIMA_CARACTERES) {
    return null;
  }
  return `data:image/jpeg;base64,${base64}`;
}

/**
 * La caja en la que se dibuja el medio: entra en los topes sin perder la proporcion.
 *
 * El lado minimo evita una tira de pocos pixeles con una foto muy alargada (ahi la foto se
 * recorta por los bordes, `object-cover`) y deja lugar a los controles del video.
 */
export function calcularCajaDelMedio(
  tamano: TamanoDelMedio | null,
  topes: { anchoMaximo: number; altoMaximo: number; ladoMinimo: number },
): TamanoDelMedio | null {
  if (!tamano) {
    return null;
  }
  const escala = Math.min(topes.anchoMaximo / tamano.ancho, topes.altoMaximo / tamano.alto);
  const ancho = Math.min(topes.anchoMaximo, Math.max(topes.ladoMinimo, Math.round(tamano.ancho * escala)));
  const alto = Math.min(topes.altoMaximo, Math.max(topes.ladoMinimo, Math.round(tamano.alto * escala)));
  return { ancho, alto };
}

export function collectImagePreviewUrls(message: SharedInboxMessageItem) {
  if (isObjectRecord(message.rawPayload)) {
    const cachedPreviewUrls = imagePreviewUrlCache.get(message.rawPayload);

    if (cachedPreviewUrls) {
      return cachedPreviewUrls;
    }
  }

  const previewUrls: string[] = [];

  if (typeof message.mediaUrl === "string" && isMediaSourceUrl(message.mediaUrl)) {
    uniquePush(previewUrls, toProxiedMediaUrl(message.mediaUrl));
    uniquePush(previewUrls, message.mediaUrl);
  }

  const rootPayload = getNestedRecord(message.rawPayload, "evolution") ?? (isObjectRecord(message.rawPayload) ? message.rawPayload : null);
  const data = getNestedRecord(rootPayload, "data");
  const messageData = getNestedRecord(data, "message") ?? getNestedRecord(rootPayload, "message");
  const imageMessage = getNestedRecord(messageData, "imageMessage");
  const directImageUrl =
    getNestedString(imageMessage, "url") ||
    getNestedString(imageMessage, "URL") ||
    getNestedString(imageMessage, "directPath") ||
    getNestedString(data, "mediaUrl") ||
    getNestedString(data, "media") ||
    getNestedString(data, "url");

  if (typeof directImageUrl === "string" && isMediaSourceUrl(directImageUrl)) {
    uniquePush(previewUrls, toProxiedMediaUrl(directImageUrl));
    uniquePush(previewUrls, directImageUrl);
  }

  const thumbnailBytes =
    getNestedValue(imageMessage, "jpegThumbnail") ??
    getNestedValue(imageMessage, "thumbnail") ??
    // Miniatura del anuncio: se busca en todo el payload porque segun el gateway cuelga a
    // distinta profundidad (la ruta fija fallaba en evogo/whatsmeow).
    getNestedValue(findExternalAdReplyRecord(message.rawPayload), "thumbnail");

  // Las grandes llegan como direccion aparte (lib/miniaturas-aparte.ts): se usa tal cual.
  const base64 = esMiniaturaAparte(thumbnailBytes) ? null : bytesLikeToBase64(thumbnailBytes);

  if (esMiniaturaAparte(thumbnailBytes)) {
    uniquePush(previewUrls, thumbnailBytes);
  } else if (base64) {
    uniquePush(previewUrls, `data:image/jpeg;base64,${base64}`);
  }

  if (isObjectRecord(message.rawPayload)) {
    imagePreviewUrlCache.set(message.rawPayload, previewUrls);
  }

  return previewUrls;
}

/**
 * Busca el bloque del anuncio en cualquier parte del payload.
 *
 * Antes se leia una ruta FIJA (`evolution.data.contextInfo.externalAdReply`), pero segun el
 * gateway el bloque cuelga mas adentro — en evogo/whatsmeow llega en
 * `evolution.data.Message.extendedTextMessage.contextInfo.externalAdReply` — asi que no se
 * encontraba y la tarjeta del anuncio no se dibujaba, aunque el dato SI estaba guardado.
 */
function findExternalAdReplyRecord(value: unknown, depth = 0): Record<string, unknown> | null {
  if (depth > 8 || !isObjectRecord(value)) {
    return null;
  }

  for (const [key, child] of Object.entries(value)) {
    if (/^externalAdReply$/i.test(key) && isObjectRecord(child)) {
      return child;
    }
    const found = findExternalAdReplyRecord(child, depth + 1);
    if (found) {
      return found;
    }
  }

  return null;
}

export function extractChatAdPreview(rawPayload: unknown): ChatAdPreview | null {
  const externalAdReply = findExternalAdReplyRecord(rawPayload);

  if (!externalAdReply) {
    return null;
  }

  const title = getNestedString(externalAdReply, "title");

  if (!title) {
    return null;
  }

  return {
    title,
    body: getNestedString(externalAdReply, "body"),
    // Los nombres cambian de mayusculas segun el gateway (sourceURL/thumbnailURL en whatsmeow):
    // sin las dos variantes, la tarjeta salia sin link ni imagen.
    sourceUrl: getNestedString(externalAdReply, "sourceUrl") || getNestedString(externalAdReply, "sourceURL"),
    thumbnailUrl:
      getNestedString(externalAdReply, "thumbnailUrl") || getNestedString(externalAdReply, "thumbnailURL"),
    sourceApp: getNestedString(externalAdReply, "sourceApp"),
  };
}

// Helpers para detectar montaje en cliente sin setState en efecto (evita el mismatch
// de hidratación del DropdownMenu de base-ui).

export type VistaPreviaDeEnlace = {
  url: string;
  titulo: string;
  descripcion: string | null;
  miniatura: string | null;
  sitio: string;
};

/**
 * La vista previa de un enlace, tal como la mando WhatsApp.
 *
 * Cuando alguien manda un link, la app de quien lo envia ya adjunta el titulo de la pagina y una
 * miniatura, y eso viaja DENTRO del mensaje. Se lee de ahi y no se sale a buscar la pagina desde
 * nuestro servidor: no cuesta nada, no hay nada que cachear y no abre la puerta a que un cliente
 * nos mande un enlace apuntando a la red interna para ver que hay.
 *
 * Sin titulo no hay tarjeta: una tarjeta con solo la URL no agrega nada al enlace subrayado que ya
 * se ve en el texto.
 */
export function extraerVistaPreviaDeEnlace(rawPayload: unknown): VistaPreviaDeEnlace | null {
  const root = getNestedRecord(rawPayload, "evolution") ?? (isObjectRecord(rawPayload) ? rawPayload : null);
  const data = getNestedRecord(root, "data");
  const message = getNestedRecord(data, "message") ?? getNestedRecord(root, "message");
  /*
    Dos lugares, por como llega cada uno.

    En un mensaje ENTRANTE la vista previa viene adentro del mensaje traducido. En uno NUESTRO la
    arma WhatsApp al enviarlo y nos vuelve por el eco, ya con el mensaje guardado: ahi se anota
    aparte, en la raiz, para no pelear con la forma que cada gateway le da al payload.
  */
  const extended =
    getNestedRecord(message, "extendedTextMessage") ?? getNestedRecord(rawPayload, "linkPreview");
  if (!extended) {
    return null;
  }

  const url = getNestedString(extended, "matchedText") || getNestedString(extended, "canonicalUrl");
  const titulo = getNestedString(extended, "title");
  if (!url || !titulo) {
    return null;
  }

  const miniatura = getNestedString(extended, "jpegThumbnail") || getNestedString(extended, "JPEGThumbnail");

  let sitio = "";
  try {
    sitio = new URL(url).hostname.replace(/^www\./i, "");
  } catch {
    sitio = "";
  }

  return {
    url,
    titulo,
    descripcion: getNestedString(extended, "description") || null,
    // Chica: viaja en base64 dentro del mensaje y se arma el data:. Grande: llega como direccion
    // aparte (lib/miniaturas-aparte.ts) y el navegador la baja una vez.
    miniatura: miniatura ? (esMiniaturaAparte(miniatura) ? miniatura : `data:image/jpeg;base64,${miniatura}`) : null,
    sitio,
  };
}

/*
  La onda y la duracion de una nota de voz.

  WhatsApp manda dibujada la onda del audio -64 numeros de 0 a 100, en base64- y cuantos segundos
  dura. Es el mismo dibujo que ve el cliente en su telefono.

  Se busca a la profundidad que sea: el bloque cuelga en un lugar distinto segun el gateway y con
  otras mayusculas (ver "Payload evogo: rutas distintas"). Fijar la ruta fue el error que ya
  costo una vez que la tarjeta del anuncio no se viera aunque el dato estuviera.

  Medido sobre 30 dias: la traen 554 de 830 notas. Las otras se dibujan con una onda inventada a
  partir del id del mensaje -siempre la misma para el mismo audio-, que es preferible a una barra
  lisa: lo que uno mira ahi no es la forma exacta, es "cuanto falta".
*/
export function getAudioMetaFromMessage(message: SharedInboxMessageItem): {
  waveform: number[] | null;
  seconds: number | null;
} {
  const encontrado = buscarEnElPayload(message.rawPayload, ["waveform", "seconds"], 0);
  return {
    waveform: decodificarOnda(encontrado.waveform),
    seconds: typeof encontrado.seconds === "number"
      ? encontrado.seconds
      : typeof encontrado.seconds === "string" && /^\d+$/.test(encontrado.seconds)
        ? Number(encontrado.seconds)
        : null,
  };
}

/** Recorre el payload buscando esas claves, sin importar donde esten colgadas. */
function buscarEnElPayload(
  valor: unknown,
  claves: string[],
  profundidad: number,
): Record<string, unknown> {
  const resultado: Record<string, unknown> = {};
  // 12 niveles cubre de sobra lo mas hondo que anida cualquiera de los gateways, y corta la
  // posibilidad de quedarse dando vueltas en un payload raro.
  if (profundidad > 12 || !valor || typeof valor !== "object") {
    return resultado;
  }

  for (const [clave, dentro] of Object.entries(valor as Record<string, unknown>)) {
    const minuscula = clave.toLowerCase();
    if (claves.includes(minuscula) && resultado[minuscula] === undefined) {
      if (typeof dentro === "string" || typeof dentro === "number") {
        resultado[minuscula] = dentro;
        continue;
      }
    }
    if (dentro && typeof dentro === "object") {
      const adentro = buscarEnElPayload(dentro, claves, profundidad + 1);
      for (const [k, v] of Object.entries(adentro)) {
        if (resultado[k] === undefined) {
          resultado[k] = v;
        }
      }
    }
  }

  return resultado;
}

function decodificarOnda(valor: unknown): number[] | null {
  if (typeof valor !== "string" || !valor.trim()) {
    return null;
  }
  try {
    const binario = atob(valor.trim());
    const numeros: number[] = [];
    for (let i = 0; i < binario.length; i += 1) {
      numeros.push(binario.charCodeAt(i));
    }
    // Menos de 8 barras no es una onda, es basura que dio la casualidad de decodificar.
    return numeros.length >= 8 ? numeros : null;
  } catch {
    return null;
  }
}


/*
  Qué hacer con la duración que informa el navegador al cargar los datos de un audio.

  - Un número mayor que cero: el audio sirve y se usa esa duración.
  - Cero: grabación vacía, el audio no va a sonar.
  - Infinity o NaN: el navegador todavía no sabe cuánto dura (pasa con los m4a de las clientas hasta que
    baja más del archivo). NO es un error: antes se marcaba como "Audio dañado" y la asesora no podía ni
    darle play a un audio bueno.
*/
export function lecturaDeLaDuracionDelAudio(
  valor: number,
): { estado: "listo"; segundos: number } | { estado: "vacio" } | { estado: "desconocida" } {
  if (Number.isFinite(valor) && valor > 0) {
    return { estado: "listo", segundos: valor };
  }
  if (valor === 0) {
    return { estado: "vacio" };
  }
  return { estado: "desconocida" };
}

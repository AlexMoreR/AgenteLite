"use client";

import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCheck,
  ChevronDown,
  Clock3,
  Copy,
  Facebook,
  Download,
  Forward,
  LoaderCircle,
  MapPin,
  MessageCircle,
  Pencil,
  Pin,
  PinOff,
  Play,
  MoreVertical,
  Reply,
  RotateCcw,
  Trash2,
  UserRound,
  X,
} from "lucide-react";
import { extractEvolutionLocation } from "@/lib/evolution-webhook";
import { puedeEditarseMensaje } from "@/lib/editar-mensaje";
import { AudioMessageCard } from "@/components/chats/audio-message-card";
import { useSwipeToReply } from "@/components/chats/use-swipe-to-reply";
import { DetalleDeLlamadaDialog } from "@/components/chats/detalle-de-llamada-dialog";
import { tapaDePdfDesdeUrl, type TapaDePdf } from "@/lib/portada-de-pdf";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { recuperarArchivoPerdidoAction } from "@/app/actions/chats-actions";
import { reaccionarPorRuta } from "@/lib/chats/enviar-por-ruta";
import type { SharedInboxMessageItem } from "./chat-inbox-types";
import type { EstadoDeFoto } from "./fotos-en-envio";
import { marcaDeEnvioDeLaBurbuja } from "./marca-de-envio-de-la-burbuja";
import { guardarBorrosa, leerBorrosa } from "./miniatura-borrosa";
import { fotoParaLaBurbuja } from "./miniatura-de-foto";
import { copiarAlPortapapeles, textoParaCopiar } from "./copiar-mensaje";
import { accionesDelMensaje } from "./orden-del-menu-del-mensaje";
import { esMiniaturaAparte } from "@/lib/miniaturas-aparte";
import {
  chatDateFormatter,
  formatChatTime,
  formatActivityDate,
  formatDateDivider,
  isActivityMessage,
  getMediaPreviewLabel,
  getCallMessageSummary,
} from "./chat-inbox-format";
import {
  isMediaSourceUrl,
  toProxiedMediaUrl,
  extractMediaUrlFromPayload,
  formatDocumentSize,
  getDocumentIcon,
  getDocumentMetaFromMessage,
  collectImagePreviewUrls,
  extractChatAdPreview,
  extraerVistaPreviaDeEnlace,
  extraerTamanoDelMedio,
  extraerMiniaturaDelVideo,
  calcularCajaDelMedio,
} from "./chat-inbox-media";

/*
  Topes de la caja de fotos y videos (Chats, parte 3: sin saltos).

  Con el tamaño que manda WhatsApp, la caja se fija ANTES de que cargue el archivo, asi el hilo
  no se mueve. Sin tamaño (mensajes viejos o mandados desde el CRM) se usa una caja fija, igual
  mientras carga y despues, y la foto se recorta por los bordes; completa se ve al tocarla.
*/
const TOPES_DE_FOTO = { anchoMaximo: 360, altoMaximo: 260, ladoMinimo: 120 };
const FOTO_SIN_TAMANO = { ancho: 260, alto: 220 };
/** Las fotos que ya se dibujaron en esta pestaña: al volver a montarse salen nitidas de una. */
const FOTOS_YA_VISTAS = new Set<string>();
// El minimo deja lugar a los controles del reproductor.
const TOPES_DE_VIDEO = { anchoMaximo: 260, altoMaximo: 260, ladoMinimo: 140 };

/*
  Los enlaces que llegan en un mensaje se pueden tocar.

  Se veian como texto negro cualquiera: nadie sabia que eran un enlace y tocarlos no hacia nada.
  Los clientes mandan links todo el tiempo -un video de Facebook, una publicacion, una ubicacion- y
  la asesora tenia que copiarlo a mano y pegarlo en el navegador.

  Azul y subrayado, como WhatsApp. Se probo primero con el color del texto -por miedo a que un azul
  fijo se viera mal sobre el verde de la burbuja saliente- y no: se leen bien en las dos, y el azul
  es lo que la gente reconoce como "esto se toca".
*/
const ENLACE = /(https?:\/\/[^\s]+|www\.[^\s]+)/gi;

function enlazar(texto: string, claveBase: string) {
  return texto.split(ENLACE).map((trozo, indice) => {
    if (!trozo) {
      return null;
    }
    const clave = `${claveBase}-${indice}`;
    if (!/^(https?:\/\/|www\.)/i.test(trozo)) {
      return <span key={clave}>{trozo}</span>;
    }

    /*
      La puntuacion del final no es parte del enlace.

      "mira esto https://sitio.com/algo." o "(https://sitio.com)": si se la deja adentro, el enlace
      se abre roto. Se corta y se muestra aparte, como texto.
    */
    const cola = trozo.match(/[).,;:!?"»']+$/)?.[0] ?? "";
    const limpio = cola ? trozo.slice(0, -cola.length) : trozo;
    const destino = /^www\./i.test(limpio) ? `https://${limpio}` : limpio;

    return (
      <span key={clave}>
        <a
          href={destino}
          target="_blank"
          rel="noreferrer noopener"
          // La burbuja escucha clics (abrir la foto, responder): sin esto, tocar el enlace
          // dispararia tambien eso.
          onClick={(evento) => evento.stopPropagation()}
          className="break-all text-blue-600 underline underline-offset-2 dark:text-blue-400"
        >
          {limpio}
        </a>
        {cola}
      </span>
    );
  });
}

function renderWhatsAppText(content: string) {
  const parts = content.split(/(\*[^*\n]+\*)/g);

  return parts.map((part, index) => {
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return (
        <strong key={`${part}-${index}`} className="font-semibold">
          {enlazar(part.slice(1, -1), `b-${index}`)}
        </strong>
      );
    }

    return <span key={`${part}-${index}`}>{enlazar(part, `t-${index}`)}</span>;
  });
}

function renderMessageText(content?: string | null, className = "") {
  if (!content?.trim()) {
    return null;
  }

  return <p className={`whitespace-pre-wrap break-words ${className}`}>{renderWhatsAppText(content)}</p>;
}

const subscribeNoop = () => () => {};
const getMountedClient = () => true;
const getMountedServer = () => false;

/**
 * El id de WhatsApp del mensaje, crudo (sin el `<fromMe>_<chat>_` que agrega WAHA adelante).
 *
 * Es lo que trae una cita para decir A QUE mensaje responde, asi que es lo que marca cada burbuja en
 * pantalla para poder saltar a ella. Sale del evento guardado: el item del chat no trae el externalId.
 */
function idCrudoDelMensajeWhatsApp(message: SharedInboxMessageItem): string | null {
  /*
    Primero el externalId: los mensajes que enviamos desde el CRM (manuales y de flujos) no guardan el
    evento de WhatsApp, solo el id. Y son justo los que mas se citan: la foto del catalogo, la
    pregunta de la asesora. El evento queda de respaldo para lo que llego sin externalId.
  */
  const raw = message.rawPayload as { evolution?: { data?: { key?: { id?: unknown; ID?: unknown } } } } | null;
  const key = raw?.evolution?.data?.key;
  const id =
    (typeof message.externalId === "string" && message.externalId) ||
    (typeof key?.id === "string" ? key.id : typeof key?.ID === "string" ? key.ID : "");
  const crudo = id.split("_").pop() ?? "";
  return crudo.length >= 8 ? crudo : null;
}

/**
 * Lo que se lee en la cita segun lo que se cito.
 *
 * Solo sabia leer TEXTO: si el cliente respondia a una foto, a un audio o a un album ("2 fotos"), la
 * cita no se mostraba y parecia que el mensaje venia suelto (Alex, 14-sep-2026).
 */
function textoDeLaCita(citado: Record<string, unknown>): string {
  const nodo = (clave: string) => citado[clave] as Record<string, unknown> | undefined;
  const texto = (valor: unknown) => (typeof valor === "string" ? valor.trim() : "");

  const plano = texto(citado.conversation) || texto(nodo("extendedTextMessage")?.text);
  if (plano) return plano;
  if (nodo("imageMessage")) return texto(nodo("imageMessage")?.caption) || "📷 Foto";
  if (nodo("albumMessage")) return "📷 Fotos";
  if (nodo("videoMessage")) return texto(nodo("videoMessage")?.caption) || "🎥 Video";
  if (nodo("audioMessage")) return "🎤 Audio";
  if (nodo("documentMessage")) return texto(nodo("documentMessage")?.fileName) || "📄 Documento";
  if (nodo("stickerMessage")) return "Sticker";
  if (nodo("locationMessage")) return "📍 Ubicación";
  return "Mensaje";
}

/**
 * Tocar la cita lleva al mensaje citado y lo resalta un momento, como en WhatsApp.
 *
 * Si no esta en pantalla -mas viejo que lo cargado, o un album cuya cabecera no se guarda- se avisa
 * en vez de no hacer nada: un toque mudo se lee como que la app no funciona.
 */
function irAlMensajeCitado(idCitado: string | null) {
  const destino = idCitado
    ? document.querySelector<HTMLElement>(`[data-wa-id="${CSS.escape(idCitado)}"]`)
    : null;
  if (!destino) {
    toast.info("Ese mensaje está más arriba en la conversación");
    return;
  }
  destino.scrollIntoView({ behavior: "smooth", block: "center" });
  destino.classList.remove("mensaje-citado-resaltado");
  // Forzar el reflow para que la animacion arranque de nuevo si se toca dos veces seguidas.
  void destino.offsetWidth;
  destino.classList.add("mensaje-citado-resaltado");
  window.setTimeout(() => destino.classList.remove("mensaje-citado-resaltado"), 1700);
}

// Extrae el preview de una cita (Responder): para mensajes propios usa el `replyTo`
// que guardamos al enviar; para entrantes lee la cita de WhatsApp (contextInfo).
function getMessageReplyPreview(
  message: SharedInboxMessageItem,
): { author: string; text: string; quotedId: string | null } | null {
  const raw = message.rawPayload;
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const record = raw as Record<string, unknown>;

  const replyTo = record.replyTo;
  if (replyTo && typeof replyTo === "object") {
    const r = replyTo as Record<string, unknown>;
    const text = typeof r.content === "string" ? r.content.trim() : "";
    const citadoId = typeof r.externalId === "string" ? r.externalId.split("_").pop() ?? null : null;
    return { author: r.direction === "OUTBOUND" ? "Tú" : "Cliente", text: text || "Mensaje", quotedId: citadoId };
  }

  const evolution = record.evolution as Record<string, unknown> | undefined;
  const data = evolution?.data as Record<string, unknown> | undefined;
  const msg = data?.message as Record<string, unknown> | undefined;
  if (msg) {
    for (const value of Object.values(msg)) {
      if (!value || typeof value !== "object") {
        continue;
      }
      const ctx = (value as Record<string, unknown>).contextInfo as Record<string, unknown> | undefined;
      const quoted = ctx?.quotedMessage as Record<string, unknown> | undefined;
      if (!quoted) {
        continue;
      }
      // evogo/whatsmeow lo escribe `stanzaID`; Baileys, `stanzaId`.
      const idCitado =
        typeof ctx?.stanzaId === "string" ? ctx.stanzaId : typeof ctx?.stanzaID === "string" ? ctx.stanzaID : null;
      return { author: "", text: textoDeLaCita(quoted), quotedId: idCitado };
    }
  }
  return null;
}

function copyMessageText(message: SharedInboxMessageItem) {
  const text = textoParaCopiar(message);
  if (!text) {
    toast.info("Este mensaje no tiene texto para copiar");
    return;
  }
  // Se copia en el mismo toque (sin esperar nada antes): si no, Safari no deja copiar.
  void Promise.resolve(copiarAlPortapapeles(text)).then((copiado) => {
    if (copiado) {
      toast.success("Copiado");
    } else {
      toast.error("No se pudo copiar");
    }
  });
}

// En el celular no hay hover: la flecha del menu nunca aparece. Igual que en
// WhatsApp, se mantiene apretada la burbuja y sube la hoja de acciones.
const LONG_PRESS_MS = 450;
const LONG_PRESS_MOVE_TOLERANCE = 10;

export function useLongPress(onLongPress: () => void, enabled: boolean) {
  const timerRef = useRef<number | null>(null);
  const originRef = useRef<{ x: number; y: number } | null>(null);
  // Un long press termina en "click" cuando el dedo se levanta: hay que tragarselo
  // o abrir la hoja tambien abriria la foto / el documento de abajo.
  const firedRef = useRef(false);

  const cancel = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    originRef.current = null;
  }, []);

  useEffect(() => cancel, [cancel]);

  const handlePointerDown = useCallback(
    (event: React.PointerEvent) => {
      // Solo dedo: con mouse manda el menu de hover de siempre.
      if (!enabled || event.pointerType !== "touch" || !event.isPrimary) {
        return;
      }
      cancel();
      firedRef.current = false;
      originRef.current = { x: event.clientX, y: event.clientY };
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        originRef.current = null;
        firedRef.current = true;
        onLongPress();
      }, LONG_PRESS_MS);
    },
    [cancel, enabled, onLongPress],
  );

  const handlePointerMove = useCallback(
    (event: React.PointerEvent) => {
      const origin = originRef.current;
      if (!origin) {
        return;
      }
      // Si el dedo se movio, estaba scrolleando la conversacion, no apretando.
      if (
        Math.abs(event.clientX - origin.x) > LONG_PRESS_MOVE_TOLERANCE ||
        Math.abs(event.clientY - origin.y) > LONG_PRESS_MOVE_TOLERANCE
      ) {
        cancel();
      }
    },
    [cancel],
  );

  const handleClickCapture = useCallback((event: React.MouseEvent) => {
    if (!firedRef.current) {
      return;
    }
    firedRef.current = false;
    event.preventDefault();
    event.stopPropagation();
  }, []);

  const handleContextMenu = useCallback((event: React.MouseEvent) => {
    // Android abre su propio menu de seleccion al mantener apretado: estorba.
    if (originRef.current || firedRef.current) {
      event.preventDefault();
    }
  }, []);

  return {
    onPointerDown: handlePointerDown,
    onPointerMove: handlePointerMove,
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onClickCapture: handleClickCapture,
    onContextMenu: handleContextMenu,
  };
}

/**
 * La tarjeta de un PDF, con la primera hoja a la vista.
 *
 * Como en WhatsApp: arriba el principio de la pagina 1, abajo el nombre y "2 paginas - 395 kB -
 * PDF". Un icono rojo igual para todos obliga a abrir uno por uno; con la hoja a la vista, una
 * tanda de hojas de vida se reconoce de un vistazo.
 *
 * La tapa se dibuja EN EL NAVEGADOR y solo cuando la burbuja llega a la pantalla: pdf.js pesa y el
 * archivo hay que bajarlo entero para dibujarlo. Un chat con veinte PDF mas arriba no se baja
 * veinte archivos al abrirlo; se bajan los que se miran. Mientras tanto -y si el PDF esta roto,
 * protegido o pesa demasiado- se ve la tarjeta de siempre, que nunca falla.
 */
function TarjetaDePdf({
  url,
  nombre,
  etiquetaDeTamano,
  outbound,
  pegadaArriba,
}: {
  url: string;
  nombre: string;
  etiquetaDeTamano: string | null;
  outbound: boolean;
  /** Falso cuando arriba hay un mensaje citado: ahi no se sube, o se le montaria encima. */
  pegadaArriba: boolean;
}) {
  const contenedorRef = useRef<HTMLAnchorElement | null>(null);
  const [tapa, setTapa] = useState<TapaDePdf | null>(null);
  const [esTactil, setEsTactil] = useState(false);

  /*
    En el celular el PDF se lo queda el TELEFONO; en computadora se abre en otra pestaña.

    Son dos formas distintas de leer lo mismo. En el escritorio, otra pestaña con el visor del
    navegador es lo comodo: se lee al lado del chat y se cierra. En el telefono no: ahi la gente
    ya tiene su lector -es el que le sale a WhatsApp en "Abrir con"- y es el que sabe hacer zoom
    con los dedos, pasar hojas y compartir. `download` es lo unico que la web puede hacer para
    llegar a eso: el archivo baja y el telefono ofrece abrirlo con lo que uno tenga.
  */
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) {
      return;
    }
    const consulta = window.matchMedia("(pointer: coarse)");
    const anotar = () => setEsTactil(consulta.matches);
    anotar();
    consulta.addEventListener("change", anotar);
    return () => consulta.removeEventListener("change", anotar);
  }, []);

  useEffect(() => {
    const elemento = contenedorRef.current;
    if (!elemento) {
      return;
    }

    let vivo = true;
    const dibujar = () => {
      void tapaDePdfDesdeUrl(url).then((resultado) => {
        if (vivo && resultado) {
          setTapa(resultado);
        }
      });
    };

    // Sin IntersectionObserver (navegadores viejos) se dibuja de una: mejor gastar datos que
    // dejar la tarjeta muda para siempre.
    if (typeof IntersectionObserver === "undefined") {
      dibujar();
      return () => {
        vivo = false;
      };
    }

    /*
      Con margen de una pantalla: la tapa tarda un momento en dibujarse, asi que se empieza ANTES
      de que la burbuja se vea. Si se esperara al pixel exacto, uno la vería aparecer ya estando
      ahi, que se siente como una falla.
    */
    const observador = new IntersectionObserver(
      (entradas) => {
        if (entradas.some((entrada) => entrada.isIntersecting)) {
          observador.disconnect();
          dibujar();
        }
      },
      { rootMargin: "600px 0px" },
    );
    observador.observe(elemento);

    return () => {
      vivo = false;
      observador.disconnect();
    };
  }, [url]);

  // El peso que manda WhatsApp gana: es el del archivo original. El nuestro sale de lo que se
  // bajo, y solo existe cuando la tapa ya se dibujo.
  const tamano = etiquetaDeTamano ?? formatDocumentSize(tapa?.bytes ?? null);
  const detalle = [
    tapa ? `${tapa.paginas} ${tapa.paginas === 1 ? "página" : "páginas"}` : null,
    tamano,
    "PDF",
  ]
    .filter(Boolean)
    .join(" • ");

  return (
    <a
      ref={contenedorRef}
      href={url}
      target="_blank"
      rel="noreferrer"
      // Con `download` el navegador ignora el target y guarda el archivo: es lo que hace que el
      // telefono saque su "Abrir con".
      download={esTactil ? nombre : undefined}
      title={nombre}
      /*
        Pegada a los bordes de la burbuja, como en WhatsApp.

        La burbuja tiene 7px de aire a los lados y 6 arriba. Con la tarjeta adentro, esa orilla
        quedaba como un marco blanco alrededor de la hoja y se veia como un cuadro colgado, no
        como el archivo. Los margenes en negativo se comen ese aire; el ancho suma los 14px que
        se ganan para que la burbuja termine igual de ancha.

        Las esquinas de arriba copian las de la burbuja -incluida la puntita de 3px del lado del
        que escribe-. Las de abajo quedan rectas: ahi sigue la hora, que va sobre la burbuja.
      */
      className={`-mx-[7px] ${pegadaArriba ? "-mt-[6px]" : ""} block w-[calc(min(250px,70vw)+14px)] overflow-hidden rounded-t-[8px] transition ${
        outbound
          ? "rounded-tr-[3px] bg-[var(--chat-out-overlay)] hover:bg-[var(--chat-out-overlay-strong)]"
          : "rounded-tl-[3px] bg-muted hover:bg-muted/70"
      }`}
    >
      {/*
        Recortada por arriba y no encogida entera: lo que identifica una hoja de vida es el
        nombre y la foto, que estan en los primeros centimetros. Una hoja A4 completa a este
        tamano no se lee.

        El lugar de la hoja (136 px) esta SIEMPRE, desde el primer dibujo (iPhone, 11-nov-2026: "se
        siente el brinco"). Antes la tarjeta nacia chica y crecia 136 px cuando la hoja terminaba
        de dibujarse, y todo el chat se corria. Mientras llega -o si el PDF esta roto o protegido-
        se ve la hoja en blanco con el icono del PDF al medio, como en WhatsApp.
      */}
      <span className="relative flex h-[136px] w-full items-center justify-center overflow-hidden bg-white">
        {tapa ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src={tapa.imagen}
            alt={`Primera página de ${nombre}`}
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover object-top"
          />
        ) : (
          (() => {
            const { Icon, color } = getDocumentIcon("PDF");
            return <Icon className="size-10 opacity-60" style={{ color }} aria-hidden="true" />;
          })()
        )}
      </span>

      {/* La fila de abajo mide lo mismo con hoja y sin hoja: el icono chico ya no entra y sale. */}
      <span className="flex min-h-[44px] items-center gap-2 p-1.5 pr-2.5">
        <span className="flex min-w-0 flex-1 flex-col">
          <span
            className={`truncate text-[13px] font-normal leading-tight ${
              outbound ? "text-[var(--chat-out-text)]" : "text-foreground"
            }`}
          >
            {nombre}
          </span>
          <span
            className={`truncate text-[11px] leading-tight ${
              outbound ? "text-[var(--chat-out-text-faint)]" : "text-muted-foreground"
            }`}
          >
            {detalle}
          </span>
        </span>
        {tapa ? (
          <Download
            className={`size-4 shrink-0 ${
              outbound ? "text-[var(--chat-out-text-faint)]" : "text-muted-foreground"
            }`}
          />
        ) : null}
      </span>
    </a>
  );
}

/*
  Los seis de WhatsApp, en el mismo orden.

  Son los que la gente ya tiene en el dedo: reconocerlos es mas rapido que leerlos. El septimo
  -el "+"- no esta todavia; con estos se cubre casi todo, y un selector completo de emojis en el
  celular es otra pantalla.
*/
const EMOJIS_DE_REACCION = ["👍", "❤️", "😂", "😮", "😢", "🙏"] as const;

/**
 * La fila de emoticones que aparece sobre la burbuja.
 *
 * Reacciona de verdad: se manda a WhatsApp y el cliente la ve en su telefono. Tocando el mismo
 * emoji que ya estaba, se quita -asi funciona WhatsApp, y es lo que uno intenta sin pensarlo-.
 */
function FilaDeReacciones({
  message,
  onDone,
}: {
  message: SharedInboxMessageItem;
  onDone?: () => void;
}) {
  const [enviando, setEnviando] = useState<string | null>(null);

  const reaccionar = (emoji: string) => {
    const quitar = message.reactionEmoji === emoji;
    setEnviando(emoji);
    // Por la ruta fija /reaccionar (la misma accion por dentro): un despliegue no la rompe.
    void reaccionarPorRuta({ messageId: message.id, emoji: quitar ? "" : emoji })
      .then((resultado) => {
        if (!resultado?.ok) {
          toast.error(resultado?.error ?? "No se pudo reaccionar");
          return;
        }
        onDone?.();
      })
      .catch(() => toast.error("No se pudo reaccionar"))
      .finally(() => setEnviando(null));
  };

  return (
    <div className="flex items-center justify-center gap-1 px-2 py-1.5">
      {EMOJIS_DE_REACCION.map((emoji) => {
        const puesto = message.reactionEmoji === emoji;
        return (
          <button
            key={emoji}
            type="button"
            disabled={enviando !== null}
            onClick={() => reaccionar(emoji)}
            aria-label={puesto ? `Quitar ${emoji}` : `Reaccionar con ${emoji}`}
            aria-pressed={puesto}
            className={`inline-flex size-10 items-center justify-center rounded-full text-[22px] leading-none transition active:scale-95 disabled:opacity-50 ${
              puesto ? "bg-primary/15" : "hover:bg-muted"
            }`}
          >
            {enviando === emoji ? <LoaderCircle className="size-4 animate-spin" /> : emoji}
          </button>
        );
      })}
    </div>
  );
}

/*
  Fijar (parte 4): si el componente no recibe `onPin`/`onUnpin`, Fijar no aparece. Se las pasa
  MessageBubble (desde el panel del chat). Desfijar sale cuando este mensaje es el fijado del chat.
*/
type PropsDeFijar = {
  onPin?: (message: SharedInboxMessageItem) => void;
  onUnpin?: (message: SharedInboxMessageItem) => void;
  /** Id del mensaje fijado del chat, si hay uno. */
  pinnedMessageId?: string | null;
};

function datosDeFijar(message: SharedInboxMessageItem, { onPin, onUnpin, pinnedMessageId }: PropsDeFijar) {
  const estaFijado = Boolean(pinnedMessageId) && pinnedMessageId === message.id;
  const puedeFijar = estaFijado ? Boolean(onUnpin) : Boolean(onPin);
  return { estaFijado, puedeFijar };
}

function MessageTouchActionsSheet({
  message,
  open,
  onOpenChange,
  onReply,
  onForward,
  onEdit,
  onDelete,
  onPin,
  onUnpin,
  pinnedMessageId,
}: {
  message: SharedInboxMessageItem;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onReply?: (message: SharedInboxMessageItem) => void;
  onForward?: (message: SharedInboxMessageItem) => void;
  onEdit?: (message: SharedInboxMessageItem) => void;
  onDelete?: (message: SharedInboxMessageItem) => void;
} & PropsDeFijar) {
  // Se cierra primero y despues se actua: Eliminar levanta un confirm() del
  // navegador y pelearia con el foco atrapado de la hoja.
  const run = (action?: () => void) => () => {
    onOpenChange(false);
    if (action) {
      window.setTimeout(action, 10);
    }
  };

  const preview = (message.content ?? "").trim() || getMediaPreviewLabel(message.type) || "Mensaje";

  /*
    Copiar NO pasa por `run`: el iPhone solo deja copiar dentro del mismo toque, y `run` cierra la
    hoja y actua despues de un setTimeout. Primero se copia y despues se cierra.
  */
  const copiarYCerrar = () => {
    copyMessageText(message);
    onOpenChange(false);
  };

  type BotonDeLaHoja = {
    label: string;
    icon: typeof Copy;
    onClick?: () => void;
    destructive?: boolean;
    sinRun?: boolean;
  };

  // El orden sale de `accionesDelMensaje`, el mismo que usa el menu de la compu.
  // La hoja no ofrece Descargar audio (no recibe `audioUrl`), igual que antes.
  const acciones = accionesDelMensaje({
    tieneTexto: textoParaCopiar(message) !== null,
    // "Editar" solo se ofrece si el mensaje todavia se puede editar (texto propio, menos de 15 min).
    puedeEditar: Boolean(onEdit) && puedeEditarseMensaje(message),
    tieneAudio: false,
    ...datosDeFijar(message, { onPin, onUnpin, pinnedMessageId }),
  }).flatMap((accion): BotonDeLaHoja[] => {
    switch (accion) {
      case "responder":
        return [{ label: "Responder", icon: Reply, onClick: onReply ? () => onReply(message) : undefined }];
      case "reenviar":
        return [{ label: "Reenviar", icon: Forward, onClick: onForward ? () => onForward(message) : undefined }];
      case "copiar":
        return [{ label: "Copiar", icon: Copy, onClick: copiarYCerrar, sinRun: true }];
      case "editar":
        return onEdit ? [{ label: "Editar", icon: Pencil, onClick: () => onEdit(message) }] : [];
      case "fijar":
        return onPin ? [{ label: "Fijar", icon: Pin, onClick: () => onPin(message) }] : [];
      case "desfijar":
        return onUnpin ? [{ label: "Desfijar", icon: PinOff, onClick: () => onUnpin(message) }] : [];
      case "eliminar":
        return [
          { label: "Eliminar", icon: Trash2, onClick: onDelete ? () => onDelete(message) : undefined, destructive: true },
        ];
      default:
        return [];
    }
  });

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        showCloseButton={false}
        className="gap-0 rounded-t-2xl pb-[max(env(safe-area-inset-bottom),0.75rem)]"
      >
        <SheetTitle className="sr-only">Opciones del mensaje</SheetTitle>
        <div className="mx-auto mt-2 h-1 w-9 rounded-full bg-border" />
        {/* Las reacciones van ARRIBA de la lista, como en WhatsApp: es lo que mas se usa. */}
        <FilaDeReacciones message={message} onDone={() => onOpenChange(false)} />
        <p className="truncate border-t border-border px-4 pb-2 pt-3 text-xs text-muted-foreground">
          {preview}
        </p>
        <div className="border-t border-border">
          {acciones.map(({ label, icon: Icon, onClick, destructive, sinRun }) => (
            <button
              key={label}
              type="button"
              disabled={!onClick}
              onClick={sinRun ? onClick : run(onClick)}
              className={`flex w-full items-center gap-3 px-4 py-3.5 text-left text-[15px] active:bg-muted disabled:opacity-40 ${
                destructive ? "text-destructive" : "text-foreground"
              }`}
            >
              <Icon className="size-[18px] shrink-0" />
              {label}
            </button>
          ))}
        </div>
      </SheetContent>
    </Sheet>
  );
}

// Menu de acciones del mensaje (estilo WhatsApp): flecha que aparece al pasar el
// mouse y abre las opciones. El orden sale de `accionesDelMensaje`, el mismo de la
// hoja del celular: Responder, Reenviar, Copiar, (Editar / Descargar audio), (Fijar), Eliminar.
function MessageActionsMenu({
  message,
  outbound,
  onReply,
  onForward,
  onEdit,
  onDelete,
  audioUrl,
  onPin,
  onUnpin,
  pinnedMessageId,
}: {
  message: SharedInboxMessageItem;
  outbound: boolean;
  onReply?: (message: SharedInboxMessageItem) => void;
  onForward?: (message: SharedInboxMessageItem) => void;
  onEdit?: (message: SharedInboxMessageItem) => void;
  onDelete?: (message: SharedInboxMessageItem) => void;
  /** Solo en las notas de voz: habilita "Descargar audio". */
  audioUrl?: string | null;
} & PropsDeFijar) {
  // El DropdownMenu de base-ui (FloatingTree/ids/atributos) no es estable en SSR y
  // provoca un mismatch de hidratación que ROMPE la interactividad del menú. Lo
  // montamos solo en el cliente (useSyncExternalStore: false en server, true en
  // cliente) para evitarlo sin setState dentro de un efecto.
  const mounted = useSyncExternalStore(subscribeNoop, getMountedClient, getMountedServer);

  if (!mounted) {
    return null;
  }

  const acciones = accionesDelMensaje({
    // Sin texto de verdad (una foto sola, un audio) no se ofrece Copiar.
    tieneTexto: textoParaCopiar(message) !== null,
    puedeEditar: Boolean(onEdit) && puedeEditarseMensaje(message),
    tieneAudio: Boolean(audioUrl),
    ...datosDeFijar(message, { onPin, onUnpin, pinnedMessageId }),
  });

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="Opciones del mensaje"
          className={`absolute right-0.5 top-0.5 z-10 inline-flex size-6 items-center justify-center rounded-full opacity-0 shadow-sm transition group-hover/bubble:opacity-100 focus-visible:opacity-100 data-[popup-open]:opacity-100 ${
            outbound
              ? "bg-[var(--chat-out-overlay)] text-[var(--chat-out-text-soft)] hover:bg-[var(--chat-out-overlay-strong)]"
              : "bg-card text-muted-foreground hover:bg-muted"
          }`}
        >
          <ChevronDown className="size-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side="bottom" className="w-52">
        {/* Igual que en el celular: los emoticones primero, que es lo que mas se usa. */}
        <FilaDeReacciones message={message} />
        <DropdownMenuSeparator />
        {acciones.map((accion) => {
          switch (accion) {
            case "responder":
              return (
                <DropdownMenuItem key={accion} onClick={() => onReply?.(message)}>
                  <Reply className="size-4" /> Responder
                </DropdownMenuItem>
              );
            case "reenviar":
              return (
                <DropdownMenuItem key={accion} onClick={() => onForward?.(message)}>
                  <Forward className="size-4" /> Reenviar
                </DropdownMenuItem>
              );
            case "copiar":
              return (
                <DropdownMenuItem key={accion} onClick={() => copyMessageText(message)}>
                  <Copy className="size-4" /> Copiar
                </DropdownMenuItem>
              );
            case "editar":
              return (
                <DropdownMenuItem key={accion} onClick={() => onEdit?.(message)}>
                  <Pencil className="size-4" /> Editar
                </DropdownMenuItem>
              );
            case "descargar-audio":
              /*
                Bajar la nota de voz al computador.

                Es un enlace y no un boton: asi el navegador la guarda solo, sin que tengamos que
                armar la descarga a mano. `download` funciona porque el archivo es NUESTRO (sale de
                /uploads, mismo dominio); con una direccion de afuera el navegador lo ignora y abriria
                el audio en otra pestaña.

                El nombre sale del id del mensaje para que dos audios del mismo dia no se pisen en la
                carpeta de descargas.
              */
              return audioUrl ? (
                <DropdownMenuItem
                  key={accion}
                  render={
                    <a
                      href={audioUrl}
                      download={`audio-${message.id}.ogg`}
                      target="_blank"
                      rel="noreferrer"
                    />
                  }
                >
                  <Download className="size-4" /> Descargar audio
                </DropdownMenuItem>
              ) : null;
            case "fijar":
              return (
                <DropdownMenuItem key={accion} onClick={() => onPin?.(message)}>
                  <Pin className="size-4" /> Fijar
                </DropdownMenuItem>
              );
            case "desfijar":
              return (
                <DropdownMenuItem key={accion} onClick={() => onUnpin?.(message)}>
                  <PinOff className="size-4" /> Desfijar
                </DropdownMenuItem>
              );
            case "eliminar":
              // El separador antes de Eliminar se queda, como en WhatsApp Web.
              return (
                <Fragment key={accion}>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" onClick={() => onDelete?.(message)}>
                    <Trash2 className="size-4" /> Eliminar
                  </DropdownMenuItem>
                </Fragment>
              );
            default:
              return null;
          }
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/*
  El aviso de un archivo que no se pudo enviar (fotos-en-envio.ts): en rojo, "No se envió ·
  Reintentar", con el motivo real debajo. Solo aparece cuando ya se gastaron los reintentos
  automaticos. Reintentar usa el mismo archivo y la misma clave: no sale dos veces.
*/
function AvisoDeEnvioFallido({
  id,
  motivo,
  onReintentar,
  onDescartar,
}: {
  id: string;
  motivo?: string | null;
  onReintentar?: (id: string) => void;
  onDescartar?: (id: string) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1 px-1 pt-1 text-[12px] font-medium text-red-700 dark:text-red-300">
      <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
      No se envió
      {onReintentar ? (
        <>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => onReintentar(id)}
            className="ml-0.5 inline-flex min-h-7 cursor-pointer items-center gap-1 rounded-full bg-red-600/15 px-2.5 py-1 font-semibold text-red-800 transition hover:bg-red-600/25 dark:bg-red-300/20 dark:text-red-200 dark:hover:bg-red-300/30"
          >
            <RotateCcw className="h-3 w-3" />
            Reintentar
          </button>
        </>
      ) : null}
      {onDescartar ? (
        <button
          type="button"
          onClick={() => onDescartar(id)}
          className="inline-flex min-h-7 cursor-pointer items-center gap-1 rounded-full bg-red-600/10 px-2.5 py-1 font-semibold text-red-800 transition hover:bg-red-600/20 dark:bg-red-300/15 dark:text-red-200 dark:hover:bg-red-300/25"
        >
          <X className="h-3 w-3" />
          Descartar
        </button>
      ) : null}
      {motivo?.trim() ? <span className="basis-full text-[11px] font-normal">{motivo.trim()}</span> : null}
    </div>
  );
}

// Componente memoizado: solo re-renderiza si cambian sus props directas.
// Evita que los ~N mensajes renderizados re-ejecuten cuando cambia estado de UI
// en SharedInbox (modal abierto, optimisticOutgoingMessage, pendingConversation, etc.).
export const MessageBubble = memo(function MessageBubble({
  message,
  previousMessage,
  onRetry,
  onReply,
  onForward,
  onEdit,
  onDelete,
  onPin,
  onUnpin,
  pinnedMessageId,
  seleccionado,
  haySeleccion,
  onSeleccionar,
  mostrarReacciones,
  avatarUrl,
  contactLabel,
  fotoEstado,
  fotoMotivo,
  onReintentarFoto,
  onDescartarFoto,
}: {
  message: SharedInboxMessageItem;
  previousMessage: SharedInboxMessageItem | undefined;
  /** Reintentar un texto que no salio: recibe la burbuja (puede haber varias fallidas). */
  onRetry?: (message: SharedInboxMessageItem) => void;
  onReply?: (message: SharedInboxMessageItem) => void;
  onForward?: (message: SharedInboxMessageItem) => void;
  onEdit?: (message: SharedInboxMessageItem) => void;
  onDelete?: (message: SharedInboxMessageItem) => void;
  /** Fijar/Desfijar del menu (solo CRM). Sin ellas no aparecen. */
  onPin?: (message: SharedInboxMessageItem) => void;
  onUnpin?: (message: SharedInboxMessageItem) => void;
  /** El id del fijado del chat, solo si es ESTA burbuja (si no, null: el memo no la redibuja). */
  pinnedMessageId?: string | null;
  /** Esta burbuja esta seleccionada: se pinta la fila entera. */
  seleccionado?: boolean;
  /** Hay una seleccion abierta: un toque simple suma o saca, sin mantener apretado. */
  haySeleccion?: boolean;
  onSeleccionar?: (message: SharedInboxMessageItem) => void;
  /** Los emoticones flotan sobre esta burbuja (solo cuando es la unica seleccionada). */
  mostrarReacciones?: boolean;
  /** Foto y nombre del contacto: los usa la nota de voz, como WhatsApp. */
  avatarUrl?: string | null;
  contactLabel?: string | null;
  /*
    Archivo en envio (fotos-en-envio.ts): el archivo local, dibujado como ya enviado mientras sale
    por debajo. Llegan sueltos y no como objeto para que el memo de la burbuja no la vuelva a
    dibujar en cada cambio del chat.
  */
  fotoEstado?: EstadoDeFoto;
  /** El motivo real del fallo. */
  fotoMotivo?: string | null;
  onReintentarFoto?: (id: string) => void;
  onDescartarFoto?: (id: string) => void;
}) {
  const [imagePreviewIndex, setImagePreviewIndex] = useState(0);
  const [isImageViewerOpen, setIsImageViewerOpen] = useState(false);
  const [menuDeImagenAbierto, setMenuDeImagenAbierto] = useState(false);
  const portalTarget = typeof document === "undefined" ? null : document.body;
  const outbound = message.direction === "OUTBOUND";
  const currentDateKey = chatDateFormatter.format(message.createdAt);
  const previousDateKey = previousMessage ? chatDateFormatter.format(previousMessage.createdAt) : null;
  const showDateDivider = currentDateKey !== previousDateKey;
  const adPreview = useMemo(() => extractChatAdPreview(message.rawPayload), [message]);
  /*
    El archivo que se fue a buscar despues, cuando la primera descarga habia fallado.

    Se guarda aca y no se espera a que la lista se refresque: el mensaje ya quedo arreglado en la
    base, pero la burbuja tiene que mostrarlo en el momento, que es cuando la asesora lo pidio.
  */
  const [archivoRecuperado, setArchivoRecuperado] = useState<{
    url: string;
    tipo: "IMAGE" | "AUDIO" | "VIDEO" | "STICKER" | "DOCUMENT";
  } | null>(null);
  const [buscandoElArchivo, setBuscandoElArchivo] = useState(false);
  const isImageMessage = message.type === "IMAGE";
  const isStickerMessage = message.type === "STICKER";
  const imagePreviewUrls = useMemo(() => {
    if (archivoRecuperado?.tipo === "IMAGE" || archivoRecuperado?.tipo === "STICKER") {
      return [archivoRecuperado.url];
    }
    return isImageMessage ? collectImagePreviewUrls(message) : [];
  }, [archivoRecuperado, isImageMessage, message]);
  const imagePreviewUrl = imagePreviewUrls[imagePreviewIndex] ?? null;
  const cajaDeLaFoto = useMemo(
    () => (isImageMessage ? calcularCajaDelMedio(extraerTamanoDelMedio(message.rawPayload, "IMAGE"), TOPES_DE_FOTO) : null),
    [isImageMessage, message.rawPayload],
  );
  /*
    La miniatura borrosa mientras baja la foto (Alex, 11-11-2026: "como WhatsApp", ver
    miniatura-borrosa.ts): la de WhatsApp si el mensaje la trae; si no, la copia chiquita guardada la
    vez anterior. La foto nitida aparece encima al cargar, del mismo tamaño: no se mueve nada.
  */
  const fotoPrincipal = imagePreviewUrls[0] ?? null;
  const borrosaDeLaFoto = useMemo(() => {
    if (!fotoPrincipal) return null;
    // Primero lo que sale AL INSTANTE (la de WhatsApp que viene adentro, o la guardada); la de
    // WhatsApp que viene aparte hay que pedirla al servidor, por eso va ultima.
    const otras = imagePreviewUrls.slice(1);
    return (
      otras.find((url) => url.startsWith("data:image/")) ??
      leerBorrosa(fotoPrincipal) ??
      otras.find((url) => esMiniaturaAparte(url)) ??
      null
    );
  }, [fotoPrincipal, imagePreviewUrls]);
  /*
    Una foto que ya se vio nitida NO se vuelve a esconder: ni si la burbuja se vuelve a montar (la
    copia guardada cambia por la del servidor) ni si cambia su direccion. Medido: al llegar /live
    dos fotos ya nitidas volvian a gris un momento.
  */
  const [yaSeVioNitida, setYaSeVioNitida] = useState(false);
  const fotoNitidaLista = yaSeVioNitida || Boolean(imagePreviewUrl && FOTOS_YA_VISTAS.has(imagePreviewUrl));
  const refDeLaFoto = useRef<HTMLImageElement | null>(null);
  const alCargarLaFoto = useCallback(() => {
    const foto = refDeLaFoto.current;
    if (imagePreviewUrl) FOTOS_YA_VISTAS.add(imagePreviewUrl);
    setYaSeVioNitida(true);
    // Solo la foto de verdad se guarda (no la miniatura que se usa si la foto falla).
    if (foto && imagePreviewUrl && imagePreviewUrl === fotoPrincipal) {
      guardarBorrosa(fotoPrincipal, foto);
    }
  }, [fotoPrincipal, imagePreviewUrl]);
  // Si la foto ya estaba en el navegador puede terminar de cargar antes de que React escuche el onLoad.
  useEffect(() => {
    const foto = refDeLaFoto.current;
    if (foto && foto.complete && foto.naturalWidth > 0 && !yaSeVioNitida) {
      alCargarLaFoto();
    }
  }, [alCargarLaFoto, yaSeVioNitida]);
  const audioUrl = useMemo(
    () =>
      archivoRecuperado?.tipo === "AUDIO"
        ? archivoRecuperado.url
        : message.type === "AUDIO"
          ? extractMediaUrlFromPayload(message, "AUDIO")
          : null,
    [archivoRecuperado, message],
  );
  const videoUrl = useMemo(
    () =>
      archivoRecuperado?.tipo === "VIDEO"
        ? archivoRecuperado.url
        : message.type === "VIDEO"
          ? extractMediaUrlFromPayload(message, "VIDEO")
          : null,
    [archivoRecuperado, message],
  );
  const cajaDelVideo = useMemo(
    () => (videoUrl ? calcularCajaDelMedio(extraerTamanoDelMedio(message.rawPayload, "VIDEO"), TOPES_DE_VIDEO) : null),
    [videoUrl, message.rawPayload],
  );
  const posterDelVideo = useMemo(
    () => (videoUrl ? extraerMiniaturaDelVideo(message.rawPayload) : null),
    [videoUrl, message.rawPayload],
  );
  const stickerUrl = useMemo(
    () =>
      archivoRecuperado?.tipo === "STICKER"
        ? archivoRecuperado.url
        : isStickerMessage
          ? extractMediaUrlFromPayload(message, "STICKER")
          : null,
    [archivoRecuperado, isStickerMessage, message],
  );
  const documentUrl = useMemo(
    () =>
      archivoRecuperado?.tipo === "DOCUMENT"
        ? archivoRecuperado.url
        : message.type === "DOCUMENT"
          ? extractMediaUrlFromPayload(message, "DOCUMENT")
          : null,
    [archivoRecuperado, message],
  );
  /*
    Se mira el nombre Y la direccion: el nombre puede venir vacio, y la direccion de un archivo ya
    guardado siempre termina en `.pdf`, porque la extension se pone al guardarlo.
  */
  const esPdf = useMemo(() => {
    const direccion = (documentUrl ?? "").toLowerCase();
    // Un PDF en la cola de envio tiene una direccion local (`blob:`) sin extension: ahi manda el tipo.
    if (direccion.startsWith("blob:")) {
      const tipo = (message.rawPayload as { mimeType?: unknown } | null | undefined)?.mimeType;
      return tipo === "application/pdf";
    }
    return /\.pdf($|[?#])/.test(direccion) || direccion.includes(".pdf");
  }, [documentUrl, message.rawPayload]);

  /*
    Lo que manda el ancho de la burbuja: la nota de voz, el PDF y los stickers.

    Los tres tienen un ancho fijo y a la derecha les quedaba un hueco blanco. Medido en
    produccion: tarjeta 276px, hora 63px, separacion 8 -> la burbuja terminaba en 363. La hora se
    acomoda AL LADO del contenido cuando le da el ancho, y con estos le daba; como ademas va
    alineada abajo, se ve como si estuviera debajo, pero el ancho ya se gasto.

    Con la hora apilada la burbuja mide lo que mide el contenido, que es como se ve en WhatsApp.

    Las fotos, los videos y los stickers dibujan su hora adentro del propio bloque (horaDentroDelMedio):
    encima del archivo si van solos, o al lado del texto si llevan uno.
  */
  const apilarLaHora = Boolean(audioUrl) || Boolean(documentUrl && esPdf) || Boolean(stickerUrl);

  const vistaPreviaDelEnlace = useMemo(
    () => extraerVistaPreviaDeEnlace(message.rawPayload),
    [message.rawPayload],
  );
  const documentMeta = useMemo(
    () => (message.type === "DOCUMENT" ? getDocumentMetaFromMessage(message) : null),
    [message],
  );
  // Ubicacion compartida: se lee del payload crudo y se muestra como tarjeta con enlace
  // al mapa (antes caia al fallback y la burbuja salia con un "-").
  const locationInfo = useMemo(
    () => (message.type === "LOCATION" ? extractEvolutionLocation(message.rawPayload) : null),
    [message],
  );
  /*
    Un archivo de la cola de envio se dibuja como ya enviado: con su ✓, sin ruedita ni reloj,
    mientras sale por debajo, y tambien si ya no trae fotoEstado (la cola lo solto y queda un render
    mas). Solo si falla del todo cambia (fotoFallida). La regla vive en marca-de-envio-de-la-burbuja.ts.
  */
  const marcaDeEnvio = marcaDeEnvioDeLaBurbuja({
    id: message.id,
    fotoEstado,
    outboundStatusLabel: message.outboundStatusLabel,
  });
  const isPendingMedia = marcaDeEnvio === "ruedita";
  const fotoFallida = fotoEstado === "fallida";
  const isDeleted = Boolean(message.deletedAt);
  const mediaPreviewLabel = getMediaPreviewLabel(message.type);
  /*
    Si el archivo ya se recupero, el aviso de que no se pudo bajar deja de ser cierto.

    En la base ya se borro al recuperarlo, pero la burbuja sigue teniendo el texto viejo hasta que
    la lista se vuelva a cargar: quedaba el audio sonando con un cartel abajo diciendo que no se
    habia podido descargar.
  */
  const contenidoVisible =
    archivoRecuperado && (message.content ?? "").includes("no se pudo descargar")
      ? null
      : message.content;
  const mediaCaption = contenidoVisible?.trim() || "";
  const shouldRenderMediaCaption = mediaCaption && mediaCaption !== mediaPreviewLabel;
  /*
    Este mensaje traia un archivo y se quedo sin el.

    El aviso lo escribe el webhook cuando la descarga falla, y se reconoce por el: no alcanza con
    mirar que no haya archivo -un mensaje de texto tampoco tiene- ni con el tipo, porque WhatsApp
    manda los audios perdidos como si fueran un documento.
  */
  const archivoQueNoBajo =
    !archivoRecuperado &&
    message.direction === "INBOUND" &&
    (message.content ?? "").includes("no se pudo descargar");

  const buscarElArchivo = async () => {
    setBuscandoElArchivo(true);
    try {
      const resultado = await recuperarArchivoPerdidoAction(message.id);
      if (resultado.ok && resultado.mediaUrl && resultado.tipo) {
        setArchivoRecuperado({ url: resultado.mediaUrl, tipo: resultado.tipo });
        toast.success("Archivo recuperado");
        return;
      }
      toast.error(resultado.error ?? "No se pudo recuperar el archivo");
    } catch {
      toast.error("No se pudo recuperar el archivo");
    } finally {
      setBuscandoElArchivo(false);
    }
  };

  const hasImagePreview = isImageMessage && imagePreviewUrl !== null;
  const imagePreviewExhausted = isImageMessage && imagePreviewUrls.length > 0 && !hasImagePreview;
  const [videoActivo, setVideoActivo] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  /*
    En la burbuja va la foto achicada (ver fotoParaLaBurbuja); el visor y Descargar, la original. Si
    la achicada no carga, se vuelve a la original de esa misma direccion antes de pasar a la siguiente.
  */
  const [achicadaFallo, setAchicadaFallo] = useState<string | null>(null);
  const fotoEnLaBurbuja = useMemo(() => {
    if (!imagePreviewUrl || achicadaFallo === imagePreviewUrl) return imagePreviewUrl;
    return fotoParaLaBurbuja(imagePreviewUrl, cajaDeLaFoto?.ancho);
  }, [achicadaFallo, imagePreviewUrl, cajaDeLaFoto]);

  const handleImageError = () => {
    if (imagePreviewUrl && fotoEnLaBurbuja !== imagePreviewUrl) {
      setAchicadaFallo(imagePreviewUrl);
      return;
    }
    setImagePreviewIndex((current) => {
      const nextIndex = current + 1;
      return nextIndex < imagePreviewUrls.length ? nextIndex : current;
    });
  };

  const openImageViewer = useCallback(() => {
    if (hasImagePreview) {
      setIsImageViewerOpen(true);
    }
  }, [hasImagePreview]);

  const closeImageViewer = useCallback(() => {
    setIsImageViewerOpen(false);
    // Si no, al volver a abrir la foto el menu aparece ya desplegado.
    setMenuDeImagenAbierto(false);
  }, []);

  useEffect(() => {
    if (!isImageViewerOpen) {
      return undefined;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsImageViewerOpen(false);
      }
    };

    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      document.body.style.overflow = originalOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isImageViewerOpen]);

  const callSummary = getCallMessageSummary(message);
  const CallIcon = callSummary?.icon ?? null;
  // La llamada cuyo detalle esta abierto (id del mensaje). Solo aplica a burbujas de llamada.
  const [llamadaAbierta, setLlamadaAbierta] = useState<string | null>(null);
  const replyPreview = useMemo(() => getMessageReplyPreview(message), [message]);
  const idWhatsApp = useMemo(() => idCrudoDelMensajeWhatsApp(message), [message]);
  const activity = isActivityMessage(message);

  /*
    Fotos, videos y stickers como en WhatsApp.

    La hora y los chulitos vivian en una columna aparte, a la DERECHA del contenido: aunque la hora
    se pintara encima de la foto, los chulitos quedaban en esa columna y dejaban una franja del color
    de la burbuja al lado de la imagen. Ahora el medio dibuja su propia hora:
    - Solo (sin texto): hora y chulitos juntos ENCIMA del archivo, abajo a la derecha, en blanco con
      sombra y sin cuadro. La burbuja deja un margen fino y parejo (3px) y mide lo que mide la foto.
    - Con texto: la hora va al lado del texto, debajo de la foto, como un mensaje de texto.
    - Eliminado, editado o con el envio fallido: igual que con texto, porque esas marcas y el motivo
      del fallo no caben encima de la foto.
    El tipo sigue el mismo orden que el render (llamada y anuncio van antes).
  */
  const tipoDeMedio: "foto" | "video" | "sticker" | null =
    callSummary || adPreview
      ? null
      : hasImagePreview
        ? "foto"
        : imagePreviewExhausted
          ? null
          : videoUrl
            ? "video"
            : stickerUrl
              ? "sticker"
              : null;
  const horaDentroDelMedio = tipoDeMedio !== null;
  // "Foto", "Video" o "Sticker" no son un texto real: es la etiqueta que se guarda sin caption.
  const textoDelMedio = horaDentroDelMedio && shouldRenderMediaCaption ? contenidoVisible : null;
  const envioFallido =
    outbound && (message.outboundStatusLabel === "FAILED" || message.outboundStatusLabel === "error");
  const showInlineMediaTimestamp =
    horaDentroDelMedio && !textoDelMedio && !isDeleted && !message.editedAt && !envioFallido;
  // El sticker va sin burbuja; con una cita arriba la necesita para enmarcarla.
  const stickerSinBurbuja = tipoDeMedio === "sticker" && showInlineMediaTimestamp && !replyPreview;

  // Acciones del mensaje: menu de hover en escritorio, hoja al mantener apretado en el celular.
  const [isTouchMenuOpen, setIsTouchMenuOpen] = useState(false);
  // Una foto en envio o fallida no tiene acciones: su direccion local no sirve fuera de aca.
  const tieneAcciones = !isDeleted && !callSummary && !fotoEstado;
  /*
    Mantener apretado SELECCIONA, como en WhatsApp.

    Antes abria una hoja desde abajo con la lista de acciones. Ahora la burbuja se marca, los
    accesos rapidos aparecen ARRIBA -donde no tapan la conversacion- y los emoticones flotan
    sobre el mensaje.

    La hoja queda de respaldo para una pantalla que no ofrezca seleccion: antes que no pase nada,
    que abra lo de antes.
  */
  const abrirMenuTactil = useCallback(() => {
    navigator.vibrate?.(15);
    if (onSeleccionar) {
      onSeleccionar(message);
      return;
    }
    setIsTouchMenuOpen(true);
  }, [message, onSeleccionar]);
  const longPress = useLongPress(abrirMenuTactil, tieneAcciones);
  // Deslizar a la derecha abre la misma respuesta citada del menu. Con la seleccion abierta no.
  const responderDeslizando = useCallback(() => onReply?.(message), [message, onReply]);
  const swipe = useSwipeToReply(responderDeslizando, Boolean(onReply) && tieneAcciones && !haySeleccion);
  // Un solo juego de eventos para la burbuja: primero el deslizar, luego el mantener apretado.
  const gestosDeLaBurbuja = {
    ...longPress,
    onPointerDown: (evento: React.PointerEvent) => {
      swipe.handlers.onPointerDown(evento);
      longPress.onPointerDown(evento);
    },
    onPointerMove: (evento: React.PointerEvent) => {
      swipe.handlers.onPointerMove(evento);
      if (swipe.esHorizontal()) {
        longPress.onPointerCancel();
        return;
      }
      longPress.onPointerMove(evento);
    },
    onPointerUp: () => {
      swipe.handlers.onPointerUp();
      longPress.onPointerUp();
    },
    onPointerCancel: () => {
      swipe.handlers.onPointerCancel();
      longPress.onPointerCancel();
    },
    onClickCapture: (evento: React.MouseEvent) => {
      swipe.handlers.onClickCapture(evento);
      longPress.onClickCapture(evento);
    },
  };

  /*
    La hora del mensaje, que en las notas de voz cambia de lugar.

    En una nota de voz la esquina de abajo a la derecha la ocupa la foto de quien habla, y la hora
    ahi al lado se veia apretada contra el avatar. Alex pidio moverla al renglon de abajo a la
    izquierda, pegada a la duracion: "0:06 - 9:11 a. m.", y que debajo del avatar no quede nada.

    Por eso sale de aca y se le entrega a la tarjeta del audio, que la dibuja al lado de la
    duracion. En todo lo demas se queda donde estaba, a la derecha.
  */
  const horaEnElAudio = Boolean(audioUrl);
  const filaDeLaHora = (
    <div
      className={`flex shrink-0 items-center gap-1 text-[10px] ${horaEnElAudio ? "" : "ml-auto justify-end"} ${
              outbound ? "text-[var(--chat-out-text-soft)]" : "text-muted-foreground"
            }`}
          >
            {isDeleted ? (
              <Badge className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[9px] font-normal tracking-[0.08em] shadow-none ${
                outbound ? "bg-[var(--chat-out-overlay)] text-[var(--chat-out-text-soft)]" : "bg-rose-50 text-rose-600"
              }`}>
                <Trash2 className="h-2.5 w-2.5" />
                Eliminado
              </Badge>
            ) : null}
            {message.editedAt ? (
              <Badge className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[9px] font-normal tracking-[0.08em] shadow-none ${
                outbound ? "bg-[var(--chat-out-overlay)] text-[var(--chat-out-text-soft)]" : "bg-muted text-muted-foreground"
              }`}>
                <Pencil className="h-2.5 w-2.5" />
                Editado
              </Badge>
            ) : null}
            {!showInlineMediaTimestamp ? (
              message.authorType === "bot" ? (
                <Bot className="h-3 w-3" />
              ) : (
                <UserRound className="h-3 w-3" />
              )
            ) : null}
            {!showInlineMediaTimestamp ? <span>{formatChatTime(message.createdAt)}</span> : null}
            {isPendingMedia ? (
              <LoaderCircle className="ml-0.5 h-3 w-3 shrink-0 animate-spin" aria-label="Enviando" />
            ) : null}
            {outbound && marcaDeEnvio === "enviado" ? (
              // En la cola de envio se ve como ya enviado (fotos-en-envio.ts): sin ruedita ni reloj.
              <Check className="ml-1 h-3 w-3 shrink-0" aria-label="Enviado" />
            ) : null}
            {outbound && marcaDeEnvio === "reloj" ? (
              // Burbuja optimista: reloj tenue del mismo ancho que el ✓ que trae la real, como
              // WhatsApp. Sin esto la hora se corria al llegar el mensaje guardado.
              <Clock3 className="ml-1 h-3 w-3 shrink-0 opacity-60" aria-label="Enviando" />
            ) : null}
            {outbound && message.outboundStatusLabel ? (
              // Acuses tipo WhatsApp. La API oficial sí avisa cuando el cliente RECIBIÓ y cuando
              // ABRIÓ el mensaje; antes se imprimía el estado crudo ("DELIVERED", "READ") como
              // texto. El doble check azul es el que dice "lo leyó".
              message.outboundStatusLabel === "READ" ? (
                <CheckCheck className="ml-1 h-3 w-3 shrink-0 text-sky-500" aria-label="Leído" />
              ) : message.outboundStatusLabel === "DELIVERED" ? (
                <CheckCheck className="ml-1 h-3 w-3 shrink-0" aria-label="Entregado" />
              ) : message.outboundStatusLabel === "SENT" ? (
                <Check className="ml-1 h-3 w-3 shrink-0" aria-label="Enviado" />
              ) : message.outboundStatusLabel === "FAILED" ? (
                // Antes era solo un triangulito, sin texto: la asesora veia que "algo paso" y
                // tenia que mandar el archivo a mano sin saber por que. Ahora se dice, y el
                // motivo exacto de WhatsApp queda en el tooltip.
                <span
                  // El ambar oscuro se pierde sobre la burbuja verde profunda del tema noche.
                  className="ml-1 inline-flex items-center gap-1 font-medium text-amber-700 dark:text-amber-300"
                  title={message.errorDetail?.trim() || "WhatsApp rechazó el mensaje."}
                >
                  <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                  No se envió
                </span>
              ) : message.outboundStatusLabel === "entregado" ? (
                <CheckCheck className="ml-1 h-3 w-3 shrink-0" aria-hidden="true" />
              ) : message.outboundStatusLabel === "error" ? (
                /*
                  Texto que no salio (10-10-2026): queda a la vista con el motivo (en el celular el
                  title= no se ve), Reintentar y Copiar. El texto nunca se pierde.
                */
                <span className="ml-1 inline-flex flex-wrap items-center gap-1 font-medium text-amber-700 dark:text-amber-300">
                  <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                  No se envió
                  {onRetry ? (
                    <button
                      type="button"
                      onClick={() => onRetry(message)}
                      className="ml-0.5 inline-flex min-h-7 cursor-pointer items-center gap-1 rounded-full bg-amber-600/15 px-2.5 py-1 font-semibold text-amber-800 transition hover:bg-amber-600/25 dark:bg-amber-300/20 dark:text-amber-200 dark:hover:bg-amber-300/30"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Reintentar
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() =>
                      // Sin la firma: lo que la asesora escribio, para pegarlo donde quiera.
                      copyMessageText({
                        ...message,
                        content:
                          (message as SharedInboxMessageItem & { matchContent?: string }).matchContent ?? message.content,
                      })
                    }
                    className="inline-flex min-h-7 cursor-pointer items-center gap-1 rounded-full bg-amber-600/10 px-2.5 py-1 font-semibold text-amber-800 transition hover:bg-amber-600/20 dark:bg-amber-300/15 dark:text-amber-200 dark:hover:bg-amber-300/25"
                  >
                    <Copy className="h-3 w-3" />
                    Copiar
                  </button>
                  {message.errorDetail?.trim() ? (
                    <span className="basis-full text-[11px] font-normal">{message.errorDetail.trim()}</span>
                  ) : null}
                </span>
              ) : /^[A-Z_]+$/.test(message.outboundStatusLabel) ? (
                // Un estado crudo de la base ("RECEIVED" en las llamadas, "QUEUED"...) no le dice nada
                // a la asesora: se imprimia tal cual al lado de la hora.
                null
              ) : (
                <span className="ml-1">{message.outboundStatusLabel}</span>
              )
            ) : null}
    </div>
  );

  /*
    La hora encima de una foto, un video o un sticker: texto blanco con sombra, sin cuadro, y los
    chulitos pegados a la hora. El filtro da sombra a los iconos (text-shadow no llega a un SVG).
  */
  const sombraDelIcono = "drop-shadow-[0_1px_1px_rgba(0,0,0,0.6)]";
  const horaSobreElMedio = (
    <span className="inline-flex items-center gap-1 text-[11px] leading-none text-white [text-shadow:0_1px_2px_rgba(0,0,0,0.7)]">
      {message.authorType === "bot" ? <Bot className={`h-3 w-3 shrink-0 ${sombraDelIcono}`} aria-label="Bot" /> : null}
      {formatChatTime(message.createdAt)}
      {!outbound || marcaDeEnvio === "fallida" ? null : marcaDeEnvio === "enviado" ? (
        <Check className={`h-3.5 w-3.5 shrink-0 ${sombraDelIcono}`} aria-label="Enviado" />
      ) : marcaDeEnvio === "ruedita" || marcaDeEnvio === "reloj" ? (
        <Clock3 className={`h-3 w-3 shrink-0 ${sombraDelIcono}`} aria-label="Enviando" />
      ) : message.outboundStatusLabel === "READ" ? (
        <CheckCheck className={`h-3.5 w-3.5 shrink-0 text-sky-300 ${sombraDelIcono}`} aria-label="Leído" />
      ) : message.outboundStatusLabel === "DELIVERED" || message.outboundStatusLabel === "entregado" ? (
        <CheckCheck className={`h-3.5 w-3.5 shrink-0 ${sombraDelIcono}`} aria-label="Entregado" />
      ) : message.outboundStatusLabel === "SENT" ? (
        <Check className={`h-3.5 w-3.5 shrink-0 ${sombraDelIcono}`} aria-label="Enviado" />
      ) : null}
    </span>
  );
  // Con texto (o con una marca que no cabe encima): texto y hora en el mismo flujo que un mensaje
  // de texto, dentro del ancho del medio. El px-1 suma con el margen de 3px de la burbuja.
  const pieDelMedio =
    horaDentroDelMedio && !showInlineMediaTimestamp ? (
      <div className="flex flex-wrap items-end gap-x-2 px-1 pb-0.5">
        {textoDelMedio ? <div className="min-w-0">{renderMessageText(textoDelMedio)}</div> : null}
        {filaDeLaHora}
      </div>
    ) : null;

  return (
    <div
      /*
        content-visibility (05-11-2026, "el chat se pega al bajar"): el navegador no dibuja los
        mensajes que estan fuera de la pantalla, solo les guarda el lugar (contain-intrinsic-size;
        "auto" recuerda el alto real una vez dibujado). Es el equivalente a virtualizar el hilo sin
        otra libreria: en un chat de 200+ mensajes el scroll solo pinta lo que se ve.

        - Solo donde el navegador corrige la posicion al cambiar el alto de lo de arriba
          (overflow-anchor). Safari no lo hace y ahi el hilo brincaria al subir: se queda como antes.
        - overflow-clip-margin: con content-visibility todo lo que sale de la caja se corta; asi no
          se corta la reaccion del cliente, que cuelga debajo de la burbuja, ni la sombra.
      */
      className="space-y-2.5 md:space-y-3 supports-[overflow-anchor:auto]:[content-visibility:auto] supports-[overflow-anchor:auto]:[contain-intrinsic-size:auto_80px] supports-[overflow-anchor:auto]:[overflow-clip-margin:16px]"
      // La fecha flotante (ChatFloatingDateBadge) lee de aca el dia del mensaje que queda arriba.
      // `new Date` por si algun cache lo dejo como texto: aca un error tumbaria el chat entero.
      data-chat-ts={new Date(message.createdAt).getTime()}
    >
      {showDateDivider ? (
        <div className="flex justify-center">
          {/*
            Texto en `text-foreground` y no en `text-muted-foreground`: la pastilla flota sobre el
            fondo estampado del chat, y en tema oscuro un gris medio sobre gris oscuro no se leia.
            Es la unica referencia de "que dia es esto" en toda la conversacion.
          */}
          <span className="rounded-full border border-border bg-muted px-3 py-1 text-[11px] font-medium text-foreground shadow-sm">
            {formatDateDivider(message.createdAt)}
          </span>
        </div>
      ) : null}

      {activity ? (
        // Badge de actividad (asignación, resuelto/reabierto, etiqueta, etapa). Tooltip con fecha.
        <div className="flex justify-center">
          <TooltipProvider delayDuration={150}>
            <Tooltip>
              <TooltipTrigger
                type="button"
                className="cursor-default rounded-full border border-border bg-muted px-3 py-1 text-[11px] font-medium text-foreground shadow-sm"
              >
                {/* Las notas viejas quedaron guardadas con "la conversación": dentro del chat sobra. */}
                {message.content?.replace(/ la conversación\b/g, "")}
              </TooltipTrigger>
              <TooltipContent side="top">{formatActivityDate(message.createdAt)}</TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </div>
      ) : (
      <>
      {mostrarReacciones ? (
        <div className={`flex ${outbound ? "justify-end" : "justify-start"}`}>
          <div className="rounded-full border border-border bg-popover px-1 shadow-lg">
            <FilaDeReacciones message={message} />
          </div>
        </div>
      ) : null}

      <div
        data-wa-id={idWhatsApp ?? undefined}
        // El id del mensaje en la base: el buscador ("Mensajes") abre el chat y salta hasta aca.
        data-message-id={message.id}
        className={`flex overflow-x-clip ${outbound ? "justify-end" : "justify-start"} ${
          seleccionado ? "-mx-2 rounded-md bg-[var(--primary)]/12 px-2 py-0.5" : ""
        } ${
          // Recien enviada (optimista): entra desde abajo con un fundido corto (globals.css). La
          // real que la reemplaza ya no se anima, y los mensajes viejos tampoco.
          outbound && message.id.startsWith("optimistic") ? "burbuja-enviada" : ""
        }`}
        onClick={(evento) => {
          /*
            Con la seleccion abierta, un toque suma o saca. Sin seleccion, el toque sigue siendo
            para lo de siempre: abrir una foto, reproducir un audio, seguir un enlace.
          */
          if (!haySeleccion || !onSeleccionar) {
            return;
          }
          evento.preventDefault();
          evento.stopPropagation();
          onSeleccionar(message);
        }}
        onContextMenu={(evento) => {
          /*
            En computadora se entra a la seleccion con el boton derecho.

            Mantener apretado es un gesto de dedo: con mouse no existe. Sin esto, en el escritorio
            no habria forma de marcar un mensaje. En el celular el menu del navegador ya viene
            frenado mas adentro, asi que esto no le pisa nada.
          */
          if (!onSeleccionar) {
            return;
          }
          evento.preventDefault();
          onSeleccionar(message);
        }}
      >
        <div
          {...gestosDeLaBurbuja}
          style={{
            transform: swipe.offset > 0 ? `translateX(${swipe.offset}px)` : undefined,
            transition: swipe.arrastrando ? "none" : "transform 150ms ease-out",
          }}
          className={`group/bubble relative touch-pan-y max-w-[88%] rounded-[8px] text-[14px] leading-5 [-webkit-touch-callout:none] md:max-w-[72%] [@media(pointer:coarse)]:select-none ${
            stickerSinBurbuja ? "p-0" : horaDentroDelMedio ? "p-[3px]" : "px-[7px] py-[6px]"
          } ${
            stickerSinBurbuja
              ? "bg-transparent text-foreground"
              : outbound
                ? "rounded-tr-[3px] bg-[var(--chat-out-bubble)] text-[var(--chat-out-text)] shadow-[0_1px_1px_rgba(15,23,42,0.14)]"
                : "rounded-tl-[3px] border border-border bg-card text-card-foreground shadow-[0_1px_1px_rgba(15,23,42,0.14)]"
          } ${isTouchMenuOpen ? "ring-2 ring-[var(--primary)]/40" : ""}`}
        >
          {swipe.offset > 0 ? (
            <span
              aria-hidden
              className={`pointer-events-none absolute right-full top-1/2 mr-2 flex size-7 -translate-y-1/2 items-center justify-center rounded-full transition-colors ${
                swipe.listo ? "bg-[var(--primary)]/20 text-[var(--primary)]" : "bg-muted text-muted-foreground"
              }`}
              style={{ opacity: Math.min(1, swipe.offset / 40), transform: `translateY(-50%) scale(${swipe.listo ? 1 : 0.7 + swipe.offset / 200})` }}
            >
              <Reply className="size-4" />
            </span>
          ) : null}
          {tieneAcciones ? (
            <>
              <MessageActionsMenu
                message={message}
                outbound={outbound}
                onReply={onReply}
                onForward={onForward}
                onEdit={onEdit}
                onDelete={onDelete}
                onPin={onPin}
                onUnpin={onUnpin}
                pinnedMessageId={pinnedMessageId}
                audioUrl={audioUrl}
              />
              <MessageTouchActionsSheet
                message={message}
                open={isTouchMenuOpen}
                onOpenChange={setIsTouchMenuOpen}
                onReply={onReply}
                onForward={onForward}
                onEdit={onEdit}
                onDelete={onDelete}
                onPin={onPin}
                onUnpin={onUnpin}
                pinnedMessageId={pinnedMessageId}
              />
            </>
          ) : null}
          {callSummary ? (
            <DetalleDeLlamadaDialog messageId={llamadaAbierta} alCerrar={() => setLlamadaAbierta(null)} />
          ) : null}
          {replyPreview ? (
            <button
              type="button"
              onClick={(evento) => {
                // Con la seleccion abierta el toque es para marcar el mensaje, no para saltar.
                if (haySeleccion) {
                  return;
                }
                evento.stopPropagation();
                irAlMensajeCitado(replyPreview.quotedId);
              }}
              className={`mb-1 block w-full cursor-pointer rounded-md border-l-2 px-2 py-1 text-left text-[11px] transition hover:brightness-95 ${
                outbound ? "border-[var(--chat-out-quote-border)] bg-[var(--chat-out-overlay)]" : "border-[var(--primary)] bg-muted"
              }`}
            >
              {replyPreview.author ? (
                <p className={`font-semibold ${outbound ? "text-[var(--chat-out-accent)]" : "text-[var(--primary)]"}`}>
                  {replyPreview.author}
                </p>
              ) : null}
              <p className={`truncate ${outbound ? "text-[var(--chat-out-text-soft)]" : "text-muted-foreground"}`}>
                {replyPreview.text}
              </p>
            </button>
          ) : null}
          {/* Contenido + hora en flujo tipo WhatsApp: en mensajes cortos la hora
              queda a la derecha en la MISMA linea; en los largos baja al pie. */}
          <div
            className={
              apilarLaHora
                ? "flex flex-col"
                : "flex flex-wrap items-end gap-x-2"
            }
          >
          <div className="min-w-0">
          {callSummary ? (
            /*
              Corta y en un renglon: el resumen de una llamada registrada a mano podia ser un parrafo,
              y en una sola linea sin corte desbordaba el chat hacia la derecha (Alex, 15-sep-2026). El
              detalle -como quedo, proximo contacto, grabacion y texto- se abre al tocarla.
            */
            <button
              type="button"
              onClick={(evento) => {
                if (haySeleccion) return;
                evento.stopPropagation();
                setLlamadaAbierta(message.id);
              }}
              className={`flex w-full max-w-[280px] items-center gap-2 rounded-xl px-3 py-2 text-left text-[12px] transition ${
                outbound
                  ? "bg-[var(--chat-out-overlay)] text-[var(--chat-out-text)] hover:bg-[var(--chat-out-overlay-strong)]"
                  : "bg-muted text-foreground hover:bg-muted/80"
              }`}
            >
              {CallIcon ? (
                <CallIcon className={`h-4 w-4 shrink-0 ${outbound ? "text-[var(--chat-out-text-soft)]" : "text-[var(--primary)]"}`} />
              ) : null}
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">Llamada {callSummary.directionLabel}</span>
                {callSummary.statusText ? (
                  <span
                    className={`block truncate ${outbound ? "text-[var(--chat-out-text-faint)]" : "text-muted-foreground"}`}
                  >
                    {callSummary.statusText.replace(/^·\s*/, "")}
                  </span>
                ) : null}
              </span>
              <span className={`shrink-0 text-[11px] font-medium ${outbound ? "text-[var(--chat-out-text-soft)]" : "text-[var(--primary)]"}`}>
                Ver detalle
              </span>
            </button>
          ) : adPreview ? (
            <div className="space-y-3">
              {adPreview.sourceUrl ? (
                <a
                  href={adPreview.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  title={adPreview.sourceUrl}
                  className={`group flex w-full max-w-[280px] items-center gap-3 overflow-hidden rounded-2xl border px-2.5 py-2 text-left transition ${
                    outbound
                      ? "border-[var(--chat-out-border)] bg-[var(--chat-out-overlay)] hover:bg-[var(--chat-out-overlay-strong)]"
                      : "border-border bg-muted hover:bg-muted/80"
                  }`}
                >
                  <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-xl border border-black/5 bg-card">
                    {adPreview.thumbnailUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={isMediaSourceUrl(adPreview.thumbnailUrl) ? toProxiedMediaUrl(adPreview.thumbnailUrl) : ""}
                        alt={adPreview.title}
                        loading="lazy"
                        decoding="async"
                        width={44}
                        height={44}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-muted">
                        {adPreview.sourceApp === "facebook" ? (
                          <Facebook className="h-4 w-4 text-blue-600" />
                        ) : (
                          <MessageCircle className="h-4 w-4 text-emerald-600" />
                        )}
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-1.5">
                      {adPreview.sourceApp === "facebook" ? (
                        <Facebook className={`h-3.5 w-3.5 ${outbound ? "text-[var(--chat-out-text-soft)]" : "text-blue-600"}`} />
                      ) : (
                        <MessageCircle className={`h-3.5 w-3.5 ${outbound ? "text-[var(--chat-out-text-soft)]" : "text-emerald-600"}`} />
                      )}
                      <span className={`text-[11px] font-medium ${outbound ? "text-[var(--chat-out-text-faint)]" : "text-muted-foreground"}`}>
                        {adPreview.sourceApp === "facebook" ? "Anuncio de Facebook" : "Referencia de anuncio"}
                      </span>
                    </div>
                    <p className={`truncate text-[13px] font-semibold leading-5 ${outbound ? "text-[var(--chat-out-text)]" : "text-foreground"}`}>
                      {adPreview.title}
                    </p>
                    <p className={`text-[11px] font-medium ${outbound ? "text-[var(--chat-out-text-soft)]" : "text-muted-foreground"}`}>
                      Ver detalles
                    </p>
                  </div>
                </a>
              ) : (
                <div
                  className={`flex w-full max-w-[280px] items-center gap-3 overflow-hidden rounded-2xl border px-2.5 py-2 ${
                    outbound
                      ? "border-[var(--chat-out-border)] bg-[var(--chat-out-overlay)]"
                      : "border-border bg-muted"
                  }`}
                >
                  <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-xl border border-black/5 bg-card">
                    {adPreview.thumbnailUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={isMediaSourceUrl(adPreview.thumbnailUrl) ? toProxiedMediaUrl(adPreview.thumbnailUrl) : ""}
                        alt={adPreview.title}
                        loading="lazy"
                        decoding="async"
                        width={44}
                        height={44}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-muted">
                        {adPreview.sourceApp === "facebook" ? (
                          <Facebook className="h-4 w-4 text-blue-600" />
                        ) : (
                          <MessageCircle className="h-4 w-4 text-emerald-600" />
                        )}
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-1.5">
                      {adPreview.sourceApp === "facebook" ? (
                        <Facebook className={`h-3.5 w-3.5 ${outbound ? "text-[var(--chat-out-text-soft)]" : "text-blue-600"}`} />
                      ) : (
                        <MessageCircle className={`h-3.5 w-3.5 ${outbound ? "text-[var(--chat-out-text-soft)]" : "text-emerald-600"}`} />
                      )}
                      <span className={`text-[11px] font-medium ${outbound ? "text-[var(--chat-out-text-faint)]" : "text-muted-foreground"}`}>
                        {adPreview.sourceApp === "facebook" ? "Anuncio de Facebook" : "Referencia de anuncio"}
                      </span>
                    </div>
                    <p className={`truncate text-[13px] font-semibold leading-5 ${outbound ? "text-[var(--chat-out-text)]" : "text-foreground"}`}>
                      {adPreview.title}
                    </p>
                    <p className={`text-[11px] font-medium ${outbound ? "text-[var(--chat-out-text-soft)]" : "text-muted-foreground"}`}>
                      Ver detalles
                    </p>
                  </div>
                </div>
              )}
              {renderMessageText(contenidoVisible)}
            </div>
          ) : hasImagePreview ? (
            /*
              El ancho y la proporcion se fijan aca, no los decide la foto al cargar: antes la burbuja
              tomaba el ancho de la foto y crecia en ancho y en alto, y el hilo saltaba. En el
              celular la caja se encoge (max-w-full) sin perder la proporcion.
            */
            <div className="max-w-full space-y-1" style={{ width: (cajaDeLaFoto ?? FOTO_SIN_TAMANO).ancho }}>
              <div className="relative">
                <button
                  type="button"
                  onClick={openImageViewer}
                  className="group relative block w-full cursor-zoom-in overflow-hidden rounded-[6px] bg-muted"
                  style={{
                    aspectRatio: `${(cajaDeLaFoto ?? FOTO_SIN_TAMANO).ancho} / ${(cajaDeLaFoto ?? FOTO_SIN_TAMANO).alto}`,
                  }}
                  aria-label="Abrir imagen en pantalla completa"
                >
                  {/* La borrosa, debajo, hasta que la nitida termina de cargar. */}
                  {borrosaDeLaFoto && !fotoNitidaLista ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={borrosaDeLaFoto}
                      alt=""
                      aria-hidden="true"
                      decoding="async"
                      className="absolute inset-0 h-full w-full scale-110 object-cover blur-md"
                    />
                  ) : null}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    ref={refDeLaFoto}
                    src={fotoEnLaBurbuja ?? imagePreviewUrl}
                    alt={message.content?.trim() || "Imagen del chat"}
                    loading="lazy"
                    decoding="async"
                    onLoad={alCargarLaFoto}
                    onError={handleImageError}
                    /*
                      Siempre visible (iPhone, 11-11-2026: una foto se quedo borrosa). Una foto que
                      no ha cargado no pinta nada, asi que deja ver la borrosa de abajo; cuando carga,
                      la tapa. Antes se escondia con opacidad hasta el onLoad, y si el navegador no lo
                      avisaba, la foto no aparecia nunca.
                    */
                    className="relative block h-full w-full rounded-[6px] object-cover transition duration-200 group-hover:scale-[1.01]"
                  />
                  <span className="pointer-events-none absolute inset-0 rounded-[6px] ring-1 ring-inset ring-black/5 transition group-hover:bg-black/5" />
                </button>
                {fotoFallida ? (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-[6px] bg-black/35">
                    <span className="inline-flex size-9 items-center justify-center rounded-full bg-black/55 text-white">
                      <AlertTriangle className="size-5" aria-hidden="true" />
                    </span>
                  </div>
                ) : null}
                {showInlineMediaTimestamp ? (
                  <div className="pointer-events-none absolute bottom-1.5 right-2">{horaSobreElMedio}</div>
                ) : null}
              </div>
              {fotoFallida ? (
                // Como el texto que no salio: el motivo real a la vista, Reintentar y Descartar.
                <AvisoDeEnvioFallido
                  id={message.id}
                  motivo={fotoMotivo}
                  onReintentar={onReintentarFoto}
                  onDescartar={onDescartarFoto}
                />
              ) : null}
              {pieDelMedio}
              {portalTarget && isImageViewerOpen && hasImagePreview
                ? createPortal(
                    <div
                      className="fixed inset-0 z-[200] flex items-center justify-center bg-black/90 px-3 py-3 backdrop-blur-sm"
                      role="dialog"
                      aria-modal="true"
                      aria-label="Vista previa de imagen"
                      onClick={closeImageViewer}
                    >
                      <div
                        className="relative flex h-full w-full items-center justify-center"
                        onClick={(event) => event.stopPropagation()}
                      >
                        {/*
                          Arriba: cerrar y los tres puntos. Abajo a la derecha: responder.

                          Se separan a proposito. Cerrar y "que hago con esta foto" son cosas de la
                          ventana y viven en su borde de arriba; responder es lo que uno hace
                          DESPUES de mirarla, y el pulgar ya esta abajo a la derecha.
                        */}
                        <div className="absolute right-2 top-2 z-10 flex items-center gap-1.5">
                          <div className="relative">
                            <button
                              type="button"
                              onClick={() => setMenuDeImagenAbierto((abierto) => !abierto)}
                              className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white transition hover:bg-white/20"
                              aria-label="Opciones de la imagen"
                              aria-expanded={menuDeImagenAbierto}
                            >
                              <MoreVertical className="h-5 w-5" />
                            </button>
                            {menuDeImagenAbierto ? (
                              <div className="absolute right-0 top-12 w-52 overflow-hidden rounded-xl border border-border bg-popover py-1 shadow-lg">
                                <a
                                  href={imagePreviewUrl}
                                  download
                                  target="_blank"
                                  rel="noreferrer"
                                  onClick={() => setMenuDeImagenAbierto(false)}
                                  className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-sm text-foreground transition hover:bg-muted"
                                >
                                  <Download className="size-4 shrink-0 text-muted-foreground" />
                                  Descargar
                                </a>
                                {onForward ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setMenuDeImagenAbierto(false);
                                      closeImageViewer();
                                      onForward(message);
                                    }}
                                    className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-sm text-foreground transition hover:bg-muted"
                                  >
                                    <Forward className="size-4 shrink-0 text-muted-foreground" />
                                    Reenviar a otro contacto
                                  </button>
                                ) : null}
                              </div>
                            ) : null}
                          </div>
                          <button
                            type="button"
                            onClick={closeImageViewer}
                            className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white transition hover:bg-white/20"
                            aria-label="Cerrar imagen"
                          >
                            <X className="h-5 w-5" />
                          </button>
                        </div>

                        {onReply ? (
                          <button
                            type="button"
                            onClick={() => {
                              closeImageViewer();
                              onReply(message);
                            }}
                            className="absolute bottom-4 right-4 z-10 inline-flex items-center gap-2 rounded-full bg-white/15 px-4 py-2.5 text-sm font-medium text-white backdrop-blur-sm transition hover:bg-white/25"
                          >
                            <Reply className="size-4" />
                            Responder
                          </button>
                        ) : null}
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={imagePreviewUrl}
                          alt={message.content?.trim() || "Imagen del chat"}
                          className="max-h-[calc(100dvh-1.5rem)] max-w-[calc(100dvw-1.5rem)] select-none object-contain shadow-[0_24px_80px_-24px_rgba(0,0,0,0.65)]"
                          draggable={false}
                        />
                      </div>
                    </div>,
                    portalTarget,
                  )
                : null}
            </div>
          ) : imagePreviewExhausted ? (
            // La misma caja que le tocaba a la foto: si falla, el hilo no cambia de alto.
            <div className="max-w-full space-y-2" style={{ width: (cajaDeLaFoto ?? FOTO_SIN_TAMANO).ancho }}>
              <div
                className={`flex w-full items-center justify-center rounded-xl border border-dashed ${
                  outbound ? "border-[var(--chat-out-border)] bg-[var(--chat-out-overlay)] text-[var(--chat-out-text-soft)]" : "border-border bg-muted text-muted-foreground"
                }`}
                style={{
                  aspectRatio: `${(cajaDeLaFoto ?? FOTO_SIN_TAMANO).ancho} / ${(cajaDeLaFoto ?? FOTO_SIN_TAMANO).alto}`,
                }}
              >
                <span className="text-sm font-medium">Imagen no disponible</span>
              </div>
              {renderMessageText(contenidoVisible)}
            </div>
          ) : videoUrl ? (
            // El ancho del bloque es el del video: un texto largo no ensancha la burbuja.
            <div className="max-w-full space-y-1" style={{ width: cajaDelVideo?.ancho ?? 260 }}>
              <div className="relative max-w-full overflow-hidden rounded-[6px]">
                {/*
                  preload="none": el video no se baja hasta que la asesora le da play (antes cada
                  video del hilo pedia sus datos al abrir el chat). Tamano fijo: con preload="none"
                  el navegador no sabe cuanto mide, y asi el hilo no salta al cargarlo. Con el tamaño
                  que manda WhatsApp la caja toma su proporcion; sin el, la caja de siempre.
                  La miniatura que viene en el mensaje es el poster: se ve sin bajar el video.

                  Como WhatsApp, antes de reproducirlo se ve un play al centro y la hora abajo a la
                  derecha; los controles del navegador aparecen al darle play (si estuvieran desde
                  el principio, su barra de abajo quedaria debajo de la hora).
                */}
                <video
                  ref={videoRef}
                  src={videoUrl}
                  controls={videoActivo}
                  preload="none"
                  poster={posterDelVideo ?? undefined}
                  className={`block max-w-full rounded-[6px] bg-black object-contain ${cajaDelVideo ? "h-auto" : "h-[240px] w-[260px]"}`}
                  style={
                    cajaDelVideo
                      ? { width: cajaDelVideo.ancho, aspectRatio: `${cajaDelVideo.ancho} / ${cajaDelVideo.alto}` }
                      : undefined
                  }
                />
                {!videoActivo ? (
                  <button
                    type="button"
                    onClick={() => {
                      // Con la seleccion abierta el toque es para marcar el mensaje.
                      if (haySeleccion) return;
                      setVideoActivo(true);
                      void videoRef.current?.play().catch(() => {});
                    }}
                    className="absolute inset-0 flex cursor-pointer items-center justify-center"
                    aria-label="Reproducir video"
                  >
                    <span className="inline-flex size-12 items-center justify-center rounded-full bg-black/45 text-white">
                      <Play className="size-6 translate-x-px fill-current" aria-hidden="true" />
                    </span>
                  </button>
                ) : null}
                {/* Ya reproduciendo, la barra del navegador ocupa el borde de abajo: la hora sube. */}
                {showInlineMediaTimestamp ? (
                  <div className={`pointer-events-none absolute right-2 ${videoActivo ? "top-1.5" : "bottom-1.5"}`}>
                    {horaSobreElMedio}
                  </div>
                ) : null}
              </div>
              {pieDelMedio}
            </div>
          ) : stickerUrl ? (
            <div className="space-y-1">
              {/*
                Caja cuadrada fija (los stickers de WhatsApp son de 512x512): no crece al cargar.
                Sin borde ni fondo: el sticker va suelto sobre el chat, como en WhatsApp, y la hora
                encima, abajo a la derecha.
              */}
              <div className="relative flex aspect-square w-[220px] max-w-full items-center justify-center overflow-hidden">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={stickerUrl}
                  alt={message.content?.trim() || "Sticker"}
                  loading="lazy"
                  decoding="async"
                  className="h-full w-full object-contain"
                />
                {showInlineMediaTimestamp ? (
                  <div className="pointer-events-none absolute bottom-1 right-1.5">{horaSobreElMedio}</div>
                ) : null}
              </div>
              {pieDelMedio}
            </div>
          ) : audioUrl ? (
            <AudioMessageCard
              message={message}
              mediaUrl={audioUrl}
              outbound={outbound}
              avatarUrl={avatarUrl}
              contactLabel={contactLabel}
              hora={filaDeLaHora}
            >
              {renderMessageText(contenidoVisible)}
            </AudioMessageCard>
          ) : documentUrl ? (
            <div className="space-y-2">
              {/*
                Un PDF se mira aca; los demas archivos siguen abriendose como siempre.

                Es la diferencia entre "lo puedo leer" y "lo tengo que bajar": casi todo lo que
                mandan es un curriculum en PDF, y un Excel o un Word el navegador no los sabe
                mostrar igual, asi que ahi abrir aparte sigue siendo lo correcto.

                Sigue siendo un enlace -no un boton- para no perder lo que uno espera de uno: el
                clic del medio y "abrir en otra pestaña" siguen funcionando.
              */}
              {esPdf ? (
                <TarjetaDePdf
                  url={documentUrl}
                  nombre={documentMeta?.fileName ?? "Documento"}
                  etiquetaDeTamano={documentMeta?.sizeLabel ?? null}
                  outbound={outbound}
                  pegadaArriba={!replyPreview}
                />
              ) : (
              <a
                href={documentUrl}
                target="_blank"
                rel="noreferrer"
                title={documentMeta?.fileName ?? "Abrir documento"}
                className={`flex max-w-[min(230px,68vw)] items-center gap-2 rounded-xl p-1.5 pr-3 transition ${
                  outbound ? "bg-[var(--chat-out-overlay)] hover:bg-[var(--chat-out-overlay-strong)]" : "bg-background hover:bg-muted"
                }`}
              >
                {(() => {
                  const { Icon, color } = getDocumentIcon(documentMeta?.typeLabel ?? "ARCHIVO");
                  return <Icon className="size-8 shrink-0" style={{ color }} />;
                })()}
                <span className="flex min-w-0 flex-col">
                  <span className={`truncate text-[13px] font-normal leading-tight ${outbound ? "text-[var(--chat-out-text)]" : "text-foreground"}`}>
                    {documentMeta?.fileName ?? "Documento"}
                  </span>
                  <span className={`truncate text-[11px] leading-tight ${outbound ? "text-[var(--chat-out-text-faint)]" : "text-muted-foreground"}`}>
                    {documentMeta?.sizeLabel
                      ? `${documentMeta.typeLabel} • ${documentMeta.sizeLabel}`
                      : documentMeta?.typeLabel ?? "Documento"}
                  </span>
                </span>
              </a>
              )}

              {/* No repetir el nombre del archivo abajo: WhatsApp manda el nombre como
                  "caption" cuando no hay mensaje real, y ya se muestra en la tarjeta. */}
              {message.content?.trim() && message.content.trim() !== (documentMeta?.fileName ?? "").trim()
                ? renderMessageText(contenidoVisible)
                : null}
            </div>
          ) : locationInfo ? (
            <a
              href={`https://www.google.com/maps/search/?api=1&query=${locationInfo.latitude},${locationInfo.longitude}`}
              target="_blank"
              rel="noreferrer"
              title="Abrir ubicacion en el mapa"
              className={`flex max-w-[min(230px,68vw)] items-center gap-2 rounded-xl p-1.5 pr-3 transition ${
                outbound ? "bg-[var(--chat-out-overlay)] hover:bg-[var(--chat-out-overlay-strong)]" : "bg-background hover:bg-muted"
              }`}
            >
              <MapPin className={`size-8 shrink-0 ${outbound ? "text-[var(--chat-out-text)]" : "text-primary"}`} />
              <span className="flex min-w-0 flex-col">
                <span className={`truncate text-[13px] font-normal leading-tight ${outbound ? "text-[var(--chat-out-text)]" : "text-foreground"}`}>
                  {locationInfo.name || locationInfo.address || "Ubicacion"}
                </span>
                <span className={`truncate text-[11px] leading-tight ${outbound ? "text-[var(--chat-out-text-faint)]" : "text-muted-foreground"}`}>
                  {locationInfo.name && locationInfo.address
                    ? locationInfo.address
                    : `${locationInfo.latitude.toFixed(5)}, ${locationInfo.longitude.toFixed(5)}`}
                </span>
              </span>
            </a>
          ) : mediaPreviewLabel ? (
            <div className="space-y-2">
              {/*
                La ruedita SOLO mientras el archivo se esta yendo de verdad (burbuja optimista).
                Antes giraba siempre que no se podia abrir el archivo, y eso pasa para siempre en
                los que llegan con una direccion del CDN de WhatsApp (los que manda la asesora
                desde su celular): el mensaje quedaba "cargando" eternamente aunque ya se hubiera
                entregado. Mentir con un cargando es peor que decir que no se puede abrir.
              */}
              <div
                className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-sm font-medium ${
                  outbound
                    ? "border-[var(--chat-out-border)] bg-[var(--chat-out-overlay)] text-[var(--chat-out-text)]"
                    : "border-border bg-muted text-foreground"
                }`}
              >
                {isPendingMedia ? (
                  <LoaderCircle className={`h-4 w-4 shrink-0 animate-spin ${outbound ? "text-[var(--chat-out-text-soft)]" : "text-muted-foreground"}`} />
                ) : (
                  (() => {
                    const { Icon, color } = getDocumentIcon(documentMeta?.typeLabel ?? "ARCHIVO");
                    return <Icon className="size-5 shrink-0" style={{ color }} />;
                  })()
                )}
                <span className="flex min-w-0 flex-col">
                  <span className="truncate">{documentMeta?.fileName ?? mediaPreviewLabel}</span>
                  {!isPendingMedia ? (
                    <span className={`truncate text-[11px] font-normal leading-tight ${outbound ? "text-[var(--chat-out-text-faint)]" : "text-muted-foreground"}`}>
                      {archivoQueNoBajo ? "No se pudo descargar" : "Enviado · no se puede abrir desde acá"}
                    </span>
                  ) : null}
                </span>
              </div>
              {/*
                Se puede ir a buscarlo: que la descarga fallara no quiere decir que el archivo se
                haya perdido. Probando un audio que habia quedado asi, WhatsApp lo devolvio entero
                horas despues. Se pide a mano y no solo porque a veces si expira, y reintentar en
                cada carga seria pegarle al gateway por gusto.
              */}
              {archivoQueNoBajo ? (
                <button
                  type="button"
                  onClick={buscarElArchivo}
                  disabled={buscandoElArchivo}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] font-medium transition disabled:opacity-60 ${
                    outbound
                      ? "border-[var(--chat-out-border)] text-[var(--chat-out-text)] hover:bg-[var(--chat-out-overlay)]"
                      : "border-border text-foreground hover:bg-muted"
                  }`}
                >
                  {buscandoElArchivo ? (
                    <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RotateCcw className="h-3.5 w-3.5" />
                  )}
                  {buscandoElArchivo ? "Buscando..." : "Buscar el archivo"}
                </button>
              ) : null}
              {shouldRenderMediaCaption ? renderMessageText(contenidoVisible) : null}
            </div>
          ) : (
            <div className="space-y-1.5">
              {/*
                La tarjeta del enlace va ARRIBA del texto, como en WhatsApp: primero se ve de que
                es el link y despues la direccion.
              */}
              {vistaPreviaDelEnlace ? (
                <a
                  href={vistaPreviaDelEnlace.url}
                  target="_blank"
                  rel="noreferrer noopener"
                  onClick={(evento) => evento.stopPropagation()}
                  /*
                    Como en WhatsApp (Alex, 10-nov-2026): una caja compacta gris claro, la imagen chica y
                    cuadrada a la izquierda y a la derecha el titulo en negrita, la descripcion en 2
                    lineas y el dominio abajo. Nada de imagen grande recortada; sin imagen, solo el texto.
                    Sin tope de ancho: ocupa lo que ocupe el texto de la burbuja.
                  */
                  className={`flex w-full items-stretch gap-2.5 overflow-hidden rounded-lg p-1.5 transition hover:opacity-90 ${
                    outbound ? "bg-[var(--chat-out-overlay)]" : "bg-muted/70"
                  }`}
                >
                  {vistaPreviaDelEnlace.miniatura ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={vistaPreviaDelEnlace.miniatura}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      // Tamaño fijo: la caja no cambia de alto cuando llega la miniatura.
                      className="block size-[72px] shrink-0 rounded-md object-cover"
                    />
                  ) : null}
                  <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5 py-0.5 pr-1">
                    <p className={`line-clamp-2 text-[12.5px] font-semibold leading-4 ${outbound ? "text-[var(--chat-out-text)]" : "text-foreground"}`}>
                      {vistaPreviaDelEnlace.titulo}
                    </p>
                    {vistaPreviaDelEnlace.descripcion ? (
                      <p className={`line-clamp-2 text-[11.5px] leading-4 ${outbound ? "text-[var(--chat-out-text-soft)]" : "text-muted-foreground"}`}>
                        {vistaPreviaDelEnlace.descripcion}
                      </p>
                    ) : null}
                    {vistaPreviaDelEnlace.sitio ? (
                      <p className={`truncate text-[11px] ${outbound ? "text-[var(--chat-out-text-faint)]" : "text-muted-foreground/80"}`}>
                        {vistaPreviaDelEnlace.sitio}
                      </p>
                    ) : null}
                  </div>
                </a>
              ) : null}
              {renderMessageText(contenidoVisible) || (
                <p className={`text-[12px] italic ${outbound ? "text-[var(--chat-out-text-faint)]" : "text-muted-foreground"}`}>
                  {isDeleted ? "Mensaje eliminado" : "-"}
                </p>
              )}
            </div>
          )}
          </div>

          {/* Fotos, videos y stickers ya la dibujan adentro (horaSobreElMedio o pieDelMedio). */}
          {horaEnElAudio || horaDentroDelMedio ? null : filaDeLaHora}
          </div>

          {/* Video, nota de voz o documento que no se pudo enviar (la foto lo muestra bajo la imagen). */}
          {fotoFallida && !hasImagePreview ? (
            <AvisoDeEnvioFallido
              id={message.id}
              motivo={fotoMotivo}
              onReintentar={onReintentarFoto}
              onDescartar={onDescartarFoto}
            />
          ) : null}

          {/* Reaccion del cliente (👍 ❤️ …): circulito pegado abajo a la derecha de la burbuja,
              como en WhatsApp. No es un mensaje aparte; antes llegaba como burbuja vacia. */}
          {message.reactionEmoji ? (
            <span
              className="absolute -bottom-2.5 right-2 inline-flex h-[22px] min-w-[22px] items-center justify-center rounded-full border border-border bg-card px-1 text-[13px] leading-none shadow-[0_1px_3px_rgba(15,23,42,0.2)]"
              title="Reacción del cliente"
            >
              {message.reactionEmoji}
            </span>
          ) : null}
        </div>
      </div>
      </>
      )}
    </div>
  );
});


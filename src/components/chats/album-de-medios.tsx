"use client";

import { memo, useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Bot, Check, CheckCheck, ChevronLeft, ChevronRight, Download, Play, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { SharedInboxMessageItem } from "./chat-inbox-types";
import { chatDateFormatter, formatChatTime, formatDateDivider } from "./chat-inbox-format";
import type { MedioDelAlbum } from "./agrupar-medios-seguidos";
import { useLongPress } from "./chat-message-bubble";
import { useMensajeAEnfocar } from "./busqueda-de-chats-store";

/*
  El album de fotos y videos seguidos, como en WhatsApp (issue #49): 2 lado a lado, 3 una grande y
  dos, 4 en cuadro y mas de 4 con "+N" en la ultima. Solo cambia como se ve: cada medio sigue siendo
  su mensaje. Mantener apretado (o boton derecho) en un cuadro lo selecciona, y ese mensaje sale del
  album con su burbuja y todas sus acciones.
*/

const MAXIMO_VISIBLE = 4;
const sombraDelIcono = "drop-shadow-[0_1px_1px_rgba(0,0,0,0.6)]";

function HoraDelCuadro({ message }: { message: SharedInboxMessageItem }) {
  const outbound = message.direction === "OUTBOUND";
  const estado = message.outboundStatusLabel;
  return (
    <span className="pointer-events-none absolute bottom-1 right-1.5 inline-flex items-center gap-1 text-[11px] leading-none text-white [text-shadow:0_1px_2px_rgba(0,0,0,0.7)]">
      {message.authorType === "bot" ? <Bot className={`h-3 w-3 shrink-0 ${sombraDelIcono}`} aria-label="Bot" /> : null}
      {formatChatTime(message.createdAt)}
      {!outbound ? null : estado === "READ" ? (
        <CheckCheck className={`h-3.5 w-3.5 shrink-0 text-sky-300 ${sombraDelIcono}`} aria-label="Leído" />
      ) : estado === "DELIVERED" || estado === "entregado" ? (
        <CheckCheck className={`h-3.5 w-3.5 shrink-0 ${sombraDelIcono}`} aria-label="Entregado" />
      ) : estado === "SENT" ? (
        <Check className={`h-3.5 w-3.5 shrink-0 ${sombraDelIcono}`} aria-label="Enviado" />
      ) : null}
    </span>
  );
}

function Cuadro({
  medio,
  clase,
  restantes,
  idsTapados,
  haySeleccion,
  onAbrir,
  onSeleccionar,
}: {
  medio: MedioDelAlbum;
  clase: string;
  restantes: number;
  /** Los mensajes que quedan debajo del "+N": una cita a uno de ellos llega a este cuadro. */
  idsTapados?: string;
  haySeleccion: boolean;
  onAbrir: () => void;
  onSeleccionar?: (message: SharedInboxMessageItem) => void;
}) {
  const seleccionar = useCallback(() => {
    navigator.vibrate?.(15);
    onSeleccionar?.(medio.message);
  }, [medio.message, onSeleccionar]);
  const longPress = useLongPress(seleccionar, Boolean(onSeleccionar));
  const imagen = medio.tipo === "IMAGE" ? medio.url : medio.poster;

  return (
    <div
      className={`cuadro-del-album relative overflow-hidden bg-muted ${clase}`}
      // Cada foto lleva su propio id: tocar una cita llega a ESA foto, no al grupo entero.
      data-message-id={medio.message.id}
      data-message-ids={idsTapados}
    >
      <button
        type="button"
        {...longPress}
        onContextMenu={(evento) => {
          if (!onSeleccionar) return;
          evento.preventDefault();
          seleccionar();
        }}
        onClick={() => (haySeleccion && onSeleccionar ? onSeleccionar(medio.message) : onAbrir())}
        className="absolute inset-0 block size-full cursor-zoom-in touch-pan-y bg-black/10 [-webkit-touch-callout:none]"
        aria-label={medio.tipo === "VIDEO" ? "Abrir video" : "Abrir foto"}
      >
        {imagen ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={imagen} alt="" loading="lazy" decoding="async" draggable={false} className="size-full object-cover" />
        ) : (
          <span className="block size-full bg-black" />
        )}
        {medio.tipo === "VIDEO" && restantes === 0 ? (
          <span className="absolute inset-0 flex items-center justify-center">
            <span className="inline-flex size-10 items-center justify-center rounded-full bg-black/45 text-white">
              <Play className="size-5 translate-x-px fill-current" aria-hidden="true" />
            </span>
          </span>
        ) : null}
        {restantes > 0 ? (
          <span className="absolute inset-0 flex items-center justify-center bg-black/55 text-2xl font-medium text-white">
            +{restantes}
          </span>
        ) : null}
      </button>
      {restantes === 0 ? <HoraDelCuadro message={medio.message} /> : null}
    </div>
  );
}

function VisorDelAlbum({
  medios,
  inicial,
  onCerrar,
}: {
  medios: MedioDelAlbum[];
  inicial: number;
  onCerrar: () => void;
}) {
  const [indice, setIndice] = useState(inicial);
  const medio = medios[indice];
  const anterior = useCallback(() => setIndice((i) => Math.max(0, i - 1)), []);
  const siguiente = useCallback(() => setIndice((i) => Math.min(medios.length - 1, i + 1)), [medios.length]);

  useEffect(() => {
    const alTeclear = (evento: KeyboardEvent) => {
      if (evento.key === "Escape") onCerrar();
      if (evento.key === "ArrowLeft") anterior();
      if (evento.key === "ArrowRight") siguiente();
    };
    window.addEventListener("keydown", alTeclear);
    return () => window.removeEventListener("keydown", alTeclear);
  }, [anterior, onCerrar, siguiente]);

  return createPortal(
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center bg-black/90 px-3 py-3 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Vista previa"
      onClick={onCerrar}
    >
      <div className="relative flex size-full items-center justify-center" onClick={(evento) => evento.stopPropagation()}>
        <div className="absolute left-3 top-3 z-10 rounded-full bg-white/10 px-3 py-1 text-sm text-white">
          {indice + 1} / {medios.length}
        </div>
        <div className="absolute right-2 top-2 z-10 flex items-center gap-1.5">
          <Button asChild variant="ghost" size="icon" className="size-11 rounded-full bg-white/10 text-white hover:bg-white/20 hover:text-white">
            <a href={medio.url} download target="_blank" rel="noreferrer" aria-label="Descargar">
              <Download className="size-5" />
            </a>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onCerrar}
            className="size-11 rounded-full bg-white/10 text-white hover:bg-white/20 hover:text-white"
            aria-label="Cerrar"
          >
            <X className="size-5" />
          </Button>
        </div>
        {indice > 0 ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={anterior}
            className="absolute left-2 top-1/2 z-10 size-11 -translate-y-1/2 rounded-full bg-white/10 text-white hover:bg-white/20 hover:text-white"
            aria-label="Anterior"
          >
            <ChevronLeft className="size-6" />
          </Button>
        ) : null}
        {indice < medios.length - 1 ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={siguiente}
            className="absolute right-2 top-1/2 z-10 size-11 -translate-y-1/2 rounded-full bg-white/10 text-white hover:bg-white/20 hover:text-white"
            aria-label="Siguiente"
          >
            <ChevronRight className="size-6" />
          </Button>
        ) : null}
        {medio.tipo === "VIDEO" ? (
          <video
            key={medio.message.id}
            src={medio.url}
            poster={medio.poster ?? undefined}
            controls
            autoPlay
            playsInline
            className="max-h-[calc(100dvh-1.5rem)] max-w-[calc(100dvw-1.5rem)] rounded-md bg-black object-contain"
          />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={medio.message.id}
            src={medio.url}
            alt="Imagen del chat"
            draggable={false}
            className="max-h-[calc(100dvh-1.5rem)] max-w-[calc(100dvw-1.5rem)] select-none object-contain"
          />
        )}
      </div>
    </div>,
    document.body,
  );
}

export const AlbumDeMedios = memo(function AlbumDeMedios({
  medios,
  previousMessage,
  haySeleccion,
  onSeleccionar,
}: {
  medios: MedioDelAlbum[];
  previousMessage: SharedInboxMessageItem | undefined;
  haySeleccion?: boolean;
  onSeleccionar?: (message: SharedInboxMessageItem) => void;
}) {
  const [abierto, setAbierto] = useState<number | null>(null);
  const cerrar = useCallback(() => setAbierto(null), []);
  /*
    Una cita a una foto tapada por el "+N": con llegar al grupo no se sabria cual es, asi que se abre
    esa foto. `pedidoAtendido` hace que cada toque la abra una sola vez (cerrarla no la reabre).
  */
  const pedido = useMensajeAEnfocar();
  const [pedidoAtendido, setPedidoAtendido] = useState(0);
  if (pedido && pedido.pedidoEn !== pedidoAtendido && medios.length > MAXIMO_VISIBLE) {
    const tapada = medios.findIndex((medio) => medio.message.id === pedido.messageId);
    if (tapada >= MAXIMO_VISIBLE - 1) {
      setPedidoAtendido(pedido.pedidoEn);
      setAbierto(tapada);
    }
  }
  const primero = medios[0].message;
  const outbound = primero.direction === "OUTBOUND";
  const visibles = medios.slice(0, MAXIMO_VISIBLE);
  const restantes = Math.max(0, medios.length - MAXIMO_VISIBLE);
  const mostrarFecha =
    !previousMessage || chatDateFormatter.format(primero.createdAt) !== chatDateFormatter.format(previousMessage.createdAt);

  // Una grande arriba y dos abajo cuando son 3; si no, cuadritos de a dos.
  const claseDelCuadro = (posicion: number) =>
    visibles.length === 3 && posicion === 0 ? "col-span-2 aspect-[2/1]" : "aspect-square";

  return (
    <div
      className="space-y-2.5 md:space-y-3 supports-[overflow-anchor:auto]:[content-visibility:auto] supports-[overflow-anchor:auto]:[contain-intrinsic-size:auto_80px] supports-[overflow-anchor:auto]:[overflow-clip-margin:16px]"
      data-chat-ts={new Date(primero.createdAt).getTime()}
    >
      {mostrarFecha ? (
        <div className="flex justify-center">
          <span className="rounded-full border border-border bg-muted px-3 py-1 text-[11px] font-medium text-foreground shadow-sm">
            {formatDateDivider(primero.createdAt)}
          </span>
        </div>
      ) : null}
      <div className={`flex overflow-x-clip ${outbound ? "justify-end" : "justify-start"}`}>
        <div
          className={`w-[300px] max-w-[88%] rounded-[8px] p-[3px] md:max-w-[72%] ${
            outbound
              ? "rounded-tr-[3px] bg-[var(--chat-out-bubble)] shadow-sm"
              : "rounded-tl-[3px] border border-border bg-card shadow-sm"
          }`}
        >
          <div className="grid grid-cols-2 gap-0.5 overflow-hidden rounded-[6px]">
            {visibles.map((medio, posicion) => (
              <Cuadro
                key={medio.message.id}
                medio={medio}
                clase={claseDelCuadro(posicion)}
                restantes={restantes > 0 && posicion === MAXIMO_VISIBLE - 1 ? restantes : 0}
                idsTapados={
                  restantes > 0 && posicion === MAXIMO_VISIBLE - 1
                    ? medios.slice(MAXIMO_VISIBLE).map((tapado) => tapado.message.id).join(" ")
                    : undefined
                }
                haySeleccion={Boolean(haySeleccion)}
                onAbrir={() => setAbierto(posicion)}
                onSeleccionar={onSeleccionar}
              />
            ))}
          </div>
        </div>
      </div>
      {abierto !== null ? <VisorDelAlbum medios={medios} inicial={abierto} onCerrar={cerrar} /> : null}
    </div>
  );
});

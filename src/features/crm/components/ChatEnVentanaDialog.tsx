"use client";

import * as React from "react";
import Link from "next/link";
import { ExternalLink, Loader2, X } from "lucide-react";

import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { urlDelChatEnVentana } from "@/components/chats/chat-en-ventana";

/**
 * El chat de un lead abierto encima del Kanban, para contestarle sin salir del tablero (pedido de
 * Alex, 14-dic-2026).
 *
 * Adentro va la pantalla de Chats de verdad, con todo lo que tiene (mensajes, escribir, audios,
 * fotos, asignar, resolver, etiquetas), pero sin el menú de la app ni la lista de chats: la
 * pantalla se reconoce "en ventana" y se dibuja sola (ver components/chats/chat-en-ventana.ts).
 * Así, lo que se le agregue a Chats aparece acá sin tocar nada.
 */
export function ChatEnVentanaDialog({
  chatKey,
  nombre,
  onClose,
}: {
  chatKey: string;
  nombre: string;
  onClose: () => void;
}) {
  const [cargado, setCargado] = React.useState(false);

  return (
    <Dialog open onOpenChange={(next) => (!next ? onClose() : undefined)}>
      <DialogContent
        showCloseButton={false}
        className="flex h-[calc(100dvh-2rem)] max-h-[calc(100dvh-2rem)] w-[calc(100vw-1rem)] max-w-[calc(100vw-1rem)] flex-col gap-0 overflow-hidden p-0 sm:h-[90dvh] sm:max-w-5xl"
      >
        <DialogTitle className="sr-only">Chat con {nombre}</DialogTitle>
        <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-1.5">
          <p className="min-w-0 flex-1 truncate text-xs font-medium text-muted-foreground">Chat de {nombre}</p>
          <Link
            href={`/cliente/chats?chatKey=${encodeURIComponent(chatKey)}`}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground transition hover:bg-muted hover:text-foreground"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            Abrir en Chats
          </Link>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar el chat"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition hover:bg-muted hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="relative min-h-0 flex-1">
          {cargado ? null : (
            <div className="absolute inset-0 flex items-center justify-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Abriendo el chat…
            </div>
          )}
          <iframe
            src={urlDelChatEnVentana(chatKey)}
            title={`Chat de ${nombre}`}
            onLoad={() => setCargado(true)}
            // Para grabar notas de voz y pegar fotos desde la ventana, igual que en Chats.
            allow="microphone; camera; clipboard-read; clipboard-write; autoplay"
            className={`relative h-full w-full border-0 transition-opacity ${cargado ? "opacity-100" : "opacity-0"}`}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}

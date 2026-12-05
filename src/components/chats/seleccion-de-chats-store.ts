"use client";

import { useSyncExternalStore } from "react";

/**
 * Los chats MARCADOS de la bandeja en el celular, como en WhatsApp (Alex, 05-dic-2026).
 *
 * Se mantiene apretado un chat y queda marcado; mientras haya alguno marcado, tocar otro lo suma o
 * lo quita (en vez de abrirlo). Las opciones salen arriba, en la barra (BarraDeSeleccionDeChats), y
 * se aplican a todos los marcados. En el computador no se usa: ahí están los 3 puntos al pasar el
 * mouse.
 *
 * Fuera de los componentes, igual que chats-fijados-store: cada fila se entera solo de SI ELLA está
 * marcada (useEstaMarcado), así marcar una no redibuja las 1.800 filas.
 */

export type ChatMarcado = {
  /** La clave con prefijo (`agent:` / `official:`), que es como se guardan los fijados. */
  chatKey: string;
  /** Sin prefijo: es lo que esperan las acciones del servidor. */
  conversationId: string;
  source: "agent" | "official";
  contactId: string | null;
  phoneNumber: string | null;
  status: "OPEN" | "PENDING" | "CLOSED" | "ARCHIVED";
  fijado: boolean;
};

let marcados: readonly ChatMarcado[] = [];
const oyentes = new Set<() => void>();

function avisar() {
  for (const oyente of oyentes) {
    oyente();
  }
}

function suscribir(oyente: () => void) {
  oyentes.add(oyente);
  return () => {
    oyentes.delete(oyente);
  };
}

/** Lo marca si no estaba; lo desmarca si estaba. */
export function alternarMarcado(chat: ChatMarcado) {
  marcados = marcados.some((item) => item.chatKey === chat.chatKey)
    ? marcados.filter((item) => item.chatKey !== chat.chatKey)
    : [...marcados, chat];
  avisar();
}

export function limpiarMarcados() {
  if (marcados.length === 0) {
    return;
  }
  marcados = [];
  avisar();
}

/** Para los manejadores de eventos (sin suscribirse): ¿hay modo selección? */
export function hayMarcados() {
  return marcados.length > 0;
}

const vacio: readonly ChatMarcado[] = [];

export function useChatsMarcados(): readonly ChatMarcado[] {
  return useSyncExternalStore(
    suscribir,
    () => marcados,
    () => vacio,
  );
}

export function useEstaMarcado(chatKey: string): boolean {
  return useSyncExternalStore(
    suscribir,
    () => marcados.some((item) => item.chatKey === chatKey),
    () => false,
  );
}

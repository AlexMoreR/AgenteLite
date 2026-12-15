"use client";

import { useSyncExternalStore } from "react";
import { useSearchParams } from "next/navigation";

/**
 * El chat abierto "en ventana": la pantalla de Chats dentro de la ventana que se abre desde el
 * Kanban del CRM (pedido de Alex, 14-dic-2026: contestar sin salir del tablero).
 *
 * Es la MISMA pantalla de Chats, con todo (mensajes, escribir, asignar, resolver, etiquetas), pero
 * sin el menú de la app ni la lista de chats: solo la conversación.
 *
 * Se reconoce por `?ventana=1` en la dirección, que es con lo que la abre el Kanban. Además, por
 * estar dentro de un marco: la bandeja reescribe la dirección al vuelo (filtros, chat abierto) y
 * si en una de esas se pierde el `ventana=1`, sin esto el menú de la app aparecería adentro de la
 * ventana. Lo del marco solo se sabe en el navegador, por eso va después de pintar.
 */
export const PARAMETRO_DE_VENTANA = "ventana";

export function urlDelChatEnVentana(chatKey: string): string {
  return `/cliente/chats?chatKey=${encodeURIComponent(chatKey)}&${PARAMETRO_DE_VENTANA}=1`;
}

function estaDentroDeUnMarco(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    // Si el navegador no deja mirar la página de afuera, es que estamos adentro de otra.
    return true;
  }
}

// Estar o no dentro de un marco no cambia mientras la página vive: no hay nada que escuchar.
const sinSuscripcion = () => () => {};

export function useChatEnVentana(): boolean {
  const searchParams = useSearchParams();
  const dentroDeUnMarco = useSyncExternalStore(sinSuscripcion, estaDentroDeUnMarco, () => false);
  return searchParams.get(PARAMETRO_DE_VENTANA) === "1" || dentroDeUnMarco;
}

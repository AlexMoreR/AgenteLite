"use client";

import { useRef, type TouchEvent } from "react";

/**
 * Mantener apretado con el dedo (Alex, 05-dic-2026: marcar chats en el celular, como en WhatsApp).
 *
 * El temporizador corre SOLO mientras el dedo está apoyado; no es un reloj de la fila (la lista
 * tiene un solo reloj, ver check-espera-bandeja). Si el dedo se mueve más de 10 px es que se está
 * bajando la lista y no cuenta. `saltarClic` avisa que el clic que sigue al apretón ya se usó.
 */
export function useApretonLargo(alApretar: () => void, ms = 450) {
  const apretado = useRef<{ temporizador: number; x: number; y: number } | null>(null);
  const saltarClic = useRef(false);

  const soltar = () => {
    if (apretado.current) {
      window.clearTimeout(apretado.current.temporizador);
      apretado.current = null;
    }
  };

  const onTouchStart = (event: TouchEvent) => {
    soltar();
    saltarClic.current = false;
    const dedo = event.touches[0];
    if (!dedo || event.touches.length > 1) {
      return;
    }
    apretado.current = {
      x: dedo.clientX,
      y: dedo.clientY,
      temporizador: window.setTimeout(() => {
        apretado.current = null;
        saltarClic.current = true;
        navigator.vibrate?.(25);
        alApretar();
      }, ms),
    };
  };

  const onTouchMove = (event: TouchEvent) => {
    const dedo = event.touches[0];
    if (apretado.current && dedo && Math.hypot(dedo.clientX - apretado.current.x, dedo.clientY - apretado.current.y) > 10) {
      soltar();
    }
  };

  /** true si este clic es el que sigue al apretón (ya marcó): no hay que abrir ni desmarcar. */
  const consumirClic = () => {
    if (!saltarClic.current) return false;
    saltarClic.current = false;
    return true;
  };

  return { onTouchStart, onTouchMove, onTouchEnd: soltar, onTouchCancel: soltar, consumirClic };
}

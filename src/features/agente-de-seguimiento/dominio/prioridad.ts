/**
 * AGENTE DE SEGUIMIENTOS: el orden de la cola cuando en una vuelta hay más chats que envíos (código puro).
 *
 * Decisión de Alexander del 14-dic-2026 ("Decisiones de Magilus"): primero las recién llegadas que solo recibieron la
 * bienvenida (etapa 1), después las que tenían cotización (etapa 3) y de último las que conversaron y se callaron (etapa 2).
 * Dentro de cada grupo, la que se calló más recién va primero.
 */
import type { Etapa } from "./tiempos";

export const ORDEN_DE_LA_COLA: readonly Etapa[] = [1, 3, 2];

function puesto(etapa: Etapa | null): number {
  const indice = etapa === null ? -1 : ORDEN_DE_LA_COLA.indexOf(etapa);
  return indice === -1 ? ORDEN_DE_LA_COLA.length : indice;
}

export function ordenarPorPrioridad<T extends { etapaDelChat: Etapa | null; inicioDelSilencio: Date }>(lista: readonly T[]): T[] {
  return [...lista].sort(
    (a, b) => puesto(a.etapaDelChat) - puesto(b.etapaDelChat) || b.inicioDelSilencio.getTime() - a.inicioDelSilencio.getTime(),
  );
}

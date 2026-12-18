// "Ver seguimientos" en la ventana de Agendar (Alex, 11-nov-2026: "ver los seguimientos de ese
// cliente"). Funciones puras, sin imports con alias: npm run test:seguimiento-con-adjuntos

export type PiezaDelSeguimiento = { tipo: "TEXT" | "IMAGE" | "VIDEO" | "DOC" | "AUDIO" | "FLUJO"; texto: string | null; url: string | null };

export type SeguimientoDelCliente = {
  id: string;
  /** "Desde el chat" (lo agendo una persona) o el nombre del automatico. */
  origen: string;
  deUnaPersona: boolean;
  cuando: string;
  estado: "PENDIENTE" | "ENVIADO" | "CANCELADO";
  /** Por que se cancelo o que fallo, si se sabe. */
  motivo: string | null;
  /** El texto que "Editar" deja cambiar; null = no lleva texto propio (solo un flujo o un audio). */
  textoEditable: string | null;
  piezas: PiezaDelSeguimiento[];
};

type FilaDeSeguimiento = {
  id: string;
  name: string | null;
  followRuleId: string | null;
  executeAt: Date | string;
  status: string;
  executionError: string | null;
  messageType: string;
  content: string | null;
  mediaUrl: string | null;
  actions: ReadonlyArray<{ messageType: string; content: string | null; mediaUrl: string | null; flowId?: string | null }>;
};

const NOMBRE_DESDE_EL_CHAT = "Seguimiento desde el chat";

function tipoDePieza(tipo: string, flowId: string | null | undefined): PiezaDelSeguimiento["tipo"] {
  if (flowId) return "FLUJO";
  if (tipo === "IMAGE" || tipo === "VIDEO" || tipo === "DOC" || tipo === "AUDIO") return tipo;
  return "TEXT";
}

/** Una fila del motor de seguimientos, como la ve la asesora. */
export function aSeguimientoDelCliente(fila: FilaDeSeguimiento): SeguimientoDelCliente {
  const acciones = fila.actions.length
    ? fila.actions
    : [{ messageType: fila.messageType, content: fila.content, mediaUrl: fila.mediaUrl, flowId: null }];
  const nombre = (fila.name ?? "").trim();
  const deUnaPersona = !fila.followRuleId && (nombre === "" || nombre === NOMBRE_DESDE_EL_CHAT);
  const estado = fila.status === "PENDING" ? "PENDIENTE" : fila.status === "EXECUTED" ? "ENVIADO" : "CANCELADO";
  return {
    id: fila.id,
    origen: deUnaPersona ? "Desde el chat" : nombre || "Automático",
    deUnaPersona,
    cuando: new Date(fila.executeAt).toISOString(),
    estado,
    motivo: estado === "PENDIENTE" ? null : fila.executionError?.trim() || null,
    textoEditable: textoEditable(acciones),
    piezas: acciones.map((accion) => ({
      tipo: tipoDePieza(accion.messageType, accion.flowId),
      texto: accion.content?.trim() || null,
      url: accion.mediaUrl?.trim() || null,
    })),
  };
}

/** Primero los pendientes (el mas proximo arriba); despues los demas, del mas nuevo al mas viejo. */
export function ordenarSeguimientos(lista: readonly SeguimientoDelCliente[]): SeguimientoDelCliente[] {
  const pendientes = lista.filter((s) => s.estado === "PENDIENTE").sort((a, b) => a.cuando.localeCompare(b.cuando));
  const resto = lista.filter((s) => s.estado !== "PENDIENTE").sort((a, b) => b.cuando.localeCompare(a.cuando));
  return [...pendientes, ...resto];
}

type AccionEditable = { messageType: string; content: string | null; flowId?: string | null };

/** El índice de la acción cuyo texto se puede editar: la primera que lleva texto propio (no un flujo ni un audio). -1 = ninguna. */
export function indiceDelTextoEditable(acciones: ReadonlyArray<AccionEditable>): number {
  return acciones.findIndex((accion) => !accion.flowId && accion.messageType !== "AUDIO" && (accion.content ?? "").trim() !== "");
}

/** El texto que "Editar" muestra (el de la acción editable); null si el seguimiento no tiene texto que cambiar. */
export function textoEditable(acciones: ReadonlyArray<AccionEditable>): string | null {
  const indice = indiceDelTextoEditable(acciones);
  return indice === -1 ? null : (acciones[indice].content ?? "").trim();
}

/** Las mismas acciones con el texto nuevo en la acción editable. null = no hay texto que cambiar. */
export function conTextoNuevo<T extends AccionEditable>(acciones: ReadonlyArray<T>, texto: string): T[] | null {
  const indice = indiceDelTextoEditable(acciones);
  if (indice === -1) return null;
  return acciones.map((accion, posicion) => (posicion === indice ? { ...accion, content: texto.trim() } : accion));
}

import { llamarIA, proveedorDeIA } from "@/lib/ia-claude";
import { prisma } from "@/lib/prisma";

import { etapaDelChat, etapaPorReglas, pedidoDeEtapa, respondioDespuesDeLaBienvenida, type LineaDelChat } from "../dominio/etapas";
import type { Etapa } from "../dominio/tiempos";

/**
 * AGENTE DE SEGUIMIENTOS V2: en qué etapa se quedó un chat. La IA lee el chat completo (hasta 200 mensajes) y contesta 1, 2
 * o 3; si no hay IA o falla, deciden las reglas de `dominio/etapas.ts`. La respuesta se recuerda mientras el chat no tenga
 * mensajes nuevos: sin eso cada vuelta de 5 minutos pagaría una llamada por chat.
 */

const MODELO = "gpt-4.1-mini";
const PLAZO_MS = 10_000;
const MENSAJES_QUE_LEE = 200;
const RECUERDOS_MAXIMOS = 2_000;

const recuerdos = new Map<string, Etapa>();

function recordar(clave: string, etapa: Etapa) {
  if (recuerdos.size >= RECUERDOS_MAXIMOS) recuerdos.delete(recuerdos.keys().next().value as string);
  recuerdos.set(clave, etapa);
}

/** Solo para las pruebas. */
export function olvidarEtapas() {
  recuerdos.clear();
}

async function leerLineas(workspaceId: string, conversationId: string): Promise<{ lineas: LineaDelChat[]; ultimoMensajeEn: number } | null> {
  const chat = await prisma.conversation.findFirst({
    where: { id: conversationId, workspaceId },
    select: {
      messages: {
        where: { deletedAt: null, type: { not: "SYSTEM" }, isStatusBroadcast: false },
        orderBy: { createdAt: "desc" },
        take: MENSAJES_QUE_LEE,
        select: { direction: true, type: true, content: true, transcripcion: true, createdAt: true },
      },
    },
  });
  if (!chat) return null;
  const mensajes = [...chat.messages].reverse();
  const lineas: LineaDelChat[] = [];
  for (const m of mensajes) {
    const contenido = m.content?.trim() || "";
    const texto =
      m.type === "AUDIO"
        ? `[nota de voz] ${m.transcripcion?.trim() || ""}`.trim()
        : m.type === "IMAGE"
          ? `[foto] ${contenido}`.trim()
          : m.type === "VIDEO" || m.type === "DOCUMENT"
            ? `[${m.type === "VIDEO" ? "video" : "documento"}] ${contenido}`.trim()
            : contenido;
    if (texto) lineas.push({ de: m.direction === "INBOUND" ? "cliente" : "negocio", texto: texto.slice(0, 800) });
  }
  return { lineas, ultimoMensajeEn: mensajes.length ? mensajes[mensajes.length - 1].createdAt.getTime() : 0 };
}

/** `usarIA` = false: solo las reglas (y no se recuerda, para que la próxima vez la IA sí la mire). `usoIA` dice si se llamó a la IA. */
export async function etapaDeLaConversacion(
  workspaceId: string,
  conversationId: string,
  usarIA = true,
): Promise<{ etapa: Etapa; usoIA: boolean }> {
  try {
    const leido = await leerLineas(workspaceId, conversationId);
    if (!leido) return { etapa: 1, usoIA: false };
    const clave = `${conversationId}:${leido.ultimoMensajeEn}`;
    const recordada = recuerdos.get(clave);
    if (recordada) return { etapa: recordada, usoIA: false };

    // Si la clienta nunca contestó la bienvenida es la 1: no hace falta preguntarle a la IA.
    if (!respondioDespuesDeLaBienvenida(leido.lineas)) {
      const etapa = etapaPorReglas(leido.lineas);
      recordar(clave, etapa);
      return { etapa, usoIA: false };
    }
    if (!usarIA) return { etapa: etapaPorReglas(leido.lineas), usoIA: false };
    const etapa = etapaDelChat(leido.lineas, await preguntarALaIA(workspaceId, leido.lineas));
    recordar(clave, etapa);
    return { etapa, usoIA: true };
  } catch (error) {
    console.warn("[agente-de-seguimiento] no se pudo clasificar la etapa; se usa la 2", {
      conversationId,
      error: error instanceof Error ? error.message : String(error),
    });
    return { etapa: 2, usoIA: false };
  }
}

async function preguntarALaIA(workspaceId: string, lineas: LineaDelChat[]): Promise<string | null> {
  try {
    if (!(await proveedorDeIA(workspaceId))) return null;
    const pedido = pedidoDeEtapa(lineas);
    const respuesta = await llamarIA({
      workspaceId,
      origen: "agente-de-seguimiento-etapa",
      sistema: pedido.sistema,
      mensajes: [{ rol: "user", texto: pedido.contexto }],
      temperatura: 0,
      maxTokens: 5,
      modeloOpenAI: MODELO,
      timeoutMs: PLAZO_MS,
    });
    return respuesta?.texto ?? null;
  } catch {
    return null;
  }
}

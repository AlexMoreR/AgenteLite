import { problemasDeTrato } from "@/features/seguimientos/dominio/seguimiento-que-escucha";
import { problemasDeFotosYCiudad, type ComoSale } from "@/features/seguimientos/dominio/fotos-y-ciudad";
import { leerHechosDelChat } from "@/features/seguimientos/services/hechos-del-chat";
import { prisma } from "@/lib/prisma";

/*
  El revisor AL ENVIAR (issue 67, 22-12-2026): el texto se lee justo antes de salir, aunque ya se haya revisado al
  redactarlo (salieron textos escritos con reglas viejas). Si no pasa, no sale. Si no se puede leer el chat, tampoco.
*/

export const SIN_LECTURA_DEL_CHAT = "no se pudo leer el chat para revisar el texto";

/** El primer problema de los textos que van a salir, o null si pueden salir. */
export async function revisarTextosAlEnviar(input: {
  workspaceId: string;
  contactId: string;
  textos: Array<string | null | undefined>;
  /** Para lo que escribió el dueño (pasos de un flujo): solo apelativos y "me contaste". */
  soloApelativos?: boolean;
  /** El agente de seguimientos: sin fotos vistas no pide el cierre, y no vuelve a preguntar la ciudad (issue 74). */
  fotosYCiudad?: ComoSale;
}): Promise<string | null> {
  const textos = input.textos.map((texto) => texto?.trim() ?? "").filter(Boolean);
  if (!textos.length) return null;
  try {
    const mensajes = await prisma.message.findMany({
      where: { workspaceId: input.workspaceId, contactId: input.contactId, direction: "INBOUND", type: { not: "SYSTEM" } },
      orderBy: { createdAt: "asc" },
      take: 500,
      select: { content: true, transcripcion: true, createdAt: true },
    });
    const conversacion = mensajes.map((m) => ({ de: "cliente" as const, texto: m.transcripcion?.trim() || m.content?.trim() || "", en: m.createdAt }));
    for (const texto of textos) {
      const problema = problemasDeTrato(texto, conversacion).find((p) => !input.soloApelativos || !p.startsWith("habla de"));
      if (problema) return problema;
    }
    if (input.fotosYCiudad) {
      const hechos = await leerHechosDelChat(input.workspaceId, input.contactId);
      for (const texto of textos) {
        const problema = problemasDeFotosYCiudad(texto, hechos, input.fotosYCiudad)[0];
        if (problema) return problema;
      }
    }
    return null;
  } catch (error) {
    console.error("[revisor-al-enviar] no se pudo revisar; no sale", { error: error instanceof Error ? error.message : String(error) });
    return SIN_LECTURA_DEL_CHAT;
  }
}

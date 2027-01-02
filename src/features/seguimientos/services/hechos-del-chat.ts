import { getCreatedFlowItems } from "@/features/flows/services/getCreatedFlowItems";
import { esFlujoSinFotosDelProducto, hechosDelChat, type HechosDelChat } from "@/features/seguimientos/dominio/fotos-y-ciudad";
import { getFlowReply } from "@/lib/agent-product-flow";
import { prisma } from "@/lib/prisma";

/*
  Lo que ya pasó con este cliente (issue 74): si ya vio fotos del producto y si ya dio la ciudad. Se lee de la base al
  redactar y otra vez al enviar. Por contacto: una foto mandada por otra de nuestras líneas también la vio.
*/

const MENSAJES = 500;
const VIGENCIA_MS = 10 * 60_000;
const ajenosGuardados = new Map<string, { en: number; urls: string[] }>();

/** Los archivos de COLORES, MEDIO DE PAGO, Documentos Empresa...: no se distinguen por el nombre. Se guardan 10 minutos. */
async function archivosQueNoSonDelProducto(workspaceId: string): Promise<string[]> {
  const guardado = ajenosGuardados.get(workspaceId);
  if (guardado && Date.now() - guardado.en < VIGENCIA_MS) return guardado.urls;
  try {
    const flujos = (await getCreatedFlowItems({ workspaceId, includeOfficialApi: false })).filter((flujo) => esFlujoSinFotosDelProducto(flujo.title));
    const respuestas = await Promise.all(flujos.map((flujo) => getFlowReply({ workspaceId, flowId: flujo.id, includeOfficialApi: false })));
    const urls = respuestas.flatMap((respuesta) => (respuesta?.steps ?? []).flatMap((paso) => ("url" in paso && paso.url ? [paso.url] : [])));
    ajenosGuardados.set(workspaceId, { en: Date.now(), urls });
    return urls;
  } catch (error) {
    // Sin esta lista igual quedan fuera la portada, las cartas de colores y los medios de pago (por el nombre del archivo).
    console.warn("[hechos-del-chat] no se pudieron leer los flujos", { error: error instanceof Error ? error.message : String(error) });
    return guardado?.urls ?? [];
  }
}

/** Lanza si no se puede leer el chat: quien llama decide (no mandar nada). */
export async function leerHechosDelChat(workspaceId: string, contactId: string): Promise<HechosDelChat> {
  const donde = { workspaceId, contactId, deletedAt: null };
  const campos = { direction: true, type: true, content: true, transcripcion: true, mediaUrl: true, status: true, createdAt: true } as const;
  const [mensajes, archivos, ajenos] = await Promise.all([
    prisma.message.findMany({ where: { ...donde, type: { not: "SYSTEM" } }, orderBy: { createdAt: "desc" }, take: MENSAJES, select: campos }),
    // Aparte: en un chat largo las fotos pueden estar antes de los últimos 500 mensajes.
    prisma.message.findMany({
      where: { ...donde, direction: "OUTBOUND", type: { in: ["IMAGE", "VIDEO", "DOCUMENT"] } },
      orderBy: { createdAt: "asc" },
      take: MENSAJES,
      select: campos,
    }),
    archivosQueNoSonDelProducto(workspaceId),
  ]);
  const deLaCharla = hechosDelChat([...mensajes].reverse(), ajenos);
  return { ciudad: deLaCharla.ciudad, yaVioFotos: deLaCharla.yaVioFotos || hechosDelChat(archivos, ajenos).yaVioFotos };
}

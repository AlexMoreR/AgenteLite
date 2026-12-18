import { destinoWhatsAppCritico, leerConfigGravedad, whatsAppAAlexander } from "@/features/avisos-gravedad/servicios/enrutador";
import { registrarAlerta } from "@/features/alertas/servicios/alertas";
import { FACTORY_STATUS_SETTING_KEY } from "@/lib/factory-status";
import { CLAVE_ALERTA_FABRICA, CLAVE_AVISO_FABRICA, ORIGEN_FABRICA, revisarFabricaParada, type ResultadoRevision } from "@/lib/fabrica-parada";
import { prisma } from "@/lib/prisma";

const PREFIJO_AVISOS = "agente-v3:avisos:";

/**
 * El negocio del dueño: el primero (por clave) con número de administrador y línea interna (Admin), el mismo
 * criterio de los avisos del servidor. Devuelve null si ninguno sirve.
 */
async function negocioDelDueno(): Promise<string | null> {
  const filas = await prisma.appSetting.findMany({
    where: { key: { startsWith: PREFIJO_AVISOS } },
    select: { key: true },
    orderBy: { key: "asc" },
  });
  for (const fila of filas) {
    const workspaceId = fila.key.slice(PREFIJO_AVISOS.length);
    if (!workspaceId) continue;
    const destino = await destinoWhatsAppCritico(workspaceId, await leerConfigGravedad(workspaceId)).catch(() => null);
    if (destino) return workspaceId;
  }
  return null;
}

async function leerFila(key: string): Promise<string | null> {
  return (await prisma.appSetting.findUnique({ where: { key }, select: { value: true } }))?.value ?? null;
}

/**
 * Revisa si la fábrica está parada y avisa a Alexander (página de Alertas + WhatsApp corto por la línea Admin).
 * Solo lee la foto guardada; solo escribe la alerta y una fila de AppSetting con el último aviso. Nunca lanza.
 */
export function revisarFabricaDelCrm(ahora: () => Date = () => new Date()): Promise<ResultadoRevision> {
  return revisarFabricaParada({
    ahora,
    leerFoto: () => leerFila(FACTORY_STATUS_SETTING_KEY),
    leerEstado: () => leerFila(CLAVE_AVISO_FABRICA),
    guardarEstado: async (value) => {
      await prisma.appSetting.upsert({
        where: { key: CLAVE_AVISO_FABRICA },
        create: { key: CLAVE_AVISO_FABRICA, value },
        update: { value },
      });
    },
    avisar: async ({ titulo, detalle }) => {
      const workspaceId = await negocioDelDueno();
      if (!workspaceId) return false;
      const config = await leerConfigGravedad(workspaceId);
      const resultado = await registrarAlerta({
        workspaceId,
        clave: CLAVE_ALERTA_FABRICA,
        prioridad: "URGENTE",
        titulo,
        detalle,
        origen: ORIGEN_FABRICA,
        enviar: (corto) => whatsAppAAlexander({ workspaceId, config, texto: corto }),
      });
      return resultado.salioPorWhatsApp;
    },
    registrar: (mensaje) => console.warn(mensaje),
  });
}

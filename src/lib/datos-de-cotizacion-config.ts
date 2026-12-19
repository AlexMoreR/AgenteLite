import { prisma } from "@/lib/prisma";
import {
  CONFIG_DE_DATOS_POR_DEFECTO,
  claveConfigDeDatosAntes,
  completarConfigDeDatosAntes,
  leerConfigDeDatosAntesDeTexto,
  type ConfigDeDatosAntes,
} from "@/lib/datos-de-cotizacion";

/* Interruptor y minutos de «datos antes de la asesora» (issue #50): AppSetting `reparto:datos:<negocio>`. Un minuto de memoria. */
const MEMORIA_MS = 60_000;
const memoria = new Map<string, { valor: ConfigDeDatosAntes; vence: number }>();

export async function leerConfigDeDatosAntes(workspaceId: string): Promise<ConfigDeDatosAntes> {
  const guardado = memoria.get(workspaceId);
  if (guardado && guardado.vence > Date.now()) return { ...guardado.valor };
  let valor: ConfigDeDatosAntes;
  try {
    const fila = await prisma.appSetting.findUnique({ where: { key: claveConfigDeDatosAntes(workspaceId) } });
    valor = leerConfigDeDatosAntesDeTexto(fila?.value);
  } catch {
    valor = { ...CONFIG_DE_DATOS_POR_DEFECTO };
  }
  memoria.set(workspaceId, { valor, vence: Date.now() + MEMORIA_MS });
  return { ...valor };
}

/** Sin memoria: lo último guardado, para mostrar en la pantalla. */
export async function leerConfigDeDatosAntesFresca(workspaceId: string): Promise<ConfigDeDatosAntes> {
  memoria.delete(workspaceId);
  return leerConfigDeDatosAntes(workspaceId);
}

export async function guardarConfigDeDatosAntes(workspaceId: string, pedido: unknown): Promise<ConfigDeDatosAntes> {
  if (!workspaceId) throw new Error("Falta el negocio");
  const valor = completarConfigDeDatosAntes(pedido);
  const key = claveConfigDeDatosAntes(workspaceId);
  const texto = JSON.stringify(valor);
  await prisma.appSetting.upsert({ where: { key }, create: { key, value: texto }, update: { value: texto } });
  memoria.delete(workspaceId);
  return valor;
}

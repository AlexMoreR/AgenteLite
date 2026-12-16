import { prisma } from "@/lib/prisma";

import { leerLecciones, sumarLeccion, type Leccion } from "../dominio/lecciones";

/** "Lecciones del agente de seguimientos" (#44): una fila de AppSetting por negocio, sin migración. */

export const claveDeLasLecciones = (workspaceId: string) => `agente-seguimiento:lecciones:${workspaceId}`;
export const claveDeLaRevision = (workspaceId: string) => `agente-seguimiento:revision-semanal:${workspaceId}`;

/** Para quien las usa mientras trabaja: nunca lanza; sin fila o sin base = ninguna. */
export async function leerLeccionesDelAgente(workspaceId: string): Promise<Leccion[]> {
  try {
    const fila = await prisma.appSetting.findUnique({ where: { key: claveDeLasLecciones(workspaceId) } });
    return leerLecciones(fila?.value);
  } catch {
    return [];
  }
}

export async function anotarLeccion(workspaceId: string, nueva: Leccion): Promise<Leccion[]> {
  const actuales = await leerLeccionesDelAgente(workspaceId);
  const lista = sumarLeccion(actuales, nueva);
  const key = claveDeLasLecciones(workspaceId);
  await prisma.appSetting.upsert({ where: { key }, create: { key, value: JSON.stringify(lista) }, update: { value: JSON.stringify(lista) } });
  return lista;
}

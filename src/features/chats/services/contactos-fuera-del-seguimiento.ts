import { Prisma } from "@prisma/client";

import { prisma } from "@/lib/prisma";

import { contactosInternos } from "./contactos-internos";

/**
 * EL SEGUIMIENTO NO TOCA AL EQUIPO NI A LOS PROVEEDORES (issue #69).
 *
 * Un contacto del equipo, un proveedor, un numero interno o uno oculto del CRM (`excludedFromCrm`)
 * nunca entra a la recuperacion 72 h, las tareas de Mi dia, los chats sin etapa, las aprobaciones
 * de descarte, el agente de seguimientos ni los conteos del embudo. Una sola lista: la de arriba.
 * `excludedFromCrm` se filtra aparte, en cada consulta.
 *
 * Si la lista no se puede leer devuelve [] (el resto de los filtros sigue puesto): una falla aqui
 * no debe tumbar Mi dia.
 */
export async function idsDeContactosInternos(workspaceId: string): Promise<string[]> {
  try {
    const internos = await contactosInternos(workspaceId);
    return [...new Set([...internos.equipoIds, ...internos.proveedorIds])];
  } catch (error) {
    console.warn("[contactos-internos] no se pudo leer la lista de internos:", error);
    return [];
  }
}

/** `AND <columna> NOT IN (...)` con los internos; vacio si no hay ninguno. */
export function sqlSinInternos(columnaDelContactId: Prisma.Sql, ids: readonly string[]): Prisma.Sql {
  return ids.length ? Prisma.sql`AND ${columnaDelContactId} NOT IN (${Prisma.join([...ids])})` : Prisma.empty;
}

/** Lo mismo, leyendo la lista (en cache un minuto). */
export async function sqlSinContactosInternos(workspaceId: string, columnaDelContactId: Prisma.Sql): Promise<Prisma.Sql> {
  return sqlSinInternos(columnaDelContactId, await idsDeContactosInternos(workspaceId));
}

/** ¿Este contacto esta fuera del seguimiento? (equipo, proveedor, numero interno u oculto del CRM). */
export async function contactoFueraDelSeguimiento(workspaceId: string, contactId: string): Promise<boolean> {
  const ids = await idsDeContactosInternos(workspaceId);
  if (ids.includes(contactId)) return true;
  const fila = await prisma.contact.findUnique({ where: { id: contactId }, select: { excludedFromCrm: true } }).catch(() => null);
  return Boolean(fila?.excludedFromCrm);
}

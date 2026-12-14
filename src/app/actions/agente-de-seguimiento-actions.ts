"use server";

import { revalidatePath } from "next/cache";

import { auth } from "@/auth";
import { guardarInterruptor } from "@/features/agente-de-seguimiento/servicios/candidatos";
import { getClientWorkspaceAccessForUser } from "@/lib/client-workspace-access";
import { puedeSupervisar } from "@/lib/permisos-del-equipo";

/**
 * EL INTERRUPTOR DEL AGENTE DE SEGUIMIENTOS (T-1277). Solo lo mueve quien puede supervisar (dueño, administradores
 * y supervisora). Sube APAGADO. Prenderlo apaga los seguimientos automáticos viejos y empieza a mandar mensajes a
 * las clientas en la siguiente hora laboral; apagarlo los devuelve como estaban.
 */

type Resultado = { ok: true; activo: boolean } | { ok: false; error: string };

export async function cambiarInterruptorDelAgenteDeSeguimientoAction(activo: boolean): Promise<Resultado> {
  const session = await auth();
  if (!session?.user?.id) return { ok: false, error: "Sin permiso." };
  const access = await getClientWorkspaceAccessForUser(session.user.id);
  if (!access || !(await puedeSupervisar(access))) return { ok: false, error: "Sin permiso." };
  try {
    await guardarInterruptor(access.workspaceId, Boolean(activo));
  } catch {
    return { ok: false, error: "No se pudo guardar el interruptor." };
  }
  revalidatePath("/cliente/agente-de-seguimiento");
  return { ok: true, activo: Boolean(activo) };
}

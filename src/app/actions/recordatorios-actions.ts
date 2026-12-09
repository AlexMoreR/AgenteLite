"use server";

import { revalidatePath } from "next/cache";

import { auth } from "@/auth";
import {
  borrarRecordatorio,
  cambiarHoraRecordatorio,
  crearRecordatorio,
  marcarRecordatorioHecho,
  type ContextoDeRecordatorios,
} from "@/features/recordatorios/servicios/recordatorios";
import { canAccessClientModule, getClientWorkspaceAccessForUser } from "@/lib/client-workspace-access";

/** Lo que reciben las pantallas: ok, el error en español sencillo y, al crear, la advertencia (por ejemplo "sin número"). */
export type ResultadoDeRecordatorio = { ok: boolean; error?: string; advertencia?: string };

const RUTA = "/cliente/crm/mi-dia";
const SESION_VENCIDA = "Tu sesión venció. Entra de nuevo.";
const NO_SE_PUDO = "No se pudo guardar. Intenta de nuevo.";

/** La sesión y el negocio de quien actúa (igual que Mi día: hace falta el módulo CRM). El servicio valida los permisos. */
async function contextoDeLaSesion(): Promise<ContextoDeRecordatorios | null> {
  const session = await auth();
  if (!session?.user?.id) return null;
  const access = await getClientWorkspaceAccessForUser(session.user.id);
  if (!access || !canAccessClientModule(access, "crm")) return null;
  return { workspaceId: access.workspaceId, actorUserId: access.userId };
}

/** Corre la acción con el contexto; los errores del servicio (permisos, hora pasada...) son mensajes pensados para la persona. */
async function ejecutar(
  accion: (contexto: ContextoDeRecordatorios) => Promise<string | null | void>,
): Promise<ResultadoDeRecordatorio> {
  const contexto = await contextoDeLaSesion();
  if (!contexto) return { ok: false, error: SESION_VENCIDA };
  try {
    const advertencia = await accion(contexto);
    revalidatePath(RUTA);
    return advertencia ? { ok: true, advertencia } : { ok: true };
  } catch (error) {
    // Los errores del servicio son frases para la persona; un error de la base o interno no se muestra (solo queda en el log).
    const esDeLaBase = error instanceof Error && /^Prisma|Error$/.test(error.constructor.name) && error.constructor.name !== "Error";
    if (!(error instanceof Error) || !error.message || esDeLaBase) {
      console.error("[recordatorios] acción falló", error);
      return { ok: false, error: NO_SE_PUDO };
    }
    return { ok: false, error: error.message };
  }
}

export async function crearRecordatorioAction(entrada: { para: string; texto: string; fechaHora: string }): Promise<ResultadoDeRecordatorio> {
  return ejecutar(async (contexto) => (await crearRecordatorio(contexto, entrada)).advertencia);
}

export async function marcarRecordatorioHechoAction(id: string): Promise<ResultadoDeRecordatorio> {
  return ejecutar(async (contexto) => {
    await marcarRecordatorioHecho(contexto, id);
  });
}

export async function cambiarHoraRecordatorioAction(id: string, fechaHora: string): Promise<ResultadoDeRecordatorio> {
  return ejecutar(async (contexto) => {
    await cambiarHoraRecordatorio(contexto, id, fechaHora);
  });
}

export async function borrarRecordatorioAction(id: string): Promise<ResultadoDeRecordatorio> {
  return ejecutar(async (contexto) => {
    await borrarRecordatorio(contexto, id);
  });
}

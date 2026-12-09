import { NextResponse } from "next/server";

import { auth } from "@/auth";
import { canAccessClientModule, getClientWorkspaceAccessForUserCached } from "@/lib/client-workspace-access";
import { decidirGuardado, guardarKanbanConfig, leerKanbanConfig } from "@/lib/kanban-config";
import { esJefeDelNegocio } from "@/lib/permisos-del-crm";
import { prisma } from "@/lib/prisma";

/** Configuracion del Kanban: la lee cualquier usuaria del CRM; solo dueño y administradores la guardan. */
export const dynamic = "force-dynamic";

async function accesoDelCrm() {
  const session = await auth();
  if (!session?.user?.id) return null;
  const access = await getClientWorkspaceAccessForUserCached(session.user.id);
  if (!access || !canAccessClientModule(access, "crm")) return null;
  return access;
}

export async function GET() {
  const access = await accesoDelCrm();
  if (!access) return NextResponse.json({ ok: false }, { status: 401 });
  const config = await leerKanbanConfig(access.workspaceId);
  // Etiquetas del negocio, para elegir la de un tablero. Si falla, el menu sigue sin esa lista.
  const etiquetas = await prisma.tag
    .findMany({ where: { workspaceId: access.workspaceId }, orderBy: { name: "asc" }, take: 200, select: { id: true, name: true } })
    .catch(() => []);
  return NextResponse.json({ ok: true, config, etiquetas });
}

export async function PUT(request: Request) {
  const access = await accesoDelCrm();
  if (!access) return NextResponse.json({ ok: false }, { status: 401 });

  let cuerpo: unknown = null;
  try {
    cuerpo = await request.json();
  } catch {
    cuerpo = null;
  }

  const decision = decidirGuardado({ esAdmin: esJefeDelNegocio(access), cuerpo });
  if (decision.status === 403) {
    return NextResponse.json({ ok: false, error: "Solo el dueño o un administrador puede cambiar esto." }, { status: 403 });
  }
  const config = await guardarKanbanConfig(access.workspaceId, decision.config);
  return NextResponse.json({ ok: true, config });
}

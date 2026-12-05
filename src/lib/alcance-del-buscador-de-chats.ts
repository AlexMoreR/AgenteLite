import type { Prisma } from "@prisma/client";
import { auth } from "@/auth";
import { canAccessClientModule, getClientWorkspaceAccessForUserCached } from "@/lib/client-workspace-access";
import { getVisibleChannelIds } from "@/lib/channel-visibility";
import { canalesQueMonitorea } from "@/lib/modo-monitoreo";
import { esSupervisora } from "@/lib/permisos-del-equipo";
import { whereEsMio } from "@/lib/chats-asignacion-compartida";

/*
  QUÉ CHATS PUEDE VER EL BUSCADOR de esta persona: las mismas reglas que /api/cliente/chats/list.
  El jefe y la supervisora, sus líneas; la que monitorea, las líneas que monitorea (con los
  teléfonos tapados); el resto, solo sus chats asignados. Nunca chats de contactos bloqueados.

  Lo usan las secciones del buscador que copian a WhatsApp: "Mensajes" (buscar-mensajes) y
  "Archivos" (buscar-archivos, Fotos y Enlaces).
*/

export type AlcanceDelBuscador =
  | { ok: false; status: 401 | 403 }
  | {
      ok: true;
      workspaceId: string;
      /** La persona monitorea: los teléfonos van tapados. */
      tapar: boolean;
      /** El filtro de las conversaciones que puede ver. */
      conversaciones: Prisma.ConversationWhereInput;
    };

export async function alcanceDelBuscadorDeChats(): Promise<AlcanceDelBuscador> {
  const session = await auth();
  if (!session?.user?.id || !session.user.role || !["ADMIN", "CLIENTE", "EMPLEADO"].includes(session.user.role)) {
    return { ok: false, status: 401 };
  }
  const access = await getClientWorkspaceAccessForUserCached(session.user.id);
  if (!access || !canAccessClientModule(access, "chats")) {
    return { ok: false, status: 403 };
  }

  const workspaceId = access.workspaceId;
  const esJefe = access.membershipRole === "OWNER" || access.membershipRole === "ADMIN";
  const [esSuper, monitoreadas, visibles] = await Promise.all([
    esJefe ? Promise.resolve(true) : esSupervisora(workspaceId, session.user.id),
    canalesQueMonitorea({ workspaceId, userId: session.user.id }),
    getVisibleChannelIds({ workspaceId, userId: session.user.id, esJefe }),
  ]);
  const esManager = esJefe || esSuper;
  const tapar = monitoreadas.length > 0;

  const deQuienSon: Prisma.ConversationWhereInput = tapar
    ? { channelId: { in: monitoreadas } }
    : esManager
      ? {}
      : whereEsMio(session.user.id);

  return {
    ok: true,
    workspaceId,
    tapar,
    conversaciones: {
      AND: [visibles ? { channelId: { in: visibles } } : {}, deQuienSon, { contact: { bloqueadoEn: null } }],
    },
  };
}

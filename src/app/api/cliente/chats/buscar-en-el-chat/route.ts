import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";

import { auth } from "@/auth";
import {
  CON_TILDE,
  LETRAS_PARA_BUSCAR_EN_EL_CHAT,
  RESULTADOS_EN_EL_CHAT,
  SIN_TILDE,
  contieneLoBuscado,
  fragmentoAlrededor,
  patronDeBusqueda,
} from "@/lib/buscar-en-el-chat";
import { getVisibleChannelIds } from "@/lib/channel-visibility";
import { idDeConversacionValido, puedeAbrirChatPorClave } from "@/lib/chats-acceso-por-enlace";
import { canAccessClientModule, getClientWorkspaceAccessForUserCached } from "@/lib/client-workspace-access";
import { canalesQueMonitorea } from "@/lib/modo-monitoreo";
import { esJefeDelNegocio } from "@/lib/permisos-del-crm";
import { esSupervisora } from "@/lib/permisos-del-equipo";
import { prisma } from "@/lib/prisma";

/*
  BUSCAR MENSAJES DENTRO DE UN CHAT (Alex, 29-dic-2026).

  Todo el historial guardado del chat, sin tope de dias: va por el indice de conversationId, asi que
  solo recorre los mensajes de ESE chat. Mira el texto y lo que se dijo en los audios. Los permisos
  son los mismos de abrir el chat (/live): si no lo puede abrir, no lo puede buscar.
*/

type Fila = {
  id: string;
  content: string | null;
  transcripcion: string | null;
  direction: string;
  createdAt: Date;
};

const coincide = (columna: Prisma.Sql, patron: string) =>
  Prisma.sql`translate(lower(${columna}), ${CON_TILDE}, ${SIN_TILDE}) LIKE ${patron}`;

export async function GET(request: Request) {
  const session = await auth();
  if (!session?.user?.id || !session.user.role || !["ADMIN", "CLIENTE", "EMPLEADO"].includes(session.user.role)) {
    return NextResponse.json({ ok: false, error: "No autorizado" }, { status: 401 });
  }
  const access = await getClientWorkspaceAccessForUserCached(session.user.id);
  if (!access || !canAccessClientModule(access, "chats")) {
    return NextResponse.json({ ok: false, error: "No autorizado" }, { status: 403 });
  }

  const params = new URL(request.url).searchParams;
  const [fuente, conversationId = ""] = (params.get("chatKey")?.trim() ?? "").split(":");
  if ((fuente !== "agent" && fuente !== "official") || !idDeConversacionValido(conversationId)) {
    return NextResponse.json({ ok: false, error: "Chat invalido" }, { status: 400 });
  }

  const workspaceId = access.workspaceId;
  const userId = session.user.id;
  const [canalesMonitoreados, esJefe, canalesVisibles] = await Promise.all([
    canalesQueMonitorea({ workspaceId, userId }),
    esJefeDelNegocio(access) ? Promise.resolve(true) : esSupervisora(workspaceId, userId),
    getVisibleChannelIds({ workspaceId, userId, esJefe: access.isOwner || access.role === "ADMIN" }),
  ]);
  const permitido = await puedeAbrirChatPorClave({
    workspaceId,
    userId,
    fuente,
    conversationId,
    esJefe,
    canalesVisibles,
    canalesMonitoreados,
  });
  if (!permitido) {
    return NextResponse.json({ ok: false, error: "Conversacion no encontrada" }, { status: 404 });
  }

  const q = (params.get("q") ?? "").trim().slice(0, 80);
  if (q.length < LETRAS_PARA_BUSCAR_EN_EL_CHAT) {
    return NextResponse.json({ ok: true, mensajes: [], hayMas: false });
  }
  const patron = patronDeBusqueda(q);

  const filas =
    fuente === "agent"
      ? await prisma.$queryRaw<Fila[]>`
          SELECT m."id", m."content", m."transcripcion", m."direction"::text AS "direction", m."createdAt"
          FROM "Message" m
          WHERE m."conversationId" = ${conversationId}
            AND m."workspaceId" = ${workspaceId}
            AND m."deletedAt" IS NULL
            AND m."isStatusBroadcast" = false
            AND m."type"::text <> 'SYSTEM'
            AND (${coincide(Prisma.sql`m."content"`, patron)} OR ${coincide(Prisma.sql`m."transcripcion"`, patron)})
          ORDER BY m."createdAt" DESC, m."id" DESC
          LIMIT ${RESULTADOS_EN_EL_CHAT + 1}
        `
      : await prisma.$queryRaw<Fila[]>`
          SELECT m."id", m."content", NULL::text AS "transcripcion", m."direction"::text AS "direction", m."createdAt"
          FROM "OfficialApiMessage" m
          WHERE m."conversationId" = ${conversationId}
            AND m."type"::text <> 'SYSTEM'
            AND ${coincide(Prisma.sql`m."content"`, patron)}
          ORDER BY m."createdAt" DESC, m."id" DESC
          LIMIT ${RESULTADOS_EN_EL_CHAT + 1}
        `;

  const mensajes = filas.slice(0, RESULTADOS_EN_EL_CHAT).map((fila) => {
    const enElTexto = contieneLoBuscado(fila.content, q);
    return {
      id: fila.id,
      fragmento: fragmentoAlrededor((enElTexto ? fila.content : fila.transcripcion) ?? "", q),
      esDeUnAudio: !enElTexto,
      deQuien: fila.direction === "INBOUND" ? ("cliente" as const) : ("nosotros" as const),
      createdAt: fila.createdAt.toISOString(),
    };
  });

  return NextResponse.json({ ok: true, mensajes, hayMas: filas.length > RESULTADOS_EN_EL_CHAT });
}

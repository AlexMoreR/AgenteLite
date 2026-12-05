import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { alcanceDelBuscadorDeChats } from "@/lib/alcance-del-buscador-de-chats";
import { cifrasParaBuscarElTelefono, DIAS_DE_MENSAJES_EN_LA_BUSQUEDA } from "@/lib/busqueda-de-chats";
import { enmascararSiEsTelefono, enmascararTelefono } from "@/lib/modo-monitoreo";
import { prisma } from "@/lib/prisma";
import { primerEnlace } from "@/lib/primer-enlace";

/*
  LA SECCIÓN "ARCHIVOS" DEL BUSCADOR DE CHATS, como la de WhatsApp (Alex, 05-dic-2026): Fotos y
  Enlaces.

  - `tipo=fotos`: las fotos de los chats, para la cuadrícula.
  - `tipo=enlaces`: los mensajes que traen un link.

  Con algo escrito (2 letras o más) se quedan las del chat cuyo nombre o número coincide, o las que
  lo dicen en el texto (el pie de la foto, o el link y lo que lo acompaña). Sin nada escrito, las
  últimas de todos los chats que esta persona ve. Solo los últimos 90 días, como "Mensajes".

  Las fotos que siguen en el servidor de WhatsApp (sin guardar) no se muestran: esa dirección vence
  y la cuadrícula se llenaría de cuadros rotos.
*/

const LETRAS_MINIMAS = 2;
const FOTOS = 60;
const ENLACES = 40;
const LARGO_DEL_TEXTO = 140;

export async function GET(request: Request) {
  const alcance = await alcanceDelBuscadorDeChats();
  if (!alcance.ok) {
    return NextResponse.json({ ok: false, error: "No autorizado" }, { status: alcance.status });
  }

  const url = new URL(request.url);
  const tipo = url.searchParams.get("tipo") === "enlaces" ? "enlaces" : "fotos";
  const q = (url.searchParams.get("q") ?? "").trim().slice(0, 80);
  const { workspaceId, tapar } = alcance;

  const coincidencias: Prisma.MessageWhereInput[] = [];
  if (q.length >= LETRAS_MINIMAS) {
    const telefonos = [q, ...cifrasParaBuscarElTelefono(q)];
    coincidencias.push(
      { content: { contains: q, mode: "insensitive" } },
      { conversation: { contact: { name: { contains: q, mode: "insensitive" } } } },
      ...telefonos.map((cifras) => ({ conversation: { contact: { phoneNumber: { contains: cifras } } } })),
    );
  }

  const desde = new Date(Date.now() - DIAS_DE_MENSAJES_EN_LA_BUSQUEDA * 24 * 60 * 60 * 1000);
  const delTipo: Prisma.MessageWhereInput =
    tipo === "fotos"
      ? {
          type: "IMAGE",
          mediaUrl: { not: null },
          NOT: [{ mediaUrl: { contains: "whatsapp.net" } }, { mediaUrl: { startsWith: "data:" } }],
        }
      : { content: { contains: "http", mode: "insensitive" } };

  const filas = await prisma.message.findMany({
    where: {
      workspaceId,
      createdAt: { gte: desde },
      deletedAt: null,
      isStatusBroadcast: false,
      AND: [delTipo, coincidencias.length > 0 ? { OR: coincidencias } : {}],
      conversation: alcance.conversaciones,
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: tipo === "fotos" ? FOTOS : ENLACES,
    select: {
      id: true,
      content: true,
      mediaUrl: true,
      createdAt: true,
      direction: true,
      conversationId: true,
      conversation: {
        select: { contact: { select: { name: true, phoneNumber: true, avatarUrl: true } } },
      },
    },
  });

  const archivos = filas.flatMap((fila) => {
    const enlace = tipo === "enlaces" ? primerEnlace(fila.content ?? "") : null;
    const direccion = tipo === "fotos" ? fila.mediaUrl : enlace;
    if (!direccion) return [];
    const contacto = fila.conversation.contact;
    const nombre = contacto.name?.trim() || contacto.phoneNumber;
    const texto = (fila.content ?? "").replace(/\s+/g, " ").trim();
    return [
      {
        id: fila.id,
        chatKey: `agent:${fila.conversationId}`,
        nombre: tapar ? enmascararSiEsTelefono(nombre) : nombre,
        telefono: tapar ? enmascararTelefono(contacto.phoneNumber) : contacto.phoneNumber,
        avatarUrl: contacto.avatarUrl ?? null,
        url: direccion,
        texto: texto.length > LARGO_DEL_TEXTO ? `${texto.slice(0, LARGO_DEL_TEXTO)}…` : texto,
        deQuien: fila.direction === "INBOUND" ? ("cliente" as const) : ("nosotros" as const),
        createdAt: fila.createdAt.toISOString(),
      },
    ];
  });

  return NextResponse.json({ ok: true, archivos });
}

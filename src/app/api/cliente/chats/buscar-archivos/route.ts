import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { alcanceDelBuscadorDeChats } from "@/lib/alcance-del-buscador-de-chats";
import { cifrasParaBuscarElTelefono, DIAS_DE_MENSAJES_EN_LA_BUSQUEDA } from "@/lib/busqueda-de-chats";
import { enmascararSiEsTelefono, enmascararTelefono } from "@/lib/modo-monitoreo";
import { prisma } from "@/lib/prisma";
import { primerEnlace } from "@/lib/primer-enlace";

/*
  LA SECCIÓN "ARCHIVOS" DEL BUSCADOR DE CHATS, como la de WhatsApp (Alex, 05-dic-2026): Fotos,
  Enlaces, Videos, Documentos y Audio. (GIF y Encuestas no: el CRM no los guarda como tipo aparte.)

  - `tipo=fotos` / `tipo=videos`: para la cuadrícula.
  - `tipo=enlaces`: los mensajes que traen un link.
  - `tipo=documentos` / `tipo=audios`: en lista.

  Con algo escrito (2 letras o más) se quedan las del chat cuyo nombre o número coincide, o las que
  lo dicen en el texto (el pie de la foto o del video, el nombre del documento, el link y lo que lo
  acompaña, o lo que se dijo en el audio). Sin nada escrito, las
  últimas de todos los chats que esta persona ve. Solo los últimos 90 días, como "Mensajes".

  Las fotos que siguen en el servidor de WhatsApp (sin guardar) no se muestran: esa dirección vence
  y la cuadrícula se llenaría de cuadros rotos.
*/

const LETRAS_MINIMAS = 2;
const LARGO_DEL_TEXTO = 140;

const TIPOS = ["fotos", "enlaces", "videos", "documentos", "audios"] as const;
type Tipo = (typeof TIPOS)[number];
const CUANTOS: Record<Tipo, number> = { fotos: 60, videos: 45, enlaces: 40, documentos: 40, audios: 40 };
const TIPO_DEL_MENSAJE = { fotos: "IMAGE", videos: "VIDEO", documentos: "DOCUMENT", audios: "AUDIO" } as const;

function tipoPedido(valor: string | null): Tipo {
  return TIPOS.find((tipo) => tipo === valor) ?? "fotos";
}

export async function GET(request: Request) {
  const alcance = await alcanceDelBuscadorDeChats();
  if (!alcance.ok) {
    return NextResponse.json({ ok: false, error: "No autorizado" }, { status: alcance.status });
  }

  const url = new URL(request.url);
  const tipo = tipoPedido(url.searchParams.get("tipo"));
  const q = (url.searchParams.get("q") ?? "").trim().slice(0, 80);
  const { workspaceId, tapar } = alcance;

  const coincidencias: Prisma.MessageWhereInput[] = [];
  if (q.length >= LETRAS_MINIMAS) {
    const telefonos = [q, ...cifrasParaBuscarElTelefono(q)];
    coincidencias.push(
      { content: { contains: q, mode: "insensitive" } },
      ...(tipo === "audios" ? [{ transcripcion: { contains: q, mode: "insensitive" as const } }] : []),
      { conversation: { contact: { name: { contains: q, mode: "insensitive" } } } },
      ...telefonos.map((cifras) => ({ conversation: { contact: { phoneNumber: { contains: cifras } } } })),
    );
  }

  const desde = new Date(Date.now() - DIAS_DE_MENSAJES_EN_LA_BUSQUEDA * 24 * 60 * 60 * 1000);
  const delTipo: Prisma.MessageWhereInput =
    tipo === "enlaces"
      ? { content: { contains: "http", mode: "insensitive" } }
      : {
          type: TIPO_DEL_MENSAJE[tipo],
          mediaUrl: { not: null },
          NOT: [{ mediaUrl: { contains: "whatsapp.net" } }, { mediaUrl: { startsWith: "data:" } }],
        };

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
    take: CUANTOS[tipo],
    select: {
      id: true,
      content: true,
      transcripcion: true,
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
    const direccion = tipo === "enlaces" ? enlace : fila.mediaUrl;
    if (!direccion) return [];
    const contacto = fila.conversation.contact;
    const nombre = contacto.name?.trim() || contacto.phoneNumber;
    // Del audio se muestra lo que se dijo (si ya se transcribió).
    const crudo = tipo === "audios" ? fila.transcripcion ?? "" : fila.content ?? "";
    const texto = crudo.replace(/\s+/g, " ").trim();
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

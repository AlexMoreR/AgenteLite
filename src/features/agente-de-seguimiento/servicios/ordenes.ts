import { Prisma } from "@prisma/client";

import { hoyEnBogota } from "@/features/agentes-de-area/dominio/reglas";
import { createFollow } from "@/features/seguimientos/services/follows";
import { revisarPuertaDelAgente } from "@/features/seguimientos/dominio/seguimiento-que-escucha";
import { redactarSeguimientoDelAgente } from "@/features/seguimientos/services/seguimiento-que-escucha";
import { PREFIJO_FOLLOW_DE_ORDEN } from "@/lib/anti-bloqueo/reglas";
import { marcarEnvioAutomatico } from "@/lib/anti-bloqueo/servicio";
import { WHERE_CHAT_ABIERTO } from "@/lib/chat-resuelto-sql";
import { llamarIA } from "@/lib/ia-claude";
import { prisma } from "@/lib/prisma";

import { enHorarioLaboral, esNumeroDePrueba, horaDeSalida, inicioDelDiaEnBogota } from "../dominio/calendario";
import {
  candadoDeLaOrden,
  CHATS_POR_ORDEN,
  esElProducto,
  esLaAsesora,
  estadoDelMensaje,
  filtrosPorPalabras,
  horaDelMensaje,
  instanteDelDia,
  juntarFiltros,
  leerFiltrosDeLaIA,
  numerosDeLaOrden,
  ORDEN_MAXIMA,
  pedidoDeLosFiltros,
  SIN_FILTROS,
  textoDelFreno,
  textoDeLosFiltros,
  VIGENCIA_DE_LA_VISTA_PREVIA_MS,
  type ChatParaLaOrden,
  type EstadoDelMensaje,
  type FiltrosDeLaOrden,
  type NumerosDeLaOrden,
} from "../dominio/ordenes";
import { conRespuestaATiempo } from "../dominio/respuesta-a-tiempo";
import { toqueDeOrden } from "../dominio/tiempos";
import { AJUSTE_INSTRUCCIONES, AJUSTE_TIEMPOS, leerHorarioDelAgente, leerTiemposDelAgente, leerVersionDelAjuste } from "./ajustes";
import { agenteDeSeguimientoActivo } from "./candidatos";
import { revisarTextosAlEnviar } from "@/features/seguimientos/services/revisor-al-enviar";
import { contactosConOrdenEnCamino, frenoDelChat, mandarYGuardar } from "./ejecutar";
import { etapaDeLaConversacion } from "./etapa";
import { chatsResueltosPorElAgente, resolverTrasElToque } from "./resolver-el-chat";

/**
 * AGENTE DE SEGUIMIENTOS: las ÓRDENES del dueño por MCP (pedido de Alexander, 18-dic-2026). Las reglas, en dominio/ordenes.ts.
 *
 *  1. `prepararOrden` (confirmado=false): busca a quién, mira los candados y la IA escribe el texto de cada chat. Se guarda como
 *     VISTA_PREVIA: no manda nada ni programa nada.
 *  2. `confirmarOrden` (confirmado=true): programa ESOS textos en el sistema de seguimientos de siempre (un Follow por chat, que
 *     se ve en "Ver seguimientos" y se puede cancelar ahí).
 *  3. `enviarMensajeDeOrden`: lo llama el reloj de los seguimientos (follows.ts) cuando le toca a cada uno; vuelve a mirar
 *     TODOS los candados y deja la fila en SeguimientoDelAgente: por eso cuenta como el mensaje del día y la revisión de
 *     respuestas de siempre marca si respondió y si quedó caliente.
 */

const MS_DIA = 86_400_000;
const REDACCIONES_A_LA_VEZ = 8;
/** Una llamada por MCP no puede tardar minutos: lo que no alcance se termina llamando otra vez con el número de la orden. */
const PLAZO_PARA_REDACTAR_MS = 45_000;
const CHATS_A_MIRAR = 1_500;

export const VISTA_PREVIA = "VISTA_PREVIA";
export const PROGRAMADA = "PROGRAMADA";

const nombreDe = (nombre: string | null | undefined, telefono: string | null | undefined) => nombre?.trim() || telefono?.trim() || "Sin nombre";
const mensajeDe = (error: unknown) => (error instanceof Error ? error.message : String(error));

/* ------------------------------------------------------------------------------------------------
   A quién
------------------------------------------------------------------------------------------------ */

type ChatDeLaOrden = {
  conversationId: string;
  contactId: string;
  channelId: string | null;
  instancia: string | null;
  telefono: string | null;
  cliente: string;
  asesoraUserId: string | null;
  asesoraNombre: string | null;
  productos: Array<string | null>;
  producto: string | null;
  llegoEn: Date;
  ultimaFoto: Date | null;
  datos: ChatParaLaOrden;
};

type Ultimos = { conversationId: string; ultimoCliente: Date | null; ultimaAsesora: Date | null; ultimaFoto: Date | null; ultimaDireccion: string | null };

/** Lo que se sabe de cada chat para decidir (solo lee). `sinMirarOrdenes`: al mandar, la propia orden no cuenta como "otra". */
async function leerChats(workspaceId: string, where: Prisma.ConversationWhereInput, ahora: Date, sinMirarOrdenes = false): Promise<ChatDeLaOrden[]> {
  const chats = await prisma.conversation.findMany({
    where: { AND: [{ workspaceId }, where] },
    orderBy: { lastMessageAt: "desc" },
    take: CHATS_A_MIRAR,
    select: {
      id: true,
      contactId: true,
      channelId: true,
      startedAt: true,
      assignedToUserId: true,
      seguimientosApagados: true,
      activeProductContext: true,
      contact: { select: { crmStage: true, name: true, phoneNumber: true } },
      assignedTo: { select: { name: true } },
      channel: { select: { purpose: true, evolutionInstanceName: true } },
    },
  });
  if (chats.length === 0) return [];
  const ids = chats.map((chat) => chat.id);
  const contactos = [...new Set(chats.map((chat) => chat.contactId))];
  const idDelProducto = (contexto: unknown) => {
    const id = (contexto as { productId?: unknown } | null)?.productId;
    return typeof id === "string" && id ? id : null;
  };
  const idsDeProductos = [...new Set(chats.map((chat) => idDelProducto(chat.activeProductContext)).filter((id): id is string => id !== null))];

  const [ultimos, leads, ventas, deHoy, enCamino, productos] = await Promise.all([
    prisma.$queryRaw<Ultimos[]>(Prisma.sql`
      SELECT c."id" AS "conversationId",
             MAX(m."createdAt") FILTER (WHERE m."direction" = 'INBOUND') AS "ultimoCliente",
             MAX(m."createdAt") FILTER (
               WHERE m."direction" = 'OUTBOUND'
                 AND (m."rawPayload"->>'source' = 'manual'
                      OR (m."rawPayload"->>'source' = 'instance' AND m."createdAt" >= c."startedAt" + interval '1 minute'))
             ) AS "ultimaAsesora",
             MAX(m."createdAt") FILTER (WHERE m."direction" = 'OUTBOUND' AND m."type" IN ('IMAGE', 'VIDEO')) AS "ultimaFoto",
             (array_agg(m."direction"::text ORDER BY m."createdAt" DESC))[1] AS "ultimaDireccion"
        FROM public."Conversation" c
        JOIN public."Message" m ON m."conversationId" = c."id"
       WHERE c."id" IN (${Prisma.join(ids)})
         AND m."type" <> 'SYSTEM' AND m."deletedAt" IS NULL AND m."isStatusBroadcast" = false
       GROUP BY c."id"
    `),
    prisma.embudoLead.findMany({
      where: { conversationId: { in: ids } },
      select: { conversationId: true, productoInteres: true, productoActual: true, accion: true, entradaEn: true },
    }),
    prisma.ventaDePauta.findMany({ where: { workspaceId, contactId: { in: contactos } }, select: { contactId: true } }),
    prisma.seguimientoDelAgente.findMany({
      where: {
        workspaceId,
        conversationId: { in: ids },
        OR: [
          { estado: "ENVIADO", creadoEn: { gte: inicioDelDiaEnBogota(ahora) } },
          // Uno que se está redactando o mandando en este momento también cuenta.
          { estado: "PROPUESTO", creadoEn: { gte: new Date(ahora.getTime() - 10 * 60_000) } },
        ],
      },
      select: { conversationId: true },
    }),
    sinMirarOrdenes ? Promise.resolve(new Set<string>()) : contactosConOrdenEnCamino(workspaceId),
    idsDeProductos.length ? prisma.product.findMany({ where: { workspaceId, id: { in: idsDeProductos } }, select: { id: true, name: true } }) : Promise.resolve([]),
  ]);
  const ultimosDe = new Map(ultimos.map((fila) => [fila.conversationId, fila]));
  const leadDe = new Map(leads.map((lead) => [lead.conversationId, lead]));
  const conVenta = new Set(ventas.map((venta) => venta.contactId));
  const hoy = new Set(deHoy.map((fila) => fila.conversationId));
  const nombreDelProducto = new Map(productos.map((p) => [p.id, p.name]));
  const fecha = (valor: Date | null | undefined) => (valor ? new Date(valor) : null);

  return chats.map((chat) => {
    const dichos = ultimosDe.get(chat.id);
    const lead = leadDe.get(chat.id);
    const activo = nombreDelProducto.get(idDelProducto(chat.activeProductContext) ?? "") ?? null;
    const delLead = lead?.productoInteres ?? lead?.productoActual ?? null;
    return {
      conversationId: chat.id,
      contactId: chat.contactId,
      channelId: chat.channelId,
      instancia: chat.channel?.evolutionInstanceName ?? null,
      telefono: chat.contact.phoneNumber,
      cliente: nombreDe(chat.contact.name, chat.contact.phoneNumber),
      asesoraUserId: chat.assignedToUserId,
      asesoraNombre: chat.assignedTo?.name ?? null,
      productos: [activo, delLead],
      producto: delLead ?? activo,
      llegoEn: lead?.entradaEn ?? chat.startedAt,
      ultimaFoto: fecha(dichos?.ultimaFoto),
      datos: {
        ultimoDeLaClienta: fecha(dichos?.ultimoCliente),
        ultimaDireccion: dichos?.ultimaDireccion ?? null,
        ultimaAsesora: fecha(dichos?.ultimaAsesora),
        etapa: chat.contact.crmStage,
        ventaPagada: conVenta.has(chat.contactId),
        accion: lead?.accion ?? null,
        seguimientosApagados: chat.seguimientosApagados,
        yaRecibioHoy: hoy.has(chat.id),
        tieneOtraOrden: enCamino.has(chat.contactId),
        lineaDeVentasConectada: chat.channel?.purpose === "SALES" && Boolean(chat.channel.evolutionInstanceName),
        conTelefono: Boolean(chat.contact.phoneNumber?.trim()),
      },
    };
  });
}

/** Los chats que cumplen los filtros de la orden (sin mirar todavía los candados). Los leads más nuevos primero. */
async function buscarChats(workspaceId: string, filtros: FiltrosDeLaOrden, ahora: Date): Promise<ChatDeLaOrden[]> {
  if (filtros.chats.length) {
    const numeros = filtros.chats.map((c) => c.replace(/^#/, "")).filter((c) => /^\d{1,7}$/.test(c)).map(Number);
    const telefonos = filtros.chats.map((c) => c.replace(/[\s+()-]/g, "")).filter((c) => /^\d{10,15}$/.test(c)).map((c) => c.slice(-10));
    return leerChats(
      workspaceId,
      {
        channel: { purpose: "SALES" },
        OR: [
          { id: { in: filtros.chats } },
          ...(numeros.length ? [{ numero: { in: numeros } }] : []),
          ...telefonos.map((t) => ({ contact: { phoneNumber: { endsWith: t } } })),
        ],
      },
      ahora,
    );
  }
  const { perdidoDias } = await leerTiemposDelAgente(workspaceId);
  const ventana = new Date(ahora.getTime() - (perdidoDias + 2) * MS_DIA);
  const desde = filtros.desde ? instanteDelDia(filtros.desde) : null;
  const hasta = filtros.hasta ? instanteDelDia(filtros.hasta, true) : null;
  const resueltos = await chatsResueltosPorElAgente(workspaceId, desde && desde < ventana ? desde : ventana);
  const chats = await leerChats(
    workspaceId,
    {
      channel: { purpose: "SALES" },
      lastMessageAt: { gte: desde ?? ventana },
      ...(filtros.etapa ? { contact: { crmStage: filtros.etapa } } : {}),
      OR: [WHERE_CHAT_ABIERTO, ...(resueltos.size ? [{ id: { in: [...resueltos] } }] : [])],
    },
    ahora,
  );
  const vistos = new Set<string>();
  return chats
    .filter((chat) => {
      if (desde && chat.llegoEn < desde) return false;
      if (hasta && chat.llegoEn >= hasta) return false;
      if (filtros.asesora && !esLaAsesora(filtros.asesora, chat.asesoraNombre)) return false;
      if (filtros.producto && esElProducto(filtros.producto, chat.productos) === false) return false;
      const { ultimoDeLaClienta, ultimaDireccion } = chat.datos;
      // Todas las órdenes son para las que NO respondieron: lo último del chat es nuestro.
      if (!ultimoDeLaClienta || ultimaDireccion !== "OUTBOUND") return false;
      if (filtros.conFotos && !(chat.ultimaFoto && chat.ultimaFoto > ultimoDeLaClienta)) return false;
      return true;
    })
    .sort((a, b) => b.llegoEn.getTime() - a.llegoEn.getTime())
    .filter((chat) => (vistos.has(chat.contactId) ? false : Boolean(vistos.add(chat.contactId))));
}

async function entenderLaOrden(workspaceId: string, orden: string, hoy: string): Promise<FiltrosDeLaOrden> {
  try {
    const pedido = pedidoDeLosFiltros(orden, hoy);
    const respuesta = await llamarIA({
      workspaceId,
      origen: "agente-de-seguimiento-orden",
      sistema: pedido.sistema,
      usuario: pedido.usuario,
      json: true,
      temperatura: 0,
      maxTokens: 300,
      sinPensar: true,
      timeoutMs: 12_000,
    });
    const leidos = leerFiltrosDeLaIA(respuesta?.texto, hoy);
    if (leidos) return leidos;
  } catch (error) {
    console.warn("[agente-de-seguimiento] no se pudo leer la orden con IA; se usa lo básico", { workspaceId, error: mensajeDe(error) });
  }
  return filtrosPorPalabras(orden, hoy);
}

/* ------------------------------------------------------------------------------------------------
   1. La vista previa
------------------------------------------------------------------------------------------------ */

export type VistaPreviaDeLaOrden = {
  numero: number;
  orden: string;
  entendi: string;
  seEscribe: Array<{ conversationId: string; cliente: string; texto: string }>;
  noSeEscribe: Array<{ conversationId: string; cliente: string; motivo: string }>;
  /** Chats a los que todavía no se les alcanzó a escribir el texto. */
  faltanPorRedactar: number;
  /** Chats que cumplen la orden pero no cupieron en el tope. */
  fueraDelTope: number;
  agentePrendido: boolean;
};

export async function prepararOrden(input: {
  workspaceId: string;
  userId: string;
  quien: string;
  orden: string;
  filtros: Partial<FiltrosDeLaOrden>;
  ahora?: Date;
}): Promise<VistaPreviaDeLaOrden> {
  const ahora = input.ahora ?? new Date();
  const { workspaceId } = input;
  const orden = input.orden.trim();
  if (!orden) throw new Error("Falta la orden.");
  if (orden.length > ORDEN_MAXIMA) throw new Error(`La orden es muy larga (máximo ${ORDEN_MAXIMA} caracteres).`);

  // Con lista de chats no hay nada que entender: son esos.
  const entendidos = juntarFiltros(input.filtros.chats?.length ? SIN_FILTROS : await entenderLaOrden(workspaceId, orden, hoyEnBogota(ahora)), input.filtros);
  const encontrados = await buscarChats(workspaceId, entendidos, ahora);
  const conMotivo = encontrados.map((chat) => ({ chat, motivo: candadoDeLaOrden(chat.datos, ahora) }));
  const libres = conMotivo.filter((c) => c.motivo === null);
  const elegidos = libres.slice(0, CHATS_POR_ORDEN);
  const fueraDelTope = libres.length - elegidos.length;

  const guardada = await prisma.ordenDeSeguimiento.create({
    data: {
      workspaceId,
      userId: input.userId,
      quien: input.quien,
      orden,
      filtros: { ...entendidos, fueraDelTope } as unknown as Prisma.InputJsonValue,
      versionInstrucciones: await leerVersionDelAjuste(workspaceId, AJUSTE_INSTRUCCIONES),
      mensajes: {
        create: [...elegidos, ...conMotivo.filter((c) => c.motivo !== null)].map(({ chat, motivo }) => ({
          workspaceId,
          conversationId: chat.conversationId,
          contactId: chat.contactId,
          channelId: chat.channelId,
          cliente: chat.cliente,
          motivo,
          inicioDelSilencio: chat.datos.ultimoDeLaClienta ?? ahora,
        })),
      },
    },
    select: { numero: true },
  });
  return terminarVistaPrevia({ workspaceId, numero: guardada.numero, ahora });
}

/** Escribe los textos que falten de una vista previa (hasta el plazo) y la devuelve. No manda nada. */
export async function terminarVistaPrevia(input: { workspaceId: string; numero: number; ahora?: Date }): Promise<VistaPreviaDeLaOrden> {
  const { workspaceId } = input;
  const ahora = input.ahora ?? new Date();
  const orden = await leerVistaPrevia(workspaceId, input.numero, ahora);
  const limite = Date.now() + PLAZO_PARA_REDACTAR_MS;
  const faltan = orden.mensajes.filter((m) => m.texto === null && m.motivo === null);
  const telefonos = await telefonosDe(workspaceId, faltan);
  let siguiente = 0;
  const obrero = async () => {
    while (siguiente < faltan.length && Date.now() < limite) {
      const mensaje = faltan[siguiente];
      siguiente += 1;
      const resultado = await redactarUno(workspaceId, orden.orden, { ...mensaje, telefono: telefonos.get(mensaje.contactId) ?? null }, ahora);
      // Solo si sigue siendo vista previa: un texto tardío no toca una orden ya confirmada.
      await prisma.mensajeDeOrden.updateMany({ where: { id: mensaje.id, texto: null, motivo: null, orden: { estado: VISTA_PREVIA } }, data: resultado });
    }
  };
  await Promise.all(Array.from({ length: REDACCIONES_A_LA_VEZ }, obrero));

  const lista = await leerVistaPrevia(workspaceId, input.numero, ahora);
  const filtros = lista.filtros as (FiltrosDeLaOrden & { fueraDelTope?: number }) | null;
  return {
    numero: lista.numero,
    orden: lista.orden,
    entendi: filtros ? textoDeLosFiltros(filtros) : "",
    seEscribe: lista.mensajes.filter((m) => m.texto !== null).map((m) => ({ conversationId: m.conversationId, cliente: m.cliente, texto: m.texto as string })),
    noSeEscribe: lista.mensajes.filter((m) => m.texto === null && m.motivo !== null).map((m) => ({ conversationId: m.conversationId, cliente: m.cliente, motivo: m.motivo as string })),
    faltanPorRedactar: lista.mensajes.filter((m) => m.texto === null && m.motivo === null).length,
    fueraDelTope: filtros?.fueraDelTope ?? 0,
    agentePrendido: await agenteDeSeguimientoActivo(workspaceId),
  };
}

async function telefonosDe(workspaceId: string, mensajes: ReadonlyArray<{ contactId: string }>): Promise<Map<string, string | null>> {
  if (mensajes.length === 0) return new Map();
  const contactos = await prisma.contact.findMany({ where: { workspaceId, id: { in: mensajes.map((m) => m.contactId) } }, select: { id: true, phoneNumber: true } });
  return new Map(contactos.map((c) => [c.id, c.phoneNumber]));
}

async function leerVistaPrevia(workspaceId: string, numero: number, ahora: Date) {
  const orden = await prisma.ordenDeSeguimiento.findFirst({ where: { workspaceId, numero }, include: { mensajes: { orderBy: { id: "asc" } } } });
  if (!orden) throw new Error(`No existe la orden ${numero}.`);
  if (orden.estado !== VISTA_PREVIA) throw new Error(`La orden ${numero} ya se confirmó. Mira su resultado con ver_ordenes_del_agente_de_seguimientos.`);
  if (ahora.getTime() - orden.creadaEn.getTime() > VIGENCIA_DE_LA_VISTA_PREVIA_MS) throw new Error(`La vista previa de la orden ${numero} ya venció (vale 2 horas). Da la orden otra vez.`);
  return orden;
}

async function redactarUno(
  workspaceId: string,
  orden: string,
  mensaje: { conversationId: string; contactId: string; channelId: string | null; telefono: string | null },
  ahora: Date,
): Promise<{ texto: string } | { motivo: string }> {
  try {
    // Lo que se corre solo (horario, espaciado entre mensajes) no es motivo para dejarla por fuera.
    const freno = await frenoDelChat(workspaceId, mensaje, ahora);
    if (freno && !freno.reprogramarPara && freno.motivo !== "fuera_de_horario") return { motivo: textoDelFreno(freno.motivo) };
    const redactado = await redactarSeguimientoDelAgente({ workspaceId, conversationId: mensaje.conversationId, etapa: 2, puedeMandarFoto: false, orden });
    if (!redactado.enviar) return { motivo: redactado.motivo };
    return redactado.texto.trim() ? { texto: redactado.texto.trim() } : { motivo: "la IA no escribió texto" };
  } catch (error) {
    console.warn("[agente-de-seguimiento] no se pudo redactar el mensaje de una orden", { conversationId: mensaje.conversationId, error: mensajeDe(error) });
    return { motivo: "no se pudo escribir el mensaje" };
  }
}

/* ------------------------------------------------------------------------------------------------
   2. Confirmar: programar en el sistema de seguimientos
------------------------------------------------------------------------------------------------ */

export type OrdenProgramada = {
  numero: number;
  programados: Array<{ conversationId: string; cliente: string; texto: string; sale: Date }>;
  noProgramados: Array<{ cliente: string; motivo: string }>;
};

export async function confirmarOrden(input: { workspaceId: string; numero: number; quitar?: string[]; ahora?: Date }): Promise<OrdenProgramada> {
  const { workspaceId, numero } = input;
  const ahora = input.ahora ?? new Date();
  if (!(await agenteDeSeguimientoActivo(workspaceId))) throw new Error("El agente de seguimientos está apagado: no se programó nada. Primero hay que prenderlo en su pantalla.");
  const orden = await leerVistaPrevia(workspaceId, numero, ahora);
  if (orden.mensajes.some((m) => m.texto === null && m.motivo === null)) {
    throw new Error("Faltan mensajes por escribir en la vista previa: no se programó nada. Llama otra vez con numero_de_orden y confirmado=false para terminarla y leérsela a la persona.");
  }
  const quitar = new Set(input.quitar ?? []);
  const desconocidos = [...quitar].filter((id) => !orden.mensajes.some((m) => m.conversationId === id));
  if (desconocidos.length) throw new Error(`No están en la orden ${numero}: ${desconocidos.join(", ")}. No se programó nada.`);
  const aMandar = orden.mensajes.filter((m) => m.texto !== null && !quitar.has(m.conversationId));
  if (aMandar.length === 0) throw new Error(`La orden ${numero} no tiene mensajes para mandar: no se programó nada.`);

  // Una sola vez: si dos llamadas confirman a la vez, la segunda no encuentra la vista previa.
  const tomada = await prisma.ordenDeSeguimiento.updateMany({ where: { id: orden.id, estado: VISTA_PREVIA }, data: { estado: PROGRAMADA, confirmadaEn: ahora } });
  if (tomada.count === 0) throw new Error(`La orden ${numero} ya se había confirmado.`);
  if (quitar.size) {
    await prisma.mensajeDeOrden.updateMany({ where: { ordenId: orden.id, conversationId: { in: [...quitar] } }, data: { texto: null, motivo: "la quitaron de la orden" } });
  }

  const [telefonos, horario] = await Promise.all([telefonosDe(workspaceId, aMandar), leerHorarioDelAgente(workspaceId)]);
  const resultado: OrdenProgramada = { numero, programados: [], noProgramados: [] };
  for (const mensaje of aMandar) {
    const texto = mensaje.texto as string;
    const sale = horaDelMensaje(ahora, resultado.programados.length, telefonos.get(mensaje.contactId) ?? null, horario);
    try {
      const follow = await createFollow({
        workspaceId,
        contactId: mensaje.contactId,
        channelId: mensaje.channelId,
        name: `${PREFIJO_FOLLOW_DE_ORDEN} #${numero}`,
        timeType: "MINUTES",
        timeValue: Math.max(1, Math.round((sale.getTime() - ahora.getTime()) / 60_000)),
        messageType: "TEXT",
        content: texto,
        executeAt: sale,
        // Si la clienta escribe antes de que salga, el webhook lo cancela.
        cancelOnActivity: true,
      });
      if (!follow) throw new Error("no se pudo programar");
      await prisma.mensajeDeOrden.update({ where: { id: mensaje.id }, data: { followId: follow.id } });
      resultado.programados.push({ conversationId: mensaje.conversationId, cliente: mensaje.cliente, texto, sale });
    } catch (error) {
      console.error("[agente-de-seguimiento] no se pudo programar un mensaje de una orden", { numero, conversationId: mensaje.conversationId, error: mensajeDe(error) });
      await prisma.mensajeDeOrden.update({ where: { id: mensaje.id }, data: { motivo: "no se pudo programar" } }).catch(() => null);
      resultado.noProgramados.push({ cliente: mensaje.cliente, motivo: "no se pudo programar" });
    }
  }
  return resultado;
}

/* ------------------------------------------------------------------------------------------------
   3. Enviar (lo llama el reloj de los seguimientos)
------------------------------------------------------------------------------------------------ */

export type SalidaDeLaOrden = { resultado: "enviado" } | { resultado: "cancelado"; motivo: string } | { resultado: "reprogramado"; para: Date };

const cancelar = (motivo: string): SalidaDeLaOrden => ({ resultado: "cancelado", motivo });

/** Manda el mensaje de una orden si todos los candados lo dejan. Nunca lanza: un error cancela ese mensaje y no frena a los demás. */
export async function enviarMensajeDeOrden(input: { followId: string; workspaceId: string; texto: string | null; ahora?: Date }): Promise<SalidaDeLaOrden> {
  try {
    return await enviar(input);
  } catch (error) {
    console.error("[agente-de-seguimiento] falló el mensaje de una orden", { followId: input.followId, error: mensajeDe(error) });
    return cancelar(`no salió: ${mensajeDe(error)}`.slice(0, 300));
  }
}

async function enviar(input: { followId: string; workspaceId: string; texto: string | null; ahora?: Date }): Promise<SalidaDeLaOrden> {
  const { workspaceId, followId } = input;
  const ahora = input.ahora ?? new Date();
  const mensaje = await prisma.mensajeDeOrden.findUnique({ where: { followId }, include: { orden: { select: { numero: true, confirmadaEn: true } } } });
  if (!mensaje || mensaje.workspaceId !== workspaceId) {
    // Recién creado: puede faltar un instante para que la orden quede enlazada.
    const follow = await prisma.follow.findUnique({ where: { id: followId }, select: { createdAt: true } });
    const reciente = follow && ahora.getTime() - follow.createdAt.getTime() < 5 * 60_000;
    return reciente ? { resultado: "reprogramado", para: new Date(ahora.getTime() + 60_000) } : cancelar("la orden ya no existe");
  }
  const texto = input.texto?.trim();
  if (!texto) return cancelar("el mensaje está vacío");
  if (!(await agenteDeSeguimientoActivo(workspaceId))) return cancelar("el agente de seguimientos está apagado");

  const [chat] = await leerChats(workspaceId, { id: mensaje.conversationId }, ahora, true);
  if (!chat) return cancelar("el chat ya no existe");
  // El horario del negocio en este momento (si lo cambiaron después de confirmar la orden, vale el nuevo).
  const horario = await leerHorarioDelAgente(workspaceId);
  if (!enHorarioLaboral(ahora, horario) && !esNumeroDePrueba(chat.telefono)) return { resultado: "reprogramado", para: horaDeSalida(ahora, horario) };
  const { ultimoDeLaClienta, ultimaAsesora } = chat.datos;
  if (ultimoDeLaClienta && ultimoDeLaClienta.getTime() > mensaje.inicioDelSilencio.getTime()) return cancelar("la clienta escribió antes de que saliera");
  const motivo = candadoDeLaOrden(chat.datos, ahora);
  if (motivo) return cancelar(motivo);
  if (ultimaAsesora && ultimaAsesora.getTime() > (mensaje.orden.confirmadaEn ?? mensaje.creadoEn).getTime()) return cancelar("la asesora le escribió después de la orden");
  // La puerta de siempre, también por si alguien editó el texto ya programado: ni envío gratis, ni pagos, ni promesas.
  const problemas = revisarPuertaDelAgente(texto, "");
  if (problemas.length) return cancelar(`el texto no pasa la revisión: ${problemas[0]}`.slice(0, 300));
  const problema = await revisarTextosAlEnviar({ workspaceId, contactId: chat.contactId, textos: [texto], fotosYCiudad: { esOrden: true } });
  if (problema) return cancelar(`el texto no pasa la revisión: ${problema}`.slice(0, 300));
  const freno = await frenoDelChat(workspaceId, chat, ahora);
  if (freno?.reprogramarPara) return { resultado: "reprogramado", para: freno.reprogramarPara };
  if (freno) return cancelar(textoDelFreno(freno.motivo));

  const toque = toqueDeOrden(mensaje.orden.numero);
  const [{ etapa: etapaDelChat }, versionInstrucciones, versionTiempos] = await Promise.all([
    etapaDeLaConversacion(workspaceId, chat.conversationId),
    leerVersionDelAjuste(workspaceId, AJUSTE_INSTRUCCIONES),
    leerVersionDelAjuste(workspaceId, AJUSTE_TIEMPOS),
  ]);
  // La fila se reserva ANTES de mandar (única por chat, orden y silencio): el mismo mensaje nunca sale dos veces.
  let filaId: string;
  try {
    const fila = await prisma.seguimientoDelAgente.create({
      data: {
        workspaceId,
        conversationId: chat.conversationId,
        leadId: null,
        toque,
        fecha: hoyEnBogota(ahora),
        inicioDelSilencio: mensaje.inicioDelSilencio,
        asesoraUserId: chat.asesoraUserId,
        asesoraNombre: chat.asesoraNombre,
        etapa: chat.datos.etapa,
        producto: chat.producto,
        texto,
        estado: "PROPUESTO",
        versionInstrucciones,
        versionTiempos,
      },
      select: { id: true },
    });
    filaId = fila.id;
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code === "P2002") return cancelar("ya se había intentado mandar");
    throw error;
  }
  try {
    await mandarYGuardar({ workspaceId, chat, instancia: chat.instancia as string, toque, texto, imageUrl: null });
  } catch (error) {
    const porque = `no salió: ${mensajeDe(error)}`.slice(0, 300);
    await prisma.seguimientoDelAgente.update({ where: { id: filaId }, data: { estado: "FALLIDO", motivo: porque } }).catch(() => null);
    return cancelar(porque);
  }
  // Ya le llegó a la clienta: desde aquí nada puede hacer que se repita ni que quede como "no salió".
  try {
    await prisma.seguimientoDelAgente.update({ where: { id: filaId }, data: { estado: "ENVIADO" } });
    await prisma.mensajeDeOrden.update({ where: { id: mensaje.id }, data: { seguimientoId: filaId, texto } });
    await marcarEnvioAutomatico({ workspaceId, lineaId: chat.channelId, ahora });
    await resolverTrasElToque({
      workspaceId,
      filaId,
      conversationId: chat.conversationId,
      contactId: chat.contactId,
      channelId: chat.channelId,
      etapaDelChat,
      etapaCrm: chat.datos.etapa,
      ahora,
    });
  } catch (error) {
    console.error("[agente-de-seguimiento] el mensaje de la orden salió, pero falló algo después", { followId, error: mensajeDe(error) });
  }
  return { resultado: "enviado" };
}

/* ------------------------------------------------------------------------------------------------
   El historial
------------------------------------------------------------------------------------------------ */

export type OrdenConResultado = {
  numero: number;
  orden: string;
  entendi: string;
  quien: string;
  confirmadaEn: Date;
  numeros: NumerosDeLaOrden;
  mensajes: Array<{
    conversationId: string;
    cliente: string;
    texto: string;
    estado: EstadoDelMensaje;
    /** Cuándo sale (programado) o cuándo salió. */
    hora: Date | null;
    motivo: string | null;
    respondio: boolean;
    caliente: boolean;
  }>;
  noSeEscribio: Array<{ cliente: string; motivo: string }>;
};

/** Las órdenes confirmadas, la más nueva primero, con su resultado. Solo lee. */
export async function leerOrdenes(workspaceId: string, opciones: { numero?: number | null; cuantas?: number } = {}): Promise<OrdenConResultado[]> {
  const ordenes = await prisma.ordenDeSeguimiento.findMany({
    where: { workspaceId, estado: PROGRAMADA, ...(opciones.numero ? { numero: opciones.numero } : {}) },
    orderBy: { creadaEn: "desc" },
    take: Math.min(50, Math.max(1, Math.round(opciones.cuantas ?? 10))),
    include: { mensajes: { orderBy: { id: "asc" } } },
  });
  const todos = ordenes.flatMap((o) => o.mensajes);
  const followIds = todos.map((m) => m.followId).filter((id): id is string => id !== null);
  const filaIds = todos.map((m) => m.seguimientoId).filter((id): id is string => id !== null);
  const [follows, filas] = await Promise.all([
    prisma.follow.findMany({ where: { workspaceId, id: { in: followIds } }, select: { id: true, status: true, executeAt: true, executedAt: true, executionError: true } }),
    // Todos los envíos de esos chats: el siguiente seguimiento corta la ventana de respuesta (dominio/respuesta-a-tiempo.ts).
    filaIds.length === 0
      ? []
      : prisma.seguimientoDelAgente.findMany({
          where: { workspaceId, estado: "ENVIADO", conversationId: { in: [...new Set(todos.map((m) => m.conversationId))] } },
          select: { id: true, conversationId: true, creadoEn: true, respondioEn: true, avisoCalienteEn: true },
        }),
  ]);
  const followDe = new Map(follows.map((f) => [f.id, f]));
  const filaDe = new Map(conRespuestaATiempo(filas).map((f) => [f.id, f]));
  return ordenes.map((orden) => {
    const mensajes = orden.mensajes
      .filter((m) => m.texto !== null)
      .map((m) => {
        const follow = followDe.get(m.followId ?? "") ?? null;
        const fila = filaDe.get(m.seguimientoId ?? "") ?? null;
        // Con fila, salió: manda sobre lo que diga el Follow.
        const estado: EstadoDelMensaje = fila ? "ENVIADO" : estadoDelMensaje(follow);
        return {
          conversationId: m.conversationId,
          cliente: m.cliente,
          texto: m.texto as string,
          estado,
          hora: estado === "CANCELADO" ? null : (follow?.executedAt ?? follow?.executeAt ?? null),
          motivo: estado === "CANCELADO" ? (m.motivo ?? follow?.executionError ?? null) : null,
          respondio: Boolean(fila?.respondioEn),
          caliente: Boolean(fila?.avisoCalienteEn),
        };
      });
    const filtros = orden.filtros as FiltrosDeLaOrden | null;
    return {
      numero: orden.numero,
      orden: orden.orden,
      entendi: filtros ? textoDeLosFiltros(filtros) : "",
      quien: orden.quien,
      confirmadaEn: orden.confirmadaEn ?? orden.creadaEn,
      numeros: numerosDeLaOrden(mensajes),
      mensajes,
      noSeEscribio: orden.mensajes.filter((m) => m.texto === null && m.motivo !== null).map((m) => ({ cliente: m.cliente, motivo: m.motivo as string })),
    };
  });
}

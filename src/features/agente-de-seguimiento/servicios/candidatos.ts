import { Prisma } from "@prisma/client";

import { hoyEnBogota } from "@/features/agentes-de-area/dominio/reglas";
import { WHERE_CHAT_ABIERTO } from "@/lib/chat-resuelto-sql";
import { prisma } from "@/lib/prisma";

import {
  armarResumen,
  claveInterruptor,
  chatCalienteSinCierre,
  DIAS_MAXIMOS_DE_SILENCIO,
  inicioDelSilencio as calcularInicioDelSilencio,
  interpretarInterruptor,
  OPCIONES_DE_ARRANQUE,
  puedeEscribir,
  toqueQueToca,
  type FotoDelChat,
  type MotivoDeBloqueo,
  type OpcionesDeEscritura,
  type ResumenDelSeguimiento,
} from "../dominio/reglas";
import {
  corteDeAtrasados,
  minutosDelMasAvanzado,
  minutosDelToque,
  prendidoEnDelInterruptor,
  respetaLaDistancia,
  silencioMasCortoEnMinutos,
  toquePorEtapa,
} from "../dominio/calendario";
import { ETAPAS, type Etapa, type TiemposPorEtapa, TIEMPOS_INICIALES } from "../dominio/tiempos";
import { leerHorarioDelAgente, leerTiemposDelAgente } from "./ajustes";
import { etapaDeLaConversacion } from "./etapa";
import { chatsResueltosPorElAgente } from "./resolver-el-chat";

/**
 * AGENTE DE SEGUIMIENTO, parte 1: SOLO LEE. No manda ningún WhatsApp ni escribe toques.
 * Decide, para cada chat abierto, qué toque le tocaría y, si no se le puede escribir, por qué.
 */

const MS_DIA = 86_400_000;
/** Cuántos chats se le preguntan a la IA por búsqueda; los demás se clasifican con las reglas (y se recuerdan solo las de la IA). */
const CLASIFICACIONES_CON_IA_POR_BUSQUEDA = 40;

/** El interruptor es apagado por defecto: sin fila, o si la base no responde, no se hace nada. */
export async function agenteDeSeguimientoActivo(workspaceId: string): Promise<boolean> {
  try {
    const fila = await prisma.appSetting.findUnique({ where: { key: claveInterruptor(workspaceId) } });
    return interpretarInterruptor(fila?.value);
  } catch {
    return false;
  }
}

/** Guarda el interruptor. Al prenderlo anota `prendidoEn` (el primer día sale poco por vuelta); si ya estaba prendido, la conserva. */
export async function guardarInterruptor(workspaceId: string, activo: boolean, ahora: Date = new Date()): Promise<void> {
  const key = claveInterruptor(workspaceId);
  let value = JSON.stringify({ activo: false });
  if (activo) {
    const fila = await prisma.appSetting.findUnique({ where: { key } });
    const prendidoEn = interpretarInterruptor(fila?.value) ? prendidoEnDelInterruptor(fila?.value) : ahora;
    value = JSON.stringify(prendidoEn ? { activo: true, prendidoEn: prendidoEn.toISOString() } : { activo: true });
  }
  await prisma.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
}

/** Desde cuándo cuentan los toques (dominio/calendario.ts `corteDeAtrasados`), con el horario para saber la hora de cada uno. */
async function leerCorteDeAtrasados(workspaceId: string, ahora: Date) {
  // Si la base falla, falla la búsqueda entera: sin saber cuándo se prendió no se le escribe a nadie.
  const [fila, horario] = await Promise.all([
    prisma.appSetting.findUnique({ where: { key: claveInterruptor(workspaceId) } }),
    leerHorarioDelAgente(workspaceId),
  ]);
  return { desde: corteDeAtrasados(interpretarInterruptor(fila?.value), prendidoEnDelInterruptor(fila?.value), ahora), horario };
}

export type CandidatoDeSeguimiento = {
  conversationId: string;
  contactId: string;
  /** El lead del embudo (su id es el del chat); null si el chat no tiene lead. */
  leadId: string | null;
  channelId: string | null;
  contactoNombre: string | null;
  telefono: string | null;
  asesoraUserId: string | null;
  asesoraNombre: string | null;
  etapa: string;
  producto: string | null;
  temperatura: string | null;
  /** Desde cuándo cuenta el silencio: el último mensaje de la clienta o, si después escribió la asesora, el de la asesora. */
  inicioDelSilencio: Date;
  /** El toque que toca hoy (etapa * 10 + posición; los del arranque son 1, 3 y 7); null si ninguno. */
  toque: number | null;
  /** La etapa en la que se quedó el chat (1, 2 o 3); null si todavía no toca ningún toque y no se clasificó. */
  etapaDelChat: Etapa | null;
  /** Cuándo salió el último toque ENVIADO a este chat (de cualquier silencio); null si ninguno. */
  ultimoToqueEnviadoEn: Date | null;
  /** El chat está resuelto por el agente (tras el seguimiento anterior): no está en la bandeja hasta que ella responda. */
  resueltoPorElAgente: boolean;
  /** Por qué no se le puede escribir; null si se puede (o si no toca ningún toque). */
  motivo: MotivoDeBloqueo | null;
  calienteSinCierre: boolean;
  /** Se le podría escribir, pero todo lo que le tocaba ya estaba vencido al prender el agente (issue 71): no sale. */
  saltadoPorAtraso: boolean;
};

type MensajesDelChat = {
  conversationId: string;
  ultimoCliente: Date | null;
  ultimaAsesora: Date | null;
  /** Quién habló de último: INBOUND = la clienta (nos toca a nosotros, no es un silencio suyo). */
  ultimaDireccion: string | null;
};

export type OpcionesDeBusqueda = OpcionesDeEscritura & {
  /** true = calendario completo (1 hora, día 1, 3 y 7, cualquier producto); false = el arranque de la parte 1. */
  calendarioCompleto: boolean;
};

export const BUSQUEDA_DE_ARRANQUE: OpcionesDeBusqueda = { ...OPCIONES_DE_ARRANQUE, calendarioCompleto: false };
/** La de verdad: calendario completo y el silencio desde el último mensaje, de la clienta o de la asesora (22-dic-2026). */
export const BUSQUEDA_COMPLETA: OpcionesDeBusqueda = { soloProducto: null, calendarioCompleto: true, esperarALaAsesora: false };

export async function buscarCandidatos(
  workspaceId: string,
  ahora: Date = new Date(),
  opciones: OpcionesDeBusqueda = BUSQUEDA_DE_ARRANQUE,
): Promise<CandidatoDeSeguimiento[]> {
  const tiempos: TiemposPorEtapa = opciones.calendarioCompleto ? await leerTiemposDelAgente(workspaceId) : TIEMPOS_INICIALES;
  const diasDeVentana = opciones.calendarioCompleto ? tiempos.perdidoDias : DIAS_MAXIMOS_DE_SILENCIO;
  const desde = new Date(ahora.getTime() - (diasDeVentana + 2) * MS_DIA);
  const silencioMinimoMs = silencioMasCortoEnMinutos(tiempos) * 60_000;
  let clasificacionesConIA = 0;
  const corte = opciones.calendarioCompleto ? await leerCorteDeAtrasados(workspaceId, ahora) : null;
  // Los abiertos y los que resolvió el agente tras un seguimiento: esos quedan "programados" para el siguiente toque.
  const resueltosPorElAgente = await chatsResueltosPorElAgente(workspaceId, desde);
  const chats = await prisma.conversation.findMany({
    where: {
      workspaceId,
      lastMessageAt: { gte: desde },
      // Solo las líneas por las que el agente puede mandar: de ventas y con instancia de WhatsApp (issue 60). Los chats de
      // la línea Admin y de Ventas 2 (API oficial, sin agente) salían en "Próximos a escribir" y el reloj se los saltaba
      // en silencio al enviar (ejecutar.ts pide lo mismo): quedaban pegados con su fecha vieja ("Sale 18/12").
      channel: { purpose: "SALES", evolutionInstanceName: { not: null } },
      OR: [WHERE_CHAT_ABIERTO, ...(resueltosPorElAgente.size ? [{ id: { in: [...resueltosPorElAgente] } }] : [])],
    },
    select: {
      id: true,
      contactId: true,
      channelId: true,
      assignedToUserId: true,
      automationPaused: true,
      seguimientosApagados: true,
      contact: { select: { crmStage: true, name: true, phoneNumber: true } },
      assignedTo: { select: { name: true } },
    },
  });
  if (chats.length === 0) return [];
  const ids = chats.map((chat) => chat.id);
  const contactos = [...new Set(chats.map((chat) => chat.contactId))];

  // Último mensaje del cliente y último de una persona del equipo (manual del CRM, o desde el celular
  // pasado el primer minuto: lo del primer minuto es el automático de la línea).
  const mensajes = await prisma.$queryRaw<MensajesDelChat[]>(Prisma.sql`
    SELECT c."id" AS "conversationId",
           MAX(m."createdAt") FILTER (WHERE m."direction" = 'INBOUND') AS "ultimoCliente",
           MAX(m."createdAt") FILTER (
             WHERE m."direction" = 'OUTBOUND'
               AND (m."rawPayload"->>'source' = 'manual'
                    OR (m."rawPayload"->>'source' = 'instance' AND m."createdAt" >= c."startedAt" + interval '1 minute'))
           ) AS "ultimaAsesora",
           (array_agg(m."direction"::text ORDER BY m."createdAt" DESC))[1] AS "ultimaDireccion"
      FROM public."Conversation" c
      JOIN public."Message" m ON m."conversationId" = c."id"
     WHERE c."id" IN (${Prisma.join(ids)})
       AND m."type" <> 'SYSTEM' AND m."deletedAt" IS NULL AND m."isStatusBroadcast" = false
     GROUP BY c."id"
  `);
  const [leads, ventas, toques] = await Promise.all([
    prisma.embudoLead.findMany({
      where: { conversationId: { in: ids } },
      select: {
        conversationId: true,
        productoInteres: true,
        productoActual: true,
        temperatura: true,
        accion: true,
        entradaEn: true,
      },
    }),
    prisma.ventaDePauta.findMany({ where: { workspaceId, contactId: { in: contactos } }, select: { contactId: true } }),
    prisma.seguimientoDelAgente.findMany({
      where: { workspaceId, conversationId: { in: ids } },
      select: { conversationId: true, toque: true, estado: true, inicioDelSilencio: true, creadoEn: true },
    }),
  ]);

  const porMensajes = new Map(mensajes.map((fila) => [fila.conversationId, fila]));
  const porLead = new Map(leads.map((lead) => [lead.conversationId, lead]));
  const conVenta = new Set(ventas.map((venta) => venta.contactId));

  const candidatos: CandidatoDeSeguimiento[] = [];
  for (const chat of chats) {
    const dichos = porMensajes.get(chat.id);
    if (!dichos?.ultimoCliente) continue;
    const ultimoCliente = new Date(dichos.ultimoCliente);
    const ultimaAsesora = dichos.ultimaAsesora ? new Date(dichos.ultimaAsesora) : null;
    // Desde dónde corre el silencio: con la búsqueda completa, el último mensaje de la clienta o de la asesora.
    const inicio = opciones.calendarioCompleto ? calcularInicioDelSilencio(ultimoCliente, ultimaAsesora, opciones) : ultimoCliente;
    const lead = porLead.get(chat.id) ?? null;
    const suyos = toques.filter((t) => t.conversationId === chat.id);
    const enviados = suyos.filter((t) => t.estado === "ENVIADO");
    const ultimoEnviado = enviados.reduce<Date | null>(
      (mayor, t) => (!mayor || t.creadoEn.getTime() > mayor.getTime() ? t.creadoEn : mayor),
      null,
    );
    // Los toques de ESTE silencio (cualquier estado): cada uno sale una sola vez. También cuentan los que salieron desde el
    // último mensaje de la clienta aunque el silencio haya vuelto a empezar (la asesora escribió después): la escalera sigue
    // donde iba y no vuelve al de 15 min (22-dic-2026, chat cv18743091b92ab3945c186409: salió el de 1 h y después el de 15 min).
    const desdeLaClienta = suyos.filter((t) => t.creadoEn.getTime() > ultimoCliente.getTime());
    const deEsteSilencio = [
      ...new Set([...suyos.filter((t) => t.inicioDelSilencio.getTime() === inicio.getTime()), ...desdeLaClienta].map((t) => t.toque)),
    ];
    // El último seguimiento que salió (o está programado) desde que la clienta escribió: el próximo paso guarda su distancia.
    const salidosDesdeLaClienta = desdeLaClienta.filter((t) => t.estado === "ENVIADO" || t.estado === "PROGRAMADO");
    const ultimoDelAgente = salidosDesdeLaClienta.reduce<Date | null>(
      (mayor, t) => (!mayor || t.creadoEn.getTime() > mayor.getTime() ? t.creadoEn : mayor),
      null,
    );
    const producto = lead?.productoInteres ?? lead?.productoActual ?? null;
    const foto: FotoDelChat = {
      ultimoMensajeDelClienteEn: ultimoCliente,
      ultimoMensajeDeAsesoraEn: ultimaAsesora,
      ultimoToqueEnviadoEn: ultimoEnviado,
      etapa: chat.contact.crmStage,
      ventaPagada: conVenta.has(chat.contactId),
      accion: lead?.accion ?? null,
      producto,
      temperatura: lead?.temperatura ?? null,
      leadDesde: lead?.entradaEn ?? null,
      iaPausada: chat.automationPaused,
      asesoraAsignada: chat.assignedToUserId !== null,
      seguimientosApagados: chat.seguimientosApagados,
    };
    // Solo "dejó de contestar": si lo último del chat es de la clienta, la que debe responder es la asesora.
    const dejoDeContestar = !opciones.calendarioCompleto || dichos.ultimaDireccion === "OUTBOUND";
    let toque: number | null = null;
    let etapaDelChat: Etapa | null = null;
    let saltadoPorAtraso = false;
    let permiso: ReturnType<typeof puedeEscribir> | null = null;
    if (dejoDeContestar && !opciones.calendarioCompleto) {
      toque = toqueQueToca(ultimoCliente, ahora, deEsteSilencio);
      permiso = toque !== null ? puedeEscribir(foto, ahora, opciones) : null;
    } else if (dejoDeContestar && ahora.getTime() - inicio.getTime() >= silencioMinimoMs) {
      // ¿Le tocaría un toque en alguna etapa? Solo entonces se clasifica el chat (lee el chat y puede usar la IA).
      const tocaEnAlguna = ETAPAS.some((etapa) => toquePorEtapa(etapa, tiempos, inicio, ahora, deEsteSilencio, corte) !== null);
      if (tocaEnAlguna) {
        permiso = puedeEscribir(foto, ahora, opciones);
        if (permiso.puede) {
          const clasificada = await etapaDeLaConversacion(workspaceId, chat.id, clasificacionesConIA < CLASIFICACIONES_CON_IA_POR_BUSQUEDA);
          if (clasificada.usoIA) clasificacionesConIA += 1;
          etapaDelChat = clasificada.etapa;
          toque = toquePorEtapa(etapaDelChat, tiempos, inicio, ahora, deEsteSilencio, corte)?.codigo ?? null;
          // Dos pasos nunca salen pegados: entre el de 15 min y el de 1 h pasan al menos 45 minutos.
          const minutosDelElegido = toque === null ? null : minutosDelToque(toque, tiempos);
          if (
            minutosDelElegido !== null &&
            !respetaLaDistancia({
              minutosDelToque: minutosDelElegido,
              minutosDelUltimo: minutosDelMasAvanzado(salidosDesdeLaClienta.map((t) => t.toque), tiempos),
              ultimoEnvioEn: ultimoDelAgente,
              ahora,
            })
          ) {
            toque = null;
          }
        }
      } else if (corte?.desde && ETAPAS.some((etapa) => toquePorEtapa(etapa, tiempos, inicio, ahora, deEsteSilencio) !== null)) {
        saltadoPorAtraso = puedeEscribir(foto, ahora, opciones).puede;
      }
    }
    candidatos.push({
      conversationId: chat.id,
      contactId: chat.contactId,
      leadId: lead ? chat.id : null,
      channelId: chat.channelId,
      contactoNombre: chat.contact.name,
      telefono: chat.contact.phoneNumber,
      ultimoToqueEnviadoEn: ultimoEnviado,
      asesoraUserId: chat.assignedToUserId,
      asesoraNombre: chat.assignedTo?.name ?? null,
      etapa: chat.contact.crmStage,
      producto,
      temperatura: foto.temperatura,
      inicioDelSilencio: inicio,
      toque,
      etapaDelChat,
      resueltoPorElAgente: resueltosPorElAgente.has(chat.id),
      motivo: permiso && !permiso.puede ? permiso.motivo : null,
      calienteSinCierre: chatCalienteSinCierre(foto, ahora),
      saltadoPorAtraso,
    });
  }
  return candidatos;
}

/** El resumen de un día (AAAA-MM-DD, hora de Colombia); sin fecha, el de hoy. */
export async function leerResumenDelDia(workspaceId: string, fecha: string = hoyEnBogota()): Promise<ResumenDelSeguimiento> {
  const filas = await prisma.seguimientoDelAgente.findMany({
    where: { workspaceId, fecha },
    select: { toque: true, estado: true, asesoraNombre: true, respondioEn: true, compro: true },
  });
  return armarResumen(filas);
}

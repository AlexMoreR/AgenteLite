import { hoyEnBogota } from "@/features/agentes-de-area/dominio/reglas";
import { prisma } from "@/lib/prisma";

import type { ResultadosDelPaso } from "../dominio/variantes";
import { leerResultadosDelAgente } from "./resultados";

import { armarNumeros, type Numeros } from "../dominio/calendario";
import { conRespuestaATiempo } from "../dominio/respuesta-a-tiempo";
import { descifrarToque, etiquetaDelToque, type Etapa, type TiemposPorEtapa } from "../dominio/tiempos";
import type { FlujoDelCrm, FlujosPorEtapa } from "../dominio/flujos";
import type { HorarioDelAgente } from "../dominio/horario";
import { leerFlujosDelAgente, leerHorarioDelAgente, leerInstruccionesDelAgente, leerTiemposDelAgente } from "./ajustes";
import { leerFlujosDelCrm } from "./flujos";
import { armarElMensaje } from "./ejecutar";
import { leerPendientes, type PendienteGuardado } from "./pendientes";

/** Lo que muestra la pantalla del agente de seguimientos. Solo lee: no manda nada. */

export type ProximoAEscribir = {
  conversationId: string;
  cliente: string;
  asesora: string | null;
  producto: string | null;
  /** La etapa en la que se quedó el chat (1, 2 o 3). */
  etapa: Etapa | null;
  toque: string;
  silencioDesde: Date;
  /** La hora exacta en que sale; null si no se pudo calcular. */
  programadoPara: Date | null;
  /** El texto que mandaría; null = no se calculó (la vista previa se pide aparte porque usa la IA). */
  texto: string | null;
  /** El flujo (fotos y videos del CRM) que mandaría en vez de un texto; null = ninguno. */
  flujo: string | null;
  /** true = mandaría la foto del producto con su precio. */
  conFoto: boolean;
  /** Si la vista previa no tiene texto: por qué (el revisor no aprobó nada, etc.). */
  sinTexto: string | null;
};

export type EnviadoHoy = {
  id: string;
  conversationId: string;
  cliente: string;
  etapa: Etapa | null;
  toque: string;
  texto: string | null;
  /** El nombre del flujo que se mandó en este toque; null = solo texto. */
  flujo: string | null;
  enviadoEn: Date;
  respuesta: string | null;
  respondioEn: Date | null;
};

/** Un seguimiento de hoy que no salió (lo frenó el revisor, falló o se canceló) y por qué. */
export type NoSalioHoy = { id: string; cliente: string; toque: string; texto: string | null; motivo: string; cuando: Date };

export type DatosDelPanel = {
  activo: boolean;
  /** El cuadro "Instrucciones" y los tiempos por etapa, tal como están guardados. */
  instrucciones: string;
  tiempos: TiemposPorEtapa;
  /** Los días y las horas en que escribe (se cambian por MCP). */
  horario: HorarioDelAgente;
  /** Los flujos conectados a cada etapa y los que existen en el CRM para elegir (#45). */
  flujos: FlujosPorEtapa;
  flujosDisponibles: FlujoDelCrm[];
  /** La prueba A/B por paso: las variantes de hoy con sus números (22-dic-2026). */
  pruebaAB: ResultadosDelPaso[];
  fecha: string;
  proximos: ProximoAEscribir[];
  totalProximos: number;
  /** Los atrasados que no reciben nada: su toque ya estaba vencido al prender el agente. */
  saltados: number;
  enviadosHoy: EnviadoHoy[];
  noSalieronHoy: NoSalioHoy[];
  hoy: Numeros;
  ultimos7Dias: Numeros;
};

const PROXIMOS_A_MOSTRAR = 30;
const VISTAS_PREVIAS = 5;

const nombreDe = (nombre: string | null | undefined, telefono: string | null | undefined) => nombre?.trim() || telefono?.trim() || "Sin nombre";

export async function leerPanel(workspaceId: string, opciones: { vistaPrevia: boolean; ahora?: Date }): Promise<Omit<DatosDelPanel, "activo" | "instrucciones" | "tiempos" | "horario" | "flujos" | "flujosDisponibles" | "pruebaAB">> {
  const ahora = opciones.ahora ?? new Date();
  const fecha = hoyEnBogota(ahora);
  const desde7 = new Date(ahora.getTime() - 7 * 86_400_000);

  const [guardados, guardadasHoy, guardadas7, sinSalir] = await Promise.all([
    leerPendientes(workspaceId, PROXIMOS_A_MOSTRAR).catch(() => ({ total: 0, saltados: 0, filas: [] as PendienteGuardado[] })),
    prisma.seguimientoDelAgente.findMany({
      where: { workspaceId, fecha, estado: "ENVIADO" },
      orderBy: { creadoEn: "desc" },
      take: 100,
      select: { id: true, conversationId: true, toque: true, texto: true, flujo: true, creadoEn: true, respondioEn: true },
    }),
    prisma.seguimientoDelAgente.findMany({
      where: { workspaceId, creadoEn: { gte: desde7 } },
      select: { id: true, conversationId: true, fecha: true, creadoEn: true, estado: true, respondioEn: true, avisoCalienteEn: true, compro: true },
    }),
    prisma.seguimientoDelAgente.findMany({
      where: { workspaceId, fecha, estado: { in: ["BLOQUEADO", "FALLIDO", "CANCELADO"] }, motivo: { not: null } },
      orderBy: { creadoEn: "desc" },
      take: 50,
      select: { id: true, conversationId: true, toque: true, texto: true, motivo: true, creadoEn: true },
    }),
  ]);

  // La misma cuenta de la prueba A/B: 24 h y antes del siguiente seguimiento (dominio/respuesta-a-tiempo.ts).
  const filas7 = conRespuestaATiempo(guardadas7);
  const aTiempo = new Map(filas7.map((fila) => [fila.id, fila.respondioEn]));
  const filasHoy = guardadasHoy.map((fila) => ({ ...fila, respondioEn: aTiempo.get(fila.id) ?? null }));

  // Solo lo que dejó guardado la última vuelta del cron: aquí no se clasifica ni se llama a la IA. El texto, solo si se pide.
  const proximos: ProximoAEscribir[] = [];
  for (const [indice, g] of guardados.filas.entries()) {
    let texto: string | null = null;
    let conFoto = false;
    let flujo: string | null = null;
    let sinTexto: string | null = null;
    if (opciones.vistaPrevia && indice < VISTAS_PREVIAS) {
      const plan = await armarElMensaje(workspaceId, { conversationId: g.conversationId, etapaDelChat: g.etapa });
      if ("tipo" in plan) {
        texto = plan.texto;
        conFoto = plan.tipo === "foto";
        flujo = plan.tipo === "flujo" ? plan.flujo.nombre : null;
      } else {
        sinTexto = plan.motivo;
      }
    }
    proximos.push({
      conversationId: g.conversationId,
      cliente: g.cliente,
      asesora: g.asesora,
      producto: g.producto,
      etapa: g.etapa,
      toque: etiquetaDelToque(g.toque),
      silencioDesde: g.inicioDelSilencio,
      programadoPara: g.programadoPara,
      texto,
      flujo,
      conFoto,
      sinTexto,
    });
  }

  const idsDeChats = [...new Set([...filasHoy, ...sinSalir].map((f) => f.conversationId))];
  const chats = idsDeChats.length
    ? await prisma.conversation.findMany({
        where: { workspaceId, id: { in: idsDeChats } },
        select: { id: true, contact: { select: { name: true, phoneNumber: true } } },
      })
    : [];
  const clienteDe = new Map(chats.map((chat) => [chat.id, nombreDe(chat.contact.name, chat.contact.phoneNumber)]));
  const respuestas = await Promise.all(
    filasHoy.map((fila) =>
      fila.respondioEn
        ? prisma.message.findFirst({
            where: { conversationId: fila.conversationId, direction: "INBOUND", type: { not: "SYSTEM" }, createdAt: { gt: fila.creadoEn } },
            orderBy: { createdAt: "asc" },
            select: { content: true, transcripcion: true, type: true },
          })
        : null,
    ),
  );
  const enviadosHoy: EnviadoHoy[] = [];
  for (const [i, fila] of filasHoy.entries()) {
    const respuesta = respuestas[i];
    enviadosHoy.push({
      id: fila.id,
      conversationId: fila.conversationId,
      cliente: clienteDe.get(fila.conversationId) ?? "Sin nombre",
      etapa: descifrarToque(fila.toque)?.etapa ?? null,
      toque: etiquetaDelToque(fila.toque),
      texto: fila.texto,
      flujo: fila.flujo,
      enviadoEn: fila.creadoEn,
      respondioEn: fila.respondioEn,
      respuesta: respuesta ? respuesta.transcripcion?.trim() || respuesta.content?.trim() || `[${respuesta.type.toLowerCase()}]` : null,
    });
  }

  return {
    fecha,
    proximos,
    totalProximos: guardados.total,
    saltados: guardados.saltados,
    enviadosHoy,
    noSalieronHoy: sinSalir.map((fila) => ({
      id: fila.id,
      cliente: clienteDe.get(fila.conversationId) ?? "Sin nombre",
      toque: etiquetaDelToque(fila.toque),
      texto: fila.texto,
      motivo: fila.motivo ?? "",
      cuando: fila.creadoEn,
    })),
    hoy: armarNumeros(filas7.filter((fila) => fila.fecha === fecha)),
    ultimos7Dias: armarNumeros(filas7),
  };
}

/** Los ajustes que se editan en la pantalla: las instrucciones y los tiempos por etapa. */
export async function leerAjustesDelPanel(
  workspaceId: string,
): Promise<{
  instrucciones: string;
  tiempos: TiemposPorEtapa;
  horario: HorarioDelAgente;
  flujos: FlujosPorEtapa;
  flujosDisponibles: FlujoDelCrm[];
  pruebaAB: ResultadosDelPaso[];
}> {
  const [instrucciones, tiempos, horario, flujos, flujosDisponibles, prueba] = await Promise.all([
    leerInstruccionesDelAgente(workspaceId),
    leerTiemposDelAgente(workspaceId),
    leerHorarioDelAgente(workspaceId),
    leerFlujosDelAgente(workspaceId),
    leerFlujosDelCrm(workspaceId).catch(() => [] as FlujoDelCrm[]),
    leerResultadosDelAgente(workspaceId).catch(() => null),
  ]);
  return {
    instrucciones,
    tiempos,
    horario,
    flujos,
    flujosDisponibles: [...flujosDisponibles].sort((a, b) => a.nombre.localeCompare(b.nombre, "es")),
    pruebaAB: prueba?.resultados ?? [],
  };
}

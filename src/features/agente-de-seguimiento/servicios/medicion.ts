import { hoyEnBogota } from "@/features/agentes-de-area/dominio/reglas";
import { prisma } from "@/lib/prisma";

import { tasasPorFormato, type TasaDeFormato } from "../dominio/flujos";
import {
  armarResultados,
  armarSerie,
  contarPorResultado,
  fechasDelRango,
  tasasPorEtapa,
  type EnvioDeLaClienta,
  type FilaDeResultado,
  type Resultado,
  type SerieDeSeguimientos,
  type TasaDeEtapa,
} from "../dominio/medicion";
import { conRespuestaATiempo, yaSeMide } from "../dominio/respuesta-a-tiempo";

/** Lo que muestra la parte de arriba de la pantalla del agente de seguimientos (#28). Solo lee. */

export type DatosDeLaMedicion = {
  serie: SerieDeSeguimientos;
  resultados: FilaDeResultado[];
  conteo: Record<Resultado, number>;
  tasas: TasaDeEtapa[];
  /** Flujo contra texto: cuántos respondieron de cada uno (#45). */
  formatos: TasaDeFormato[];
};

const MAXIMO_DE_ENVIOS = 20_000;

const nombreDe = (nombre: string | null | undefined, telefono: string | null | undefined) => nombre?.trim() || telefono?.trim() || "Sin nombre";

export async function leerMedicion(workspaceId: string, dias: number, ahora: Date = new Date()): Promise<DatosDeLaMedicion> {
  const fechas = fechasDelRango(hoyEnBogota(ahora), dias);
  const guardadas = await prisma.seguimientoDelAgente.findMany({
    where: { workspaceId, fecha: { gte: fechas[0], lte: fechas[fechas.length - 1] } },
    orderBy: { creadoEn: "desc" },
    take: MAXIMO_DE_ENVIOS,
    select: { fecha: true, conversationId: true, toque: true, etapa: true, producto: true, texto: true, flujo: true, estado: true, creadoEn: true, respondioEn: true, compro: true },
  });
  // La misma cuenta de la prueba A/B (dominio/respuesta-a-tiempo.ts). Los porcentajes, solo con 24 h cumplidas.
  const filas = conRespuestaATiempo(guardadas);
  const serie = armarSerie(filas, fechas);

  const enviadas = filas.filter((fila) => fila.estado === "ENVIADO");
  const chats = enviadas.length
    ? await prisma.conversation.findMany({
        where: { workspaceId, id: { in: [...new Set(enviadas.map((fila) => fila.conversationId))] } },
        select: { id: true, contact: { select: { name: true, phoneNumber: true, crmStage: true } } },
      })
    : [];
  const chatDe = new Map(chats.map((chat) => [chat.id, chat.contact]));
  const envios: EnvioDeLaClienta[] = enviadas.map((fila) => {
    const contacto = chatDe.get(fila.conversationId);
    return {
      conversationId: fila.conversationId,
      toque: fila.toque,
      etapa: fila.etapa,
      producto: fila.producto,
      texto: fila.texto,
      creadoEn: fila.creadoEn,
      respondioEn: fila.respondioEn,
      compro: fila.compro,
      etapaActual: contacto?.crmStage ?? null,
      cliente: nombreDe(contacto?.name, contacto?.phoneNumber),
    };
  });
  const resultados = armarResultados(envios);
  return {
    serie,
    resultados,
    conteo: contarPorResultado(resultados),
    tasas: tasasPorEtapa(envios.filter((envio) => yaSeMide(envio, ahora))),
    formatos: tasasPorFormato(enviadas.filter((fila) => yaSeMide(fila, ahora))),
  };
}

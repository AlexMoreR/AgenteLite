import { prisma } from "@/lib/prisma";

import {
  ejemplosDeLaVariante,
  resultadosPorPaso,
  type EnvioDelPaso,
  type ResultadosDelPaso,
  type VariantesPorPaso,
} from "../dominio/variantes";
import { leerVariantesDelAgente } from "./ajustes";

/**
 * RESULTADOS DE LOS SEGUIMIENTOS POR PASO Y VARIANTE (prueba A/B, 22-dic-2026). Solo lectura: lee `SeguimientoDelAgente`
 * (una fila por seguimiento con su paso, su letra, si respondió y si compró) y las variantes de hoy. La cuenta está en
 * dominio/variantes.ts. Lo usan la pantalla del agente y la herramienta MCP `resultados_de_seguimientos`.
 */

const MS_DIA = 86_400_000;
/** Tope de filas leídas (un mes normal son unos cientos). */
const FILAS_MAXIMAS = 20_000;
export const DIAS_POR_DEFECTO = 60;

type Lectura = { envios: EnvioDelPaso[]; variantes: VariantesPorPaso; cortado: boolean };

async function leer(workspaceId: string, dias: number, ahora: Date): Promise<Lectura> {
  const [filas, variantes] = await Promise.all([
    prisma.seguimientoDelAgente.findMany({
      where: { workspaceId, creadoEn: { gte: new Date(ahora.getTime() - dias * MS_DIA) }, paso: { not: null } },
      orderBy: { creadoEn: "asc" },
      take: FILAS_MAXIMAS + 1,
      select: {
        id: true,
        conversationId: true,
        paso: true,
        variante: true,
        varianteId: true,
        estado: true,
        creadoEn: true,
        respondioEn: true,
        compro: true,
        texto: true,
      },
    }),
    leerVariantesDelAgente(workspaceId),
  ]);
  return { envios: filas.slice(0, FILAS_MAXIMAS), variantes, cortado: filas.length > FILAS_MAXIMAS };
}

/** Lo que muestra la pantalla: los números por paso y variante, y las variantes de hoy. */
export async function leerResultadosDelAgente(
  workspaceId: string,
  dias = DIAS_POR_DEFECTO,
  ahora: Date = new Date(),
): Promise<{ resultados: ResultadosDelPaso[]; variantes: VariantesPorPaso; dias: number }> {
  const { envios, variantes } = await leer(workspaceId, dias, ahora);
  return { resultados: resultadosPorPaso(envios, variantes, ahora), variantes, dias };
}

export type EjemploDelChat = {
  conversationId: string;
  /** El link corto del chat ("/c/1234"); null si el chat no tiene número. */
  enlace: string | null;
  enviadoEl: string;
  textoEnviado: string | null;
  /** Lo que contestó la clienta (solo en los que respondieron). */
  respuesta: string | null;
  compro: boolean;
};

/** Los números y 5 ejemplos de chats que respondieron y 5 que no, por cada variante con envíos. */
export async function leerResultadosConEjemplos(
  workspaceId: string,
  dias = DIAS_POR_DEFECTO,
  ahora: Date = new Date(),
): Promise<{
  resultados: ResultadosDelPaso[];
  ejemplos: Record<string, { respondieron: EjemploDelChat[]; noRespondieron: EjemploDelChat[] }>;
  cortado: boolean;
}> {
  const { envios, variantes, cortado } = await leer(workspaceId, dias, ahora);
  const resultados = resultadosPorPaso(envios, variantes, ahora);
  const elegidos: Array<{ clave: string; respondieron: EnvioDelPaso[]; noRespondieron: EnvioDelPaso[] }> = [];
  for (const paso of resultados) {
    for (const variante of paso.variantes) {
      if (variante.envios === 0) continue;
      elegidos.push({ clave: `${paso.paso}|${variante.varianteId}`, ...ejemplosDeLaVariante(envios, paso.paso, variante.varianteId, ahora) });
    }
  }
  const todos = elegidos.flatMap((e) => [...e.respondieron, ...e.noRespondieron]);
  const chats = await prisma.conversation.findMany({
    where: { workspaceId, id: { in: [...new Set(todos.map((e) => e.conversationId))] } },
    select: { id: true, numero: true },
  });
  const numeroDe = new Map(chats.map((chat) => [chat.id, chat.numero]));
  // Lo que contestó: el primer mensaje de la clienta después del seguimiento (texto o lo que dijo el audio).
  const respuestas = new Map<string, string | null>();
  await Promise.all(
    elegidos.flatMap((e) => e.respondieron).map(async (envio) => {
      const mensaje = await prisma.message.findFirst({
        where: { conversationId: envio.conversationId, direction: "INBOUND", type: { not: "SYSTEM" }, createdAt: { gt: envio.creadoEn } },
        orderBy: { createdAt: "asc" },
        select: { type: true, content: true, transcripcion: true },
      });
      const texto = mensaje?.transcripcion?.trim() || mensaje?.content?.trim() || (mensaje ? `(${mensaje.type.toLowerCase()})` : null);
      respuestas.set(envio.id, texto ? texto.slice(0, 300) : null);
    }),
  );
  const ejemplo = (envio: EnvioDelPaso, conRespuesta: boolean): EjemploDelChat => {
    const numero = numeroDe.get(envio.conversationId);
    return {
      conversationId: envio.conversationId,
      enlace: numero ? `/c/${numero}` : null,
      enviadoEl: envio.creadoEn.toISOString(),
      textoEnviado: envio.texto ?? null,
      respuesta: conRespuesta ? (respuestas.get(envio.id) ?? null) : null,
      compro: envio.compro,
    };
  };
  return {
    resultados,
    ejemplos: Object.fromEntries(
      elegidos.map((e) => [e.clave, { respondieron: e.respondieron.map((x) => ejemplo(x, true)), noRespondieron: e.noRespondieron.map((x) => ejemplo(x, false)) }]),
    ),
    cortado,
  };
}

import { hoyEnBogota } from "@/features/agentes-de-area/dominio/reglas";
import { llamarIA } from "@/lib/ia-claude";
import { prisma } from "@/lib/prisma";

import { pedidoDeLaRevision, textoDeLasLecciones } from "../dominio/lecciones";
import { MODELO_DE_LA_REVISION_SEMANAL } from "../dominio/modelos";
import { conRespuestaATiempo, yaSeMide } from "../dominio/respuesta-a-tiempo";
import { lineaDeVersion, paraComparar, sePuedeComparar } from "../dominio/versiones";
import { AJUSTE_INSTRUCCIONES, leerHistorialDelAjuste } from "./ajustes";
import { claveDeLaRevision, anotarLeccion, leerLeccionesDelAgente } from "./lecciones";
import { versionesDeInstrucciones } from "./versiones";
import { negociosConElAgentePrendido } from "./ejecutar";

/**
 * REVISIÓN SEMANAL (#44): una vez por semana (lunes, hora de Colombia) y solo en los negocios con el agente PRENDIDO, Claude Sonnet
 * compara la versión actual de las instrucciones contra la anterior y anota en "Lecciones del agente de seguimientos" qué cambio
 * subió o bajó las respuestas, con números. No escribe a ninguna clienta, no toca el interruptor ni los candados ni el texto de las instrucciones.
 */

const DIAS_ENTRE_REVISIONES = 6;
const MUESTRAS_POR_VERSION = 8;

export type ResultadoDeLaRevision = { negocios: number; anotadas: number; sinDatos: number };

export const esLunesEnBogota = (ahora: Date) => new Date(`${hoyEnBogota(ahora)}T00:00:00Z`).getUTCDay() === 1;

async function yaSeRevisoEstaSemana(workspaceId: string, ahora: Date): Promise<boolean> {
  const fila = await prisma.appSetting.findUnique({ where: { key: claveDeLaRevision(workspaceId) } });
  const ultima = fila?.value ? Date.parse(fila.value) : NaN;
  return !Number.isNaN(ultima) && ahora.getTime() - ultima < DIAS_ENTRE_REVISIONES * 86_400_000;
}

async function marcarRevision(workspaceId: string, ahora: Date) {
  const key = claveDeLaRevision(workspaceId);
  await prisma.appSetting.upsert({ where: { key }, create: { key, value: ahora.toISOString() }, update: { value: ahora.toISOString() } });
}

export async function revisarUnNegocio(workspaceId: string, ahora: Date): Promise<"anotada" | "sin-datos"> {
  const versiones = await versionesDeInstrucciones(workspaceId);
  const par = paraComparar(versiones);
  if (!sePuedeComparar(par)) return "sin-datos";
  const historial = await leerHistorialDelAjuste(workspaceId, AJUSTE_INSTRUCCIONES);
  const resumenDelCambio = historial.find((c) => c.version === par.actual.version)?.resumen ?? "—";

  const recientes = await prisma.seguimientoDelAgente.findMany({
    where: { workspaceId, estado: "ENVIADO" },
    orderBy: { creadoEn: "desc" },
    take: 400,
    select: { conversationId: true, creadoEn: true, texto: true, respondioEn: true, versionInstrucciones: true },
  });
  const muestras = conRespuestaATiempo(recientes).filter((m) => yaSeMide(m, ahora));
  const deVersion = (version: number, respondio: boolean) =>
    muestras
      .filter((m) => m.versionInstrucciones === version && Boolean(m.respondioEn) === respondio && m.texto)
      .slice(0, MUESTRAS_POR_VERSION / 2)
      .map((m) => ({ version, respondio, texto: m.texto as string }));
  const pedido = pedidoDeLaRevision({
    actual: lineaDeVersion(par.actual),
    anterior: lineaDeVersion(par.anterior),
    resumenDelCambio,
    muestras: [
      ...deVersion(par.actual.version, true),
      ...deVersion(par.actual.version, false),
      ...deVersion(par.anterior.version, true),
      ...deVersion(par.anterior.version, false),
    ],
    leccionesAnteriores: textoDeLasLecciones(await leerLeccionesDelAgente(workspaceId)),
  });
  const respuesta = await llamarIA({
    workspaceId,
    sistema: pedido.sistema,
    usuario: pedido.usuario,
    maxTokens: 700,
    modeloClaude: MODELO_DE_LA_REVISION_SEMANAL,
    origen: "agente-de-seguimiento-revision-semanal",
  });
  const texto = respuesta?.texto.trim();
  if (!texto) return "sin-datos";
  await anotarLeccion(workspaceId, { fecha: hoyEnBogota(ahora), texto });
  return "anotada";
}

export async function correrRevisionSemanal(ahora: Date = new Date()): Promise<ResultadoDeLaRevision> {
  const resultado: ResultadoDeLaRevision = { negocios: 0, anotadas: 0, sinDatos: 0 };
  if (!esLunesEnBogota(ahora)) return resultado;
  for (const workspaceId of await negociosConElAgentePrendido()) {
    resultado.negocios += 1;
    try {
      if (await yaSeRevisoEstaSemana(workspaceId, ahora)) continue;
      const estado = await revisarUnNegocio(workspaceId, ahora);
      // Sin datos suficientes no se marca: el mismo lunes se vuelve a intentar en la siguiente vuelta del reloj.
      if (estado === "anotada") {
        await marcarRevision(workspaceId, ahora);
        resultado.anotadas += 1;
      } else {
        resultado.sinDatos += 1;
      }
    } catch (error) {
      console.warn("[agente-de-seguimiento] falló la revisión semanal", { workspaceId, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return resultado;
}

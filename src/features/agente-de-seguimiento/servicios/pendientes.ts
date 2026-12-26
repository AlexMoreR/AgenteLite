import { prisma } from "@/lib/prisma";

import { horaProgramadaDelToque } from "../dominio/calendario";
import { ordenarPorPrioridad } from "../dominio/prioridad";
import type { Etapa } from "../dominio/tiempos";
import { leerHorarioDelAgente, leerTiemposDelAgente } from "./ajustes";
import type { CandidatoDeSeguimiento } from "./candidatos";

/**
 * Lo que la última vuelta del cron dejó guardado: a quién le tocaría escribir y en qué etapa. La pantalla lee de aquí
 * y no clasifica ni llama a la IA al abrirse. Solo guarda y lee: no manda nada.
 */

const nombreDe = (nombre: string | null | undefined, telefono: string | null | undefined) => nombre?.trim() || telefono?.trim() || "Sin nombre";

const claveSaltados = (workspaceId: string) => `agente-seguimiento:saltados:${workspaceId}`;

/** Reemplaza lo guardado del negocio por lo que tocaría ahora (toque definido y sin motivo de bloqueo). */
export async function guardarPendientes(workspaceId: string, candidatos: CandidatoDeSeguimiento[], ahora: Date = new Date()): Promise<number> {
  const filas = candidatos
    .filter((c) => c.toque !== null && c.motivo === null)
    .map((c) => ({
      workspaceId,
      conversationId: c.conversationId,
      contactId: c.contactId,
      leadId: c.leadId,
      channelId: c.channelId,
      cliente: nombreDe(c.contactoNombre, c.telefono),
      asesoraNombre: c.asesoraNombre,
      producto: c.producto,
      etapa: c.etapaDelChat,
      toque: c.toque as number,
      inicioDelSilencio: c.inicioDelSilencio,
      calculadoEn: ahora,
    }));
  // Cuántos no van a recibir nada porque su toque ya estaba vencido al prender el agente (issue 71): la pantalla lo muestra.
  const saltados = String(candidatos.filter((c) => c.saltadoPorAtraso).length);
  await prisma.$transaction([
    prisma.seguimientoPendiente.deleteMany({ where: { workspaceId } }),
    // Un chat solo puede estar en un negocio: si quedó una fila vieja de otro, se reemplaza.
    prisma.seguimientoPendiente.deleteMany({ where: { conversationId: { in: filas.map((f) => f.conversationId) } } }),
    prisma.seguimientoPendiente.createMany({ data: filas, skipDuplicates: true }),
    prisma.appSetting.upsert({ where: { key: claveSaltados(workspaceId) }, create: { key: claveSaltados(workspaceId), value: saltados }, update: { value: saltados } }),
  ]);
  return filas.length;
}

export type PendienteGuardado = {
  conversationId: string;
  cliente: string;
  asesora: string | null;
  producto: string | null;
  etapa: Etapa | null;
  toque: number;
  inicioDelSilencio: Date;
  /** La hora exacta en que sale: el silencio más el tiempo del toque, y si cae fuera del horario, al abrir el siguiente día permitido. */
  programadoPara: Date | null;
};

/** Consultas simples por índice: sin chats, sin mensajes y sin IA. */
export async function leerPendientes(workspaceId: string, limite: number): Promise<{ total: number; saltados: number; filas: PendienteGuardado[] }> {
  const [tiempos, horario, saltados, total, filas] = await Promise.all([
    leerTiemposDelAgente(workspaceId),
    leerHorarioDelAgente(workspaceId),
    prisma.appSetting.findUnique({ where: { key: claveSaltados(workspaceId) }, select: { value: true } }),
    prisma.seguimientoPendiente.count({ where: { workspaceId } }),
    // Todas (es una tabla chica, una fila por chat) para mostrarlas en el orden en que saldrían: el de la cola.
    prisma.seguimientoPendiente.findMany({
      where: { workspaceId },
      select: { conversationId: true, cliente: true, asesoraNombre: true, producto: true, etapa: true, toque: true, inicioDelSilencio: true },
    }),
  ]);
  const enOrden = ordenarPorPrioridad(
    filas.map((f) => ({ ...f, etapaDelChat: f.etapa === 1 || f.etapa === 2 || f.etapa === 3 ? (f.etapa as Etapa) : null })),
  ).slice(0, limite);
  return {
    total,
    saltados: Number(saltados?.value) || 0,
    filas: enOrden.map((f) => ({
      conversationId: f.conversationId,
      cliente: f.cliente,
      asesora: f.asesoraNombre,
      producto: f.producto,
      etapa: f.etapaDelChat,
      toque: f.toque,
      inicioDelSilencio: f.inicioDelSilencio,
      programadoPara: horaProgramadaDelToque(f.toque, f.inicioDelSilencio, tiempos, horario),
    })),
  };
}

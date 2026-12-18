import type { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";

import { mandarWhatsAppAlEquipo } from "@/features/agentes-de-area/servicios/envios";
import { destinoWhatsAppCritico, leerConfigGravedad } from "@/features/avisos-gravedad/servicios/enrutador";
import { revisarFabricaDelCrm } from "@/lib/fabrica-parada-db";
import { prisma } from "@/lib/prisma";
import {
  CLAVE_ESTADO_ALERTA_CPU,
  CLAVE_ESTADO_ALERTA_CPU_BASE,
  CLAVE_CONSULTAS_LENTAS,
  recibirMetricaServidor,
  type ResultadoDelAviso,
} from "@/lib/recibir-metrica-servidor";
import { autorizadoPorElReloj } from "@/lib/secreto-del-reloj";
import type { ConsultaLenta } from "@/lib/metricas-servidor";

export const dynamic = "force-dynamic";

/*
  Monitoreo del servidor (parte 2). El script del VPS (lo instala el orquestador, no esta app) manda aquí una
  "foto" del servidor cada minuto: CPU, carga, memoria, disco y contenedores. Se guarda, se borra lo de más de
  7 días y, si la CPU pasa de 85 % en 5 fotos seguidas, se le avisa al dueño con el mismo mecanismo del Agente de
  Sistemas: solo números del equipo, nunca una línea de ventas, nunca un cliente. Desde el 19-nov-2026 es una alerta
  MEDIA (Tecnología): con "solo urgentes" prendido queda en la página de Alertas y no sale por WhatsApp.
  Desde el 25-nov-2026 también avisa "Base de datos saturada" (MEDIA, mismo camino) si el contenedor de la base
  pasa de 200 % de CPU en 3 fotos seguidas; su estado va en AppSetting `servidor:alerta-cpu-base`.
  También en cada foto mira (solo lee: nunca cancela nada) las consultas de más de 10 s en pg_stat_activity, de
  todas las bases del mismo Postgres (CRM, Marketplace, Gestión), y avisa "Base de datos con consultas lentas"
  (MEDIA, mismo camino) si hay en 2 fotos seguidas; lo guarda en AppSetting `servidor:consultas-lentas`.
  Se llama con cualquiera de los secretos de siempre del reloj. Solo POST.
*/

const PREFIJO_AVISOS = "agente-v3:avisos:";

/**
 * El negocio del dueño: entre los que tienen la configuración de avisos (Mi empresa → Equipo), el primero
 * (orden por clave) que tiene número de administrador y línea interna (Admin).
 */
async function avisarAlDueno(pedido: { titulo: string; texto: string; ahora: Date }): Promise<ResultadoDelAviso> {
  const filas = await prisma.appSetting.findMany({
    where: { key: { startsWith: PREFIJO_AVISOS } },
    select: { key: true },
    orderBy: { key: "asc" },
  });
  for (const fila of filas) {
    const workspaceId = fila.key.slice(PREFIJO_AVISOS.length);
    if (!workspaceId) continue;
    const destino = await destinoWhatsAppCritico(workspaceId, await leerConfigGravedad(workspaceId)).catch(() => null);
    if (!destino) continue;
    const resultado = await mandarWhatsAppAlEquipo({
      workspaceId,
      area: "sistemas",
      ahora: pedido.ahora,
      pedido: {
        tipo: "ALEXANDER",
        numero: destino.numero,
        destinatario: "Alexander",
        // Tecnología (19-nov-2026): queda en la página de Alertas en Media, no llega al WhatsApp de Alexander.
        prioridad: "MEDIA",
        titulo: pedido.titulo,
        texto: pedido.texto,
      },
    });
    return { mandada: resultado.ok, motivo: resultado.ok ? null : (resultado.motivo ?? "no se mandó") };
  }
  return { mandada: false, motivo: "ningún negocio tiene número del administrador y línea Admin en Mi empresa → Equipo" };
}

type FilaConsultaLenta = { datname: string | null; segundos: unknown; query: string | null };

/**
 * Las consultas que llevan más de 10 s corriendo, de cualquier base de este Postgres (máximo 5, la más vieja
 * primero). Solo lee pg_stat_activity, con un tope de 3 s para que la propia lectura nunca se quede pegada.
 * Solo columnas que existen desde Postgres 10. Sin el permiso pg_read_all_stats, `query` de otros usuarios
 * llega como "<insufficient privilege>" y el resumen lo dice así.
 */
async function leerConsultasLentas(): Promise<ConsultaLenta[]> {
  const filas = await prisma.$transaction(
    async (tx) => {
      // SET LOCAL: el tope vale solo dentro de esta transacción.
      await tx.$executeRaw`SET LOCAL statement_timeout = 3000`;
      return tx.$queryRaw<FilaConsultaLenta[]>`
        SELECT datname, EXTRACT(EPOCH FROM now() - query_start) AS segundos, query
        FROM pg_stat_activity
        WHERE state = 'active'
          AND backend_type = 'client backend'
          AND pid <> pg_backend_pid()
          AND query_start < now() - interval '10 seconds'
        ORDER BY query_start
        LIMIT 5`;
    },
    { timeout: 5000 },
  );
  return filas.map((fila) => ({
    base: fila.datname ?? "",
    // EXTRACT devuelve numeric (Decimal en Prisma) desde Postgres 14 y double antes.
    segundos: Number(String(fila.segundos ?? 0)) || 0,
    texto: fila.query,
  }));
}

export async function POST(request: Request) {
  const { status, cuerpo } = await recibirMetricaServidor(
    { headers: request.headers, leerJson: () => request.json() },
    {
      ahora: () => new Date(),
      autorizado: autorizadoPorElReloj,
      guardar: async (muestra, tomadaEn) => {
        await prisma.metricaServidor.create({
          data: {
            tomadaEn,
            cpuTotal: muestra.cpuTotal,
            load1: muestra.load1,
            nucleos: muestra.nucleos,
            memUsadaMb: muestra.memUsadaMb,
            memTotalMb: muestra.memTotalMb,
            swapUsadoMb: muestra.swapUsadoMb,
            discoUsadoGb: muestra.discoUsadoGb,
            discoTotalGb: muestra.discoTotalGb,
            contenedores: muestra.contenedores as unknown as Prisma.InputJsonValue,
          },
          select: { id: true },
        });
      },
      borrarAntesDe: async (fecha) => (await prisma.metricaServidor.deleteMany({ where: { tomadaEn: { lt: fecha } } })).count,
      ultimas: (cuantas) =>
        prisma.metricaServidor.findMany({
          orderBy: { tomadaEn: "desc" },
          take: cuantas,
          select: { cpuTotal: true, load1: true, nucleos: true },
        }),
      leerEstado: async () =>
        (await prisma.appSetting.findUnique({ where: { key: CLAVE_ESTADO_ALERTA_CPU }, select: { value: true } }))?.value ?? null,
      guardarEstado: async (value) => {
        await prisma.appSetting.upsert({
          where: { key: CLAVE_ESTADO_ALERTA_CPU },
          create: { key: CLAVE_ESTADO_ALERTA_CPU, value },
          update: { value },
        });
      },
      ultimosContenedores: async (cuantas) =>
        (
          await prisma.metricaServidor.findMany({
            orderBy: { tomadaEn: "desc" },
            take: cuantas,
            select: { contenedores: true },
          })
        ).map((foto) => foto.contenedores),
      leerEstadoBase: async () =>
        (await prisma.appSetting.findUnique({ where: { key: CLAVE_ESTADO_ALERTA_CPU_BASE }, select: { value: true } }))
          ?.value ?? null,
      guardarEstadoBase: async (value) => {
        await prisma.appSetting.upsert({
          where: { key: CLAVE_ESTADO_ALERTA_CPU_BASE },
          create: { key: CLAVE_ESTADO_ALERTA_CPU_BASE, value },
          update: { value },
        });
      },
      leerConsultasLentas,
      leerEstadoConsultas: async () =>
        (await prisma.appSetting.findUnique({ where: { key: CLAVE_CONSULTAS_LENTAS }, select: { value: true } }))?.value ??
        null,
      guardarEstadoConsultas: async (value) => {
        await prisma.appSetting.upsert({
          where: { key: CLAVE_CONSULTAS_LENTAS },
          create: { key: CLAVE_CONSULTAS_LENTAS, value },
          update: { value },
        });
      },
      avisar: avisarAlDueno,
      registrar: (mensaje) => console.warn(mensaje),
    },
  );
  // Aprovecha este reloj (cada minuto) para vigilar la fábrica de software; nunca tumba la respuesta.
  if (status >= 200 && status < 300) await revisarFabricaDelCrm().catch(() => null);
  return NextResponse.json(cuerpo, { status });
}

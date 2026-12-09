// Recordatorios internos del equipo (parte 2): el aviso por WhatsApp a la hora exacta. Una vuelta cada minuto desde el cron
// de seguimientos. NO usa mandarWhatsAppAlEquipo (tiene la regla de un envío por día y su propio interruptor): manda por la
// línea interna con la misma lectura de equipo y la misma función de envío, pero con su propio control de "una sola vez".
// Todo lo que toca base, línea o envío entra por `DependenciasDeAvisos`, así la prueba lo reemplaza con dobles.
import { estaEnElEquipo } from "@/features/agentes-de-area/dominio/reglas";
import { leerEquipoDeAvisos } from "@/features/agentes-de-area/servicios/config";
import { leerConfigGravedad, lineaInterna } from "@/features/avisos-gravedad/servicios/enrutador";
import { normalizarTelefono, telefonoGuardado } from "@/features/tableros-inteligentes/services/avisos-al-dueno";
import { sendEvolutionTextMessageWithReconnect } from "@/lib/evolution";
import { prisma } from "@/lib/prisma";

import { MAX_INTENTOS, VENTANA_DE_AVISO_MS, quedanIntentos, textoDelAviso } from "../dominio/reglas";
import { numeroParaAvisar } from "./recordatorios";

/** Cuántos recordatorios se miran por vuelta (el resto sale en la vuelta siguiente). */
export const LIMITE_POR_VUELTA = 50;

export const MOTIVO_NO_ES_DEL_EQUIPO = "no es del equipo";
export const MOTIVO_SIN_LINEA = "no hay línea interna para avisar";
export const MOTIVO_LINEA_DE_VENTAS = "la línea interna es de ventas: no se mandó";
const NOMBRE_SIN_DATO = "alguien del equipo";

/** Los estados desde donde se puede tomar un aviso: SIN_NUMERO se vuelve a probar mientras no pasen las 12 h. */
const POR_AVISAR = ["PENDIENTE", "SIN_NUMERO"];

export type FilaPorAvisar = {
  id: string;
  workspaceId: string;
  paraUserId: string;
  creadoPorUserId: string;
  texto: string;
  fechaHora: Date;
  aviso: string;
  intentos: number;
};

/** Lo que se usa de Prisma (el modelo `recordatorio`). */
export type PrismaDeAvisos = {
  recordatorio: {
    updateMany: (args: { where: Record<string, unknown>; data: Record<string, unknown> }) => Promise<{ count: number }>;
    findMany: (args: {
      where: Record<string, unknown>;
      orderBy?: Record<string, unknown> | Record<string, unknown>[];
      take?: number;
    }) => Promise<FilaPorAvisar[]>;
    update: (args: { where: { id: string }; data: Record<string, unknown> }) => Promise<unknown>;
  };
};

export type DependenciasDeAvisos = {
  prisma: PrismaDeAvisos;
  /** El número al que se le avisa a una persona (su número de avisos o, si es el dueño, su teléfono). */
  numeroPara: (workspaceId: string, userId: string) => Promise<string | null>;
  /** Los números de la lista del equipo (Mi empresa → Equipo) más el teléfono del dueño: los únicos que pueden recibir. */
  numerosPermitidos: (workspaceId: string) => Promise<string[]>;
  /** La línea interna (Admin) y si es de ventas. null si no hay. */
  lineaDeAvisos: (workspaceId: string) => Promise<{ instancia: string; esDeVentas: boolean } | null>;
  nombreDe: (workspaceId: string, userId: string) => Promise<string | null>;
  enviar: (input: { instancia: string; numero: string; texto: string }) => Promise<unknown>;
};

export type ResultadoDeAvisos = {
  revisados: number;
  enviados: number;
  sinNumero: number;
  fallidos: number;
  reintentos: number;
  noSeAvisaron: number;
};

const mensajeDe = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 300);

/**
 * Una vuelta de avisos. Nunca manda dos veces el mismo recordatorio: lo aparta con un updateMany condicionado al estado
 * (si otra vuelta ya lo tomó, count es 0 y se salta). El aviso sale a la hora exacta, aunque sea de noche.
 */
export async function procesarAvisosVencidos(dependencias: DependenciasDeAvisos, ahora: Date = new Date()): Promise<ResultadoDeAvisos> {
  const { prisma: base } = dependencias;
  const resultado: ResultadoDeAvisos = { revisados: 0, enviados: 0, sinNumero: 0, fallidos: 0, reintentos: 0, noSeAvisaron: 0 };
  const limite = new Date(ahora.getTime() - VENTANA_DE_AVISO_MS);

  // 1. Lo que lleva más de 12 horas vencido ya no se avisa.
  const viejos = await base.recordatorio.updateMany({
    where: { aviso: { in: POR_AVISAR }, borradoEn: null, hechoEn: null, fechaHora: { lt: limite } },
    data: { aviso: "NO_SE_AVISO", avisoMotivo: "pasaron más de 12 horas desde la hora" },
  });
  resultado.noSeAvisaron = viejos.count;

  // 2. Lo que ya llegó a su hora (y no pasó la ventana), sin borrados ni hechos.
  const filas = await base.recordatorio.findMany({
    where: { aviso: { in: POR_AVISAR }, borradoEn: null, hechoEn: null, fechaHora: { lte: ahora, gte: limite } },
    orderBy: { fechaHora: "asc" },
    take: LIMITE_POR_VUELTA,
  });

  const lineas = new Map<string, Awaited<ReturnType<DependenciasDeAvisos["lineaDeAvisos"]>>>();
  const permitidos = new Map<string, string[]>();

  for (const fila of filas) {
    resultado.revisados += 1;
    // Apartado = ya está en ENVIANDO. Si algo lanza antes de mandar, no se queda ahí para siempre: pasa a FALLO.
    let apartadoSinMandar = false;
    try {
      // Sin número: queda SIN_NUMERO y se vuelve a probar en la vuelta siguiente (si guardan el número antes de la hora,
      // sale). No gasta intentos.
      const numero = await dependencias.numeroPara(fila.workspaceId, fila.paraUserId);
      if (!numero) {
        if (fila.aviso !== "SIN_NUMERO") {
          await base.recordatorio.updateMany({
            where: { id: fila.id, aviso: fila.aviso },
            data: { aviso: "SIN_NUMERO", avisoMotivo: "la persona no tiene número de avisos" },
          });
        }
        resultado.sinNumero += 1;
        continue;
      }

      // Se aparta antes de mandar: si count es 0, otra vuelta ya lo tomó.
      const apartado = await base.recordatorio.updateMany({
        where: { id: fila.id, aviso: fila.aviso, borradoEn: null, hechoEn: null },
        data: { aviso: "ENVIANDO", avisoMotivo: null, intentos: { increment: 1 } },
      });
      if (apartado.count === 0) continue;
      apartadoSinMandar = true;
      const intentos = fila.intentos + 1;

      const fallar = async (motivo: string) => {
        await base.recordatorio.update({ where: { id: fila.id }, data: { aviso: "FALLO", avisoMotivo: motivo } });
        resultado.fallidos += 1;
      };

      // Seguridad: solo a un número del equipo (o el teléfono del dueño). Un cliente nunca.
      if (!permitidos.has(fila.workspaceId)) permitidos.set(fila.workspaceId, await dependencias.numerosPermitidos(fila.workspaceId));
      if (!estaEnElEquipo(numero, permitidos.get(fila.workspaceId) ?? [])) {
        await fallar(MOTIVO_NO_ES_DEL_EQUIPO);
        continue;
      }

      // La línea interna, nunca una de ventas.
      if (!lineas.has(fila.workspaceId)) lineas.set(fila.workspaceId, await dependencias.lineaDeAvisos(fila.workspaceId).catch(() => null));
      const linea = lineas.get(fila.workspaceId);
      if (!linea) {
        await fallar(MOTIVO_SIN_LINEA);
        continue;
      }
      if (linea.esDeVentas) {
        await fallar(MOTIVO_LINEA_DE_VENTAS);
        continue;
      }

      const quien = (await dependencias.nombreDe(fila.workspaceId, fila.creadoPorUserId).catch(() => null)) ?? NOMBRE_SIN_DATO;
      try {
        apartadoSinMandar = false;
        await dependencias.enviar({ instancia: linea.instancia, numero, texto: textoDelAviso(fila.texto, quien) });
      } catch (error) {
        const motivo = `no salió: ${mensajeDe(error)}`;
        if (quedanIntentos(intentos)) {
          await base.recordatorio.update({ where: { id: fila.id }, data: { aviso: "PENDIENTE", avisoMotivo: motivo } });
          resultado.reintentos += 1;
        } else {
          await fallar(`${motivo} (${MAX_INTENTOS} intentos)`);
        }
        continue;
      }
      await base.recordatorio.update({ where: { id: fila.id }, data: { aviso: "ENVIADO", avisoMotivo: null, avisadoEn: ahora } });
      resultado.enviados += 1;
    } catch (error) {
      // Un recordatorio con error no frena a los demás.
      console.error("[recordatorios] aviso con error", fila.id, mensajeDe(error));
      if (apartadoSinMandar) {
        await base.recordatorio
          .update({ where: { id: fila.id }, data: { aviso: "FALLO", avisoMotivo: "error antes de mandar: no se mandó" } })
          .then(() => {
            resultado.fallidos += 1;
          })
          .catch(() => {});
      }
    }
  }
  return resultado;
}

/** Las dependencias de verdad. */
function dependenciasReales(): DependenciasDeAvisos {
  return {
    prisma: prisma as unknown as PrismaDeAvisos,
    numeroPara: numeroParaAvisar,
    numerosPermitidos: async (workspaceId) => {
      const equipo = await leerEquipoDeAvisos(workspaceId);
      const dueno = normalizarTelefono(await telefonoGuardado(workspaceId));
      return [...equipo.map((persona) => persona.numero), ...(dueno ? [dueno] : [])];
    },
    lineaDeAvisos: async (workspaceId) => {
      const config = await leerConfigGravedad(workspaceId);
      const linea = await lineaInterna(workspaceId, config);
      if (!linea) return null;
      const canal = await prisma.whatsAppChannel.findFirst({ where: { id: linea.canalId, workspaceId }, select: { purpose: true } });
      // Si no se puede leer la línea, se trata como de ventas: ante la duda no se manda.
      return { instancia: linea.instancia, esDeVentas: !canal || canal.purpose === "SALES" };
    },
    nombreDe: async (_workspaceId, userId) => {
      const usuario = await prisma.user.findUnique({ where: { id: userId }, select: { name: true, email: true } });
      return usuario?.name?.trim() || usuario?.email || null;
    },
    enviar: ({ instancia, numero, texto }) => sendEvolutionTextMessageWithReconnect({ instanceName: instancia, phoneNumber: numero, text: texto }),
  };
}

/** La vuelta que corre el cron cada minuto. */
export async function avisarRecordatoriosVencidos(ahora: Date = new Date()): Promise<ResultadoDeAvisos> {
  return procesarAvisosVencidos(dependenciasReales(), ahora);
}

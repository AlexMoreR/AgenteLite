import type { Prisma } from "@prisma/client";

import { prisma } from "@/lib/prisma";
import { enviarAlDueno, igualNumero, telefonoGuardado } from "./avisos-al-dueno";
import { dudasQueSiguen } from "./reglas-trabajador";
import { responderPreguntaDeTarjeta, tarjetaDelTrabajador } from "./trabajador";

/*
  RESPUESTA DEL DUEÑO POR WHATSAPP (9-dic-2026, parte 3 de «Preguntas del Coordinador por WhatsApp»).

  Alexander contesta directo en el WhatsApp de la línea Admin y la respuesta llega a la tarjeta, sin abrir el tablero. Solo actúa si el
  mensaje ENTRA a la línea de tipo ADMIN y viene del teléfono guardado del dueño. La tarjeta se elige por el «T-n» del texto, si no
  por el «T-n» del mensaje citado (cuando el gateway trae la cita) y, si no hay número, por la única duda que sigue sin responder de
  las últimas 24 h. Con cero o con más de una, no guarda nada.

  Guarda con responderPreguntaDeTarjeta (la misma de la acción `responder` y de la voz): respuestaDelDueno, la tarjeta «Ajustar T-n»
  y el caso «ok» que solo se anota. Confirma con UNA línea por la línea Admin al número del dueño. Nunca lanza.
*/

export const HORAS_DE_LA_DUDA = 24;
const MS_HORA = 3_600_000;
const QUIEN_POR_WHATSAPP = "whatsapp:dueño";

export type MensajeParaElDueno = {
  workspaceId: string;
  /** El tipo de la línea que lo recibió (WhatsAppChannel.purpose): solo vale "ADMIN". */
  tipoDeLinea: string | null | undefined;
  /** true si el mensaje SALE de la línea: no se mira. */
  fromMe: boolean;
  /** El teléfono de quien escribió. */
  telefono: string | null | undefined;
  texto: string | null | undefined;
  /** El texto del mensaje citado, si el gateway lo trae; si no, se ignora. */
  textoCitado?: string | null;
  ahora?: Date;
};

/** El primer «T-n» del texto (sin importar mayúsculas), o null. */
export function numeroDeTarjetaEnElTexto(texto: string | null | undefined): number | null {
  const encontrado = /(?<![A-Za-z0-9])T-(\d{1,9})(?!\d)/i.exec(texto ?? "");
  return encontrado ? Number(encontrado[1]) : null;
}

/** Los números de las tarjetas con una duda que sigue sin responder, hecha en las últimas 24 h. */
async function tarjetasConDudaAbierta(workspaceId: string, ahora: Date): Promise<number[]> {
  const desde = new Date(ahora.getTime() - HORAS_DE_LA_DUDA * MS_HORA);
  const filas = await prisma.tarjetaTablero.findMany({
    where: { tablero: { workspaceId }, borradoEn: null, actualizadoEn: { gte: desde } },
    select: { numero: true, resultado: true },
    take: 500,
  });
  return filas
    .filter((fila) => dudasQueSiguen(fila.resultado).some((d) => d.respondida !== true && Date.parse(d.cuando) >= desde.getTime()))
    .map((fila) => fila.numero);
}

/** Qué tarjeta se responde: por el texto, por la cita o por la única duda abierta. Null si no hay una sola. */
async function elegirTarjeta(mensaje: MensajeParaElDueno, ahora: Date): Promise<number | null> {
  const porTexto = numeroDeTarjetaEnElTexto(mensaje.texto);
  if (porTexto !== null) return porTexto;
  const porCita = numeroDeTarjetaEnElTexto(mensaje.textoCitado);
  if (porCita !== null) return porCita;
  const abiertas = await tarjetasConDudaAbierta(mensaje.workspaceId, ahora);
  return abiertas.length === 1 ? abiertas[0] : null;
}

/**
 * Si el mensaje es del dueño a la línea Admin, lo guarda como respuesta de la tarjeta que toca y confirma por WhatsApp.
 * Devuelve el número de la tarjeta respondida o null. Nunca lanza.
 */
export async function respuestaDelDuenoPorWhatsapp(mensaje: MensajeParaElDueno): Promise<number | null> {
  try {
    const texto = (mensaje.texto ?? "").trim();
    if (mensaje.fromMe || mensaje.tipoDeLinea !== "ADMIN" || !texto || !mensaje.telefono) return null;
    const guardado = await telefonoGuardado(mensaje.workspaceId);
    if (!guardado || !igualNumero(mensaje.telefono, guardado)) return null;

    const ahora = mensaje.ahora ?? new Date();
    const numero = await elegirTarjeta(mensaje, ahora);
    if (numero === null) return null;

    const fila = await prisma.tarjetaTablero.findFirst({
      where: { numero, tablero: { workspaceId: mensaje.workspaceId }, borradoEn: null },
      select: { id: true },
    });
    if (!fila) return null;

    const actual = await tarjetaDelTrabajador({ claveId: "", workspaceId: mensaje.workspaceId, nombre: "whatsapp" }, fila.id);
    await responderPreguntaDeTarjeta({
      workspaceId: mensaje.workspaceId,
      actual,
      cuerpo: { texto, quien: "Alexander" },
      ahora,
      quien: QUIEN_POR_WHATSAPP,
      anotar: async (tx, estadoAntes, vuelve, corto) => {
        await tx.historialTarjeta.create({
          data: {
            tarjetaId: actual.id,
            quien: QUIEN_POR_WHATSAPP,
            origen: "WHATSAPP",
            accion: "estado",
            antes: { estado: estadoAntes } as Prisma.InputJsonValue,
            despues: { estado: vuelve, nota: `respuesta del dueño por WhatsApp: ${corto}` } as Prisma.InputJsonValue,
          },
        });
      },
    });

    await enviarAlDueno(mensaje.workspaceId, `Listo, lo anoté en la T-${numero} y ajusto lo que haga falta.`, 1);
    return numero;
  } catch (error) {
    console.warn("[respuesta-por-whatsapp] no se pudo guardar la respuesta", { error: error instanceof Error ? error.message : String(error) });
    return null;
  }
}

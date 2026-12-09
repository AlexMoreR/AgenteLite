import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { sendEvolutionTextMessageWithReconnect } from "@/lib/evolution";
import { normalizarTelefono, telefonoGuardado } from "./avisos-al-dueno";
import { dudasQueSiguen } from "./reglas-trabajador";
import { responderPreguntaDeTarjeta } from "./trabajador";

/*
  Alexander responde directo en el WhatsApp de la línea Admin (parte 3 de 4 de «Preguntas del Coordinador por WhatsApp»).

  El webhook de la línea solo llama a respuestaDelDuenoPorWhatsapp(...) al final del mensaje entrante; todo lo demás (validar quién
  escribe, elegir la tarjeta, guardar y confirmar) vive aquí. Nunca lanza: si algo falla, solo se registra.

  La tarjeta se elige así: 1) el «T-n» del texto; 2) el «T-n» del mensaje citado (si el gateway trae el texto citado);
  3) la única duda sin responder de las últimas 24 h. Con cero o más de una, no se guarda nada.
*/

export type MensajeDeLaLinea = {
  workspaceId: string;
  /** Para qué sirve la línea que recibió el mensaje (WhatsAppChannel.purpose): solo «ADMIN» cuenta. */
  tipoDeLinea: string | null | undefined;
  /** Nombre de la instancia de la línea que lo recibió: por ahí sale la confirmación. */
  instancia: string | null | undefined;
  /** true solo si es un mensaje nuevo que ENTRA a la línea (no salientes, ediciones, borrados ni llamadas). */
  entrante: boolean;
  /** Teléfono de quien escribe. */
  telefono: string | null | undefined;
  texto: string | null | undefined;
  /** Texto del mensaje al que respondió (si el gateway lo trae). */
  citado?: string | null;
};

const HORAS_DE_LA_DUDA = 24;
const MS_HORA = 3_600_000;

const SELECT_TARJETA = {
  id: true,
  numero: true,
  tableroId: true,
  titulo: true,
  detalle: true,
  estado: true,
  repo: true,
  plan: true,
  resultado: true,
  zonaProtegida: true,
  riesgo: true,
  riesgoMotivo: true,
  riesgoPor: true,
  intentos: true,
  reparaciones: true,
  trabajoIniciadoEn: true,
  trabajoVenceEn: true,
  ultimoLatidoEn: true,
  actualizadoEn: true,
  tablero: { select: { nombre: true } },
} as const;

type Tarjeta = Parameters<typeof responderPreguntaDeTarjeta>[0]["actual"];

const mismoNumero = (a: string | null | undefined, b: string | null | undefined) => {
  const x = String(a ?? "").replace(/\D/g, "");
  const y = String(b ?? "").replace(/\D/g, "");
  return Boolean(x && y) && (x === y || (x.length >= 10 && y.length >= 10 && x.slice(-10) === y.slice(-10)));
};

/** El primer «T-n» del texto (también «t77» o «T 77»), o null. */
export function numeroDeTarjetaEnElTexto(texto: string | null | undefined): number | null {
  const encontrado = /(?<![A-Za-z0-9])T[\s-]?(\d{1,9})(?!\d)/i.exec(texto ?? "");
  const numero = encontrado ? Number(encontrado[1]) : NaN;
  return Number.isSafeInteger(numero) && numero > 0 ? numero : null;
}

async function tarjetaPorNumero(workspaceId: string, numero: number): Promise<Tarjeta | null> {
  return prisma.tarjetaTablero.findFirst({
    where: { numero, borradoEn: null, tablero: { workspaceId } },
    select: SELECT_TARJETA,
  });
}

/** La única tarjeta con una duda sin responder de las últimas 24 h. Con cero o más de una duda, null. */
async function laUnicaDudaAbierta(workspaceId: string, ahora: Date): Promise<Tarjeta | null> {
  const desde = new Date(ahora.getTime() - HORAS_DE_LA_DUDA * MS_HORA);
  const candidatas = await prisma.tarjetaTablero.findMany({
    where: { borradoEn: null, tablero: { workspaceId }, actualizadoEn: { gte: desde } },
    select: SELECT_TARJETA,
    take: 500,
  });
  const abiertas: { tarjeta: Tarjeta; dudas: number }[] = [];
  for (const tarjeta of candidatas) {
    const dudas = dudasQueSiguen(tarjeta.resultado).filter((d) => d.respondida !== true && Date.parse(d.cuando) >= desde.getTime());
    if (dudas.length) abiertas.push({ tarjeta, dudas: dudas.length });
  }
  // Una sola duda en total: con dos (aunque sean de la misma tarjeta) no se adivina a cuál responde.
  return abiertas.length === 1 && abiertas[0].dudas === 1 ? abiertas[0].tarjeta : null;
}

export async function respuestaDelDuenoPorWhatsapp(mensaje: MensajeDeLaLinea): Promise<void> {
  try {
    const texto = (mensaje.texto ?? "").trim();
    if (!mensaje.entrante || mensaje.tipoDeLinea !== "ADMIN" || !texto || !mensaje.telefono || !mensaje.workspaceId) return;

    const guardado = normalizarTelefono(await telefonoGuardado(mensaje.workspaceId));
    if (!guardado || !mismoNumero(guardado, mensaje.telefono)) return;

    const ahora = new Date();
    const numero = numeroDeTarjetaEnElTexto(texto) ?? numeroDeTarjetaEnElTexto(mensaje.citado);
    const tarjeta = numero != null ? await tarjetaPorNumero(mensaje.workspaceId, numero) : await laUnicaDudaAbierta(mensaje.workspaceId, ahora);
    if (!tarjeta) return;

    const salida = await responderPreguntaDeTarjeta({
      workspaceId: mensaje.workspaceId,
      actual: tarjeta,
      cuerpo: { texto, quien: "Alexander (WhatsApp)" },
      ahora,
      quien: "whatsapp-dueno",
      anotar: async (tx, estadoAntes, vuelve, corto) => {
        await tx.historialTarjeta.create({
          data: {
            tarjetaId: tarjeta.id,
            quien: "whatsapp-dueno",
            origen: "TRABAJADOR",
            accion: "estado",
            antes: { estado: estadoAntes } as Prisma.InputJsonValue,
            despues: { estado: vuelve, nota: `respuesta del dueño por WhatsApp: ${corto}` } as Prisma.InputJsonValue,
          },
        });
      },
    });
    if (!salida?.ok || !mensaje.instancia) return;

    try {
      await sendEvolutionTextMessageWithReconnect({
        instanceName: mensaje.instancia,
        phoneNumber: guardado,
        text: `Listo, lo anoté en la T-${tarjeta.numero} y ajusto lo que haga falta.`,
      });
    } catch (error) {
      console.warn("[respuesta-por-whatsapp] la respuesta se guardó pero no salió la confirmación", {
        tarjeta: tarjeta.numero,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  } catch (error) {
    // Un 409 («no espera respuesta», «cambió mientras tanto») es normal: no se guarda y no se confirma.
    console.warn("[respuesta-por-whatsapp] no se guardó la respuesta", { error: error instanceof Error ? error.message : String(error) });
  }
}

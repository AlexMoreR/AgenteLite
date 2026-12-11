import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { sendEvolutionTextMessageWithReconnect } from "@/lib/evolution";
import { normalizarTelefono, telefonoGuardado } from "./avisos-al-dueno";
import { destinoDelAviso, destinosReales, type DestinosDelNegocio } from "./aviso-al-que-pidio";
import { conFirma, textoDeLaPreguntaDeLaDuda } from "./aviso-de-fila";
import { explicacionSinIA, llamarALaIAde, pareceUnaDuda, resumirPregunta, siguientePasoDeLaConversacion, textoDelTope } from "./conversacion-de-la-duda";
import {
  conMensajeDeConversacion,
  debeCerrarse,
  dudaAbierta,
  dudasQueSiguen,
  esUnNo,
  preguntaDeLaTarjeta,
  resultadoConDudaActualizada,
  TOPE_DE_MENSAJES_DE_LA_DUDA,
  type DudaQueSigue,
} from "./reglas-trabajador";
import { responderPreguntaDeTarjeta } from "./trabajador";

/*
  Alexander responde directo en el WhatsApp de la línea Admin (parte 3 de 4 de «Preguntas del Coordinador por WhatsApp»).

  El webhook de la línea solo llama a respuestaDelDuenoPorWhatsapp(...) al final del mensaje entrante; todo lo demás (validar quién
  escribe, elegir la tarjeta, guardar y confirmar) vive aquí. Nunca lanza: si algo falla, solo se registra.

  La tarjeta se elige así: 1) el «T-n» del texto; 2) el «T-n» del mensaje citado (si el gateway trae el texto citado);
  3) la única duda sin responder de las últimas 24 h. Con cero o más de una, no se guarda nada.

  Duda en dos pasos (parte 2): ANTES de eso se busca una duda abierta con saludo (`saludoEn`) cuyo destinatario sea el número que
  escribe (`para`, o el dueño si no tiene). Si hay, se conversa con ese número (conversarLaDuda) y no se sigue con la T-1200. Si hay
  varias del mismo número, gana la que tiene el saludo más reciente (o la del «T-n» que escriba). Mientras nadie ponga `saludoEn`
  (parte 3), esto no encuentra nada y todo queda como antes.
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
    const dudas = dudasQueSiguen(tarjeta.resultado).filter((d) => d.respondida !== true && !d.saludoEn && Date.parse(d.cuando) >= desde.getTime());
    if (dudas.length) abiertas.push({ tarjeta, dudas: dudas.length });
  }
  // Una sola duda en total: con dos (aunque sean de la misma tarjeta) no se adivina a cuál responde.
  return abiertas.length === 1 && abiertas[0].dudas === 1 ? abiertas[0].tarjeta : null;
}

/* ─────────────── duda en dos pasos: la conversación ── */

const HORAS_DE_BUSQUEDA_DE_DUDAS = 72;
const TEXTO_DEL_NO = "Listo, sigo con lo que dice el plan.";

type DudaHallada = { tarjeta: Tarjeta; duda: DudaQueSigue; numero: string; nombre: string; esDueno: boolean };

const mismaDuda = (a: Pick<DudaQueSigue, "pregunta" | "cuando">, b: Pick<DudaQueSigue, "pregunta" | "cuando">) => a.pregunta === b.pregunta && a.cuando === b.cuando;

/**
 * Cambia UNA duda de la tarjeta sobre lo más fresco que hay (el Coordinador pudo guardar algo mientras tanto): solo escribe si nadie
 * tocó la tarjeta entre leerla y escribirla (`actualizadoEn`), con un reintento; el mismo cuidado de marcarDudaAvisada. `cambios`
 * recibe la duda fresca. Devuelve la duda ya guardada, o null si no se pudo (la tarjeta cambió, se borró o la duda ya está cerrada).
 */
async function cambiarDuda(tarjetaId: string, duda: Pick<DudaQueSigue, "pregunta" | "cuando">, cambios: (fresca: DudaQueSigue) => Partial<DudaQueSigue>): Promise<DudaQueSigue | null> {
  try {
    for (let intento = 0; intento < 2; intento += 1) {
      const fresco = await prisma.tarjetaTablero.findFirst({ where: { id: tarjetaId, borradoEn: null }, select: { resultado: true, actualizadoEn: true } });
      if (!fresco) return null;
      const fresca = dudasQueSiguen(fresco.resultado).find((d) => mismaDuda(d, duda));
      if (!fresca || fresca.cerradaEn) return null;
      const nuevo = { ...fresca, ...cambios(fresca) };
      const resultado = resultadoConDudaActualizada(fresco.resultado, duda, nuevo);
      const hecho = await prisma.tarjetaTablero.updateMany({
        where: { id: tarjetaId, borradoEn: null, actualizadoEn: fresco.actualizadoEn },
        data: { resultado: resultado as Prisma.InputJsonValue },
      });
      if (hecho.count === 1) return nuevo;
    }
    console.warn("[respuesta-por-whatsapp] no se pudo guardar la duda (la tarjeta cambió)", tarjetaId);
  } catch (error) {
    console.warn("[respuesta-por-whatsapp] no se pudo guardar la duda", tarjetaId, error instanceof Error ? error.message : String(error));
  }
  return null;
}

/** El mensaje que se agrega a la conversación (se queda con los últimos 20). */
const conversacionCon = (duda: DudaQueSigue, quien: "persona" | "agente", texto: string, ahora: Date) => conMensajeDeConversacion(duda, quien, texto, ahora).conversacion;

/**
 * La duda abierta (con saludo) cuyo destinatario es este número, o null. Las que ya llevan más de 24 h sin movimiento se cierran
 * sin respuesta y no cuentan. Nunca lanza: si algo falla, null (y la T-1200 sigue como antes).
 */
async function dudaDeEsteNumero(workspaceId: string, telefono: string, numeroDeTarjeta: number | null, ahora: Date): Promise<DudaHallada | null> {
  try {
    const desde = new Date(ahora.getTime() - HORAS_DE_BUSQUEDA_DE_DUDAS * MS_HORA);
    const candidatas = await prisma.tarjetaTablero.findMany({
      where: { borradoEn: null, tablero: { workspaceId }, actualizadoEn: { gte: desde }, ...(numeroDeTarjeta != null ? { numero: numeroDeTarjeta } : {}) },
      select: SELECT_TARJETA,
      take: 500,
    });
    let destinos: DestinosDelNegocio | null = null;
    let numeroDelDueno: string | null | undefined;
    const hallazgos: DudaHallada[] = [];
    for (const tarjeta of candidatas) {
      for (const duda of dudasQueSiguen(tarjeta.resultado).filter(dudaAbierta)) {
        let numero: string | null;
        let nombre = "Alexander";
        let esDueno = true;
        if (duda.para) {
          destinos ??= await destinosReales(workspaceId);
          const destino = destinoDelAviso(duda.para, destinos);
          numero = destino?.numero ?? null;
          nombre = destino?.nombre || nombre;
          esDueno = Boolean(destino) && (duda.para === "ALEXANDER" || duda.para === "AGENTE");
        } else {
          if (numeroDelDueno === undefined) numeroDelDueno = normalizarTelefono(await telefonoGuardado(workspaceId));
          numero = numeroDelDueno;
        }
        if (!numero || !mismoNumero(numero, telefono)) continue;
        if (debeCerrarse(duda, ahora)) {
          await cambiarDuda(tarjeta.id, duda, () => ({ cerradaEn: ahora.toISOString() }));
          continue;
        }
        hallazgos.push({ tarjeta, duda, numero, nombre, esDueno });
      }
    }
    hallazgos.sort((a, b) => Date.parse(b.duda.saludoEn ?? "") - Date.parse(a.duda.saludoEn ?? ""));
    return hallazgos[0] ?? null;
  } catch (error) {
    console.warn("[respuesta-por-whatsapp] no se pudo buscar la duda de este número", error instanceof Error ? error.message : String(error));
    return null;
  }
}

/** Manda por la línea que recibió el mensaje (la Admin). Nunca lanza; dice si salió. */
async function enviarPorLaLinea(instancia: string, numero: string, texto: string): Promise<boolean> {
  try {
    await sendEvolutionTextMessageWithReconnect({ instanceName: instancia, phoneNumber: numero, text: texto });
    return true;
  } catch (error) {
    console.warn("[respuesta-por-whatsapp] no salió el mensaje de la conversación", { numero: `…${numero.slice(-4)}`, error: error instanceof Error ? error.message : String(error) });
    return false;
  }
}

/** Guarda la respuesta por la misma ruta de la T-1200 (si la tarjeta ya está construida, crea «Ajustar T-n a tu respuesta»). */
async function guardarRespuesta(tarjeta: Tarjeta, workspaceId: string, texto: string, quien: { etiqueta: string; historial: string; nota: string }, ahora: Date) {
  return responderPreguntaDeTarjeta({
    workspaceId,
    actual: tarjeta,
    cuerpo: { texto, quien: quien.etiqueta },
    ahora,
    quien: quien.historial,
    anotar: async (tx, estadoAntes, vuelve, corto) => {
      await tx.historialTarjeta.create({
        data: {
          tarjetaId: tarjeta.id,
          quien: quien.historial,
          origen: "TRABAJADOR",
          accion: "estado",
          antes: { estado: estadoAntes } as Prisma.InputJsonValue,
          despues: { estado: vuelve, nota: `${quien.nota}: ${corto}` } as Prisma.InputJsonValue,
        },
      });
    },
  });
}

/** Un mensaje de la persona a la que se le hizo una duda: el «no», el primer sí, o la conversación hasta tener la respuesta. */
async function conversarLaDuda(mensaje: MensajeDeLaLinea, texto: string, hallada: DudaHallada, ahora: Date): Promise<void> {
  const instancia = mensaje.instancia;
  if (!instancia) return;
  const { tarjeta, numero } = hallada;
  const iso = ahora.toISOString();
  const quien = hallada.esDueno
    ? { etiqueta: "Alexander (WhatsApp)", historial: "whatsapp-dueno", nota: "respuesta del dueño por WhatsApp" }
    : { etiqueta: `${hallada.nombre || "Equipo"} (WhatsApp)`, historial: "whatsapp-equipo", nota: `respuesta de ${hallada.nombre || "una persona del equipo"} por WhatsApp` };
  // Todo mensaje lleva la firma de quien pregunta; la conversación guardada queda SIN firma (la IA no la repite ni la lee como dicha).
  const de = hallada.duda.de;
  const enviarYAnotar = async (duda: DudaQueSigue, envio: string) => {
    if (await enviarPorLaLinea(instancia, numero, conFirma(envio, de))) await cambiarDuda(tarjeta.id, duda, (f) => ({ conversacion: conversacionCon(f, "agente", envio, new Date()) }));
  };

  // Paso 1: todavía no se le hizo la pregunta. Un «no» cierra; cualquier otra cosa abre la pregunta corta.
  if (!hallada.duda.preguntadaEn) {
    if (esUnNo(texto)) {
      const cerrada = await cambiarDuda(tarjeta.id, hallada.duda, (f) => ({ cerradaEn: iso, conversacion: conversacionCon(f, "persona", texto, ahora) }));
      if (cerrada) await enviarPorLaLinea(instancia, numero, conFirma(TEXTO_DEL_NO, de));
      return;
    }
    const corta = hallada.duda.preguntaCorta || (await resumirPregunta(hallada.duda.pregunta, llamarALaIAde(mensaje.workspaceId)));
    const abierta = await cambiarDuda(tarjeta.id, hallada.duda, (f) => ({ contestoEn: f.contestoEn ?? iso, preguntaCorta: corta, conversacion: conversacionCon(f, "persona", texto, ahora) }));
    if (!abierta) return;
    const pregunta = textoDeLaPreguntaDeLaDuda(corta, abierta.sigueCon, de);
    if (await enviarPorLaLinea(instancia, numero, pregunta)) {
      // Se guarda sin la firma (primera línea).
      const sinFirma = pregunta.split("\n").slice(1).join("\n");
      await cambiarDuda(tarjeta.id, abierta, (f) => ({ preguntadaEn: new Date().toISOString(), conversacion: conversacionCon(f, "agente", sinFirma, new Date()) }));
    }
    return;
  }

  // Paso 2: ya está preguntada. Se guarda lo que escribió y se ve qué sigue.
  const conMensaje = await cambiarDuda(tarjeta.id, hallada.duda, (f) => ({ conversacion: conversacionCon(f, "persona", texto, ahora) }));
  if (!conMensaje) return;
  const mensajes = conMensaje.conversacion ?? [];
  // Tope de mensajes: ya no se guarda lo que escribió; se cierra la duda y se sigue con la opción del Coordinador.
  if (mensajes.length >= TOPE_DE_MENSAJES_DE_LA_DUDA) {
    const tope = textoDelTope(conMensaje.sigueCon);
    await cambiarDuda(tarjeta.id, conMensaje, (f) => ({ cerradaEn: new Date().toISOString(), conversacion: conversacionCon(f, "agente", tope, new Date()) }));
    await enviarPorLaLinea(instancia, numero, conFirma(tope, de));
    return;
  }
  const paso = await siguientePasoDeLaConversacion({ titulo: tarjeta.titulo, pregunta: conMensaje.pregunta, sigueCon: conMensaje.sigueCon, conversacion: mensajes }, llamarALaIAde(mensaje.workspaceId));
  if (paso.tipo !== "respuesta") return enviarYAnotar(conMensaje, paso.texto);

  // Respuesta clara: se guarda por la ruta de la T-1200, se cierra la duda y se confirma en una línea.
  let guardada = false;
  for (let intento = 0; intento < 2 && !guardada; intento += 1) {
    try {
      const fresca = await tarjetaPorNumero(mensaje.workspaceId, tarjeta.numero);
      if (!fresca) break;
      guardada = Boolean((await guardarRespuesta(fresca, mensaje.workspaceId, paso.respuesta ?? texto, quien, ahora))?.ok);
    } catch (error) {
      // Un 409 («cambió mientras tanto») se reintenta una vez con la tarjeta fresca.
      console.warn("[respuesta-por-whatsapp] no se guardó la respuesta de la duda", { tarjeta: tarjeta.numero, error: error instanceof Error ? error.message : String(error) });
    }
  }
  if (!guardada) return;
  await cambiarDuda(tarjeta.id, conMensaje, (f) => ({ cerradaEn: new Date().toISOString(), conversacion: conversacionCon(f, "agente", paso.texto, new Date()) }));
  await enviarPorLaLinea(instancia, numero, conFirma(paso.texto, de));
}

export async function respuestaDelDuenoPorWhatsapp(mensaje: MensajeDeLaLinea): Promise<void> {
  try {
    const texto = (mensaje.texto ?? "").trim();
    if (!mensaje.entrante || mensaje.tipoDeLinea !== "ADMIN" || !texto || !mensaje.telefono || !mensaje.workspaceId) return;

    const ahora = new Date();
    const numero = numeroDeTarjetaEnElTexto(texto) ?? numeroDeTarjetaEnElTexto(mensaje.citado);

    // Duda en dos pasos: si este número recibió una duda abierta con saludo, se conversa con él y no se sigue con la T-1200.
    const hallada = await dudaDeEsteNumero(mensaje.workspaceId, mensaje.telefono, numero, ahora);
    if (hallada) {
      await conversarLaDuda(mensaje, texto, hallada, ahora);
      return;
    }

    const guardado = normalizarTelefono(await telefonoGuardado(mensaje.workspaceId));
    if (!guardado || !mismoNumero(guardado, mensaje.telefono)) return;

    const tarjeta = numero != null ? await tarjetaPorNumero(mensaje.workspaceId, numero) : await laUnicaDudaAbierta(mensaje.workspaceId, ahora);
    if (!tarjeta) return;

    // Una duda («no entiendo», «¿por qué?») no se guarda como respuesta: se explica con la pregunta abierta de la tarjeta y su opción.
    if (pareceUnaDuda(texto)) {
      if (!mensaje.instancia) return;
      const abierta = dudasQueSiguen(tarjeta.resultado).find((d) => d.respondida !== true);
      const pregunta = preguntaDeLaTarjeta(tarjeta) ?? abierta?.pregunta ?? tarjeta.titulo;
      const explicacion = explicacionSinIA(pregunta, abierta?.sigueCon || "lo que dice el plan");
      try {
        await sendEvolutionTextMessageWithReconnect({ instanceName: mensaje.instancia, phoneNumber: guardado, text: explicacion });
      } catch (error) {
        console.warn("[respuesta-por-whatsapp] no salió la explicación de la duda", { tarjeta: tarjeta.numero, error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    const salida = await guardarRespuesta(tarjeta, mensaje.workspaceId, texto, { etiqueta: "Alexander (WhatsApp)", historial: "whatsapp-dueno", nota: "respuesta del dueño por WhatsApp" }, ahora);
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

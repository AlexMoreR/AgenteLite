import type { FlowStep } from "@/lib/agent-product-flow";
import { avisarAsesorPorWhatsApp } from "@/features/agente-v3/servicios/avisos";
import { MOTIVO_SIN_RESPUESTA } from "@/features/crm/domain/descarte-tras-seguimientos";
import { hoyEnBogota } from "@/features/agentes-de-area/dominio/reglas";
import { revisarApagadoDelChat } from "@/features/seguimientos/services/apagado";
import { cancelPendingFollowsByContact, createFollow } from "@/features/seguimientos/services/follows";
import { redactarSeguimientoDelAgente } from "@/features/seguimientos/services/seguimiento-que-escucha";
import { revisarPuertaDelAgente } from "@/features/seguimientos/dominio/seguimiento-que-escucha";
import { PREFIJO_FOLLOW_DE_ORDEN } from "@/lib/anti-bloqueo/reglas";
import { revisarAntiBloqueo, marcarEnvioAutomatico } from "@/lib/anti-bloqueo/servicio";
import { recordConversationActivity } from "@/lib/conversation-activity";
import { sendEvolutionImageMessage, sendEvolutionTextMessageWithReconnect } from "@/lib/evolution";
import { revisarFrenoDeAutomatico } from "@/lib/freno-de-automaticos";
import { registrarCambioDeEtapa } from "@/lib/historial-etapa";
import { prisma } from "@/lib/prisma";

import {
  AVISO_DE_COTIZACION_ENFRIADA,
  avisaALaAsesora,
  debePasarAPerdido,
  enviosPorVuelta,
  esNumeroDePrueba,
  esVueltaDeEscribir,
  ENVIOS_A_LA_VEZ,
  toqueSaleAhora,
  inicioDelDiaEnBogota,
  prendidoEnDelInterruptor,
  respuestaConInteres,
  textoDelAvisoCaliente,
} from "../dominio/calendario";
import { claveInterruptor, interpretarInterruptor } from "../dominio/reglas";
import { ordenarPorPrioridad } from "../dominio/prioridad";
import { reabreSiNoSale } from "../dominio/resolver-el-chat";
import { flujosPosibles, type FlujoPosible } from "../dominio/flujos";
import { armarElSeguimientoProgramado, etiquetaDelPaso, quienRecupero, textoDeLaRecuperacion } from "../dominio/escalera";
import { descifrarToque, enMinutos, esToqueDeOrden, etiquetaDelToque, type Etapa } from "../dominio/tiempos";
import { type HorarioDelAgente } from "../dominio/horario";
import { elegirVariante, type VarianteElegida } from "../dominio/variantes";
import {
  AJUSTE_INSTRUCCIONES,
  AJUSTE_TIEMPOS,
  leerFlujosDelAgente,
  leerHorarioDelAgente,
  leerTiemposDelAgente,
  leerVariantesDelAgente,
  leerVersionDelAjuste,
} from "./ajustes";
import { flujosYaEnviados, leerFlujosDelCrm, pasosDelFlujo } from "./flujos";
import { BUSQUEDA_COMPLETA, buscarCandidatos, type CandidatoDeSeguimiento } from "./candidatos";
import { guardarPendientes } from "./pendientes";
import { alResponderLaClienta, reabrirElChat } from "./resolver-el-chat";

/**
 * AGENTE DE SEGUIMIENTOS (tarjeta T-1277): la vuelta que SÍ escribe. Cuelga del cron de siempre.
 *
 * Con el interruptor apagado (como sube) no hace nada: ni lee chats ni escribe. Prendido:
 *  - cada minuto busca (issue 60: los toques de menos de un día salen a cualquier hora y cualquier día; los de días, a la
 *    misma hora en que escribió la clienta, dentro del horario del negocio, que de fábrica no restringe nada), busca a las clientas que dejaron de contestar según los tiempos de su etapa,
 *    lee el chat completo, escribe un mensaje nuevo con el redactor de seguimientos y, si el revisor lo aprueba,
 *    lo manda en su minuto, de a varios a la vez (máximo uno por clienta al día). Si no lo aprueba, no manda nada;
 *  - cada 5 minutos mira quién respondió: con interés avisa a la asesora y la marca Caliente;
 *  - pasados los días de "Perdido" sin respuesta, el lead pasa a Perdido.
 * Del 14 al 22-dic-2026 cada seguimiento enviado RESOLVÍA el chat; desde el 22-dic (Alexander) ya no: el chat queda abierto,
 * esperando la respuesta. Los que quedaron resueltos así vuelven a la bandeja cuando la clienta responde (dominio/resolver-el-chat.ts).
 * Prueba A/B por paso (22-dic-2026): cada toque sale con la guía de su paso, variante A o B (dominio/variantes.ts).
 * Todo lo que intenta queda en `SeguimientoDelAgente` (una fila por chat, toque y silencio: nunca sale dos veces).
 */

export const ORIGEN_DEL_MENSAJE = "agente-de-seguimiento";
const PREFIJO_INTERRUPTOR = "agente-area:seguimiento:";
const PREFIJO_TIEMPOS = "agente-seguimiento:tiempos:";
const PREFIJO_INSTRUCCIONES = "agente-seguimiento:instrucciones:";
/** Con el agente apagado, cada cuántos minutos se vuelve a calcular "Próximos a escribir" (solo la lista: no manda nada). */
const MINUTOS_ENTRE_VISTAS_PREVIAS = 15;
const DIAS_PARA_RESPONDER = 62; // cubre "Perdido a los X días" (hasta 60)
const MS_DIA = 86_400_000;

export type ResultadoDeLaVuelta = {
  negocios: number;
  /** Los que el agente programó en esta vuelta (el sistema de seguimientos los envía). */
  programados: number;
  /** Los programados que el sistema de seguimientos ya envió. */
  enviados: number;
  bloqueados: number;
  fallidos: number;
  respondieron: number;
  calientes: number;
  perdidos: number;
  /** Negocios con el agente apagado a los que se les recalculó "Próximos a escribir". */
  vistasPrevias: number;
};

function esChoqueDeUnico(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && (error as { code?: unknown }).code === "P2002");
}

/** Los negocios que tienen el agente PRENDIDO (sin fila o con otro valor = apagado). */
export async function negociosConElAgentePrendido(): Promise<string[]> {
  const filas = await prisma.appSetting.findMany({ where: { key: { startsWith: PREFIJO_INTERRUPTOR } }, select: { key: true, value: true } });
  return filas.filter((fila) => interpretarInterruptor(fila.value)).map((fila) => fila.key.slice(PREFIJO_INTERRUPTOR.length));
}

/**
 * Los negocios con el agente APAGADO pero que ya lo tocaron (movieron el interruptor o guardaron tiempos o instrucciones):
 * para ellos se calcula la lista "Próximos a escribir" antes de prenderlo. Un negocio que nunca abrió el agente no gasta IA.
 */
async function negociosParaVistaPrevia(prendidos: readonly string[]): Promise<string[]> {
  const filas = await prisma.appSetting.findMany({
    where: {
      OR: [
        { key: { startsWith: PREFIJO_INTERRUPTOR } },
        { key: { startsWith: PREFIJO_TIEMPOS } },
        { key: { startsWith: PREFIJO_INSTRUCCIONES } },
      ],
    },
    select: { key: true },
  });
  const negocios = new Set<string>();
  for (const { key } of filas) {
    for (const prefijo of [PREFIJO_INTERRUPTOR, PREFIJO_TIEMPOS, PREFIJO_INSTRUCCIONES]) {
      if (key.startsWith(prefijo)) negocios.add(key.slice(prefijo.length));
    }
  }
  return [...negocios].filter((workspaceId) => workspaceId && !prendidos.includes(workspaceId));
}

/** Con el agente apagado: solo guarda a quién le escribiría (la pantalla lo muestra). No manda nada ni toca chats. */
async function guardarVistaPrevia(workspaceId: string, ahora: Date): Promise<number> {
  const todos = await buscarCandidatos(workspaceId, ahora, BUSQUEDA_COMPLETA);
  return guardarPendientes(workspaceId, todos, ahora);
}

export async function correrAgenteDeSeguimiento(ahora: Date = new Date()): Promise<ResultadoDeLaVuelta> {
  const resultado: ResultadoDeLaVuelta = {
    negocios: 0,
    programados: 0,
    enviados: 0,
    bloqueados: 0,
    fallidos: 0,
    respondieron: 0,
    calientes: 0,
    perdidos: 0,
    vistasPrevias: 0,
  };
  const negocios = await negociosConElAgentePrendido();
  resultado.negocios = negocios.length;
  const tocaEscribir = esVueltaDeEscribir(ahora);
  const tocaMirarRespuestas = ahora.getUTCMinutes() % 5 === 0;
  for (const workspaceId of negocios) {
    try {
      if (tocaMirarRespuestas) {
        // Primero lo que el sistema de seguimientos ya envió o canceló de lo que el agente programó; después, quién respondió.
        resultado.enviados += (await sincronizarProgramados(workspaceId, ahora)).enviados;
        const respuestas = await procesarRespuestas(workspaceId, ahora);
        resultado.respondieron += respuestas.respondieron;
        resultado.calientes += respuestas.calientes;
        resultado.perdidos += await pasarAPerdidos(workspaceId, ahora);
      }
      if (tocaEscribir) {
        // El horario del negocio se lee en cada vuelta: un cambio por MCP vale desde el minuto siguiente. Fuera de él no
        // se programa nada, salvo los números de prueba (dominio/calendario.ts); lo vencido sale al abrir el siguiente día permitido.
        const horario = await leerHorarioDelAgente(workspaceId);
        const envios = await escribirLosToques(workspaceId, ahora, horario);
        resultado.programados += envios.programados;
        resultado.bloqueados += envios.bloqueados;
        resultado.fallidos += envios.fallidos;
      }
    } catch (error) {
      console.error("[agente-de-seguimiento] falló la vuelta de un negocio", {
        workspaceId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  if (ahora.getUTCMinutes() % MINUTOS_ENTRE_VISTAS_PREVIAS === 0) {
    for (const workspaceId of await negociosParaVistaPrevia(negocios)) {
      try {
        await guardarVistaPrevia(workspaceId, ahora);
        resultado.vistasPrevias += 1;
      } catch (error) {
        console.warn("[agente-de-seguimiento] no se pudo calcular la vista previa", {
          workspaceId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }
  return resultado;
}

async function sigueEncendido(workspaceId: string): Promise<boolean> {
  const fila = await prisma.appSetting.findUnique({ where: { key: claveInterruptor(workspaceId) } }).catch(() => null);
  return interpretarInterruptor(fila?.value);
}

/* ------------------------------------------------------------------------------------------------
   Escribir
------------------------------------------------------------------------------------------------ */

type PlanDelMensaje =
  | { tipo: "texto"; texto: string }
  | { tipo: "foto"; imageUrl: string; texto: string }
  /** Un flujo del CRM (fotos y videos); `texto` es la pregunta corta que va después ("" = ninguna). */
  | { tipo: "flujo"; flujo: FlujoPosible; pasos: FlowStep[]; texto: string };

async function escribirLosToques(
  workspaceId: string,
  ahora: Date,
  horario: HorarioDelAgente,
): Promise<{ programados: number; bloqueados: number; fallidos: number }> {
  const cuenta = { programados: 0, bloqueados: 0, fallidos: 0 };
  // Siempre se busca: los toques de menos de un día (15 min, 1 h) salen a cualquier hora y cualquier día (issue 60); los de
  // días miran el horario del negocio, que de fábrica no restringe nada.
  const [todos, tiempos] = await Promise.all([buscarCandidatos(workspaceId, ahora, BUSQUEDA_COMPLETA), leerTiemposDelAgente(workspaceId)]);
  // La pantalla lee esto guardado en vez de clasificar los chats al abrirse; si falla, el envío sigue igual.
  await guardarPendientes(workspaceId, todos, ahora).catch((error) =>
    console.warn("[agente-de-seguimiento] no se pudieron guardar los pendientes", { workspaceId, error: error instanceof Error ? error.message : String(error) }),
  );
  // Con cola: primero las de solo bienvenida, luego las de cotización, de último las que conversaron (dominio/prioridad.ts).
  const pendientes = ordenarPorPrioridad(
    todos.filter((c) => c.toque !== null && c.motivo === null && c.channelId && c.telefono && toqueSaleAhora(c, ahora, horario, tiempos)),
  );
  if (pendientes.length === 0) return cuenta;
  // El primer día después de prenderlo sale poco por vuelta (no de golpe todo lo que estaba esperando).
  const interruptor = await prisma.appSetting.findUnique({ where: { key: claveInterruptor(workspaceId) } }).catch(() => null);
  const tope = enviosPorVuelta(prendidoEnDelInterruptor(interruptor?.value), ahora, horario);

  const canales = await prisma.whatsAppChannel.findMany({
    where: { id: { in: [...new Set(pendientes.map((c) => c.channelId as string))] }, workspaceId, purpose: "SALES" },
    select: { id: true, evolutionInstanceName: true },
  });
  const instanciaDe = new Map(canales.map((canal) => [canal.id, canal.evolutionInstanceName]));
  const hoy = await prisma.seguimientoDelAgente.findMany({
    // Cuenta lo que ya salió y lo que ya está programado: máximo uno por clienta al día.
    where: { workspaceId, estado: { in: ["ENVIADO", "PROGRAMADO"] }, creadoEn: { gte: inicioDelDiaEnBogota(ahora) } },
    select: { conversationId: true },
  });
  const yaRecibieronHoy = new Set(hoy.map((fila) => fila.conversationId));
  // Máximo uno por clienta al día, pero solo para los de días: los de menos de un día (15 min y 1 h) salen a su minuto
  // aunque hoy ya haya salido otro (Alexander, 22-dic-2026). El freno de "dos automáticos seguidos" sigue cuidando.
  const esDeDias = (candidato: CandidatoDeSeguimiento) => minutosDelToqueEn(candidato.toque, tiempos) >= MINUTOS_DE_UN_DIA;
  // Con una orden del dueño en camino, sale la orden y no el seguimiento del reloj (uno por clienta al día).
  const conOrden = await contactosConOrdenEnCamino(workspaceId);

  // Cada seguimiento sale en su minuto: se escriben de a ENVIOS_A_LA_VEZ a la vez (no uno cada 5 minutos). Con 20 chats
  // que se vencen juntos salen todos en esta misma vuelta, con segundos de diferencia.
  const aEscribir = pendientes.filter((candidato) => {
    if (esDeDias(candidato) && yaRecibieronHoy.has(candidato.conversationId)) return false; // máximo uno por clienta al día
    if (conOrden.has(candidato.contactId)) return false;
    return Boolean(instanciaDe.get(candidato.channelId as string)); // solo líneas de ventas conectadas
  });
  for (let desde = 0; desde < aEscribir.length; desde += ENVIOS_A_LA_VEZ) {
    if (cuenta.programados >= tope) break;
    if (!(await sigueEncendido(workspaceId))) break;
    const grupo = aEscribir.slice(desde, desde + Math.min(ENVIOS_A_LA_VEZ, tope - cuenta.programados));
    const estados = await Promise.all(
      grupo.map((candidato) => escribirUno(workspaceId, candidato, instanciaDe.get(candidato.channelId as string) as string, ahora)),
    );
    for (const [indice, estado] of estados.entries()) {
      const candidato = grupo[indice];
      // Un chat que tenía resuelto el agente y cuyo seguimiento no salió vuelve a la bandeja de la asesora.
      if (reabreSiNoSale(estado, candidato.resueltoPorElAgente)) {
        await reabrirElChat({
          workspaceId,
          conversationId: candidato.conversationId,
          contactId: candidato.contactId,
          channelId: candidato.channelId,
          motivo: "el seguimiento no salió",
        });
      }
      if (estado === "PROGRAMADO") {
        cuenta.programados += 1;
        yaRecibieronHoy.add(candidato.conversationId);
      } else if (estado === "BLOQUEADO") cuenta.bloqueados += 1;
      else if (estado === "FALLIDO") cuenta.fallidos += 1;
    }
  }
  return cuenta;
}

/** Los contactos con un mensaje de una orden programado y sin salir todavía. Si no se puede leer, ninguno. */
export async function contactosConOrdenEnCamino(workspaceId: string): Promise<Set<string>> {
  try {
    const filas = await prisma.follow.findMany({
      where: { workspaceId, status: "PENDING", name: { startsWith: PREFIJO_FOLLOW_DE_ORDEN } },
      select: { contactId: true },
    });
    return new Set(filas.map((fila) => fila.contactId));
  } catch {
    return new Set();
  }
}

/** Las frenadas de siempre que no dejan fila: la vuelta siguiente vuelve a mirar. */
async function frenoSinFila(workspaceId: string, c: CandidatoDeSeguimiento, ahora: Date): Promise<boolean> {
  return (await frenoDelChat(workspaceId, c, ahora)) !== null;
}

export type FrenoDelChat = { motivo: string; reprogramarPara: Date | null };

/** Los candados de siempre de un chat, con su porqué; null = puede salir. También los usan las órdenes (ordenes.ts). */
export async function frenoDelChat(
  workspaceId: string,
  c: Pick<CandidatoDeSeguimiento, "conversationId" | "contactId" | "channelId" | "telefono">,
  ahora: Date,
): Promise<FrenoDelChat | null> {
  // El cliente ya confirmó la compra o la asesora apagó los seguimientos de este chat.
  const apagado = await revisarApagadoDelChat({
    workspaceId,
    contactId: c.contactId,
    channelId: c.channelId,
    conversationId: c.conversationId,
    tipo: "otro",
    ahora,
  });
  if (apagado && (apagado.motivo.codigo === "cliente_confirmo" || apagado.motivo.codigo === "interruptor")) return { motivo: apagado.motivo.codigo, reprogramarPara: null };
  // Los números de prueba son nuestros: no pueden reportar la línea, así que el anti-bloqueo (que además tiene su
  // propio horario) no los frena. Así se prueban los tiempos a cualquier hora (14-dic-2026).
  if (esNumeroDePrueba(c.telefono)) return null;
  // El horario del anti-bloqueo general no frena al agente: el agente tiene el suyo (dominio/horario.ts) y los toques de
  // menos de un día salen a cualquier hora (issue 60). El resto del anti-bloqueo (tope, espaciado...) sigue igual.
  const sinHorario = true;

  const revision = await revisarAntiBloqueo({
    workspaceId,
    conversationId: c.conversationId,
    contactId: c.contactId,
    channelId: c.channelId,
    medidas: { dueno: false, tope: true, sinHorario },
    ahora,
  }).catch(() => ({ enviar: true as const, conversationId: c.conversationId }));
  if (!revision.enviar) return { motivo: revision.motivo, reprogramarPara: revision.reprogramarPara };

  const freno = await revisarFrenoDeAutomatico({ workspaceId, conversationId: c.conversationId }).catch(() => ({ enviar: true as const }));
  return freno.enviar ? null : { motivo: freno.motivo, reprogramarPara: null };
}

async function escribirUno(
  workspaceId: string,
  c: CandidatoDeSeguimiento,
  instancia: string,
  ahora: Date,
): Promise<"PROGRAMADO" | "BLOQUEADO" | "FALLIDO" | "SALTADO"> {
  const toque = c.toque;
  if (toque === null) return "SALTADO";
  if (await frenoSinFila(workspaceId, c, ahora)) return "SALTADO";
  // El paso (15 min, 1 h, 3 d, 7 d) y su variante de la prueba A/B: la guía va al redactor y la letra queda en la fila.
  const paso = await pasoDelToque(workspaceId, toque);
  const elegida = await varianteDelPaso(workspaceId, paso, c.conversationId);

  // Se reserva la fila ANTES de redactar y de mandar: es lo que garantiza "una sola vez por silencio".
  let filaId: string;
  // Con qué versión de las instrucciones y de los tiempos se escribe este toque (#44); null = no se pudo leer.
  const [versionInstrucciones, versionTiempos] = await Promise.all([
    leerVersionDelAjuste(workspaceId, AJUSTE_INSTRUCCIONES),
    leerVersionDelAjuste(workspaceId, AJUSTE_TIEMPOS),
  ]);
  try {
    const fila = await prisma.seguimientoDelAgente.create({
      data: {
        workspaceId,
        conversationId: c.conversationId,
        leadId: c.leadId,
        toque,
        fecha: hoyEnBogota(ahora),
        inicioDelSilencio: c.inicioDelSilencio,
        asesoraUserId: c.asesoraUserId,
        asesoraNombre: c.asesoraNombre,
        etapa: c.etapa,
        producto: c.producto,
        estado: "PROPUESTO",
        versionInstrucciones,
        versionTiempos,
        paso,
        variante: elegida?.letra ?? null,
        varianteId: elegida?.variante.id ?? null,
      },
      select: { id: true },
    });
    filaId = fila.id;
  } catch (error) {
    if (esChoqueDeUnico(error)) return "SALTADO";
    throw error;
  }
  const cerrar = async (
    estado: "PROGRAMADO" | "BLOQUEADO" | "FALLIDO",
    datos: { texto?: string | null; motivo?: string | null; flujo?: string | null; followId?: string | null; paso?: string | null } = {},
  ) => {
    await prisma.seguimientoDelAgente
      .update({
        where: { id: filaId },
        data: { estado, texto: datos.texto ?? null, motivo: datos.motivo ?? null, flujo: datos.flujo ?? null, followId: datos.followId ?? null, paso: datos.paso ?? paso },
      })
      .catch(() => null);
    return estado;
  };

  const plan = await armarElMensaje(workspaceId, c, elegida ? { paso, texto: elegida.variante.texto } : null);
  if (!("tipo" in plan)) return cerrar("BLOQUEADO", { motivo: plan.motivo });

  // La clienta pudo escribir mientras la IA redactaba: entonces ya no es un silencio.
  const escribio = await prisma.message.count({
    where: { conversationId: c.conversationId, direction: "INBOUND", createdAt: { gt: c.inicioDelSilencio }, type: { not: "SYSTEM" } },
  });
  if (escribio > 0) return cerrar("BLOQUEADO", { texto: plan.texto || null, motivo: "la clienta escribió mientras se redactaba" });

  // El agente NO envía (#58): programa el seguimiento en el sistema de seguimientos (Follow). Ese sistema lo manda en su minuto
  // (el horario ya lo miró `toqueSaleAhora` al elegirlo; issue 60) y lo cancela solo si la clienta escribe antes. Cuando sale, `sincronizarProgramados` lo pasa a ENVIADO.
  const programado = armarElSeguimientoProgramado({
    plan: plan.tipo === "flujo" ? { tipo: "flujo", flujoId: plan.flujo.id, flujoNombre: plan.flujo.nombre, texto: plan.texto } : plan,
    paso,
    ahora,
  });
  try {
    const follow = await createFollow({
      workspaceId,
      contactId: c.contactId,
      name: programado.name,
      followRuleId: null,
      channelId: c.channelId,
      timeType: programado.timeType,
      timeValue: programado.timeValue,
      messageType: programado.messageType,
      content: programado.content,
      mediaUrl: programado.mediaUrl,
      actions: programado.actions,
      executeAt: programado.executeAt,
      cancelOnActivity: programado.cancelOnActivity,
    });
    if (!follow) return cerrar("FALLIDO", { texto: plan.texto || null, motivo: "no se pudo programar el seguimiento", paso });
    return cerrar("PROGRAMADO", { texto: plan.texto || null, flujo: plan.tipo === "flujo" ? plan.flujo.nombre : null, followId: follow.id, paso });
  } catch (error) {
    console.error("[agente-de-seguimiento] no se pudo programar", {
      conversationId: c.conversationId,
      error: error instanceof Error ? error.message : String(error),
    });
    return cerrar("FALLIDO", { texto: plan.texto || null, motivo: `no se programó: ${error instanceof Error ? error.message : String(error)}`.slice(0, 300), paso });
  }
}

/** La variante (A o B) de este chat en este paso. Nunca lanza: si no se pueden leer las variantes, sale sin guía, como antes. */
async function varianteDelPaso(workspaceId: string, paso: string, conversationId: string): Promise<VarianteElegida | null> {
  try {
    const variantes = await leerVariantesDelAgente(workspaceId);
    return elegirVariante(variantes.pasos[paso], conversationId);
  } catch {
    return null;
  }
}

const MINUTOS_DE_UN_DIA = 1_440;

/** Los minutos de silencio de un toque según los tiempos de hoy (0 si no se sabe: cuenta como de menos de un día). */
function minutosDelToqueEn(toque: number | null, tiempos: Awaited<ReturnType<typeof leerTiemposDelAgente>>): number {
  const descifrado = toque === null ? null : descifrarToque(toque);
  const tiempo = descifrado ? tiempos.etapas[descifrado.etapa][descifrado.posicion - 1] : undefined;
  return tiempo ? enMinutos(tiempo) : 0;
}

/** El nombre corto del paso de la escalera (15 min, 1 h, 3 d, 7 d) según los tiempos de este negocio. */
async function pasoDelToque(workspaceId: string, toque: number): Promise<string> {
  const descifrado = descifrarToque(toque);
  if (!descifrado) return etiquetaDelToque(toque);
  const tiempos = await leerTiemposDelAgente(workspaceId);
  const tiempo = tiempos.etapas[descifrado.etapa][descifrado.posicion - 1];
  return tiempo ? etiquetaDelPaso(enMinutos(tiempo)) : etiquetaDelToque(toque);
}

/**
 * Lo que el sistema de seguimientos ya resolvió de lo que el agente programó: salió (ENVIADO, con la hora en que salió) o se
 * canceló (la clienta escribió o una persona lo canceló). Aquí se hace lo que antes seguía al envío: avisar a la asesora de la
 * cotización enfriada. Desde el 22-dic-2026 el chat NO se resuelve: queda abierto, esperando la respuesta. No manda nada.
 */
export async function sincronizarProgramados(workspaceId: string, ahora: Date): Promise<{ enviados: number; cancelados: number }> {
  const cuenta = { enviados: 0, cancelados: 0 };
  const filas = await prisma.seguimientoDelAgente.findMany({
    where: { workspaceId, estado: "PROGRAMADO", followId: { not: null } },
    orderBy: { creadoEn: "asc" },
    take: 200,
    select: { id: true, conversationId: true, toque: true, etapa: true, followId: true },
  });
  if (filas.length === 0) return cuenta;
  const follows = await prisma.follow.findMany({
    where: { workspaceId, id: { in: filas.map((fila) => fila.followId as string) } },
    select: { id: true, status: true, executedAt: true, executionError: true, contactId: true },
  });
  const deCadaUno = new Map(follows.map((follow) => [follow.id, follow]));
  for (const fila of filas) {
    const follow = deCadaUno.get(fila.followId as string);
    // Borrado de la base: ya no va a salir.
    if (!follow) {
      await prisma.seguimientoDelAgente.update({ where: { id: fila.id }, data: { estado: "CANCELADO", motivo: "el seguimiento ya no existe" } });
      cuenta.cancelados += 1;
      continue;
    }
    if (follow.status === "PENDING") continue;
    if (follow.status === "CANCELLED") {
      await prisma.seguimientoDelAgente.update({
        where: { id: fila.id },
        data: { estado: "CANCELADO", motivo: (follow.executionError?.trim() || "se canceló").slice(0, 300) },
      });
      cuenta.cancelados += 1;
      continue;
    }
    // Salió: la hora de envío cuenta como la del toque (de ahí se mira si la clienta respondió).
    const salioEn = follow.executedAt ?? ahora;
    await prisma.seguimientoDelAgente.update({ where: { id: fila.id }, data: { estado: "ENVIADO", creadoEn: salioEn, motivo: follow.executionError?.trim().slice(0, 300) || null } });
    cuenta.enviados += 1;
    const chat = await prisma.conversation.findFirst({
      where: { id: fila.conversationId, workspaceId },
      select: { id: true, contactId: true, channelId: true, contact: { select: { name: true, phoneNumber: true } } },
    });
    if (!chat) continue;
    const etapaDelChat = descifrarToque(fila.toque)?.etapa ?? null;
    await marcarEnvioAutomatico({ workspaceId, lineaId: chat.channelId, ahora: salioEn }).catch(() => null);
    // Etapa 3 (cotización enfriada): además se avisa a la asesora dueña del lead para que le mande un audio.
    if (etapaDelChat !== null && avisaALaAsesora(etapaDelChat)) {
      await avisarCotizacionEnfriada(workspaceId, {
        conversationId: chat.id,
        contactId: chat.contactId,
        channelId: chat.channelId,
        contactoNombre: chat.contact.name,
        telefono: chat.contact.phoneNumber,
      });
    }
    // Ya no se resuelve el chat tras el seguimiento (Alexander, 22-dic-2026): queda abierto, esperando la respuesta.
  }
  return cuenta;
}


/** Manda el texto (o la foto con su texto) por WhatsApp y lo guarda en el chat. Lanza si no salió. */
export async function mandarYGuardar(input: {
  workspaceId: string;
  chat: Pick<CandidatoDeSeguimiento, "conversationId" | "contactId" | "channelId" | "telefono">;
  instancia: string;
  toque: number;
  texto: string;
  imageUrl: string | null;
}): Promise<void> {
  const { workspaceId, chat, instancia, texto, imageUrl } = input;
  const telefono = chat.telefono as string;
  const enviado = imageUrl
    ? await sendEvolutionImageMessage({ instanceName: instancia, phoneNumber: telefono, imageUrl, caption: texto })
    : await sendEvolutionTextMessageWithReconnect({ instanceName: instancia, phoneNumber: telefono, text: texto });
  const externalId = (enviado as { externalId?: string | null } | null)?.externalId?.trim() || "";
  const datos = {
    workspaceId,
    conversationId: chat.conversationId,
    channelId: chat.channelId as string,
    contactId: chat.contactId,
    direction: "OUTBOUND" as const,
    type: imageUrl ? ("IMAGE" as const) : ("TEXT" as const),
    status: "SENT" as const,
    content: texto,
    ...(imageUrl ? { mediaUrl: imageUrl } : {}),
    sentAt: new Date(),
    rawPayload: { source: ORIGEN_DEL_MENSAJE, toque: input.toque, evolution: enviado } as never,
  };
  // Con el id de WhatsApp: el eco que devuelve el gateway no crea un mensaje repetido.
  if (externalId) {
    await prisma.message.upsert({
      where: { channelId_externalId: { channelId: chat.channelId as string, externalId } },
      create: { ...datos, externalId },
      update: { ...datos, externalId },
    });
  } else {
    await prisma.message.create({ data: datos });
  }
}

async function avisarCotizacionEnfriada(
  workspaceId: string,
  c: Pick<CandidatoDeSeguimiento, "conversationId" | "contactId" | "channelId" | "contactoNombre" | "telefono">,
): Promise<void> {
  await recordConversationActivity({
    workspaceId,
    conversationId: c.conversationId,
    channelId: c.channelId,
    contactId: c.contactId,
    kind: "note",
    actorUserId: null,
    text: `Agente de seguimientos: ${AVISO_DE_COTIZACION_ENFRIADA}.`,
  }).catch(() => null);
  await avisarAsesorPorWhatsApp({
    workspaceId,
    conversationId: c.conversationId,
    motivo: AVISO_DE_COTIZACION_ENFRIADA,
    cliente: c.contactoNombre?.trim() || c.telefono || "Clienta",
    telefonoDelCliente: c.telefono ?? "",
  }).catch(() => 0);
}

const PESOS = new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 });

/**
 * El texto (o la foto con su precio) que sale. Precios y productos solo del catálogo de Gestión (tabla Product).
 * { motivo } = no se manda nada.
 */
export async function armarElMensaje(
  workspaceId: string,
  c: Pick<CandidatoDeSeguimiento, "conversationId" | "etapaDelChat">,
  /** El paso de la escalera con la guía de su variante A o B (prueba A/B); null = sin guía. */
  guiaDelPaso: { paso: string; texto: string } | null = null,
): Promise<PlanDelMensaje | { motivo: string }> {
  // La IA lee el chat completo y decide: texto, o la foto del producto con su precio del catálogo.
  const foto = await fotoDelProducto(workspaceId, c.conversationId);
  const etapa = c.etapaDelChat ?? 2;
  const flujos = await flujosParaElChat(workspaceId, c.conversationId, etapa);
  const redactado = await redactarSeguimientoDelAgente({
    workspaceId,
    conversationId: c.conversationId,
    etapa,
    puedeMandarFoto: foto !== null,
    flujosPosibles: flujos.map((f) => ({ id: f.id, nombre: f.nombre })),
    guiaDelPaso,
  });
  if (!redactado.enviar) return { motivo: redactado.motivo };
  // La IA eligió un flujo (solo vale uno de los posibles): sale el flujo y, si la hay, su pregunta corta ya revisada.
  const elegido = redactado.flujo ? flujos.find((f) => f.id === redactado.flujo?.id) : undefined;
  if (elegido) return { tipo: "flujo", flujo: { id: elegido.id, nombre: elegido.nombre }, pasos: elegido.pasos, texto: redactado.texto };
  if (redactado.texto === "") return { motivo: "la IA no escribió texto: no se manda nada" };
  if (redactado.foto && foto) {
    const texto = `*${foto.nombre}*${foto.precio ? ` - ${foto.precio}` : ""}\n${redactado.texto}`;
    if (revisarPuertaDelAgente(texto, "").length === 0) return { tipo: "foto", imageUrl: foto.imageUrl, texto };
    return { motivo: "la puerta de envío rechazó el texto de la foto: no se manda nada" };
  }
  return { tipo: "texto", texto: redactado.texto };
}

/**
 * Los flujos que la IA puede mandar en este chat: los conectados a su etapa, que existen en el CRM, tienen pasos y no se le han
 * mandado ya (ni el agente ni una asesora). Nunca lanza: si algo falla, no hay flujos y sale texto, como antes.
 */
async function flujosParaElChat(workspaceId: string, conversationId: string, etapa: Etapa): Promise<Array<FlujoPosible & { pasos: FlowStep[] }>> {
  try {
    const conectados = await leerFlujosDelAgente(workspaceId);
    if ((conectados[etapa] ?? []).length === 0) return [];
    const [disponibles, yaEnviados] = await Promise.all([leerFlujosDelCrm(workspaceId), flujosYaEnviados(workspaceId, conversationId)]);
    const posibles = flujosPosibles({ etapa, conectados, disponibles, yaEnviados });
    const conPasos = await Promise.all(posibles.map(async (p) => ({ ...p, pasos: await pasosDelFlujo(workspaceId, p.id) })));
    return conPasos.filter((p) => p.pasos.length > 0);
  } catch (error) {
    console.warn("[agente-de-seguimiento] no se pudieron leer los flujos; sale texto", {
      conversationId,
      error: error instanceof Error ? error.message : String(error),
    });
    return [];
  }
}

/** La foto y el precio del producto del chat, del catálogo. null si el chat no tiene producto activo con foto. */
async function fotoDelProducto(workspaceId: string, conversationId: string): Promise<{ nombre: string; precio: string | null; imageUrl: string } | null> {
  const chat = await prisma.conversation.findFirst({ where: { id: conversationId, workspaceId }, select: { activeProductContext: true } });
  const productId = (chat?.activeProductContext as { productId?: unknown } | null)?.productId;
  if (typeof productId !== "string" || !productId) return null;
  const producto = await prisma.product.findFirst({
    where: { id: productId, workspaceId, activo: true },
    select: { name: true, price: true, thumbnailUrl: true, images: { orderBy: { order: "asc" }, take: 1, select: { url: true } } },
  });
  const imageUrl = (producto?.images[0]?.url || producto?.thumbnailUrl || "").trim();
  if (!producto || !/^https?:\/\//i.test(imageUrl)) return null;
  const precio = Number(producto.price);
  return { nombre: producto.name, precio: precio > 0 ? PESOS.format(precio) : null, imageUrl };
}

/* ------------------------------------------------------------------------------------------------
   Respuestas, calientes y ventas
------------------------------------------------------------------------------------------------ */

const ETAPAS_QUE_SUBEN_A_CALIENTE = ["NUEVO", "CALIFICADO", "PROPUESTA"];

async function procesarRespuestas(workspaceId: string, ahora: Date): Promise<{ respondieron: number; calientes: number }> {
  const cuenta = { respondieron: 0, calientes: 0 };
  const desde = new Date(ahora.getTime() - DIAS_PARA_RESPONDER * MS_DIA);
  const filas = await prisma.seguimientoDelAgente.findMany({
    where: { workspaceId, estado: "ENVIADO", respondioEn: null, creadoEn: { gte: desde } },
    orderBy: { creadoEn: "asc" },
    take: 200,
    select: { id: true, conversationId: true, creadoEn: true, resolvioElChatEn: true, paso: true, toque: true },
  });
  for (const fila of filas) {
    const respuesta = await prisma.message.findFirst({
      where: { conversationId: fila.conversationId, direction: "INBOUND", isStatusBroadcast: false, type: { not: "SYSTEM" }, createdAt: { gt: fila.creadoEn } },
      orderBy: { createdAt: "asc" },
      select: { createdAt: true, type: true, content: true, transcripcion: true },
    });
    if (!respuesta) continue;
    await prisma.seguimientoDelAgente.update({ where: { id: fila.id }, data: { respondioEn: respuesta.createdAt } });
    cuenta.respondieron += 1;
    // "Recuperó con seguimiento": el chat queda marcado con el paso que la recuperó (el último que salió antes de que ella escribiera).
    const recupero = quienRecupero(
      filas.filter((otra) => otra.conversationId === fila.conversationId).map((otra) => ({ ...otra, enviadoEn: otra.creadoEn })),
      respuesta.createdAt,
    );
    if (recupero?.id === fila.id) await anotarLaRecuperacion(workspaceId, fila.conversationId, fila.paso ?? etiquetaDelToque(fila.toque));
    // Este toque había resuelto el chat: vuelve a la misma asesora si está en turno; si no, al reparto.
    if (fila.resolvioElChatEn) await alResponderLaClienta({ workspaceId, conversationId: fila.conversationId, ahora });
    const texto = respuesta.transcripcion?.trim() || respuesta.content;
    if (respuestaConInteres(texto) && (await avisarCaliente(workspaceId, fila.id, fila.conversationId, respuesta.type === "AUDIO", ahora))) {
      cuenta.calientes += 1;
    }
  }
  await marcarVentas(workspaceId, ahora);
  return cuenta;
}

/** La marca "Recuperó con seguimiento" del chat, con el paso (15 min, 1 h, 3 d o 7 d) que la recuperó. Nunca lanza. */
async function anotarLaRecuperacion(workspaceId: string, conversationId: string, paso: string): Promise<void> {
  const chat = await prisma.conversation.findFirst({ where: { id: conversationId, workspaceId }, select: { id: true, contactId: true, channelId: true } });
  if (!chat) return;
  await recordConversationActivity({
    workspaceId,
    conversationId: chat.id,
    channelId: chat.channelId,
    contactId: chat.contactId,
    kind: "note",
    actorUserId: null,
    text: textoDeLaRecuperacion(paso),
  }).catch(() => null);
}

/** Aviso a la asesora dueña del lead y marca Caliente. Una sola vez por toque. */
async function avisarCaliente(workspaceId: string, filaId: string, conversationId: string, audio: boolean, ahora: Date): Promise<boolean> {
  const chat = await prisma.conversation.findFirst({
    where: { id: conversationId, workspaceId },
    select: { id: true, contactId: true, channelId: true, contact: { select: { name: true, phoneNumber: true, crmStage: true } } },
  });
  if (!chat) return false;
  // Se marca primero: si el aviso falla, no se repite cada 5 minutos.
  await prisma.seguimientoDelAgente.update({ where: { id: filaId }, data: { avisoCalienteEn: ahora } });

  if (ETAPAS_QUE_SUBEN_A_CALIENTE.includes(chat.contact.crmStage)) {
    const movidos = await prisma.$executeRaw`
      UPDATE "Contact" SET "crmStage" = 'NEGOCIACION'::"CrmStage", "updatedAt" = NOW()
      WHERE "id" = ${chat.contactId} AND "workspaceId" = ${workspaceId} AND "crmStage"::text IN ('NUEVO', 'CALIFICADO', 'PROPUESTA')
    `;
    if (movidos > 0) {
      await registrarCambioDeEtapa({
        workspaceId,
        contactId: chat.contactId,
        etapaAnterior: chat.contact.crmStage,
        etapaNueva: "NEGOCIACION",
        origen: "AUTOMATICO",
        nota: "agente de seguimientos: la clienta respondió con interés",
      }).catch(() => null);
    }
  }
  const aviso = textoDelAvisoCaliente({ audio });
  await recordConversationActivity({
    workspaceId,
    conversationId: chat.id,
    channelId: chat.channelId,
    contactId: chat.contactId,
    kind: "note",
    actorUserId: null,
    text: `Agente de seguimientos: ${aviso}. Caliente por 24 h.`,
  }).catch(() => null);
  await avisarAsesorPorWhatsApp({
    workspaceId,
    conversationId: chat.id,
    motivo: aviso,
    cliente: chat.contact.name?.trim() || chat.contact.phoneNumber,
    telefonoDelCliente: chat.contact.phoneNumber,
  }).catch(() => 0);
  return true;
}

/** Ventas después del seguimiento: el contacto quedó GANADO o tiene una venta pagada después del toque. */
async function marcarVentas(workspaceId: string, ahora: Date): Promise<void> {
  const desde = new Date(ahora.getTime() - 30 * MS_DIA);
  const filas = await prisma.seguimientoDelAgente.findMany({
    where: { workspaceId, estado: "ENVIADO", compro: false, creadoEn: { gte: desde } },
    take: 300,
    select: { id: true, conversationId: true, creadoEn: true },
  });
  if (filas.length === 0) return;
  const chats = await prisma.conversation.findMany({
    where: { workspaceId, id: { in: [...new Set(filas.map((f) => f.conversationId))] } },
    select: { id: true, contactId: true, contact: { select: { crmStage: true, wonAt: true } } },
  });
  const contactoDe = new Map(chats.map((chat) => [chat.id, chat]));
  const ventas = await prisma.ventaDePauta.findMany({
    where: { workspaceId, contactId: { in: chats.map((chat) => chat.contactId) }, pagadaEn: { gte: desde } },
    select: { contactId: true, pagadaEn: true },
  });
  for (const fila of filas) {
    const chat = contactoDe.get(fila.conversationId);
    if (!chat) continue;
    const ganado = chat.contact.crmStage === "GANADO" && chat.contact.wonAt !== null && chat.contact.wonAt.getTime() > fila.creadoEn.getTime();
    const pagada = ventas.some((v) => v.contactId === chat.contactId && v.pagadaEn.getTime() > fila.creadoEn.getTime());
    if (ganado || pagada) await prisma.seguimientoDelAgente.update({ where: { id: fila.id }, data: { compro: true } });
  }
}

/* ------------------------------------------------------------------------------------------------
   Perdido tras el día 7
------------------------------------------------------------------------------------------------ */

async function pasarAPerdidos(workspaceId: string, ahora: Date): Promise<number> {
  // "Pasa a Perdido a los X días" (los de la pantalla): se mira el toque enviado más nuevo de cada chat que no contestó.
  const { perdidoDias } = await leerTiemposDelAgente(workspaceId);
  const desde = new Date(ahora.getTime() - (perdidoDias + 20) * MS_DIA);
  const enviados = await prisma.seguimientoDelAgente.findMany({
    where: { workspaceId, estado: "ENVIADO", respondioEn: null, creadoEn: { gte: desde } },
    orderBy: { creadoEn: "desc" },
    take: 300,
    select: { conversationId: true, toque: true, inicioDelSilencio: true, creadoEn: true, respondioEn: true },
  });
  const vistos = new Set<string>();
  const filas = enviados.filter((fila) => (vistos.has(fila.conversationId) ? false : Boolean(vistos.add(fila.conversationId))));
  let perdidos = 0;
  for (const fila of filas) {
    const chat = await prisma.conversation.findFirst({
      where: { id: fila.conversationId, workspaceId },
      select: { id: true, contactId: true, channelId: true, contact: { select: { crmStage: true } } },
    });
    if (!chat) continue;
    const quiereDecir = debePasarAPerdido({
      // Tras una orden del dueño se cuenta desde ese mensaje: si no, un lead viejo pasaría a Perdido a los 5 minutos.
      inicioDelSilencio: esToqueDeOrden(fila.toque) ? fila.creadoEn : fila.inicioDelSilencio,
      perdidoDias,
      respondioEn: fila.respondioEn,
      etapa: chat.contact.crmStage,
      ahora,
    });
    if (!quiereDecir) continue;
    // Nadie le escribió ni ella escribió después del toque: si alguien lo hizo, el lead sigue vivo.
    const movimiento = await prisma.message.count({
      where: {
        conversationId: chat.id,
        createdAt: { gt: fila.creadoEn },
        type: { not: "SYSTEM" },
        OR: [{ direction: "INBOUND" }, { direction: "OUTBOUND", rawPayload: { path: ["source"], equals: "manual" } }],
      },
    });
    if (movimiento > 0) continue;
    const movidos = await prisma.$executeRaw`
      UPDATE "Contact"
      SET "crmStage" = 'PERDIDO', "lostReason" = ${MOTIVO_SIN_RESPUESTA}, "wonAt" = NULL, "wonQuoteRef" = NULL, "updatedAt" = NOW()
      WHERE "id" = ${chat.contactId} AND "workspaceId" = ${workspaceId} AND "crmStage"::text NOT IN ('GANADO', 'PERDIDO')
    `;
    if (movidos === 0) continue;
    await registrarCambioDeEtapa({
      workspaceId,
      contactId: chat.contactId,
      etapaAnterior: chat.contact.crmStage,
      etapaNueva: "PERDIDO",
      origen: "AUTOMATICO",
      nota: `agente de seguimientos: sin respuesta después de ${perdidoDias} días`,
    }).catch(() => null);
    await recordConversationActivity({
      workspaceId,
      conversationId: chat.id,
      channelId: chat.channelId,
      contactId: chat.contactId,
      kind: "stage_changed",
      actorUserId: null,
      text: `Perdido: no contestó los seguimientos en ${perdidoDias} días. Motivo: Sin respuesta.`,
    }).catch(() => null);
    await cancelPendingFollowsByContact({ workspaceId, contactId: chat.contactId, reason: "Perdido por no responder los seguimientos" }).catch(() => null);
    perdidos += 1;
  }
  return perdidos;
}

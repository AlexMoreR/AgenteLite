import { whereSinCandadoVigente } from "@/features/chats/domain/candado-no-reasignar";
import { leerMarcaExterior } from "@/features/seguimiento-inteligente/dominio/exterior";
import { leerConfigDeDatosAntes } from "@/lib/datos-de-cotizacion-config";
import { ventanaDeMadrugada } from "@/lib/en-linea-reglas";
import { prisma } from "@/lib/prisma";
import { autoAssignConversationToCollaborator } from "@/lib/reparto-de-leads";
import {
  elChatNecesitaAsesora,
  iaPausadaPorElChat,
  leerConfigDeAsignacion,
  notaDelAgentePideAsesor,
  primerMensajeEsDeEntrada,
  type ConfigDeAsignacion,
} from "@/lib/reparto-cuando-lo-necesita";
import { origenDeLinea } from "@/lib/origen-de-venta";

/**
 * LA RED: un cliente esperando y sin nadie a cargo.
 *
 * Desde el 25-09-2026 los leads se reparten cuando el agente levanta la mano, no al entrar. Es lo
 * que evita que una asesora cargue con decenas de chats que escriben una vez y desaparecen.
 *
 * Pero deja un hueco: si el agente NO levanta la mano —porque no entendió y tampoco escaló, o
 * porque el servidor tuvo un hipo— ese chat se queda sin dueño y sin respuesta, y nadie lo ve en
 * "Mías". Paso de verdad el mismo día, dos veces, con "Pestañas" y con una clienta que solo dijo
 * su nombre y su ciudad.
 *
 * Esto lo tapa: cada vuelta busca chats donde el último que habló fue el cliente, nadie contestó
 * en media hora y no tienen dueño. Los reparte por turnos, igual que el resto.
 *
 * EL SEGUNDO CASO (Alex, 30-10-2026): la clienta respondió la bienvenida y quedó sin asesora.
 *
 * Desde ese día el reparto asigna asesora apenas la clienta responde la bienvenida (cualquier
 * mensaje después del primero nuestro, incluso "ok"). Pero el reparto corre cuando el bot ya
 * contestó, así que si algo falla en ese momento el último mensaje del chat es del bot y el caso
 * de arriba nunca lo ve. El 29-10-2026 quedaron 9 así. Por eso también se buscan los chats de
 * líneas de VENTAS sin dueño con movimiento en las últimas 48 h —sin la media hora de espera: ya
 * respondió— y se rescatan si `respondioLaBienvenida` dice que sí.
 *
 * DESDE EL 11-11-2026 el segundo caso ya no pregunta "¿respondió la bienvenida?" sino
 * `chatNecesitaAsesora` (reparto-cuando-lo-necesita.ts), la misma regla del reparto por turno: con
 * las fotos ya mandadas, que el agente haya pedido asesora o que la clienta hable de precio, pago,
 * envío, contraentrega o ciudad. Corre cada minuto, así ve lo que pasó después del último mensaje de
 * la clienta (las fotos o la nota del agente llegan después de su mensaje). Desde los crons ordenados
 * (parte B) corre cada 5 minutos y mira 150 chats: puede tardar hasta 5 minutos más.
 *
 * DESDE LA T-772 (parte 1) decide `elChatNecesitaAsesora` con los interruptores de cada negocio
 * (`reparto:cuando:<workspaceId>`), la misma llamada del reparto por turno: así lo que el negocio
 * apague no se cuela a los 30 minutos. La IA pausada cuenta como "el agente pide".
 *
 * Los chats con el candado "No reasignar" vigente se saltan (domain/candado-no-reasignar.ts).
 *
 * No manda ningún mensaje al cliente: solo pone a alguien a cargo. Quien decide qué decirle es la
 * asesora que lo recibe.
 */

/** Cuánto se espera antes de rescatar. Menos que esto es no darle tiempo al agente a trabajar. */
const ESPERA_MINUTOS = 30;

/** Un chat de ayer no es un rescate: es otra conversación. */
const VENTANA_MAXIMA_HORAS = 12;

/** Por vuelta: el cron corre cada minuto, así que un atraso se drena solo. */
const CUANTOS_POR_VUELTA = 15;

/** Hasta dónde se busca a quien respondió la bienvenida y quedó sin asesora. */
const VENTANA_BIENVENIDA_HORAS = 48;

/**
 * Cuántos chats de ventas sin dueño se miran por vuelta para el segundo caso. La mayoría nunca
 * respondió la bienvenida (escribieron una vez y se fueron), así que hay que mirar bastantes para
 * que no tapen a los que sí; por eso primero se filtran con consultas en lote.
 *
 * Crons ordenados (parte B): bajó de 500 a 150 y el caso corre cada 5 minutos, no cada minuto
 * (ver `tocaElCasoDeLaBienvenida`). Era el trabajo más pesado del reloj.
 */
const CUANTOS_MIRAR_BIENVENIDA = 150;

/**
 * Hasta dónde se cuentan los mensajes en las consultas en lote del segundo caso: las 48 h de la
 * ventana más 7 días, para que el primer mensaje nuestro de un chat que volvió a moverse siga
 * entrando sin recorrer todo el historial de la tabla.
 */
const HISTORIA_BIENVENIDA_MS = VENTANA_BIENVENIDA_HORAS * 3_600_000 + 7 * 24 * 3_600_000;

/**
 * ¿Le toca a esta vuelta el segundo caso (la clienta respondió la bienvenida)? Solo en los minutos
 * que terminan en 4 o 9 (`minuto % 5 == 4`): una vuelta de cada cinco. El caso de siempre (media
 * hora sin respuesta) sigue corriendo cada minuto. Pura, para poder probarla: recibe la hora.
 */
export function tocaElCasoDeLaBienvenida(ahora: Date): boolean {
  return ahora.getMinutes() % 5 === 4;
}

/** Mensajes (los últimos, con las notas) que alcanzan para decidir si el chat necesita asesora. */
const MENSAJES_PARA_BIENVENIDA = 80;

const SELECCION = {
  id: true,
  channelId: true,
  workspaceId: true,
  lastMessageAt: true,
  automationPaused: true,
  channel: { select: { purpose: true, name: true, metadata: true } },
  contact: { select: { metadata: true, bloqueadoEn: true, excludedFromCrm: true } },
} as const;

/** Desde el 22-11: ¿el primer mensaje de la clienta es el de entrada (anuncio o Marketplace) y no cuenta? */
function entraPorAnuncioOMarketplace(conversacion: {
  channelId: string | null;
  channel: { purpose: string; name: string; metadata: unknown } | null;
  contact: { metadata: unknown } | null;
}): boolean {
  return primerMensajeEsDeEntrada({
    metadataContacto: conversacion.contact?.metadata,
    lineaEsMarketplace: conversacion.channel
      ? origenDeLinea({
          channelId: conversacion.channelId,
          nombre: conversacion.channel.name,
          purpose: conversacion.channel.purpose,
          metadata: conversacion.channel.metadata,
        }) === "MARKETPLACE"
      : false,
  });
}

/**
 * Lee los últimos mensajes del chat y pregunta `elChatNecesitaAsesora` con los interruptores del
 * negocio. `pidioAsesora`: la nota del agente ya se vio en lote (puede estar más atrás de lo leído).
 */
async function laReglaLoAsigna(
  conversacion: {
    id: string;
    workspaceId: string;
    automationPaused: boolean;
    channelId: string | null;
    channel: { purpose: string; name: string; metadata: unknown } | null;
    contact: { bloqueadoEn: Date | null; excludedFromCrm: boolean; metadata: unknown } | null;
  },
  config: ConfigDeAsignacion,
  pidioAsesora = false,
): Promise<boolean> {
  const mensajes = await prisma.message.findMany({
    where: { conversationId: conversacion.id, deletedAt: null },
    orderBy: { createdAt: "desc" },
    take: MENSAJES_PARA_BIENVENIDA,
    select: { type: true, direction: true, content: true, createdAt: true },
  });
  return elChatNecesitaAsesora({
    mensajes,
    config,
    datosAntes: await leerConfigDeDatosAntes(conversacion.workspaceId),
    agentePidioAsesor: pidioAsesora || Boolean(notaDelAgentePideAsesor(mensajes)),
    iaPausada: iaPausadaPorElChat(conversacion),
    primerMensajeEsDeEntrada: entraPorAnuncioOMarketplace(conversacion),
  });
}

/**
 * Chats de ventas sin dueño de las últimas 48 h donde la clienta respondió la bienvenida.
 *
 * Primero, en lote: el primer mensaje nuestro y el último de la clienta de cada chat. Si la clienta
 * no escribió después del primero nuestro, no respondió y no se sigue. A los que pasan se les traen
 * los últimos mensajes y decide `elChatNecesitaAsesora` (desde la T-772), la misma regla del reparto por turno.
 */
async function chatsQueRespondieronLaBienvenida(ahora: Date) {
  const sinDueno = await prisma.conversation.findMany({
    where: {
      assignedToUserId: null,
      status: { notIn: ["CLOSED", "ARCHIVED"] },
      channelId: { not: null },
      channel: { is: { purpose: "SALES" } },
      lastMessageAt: { gte: new Date(ahora.getTime() - VENTANA_BIENVENIDA_HORAS * 3_600_000) },
      // Candado "No reasignar" vigente: no se reparte.
      ...whereSinCandadoVigente(ahora),
    },
    select: SELECCION,
    orderBy: { lastMessageAt: "desc" },
    take: CUANTOS_MIRAR_BIENVENIDA,
  });
  if (sinDueno.length === 0) {
    return [];
  }

  const ids = sinDueno.map((conversacion) => conversacion.id);
  // Solo los mensajes de la historia reciente: sin esto cada consulta recorre todo el historial del chat.
  const desde = { createdAt: { gte: new Date(ahora.getTime() - HISTORIA_BIENVENIDA_MS) } };
  const vigentes = { conversationId: { in: ids }, type: { not: "SYSTEM" as const }, deletedAt: null, ...desde };
  // Antes de leer cada chat, en lote: el primer mensaje nuestro, la primera foto nuestra, el último
  // de la clienta y la nota del agente. Con eso se descartan sin leerlos los que la regla nunca
  // asignaría, así se leen pocos chats por vuelta.
  const [primerosNuestros, mensajesDeLaClienta, conPedidoDelAgente] = await Promise.all([
    prisma.message.groupBy({
      by: ["conversationId"],
      where: { ...vigentes, direction: "OUTBOUND" },
      _min: { createdAt: true },
    }),
    // En una sola consulta: cuántos mensajes mandó la clienta (desde el 22-11 la regla es "escribió
    // algo además del de entrada") y cuándo fue el último.
    prisma.message.groupBy({
      by: ["conversationId"],
      where: { ...vigentes, direction: "INBOUND" },
      _count: { _all: true },
      _max: { createdAt: true },
    }),
    prisma.message.groupBy({
      by: ["conversationId"],
      where: { conversationId: { in: ids }, type: "SYSTEM", deletedAt: null, content: { startsWith: "El agente pide un asesor" }, ...desde },
      _min: { createdAt: true },
    }),
  ]);
  const pidioAsesora = new Set(conPedidoDelAgente.map((fila) => fila.conversationId));
  const primerNuestro = new Map(primerosNuestros.map((fila) => [fila.conversationId, fila._min.createdAt]));
  const cuantosEscribio = new Map(mensajesDeLaClienta.map((fila) => [fila.conversationId, fila._count._all]));
  const ultimoDelCliente = new Map(mensajesDeLaClienta.map((fila) => [fila.conversationId, fila._max.createdAt]));

  // Los interruptores de cada negocio (con su minuto de memoria).
  const configs = new Map<string, ConfigDeAsignacion>();
  for (const workspaceId of new Set(sinDueno.map((conversacion) => conversacion.workspaceId))) {
    configs.set(workspaceId, await leerConfigDeAsignacion(workspaceId));
  }

  const elegidas: typeof sinDueno = [];
  for (const conversacion of sinDueno) {
    if (elegidas.length >= CUANTOS_POR_VUELTA * 3) {
      break;
    }
    const config = configs.get(conversacion.workspaceId);
    if (!config) continue;
    const cliente = ultimoDelCliente.get(conversacion.id);
    if (!cliente) {
      continue;
    }
    const iaPausada = iaPausadaPorElChat(conversacion);
    if (config.comoAntes) {
      // La regla del 30-10: la clienta escribió después de nuestro primer mensaje.
      const nuestro = primerNuestro.get(conversacion.id);
      if (!nuestro || cliente <= nuestro) continue;
    } else {
      const porElAgente = config.agentePide && (pidioAsesora.has(conversacion.id) || iaPausada);
      const minimo = entraPorAnuncioOMarketplace(conversacion) ? 2 : 1;
      const porLaClienta = config.clientaPreguntaPlataOEntrega && (cuantosEscribio.get(conversacion.id) ?? 0) >= minimo;
      if (!porElAgente && !porLaClienta) continue;
    }
    if (leerMarcaExterior(conversacion.contact?.metadata)) {
      continue;
    }
    if (await laReglaLoAsigna(conversacion, config, pidioAsesora.has(conversacion.id))) {
      elegidas.push(conversacion);
    }
  }
  return elegidas;
}

export async function rescatarChatsHuerfanos(ahora = new Date()): Promise<{ repartidos: number; revisados: number }> {
  const candidatas = await prisma.conversation.findMany({
    where: {
      assignedToUserId: null,
      status: { notIn: ["CLOSED", "ARCHIVED"] },
      channelId: { not: null },
      lastMessageAt: {
        lte: new Date(ahora.getTime() - ESPERA_MINUTOS * 60_000),
        gte: new Date(ahora.getTime() - VENTANA_MAXIMA_HORAS * 3_600_000),
      },
      // Candado "No reasignar" vigente: no se reparte.
      ...whereSinCandadoVigente(ahora),
    },
    select: SELECCION,
    orderBy: { lastMessageAt: "desc" },
    take: CUANTOS_POR_VUELTA * 3,
  });

  /*
    El segundo caso va aparte y con su propio try: si su búsqueda falla, el caso de siempre sigue
    rescatando. Sus chats ya vienen revisados (respondieron la bienvenida), no hace falta que el
    último mensaje sea de la clienta. Corre solo una vuelta de cada cinco (`tocaElCasoDeLaBienvenida`).
  */
  let respondieron: Awaited<ReturnType<typeof chatsQueRespondieronLaBienvenida>> = [];
  if (tocaElCasoDeLaBienvenida(ahora)) {
    try {
      respondieron = await chatsQueRespondieronLaBienvenida(ahora);
    } catch (error) {
      console.error("[rescate] no se pudo buscar a quienes respondieron la bienvenida", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  const yaRevisados = new Set(respondieron.map((conversacion) => conversacion.id));

  let repartidos = 0;
  let revisados = 0;

  const todas = [
    ...candidatas.filter((conversacion) => !yaRevisados.has(conversacion.id)).map((conversacion) => ({ conversacion, respondio: false })),
    ...respondieron.map((conversacion) => ({ conversacion, respondio: true })),
  ];

  for (const { conversacion, respondio } of todas) {
    if (repartidos >= CUANTOS_POR_VUELTA) {
      break;
    }
    // Fuera de Colombia (seguimiento inteligente): no se le pasa a ninguna asesora.
    if (leerMarcaExterior(conversacion.contact?.metadata)) {
      continue;
    }
    revisados += 1;

    /*
      Que el cliente esté esperando de verdad: el último mensaje tiene que ser suyo.

      Las notas del sistema no cuentan como hablar —el agente deja una después de cada respuesta—,
      así que mirarlas haría creer que el último en hablar fuimos nosotros.
    */
    if (!conversacion.channelId) {
      continue;
    }
    if (!respondio) {
      const ultimo = await prisma.message.findFirst({
        where: { conversationId: conversacion.id, type: { not: "SYSTEM" } },
        orderBy: { createdAt: "desc" },
        select: { direction: true },
      });
      if (!ultimo || ultimo.direction !== "INBOUND") {
        continue;
      }
      /*
        T-772: en las líneas de ventas, si ya le contestamos alguna vez, la media hora tampoco se salta
        la regla (un "ok" que el bot no contestó no es motivo para pasarlo a una asesora). Si NUNCA
        le contestó nadie (el bot falló del todo), la red de siempre sigue: alguien tiene que verlo.
      */
      if (conversacion.channel?.purpose === "SALES") {
        const yaLeContestamos = await prisma.message.findFirst({
          where: { conversationId: conversacion.id, direction: "OUTBOUND", type: { not: "SYSTEM" }, deletedAt: null },
          select: { id: true },
        });
        if (yaLeContestamos && !(await laReglaLoAsigna(conversacion, await leerConfigDeAsignacion(conversacion.workspaceId)))) {
          continue;
        }
      }
    }

    try {
      /*
        Cuenta solo lo repartido de verdad: null = nadie en turno, o ya lo tomó alguien.

        La madrugada (Alex, 08-10-2026): de noche, sin nadie en línea, NO se reparte (ni al
        respaldo): queda marcado para la mañana. Si el cliente escribió de noche, se reparte como
        chat de madrugada (con tope de 7 a 8, ver en-linea-reglas.ts), no al respaldo a las 7:00.
      */
      const noche = ventanaDeMadrugada(ahora);
      const escribioDeNoche = Boolean(
        conversacion.lastMessageAt && conversacion.lastMessageAt >= noche.desde && conversacion.lastMessageAt < noche.hasta,
      );
      const elegida = await autoAssignConversationToCollaborator({
        conversationId: conversacion.id,
        channelId: conversacion.channelId,
        workspaceId: conversacion.workspaceId,
        ahora,
        ...(escribioDeNoche ? { deMadrugada: true } : {}),
      });
      if (elegida) {
        repartidos += 1;
      }
    } catch (error) {
      console.error("[rescate] no se pudo repartir el chat", {
        conversationId: conversacion.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return { repartidos, revisados };
}

import { Prisma } from "@prisma/client";

import { prisma } from "@/lib/prisma";
import { calcularReparto } from "@/lib/channel-collaborators";
import { recordConversationActivity } from "@/lib/conversation-activity";
import { filtrarSinPausaManual } from "@/lib/en-linea";
import { diaEnBogota } from "@/lib/en-linea-reglas";
import { filtrarPorHorario, leerHorariosDeReparto, recibeEnEsteMomento } from "@/lib/horario-de-reparto";
import { ORIGENES_HUMANOS, claseDelEvento } from "@/lib/turno-de-la-conversacion";
import { sendPushToUser } from "@/lib/web-push";

import {
  ORIGEN_REASIGNACION_POR_DEMORA,
  PREFIJO_CONFIG_DEMORA,
  agruparReasignaciones,
  claveFotoDeCierre,
  contarEsperaDeCierre,
  decidirDemora,
  dentroDeLaFranja,
  elegirAsesoraActiva,
  esHoraDeLaFotoDeCierre,
  leerConfigDemoraDeTexto,
  leerFotoDeCierreDeTexto,
  topeDeReasignacionAlcanzado,
  ultimoMensajeEsDeLaClienta,
  yaLaAtendio,
  type ConfigDemora,
  type RemitenteManual,
} from "../domain/demora-de-asesora";
import { filtrarSinCandado, whereSinCandadoVigente } from "../domain/candado-no-reasignar";
import { cargarEsperaDelNegocio, esperaDelNegocio, type ChatEnEspera } from "./espera-de-chats";

export * from "../domain/demora-de-asesora";

/**
 * EL RELOJ DE LA DEMORA DE LA ASESORA (parte 1: el aviso; parte 2: la reasignación). Lo llama
 * /api/cron/follows en cada vuelta (cada minuto). Las reglas están en domain/demora-de-asesora.ts.
 *
 * - Solo los negocios con `chats:demora-asesora:config:<negocio>` prendido. Apagado = no hace nada
 *   (y borra la hora de arranque, para que al volver a prenderla no avisen las esperas viejas).
 * - Solo chats en espera ASIGNADOS, del canal WhatsApp viejo y de una línea de ventas (purpose
 *   SALES). La línea oficial queda fuera: su asignación no deja nota con la hora.
 * - A los 5 min (AVISO): push a la asesora. A una asesora fuera de su horario de reparto (Mi empresa
 *   -> Equipo) no se le avisa; si cuando entra a su horario el chat sigue esperando, ahí le llega.
 *   Un aviso por reloj: la marca guarda el inicio del reloj. Primero se marca y después se manda:
 *   si el push falla, no se insiste cada minuto. Máximo MAXIMO_AVISOS_POR_VUELTA por vuelta.
 * - A los 10 min (REASIGNAR, aunque la original esté fuera de su horario): el chat pasa a una
 *   asesora ACTIVA (escribió desde el CRM en los últimos `minutosActiva`) que recibe reparto en esa
 *   línea, es miembro activo, está en su horario y no está en pausa manual. Nota en el chat y push a
 *   las dos. Una sola vez por espera; sin activa, o con la reasignación ya usada, el chat se queda y
 *   se avisa a dueños y administradores (una vez por espera). Máximo MAXIMO_REASIGNACIONES_POR_VUELTA.
 *   No mueve la rueda del reparto normal ni cambia estado, etapa ni el bot.
 * - Candado "No reasignar" (domain/candado-no-reasignar.ts): un chat con el candado vigente no se
 *   reasigna; el aviso de los 5 min y el aviso a dueños y administradores siguen igual.
 * - Ya atendido (domain yaLaAtendio): si la asesora ACTUAL ya le escribió a mano desde el CRM en ese
 *   chat, no se reasigna ni se avisa al dueño ni a los jefes (cuenta en `yaAtendidos`). El push de
 *   los 5 min sigue igual.
 * - Parte 3 (medición): desde las 23:00 guarda la foto del cierre (guardarFotoDeCierre), aunque la
 *   regla esté apagada. reasignacionesDeLaSemana y leerFotoDeCierre las lee numeros_de_ventas (MCP).
 *   reasignacionesDeLaSemana también cuenta (conMensajeDeLaAnterior) las que fueron a un chat donde
 *   la asesora anterior ya le había escrito a la clienta desde el CRM antes de la nota.
 * - Nunca le escribe nada al cliente.
 */

export const MAXIMO_AVISOS_POR_VUELTA = 15;
export const MAXIMO_REASIGNACIONES_POR_VUELTA = 15;

const claveArranque = (workspaceId: string) => `chats:demora-asesora:arranque:${workspaceId}`;
const claveAviso = (conversationId: string) => `chats:demora-asesora:aviso:${conversationId}`;
const claveSinActiva = (conversationId: string) => `chats:demora-asesora:sin-activa:${conversationId}`;

/** Cuándo se prendió la regla en el negocio (como desdeCuandoTrabaja en cliente-esperando.ts). */
async function desdeCuandoCorre(workspaceId: string, ahora: Date): Promise<number> {
  const key = claveArranque(workspaceId);
  const fila = await prisma.appSetting.findUnique({ where: { key } });
  const guardado = fila?.value ? Date.parse(fila.value) : Number.NaN;
  if (Number.isFinite(guardado)) {
    return guardado;
  }
  const valor = ahora.toISOString();
  await prisma.appSetting.upsert({ where: { key }, create: { key, value: valor }, update: { value: valor } });
  return ahora.getTime();
}

type NotasDeAsignacion = {
  /** La última asignación del chat a su asesora actual (ms). */
  ultimaAsignacion: Map<string, number>;
  /** Las reasignaciones de esta regla de cada chat, dentro de SU espera (ms). */
  reasignaciones: Map<string, number[]>;
};

/** Las notas SYSTEM kind="assigned" de los chats, desde el `desde` de cada uno. */
async function notasDeAsignacion(
  workspaceId: string,
  chats: Array<{ id: string; asesora: string; desde: number }>,
): Promise<NotasDeAsignacion> {
  const resultado: NotasDeAsignacion = { ultimaAsignacion: new Map(), reasignaciones: new Map() };
  if (!chats.length) return resultado;
  // Las notas de antes de `desde` no mueven el reloj (gana el mayor) ni cuentan para el tope:
  // se piden desde el más antiguo y cada chat se recorta con su propio `desde`.
  const masAntiguo = Math.min(...chats.map((chat) => chat.desde));
  const porId = new Map(chats.map((chat) => [chat.id, chat]));
  const notas = await prisma.message.findMany({
    where: {
      workspaceId,
      conversationId: { in: chats.map((chat) => chat.id) },
      type: "SYSTEM",
      createdAt: { gte: new Date(masAntiguo) },
      rawPayload: { path: ["kind"], equals: "assigned" },
    },
    select: { conversationId: true, createdAt: true, rawPayload: true },
    orderBy: { createdAt: "desc" },
  });
  for (const nota of notas) {
    const chat = nota.conversationId ? porId.get(nota.conversationId) : undefined;
    if (!chat) continue;
    const en = nota.createdAt.getTime();
    const payload = nota.rawPayload as { assigneeUserId?: unknown; origen?: unknown } | null;
    if (payload?.origen === ORIGEN_REASIGNACION_POR_DEMORA && en >= chat.desde) {
      resultado.reasignaciones.set(chat.id, [...(resultado.reasignaciones.get(chat.id) ?? []), en]);
    }
    if (!resultado.ultimaAsignacion.has(chat.id) && payload?.assigneeUserId === chat.asesora) {
      resultado.ultimaAsignacion.set(chat.id, en);
    }
  }
  return resultado;
}

/**
 * Las ACTIVAS del negocio: el último mensaje que cada persona escribió desde el CRM dentro de
 * `minutosActiva`. Una consulta agrupada (índice workspaceId + createdAt), sin traer `rawPayload`.
 * Los del celular (source=instance) no guardan autor y no cuentan.
 */
export function sqlActivasDelNegocio(input: { workspaceId: string; desde: Date }): Prisma.Sql {
  return Prisma.sql`
    SELECT m."rawPayload"->>'enviadoPorUserId' AS "userId", max(m."createdAt") AS "ultimo"
      FROM "Message" m
     WHERE m."workspaceId" = ${input.workspaceId}
       AND m."createdAt" > ${input.desde}
       AND m."direction"::text = 'OUTBOUND'
       AND m."type"::text <> 'SYSTEM'
       AND m."status"::text <> 'FAILED'
       AND m."failedAt" IS NULL
       AND m."isStatusBroadcast" = false
       AND m."rawPayload"->>'source' = 'manual'
       AND m."rawPayload"->>'enviadoPorUserId' IS NOT NULL
     GROUP BY 1
  `;
}

/**
 * Quién firmó mensajes manuales del CRM en esos chats (para yaLaAtendio): los pares distintos
 * (conversationId, enviadoPorUserId) de los salientes con source = manual, no fallidos y con autor.
 * Usa el índice de Message (workspaceId, conversationId, direction, createdAt): `direction` sin cast.
 * Los del celular (source=instance), el bot, los seguimientos y las notas SYSTEM no cuentan.
 */
export function sqlRemitentesManualesDeLosChats(input: { workspaceId: string; chatIds: string[] }): Prisma.Sql {
  return Prisma.sql`
    SELECT DISTINCT m."conversationId" AS "conversationId", m."rawPayload"->>'enviadoPorUserId' AS "enviadoPorUserId"
      FROM "Message" m
     WHERE m."workspaceId" = ${input.workspaceId}
       AND m."conversationId" IN (${Prisma.join(input.chatIds)})
       AND m."direction" = 'OUTBOUND'
       AND m."type"::text <> 'SYSTEM'
       AND m."status"::text <> 'FAILED'
       AND m."failedAt" IS NULL
       AND m."isStatusBroadcast" = false
       AND m."rawPayload"->>'source' = 'manual'
       AND m."rawPayload"->>'enviadoPorUserId' IS NOT NULL
  `;
}

async function remitentesManualesDeLosChats(workspaceId: string, chatIds: string[]): Promise<RemitenteManual[]> {
  if (!chatIds.length) return [];
  const filas = await prisma.$queryRaw<Array<{ conversationId: string | null; enviadoPorUserId: string | null }>>(
    sqlRemitentesManualesDeLosChats({ workspaceId, chatIds }),
  );
  return filas.flatMap((fila) =>
    fila.conversationId && fila.enviadoPorUserId
      ? [{ conversationId: fila.conversationId, enviadoPorUserId: fila.enviadoPorUserId }]
      : [],
  );
}

/**
 * Dirección (INBOUND / OUTBOUND) del ÚLTIMO mensaje de cada chat, sin contar notas internas, estados
 * ni envíos fallidos. Para ultimoMensajeEsDeLaClienta: si el último es nuestro (asesora, agente de
 * seguimientos o bot), el chat no se reasigna. Una fila por chat, con el índice de Message
 * (workspaceId, conversationId, ...).
 */
export function sqlUltimaDireccionDeLosChats(input: { workspaceId: string; chatIds: string[] }): Prisma.Sql {
  return Prisma.sql`
    SELECT x."conversationId" AS "conversationId", x."direccion" AS "direccion"
      FROM (
        SELECT m."conversationId" AS "conversationId",
               m."direction"::text AS "direccion",
               row_number() OVER (PARTITION BY m."conversationId" ORDER BY m."createdAt" DESC) AS "orden"
          FROM "Message" m
         WHERE m."workspaceId" = ${input.workspaceId}
           AND m."conversationId" IN (${Prisma.join(input.chatIds)})
           AND m."type"::text <> 'SYSTEM'
           AND m."isStatusBroadcast" = false
           AND m."deletedAt" IS NULL
           AND NOT (m."direction"::text = 'OUTBOUND' AND (m."status"::text = 'FAILED' OR m."failedAt" IS NOT NULL))
      ) x
     WHERE x."orden" = 1
  `;
}

async function ultimaDireccionDeLosChats(workspaceId: string, chatIds: string[]): Promise<Map<string, string>> {
  if (!chatIds.length) return new Map();
  const filas = await prisma.$queryRaw<Array<{ conversationId: string | null; direccion: string | null }>>(
    sqlUltimaDireccionDeLosChats({ workspaceId, chatIds }),
  );
  const direcciones = new Map<string, string>();
  for (const fila of filas) {
    if (fila.conversationId && fila.direccion) direcciones.set(fila.conversationId, fila.direccion);
  }
  return direcciones;
}

async function activasDelNegocio(workspaceId: string, config: ConfigDemora, ahora: Date): Promise<Map<string, number>> {
  const filas = await prisma.$queryRaw<Array<{ userId: string | null; ultimo: Date }>>(
    sqlActivasDelNegocio({ workspaceId, desde: new Date(ahora.getTime() - config.minutosActiva * 60_000) }),
  );
  const activas = new Map<string, number>();
  for (const fila of filas) {
    if (fila.userId) activas.set(fila.userId, new Date(fila.ultimo).getTime());
  }
  return activas;
}

/**
 * Las que pueden recibir el chat en una línea, en el orden de la rueda (empieza después de la
 * última asignada, sin moverla): reparto (sin pausadas ni monitoras), miembros activos, en su
 * horario y sin pausa manual. Igual que autoAssignConversationToCollaborator.
 */
async function candidatasDeLaLinea(workspaceId: string, metadata: unknown, ahora: Date): Promise<string[]> {
  const reparto = calcularReparto(metadata);
  if (!reparto.length) return [];
  const miembros = await prisma.workspaceMember.findMany({
    where: { workspaceId, isActive: true, userId: { in: reparto } },
    select: { userId: true },
  });
  const activos = new Set(miembros.map((miembro) => miembro.userId));
  const enHorario = await filtrarPorHorario(
    workspaceId,
    reparto.filter((id) => activos.has(id)),
    ahora,
  );
  const sinPausa = await filtrarSinPausaManual(workspaceId, enHorario, ahora);
  const lista = enHorario.filter((id) => sinPausa.has(id));
  const meta = metadata && typeof metadata === "object" && !Array.isArray(metadata) ? (metadata as Record<string, unknown>) : {};
  const ultima = typeof meta.lastAutoAssignedUserId === "string" ? reparto.indexOf(meta.lastAutoAssignedUserId) : -1;
  if (ultima < 0) return lista;
  // El turno sigue después de la última asignada: rotar por su lugar en la rueda completa.
  const lugar = (id: string) => (reparto.indexOf(id) - ultima - 1 + reparto.length) % reparto.length;
  return [...lista].sort((a, b) => lugar(a) - lugar(b));
}

/** ¿Le contestó una persona después de `desde`? (mensaje humano o llamada atendida, sin fallos). */
async function respondioUnaPersona(workspaceId: string, conversationId: string, desde: number): Promise<boolean> {
  const eventos = await prisma.message.findMany({
    where: {
      workspaceId,
      conversationId,
      createdAt: { gt: new Date(desde) },
      isStatusBroadcast: false,
      OR: [
        ...ORIGENES_HUMANOS.map((origen) => ({
          direction: "OUTBOUND" as const,
          type: { not: "SYSTEM" as const },
          status: { not: "FAILED" as const },
          failedAt: null,
          rawPayload: { path: ["source"], equals: origen },
        })),
        { type: "SYSTEM" as const, rawPayload: { path: ["source"], equals: "llamada" } },
      ],
    },
    select: { direction: true, type: true, content: true, createdAt: true, rawPayload: true },
  });
  return eventos.some((evento) => {
    const origen = (evento.rawPayload as { source?: unknown } | null)?.source;
    const clase = claseDelEvento({
      direccion: evento.direction === "INBOUND" ? "IN" : "OUT",
      tipo: evento.type,
      origen: typeof origen === "string" ? origen : null,
      texto: evento.type === "SYSTEM" ? evento.content : null,
      en: evento.createdAt,
    });
    return clase === "humano" || clase === "llamada_atendida";
  });
}

function nombreDe(usuario: { name: string | null; email: string | null } | undefined): string {
  return usuario?.name?.trim() || usuario?.email || "Colaborador";
}

/** Push sin esperar y sin lanzar: un push caído no frena la vuelta. */
function pushSinBloquear(userId: string, payload: Parameters<typeof sendPushToUser>[0]["payload"]): void {
  void sendPushToUser({ userId, payload }).catch((error) => {
    console.error("[demora-de-asesora] push error", error);
    return 0;
  });
}

const urlDelChat = (conversationId: string) => `/cliente/chats?chatKey=agent:${conversationId}&assigned=all`;

/**
 * Sin activa, con la reasignación ya usada o con el candado "No reasignar": push a dueños y administradores activos, una vez por
 * espera (la marca guarda el `desde` de la espera). El chat no cambia. true = se avisó ahora.
 */
async function avisarJefesDeLaDemora(input: {
  workspaceId: string;
  conversationId: string;
  desde: number;
  motivo: "sin-activa" | "tope" | "candado";
  cliente: string;
  asesora: string;
  minutos: number;
}): Promise<boolean> {
  const key = claveSinActiva(input.conversationId);
  const marca = new Date(input.desde).toISOString();
  const yaAvisado = await prisma.appSetting.findUnique({ where: { key }, select: { value: true } });
  if (yaAvisado?.value === marca) return false;
  await prisma.appSetting.upsert({ where: { key }, create: { key, value: marca }, update: { value: marca } });

  const jefes = await prisma.workspaceMember.findMany({
    where: { workspaceId: input.workspaceId, isActive: true, role: { in: ["OWNER", "ADMIN"] } },
    select: { userId: true },
  });
  const body =
    input.motivo === "tope"
      ? `${input.cliente} sigue sin respuesta: ya se reasignó una vez y ${input.asesora} tampoco contesta.`
      : input.motivo === "candado"
        ? `${input.cliente} lleva ${input.minutos} min sin respuesta. Tiene «No reasignar»: sigue con ${input.asesora}.`
        : `${input.cliente} lleva ${input.minutos} min sin respuesta y no hay otra asesora activa. Sigue con ${input.asesora}.`;
  for (const jefe of jefes) {
    pushSinBloquear(jefe.userId, {
      title: "Un cliente sigue esperando",
      body,
      tag: `demora-jefes:${input.conversationId}`,
      url: urlDelChat(input.conversationId),
    });
  }
  return true;
}

export type ResultadoDeDemora = {
  negocios: number;
  revisados: number;
  avisados: number;
  fueraDeHorario: number;
  /** Ya pasaron los minutos de reasignar. */
  paraReasignar: number;
  /** Chats que pasaron a otra asesora en esta vuelta. */
  reasignados: number;
  /** Sin activa a quién pasarlo: se avisó (o ya se había avisado) al dueño. */
  sinActiva: number;
  /** Ya se usó la reasignación de esa espera: se avisó (o ya se había avisado) al dueño. */
  topeAlcanzado: number;
  /** Con el candado "No reasignar" vigente: no se movió; se avisó (o ya se había avisado) al dueño. */
  conCandado: number;
  /** La asesora actual ya le escribió a mano desde el CRM (yaLaAtendio): no se movió ni se avisó a nadie. */
  yaAtendidos: number;
  /** El último mensaje no es de la clienta (le escribimos después): no se movió ni se avisó a nadie. */
  sinTurnoDeLaClienta: number;
  /** Chats en los que algo falló (no frenan a los demás). */
  errores: number;
  /** Fotos del cierre guardadas en esta vuelta (solo desde las 23:00, una por negocio y día). */
  fotosDeCierre: number;
};

type ChatDemorado = { id: string; asesora: string; segunda: string | null; channelId: string; desde: number };

export async function revisarDemorasDeAsesoras(ahora = new Date()): Promise<ResultadoDeDemora> {
  const resultado: ResultadoDeDemora = {
    negocios: 0,
    revisados: 0,
    avisados: 0,
    fueraDeHorario: 0,
    paraReasignar: 0,
    reasignados: 0,
    sinActiva: 0,
    topeAlcanzado: 0,
    conCandado: 0,
    yaAtendidos: 0,
    sinTurnoDeLaClienta: 0,
    errores: 0,
    fotosDeCierre: 0,
  };
  // La foto del cierre va aparte: si falla, el aviso y la reasignación siguen.
  try {
    resultado.fotosDeCierre = await guardarFotoDeCierre(ahora);
  } catch (error) {
    console.error("[demora-de-asesora] foto del cierre error", error);
  }
  // Los avisos al dueño también tienen tope por vuelta (a las 7:10 llegan muchas esperas juntas).
  const vuelta = { avisosAJefes: 0 };

  const configuraciones = await prisma.appSetting.findMany({
    where: { key: { startsWith: PREFIJO_CONFIG_DEMORA } },
    select: { key: true, value: true },
  });

  for (const fila of configuraciones) {
    const workspaceId = fila.key.slice(PREFIJO_CONFIG_DEMORA.length);
    if (!workspaceId) continue;
    const config = leerConfigDemoraDeTexto(fila.value);
    if (!config.activo) {
      // Apagada: al volver a prenderla, el arranque es ese momento y no el de la vez anterior.
      await prisma.appSetting.deleteMany({ where: { key: claveArranque(workspaceId) } });
      continue;
    }
    resultado.negocios += 1;

    // El arranque se guarda aunque sea de noche: lo que llegó antes de prenderla no avisa.
    const arranque = await desdeCuandoCorre(workspaceId, ahora);
    if (!dentroDeLaFranja(ahora)) continue;
    // Solo se salta el negocio si ya no queda nada que hacer en esta vuelta (ni avisos ni reasignaciones).
    if (resultado.avisados >= MAXIMO_AVISOS_POR_VUELTA && resultado.reasignados >= MAXIMO_REASIGNACIONES_POR_VUELTA) {
      continue;
    }

    const [espera, lineasDeVentas] = await Promise.all([
      // De la memoria de 1 minuto (la misma de los contadores): no repetir la consulta pesada en cada vuelta.
      esperaDelNegocio(workspaceId),
      prisma.whatsAppChannel.findMany({ where: { workspaceId, purpose: "SALES" }, select: { id: true, metadata: true } }),
    ]);
    const metadataDeLinea = new Map(lineasDeVentas.map((linea) => [linea.id, linea.metadata]));

    // Primero sin la nota de asignación: la nota solo puede ATRASAR el reloj, así que lo que
    // todavía no llega al aviso no la necesita.
    const candidatos: ChatDemorado[] = espera
      .filter(
        (chat) => !chat.oficial && chat.assignedToUserId && chat.channelId && metadataDeLinea.has(chat.channelId),
      )
      .map((chat) => ({
        id: chat.key.slice("agent:".length),
        asesora: chat.assignedToUserId as string,
        segunda: chat.segundoAsesorId,
        channelId: chat.channelId as string,
        desde: chat.desde,
      }))
      .filter(
        (chat) =>
          decidirDemora({ config, desde: chat.desde, ultimaAsignacion: null, arranque, ahora }).tipo !== "nada",
      );
    resultado.revisados += candidatos.length;
    if (!candidatos.length) continue;

    const [notas, horarios] = await Promise.all([
      notasDeAsignacion(workspaceId, candidatos),
      leerHorariosDeReparto(workspaceId),
    ]);

    const porReasignar: Array<ChatDemorado & { inicio: number }> = [];
    for (const chat of candidatos) {
      const decision = decidirDemora({
        config,
        desde: chat.desde,
        ultimaAsignacion: notas.ultimaAsignacion.get(chat.id) ?? null,
        arranque,
        ahora,
      });
      if (decision.tipo === "nada") continue;
      // A los 10 min el camino es otro: reasignar (o avisar al dueño), no el push de los 5.
      if (decision.tipo === "reasignar") {
        resultado.paraReasignar += 1;
        porReasignar.push({ ...chat, inicio: decision.inicio });
        continue;
      }

      if (!recibeEnEsteMomento(horarios[chat.asesora], ahora)) {
        resultado.fueraDeHorario += 1;
        continue;
      }
      if (resultado.avisados >= MAXIMO_AVISOS_POR_VUELTA) continue;

      // Un aviso por reloj (la marca es el inicio del reloj de ESTA espera).
      const key = claveAviso(chat.id);
      const marca = new Date(decision.inicio).toISOString();
      const yaAvisado = await prisma.appSetting.findUnique({ where: { key }, select: { value: true } });
      if (yaAvisado?.value === marca) continue;
      await prisma.appSetting.upsert({ where: { key }, create: { key, value: marca }, update: { value: marca } });

      const minutos = Math.floor((ahora.getTime() - decision.inicio) / 60_000);
      await sendPushToUser({
        userId: chat.asesora,
        payload: {
          title: "Tienes un cliente esperando",
          body: `Lleva ${minutos} min sin respuesta. Tócalo para abrir el chat.`,
          tag: `demora:${chat.id}`,
          url: urlDelChat(chat.id),
        },
      }).catch((error) => {
        console.error("[demora-de-asesora] push error", error);
        return 0;
      });
      resultado.avisados += 1;
    }

    if (porReasignar.length) {
      await reasignarDemorados({
        workspaceId,
        config,
        ahora,
        espera,
        metadataDeLinea,
        notas,
        porReasignar,
        resultado,
        vuelta,
      });
    }
  }

  return resultado;
}

/** Cuántos chats esperando tiene cada asesora como principal (de la misma lista ya cargada). */
function esperandoPorAsesora(espera: ChatEnEspera[]): Map<string, number> {
  const cuenta = new Map<string, number>();
  for (const chat of espera) {
    if (chat.assignedToUserId) cuenta.set(chat.assignedToUserId, (cuenta.get(chat.assignedToUserId) ?? 0) + 1);
  }
  return cuenta;
}

async function reasignarDemorados(input: {
  workspaceId: string;
  config: ConfigDemora;
  ahora: Date;
  espera: ChatEnEspera[];
  metadataDeLinea: Map<string, unknown>;
  notas: NotasDeAsignacion;
  porReasignar: Array<ChatDemorado & { inicio: number }>;
  resultado: ResultadoDeDemora;
  vuelta: { avisosAJefes: number };
}): Promise<void> {
  const { workspaceId, config, ahora, resultado } = input;
  // Lo que se lee una vez por negocio (activas) o por línea (candidatas), solo si hace falta.
  let activas: Map<string, number> | null = null;
  const candidatasPorLinea = new Map<string, string[]>();
  // La carga se ajusta en la misma vuelta: si no, los 15 chats le caerían a la misma asesora.
  const carga = esperandoPorAsesora(input.espera);
  // Candado "No reasignar": la lista de espera no trae las columnas, se leen aquí. Los que quedan
  // fuera de filtrarSinCandado no buscan nueva asesora (el aviso al dueño sí sale).
  const datosDelCandado = await prisma.conversation.findMany({
    where: { id: { in: input.porReasignar.map((chat) => chat.id) } },
    select: { id: true, noReasignarAt: true, contact: { select: { crmStage: true } } },
  });
  const conCandado = new Set(datosDelCandado.map((fila) => fila.id));
  for (const libre of filtrarSinCandado(
    datosDelCandado.map((fila) => ({ id: fila.id, noReasignarAt: fila.noReasignarAt, crmStage: fila.contact?.crmStage })),
    ahora,
  )) {
    conCandado.delete(libre.id);
  }
  // Una sola consulta por vuelta y negocio, solo con los chats que ya pasaron los minutos de reasignar.
  const remitentes = await remitentesManualesDeLosChats(
    workspaceId,
    input.porReasignar.map((chat) => chat.id),
  );

  const ultimaDireccion = await ultimaDireccionDeLosChats(
    workspaceId,
    input.porReasignar.map((chat) => chat.id),
  );

  for (const chat of input.porReasignar) {
    try {
      // Si el último mensaje no es de la clienta (la asesora, el agente de seguimientos o el bot le
      // escribieron después), quien no contesta es ella: no se reasigna ni se avisa a nadie.
      if (!ultimoMensajeEsDeLaClienta(ultimaDireccion.get(chat.id))) {
        resultado.sinTurnoDeLaClienta += 1;
        continue;
      }
      // La asesora actual ya le escribió a mano desde el CRM: el chat queda con ella, sin nota ni avisos.
      if (yaLaAtendio(remitentes, chat.id, chat.asesora)) {
        resultado.yaAtendidos += 1;
        continue;
      }
      const tope = topeDeReasignacionAlcanzado(input.notas.reasignaciones.get(chat.id) ?? [], chat.desde);
      const candado = conCandado.has(chat.id);
      if (!tope && !candado && resultado.reasignados >= MAXIMO_REASIGNACIONES_POR_VUELTA) continue;

      let nueva: string | null = null;
      if (!tope && !candado) {
        activas ??= await activasDelNegocio(workspaceId, config, ahora);
        let candidatas = candidatasPorLinea.get(chat.channelId);
        if (!candidatas) {
          candidatas = await candidatasDeLaLinea(workspaceId, input.metadataDeLinea.get(chat.channelId), ahora);
          candidatasPorLinea.set(chat.channelId, candidatas);
        }
        nueva = elegirAsesoraActiva({
          candidatas,
          ultimoMensajePorAsesora: activas,
          esperandoPorAsesora: carga,
          original: chat.asesora,
          segunda: chat.segunda,
        });
      }

      // Antes de escribir o avisar: ¿contestó alguien en este rato?
      if (await respondioUnaPersona(workspaceId, chat.id, chat.desde)) continue;

      const conversacion = await prisma.conversation.findUnique({
        where: { id: chat.id },
        select: { channelId: true, contactId: true, contact: { select: { name: true, phoneNumber: true } } },
      });
      if (!conversacion) continue;
      const cliente = conversacion.contact?.name?.trim() || conversacion.contact?.phoneNumber || "un cliente";
      const usuarios = await prisma.user.findMany({
        where: { id: { in: [chat.asesora, ...(nueva ? [nueva] : [])] } },
        select: { id: true, name: true, email: true },
      });
      const nombre = (id: string) => nombreDe(usuarios.find((usuario) => usuario.id === id));

      if (!nueva) {
        if (tope) resultado.topeAlcanzado += 1;
        else if (candado) resultado.conCandado += 1;
        else resultado.sinActiva += 1;
        if (input.vuelta.avisosAJefes >= MAXIMO_AVISOS_POR_VUELTA) continue;
        const avisado = await avisarJefesDeLaDemora({
          workspaceId,
          conversationId: chat.id,
          desde: chat.desde,
          motivo: tope ? "tope" : candado ? "candado" : "sin-activa",
          cliente,
          asesora: nombre(chat.asesora),
          minutos: Math.floor((ahora.getTime() - chat.inicio) / 60_000),
        });
        if (avisado) input.vuelta.avisosAJefes += 1;
        continue;
      }

      // Solo si sigue siendo de la original y abierto: si contestó o alguien lo movió a mano, nada.
      // No mueve la rueda (lastAutoAssignedUserId) ni cambia estado, etapa ni automationPaused.
      // El candado otra vez en el where: por si la asesora lo prendió en este mismo minuto.
      const movido = await prisma.conversation.updateMany({
        where: {
          id: chat.id,
          assignedToUserId: chat.asesora,
          status: { in: ["OPEN", "PENDING"] },
          ...whereSinCandadoVigente(ahora),
        },
        data: { assignedToUserId: nueva },
      });
      if (movido.count === 0) continue;
      resultado.reasignados += 1;
      carga.set(chat.asesora, Math.max(0, (carga.get(chat.asesora) ?? 0) - 1));
      carga.set(nueva, (carga.get(nueva) ?? 0) + 1);

      await recordConversationActivity({
        workspaceId,
        conversationId: chat.id,
        channelId: conversacion.channelId,
        contactId: conversacion.contactId,
        kind: "assigned",
        assigneeUserId: nueva,
        reasignadoDeUserId: chat.asesora,
        origen: ORIGEN_REASIGNACION_POR_DEMORA,
        actorUserId: null,
        text: `Reasignado de ${nombre(chat.asesora)} a ${nombre(nueva)}: la clienta escribió y no hubo respuesta en ${config.minutosReasignar} min hábiles`,
      });

      pushSinBloquear(nueva, {
        title: "Te pasaron un chat",
        body: `Te pasaron un chat que lleva ${config.minutosReasignar} min hábiles esperando`,
        tag: `demora:${chat.id}`,
        url: urlDelChat(chat.id),
      });
      pushSinBloquear(chat.asesora, {
        title: "Chat reasignado",
        body: `Perdiste el chat de ${cliente}: no le contestaste en ${config.minutosReasignar} min hábiles. Pasó a ${nombre(nueva)}.`,
        tag: `demora-reasignado:${chat.id}`,
        url: urlDelChat(chat.id),
      });
    } catch (error) {
      // Un chat que falla no frena a los demás.
      resultado.errores += 1;
      console.error("[demora-de-asesora] reasignacion error", chat.id, error);
    }
  }
}

/**
 * MEDIDA 1: la foto del cierre. Desde las 23:00 de Bogotá, una vez por negocio y día: los negocios
 * con una línea de ventas que todavía no tienen la foto de hoy. Lista de espera SIN la memoria de
 * 60 s; no mira el interruptor ni el reloj de la regla. Si un negocio falla, la vuelta siguiente lo
 * vuelve a intentar. Devuelve cuántas fotos guardó.
 */
export async function guardarFotoDeCierre(ahora = new Date()): Promise<number> {
  if (!esHoraDeLaFotoDeCierre(ahora)) return 0;
  const dia = diaEnBogota(ahora);
  const lineas = await prisma.whatsAppChannel.findMany({
    where: { purpose: "SALES" },
    select: { workspaceId: true },
    distinct: ["workspaceId"],
  });
  const negocios = [...new Set(lineas.map((linea) => linea.workspaceId))];
  if (!negocios.length) return 0;
  const yaGuardadas = await prisma.appSetting.findMany({
    where: { key: { in: negocios.map((workspaceId) => claveFotoDeCierre(workspaceId, dia)) } },
    select: { key: true },
  });
  const hechas = new Set(yaGuardadas.map((fila) => fila.key));

  let guardadas = 0;
  for (const workspaceId of negocios) {
    const key = claveFotoDeCierre(workspaceId, dia);
    if (hechas.has(key)) continue;
    try {
      const foto = contarEsperaDeCierre(await cargarEsperaDelNegocio(workspaceId), ahora);
      const value = JSON.stringify({ ...foto, guardadoEn: ahora.toISOString() });
      await prisma.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
      guardadas += 1;
    } catch (error) {
      // Un negocio que falla no frena a los demás.
      console.error("[demora-de-asesora] foto del cierre error", workspaceId, error);
    }
  }
  return guardadas;
}

async function nombresDe(ids: string[]): Promise<(id: string) => string> {
  const usuarios = ids.length
    ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } })
    : [];
  return (id: string) => nombreDe(usuarios.find((usuario) => usuario.id === id));
}

export type CuentaPorAsesora = { asesora: string; cuenta: number };

function listaPorAsesora(cuentas: Record<string, number>, nombre: (id: string) => string): CuentaPorAsesora[] {
  return Object.entries(cuentas)
    .map(([userId, cuenta]) => ({ asesora: nombre(userId), cuenta }))
    .sort((a, b) => b.cuenta - a.cuenta || a.asesora.localeCompare(b.asesora));
}

export type FotoDeCierreLeida = {
  fecha: string;
  total: number;
  sinAsignar: number;
  porAsesora: CuentaPorAsesora[];
};

/** La foto del cierre de un día (AAAA-MM-DD de Bogotá), con los nombres. Sin foto ese día = null. */
export async function leerFotoDeCierre(workspaceId: string, fecha: string): Promise<FotoDeCierreLeida | null> {
  const fila = await prisma.appSetting.findUnique({ where: { key: claveFotoDeCierre(workspaceId, fecha) } });
  const foto = leerFotoDeCierreDeTexto(fila?.value);
  if (!foto) return null;
  const nombre = await nombresDe(Object.keys(foto.porAsesora));
  return { fecha, total: foto.total, sinAsignar: foto.sinAsignar, porAsesora: listaPorAsesora(foto.porAsesora, nombre) };
}

export type ReasignacionesDeLaSemana = {
  desde: string;
  hasta: string;
  total: number;
  porQuienSeDemoro: CuentaPorAsesora[];
  porQuienRecibio: CuentaPorAsesora[];
  /** De `total`, cuántas fueron a un chat donde la asesora anterior ya le había escrito a la clienta. */
  conMensajeDeLaAnterior: number;
};

/**
 * Cuántas reasignaciones de la regla (notas SYSTEM con origen ORIGEN_REASIGNACION_POR_DEMORA entre
 * `desde` y `hasta`) fueron a un chat donde la asesora anterior (`reasignadoDeUserId`) ya le había
 * mandado a la clienta, antes de la nota, al menos un mensaje desde el CRM. El mensaje se reconoce
 * igual que en sqlActivasDelNegocio (saliente, no fallido, source = manual) y el EXISTS usa el índice
 * de Message (workspaceId, conversationId, direction, createdAt).
 */
export function sqlReasignacionesConMensajeDeLaAnterior(input: { workspaceId: string; desde: Date; hasta: Date }): Prisma.Sql {
  return Prisma.sql`
    SELECT count(*)::int AS "cuenta"
      FROM "Message" n
     WHERE n."workspaceId" = ${input.workspaceId}
       AND n."type"::text = 'SYSTEM'
       AND n."createdAt" >= ${input.desde}
       AND n."createdAt" <= ${input.hasta}
       AND n."rawPayload"->>'origen' = ${ORIGEN_REASIGNACION_POR_DEMORA}
       AND EXISTS (
         SELECT 1
           FROM "Message" m
          WHERE m."workspaceId" = n."workspaceId"
            AND m."conversationId" = n."conversationId"
            AND m."direction"::text = 'OUTBOUND'
            AND m."createdAt" < n."createdAt"
            AND m."type"::text <> 'SYSTEM'
            AND m."status"::text <> 'FAILED'
            AND m."failedAt" IS NULL
            AND m."isStatusBroadcast" = false
            AND m."rawPayload"->>'source' = 'manual'
            AND m."rawPayload"->>'enviadoPorUserId' = n."rawPayload"->>'reasignadoDeUserId'
       )
  `;
}

/**
 * MEDIDA 2: las reasignaciones de esta regla en los últimos 7 días (hasta `ahora`). Las notas SYSTEM
 * con origen ORIGEN_REASIGNACION_POR_DEMORA (índice workspaceId + createdAt), solo su rawPayload.
 */
export async function reasignacionesDeLaSemana(workspaceId: string, ahora = new Date()): Promise<ReasignacionesDeLaSemana> {
  const desde = new Date(ahora.getTime() - 7 * 24 * 60 * 60_000);
  const notas = await prisma.message.findMany({
    where: {
      workspaceId,
      type: "SYSTEM",
      createdAt: { gte: desde, lte: ahora },
      rawPayload: { path: ["origen"], equals: ORIGEN_REASIGNACION_POR_DEMORA },
    },
    select: { rawPayload: true },
  });
  const [conMensaje] = await prisma.$queryRaw<Array<{ cuenta: number | bigint }>>(
    sqlReasignacionesConMensajeDeLaAnterior({ workspaceId, desde, hasta: ahora }),
  );
  const grupos = agruparReasignaciones(
    notas.map((nota) => nota.rawPayload as { reasignadoDeUserId?: unknown; assigneeUserId?: unknown } | null),
  );
  const nombre = await nombresDe([
    ...new Set([...Object.keys(grupos.porQuienSeDemoro), ...Object.keys(grupos.porQuienRecibio)]),
  ]);
  return {
    desde: desde.toISOString(),
    hasta: ahora.toISOString(),
    total: grupos.total,
    porQuienSeDemoro: listaPorAsesora(grupos.porQuienSeDemoro, nombre),
    porQuienRecibio: listaPorAsesora(grupos.porQuienRecibio, nombre),
    conMensajeDeLaAnterior: Number(conMensaje?.cuenta ?? 0),
  };
}

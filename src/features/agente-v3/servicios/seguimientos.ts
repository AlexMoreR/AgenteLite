import { registrarSeguimientoEnviado } from "@/features/embudo/servicios/eventos";
import { esChatDeLaAsesora } from "@/lib/chat-de-la-asesora";
import { WHERE_CHAT_ABIERTO } from "@/lib/chat-resuelto-sql";
import { prisma } from "@/lib/prisma";
import { sendEvolutionTextMessageWithReconnect } from "@/lib/evolution";
import { dentroDelHorario, inicioDeVentanaHabil } from "@/lib/anti-bloqueo/reglas";
import {
  anotarFrenado,
  leerConfigAntiBloqueo,
  marcarEnvioAutomatico,
  revisarAntiBloqueo,
} from "@/lib/anti-bloqueo/servicio";
import { revisarFrenoDeAutomatico } from "@/lib/freno-de-automaticos";
import { apagarSiCorresponde } from "@/features/seguimientos/services/follows";
import { revisarConvivencia } from "@/features/seguimiento-inteligente/servicios/convivencia";
import { limpiarFrasesProhibidas } from "@/lib/reglas-de-redaccion";
import {
  marcaDelSeguimiento,
  MOTIVO_PROMESA_DE_ENVIO,
  redactarSeguimientoQueEscucha,
  type SeguimientoRedactado,
} from "@/features/seguimientos/services/seguimiento-que-escucha";
import { revisarAntesDeEnviar } from "@/features/seguimientos/dominio/seguimiento-que-escucha";
import { revisarTextosAlEnviar, SIN_LECTURA_DEL_CHAT } from "@/features/seguimientos/services/revisor-al-enviar";
import { elClienteRespondioLaBienvenida } from "@/features/seguimientos/services/sin-respuesta-a-la-bienvenida";
import { agenteDeSeguimientoActivo } from "@/features/agente-de-seguimiento/servicios/candidatos";

import { cumpleLasCondiciones } from "../motor/decidir";
import { elV3AtendioLaCharla, guardarEstado, leerEstado } from "../motor/estado";
import { leerLibro } from "./almacen";

/**
 * EL RELOJ DE LOS SEGUIMIENTOS DEL V3.
 *
 * Las reglas "si no contesta a los 15 minutos" estaban escritas en el libro desde el primer día,
 * pero nunca salieron: el motor solo se despierta cuando el cliente escribe, y un cliente callado
 * justamente no escribe (Alex lo notó el 22-sep-2026, viendo un chat de hacía una hora y veinte).
 *
 * Esto es lo que faltaba: cada minuto mira las conversaciones donde el último que habló fuimos
 * nosotros y ya pasó el tiempo de alguna regla. Cuelga del cron que ya existe, para no montar otro.
 *
 * Tres cuidados, que son los que evitan que esto se convierta en spam:
 * 1. Cada regla sale UNA vez por silencio. Al volver a escribir el cliente, el contador se limpia.
 * 2. Si se acumuló atraso -la app estuvo caída, por ejemplo- sale SOLO el recordatorio más
 *    avanzado, no la ráfaga de todos los que vencieron.
 * 3. Nunca le escribe encima a una asesora: un chat pausado no se toca.
 */

/*
  SIN horario: el reloj trabaja las 24 horas.

  Nació con tope de 7am a 9pm, puesto por mí para no escribirle a nadie de madrugada. Alex lo
  cambió el 22-sep-2026, sabiendo el riesgo -un cliente que escribe a las 2am recibe recordatorio
  a las 2:15-: prefiere no perder ninguna respuesta. Es decisión suya, no un descuido: si algún
  día se ve mal en los chats, se vuelve a poner una franja acá, en un solo sitio.

  Actualización 10-10-2026: la franja quedó lista en el anti-bloqueo (lib/anti-bloqueo), APAGADA
  hasta que Alex la prenda. Con ella prendida, lo que vence de noche no se pierde: sale a la
  mañana siguiente, repartido en la primera media hora (ver esperaDeHorarioV3).
*/

/**
 * Hasta dónde mira hacia atrás.
 *
 * Estos son recordatorios INMEDIATOS (15 y 60 minutos), no una campaña de reenganche. Con una
 * ventana ancha, el día que esto se prendió habría salido a escribirle de golpe a todos los que
 * se callaron en las últimas 24 horas, que es justo lo que nadie pidió.
 */
const VENTANA_MAXIMA_HORAS = 3;

/** Envíos por vuelta y por línea. El cron corre cada minuto: si hay atraso, se drena de a poco. */
const CUANTOS_POR_VUELTA = 10;

/**
 * Cuántos chats se miran por vuelta y por línea.
 *
 * Va aparte del tope de envíos a propósito. Antes el tope era de chats MIRADOS: los 10 más
 * recientes se miraban siempre, y si no les tocaba nada -o los frena el freno de no leídos- se
 * comían los 10 cupos y los de más atrás no se miraban nunca.
 */
const CUANTOS_A_MIRAR = 200;

/** "15m", "1h", "1h30m": para el registro del redactor. */
function etiquetaDelPaso(minutos: number): string {
  const horas = Math.floor(minutos / 60);
  const resto = minutos % 60;
  return horas ? `${horas}h${resto ? `${resto}m` : ""}` : `${resto}m`;
}

export async function ejecutarSeguimientosV3(
  ahora = new Date(),
): Promise<{ enviados: number; revisados: number; frenados: number }> {
  const canales = await prisma.whatsAppChannel.findMany({
    where: { metadata: { path: ["agenteV3"], equals: true } },
    select: { id: true, workspaceId: true, evolutionInstanceName: true },
  });

  let enviados = 0;
  let revisados = 0;
  let frenados = 0;

  for (const canal of canales) {
    if (!canal.evolutionInstanceName) {
      continue;
    }

    // Agente de seguimientos (T-1277): prendido, es el único que escribe seguimientos. El reloj del V3 se apaga.
    if (await agenteDeSeguimientoActivo(canal.workspaceId)) {
      continue;
    }

    const libro = await leerLibro(canal.workspaceId);
    const reglas = libro.reglas
      .filter((regla) => regla.activa && regla.cuando.tipo === "sin_respuesta")
      .map((regla) => ({ regla, minutos: regla.cuando.tipo === "sin_respuesta" ? regla.cuando.minutos : 0 }))
      .filter((fila) => fila.minutos > 0)
      .sort((a, b) => b.minutos - a.minutos);

    if (reglas.length === 0) {
      continue;
    }

    /*
      Anti-bloqueo con horario prendido: fuera del horario no sale nada, y solo se mira cada 10
      minutos para dejar anotado qué quedó esperando (la métrica), no cada minuto. La ventana de
      3 horas no cuenta la noche: lo que se calló a última hora sale a la mañana.
    */
    const antiBloqueo = await leerConfigAntiBloqueo(canal.workspaceId);
    const conHorario = antiBloqueo.horario.activo ? antiBloqueo.horario : null;
    if (conHorario && !dentroDelHorario(ahora, conHorario) && ahora.getMinutes() % 10 !== 0) {
      continue;
    }

    const elMasCorto = reglas[reglas.length - 1].minutos;
    const conversaciones = await prisma.conversation.findMany({
      where: {
        channelId: canal.id,
        automationPaused: false,
        // Un chat RESUELTO no recibe recordatorios del bot (ver lib/chat-resuelto).
        ...WHERE_CHAT_ABIERTO,
        lastMessageAt: {
          lte: new Date(ahora.getTime() - elMasCorto * 60_000),
          gte: inicioDeVentanaHabil(ahora, VENTANA_MAXIMA_HORAS, conHorario),
        },
      },
      select: { id: true, lastMessageAt: true, contactId: true, contact: { select: { phoneNumber: true } } },
      orderBy: { lastMessageAt: "desc" },
      take: CUANTOS_A_MIRAR,
    });

    let enviadosEnLaLinea = 0;
    for (const conversacion of conversaciones) {
      if (enviadosEnLaLinea >= CUANTOS_POR_VUELTA) {
        break;
      }
      revisados += 1;
      const telefono = conversacion.contact?.phoneNumber?.trim();
      if (!telefono || !conversacion.lastMessageAt) {
        continue;
      }

      /*
        Solo se persigue a quien NO contestó: el último en hablar tenemos que haber sido nosotros.

        Las notas del sistema NO cuentan como hablar. Es el detalle que hizo que esto no sirviera
        la primera vez: el V3 deja una nota ("Ganó tal regla") después de cada respuesta, así que
        el último mensaje del chat casi siempre es esa nota, y el reloj los saltaba a todos.
      */
      const ultimo = await prisma.message.findFirst({
        where: { conversationId: conversacion.id, type: { not: "SYSTEM" } },
        orderBy: { createdAt: "desc" },
        select: { direction: true, createdAt: true },
      });
      if (!ultimo || ultimo.direction !== "OUTBOUND") {
        continue;
      }

      /*
        Solo los chats que atendió el V3. Con los recordatorios genéricos del libro (sin paso ni
        producto, desde el 12-10-2026 20:10) cualquier chat callado cumplía las condiciones, también
        el de una asesora que recibe los avisos del Supervisor por la línea: quedaron reprogramados
        para salir a las 8:09 y 8:20 del 13-oct ("¿cuál referencia del catálogo te gustó?" a Maria).
      */
      if (!(await elV3AtendioLaCharla(conversacion.id))) {
        continue;
      }

      const minutosCallado = Math.floor((ahora.getTime() - ultimo.createdAt.getTime()) / 60_000);
      const estado = await leerEstado(conversacion.id);
      const yaSalieron = estado.seguimientosEnviados ?? [];

      /*
        El recordatorio tiene que corresponder al PASO en el que está la charla.

        Le mandamos a una clienta "¿qué servicios vas a ofrecer?" quince minutos después de
        haberle mandado las fotos y preguntado el color: el texto era del paso de presentación y
        ella ya estaba dos pasos más adelante (Alex, 26-09-2026). El reloj elegía por tiempo y
        nada más; ahora también mira las condiciones de la regla, igual que el motor.
      */
      const delPaso = reglas.filter((fila) => cumpleLasCondiciones(fila.regla, estado));

      // El más avanzado que venció y todavía no salió. Los otros se dan por vistos.
      const toca = delPaso.find((fila) => fila.minutos <= minutosCallado && !yaSalieron.includes(fila.minutos));
      if (!toca) {
        continue;
      }

      // La ultima red: aunque el libro traiga un "pero" o un "¿sigues interesada?", no sale.
      const textos = toca.regla.entonces
        .filter((accion): accion is { tipo: "mensaje"; texto: string } => accion.tipo === "mensaje")
        .map((accion) => limpiarFrasesProhibidas(accion.texto.trim()))
        .filter(Boolean);
      if (textos.length === 0) {
        continue;
      }

      /*
        Ni un tercero seguido sin respuesta (ver lib/freno-de-automaticos; el freno "no leído" solo
        con su interruptor prendido, apagado desde el 11-10-2026). No se marca como enviado: el
        recordatorio todavía puede salir en una vuelta siguiente.
      */
      // Para la métrica: el mismo recordatorio, frenado por lo mismo en el mismo silencio, cuenta una vez.
      const claveDelSilencio = `v3:${conversacion.id}:${toca.minutos}:${ultimo.createdAt.toISOString()}`;
      const anotar = (motivo: string, reprogramadoPara: Date | null = null) =>
        anotarFrenado({
          workspaceId: canal.workspaceId,
          conversationId: conversacion.id,
          contactId: conversacion.contactId,
          channelId: canal.id,
          motor: "v3",
          motivo,
          claveUnica: `${claveDelSilencio}:${motivo}`,
          reglaId: toca.regla.id,
          reglaNombre: toca.regla.nombre,
          paso: estado.pasoActual,
          reprogramadoPara,
          datos: { minutos: toca.minutos },
        });

      /*
        Anti-bloqueo (lib/anti-bloqueo): horario, un solo dueño, tope total y espaciado. Todo
        apagado por defecto. Lo que se corre (horario, espaciado) no se marca como enviado: se
        vuelve a mirar en las vueltas siguientes y sale cuando corresponda.
      */
      /*
        Seguimiento inteligente (apagado por defecto): con el motor ACTIVO, este recordatorio no sale
        si el lead tiene tarea humana, está caliente o dormido, es de fuera de Colombia, o es un Frío
        al que el motor le manda su mensaje útil en vez del genérico. Ver
        features/seguimiento-inteligente/servicios/convivencia.ts.
      */
      const convivencia = await revisarConvivencia({
        workspaceId: canal.workspaceId,
        conversationId: conversacion.id,
        contactId: conversacion.contactId,
        channelId: canal.id,
        motor: "v3",
        reglaId: toca.regla.id,
      });
      if (convivencia) {
        frenados += 1;
        anotar(convivencia);
        continue;
      }

      /*
        Seguimientos apagados (28-10-2026): interruptor del chat, etapa de venta, el cliente confirmó la compra
        o la asesora escribió a mano en las últimas 24 h. Cancela los pendientes y deja la nota interna.
      */
      const apagado = await apagarSiCorresponde({
        workspaceId: canal.workspaceId,
        contactId: conversacion.contactId,
        channelId: canal.id,
        conversationId: conversacion.id,
        tipo: "embudo",
      });
      if (apagado) {
        frenados += 1;
        anotar("seguimientos_apagados");
        continue;
      }

      const revision = await revisarAntiBloqueo({
        workspaceId: canal.workspaceId,
        conversationId: conversacion.id,
        contactId: conversacion.contactId,
        channelId: canal.id,
        medidas: { dueno: true, tope: true },
        silencioDesde: ultimo.createdAt,
        ahora,
      }).catch((error) => {
        console.error("[agente-v3] fallo la revision anti-bloqueo; se sigue como antes", {
          conversationId: conversacion.id,
          error: error instanceof Error ? error.message : String(error),
        });
        return { enviar: true as const, conversationId: conversacion.id };
      });
      if (!revision.enviar) {
        frenados += 1;
        anotar(revision.motivo, revision.reprogramarPara);
        continue;
      }

      const freno = await revisarFrenoDeAutomatico({ workspaceId: canal.workspaceId, conversationId: conversacion.id });
      if (!freno.enviar) {
        frenados += 1;
        anotar(freno.motivo);
        continue;
      }

      /*
        Seguimientos que escuchan al cliente (parte 3): el texto de la regla del libro pasa por el
        redactor, que lee el chat completo (y los audios) y escribe uno que habla de lo que dijo ESTE
        cliente. El texto de la regla es el respaldo y lo que sale con el interruptor
        `seguimientos-que-escuchan:apagado`. No cambia cuándo sale ni cuántos: solo qué dice.
        Las reglas del libro no se tocan.
      */
      /*
        Sin IA si el cliente no respondió la bienvenida: si no ha escrito nada después de nuestro primer
        mensaje, no hay nada que "escuchar" y sale el texto de la regla del libro tal cual (origen
        `agente-v3-seguimiento`, sin marca, sin gastar el cupo de la vuelta). Solo con `false`: con
        `null` (chat no encontrado o falla de lectura) se sigue como antes, con la IA.
      */
      const respondioLaBienvenida = await elClienteRespondioLaBienvenida({
        workspaceId: canal.workspaceId,
        conversationId: conversacion.id,
      });
      const pasoDelSeguimiento = delPaso.filter((fila) => fila.minutos <= toca.minutos).length;
      const redactado: SeguimientoRedactado =
        respondioLaBienvenida === false
          ? {
              enviar: true,
              texto: textos.join("\n\n"),
              deIA: false,
              textoReemplazado: null,
              motivo: "el cliente no respondió la bienvenida: sale el texto de la regla, sin IA",
            }
          : await redactarSeguimientoQueEscucha({
              conversationId: conversacion.id,
              workspaceId: canal.workspaceId,
              textoFijo: textos.join("\n\n"),
              paso: pasoDelSeguimiento,
              origen: `v3-${etiquetaDelPaso(toca.minutos)}`,
            });
      /*
        La puerta de envío (6-nov-2026, chat 8927): lo que va a salir, venga de la IA o de la regla del
        libro, no puede prometer envío gratis, ni llegada, pago o contraentrega que la regla no diga. Si
        lo hace, no sale nada (mejor callar que prometer) y se da por visto, como un texto sin revisión.
      */
      const textoAgendado = textos.join("\n\n");
      const rechazado =
        redactado.enviar &&
        (marcaDelSeguimiento(redactado) ? [redactado.texto] : textos).some(
          (texto) => revisarAntesDeEnviar(texto, textoAgendado).length > 0,
        );
      if (rechazado) {
        console.info("[agente-v3] la puerta de envío frenó un seguimiento", {
          conversationId: conversacion.id,
          regla: toca.regla.id,
        });
      }
      if (!redactado.enviar || rechazado) {
        const motivo = redactado.enviar ? MOTIVO_PROMESA_DE_ENVIO : redactado.motivo;
        const reprogramar = !redactado.enviar && redactado.reprogramar;
        frenados += 1;
        anotar(motivo);
        // Ningún texto pasó la revisión: se da por visto, para no pedirle a la IA lo mismo cada minuto.
        // Con el tope de la vuelta lleno no se marca: sale en la vuelta siguiente.
        if (!reprogramar) {
          const vistos = delPaso.filter((fila) => fila.minutos <= toca.minutos).map((fila) => fila.minutos);
          await guardarEstado(conversacion.id, {
            ...estado,
            seguimientosEnviados: [...new Set([...yaSalieron, ...vistos])],
          });
        }
        continue;
      }
      /*
        Chat de la asesora (tarjeta veotoze6, 27-11-2026: «el bot no debe escribir en chats que ya
        atiende una asesora»): se pregunta justo antes de enviar, después de que la IA redactó, porque
        la asesora pudo entrar mientras tanto. Si el chat es de ella, no sale y se da por visto, igual
        que el rechazado: así no se le paga a la IA cada minuto por el mismo recordatorio.
      */
      if (await esChatDeLaAsesora(conversacion.id)) {
        frenados += 1;
        anotar("chat_de_la_asesora");
        const vistos = delPaso.filter((fila) => fila.minutos <= toca.minutos).map((fila) => fila.minutos);
        await guardarEstado(conversacion.id, {
          ...estado,
          seguimientosEnviados: [...new Set([...yaSalieron, ...vistos])],
        });
        continue;
      }
      const marca = marcaDelSeguimiento(redactado);
      // Si salió el texto de la regla tal cual, salen sus mensajes como siempre; si no, uno solo.
      const aEnviar = marca ? [redactado.texto] : textos;
      const source = redactado.deIA ? "agente-v3-seguimiento-ia" : "agente-v3-seguimiento";

      // El revisor lee lo que va a salir, justo antes de enviarlo (issue 67). Si no pasa, no sale.
      const problema = await revisarTextosAlEnviar({
        workspaceId: canal.workspaceId,
        contactId: conversacion.contactId,
        textos: aEnviar,
      });
      if (problema) {
        frenados += 1;
        anotar("revisor_al_enviar");
        console.info("[agente-v3] el revisor frenó un seguimiento al enviar", { conversationId: conversacion.id, problema });
        // Se da por visto (no se le paga a la IA cada minuto), salvo que no se haya podido leer el chat.
        if (problema !== SIN_LECTURA_DEL_CHAT) {
          const vistos = delPaso.filter((fila) => fila.minutos <= toca.minutos).map((fila) => fila.minutos);
          await guardarEstado(conversacion.id, {
            ...estado,
            seguimientosEnviados: [...new Set([...yaSalieron, ...vistos])],
          });
        }
        continue;
      }

      try {
        for (const texto of aEnviar) {
          const resultado = await sendEvolutionTextMessageWithReconnect({
            instanceName: canal.evolutionInstanceName,
            phoneNumber: telefono,
            text: texto,
          });

          /*
            Se guarda con el id del mensaje de WhatsApp (`externalId`), igual que los seguimientos
            viejos (follows.ts). Sin él, el eco que WhatsApp devuelve a los milisegundos no encontraba
            este registro y creaba otro igual: el chat mostraba el seguimiento dos veces aunque al
            cliente le llegó una sola (6-nov, •••• 2466: 3 a 5 casos por día).
          */
          const externalId = resultado.externalId?.trim() || "";
          const datos = {
            workspaceId: canal.workspaceId,
            conversationId: conversacion.id,
            channelId: canal.id,
            contactId: conversacion.contactId,
            direction: "OUTBOUND" as const,
            type: "TEXT" as const,
            status: "SENT" as const,
            content: texto,
            sentAt: new Date(),
            rawPayload: { source, evolution: resultado, ...(marca ?? {}) } as never,
          };
          if (externalId) {
            await prisma.message.upsert({
              where: { channelId_externalId: { channelId: canal.id, externalId } },
              create: { ...datos, externalId },
              update: { ...datos, externalId },
            });
          } else {
            await prisma.message.create({ data: datos });
          }
        }

        /*
          NO se deja nota en el chat.

          Al principio escribia una ("Agente V3: seguimiento ... 15 min sin respuesta"). Alex la vio
          y pidio sacarla: en la conversacion estorba y encima parecia un mensaje enviado al cliente.
          Lo que salio queda igual de rastreable en `seguimientosEnviados` y en el log.
        */

        /*
          Los vencidos quedan marcados aunque haya salido solo el último: no se persigue hacia atrás.
          Solo los del paso (hasta el que salió): antes se marcaban los de TODAS las reglas, y una de
          60 min de otro paso dejaba marcado el "60" de este. Caso 12-oct •••• 5474: salió el de 15
          a los 104 min y el de 1 h ya no salió nunca.
        */
        const marcados = delPaso.filter((fila) => fila.minutos <= toca.minutos).map((fila) => fila.minutos);
        await guardarEstado(conversacion.id, {
          ...estado,
          seguimientosEnviados: [...new Set([...yaSalieron, ...marcados])],
        });
        enviados += 1;
        enviadosEnLaLinea += 1;
        // Espaciado: el próximo automático de esta línea espera (solo con la medida prendida).
        await marcarEnvioAutomatico({ workspaceId: canal.workspaceId, lineaId: canal.id, ahora });
        // Embudo F1: solo mide (en segundo plano, no lanza).
        registrarSeguimientoEnviado({
          workspaceId: canal.workspaceId,
          conversationId: conversacion.id,
          contactId: conversacion.contactId,
          channelId: canal.id,
          motor: "v3",
          paso: estado.pasoActual,
          productoV3: estado.productoActivo,
          reglaId: toca.regla.id,
          reglaNombre: toca.regla.nombre,
          datos: { minutos: toca.minutos, mensajes: aEnviar.length, deIA: redactado.deIA },
        });
      } catch (error) {
        console.error("[agente-v3] no se pudo enviar el seguimiento", {
          conversationId: conversacion.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  return { enviados, revisados, frenados };
}

import { NextResponse, after } from "next/server";
import { executePendingFollows } from "@/features/seguimientos/services/follows";
import { demoteUnresponsiveStaleLeads } from "@/features/llamadas/services/lead-cooldown";
import { enfriarLeadsSinRespuesta } from "@/features/crm/services/lead-temperature";
import { ejecutarDescarteAutomatico } from "@/features/crm/services/descarte-automatico";
import { ejecutarDescarteTrasSeguimientos } from "@/features/crm/services/descarte-tras-seguimientos";
import { procesarTandasDeCampanas } from "@/features/campanas/services/campaigns";
import { purgeOldWebhookEventLogs } from "@/lib/webhook-log-retention";
import { ejecutarSeguimientosV3 } from "@/features/agente-v3/servicios/seguimientos";
import { correrAgenteDeSeguimiento } from "@/features/agente-de-seguimiento/servicios/ejecutar";
import { correrRevisionSemanal } from "@/features/agente-de-seguimiento/servicios/revision-semanal";
import { avisarClientesEsperando } from "@/features/agente-v3/servicios/cliente-esperando";
import { rescatarMensajesSinDecidir } from "@/features/agente-v3/servicios/rescate-de-mensajes";
import { revisarListoParaPagar } from "@/features/listo-para-pagar/servicios/listo-para-pagar";
import { revisarDemorasDeAsesoras } from "@/features/chats/services/demora-de-asesora";
import { rescatarChatsHuerfanos } from "@/lib/rescate-de-chats-huerfanos";
import { rescatarNuevoSinAsesoraUnaVez } from "@/lib/rescate-nuevo-sin-asesora";
import { arreglarChatsWebViejos } from "@/lib/origen-web";
import { repartirChatsDeMadrugada } from "@/lib/reparto-de-madrugada";
import { transcribirAudiosPendientes } from "@/lib/transcripcion-de-audios";
import { sincronizarSiTocaHoy } from "@/lib/sincronizacion-gestion";
import { correrPautaDeTodos } from "@/features/pauta/servicios/correr-pauta";
import { vueltaDeCadaHora, vueltaDeCincoMinutos } from "@/features/supervisor/servicios/vueltas";
import { barrerSeguimientoInteligente } from "@/features/seguimiento-inteligente/servicios/motor";
import { correrAutomatizacionesDelReloj } from "@/features/automatizaciones/servicio";
import { procesarColaDeReuniones } from "@/features/reuniones/servicios/cola-de-reuniones";
import { aprobarPlanesListosQueEsperan, aprobarSolasLasPendientes } from "@/features/tableros-inteligentes/services/aprobacion-automatica";
import { prepararFeaturesDeTodos } from "@/features/tableros-inteligentes/services/preparar-features";
import { sincronizarCerebroDeTodos } from "@/features/cerebro/services/sincronizar-negocio";
import { revisarAlertaDeConexion } from "@/features/cerebro/services/alerta-de-conexion";
import { revisarAvisosAlDueno, revisarSesionesMuertasDeTodos } from "@/features/tableros-inteligentes/services/avisos-al-dueno";
import { anotarVersionQueCorre, enviarResumenDiarioAlDueno } from "@/features/tableros-inteligentes/services/resumen-diario";
import { revisarAvisosDeTerminadas } from "@/features/tableros-inteligentes/services/avisos-de-terminadas";
import { revisarAvisoAlQuePidio } from "@/features/tableros-inteligentes/services/aviso-al-que-pidio";
import { revisarAvisosAlEquipo } from "@/features/tableros-inteligentes/services/avisos-al-equipo";
import { archivarLasHechas, archivarLasTerminadas } from "@/features/tableros-inteligentes/services/archivadas";
import { liberarCandadosSinLatido } from "@/features/tableros-inteligentes/services/trabajador";
import { vigilarLaFilaDeTodos } from "@/features/tableros-inteligentes/services/vigilante-de-la-fila";
import { moverTareasAFeatures } from "@/features/tableros-inteligentes/services/tareas-a-features";
import { barrerEtapasDeTodos } from "@/features/crm/services/barrido-de-etapas";
import { revisarMensajesIndescifrables } from "@/features/mensajes-indescifrables/servicios/revision";
import { retomarEnviosQuedados } from "@/lib/flujos/procesar-envio-de-flujo";
import { avisarRecordatoriosVencidos } from "@/features/recordatorios/servicios/avisos";
import { conCandado } from "@/lib/candado-de-cron";

function resolveCronSecret() {
  return process.env.FOLLOW_CRON_SECRET?.trim() || process.env.EVOLUTION_WEBHOOK_SECRET?.trim() || "";
}

function readIncomingSecret(request: Request) {
  return (
    request.headers.get("x-follow-cron-secret") ||
    request.headers.get("x-webhook-secret") ||
    request.headers.get("authorization") ||
    ""
  ).trim();
}

async function handleCron(request: Request) {
  const expectedSecret = resolveCronSecret();
  const receivedSecret = readIncomingSecret(request);

  if (expectedSecret) {
    const normalizedExpected = expectedSecret.startsWith("Bearer ") ? expectedSecret.slice("Bearer ".length).trim() : expectedSecret;
    const normalizedReceived = receivedSecret.startsWith("Bearer ") ? receivedSecret.slice("Bearer ".length).trim() : receivedSecret;

    if (!normalizedReceived || normalizedReceived !== normalizedExpected) {
      return NextResponse.json({ ok: false, error: "No autorizado" }, { status: 401 });
    }
  } else if (process.env.NODE_ENV === "production") {
    return NextResponse.json(
      { ok: false, error: "FOLLOW_CRON_SECRET no esta configurado" },
      { status: 500 },
    );
  }

  /*
    Cada trabajo va dentro de conCandado (src/lib/candado-de-cron.ts): si la vuelta anterior todavía lo
    está corriendo, esta vuelta lo salta en vez de arrancarlo encima. En los registros queda
    `[cron] <trabajo> ms=<n>` por cada uno. El orden y los minutos de cada trabajo no cambian.
  */
  const result = await conCandado("seguimientos-del-bot", () =>
    executePendingFollows({
      limit: 50,
    }),
  );

  /*
    Seguimientos del Agente V3. Van acá y no en un cron propio por lo mismo que los de abajo: un
    solo reloj es uno solo que vigilar.

    Corre en cada vuelta (cada 60s) a proposito, sin el throttle de 5 minutos de los de abajo: un
    seguimiento de 15 minutos que sale a los 19 se nota, y la consulta es barata -solo mira chats
    donde el ultimo que hablo fuimos nosotros-. Best-effort: si falla, no tumba los envios.
  */
  let seguimientosV3: { enviados: number; revisados: number; frenados: number } | null = null;
  try {
    seguimientosV3 = (await conCandado("seguimientos-v3", ejecutarSeguimientosV3)) ?? null;
  } catch (error) {
    console.error("[cron/follows] seguimientos v3 error", error);
  }

  /*
    Agente de seguimientos (T-1277): sube APAGADO. Con el interruptor apagado esta vuelta no lee ni escribe nada.
    Prendido, escribe cada minuto en horario laboral (cada seguimiento en su minuto, sin fila de uno cada 5 minutos) (según los tiempos de la etapa de cada chat) y mira las respuestas cada 5 minutos.
    Best-effort: si falla, no tumba lo demás.
  */
  let agenteDeSeguimiento: Awaited<ReturnType<typeof correrAgenteDeSeguimiento>> | null = null;
  try {
    agenteDeSeguimiento = (await conCandado("agente-de-seguimiento", correrAgenteDeSeguimiento)) ?? null;
  } catch (error) {
    console.error("[cron/follows] agente de seguimiento error", error);
  }

  /*
    Revisión semanal del agente de seguimientos (#44): los lunes (hora de Colombia), en los negocios con el agente PRENDIDO, Claude Sonnet
    compara la versión actual de las instrucciones contra la anterior y anota las lecciones. No escribe a ninguna clienta. Minuto 29,
    en segundo plano y best-effort.
  */
  if (new Date().getMinutes() === 29) {
    after(async () => {
      try {
        await conCandado("agente-de-seguimiento-revision-semanal", correrRevisionSemanal);
      } catch (error) {
        console.error("[cron/follows] revisión semanal del agente de seguimiento error", error);
      }
    });
  }

  /*
    Un cliente que escribio y lleva 15 minutos sin respuesta: se le avisa a la asesora.

    Es lo que quedo de los seguimientos inteligentes. La version que ademas le ESCRIBIA al cliente
    (15 min, 1 h, 1 dia, 3 dias) se quito el 28-09-2026: lo que servia era el aviso, no que el
    agente insistiera solo. Aca el agente no le manda nada al cliente, solo levanta la mano.

    Con throttle de 2 minutos: el umbral es de 15, asi que mirar cada minuto no adelanta nada.
  */
  let clientesEsperando: { avisados: number; revisados: number } | null = null;
  if (new Date().getMinutes() % 2 === 0) {
    try {
      clientesEsperando = (await conCandado("clientes-esperando", avisarClientesEsperando)) ?? null;
    } catch (error) {
      console.error("[cron/follows] aviso de cliente esperando error", error);
    }
  }

  /*
    El mensaje que nadie miro: se lo vuelve a pasar al motor.

    Es para los mensajes que se pierden cuando el proceso se cae o lo reemplaza un despliegue:
    WhatsApp no reintenta, asi que sin esto ese lead se queda sin respuesta para siempre. Solo toca
    lo que el motor NUNCA decidio, y nunca un chat con asesora o con la IA pausada.

    Corre en cada vuelta (cada 60s) y no cada 2 minutos como los avisos: aca cada minuto de retraso
    es un minuto que el cliente lleva esperando una respuesta que deberia haber llegado en diez
    segundos. La consulta es barata -solo chats sin dueño y sin pausa de los ultimos 30 minutos-.
  */
  let mensajesRescatados: { rescatados: number; revisados: number } | null = null;
  try {
    mensajesRescatados = (await conCandado("rescate-de-mensajes", rescatarMensajesSinDecidir)) ?? null;
  } catch (error) {
    console.error("[cron/follows] rescate de mensajes error", error);
  }

  /*
    LISTO PARA PAGAR (parte 3): un aviso "Listo para pagar" que lleva 5 minutos sin que nadie del
    equipo le escriba al cliente, en horario, le llega al líder de ventas. En cada vuelta, sin el
    filtro de minutos pares: 5 minutos son 5 minutos.
  */
  try {
    await conCandado("listo-para-pagar", revisarListoParaPagar);
  } catch (error) {
    console.error("[cron/follows] listo para pagar error", error);
  }

  /*
    DEMORA DE LA ASESORA (partes 1 y 2): un chat de ventas asignado que lleva 5 minutos sin
    respuesta humana, de 7:00 a 23:00: push a su asesora; a los 10 minutos pasa a una asesora
    activa (una vez por espera; sin activa, push al dueño). APAGADA por defecto (sin
    `chats:demora-asesora:config:<negocio>` es UNA consulta a AppSetting y sale). Nunca le escribe
    al cliente. En cada vuelta: 5 minutos son 5 minutos. Best-effort.
  */
  let demoraDeAsesora: Awaited<ReturnType<typeof revisarDemorasDeAsesoras>> | null = null;
  try {
    demoraDeAsesora = (await conCandado("demora-de-asesora", revisarDemorasDeAsesoras)) ?? null;
  } catch (error) {
    console.error("[cron/follows] demora de asesora error", error);
  }

  /*
    RECORDATORIOS DEL EQUIPO (partes 1 y 2): los recordatorios que llegaron a su hora se avisan por WhatsApp,
    por la línea interna Admin, al número del equipo de la persona (hasta 3 intentos). Corre en cada vuelta:
    el aviso sale a la hora exacta, aunque sea de noche. Nunca le escribe a un cliente. Best-effort: un error
    acá no tumba el resto del reloj.
  */
  let recordatoriosDelEquipo: Awaited<ReturnType<typeof avisarRecordatoriosVencidos>> | null = null;
  try {
    recordatoriosDelEquipo = (await conCandado("recordatorios-del-equipo", avisarRecordatoriosVencidos)) ?? null;
  } catch (error) {
    console.error("[cron/follows] recordatorios del equipo error", error);
  }

  /*
    La red del reparto: un cliente esperando media hora y sin nadie a cargo.

    Desde que los leads se reparten cuando el agente levanta la mano, un chat donde el agente NO
    escalo se queda sin dueño. Esto lo rescata. Va en este mismo reloj por lo mismo que los otros:
    uno solo que vigilar. Best-effort: si falla, no tumba los envios.
  */
  let rescatados: { repartidos: number; revisados: number } | null = null;
  try {
    rescatados = (await conCandado("rescate-de-huerfanos", rescatarChatsHuerfanos)) ?? null;
  } catch (error) {
    console.error("[cron/follows] rescate de huerfanos error", error);
  }

  /*
    Rescate de UNA sola vez (22-nov-2026): los chats en Nuevo sin asesora que sí escribieron, de los
    últimos 10 días, entre Ingrid y María. Sin mensajes a las clientas ni avisos al celular. Después de la
    primera vuelta solo lee su marca en AppSetting. Ver src/lib/rescate-nuevo-sin-asesora.ts.
  */
  await conCandado("rescate-nuevo-sin-asesora", rescatarNuevoSinAsesoraUnaVez);

  /*
    Arreglo de UNA sola vez (parte 4 de los chats web): los chats de la página web de los últimos 60 días
    que la línea Admin dejó ocultos se muestran en el CRM con la etiqueta "Web". No manda mensajes ni toca
    etapa o asesora. Después de la primera vuelta solo lee su marca `arreglo_chats_web_60d` en AppSetting.
    En su propio try/catch: un error acá no frena los seguimientos. Ver src/lib/origen-web.ts.
  */
  try {
    await conCandado("arreglo-chats-web", arreglarChatsWebViejos);
  } catch (error) {
    console.error("[cron/follows] arreglo de chats web viejos error", error);
  }

  /*
    Los chats que llegaron de madrugada sin nadie en línea: se reparten desde las 7:00 a las que
    se van conectando (con tope), y desde las 8:00 por la rueda o al respaldo. Fuera de la franja
    del respaldo no hace nada. Ver src/lib/reparto-de-madrugada.ts. Best-effort.
  */
  let deMadrugada: { repartidos: number; pendientes: number } | null = null;
  try {
    deMadrugada = (await conCandado("reparto-de-madrugada", repartirChatsDeMadrugada)) ?? null;
  } catch (error) {
    console.error("[cron/follows] reparto de madrugada error", error);
  }

  /*
    FLUJOS QUE QUEDARON A MEDIAS (ver src/lib/flujos/procesar-envio-de-flujo.ts): si el proceso que
    mandaba un flujo se cayó, se retoma lo pendiente (lo que estaba «enviando» queda fallido: nunca se
    reenvía solo). En segundo plano y best-effort: no frena el resto del cron.
  */
  after(async () => {
    try {
      await conCandado("flujos-a-medias", retomarEnviosQuedados);
    } catch (error) {
      console.error("[cron/follows] flujos a medias error", error);
    }
  });

  /*
    MENSAJES INDESCIFRABLES (ver src/features/mensajes-indescifrables): a los 2 minutos se mira si el
    mensaje que WAHA no pudo leer llegó; si no, el chat queda con la nota "Mensaje perdido, escríbele".
    APAGADO por defecto (sin `mensajes-indescifrables:modo:<negocio>` la cola ni se llena). En segundo
    plano y best-effort.
  */
  after(async () => {
    try {
      await conCandado("mensajes-indescifrables", revisarMensajesIndescifrables);
    } catch (error) {
      console.error("[cron/follows] mensajes indescifrables error", error);
    }
  });

  // Enfriamiento de leads (Playbook: 3 intentos + 5 días + cero respuesta → Tibio). Va colgado
  // de este cron para no montar otro. Throttle: cada 15 min (minuto 1, 16, 31, 46; el cron corre cada
  // 60s), porque el cruce de la condición es por días y no cambia minuto a minuto. Era cada 5: lee
  // los salientes de cada candidato y no ganaba nada. Best-effort: si falla, no rompe los envíos.
  let cooldown: { demoted: number } | null = null;
  if (new Date().getMinutes() % 15 === 1) {
    try {
      cooldown = (await conCandado("enfriamiento-de-leads", demoteUnresponsiveStaleLeads)) ?? null;
    } catch (error) {
      console.error("[cron/follows] cooldown error", error);
    }
  }

  // Temperatura del lead: Tibio sin respuesta del cliente en 2 dias -> Frio. Caliente NO se toca
  // (decision de Alex: si una asesora lo marco asi, el reloj no le pisa la decision). Cada 15 min
  // como el de arriba, pero en otros minutos (8, 23, 38, 53) para no sumar las dos consultas.
  let temperatura: { enfriados: number } | null = null;
  if (new Date().getMinutes() % 15 === 8) {
    try {
      temperatura = (await conCandado("temperatura-de-leads", enfriarLeadsSinRespuesta)) ?? null;
    } catch (error) {
      console.error("[cron/follows] temperatura error", error);
    }
  }

  /*
    Descarte automatico: el lead que lleva 30 dias callado despues de que le insistimos 3 veces.

    Viene APAGADO por bandera y no hace nada hasta que Alex la prenda. Con throttle de 10 minutos:
    mueve leads de a 50, y un lead que lleva un mes callado no necesita que lo miren cada minuto.
  */
  let descartados: { descartados: number; revisados: number } | null = null;
  if (new Date().getMinutes() % 10 === 0) {
    try {
      descartados = (await conCandado("descarte-automatico", ejecutarDescarteAutomatico)) ?? null;
    } catch (error) {
      console.error("[cron/follows] descarte automatico error", error);
    }
  }

  /*
    Descarte tras los seguimientos: el seguimiento de 7 dias (redes) salio, pasaron 24 h y nadie contesto.
    Sin senal de compra se descarta; con senal va a LLAMAR. Tambien reabre a quien vuelve a escribir.
    Se apaga con `crm:descarte-tras-seguimientos:<negocio>` = "off"; mueve maximo 50 por vuelta.
    Cada 30 min (minuto 12 y 42): la regla es por dias y su consulta cruza Follow con EmbudoEvento.
  */
  if (new Date().getMinutes() % 30 === 12) {
    try {
      await conCandado("descarte-tras-seguimientos", ejecutarDescarteTrasSeguimientos);
    } catch (error) {
      console.error("[cron/follows] descarte tras seguimientos error", error);
    }
  }

  /*
    Las notas de voz, pasadas a texto (ver transcripcion-de-audios).

    Va DESPUES de responder, con `after`: cada audio es una llamada a OpenAI de varios segundos, y
    esperarla aca demoraria todo lo demas de esta vuelta -los envios, las campañas-. Si una vuelta
    se pisa con la siguiente no pasa nada: cada audio se toma una sola vez.
  */
  after(async () => {
    try {
      await conCandado("transcripcion-de-audios", transcribirAudiosPendientes);
    } catch (error) {
      console.error("[cron/follows] transcripcion de audios error", error);
    }
  });

  // Reuniones: transcripción y acta, una a la vez (ver cola-de-reuniones). También después de responder.
  after(async () => {
    try {
      await conCandado("cola-de-reuniones", procesarColaDeReuniones);
    } catch (error) {
      console.error("[cron/follows] cola de reuniones error", error);
    }
  });

  /*
    TABLERO IA (ver src/features/tableros-inteligentes): cada vuelta aprueba solas las tareas con repo que
    quedaron POR_APROBAR (regla del dueño 25-oct, salvo dinero o Meta Ads; apagado "Aprobar tareas solo", solo las
    de riesgo bajo) y revisa si hay que avisarle al dueño por WhatsApp (línea Admin) que Sistemas se detuvo o lo
    necesita: Coordinador caído, sin trabajo, trabado, necesita al dueño (avisos-al-dueno.ts; los técnicos van a Emanuel). El resumen diario (4 líneas) sale una vez al día
    (resumen-diario.ts; desde el 6-nov-2026 con el link a lo trabajado ese día). Cuando el Coordinador deja una tarjeta en
    HECHO deja una alerta BAJA en la campanita, sin WhatsApp desde el 6-nov-2026 (avisos-de-terminadas.ts). En cada vuelta
    archiva las HECHO que hayan quedado sin archivar (8-nov-2026: salen apenas terminan; esto es la red de seguridad) y
    una vez al día las FALLIDO de más de 3 días (archivadas.ts).
    Sin nada pendiente son un par de lecturas; en segundo plano.
  */
  after(async () => {
    try {
      // Candado sin latido (9-dic-2026): la tarjeta cuya sesión del Coordinador no late hace 10 min vuelve sola a la fila (sin gastar
      // intentos ni pasar a ERROR), aunque el Coordinador no pida nada; y de la 3.ª muerte seguida de una tarjeta se avisa a Alexander
      // (máx. 1 cada 2 h, nunca de noche). Va antes de los avisos al dueño.
      await conCandado("tablero-candados-sin-latido", async () => {
        await liberarCandadosSinLatido();
        await revisarSesionesMuertasDeTodos();
      });
    } catch (error) {
      console.error("[cron/follows] candados sin latido del tablero error", error);
    }
    try {
      // Vigilante de la fila (9-dic-2026): con tomables, puesto libre y sin límite de uso, si a los 15 min nada arrancó suelta
      // candados y deja la señal «recupérate» (va en la respuesta del latido del Coordinador); a los 30 min avisa al dueño con el
      // motivo (máx. 1 cada 2 h, sin noche). No reinicia el PC. Reemplaza el aviso de «1 hora en la fila».
      await conCandado("tablero-vigilante-de-la-fila", vigilarLaFilaDeTodos);
    } catch (error) {
      console.error("[cron/follows] vigilante de la fila del tablero error", error);
    }
    try {
      // Features solas (24-nov-2026): prepara lo que cuelga de Features (Idea -> Tarea, repo por el texto, partir en dos o
      // preguntar) y lo pasa a la aprobación de siempre. Interruptor tablero:features-solas:<negocio> (prendido sin fila).
      await conCandado("tablero-features-solas", prepararFeaturesDeTodos);
    } catch (error) {
      console.error("[cron/follows] features solas del tablero error", error);
    }
    try {
      await conCandado("tablero-aprobacion-automatica", aprobarSolasLasPendientes);
    } catch (error) {
      console.error("[cron/follows] aprobacion automatica del tablero error", error);
    }
    try {
      // Regla del dueño (24-oct): los planes que esperaban en PLAN_LISTO y no tocan dinero pasan a construir.
      await conCandado("tablero-aprobacion-de-planes", aprobarPlanesListosQueEsperan);
    } catch (error) {
      console.error("[cron/follows] aprobacion de planes del tablero error", error);
    }
    try {
      await conCandado("tablero-avisos-al-dueno", revisarAvisosAlDueno);
    } catch (error) {
      console.error("[cron/follows] avisos al dueno del tablero error", error);
    }
    // Anota la versión que corre si es nueva (una lectura por arranque; nunca lanza): el resumen cuenta las subidas a mano o de otros.
    await conCandado("tablero-version-que-corre", anotarVersionQueCorre);
    try {
      // Resumen diario a Alexander (hasta 10 líneas con los despliegues y el link de lo trabajado, una vez al día, por la línea Admin).
      await conCandado("tablero-resumen-diario", enviarResumenDiarioAlDueno);
    } catch (error) {
      console.error("[cron/follows] resumen diario del tablero error", error);
    }
    try {
      await conCandado("tablero-avisos-de-terminadas", revisarAvisosDeTerminadas);
    } catch (error) {
      console.error("[cron/follows] avisos de terminadas del tablero error", error);
    }
    try {
      // Avisos por WhatsApp al equipo (tarea asignada, urgente, el Coordinador necesita algo, recordatorio): después
      // de los del dueño, para no repetirle a Alexander lo que ya recibió. Apagado hasta prender su interruptor.
      await conCandado("tablero-avisos-al-equipo", revisarAvisosAlEquipo);
    } catch (error) {
      console.error("[cron/follows] avisos al equipo del tablero error", error);
    }
    try {
      // Aviso de listo o de problema a quien pidió el arreglo, por la línea Admin (con sus recordatorios de 24 h y 72 h).
      // Apagado hasta prender su interruptor; al prenderlo no sale una ola de mensajes.
      await conCandado("tablero-aviso-al-que-pidio", revisarAvisoAlQuePidio);
    } catch (error) {
      console.error("[cron/follows] aviso al que pidió del tablero error", error);
    }
    try {
      // Cada vuelta (8-nov-2026): las HECHO que no se archivaron al terminar (las de antes, las madres que se cierran
      // solas, una que falló al archivar) salen del tablero. Solo mira las HECHO sin archivar: son muy pocas.
      await conCandado("tablero-archivar-hechas", archivarLasHechas);
    } catch (error) {
      console.error("[cron/follows] archivar hechas del tablero error", error);
    }
    try {
      // Una vez al día: las FALLIDO de más de 3 días salen del tablero.
      await conCandado("tablero-archivar-terminadas", archivarLasTerminadas);
    } catch (error) {
      console.error("[cron/follows] archivar terminadas del tablero error", error);
    }
    try {
      // Una vez al día (27-nov-2026): las Tareas aprobadas con repo que quedaron fuera de Features pasan a Features (T-736).
      await conCandado("tablero-tareas-a-features", () => moverTareasAFeatures());
    } catch (error) {
      console.error("[cron/follows] tareas a Features del tablero error", error);
    }
  });

  // Campañas: la siguiente tanda de cada una que ya cumplio su espera. SIN el throttle de 5 min
  // de los de arriba: cada campaña tiene su propia frecuencia y se fija sola si le toca, asi que
  // saltear corridas solo le agregaria un retraso de hasta 5 minutos a una campaña de 5 minutos.
  let campanas: { enviados: number; frenados: number } | null = null;
  try {
    campanas = (await conCandado("campanas", procesarTandasDeCampanas)) ?? null;
  } catch (error) {
    console.error("[cron/follows] campanas error", error);
  }

  // Retencion del archivo de webhooks. Va colgado de este cron, como los de arriba, para no
  // montar otro. Solo de madrugada, a las 3 a. m. de Colombia (3:07, 3:17 ... 3:57): el vencimiento
  // es por dias y la busqueda recorre la tabla, asi que no tiene por que pisarse con el trabajo del
  // dia. Son 6 corridas de a 5000 (antes 24 por dia), y si una vuelta se salta un minuto quedan las otras.
  let webhookLogs: { deleted: number } | null = null;
  if (new Date().getMinutes() % 10 === 7 && new Date(Date.now() - 5 * 3_600_000).getUTCHours() === 3) {
    try {
      webhookLogs = (await conCandado("purga-de-webhooks", purgeOldWebhookEventLogs)) ?? null;
    } catch (error) {
      console.error("[cron/follows] purga de webhook logs error", error);
    }
  }

  /*
    El catalogo desde Gestion, una vez al dia (ver lib/sincronizacion-gestion). Se mira solo en el
    minuto 17 de cada hora y la funcion decide si toca (a las 3 a. m. de Colombia, una vez por dia).
    En segundo plano: pide el catalogo y revisa cada foto, y eso no tiene por que demorar esta vuelta.
  */
  if (new Date().getMinutes() === 17) {
    after(async () => {
      try {
        await conCandado("sincronizacion-gestion", sincronizarSiTocaHoy);
      } catch (error) {
        console.error("[cron/follows] sincronizacion con Gestion error", error);
      }
    });
  }

  /*
    Origen de pauta (campaña de cada chat y venta) Y aviso de compras a Meta: cada hora, en el minuto 17.
    Antes era una vez al día (4 a. m.); Meta necesita la señal del primer abono / despacho rápido.
    Solo lee (Meta Ads y Gestión) y escribe sus tablas propias; no toca chats ni el bot.
  */
  if (new Date().getMinutes() === 17) {
    after(async () => {
      try {
        await conCandado("origen-de-pauta", correrPautaDeTodos);
      } catch (error) {
        console.error("[cron/follows] origen de pauta error", error);
      }
    });
  }

  /*
    SUPERVISOR (solo lee, analiza, alerta y recomienda; ver src/features/supervisor). APAGADO por
    defecto: sin `supervisor:activo:<negocio>` = "true" cada vuelta hace UNA consulta por clave a
    AppSetting y sale. En segundo plano (`after`) para no demorar los envíos de esta vuelta.
    - Cada 5 min (minuto 3, 8, 13...): cambio del libro + Change Guardian, y chequeo de atención.
    - Cada hora (minuto 23): análisis agregado contra la línea base.
  */
  const minuto = new Date().getMinutes();
  if (minuto % 5 === 3) {
    after(async () => {
      try {
        await conCandado("supervisor-5-min", vueltaDeCincoMinutos);
      } catch (error) {
        console.error("[cron/follows] supervisor 5 min error", error);
      }
    });
  }
  /*
    SEGUIMIENTO INTELIGENTE (ver src/features/seguimiento-inteligente). APAGADO por defecto: sin
    `seguimiento-inteligente:config:<negocio>` es UNA consulta a AppSetting y sale. En cada vuelta y
    en segundo plano: revisa de a 60 leads a los que les toca (caída por silencio, tareas que
    vencen, mensaje útil, cadencia y descarte).
  */
  after(async () => {
    try {
      await conCandado("seguimiento-inteligente", barrerSeguimientoInteligente);
    } catch (error) {
      console.error("[cron/follows] seguimiento inteligente error", error);
    }
  });

  /*
    AUTOMATIZACIONES con el interruptor "Automática" (ver src/features/automatizaciones). Cada vuelta
    mira las guardadas; cada una corre si pasaron 30 min desde la anterior, solo con los leads que
    todavía no procesó. Sus envíos quedan agendados como seguimientos (anti-bloqueo de siempre).
    Sin automáticas prendidas son un par de lecturas de AppSetting. En segundo plano.
  */
  after(async () => {
    try {
      await conCandado("automatizaciones", correrAutomatizacionesDelReloj);
    } catch (error) {
      console.error("[cron/follows] automatizaciones error", error);
    }
  });

  /*
    CEREBRO (ver src/features/cerebro): una vez por hora (minuto 41) trae del Google Drive lo que cambió, con
    su propio manejo de errores. Gana el Drive y nunca borra nada allá. Sin ninguna conexión es UNA
    consulta a la base y sale. En segundo plano para no demorar los envíos de esta vuelta.
  */
  if (minuto === 41) {
    after(async () => {
      try {
        await conCandado("cerebro", async () => {
          await sincronizarCerebroDeTodos();
          await revisarAlertaDeConexion();
        });
      } catch (error) {
        console.error("[cron/follows] sincronizacion del cerebro error", error);
      }
    });
  }

  /*
    BARRIDO DE ETAPAS (ver src/features/crm/services/barrido-de-etapas.ts): cada 30 minutos (minuto 6 y
    36), por negocio: Ganado desde las ventas pagadas de Gestión y la IA barata para los chats sin etapa
    (máx. 20 por vuelta y 300 al día). Solo escribe la etapa en el CRM; apagado con crm:etapa-automatica:<negocio>.
  */
  if (minuto % 30 === 6) {
    after(async () => {
      try {
        await conCandado("barrido-de-etapas", barrerEtapasDeTodos);
      } catch (error) {
        console.error("[cron/follows] barrido de etapas error", error);
      }
    });
  }

  if (minuto === 23) {
    after(async () => {
      try {
        await conCandado("supervisor-hora", vueltaDeCadaHora);
      } catch (error) {
        console.error("[cron/follows] supervisor hora error", error);
      }
    });
  }

  return NextResponse.json({
    ok: true,
    ...result,
    cooldown,
    temperatura,
    campanas,
    webhookLogs,
    seguimientosV3,
    agenteDeSeguimiento,
    clientesEsperando,
    descartados,
    mensajesRescatados,
    rescatados,
    deMadrugada,
    demoraDeAsesora,
    recordatoriosDelEquipo,
  });
}

export async function GET(request: Request) {
  return handleCron(request);
}

export async function POST(request: Request) {
  return handleCron(request);
}

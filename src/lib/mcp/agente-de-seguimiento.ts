import {
  erroresDeLosFlujos,
  mismosFlujos,
  normalizarFlujos,
  normalizarNombre,
  textoDeLosFlujos,
  type FlujosPorEtapa,
} from "@/features/agente-de-seguimiento/dominio/flujos";
import {
  erroresDeLasInstrucciones,
  INSTRUCCIONES_DE_FABRICA,
  INSTRUCCIONES_MAXIMAS,
  limpiarInstrucciones,
} from "@/features/agente-de-seguimiento/dominio/instrucciones";
import {
  armarTiempos,
  erroresDeLosEditables,
  erroresDeLosTiempos,
  mismosTiempos,
  normalizarTiempos,
  separarTiempos,
  textoDeLosTiempos,
  TIEMPOS_INICIALES,
  leerTiemposCrudos,
  type Tiempo,
  type TiemposEditables,
  type TiemposPorEtapa,
} from "@/features/agente-de-seguimiento/dominio/tiempos";
import {
  HORARIO_DE_FABRICA,
  diasDeLaSemana,
  erroresDelHorario,
  mismoHorario,
  normalizarHorario,
  numeroDelDia,
  ordenarDias,
  textoDeLaHora,
  textoDelHorario,
  type HorarioDelAgente,
} from "@/features/agente-de-seguimiento/dominio/horario";
import { leerConfigAntiBloqueo } from "@/lib/anti-bloqueo/servicio";
import { etapaDelCrm, fechaDeLaOrden, NOMBRE_DEL_ESTADO, type FiltrosDeLaOrden } from "@/features/agente-de-seguimiento/dominio/ordenes";
import {
  confirmarOrden,
  leerOrdenes,
  prepararOrden,
  terminarVistaPrevia,
  type VistaPreviaDeLaOrden,
} from "@/features/agente-de-seguimiento/servicios/ordenes";
import { hoyEnBogota } from "@/features/agentes-de-area/dominio/reglas";
import { leerFlujosDelCrm } from "@/features/agente-de-seguimiento/servicios/flujos";
import {
  AJUSTE_FLUJOS,
  AJUSTE_HORARIO,
  AJUSTE_INSTRUCCIONES,
  AJUSTE_TIEMPOS,
  AJUSTE_VARIANTES,
  guardarAjuste,
  leerAjuste,
  leerHistorialDelAjuste,
  volverAjuste,
} from "@/features/agente-de-seguimiento/servicios/ajustes";
import { versionesDeInstrucciones } from "@/features/agente-de-seguimiento/servicios/versiones";
import { DIAS_POR_DEFECTO, leerResultadosConEjemplos } from "@/features/agente-de-seguimiento/servicios/resultados";
import {
  aplicarCambio,
  ENVIOS_MINIMOS_POR_VARIANTE,
  ordenDelPaso,
  TEXTO_MAXIMO_DE_LA_VARIANTE,
  textoDeLosNumeros,
  type CambioDeVariantes,
  type Letra,
  type VariantesPorPaso,
} from "@/features/agente-de-seguimiento/dominio/variantes";
import { puedeVerElSupervisor } from "@/lib/mcp/supervisor";
import { prisma } from "@/lib/prisma";

/*
  AGENTE DE SEGUIMIENTOS V2 POR MCP (pedido del dueño, 13-dic-2026): ver y cambiar por voz las instrucciones del agente y
  sus tiempos (desde el 14-dic: el primer seguimiento según el grupo, 15 min solo bienvenida / 1 h conversando, y después una lista igual para todas). Mismas reglas que las instrucciones de los seguimientos con IA: leer antes de cambiar (sin la
  versión leída no se guarda), cambiar primero muestra el antes y el después sin guardar y solo guarda con confirmado=true,
  queda activo al instante y se deshace en un paso (volver). Solo dueño o administrador.
*/

type Contexto = { workspaceId: string; userId: string };

const TIEMPO_DEL_ESQUEMA = {
  type: "object",
  properties: { valor: { type: "number" }, unidad: { type: "string", enum: ["min", "h", "d"] } },
  required: ["valor", "unidad"],
  additionalProperties: false,
} as const;
type Argumentos = Record<string, unknown>;

const SOLO_LECTURA = { readOnlyHint: true, destructiveHint: false, openWorldHint: false } as const;
const ESCRIBE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;
const SIN_ARGUMENTOS = { type: "object", properties: {}, additionalProperties: false } as const;

export const HERRAMIENTAS_MCP_AGENTE_DE_SEGUIMIENTO = [
  {
    name: "ver_instrucciones_del_agente_de_seguimientos",
    title: "Ver las instrucciones del agente de seguimientos",
    description:
      "El texto libre que el dueño le escribió al agente de seguimientos (como a una asesora nueva) y la versión actual. El agente lo lee " +
      "antes de cada mensaje, encima de las reglas fijas y los candados (no inventar precios, revisor). Leer SIEMPRE antes de cambiar: " +
      "cambiar pide la versión que devuelve esta herramienta.",
    inputSchema: SIN_ARGUMENTOS,
    annotations: SOLO_LECTURA,
  },
  {
    name: "cambiar_instrucciones_del_agente_de_seguimientos",
    title: "Cambiar las instrucciones del agente de seguimientos",
    description:
      "Reemplaza el texto completo de las instrucciones del agente (texto vacío = sin instrucciones). Sin confirmado=true NO guarda: devuelve el " +
      "texto actual y el nuevo para leérselos a la persona. Con confirmado=true y version_leida (la de ver_instrucciones_del_agente_de_seguimientos) " +
      "guarda, y queda activo al instante para el siguiente mensaje. Usar confirmado=true solo si la persona dijo que sí en esta conversación. " +
      "Los candados no se cambian desde aquí. Solo dueño o administrador.",
    inputSchema: {
      type: "object",
      properties: {
        texto: { type: "string", description: "El texto nuevo completo de las instrucciones." },
        version_leida: { type: "number", description: "La versión que devolvió ver_instrucciones_del_agente_de_seguimientos." },
        confirmado: { type: "boolean", description: "true solo después de leerle el antes y el después y que diga que sí." },
        resumen: { type: "string", description: "Qué cambia, en una línea (queda en el historial)." },
      },
      required: ["texto"],
      additionalProperties: false,
    },
    annotations: ESCRIBE,
  },
  {
    name: "historial_de_instrucciones_del_agente_de_seguimientos",
    title: "Historial de las instrucciones del agente de seguimientos",
    description:
      "Cada cambio de las instrucciones del agente: versión, fecha, quién y resumen, y los números de esa versión: enviados, cuántos respondieron (y %), calientes y ventas. La versión 0 es sin instrucciones.",
    inputSchema: SIN_ARGUMENTOS,
    annotations: SOLO_LECTURA,
  },
  {
    name: "volver_instrucciones_del_agente_de_seguimientos",
    title: "Volver a una versión de las instrucciones del agente de seguimientos",
    description:
      "Deshace en un paso: sin version vuelve a la anterior; con version, a esa (0 = sin instrucciones). Volver también queda en el historial " +
      "como una versión nueva y es activo al instante. Solo dueño o administrador.",
    inputSchema: { type: "object", properties: { version: { type: "number" } }, additionalProperties: false },
    annotations: ESCRIBE,
  },
  {
    name: "ver_tiempos_del_agente_de_seguimientos",
    title: "Ver los tiempos del agente de seguimientos",
    description:
      "Los tiempos de silencio de la clienta con los que el agente le escribe: el primer seguimiento según el grupo (solo bienvenida, " +
      "o venía conversando con la asesora, que también vale para cotización), después una lista igual para todas, y a cuántos días pasa a " +
      "Perdido, con la versión actual. Leer SIEMPRE antes de cambiar.",
    inputSchema: SIN_ARGUMENTOS,
    annotations: SOLO_LECTURA,
  },
  {
    name: "cambiar_tiempos_del_agente_de_seguimientos",
    title: "Cambiar los tiempos del agente de seguimientos",
    description:
      "Cambia el primer seguimiento de las que solo recibieron la bienvenida (primero_bienvenida), el de las que venían conversando o tenían " +
      "cotización (primero_conversando), la lista de después igual para todas (despues; cada tiempo con valor y unidad min, h o d) y/o los días de " +
      "Perdido (perdido_dias); lo que no se pasa no se toca. Sin confirmado=true NO guarda: devuelve los tiempos actuales y los nuevos. Con confirmado=true y version_leida (la de " +
      "ver_tiempos_del_agente_de_seguimientos) guarda y queda activo al instante. Usar confirmado=true solo si la persona dijo que sí. Solo dueño o administrador.",
    inputSchema: {
      type: "object",
      properties: {
        primero_bienvenida: { ...TIEMPO_DEL_ESQUEMA, description: "El primer seguimiento si la clienta solo recibió la bienvenida (de fábrica, 15 min)." },
        primero_conversando: {
          ...TIEMPO_DEL_ESQUEMA,
          description: "El primer seguimiento si venía conversando con la asesora o tenía cotización (de fábrica, 1 h).",
        },
        despues: {
          type: "array",
          description: "La lista completa de después (igual para todas), más larga que los dos primeros. De fábrica: 1 día y 3 días.",
          items: TIEMPO_DEL_ESQUEMA,
        },
        perdido_dias: { type: "number", description: "A los cuántos días de silencio pasa a Perdido." },
        version_leida: { type: "number", description: "La versión que devolvió ver_tiempos_del_agente_de_seguimientos." },
        confirmado: { type: "boolean", description: "true solo después de leerle el antes y el después y que diga que sí." },
        resumen: { type: "string", description: "Qué cambia, en una línea (queda en el historial)." },
      },
      additionalProperties: false,
    },
    annotations: ESCRIBE,
  },
  {
    name: "historial_de_tiempos_del_agente_de_seguimientos",
    title: "Historial de los tiempos del agente de seguimientos",
    description: "Cada cambio de los tiempos del agente: versión, fecha, quién y resumen. La versión 0 son los tiempos de fábrica.",
    inputSchema: SIN_ARGUMENTOS,
    annotations: SOLO_LECTURA,
  },
  {
    name: "ver_flujos_del_agente_de_seguimientos",
    title: "Ver los flujos del agente de seguimientos",
    description:
      "Los flujos (fotos y videos del menú Flujos del CRM) que el agente puede mandar en cada caso: etapa 1 solo bienvenida, etapa 2 conversó y se calló, " +
      "etapa 3 cotización enfriada, con la versión actual y los flujos que existen para elegir. En cada toque el agente decide leyendo el chat si manda uno " +
      "de los conectados a ese caso (nunca repite el mismo en el mismo chat) o un texto. Leer SIEMPRE antes de cambiar.",
    inputSchema: SIN_ARGUMENTOS,
    annotations: SOLO_LECTURA,
  },
  {
    name: "cambiar_flujos_del_agente_de_seguimientos",
    title: "Cambiar los flujos del agente de seguimientos",
    description:
      "Cambia los flujos de cada caso: etapa_1, etapa_2 y/o etapa_3, cada una la lista COMPLETA de nombres de flujos (varios por caso; lista vacía = ninguno); lo que no se pasa no se toca. " +
      "Los nombres tienen que existir en el menú Flujos. Sin confirmado=true NO guarda: devuelve los flujos actuales y los nuevos. Con confirmado=true y version_leida (la de " +
      "ver_flujos_del_agente_de_seguimientos) guarda y queda activo al instante. Usar confirmado=true solo si la persona dijo que sí. Solo dueño o administrador.",
    inputSchema: {
      type: "object",
      properties: {
        etapa_1: { type: "array", items: { type: "string" }, description: "Nombres de los flujos para las que solo recibieron la bienvenida." },
        etapa_2: { type: "array", items: { type: "string" }, description: "Nombres de los flujos para las que conversaron y se callaron." },
        etapa_3: { type: "array", items: { type: "string" }, description: "Nombres de los flujos para las que ya tenían cotización." },
        version_leida: { type: "number", description: "La versión que devolvió ver_flujos_del_agente_de_seguimientos." },
        confirmado: { type: "boolean", description: "true solo después de leerle el antes y el después y que diga que sí." },
        resumen: { type: "string", description: "Qué cambia, en una línea (queda en el historial)." },
      },
      additionalProperties: false,
    },
    annotations: ESCRIBE,
  },
  {
    name: "historial_de_flujos_del_agente_de_seguimientos",
    title: "Historial de los flujos del agente de seguimientos",
    description: "Cada cambio de los flujos del agente: versión, fecha, quién y resumen. La versión 0 son los flujos de fábrica.",
    inputSchema: SIN_ARGUMENTOS,
    annotations: SOLO_LECTURA,
  },
  {
    name: "volver_flujos_del_agente_de_seguimientos",
    title: "Volver a una versión de los flujos del agente de seguimientos",
    description:
      "Deshace en un paso: sin version vuelve a la anterior; con version, a esa (0 = los de fábrica). Volver también queda en el historial " +
      "como una versión nueva y es activo al instante. Solo dueño o administrador.",
    inputSchema: { type: "object", properties: { version: { type: "number" } }, additionalProperties: false },
    annotations: ESCRIBE,
  },
  {
    name: "volver_tiempos_del_agente_de_seguimientos",
    title: "Volver a una versión de los tiempos del agente de seguimientos",
    description:
      "Deshace en un paso: sin version vuelve a la anterior; con version, a esa (0 = los de fábrica). Volver también queda en el historial " +
      "como una versión nueva y es activo al instante. Solo dueño o administrador.",
    inputSchema: { type: "object", properties: { version: { type: "number" } }, additionalProperties: false },
    annotations: ESCRIBE,
  },
  {
    name: "ver_horario_del_agente_de_seguimientos",
    title: "Ver el horario del agente de seguimientos",
    description:
      "Los días de la semana (cada uno prendido o apagado) y las horas (hora de Colombia) en que el agente de seguimientos escribe, con la versión actual. " +
      "De fábrica no restringe nada. Solo limita los seguimientos de días y las órdenes: lo que se vence afuera sale al inicio del siguiente " +
      "día permitido. Los de menos de un día (15 minutos, 1 hora) salen siempre a su minuto, a cualquier hora. Leer SIEMPRE antes de cambiar.",
    inputSchema: SIN_ARGUMENTOS,
    annotations: SOLO_LECTURA,
  },
  {
    name: "cambiar_horario_del_agente_de_seguimientos",
    title: "Cambiar el horario del agente de seguimientos",
    description:
      "Cambia los días y/o las horas en que escribe el agente de seguimientos (hora de Colombia, horas enteras en formato 24 h: 9 = 9 a. m., 18 = 6 p. m.). " +
      "Días: dias = la lista completa de los que quedan prendidos, o agregar_dias / quitar_dias sobre los de hoy (ej.: \"que también envíe los domingos\" = " +
      "agregar_dias [\"domingo\"]). Lo que no se pasa no se toca. Sin confirmado=true NO guarda: devuelve el horario de antes y el de después. Con " +
      "confirmado=true y version_leida (la de ver_horario_del_agente_de_seguimientos) guarda y queda activo al instante: el reloj del agente lo usa desde " +
      "el minuto siguiente, también para las órdenes. Usar confirmado=true solo si la persona dijo que sí. Solo dueño o administrador.",
    inputSchema: {
      type: "object",
      properties: {
        dias: {
          type: "array",
          description: "La lista COMPLETA de días prendidos (lunes, martes, miércoles, jueves, viernes, sábado, domingo). Los que no estén quedan apagados.",
          items: { type: "string" },
        },
        agregar_dias: { type: "array", description: "Días que se prenden, además de los de hoy.", items: { type: "string" } },
        quitar_dias: { type: "array", description: "Días que se apagan.", items: { type: "string" } },
        desde_hora: { type: "number", description: "Hora de inicio, entera, 0–23 (8 = 8 a. m.)." },
        hasta_hora: { type: "number", description: "Hora de fin, entera, 1–24 (19 = 7 p. m.; a esa hora ya no sale nada)." },
        version_leida: { type: "number", description: "La versión que devolvió ver_horario_del_agente_de_seguimientos." },
        confirmado: { type: "boolean", description: "true solo después de leerle el antes y el después y que diga que sí." },
        resumen: { type: "string", description: "Qué cambia, en una línea (queda en el historial)." },
      },
      additionalProperties: false,
    },
    annotations: ESCRIBE,
  },
  {
    name: "historial_del_horario_del_agente_de_seguimientos",
    title: "Historial del horario del agente de seguimientos",
    description: "Cada cambio del horario del agente: versión, fecha, quién, resumen y el horario que había antes. La versión 0 es el de fábrica (sin restricción: todos los días, a cualquier hora).",
    inputSchema: SIN_ARGUMENTOS,
    annotations: SOLO_LECTURA,
  },
  {
    name: "volver_horario_del_agente_de_seguimientos",
    title: "Volver a una versión del horario del agente de seguimientos",
    description:
      "Deshace en un paso: sin version vuelve a la anterior; con version, a esa (0 = el de fábrica). Volver también queda en el historial como una versión " +
      "nueva y es activo al instante. Solo dueño o administrador.",
    inputSchema: { type: "object", properties: { version: { type: "number" } }, additionalProperties: false },
    annotations: ESCRIBE,
  },
  {
    name: "ordenar_al_agente_de_seguimientos",
    title: "Darle una orden al agente de seguimientos",
    description:
      "Le da una orden al agente de seguimientos para que escriba YA, sin esperar a su reloj. Ejemplo: \"Escríbele a los leads de hoy que recibieron las fotos del " +
      "combo y no respondieron; pídeles la ciudad\". Son DOS pasos. 1) Con confirmado=false y la orden: NO envía nada; devuelve el numero_de_orden, a qué chats les " +
      "escribiría con el texto EXACTO de cada uno, y a cuáles no y por qué. Léeselos a la persona. Si dice faltan_por_escribir, llama otra vez con numero_de_orden y " +
      "confirmado=false hasta que no falte ninguno. 2) Solo si la persona dijo que sí a esa vista previa: confirmado=true con numero_de_orden. Programa esos mismos textos y " +
      "salen en minutos; cada uno se ve en Ver seguimientos del chat. Los filtros son opcionales: sin ellos se entienden de la orden. Candados que nunca se saltan: el " +
      "horario del agente (ver_horario_del_agente_de_seguimientos; fuera de él sale en la próxima apertura), máximo un mensaje por clienta al día, no sale si la clienta escribió, si ya compró o si la " +
      "asesora le escribió hace menos de 1 hora, y no inventa precios. Manda solo texto, máximo 40 chats por orden. Para cambiar un texto, da la orden otra vez. Usa las " +
      "instrucciones del agente que estén activas en ese momento. Solo dueño o administrador.",
    inputSchema: {
      type: "object",
      properties: {
        orden: { type: "string", description: "La orden en palabras: a quién escribirle y qué decirle. Obligatoria para la vista previa." },
        confirmado: { type: "boolean", description: "false = vista previa, no envía nada. true solo después de leerle los textos a la persona y que diga que sí." },
        numero_de_orden: { type: "number", description: "El que devolvió la vista previa. Obligatorio con confirmado=true." },
        fecha: { type: "string", description: "Filtro opcional: el día en que llegó el lead (hoy, ayer o AAAA-MM-DD)." },
        fecha_hasta: { type: "string", description: "Filtro opcional: con fecha, hasta qué día (hoy, ayer o AAAA-MM-DD)." },
        etapa: { type: "string", description: "Filtro opcional: la etapa del CRM (Nuevo, Frío, Tibio o Caliente)." },
        asesora: { type: "string", description: "Filtro opcional: el nombre de la asesora que tiene el chat." },
        producto: { type: "string", description: "Filtro opcional: el producto que le interesa (combo, silla...)." },
        chats: { type: "array", items: { type: "string" }, description: "Filtro opcional: solo estos chats (id, número del chat o teléfono). Con esto los demás filtros no cuentan." },
        quitar_chats: { type: "array", items: { type: "string" }, description: "Con confirmado=true: los chat_id de la vista previa a los que la persona NO quiere escribirles." },
      },
      required: ["confirmado"],
      additionalProperties: false,
    },
    annotations: ESCRIBE,
  },
  {
    name: "ver_ordenes_del_agente_de_seguimientos",
    title: "Ver las órdenes del agente de seguimientos",
    description:
      "Las órdenes que se le dieron al agente de seguimientos y su resultado: quién la dio, cuándo, cuántos mensajes enviados, cuántas respondieron y cuántas quedaron " +
      "calientes (las respuestas se revisan cada 5 minutos). Con numero_de_orden trae el detalle de cada chat y lo que se mandó; sin él, las últimas.",
    inputSchema: {
      type: "object",
      properties: {
        numero_de_orden: { type: "number", description: "Una sola orden, con el detalle de cada chat." },
        cuantas: { type: "number", description: "Cuántas traer (de fábrica 10, máximo 50)." },
      },
      additionalProperties: false,
    },
    annotations: SOLO_LECTURA,
  },
  {
    name: "resultados_de_seguimientos",
    title: "Resultados de los seguimientos por paso y variante",
    description:
      "La prueba A/B del agente de seguimientos: por cada paso (15 min, 1 h, 3 d, 7 d) y cada variante (A y B, y las que ya se cambiaron), " +
      `cuántos se enviaron, el % que respondió en 24 h (y antes del siguiente seguimiento) y el % que terminó en venta (GANADO o venta pagada). Con menos de ${ENVIOS_MINIMOS_POR_VARIANTE} envíos ` +
      "por variante dice 'faltan datos'. Trae 5 chats que respondieron y 5 que no por variante, con lo que se les mandó y lo que contestaron. " +
      `Por defecto mira los últimos ${DIAS_POR_DEFECTO} días. Solo lectura.`,
    inputSchema: {
      type: "object",
      properties: { dias: { type: "number", description: `Cuántos días hacia atrás (1 a 120). Por defecto ${DIAS_POR_DEFECTO}.` } },
      additionalProperties: false,
    },
    annotations: SOLO_LECTURA,
  },
  {
    name: "ver_variantes_de_seguimientos",
    title: "Ver las variantes A y B de cada paso de los seguimientos",
    description:
      "La guía de cada paso de la escalera del agente de seguimientos (15 min, 1 h, 3 d, 7 d): la variante A y, si hay prueba, la B, con su id, y la versión actual. " +
      "El agente reparte mitad y mitad y la IA escribe cada mensaje leyendo el chat con la guía de su letra. Leer SIEMPRE antes de cambiar.",
    inputSchema: SIN_ARGUMENTOS,
    annotations: SOLO_LECTURA,
  },
  {
    name: "cambiar_variantes_de_seguimientos",
    title: "Cambiar las variantes de un paso de los seguimientos",
    description:
      "Cambia la prueba A/B de UN paso. accion: 'cambiar' (texto nuevo de la A o la B; si el paso no tiene B, la carga como retadora), " +
      "'declarar_ganadora' (la ganadora queda como A y el paso se queda sin B hasta cargar otra retadora) o 'quitar_b'. Cambiar un texto le da un id nuevo: " +
      "sus números empiezan de cero. Sin confirmado=true NO guarda: devuelve el antes y el después. Con confirmado=true y version_leida (la de " +
      "ver_variantes_de_seguimientos) guarda y queda activo al instante para el siguiente seguimiento. Se deshace con volver_variantes_de_seguimientos. Solo dueño o administrador.",
    inputSchema: {
      type: "object",
      properties: {
        paso: { type: "string", description: "El paso: \"15 min\", \"1 h\", \"3 d\" o \"7 d\"." },
        accion: { type: "string", enum: ["cambiar", "declarar_ganadora", "quitar_b"] },
        letra: { type: "string", enum: ["A", "B"], description: "Con 'cambiar': cuál se cambia. Con 'declarar_ganadora': cuál ganó." },
        texto: { type: "string", description: `Con 'cambiar': la guía nueva (qué toca decir en el paso y un ejemplo), máximo ${TEXTO_MAXIMO_DE_LA_VARIANTE} caracteres.` },
        version_leida: { type: "number", description: "La versión que devolvió ver_variantes_de_seguimientos." },
        confirmado: { type: "boolean", description: "true solo después de leerle el antes y el después y que diga que sí." },
        resumen: { type: "string", description: "Qué cambia, en una línea (queda en el historial)." },
      },
      required: ["paso", "accion"],
      additionalProperties: false,
    },
    annotations: ESCRIBE,
  },
  {
    name: "historial_de_variantes_de_seguimientos",
    title: "Historial de las variantes de los seguimientos",
    description: "Cada cambio de las variantes A/B: versión, fecha, quién y resumen. La versión 0 son las de fábrica. Para volver: volver_variantes_de_seguimientos.",
    inputSchema: SIN_ARGUMENTOS,
    annotations: SOLO_LECTURA,
  },
  {
    name: "volver_variantes_de_seguimientos",
    title: "Volver a una versión de las variantes de los seguimientos",
    description:
      "Deshace en un paso: sin version vuelve a la anterior; con version, a esa (0 = las de fábrica). Volver también queda en el historial como una versión nueva " +
      "y es activo al instante. Solo dueño o administrador.",
    inputSchema: { type: "object", properties: { version: { type: "number" } }, additionalProperties: false },
    annotations: ESCRIBE,
  },
] as const;

const NOMBRES = new Set<string>(HERRAMIENTAS_MCP_AGENTE_DE_SEGUIMIENTO.map((herramienta) => herramienta.name));

export function esHerramientaDelAgenteDeSeguimiento(nombre: string) {
  return NOMBRES.has(nombre);
}

/** Quien cambia: solo el dueño o un administrador del negocio de la clave. Devuelve su nombre. */
async function quienPuedeCambiar(contexto: Contexto): Promise<string> {
  const miembro = await prisma.workspaceMember.findFirst({
    where: { workspaceId: contexto.workspaceId, userId: contexto.userId, isActive: true },
    select: { role: true, user: { select: { role: true, name: true } }, workspace: { select: { ownerId: true } } },
  });
  const puede =
    !!miembro &&
    (miembro.user?.role === "ADMIN" || miembro.role === "OWNER" || miembro.role === "ADMIN" || miembro.workspace?.ownerId === contexto.userId);
  if (!miembro || !puede) {
    throw new Error("Solo el dueño o un administrador del negocio puede cambiar el agente de seguimientos. No se guardó nada.");
  }
  return miembro.user?.name?.trim() || "Dueño o administrador";
}

const numeroODefecto = (valor: unknown): number | null => (typeof valor === "number" && Number.isFinite(valor) ? valor : null);

function versionDelArgumento(args: Argumentos): number | null {
  if (args.version === undefined || args.version === null) return null;
  return typeof args.version === "number" ? args.version : Number.NaN;
}

/* ------------------------------------------------------------------------------------------------
   Instrucciones
------------------------------------------------------------------------------------------------ */

async function verInstrucciones(contexto: Contexto) {
  const guardado = await leerAjuste(contexto.workspaceId, AJUSTE_INSTRUCCIONES);
  return {
    version: guardado.version,
    actualizado_el: guardado.actualizadoEl,
    actualizado_por: guardado.actualizadoPor,
    instrucciones: guardado.valor || "(sin instrucciones)",
    ojo: [
      "El agente lee este texto antes de cada mensaje. Los candados (no inventar precios ni condiciones, el revisor, máximo un mensaje al día) van siempre y no se cambian desde aquí.",
      "Para cambiar: cambiar_instrucciones_del_agente_de_seguimientos con version_leida = la versión de arriba.",
    ],
  };
}

async function cambiarInstrucciones(args: Argumentos, contexto: Contexto) {
  const quien = await quienPuedeCambiar(contexto);
  if (typeof args.texto !== "string") throw new Error("Falta el texto (vacío para quitar las instrucciones).");
  const nuevo = limpiarInstrucciones(args.texto);
  const errores = erroresDeLasInstrucciones(nuevo);
  if (errores.length) throw new Error(`${errores.join(" ")} (máximo ${INSTRUCCIONES_MAXIMAS} caracteres). No se guardó nada.`);
  const actual = await leerAjuste(contexto.workspaceId, AJUSTE_INSTRUCCIONES);
  if (limpiarInstrucciones(actual.valor) === nuevo) throw new Error("Ese texto es igual al que ya está: no hay nada que cambiar.");

  const vista = { texto_actual: actual.valor || "(sin instrucciones)", texto_nuevo: nuevo || "(se quitan las instrucciones)" };
  const versionLeida = numeroODefecto(args.version_leida);
  if (args.confirmado !== true) {
    return {
      guardado: false,
      version_actual: actual.version,
      ...vista,
      ...(versionLeida !== null && versionLeida !== actual.version
        ? { version_distinta: `Leíste la versión ${versionLeida} y ahora es la ${actual.version}: vuelve a leer antes de confirmar.` }
        : {}),
      para_guardar: `Léele a la persona el texto actual y el nuevo. Si dice que sí, llama otra vez con confirmado=true y version_leida=${actual.version}.`,
    };
  }
  if (versionLeida === null) throw new Error("No se guardó: falta version_leida. Lee primero con ver_instrucciones_del_agente_de_seguimientos y pásala.");
  const resumen = typeof args.resumen === "string" && args.resumen.trim() ? args.resumen : "Cambio de las instrucciones";
  const guardado = await guardarAjuste({ workspaceId: contexto.workspaceId, definicion: AJUSTE_INSTRUCCIONES, versionLeida, valorNuevo: nuevo, quien, resumen });
  return {
    guardado: true,
    version: guardado.version,
    anterior: versionLeida,
    ...vista,
    activo: "Ya está activo: el siguiente mensaje del agente lo usa, y las órdenes nuevas también. Los ya enviados no cambian.",
    para_deshacer: "volver_instrucciones_del_agente_de_seguimientos sin version vuelve a la anterior.",
  };
}

async function historialDeInstrucciones(contexto: Contexto) {
  const [actual, cambios, numeros] = await Promise.all([
    leerAjuste(contexto.workspaceId, AJUSTE_INSTRUCCIONES).catch(() => null),
    leerHistorialDelAjuste(contexto.workspaceId, AJUSTE_INSTRUCCIONES),
    versionesDeInstrucciones(contexto.workspaceId).catch(() => []),
  ]);
  const numerosDe = new Map(numeros.map((n) => [n.version, n]));
  const conNumeros = (version: number) => {
    const n = numerosDe.get(version);
    return n
      ? { enviados: n.enviados, respondieron: n.respondieron, porcentaje_que_respondio: n.porcentajeQueRespondio, calientes: n.calientes, ventas: n.ventas }
      : { enviados: 0, respondieron: 0, porcentaje_que_respondio: 0, calientes: 0, ventas: 0 };
  };
  return {
    version_actual: actual?.version ?? null,
    cambios: cambios.map((c) => ({ version: c.version, anterior: c.anterior, fecha: c.fecha, quien: c.quien, resumen: c.resumen, ...conNumeros(c.version) })),
    version_0: { resumen: "Sin instrucciones", ...conNumeros(0) },
    nota: "La versión 0 es sin instrucciones. Los números son de los seguimientos enviados con cada versión. Para volver: volver_instrucciones_del_agente_de_seguimientos.",
  };
}

async function volverInstrucciones(args: Argumentos, contexto: Contexto) {
  const quien = await quienPuedeCambiar(contexto);
  const resultado = await volverAjuste({ workspaceId: contexto.workspaceId, definicion: AJUSTE_INSTRUCCIONES, version: versionDelArgumento(args), quien });
  return {
    guardado: true,
    volvio_a: resultado.a,
    version_nueva: resultado.guardado.version,
    instrucciones: resultado.guardado.valor || "(sin instrucciones)",
    activo: "Ya está activo: el siguiente mensaje del agente lo usa.",
  };
}

/* ------------------------------------------------------------------------------------------------
   Tiempos
------------------------------------------------------------------------------------------------ */

async function verTiempos(contexto: Contexto) {
  const guardado = await leerAjuste(contexto.workspaceId, AJUSTE_TIEMPOS);
  return {
    version: guardado.version,
    actualizado_el: guardado.actualizadoEl,
    actualizado_por: guardado.actualizadoPor,
    es_el_de_fabrica: guardado.version === 0,
    tiempos: textoDeLosTiempos(normalizarTiempos(guardado.valor)),
    detalle: detalleDeLosTiempos(guardado.valor),
    de_fabrica: textoDeLosTiempos(TIEMPOS_INICIALES),
    ojo: [
      "Los tiempos son de silencio de la clienta (desde su último mensaje). El agente escribe solo dentro de su horario (ver_horario_del_agente_de_seguimientos) y máximo un mensaje por clienta al día.",
      "Para cambiar: cambiar_tiempos_del_agente_de_seguimientos con version_leida = la versión de arriba.",
    ],
  };
}

function detalleDeLosTiempos(tiempos: TiemposPorEtapa) {
  const editables = separarTiempos(tiempos);
  return {
    primero_bienvenida: editables?.primeroBienvenida ?? null,
    primero_conversando: editables?.primeroConversando ?? null,
    despues: editables?.despues ?? [],
    perdido_dias: tiempos.perdidoDias,
  };
}

function tiempoDelArgumento(valor: unknown, nombre: string): Tiempo {
  const leido = leerTiemposCrudos({ etapas: { 1: [valor], 2: [valor], 3: [valor] }, perdidoDias: 1 });
  if (!leido) throw new Error(`${nombre} tiene que ser { valor: número entero, unidad: min, h o d }.`);
  return leido.etapas[1][0];
}

function tiemposNuevos(args: Argumentos, actual: TiemposPorEtapa): TiemposPorEtapa {
  const perdido = numeroODefecto(args.perdido_dias);
  if (args.tiempos !== undefined) throw new Error("Ya no hay una sola lista: usa primero_bienvenida, primero_conversando y/o despues.");
  if (args.primero_bienvenida === undefined && args.primero_conversando === undefined && args.despues === undefined && perdido === null) {
    throw new Error("No hay nada que cambiar: pasa primero_bienvenida, primero_conversando, despues o perdido_dias.");
  }
  const editables = separarTiempos(actual) ?? (separarTiempos(TIEMPOS_INICIALES) as TiemposEditables);
  const siguiente: TiemposEditables = { ...editables };
  if (args.primero_bienvenida !== undefined) siguiente.primeroBienvenida = tiempoDelArgumento(args.primero_bienvenida, "primero_bienvenida");
  if (args.primero_conversando !== undefined) siguiente.primeroConversando = tiempoDelArgumento(args.primero_conversando, "primero_conversando");
  if (args.despues !== undefined) {
    if (!Array.isArray(args.despues)) throw new Error("despues tiene que ser una lista de { valor: número entero, unidad: min, h o d }.");
    siguiente.despues = args.despues.map((t, i) => tiempoDelArgumento(t, `despues[${i}]`));
  }
  if (perdido !== null) siguiente.perdidoDias = perdido;
  const errores = erroresDeLosEditables(siguiente);
  if (errores.length) throw new Error(`${errores.join(" ")} No se guardó nada.`);
  return armarTiempos(siguiente);
}

async function cambiarTiempos(args: Argumentos, contexto: Contexto) {
  const quien = await quienPuedeCambiar(contexto);
  const actual = await leerAjuste(contexto.workspaceId, AJUSTE_TIEMPOS);
  const nuevos = tiemposNuevos(args, actual.valor);
  const errores = erroresDeLosTiempos(nuevos);
  if (errores.length) throw new Error(`${errores.join(" ")} No se guardó nada.`);
  if (mismosTiempos(actual.valor, nuevos)) throw new Error("Esos tiempos son iguales a los que ya están: no hay nada que cambiar.");

  const vista = {
    cambia: [
      args.primero_bienvenida !== undefined ? "Primer seguimiento (solo bienvenida)" : null,
      args.primero_conversando !== undefined ? "Primer seguimiento (conversando)" : null,
      args.despues !== undefined ? "Después" : null,
      numeroODefecto(args.perdido_dias) !== null ? "Perdido" : null,
    ].filter(Boolean),
    tiempos_actuales: textoDeLosTiempos(normalizarTiempos(actual.valor)),
    tiempos_nuevos: textoDeLosTiempos(nuevos),
  };
  const versionLeida = numeroODefecto(args.version_leida);
  if (args.confirmado !== true) {
    return {
      guardado: false,
      version_actual: actual.version,
      ...vista,
      ...(versionLeida !== null && versionLeida !== actual.version
        ? { version_distinta: `Leíste la versión ${versionLeida} y ahora es la ${actual.version}: vuelve a leer antes de confirmar.` }
        : {}),
      para_guardar: `Léele a la persona los tiempos actuales y los nuevos. Si dice que sí, llama otra vez con confirmado=true y version_leida=${actual.version}.`,
    };
  }
  if (versionLeida === null) throw new Error("No se guardó: falta version_leida. Lee primero con ver_tiempos_del_agente_de_seguimientos y pásala.");
  const resumen = typeof args.resumen === "string" && args.resumen.trim() ? args.resumen : "Cambio de los tiempos";
  const guardado = await guardarAjuste({ workspaceId: contexto.workspaceId, definicion: AJUSTE_TIEMPOS, versionLeida, valorNuevo: nuevos, quien, resumen });
  return {
    guardado: true,
    version: guardado.version,
    anterior: versionLeida,
    ...vista,
    activo: "Ya está activo: la siguiente vuelta del agente usa los tiempos nuevos.",
    para_deshacer: "volver_tiempos_del_agente_de_seguimientos sin version vuelve a la anterior.",
  };
}

async function historialDeTiempos(contexto: Contexto) {
  const [actual, cambios] = await Promise.all([
    leerAjuste(contexto.workspaceId, AJUSTE_TIEMPOS).catch(() => null),
    leerHistorialDelAjuste(contexto.workspaceId, AJUSTE_TIEMPOS),
  ]);
  return {
    version_actual: actual?.version ?? null,
    cambios: cambios.map((c) => ({ version: c.version, anterior: c.anterior, fecha: c.fecha, quien: c.quien, resumen: c.resumen })),
    nota: "La versión 0 son los tiempos de fábrica. Para volver: volver_tiempos_del_agente_de_seguimientos.",
  };
}

async function volverTiempos(args: Argumentos, contexto: Contexto) {
  const quien = await quienPuedeCambiar(contexto);
  const resultado = await volverAjuste({ workspaceId: contexto.workspaceId, definicion: AJUSTE_TIEMPOS, version: versionDelArgumento(args), quien });
  return {
    guardado: true,
    volvio_a: resultado.a,
    version_nueva: resultado.guardado.version,
    tiempos: textoDeLosTiempos(normalizarTiempos(resultado.guardado.valor)),
    activo: "Ya está activo: la siguiente vuelta del agente usa estos tiempos.",
  };
}

/* ------------------------------------------------------------------------------------------------
   Horario (20-dic-2026)
------------------------------------------------------------------------------------------------ */

function detalleDelHorario(horario: HorarioDelAgente) {
  const normal = normalizarHorario(horario);
  return {
    texto: textoDelHorario(normal),
    dias: diasDeLaSemana(normal),
    desde_hora: normal.desdeHora,
    hasta_hora: normal.hastaHora,
    desde: textoDeLaHora(normal.desdeHora),
    hasta: textoDeLaHora(normal.hastaHora),
  };
}

/** El anti-bloqueo general también puede tener horario (para todo lo automático): si está prendido y es más corto, gana ese. */
async function avisoDelAntiBloqueo(workspaceId: string, horario: HorarioDelAgente): Promise<string | null> {
  const config = await leerConfigAntiBloqueo(workspaceId).catch(() => null);
  if (!config?.horario.activo) return null;
  const { desdeHora, hastaHora } = config.horario;
  if (horario.desdeHora >= desdeHora && horario.hastaHora <= hastaHora) return null;
  // Desde el issue 60 el horario del anti-bloqueo NO frena al agente de seguimientos (sinHorario en ejecutar.ts y follows.ts).
  return (
    `El anti-bloqueo general tiene su propio horario (${textoDeLaHora(desdeHora)} a ${textoDeLaHora(hastaHora)}) para lo demás automático, ` +
    "pero NO frena al agente de seguimientos: el agente solo mira su propio horario."
  );
}

async function verHorario(contexto: Contexto) {
  const guardado = await leerAjuste(contexto.workspaceId, AJUSTE_HORARIO);
  const aviso = await avisoDelAntiBloqueo(contexto.workspaceId, guardado.valor);
  return {
    version: guardado.version,
    actualizado_el: guardado.actualizadoEl,
    actualizado_por: guardado.actualizadoPor,
    es_el_de_fabrica: guardado.version === 0,
    horario: detalleDelHorario(guardado.valor),
    de_fabrica: textoDelHorario(HORARIO_DE_FABRICA),
    ojo: [
      "Si se limita, fuera de este horario no salen los seguimientos de días ni las órdenes: lo que se vence afuera sale al inicio del siguiente día permitido.",
      "Los seguimientos de menos de un día (15 minutos, 1 hora) NO miran este horario: salen a su minuto a cualquier hora y cualquier día. Este horario solo limita los de días (que salen a la misma hora en que escribió la clienta) y las órdenes.",
      "Los números de prueba del negocio reciben a cualquier hora.",
      ...(aviso ? [aviso] : []),
      "Para cambiar: cambiar_horario_del_agente_de_seguimientos con version_leida = la versión de arriba.",
    ],
  };
}

function diasDelArgumento(valor: unknown, nombre: string): number[] {
  if (!Array.isArray(valor)) throw new Error(`${nombre} tiene que ser una lista de días (lunes, martes, ... domingo). No se guardó nada.`);
  if (valor.length === 1 && typeof valor[0] === "string" && /^todos?( los d[ií]as)?$/iu.test(valor[0].trim())) return [0, 1, 2, 3, 4, 5, 6];
  return valor.map((dia) => {
    const numero = numeroDelDia(dia);
    if (numero === null) throw new Error(`No entiendo el día "${String(dia)}" en ${nombre}: usa lunes, martes, miércoles, jueves, viernes, sábado o domingo. No se guardó nada.`);
    return numero;
  });
}

function horaDelArgumento(valor: unknown, nombre: string): number | null {
  if (valor === undefined || valor === null) return null;
  if (typeof valor !== "number" || !Number.isInteger(valor)) throw new Error(`${nombre} tiene que ser una hora entera en formato 24 h (9 = 9 a. m., 18 = 6 p. m.). No se guardó nada.`);
  return valor;
}

function horarioNuevo(args: Argumentos, actual: HorarioDelAgente): HorarioDelAgente {
  const desde = horaDelArgumento(args.desde_hora, "desde_hora");
  const hasta = horaDelArgumento(args.hasta_hora, "hasta_hora");
  if (args.dias === undefined && args.agregar_dias === undefined && args.quitar_dias === undefined && desde === null && hasta === null) {
    throw new Error("No hay nada que cambiar: pasa dias, agregar_dias, quitar_dias, desde_hora o hasta_hora.");
  }
  if (args.dias !== undefined && (args.agregar_dias !== undefined || args.quitar_dias !== undefined)) {
    throw new Error("Usa dias (la lista completa) o agregar_dias / quitar_dias, no las dos cosas. No se guardó nada.");
  }
  let dias = [...actual.dias];
  if (args.dias !== undefined) dias = diasDelArgumento(args.dias, "dias");
  if (args.agregar_dias !== undefined) dias = [...dias, ...diasDelArgumento(args.agregar_dias, "agregar_dias")];
  if (args.quitar_dias !== undefined) {
    const quitar = diasDelArgumento(args.quitar_dias, "quitar_dias");
    dias = dias.filter((dia) => !quitar.includes(dia));
  }
  const nuevo: HorarioDelAgente = { dias: ordenarDias(dias), desdeHora: desde ?? actual.desdeHora, hastaHora: hasta ?? actual.hastaHora };
  const errores = erroresDelHorario(nuevo);
  if (errores.length) throw new Error(`${errores.join(" ")} No se guardó nada.`);
  return nuevo;
}

async function cambiarHorario(args: Argumentos, contexto: Contexto) {
  const quien = await quienPuedeCambiar(contexto);
  const actual = await leerAjuste(contexto.workspaceId, AJUSTE_HORARIO);
  const nuevo = horarioNuevo(args, actual.valor);
  if (mismoHorario(actual.valor, nuevo)) throw new Error("Ese horario es igual al que ya está: no hay nada que cambiar.");
  const aviso = await avisoDelAntiBloqueo(contexto.workspaceId, nuevo);
  const vista = {
    antes: detalleDelHorario(actual.valor),
    despues: detalleDelHorario(nuevo),
    ...(aviso ? { ojo: aviso } : {}),
  };
  const versionLeida = numeroODefecto(args.version_leida);
  if (args.confirmado !== true) {
    return {
      guardado: false,
      version_actual: actual.version,
      ...vista,
      ...(versionLeida !== null && versionLeida !== actual.version
        ? { version_distinta: `Leíste la versión ${versionLeida} y ahora es la ${actual.version}: vuelve a leer antes de confirmar.` }
        : {}),
      para_guardar: `Léele a la persona el horario de antes y el de después. Si dice que sí, llama otra vez con los mismos días y horas, confirmado=true y version_leida=${actual.version}.`,
    };
  }
  if (versionLeida === null) throw new Error("No se guardó: falta version_leida. Lee primero con ver_horario_del_agente_de_seguimientos y pásala.");
  const resumen = typeof args.resumen === "string" && args.resumen.trim() ? args.resumen : `Horario: ${textoDelHorario(nuevo)}`;
  const guardado = await guardarAjuste({ workspaceId: contexto.workspaceId, definicion: AJUSTE_HORARIO, versionLeida, valorNuevo: nuevo, quien, resumen });
  return {
    guardado: true,
    version: guardado.version,
    anterior: versionLeida,
    ...vista,
    activo:
      "Ya está activo: desde el minuto siguiente el agente escribe solo en este horario, también las órdenes nuevas. Un mensaje de una orden que ya estaba " +
      "programado para más tarde no se adelanta, pero si su hora cae fuera del horario nuevo, espera a la próxima apertura.",
    para_deshacer: "volver_horario_del_agente_de_seguimientos sin version vuelve al anterior.",
  };
}

async function historialDelHorario(contexto: Contexto) {
  const [actual, cambios] = await Promise.all([
    leerAjuste(contexto.workspaceId, AJUSTE_HORARIO).catch(() => null),
    leerHistorialDelAjuste(contexto.workspaceId, AJUSTE_HORARIO),
  ]);
  return {
    version_actual: actual?.version ?? null,
    horario_actual: actual ? textoDelHorario(normalizarHorario(actual.valor)) : null,
    cambios: cambios.map((c) => ({
      version: c.version,
      anterior: c.anterior,
      fecha: c.fecha,
      quien: c.quien,
      resumen: c.resumen,
      horario_que_habia_antes: textoDelHorario(normalizarHorario(c.valorAnterior)),
    })),
    nota: "La versión 0 es el de fábrica. Para volver: volver_horario_del_agente_de_seguimientos.",
  };
}

async function volverHorario(args: Argumentos, contexto: Contexto) {
  const quien = await quienPuedeCambiar(contexto);
  const resultado = await volverAjuste({ workspaceId: contexto.workspaceId, definicion: AJUSTE_HORARIO, version: versionDelArgumento(args), quien });
  return {
    guardado: true,
    volvio_a: resultado.a,
    version_nueva: resultado.guardado.version,
    horario: detalleDelHorario(resultado.guardado.valor),
    activo: "Ya está activo: desde el minuto siguiente el agente escribe solo en este horario.",
  };
}

/* ------------------------------------------------------------------------------------------------
   Flujos (#45)
------------------------------------------------------------------------------------------------ */

async function verFlujos(contexto: Contexto) {
  const [guardado, disponibles] = await Promise.all([
    leerAjuste(contexto.workspaceId, AJUSTE_FLUJOS),
    leerFlujosDelCrm(contexto.workspaceId).catch(() => []),
  ]);
  const existen = (nombre: string) => disponibles.some((d) => normalizarNombre(d.nombre) === normalizarNombre(nombre));
  const porEtapa = (etapa: 1 | 2 | 3) => guardado.valor[etapa].map((f) => ({ nombre: f.nombre, existe_en_el_crm: f.id ? disponibles.some((d) => d.id === f.id) : existen(f.nombre) }));
  return {
    version: guardado.version,
    actualizado_el: guardado.actualizadoEl,
    actualizado_por: guardado.actualizadoPor,
    es_el_de_fabrica: guardado.version === 0,
    etapa_1_solo_bienvenida: porEtapa(1),
    etapa_2_conversó_y_se_calló: porEtapa(2),
    etapa_3_cotizacion_enfriada: porEtapa(3),
    flujos_que_existen: disponibles.map((d) => d.nombre).sort((a, b) => a.localeCompare(b, "es")),
    ojo: [
      "En cada toque el agente decide, leyendo el chat, si manda uno de los flujos de ese caso o un texto. Nunca repite el mismo flujo en el mismo chat y, si no encaja con el producto del chat, manda texto.",
      "Cuenta como el mensaje del día de la clienta. Para cambiar: cambiar_flujos_del_agente_de_seguimientos con version_leida = la versión de arriba.",
    ],
  };
}

function flujosNuevos(args: Argumentos, actual: FlujosPorEtapa, disponibles: readonly { id: string; nombre: string }[]): FlujosPorEtapa {
  const claves = [
    ["etapa_1", 1],
    ["etapa_2", 2],
    ["etapa_3", 3],
  ] as const;
  if (claves.every(([clave]) => args[clave] === undefined)) throw new Error("No hay nada que cambiar: pasa etapa_1, etapa_2 y/o etapa_3.");
  const siguiente: FlujosPorEtapa = { 1: [...actual[1]], 2: [...actual[2]], 3: [...actual[3]] };
  for (const [clave, etapa] of claves) {
    const lista = args[clave];
    if (lista === undefined) continue;
    if (!Array.isArray(lista) || lista.some((nombre) => typeof nombre !== "string" || !nombre.trim())) {
      throw new Error(`${clave} tiene que ser una lista de nombres de flujos.`);
    }
    siguiente[etapa] = (lista as string[]).map((nombre) => {
      const real = disponibles.find((d) => normalizarNombre(d.nombre) === normalizarNombre(nombre));
      if (!real) throw new Error(`No existe un flujo llamado "${nombre}" en el menú Flujos. No se guardó nada.`);
      return { nombre: real.nombre, id: real.id };
    });
  }
  return normalizarFlujos(siguiente);
}

async function cambiarFlujos(args: Argumentos, contexto: Contexto) {
  const quien = await quienPuedeCambiar(contexto);
  const [actual, disponibles] = await Promise.all([leerAjuste(contexto.workspaceId, AJUSTE_FLUJOS), leerFlujosDelCrm(contexto.workspaceId)]);
  const nuevos = flujosNuevos(args, actual.valor, disponibles);
  const errores = erroresDeLosFlujos(nuevos);
  if (errores.length) throw new Error(`${errores.join(" ")} No se guardó nada.`);
  if (mismosFlujos(actual.valor, nuevos)) throw new Error("Esos flujos son iguales a los que ya están: no hay nada que cambiar.");

  const vista = { flujos_actuales: textoDeLosFlujos(actual.valor), flujos_nuevos: textoDeLosFlujos(nuevos) };
  const versionLeida = numeroODefecto(args.version_leida);
  if (args.confirmado !== true) {
    return {
      guardado: false,
      version_actual: actual.version,
      ...vista,
      ...(versionLeida !== null && versionLeida !== actual.version
        ? { version_distinta: `Leíste la versión ${versionLeida} y ahora es la ${actual.version}: vuelve a leer antes de confirmar.` }
        : {}),
      para_guardar: `Léele a la persona los flujos actuales y los nuevos. Si dice que sí, llama otra vez con confirmado=true y version_leida=${actual.version}.`,
    };
  }
  if (versionLeida === null) throw new Error("No se guardó: falta version_leida. Lee primero con ver_flujos_del_agente_de_seguimientos y pásala.");
  const resumen = typeof args.resumen === "string" && args.resumen.trim() ? args.resumen : "Cambio de los flujos";
  const guardado = await guardarAjuste({ workspaceId: contexto.workspaceId, definicion: AJUSTE_FLUJOS, versionLeida, valorNuevo: nuevos, quien, resumen });
  return {
    guardado: true,
    version: guardado.version,
    anterior: versionLeida,
    ...vista,
    activo: "Ya está activo: el siguiente mensaje del agente usa los flujos nuevos.",
    para_deshacer: "volver_flujos_del_agente_de_seguimientos sin version vuelve a la anterior.",
  };
}

async function historialDeFlujos(contexto: Contexto) {
  const [actual, cambios] = await Promise.all([
    leerAjuste(contexto.workspaceId, AJUSTE_FLUJOS).catch(() => null),
    leerHistorialDelAjuste(contexto.workspaceId, AJUSTE_FLUJOS),
  ]);
  return {
    version_actual: actual?.version ?? null,
    cambios: cambios.map((c) => ({ version: c.version, anterior: c.anterior, fecha: c.fecha, quien: c.quien, resumen: c.resumen })),
    nota: "La versión 0 son los flujos de fábrica. Para volver: volver_flujos_del_agente_de_seguimientos.",
  };
}

async function volverFlujos(args: Argumentos, contexto: Contexto) {
  const quien = await quienPuedeCambiar(contexto);
  const resultado = await volverAjuste({ workspaceId: contexto.workspaceId, definicion: AJUSTE_FLUJOS, version: versionDelArgumento(args), quien });
  return {
    guardado: true,
    volvio_a: resultado.a,
    version_nueva: resultado.guardado.version,
    flujos: textoDeLosFlujos(resultado.guardado.valor),
    activo: "Ya está activo: el siguiente mensaje del agente usa estos flujos.",
  };
}

/* ------------------------------------------------------------------------------------------------
   Órdenes (18-dic-2026)
------------------------------------------------------------------------------------------------ */

const horaDeColombia = (fecha: Date | null) => (fecha ? fecha.toLocaleString("es-CO", { timeZone: "America/Bogota", dateStyle: "medium", timeStyle: "short" }) : null);

function listaDeTextos(valor: unknown, nombre: string): string[] {
  if (valor === undefined || valor === null) return [];
  if (!Array.isArray(valor) || valor.some((v) => typeof v !== "string" && typeof v !== "number")) throw new Error(`${nombre} tiene que ser una lista.`);
  return valor.map((v) => String(v).trim()).filter(Boolean);
}

function filtrosDelArgumento(args: Argumentos): Partial<FiltrosDeLaOrden> {
  const hoy = hoyEnBogota();
  const textoLibre = (valor: unknown) => (typeof valor === "string" && valor.trim() ? valor.trim() : undefined);
  const fecha = (valor: unknown, nombre: string) => {
    if (valor === undefined || valor === null || valor === "") return undefined;
    const leida = fechaDeLaOrden(valor, hoy);
    if (!leida) throw new Error(`${nombre} tiene que ser hoy, ayer o AAAA-MM-DD.`);
    return leida;
  };
  const etapa = textoLibre(args.etapa) ? etapaDelCrm(args.etapa) : undefined;
  if (etapa === null) throw new Error("La etapa tiene que ser Nuevo, Frío, Tibio o Caliente.");
  return {
    desde: fecha(args.fecha, "fecha"),
    hasta: fecha(args.fecha_hasta, "fecha_hasta"),
    etapa,
    asesora: textoLibre(args.asesora),
    producto: textoLibre(args.producto),
    chats: listaDeTextos(args.chats, "chats"),
  };
}

function textoDeLaVistaPrevia(v: VistaPreviaDeLaOrden) {
  return {
    enviado: false,
    vista_previa: "Todavía no se ha mandado ni programado nada.",
    numero_de_orden: v.numero,
    orden: v.orden,
    entendi: v.entendi,
    les_escribiria_a: v.seEscribe.length,
    mensajes: v.seEscribe.map((m) => ({ chat_id: m.conversationId, cliente: m.cliente, texto: m.texto })),
    no_les_escribe: v.noSeEscribe.map((m) => ({ cliente: m.cliente, motivo: m.motivo })),
    ...(v.fueraDelTope ? { no_cupieron: `${v.fueraDelTope} chats más cumplen la orden; el máximo es 40 por orden. Da otra orden después de esta.` } : {}),
    ...(v.agentePrendido ? {} : { ojo: "El agente de seguimientos está APAGADO: así no se puede confirmar." }),
    ...(v.faltanPorRedactar
      ? { faltan_por_escribir: v.faltanPorRedactar, sigue: `Llama otra vez con numero_de_orden=${v.numero} y confirmado=false para terminar la vista previa.` }
      : {
          para_mandar: v.seEscribe.length
            ? `Léele a la persona a quién y el texto exacto de cada uno. Si dice que sí, llama otra vez con numero_de_orden=${v.numero} y confirmado=true. La vista previa vale 2 horas.`
            : "No hay a quién escribirle con esta orden.",
        }),
  };
}

async function ordenar(args: Argumentos, contexto: Contexto) {
  const quien = await quienPuedeCambiar(contexto);
  const { workspaceId, userId } = contexto;
  const numero = numeroODefecto(args.numero_de_orden);
  if (args.confirmado === true) {
    if (numero === null) throw new Error("No se mandó nada: falta numero_de_orden. Primero pide la vista previa con confirmado=false y léesela a la persona.");
    const orden = await confirmarOrden({ workspaceId, numero, quitar: listaDeTextos(args.quitar_chats, "quitar_chats") });
    return {
      programado: true,
      numero_de_orden: orden.numero,
      programados: orden.programados.length,
      mensajes: orden.programados.map((m) => ({ chat_id: m.conversationId, cliente: m.cliente, texto: m.texto, sale: horaDeColombia(m.sale) })),
      ...(orden.noProgramados.length ? { no_se_programaron: orden.noProgramados } : {}),
      ojo: "Justo antes de salir se vuelven a mirar los candados: si la clienta escribe antes, su mensaje se cancela. Cada uno se ve y se cancela en Ver seguimientos del chat.",
      resultado: `Para ver cómo va: ver_ordenes_del_agente_de_seguimientos con numero_de_orden=${orden.numero}.`,
    };
  }
  if (numero !== null) return textoDeLaVistaPrevia(await terminarVistaPrevia({ workspaceId, numero }));
  if (typeof args.orden !== "string" || !args.orden.trim()) throw new Error("Falta la orden: a quién escribirle y qué decirle.");
  return textoDeLaVistaPrevia(await prepararOrden({ workspaceId, userId, quien, orden: args.orden, filtros: filtrosDelArgumento(args) }));
}

async function verOrdenes(args: Argumentos, contexto: Contexto) {
  const numero = numeroODefecto(args.numero_de_orden);
  const ordenes = await leerOrdenes(contexto.workspaceId, { numero, cuantas: numeroODefecto(args.cuantas) ?? 10 });
  if (numero !== null && ordenes.length === 0) throw new Error(`No hay una orden ${numero} confirmada.`);
  return {
    ordenes: ordenes.map((o) => ({
      numero_de_orden: o.numero,
      orden: o.orden,
      a_quien: o.entendi,
      quien_la_dio: o.quien,
      cuando: horaDeColombia(o.confirmadaEn),
      ...o.numeros,
      ...(numero === null
        ? {}
        : {
            mensajes: o.mensajes.map((m) => ({
              chat_id: m.conversationId,
              cliente: m.cliente,
              texto: m.texto,
              estado: NOMBRE_DEL_ESTADO[m.estado],
              hora: horaDeColombia(m.hora),
              ...(m.motivo ? { motivo: m.motivo } : {}),
              respondio: m.respondio,
              caliente: m.caliente,
            })),
            no_se_les_escribio: o.noSeEscribio,
          }),
    })),
    nota: ordenes.length ? "Las respuestas se revisan cada 5 minutos." : "Todavía no se ha confirmado ninguna orden.",
  };
}

/* ------------------------------------------------------------------------------------------------
   Prueba A/B por paso (22-dic-2026)
------------------------------------------------------------------------------------------------ */

function variantesParaLeer(valor: VariantesPorPaso) {
  return Object.keys(valor.pasos)
    .sort((a, b) => ordenDelPaso(a) - ordenDelPaso(b))
    .map((paso) => ({
      paso,
      a: { id: valor.pasos[paso].a.id, texto: valor.pasos[paso].a.texto, desde: valor.pasos[paso].a.desde },
      b: valor.pasos[paso].b ? { id: valor.pasos[paso].b?.id, texto: valor.pasos[paso].b?.texto, desde: valor.pasos[paso].b?.desde } : null,
    }));
}

async function resultadosDeSeguimientos(args: Argumentos, contexto: Contexto) {
  if (!(await puedeVerElSupervisor(contexto))) {
    throw new Error("Esta clave no tiene permiso para ver los resultados: es solo del dueño, los administradores y la supervisora.");
  }
  const pedido = numeroODefecto(args.dias);
  const dias = pedido === null ? DIAS_POR_DEFECTO : Math.min(120, Math.max(1, Math.round(pedido)));
  const { resultados, ejemplos, cortado } = await leerResultadosConEjemplos(contexto.workspaceId, dias);
  return {
    dias,
    pasos: resultados.map((r) => ({
      paso: r.paso,
      se_puede_comparar: r.sePuedeComparar,
      va_ganando: r.vaGanando,
      variantes: r.variantes.map((v) => ({
        letra: v.letra,
        variante_id: v.varianteId,
        activa: v.activa,
        texto: v.texto,
        envios: v.envios,
        respondieron_en_24h: v.respondieron,
        porcentaje_de_respuesta: v.porcentajeDeRespuesta,
        ventas: v.ventas,
        porcentaje_de_venta: v.porcentajeDeVenta,
        esperando_sus_24h: v.esperando,
        resumen: textoDeLosNumeros(v),
        ejemplos: ejemplos[`${r.paso}|${v.varianteId}`] ?? { respondieron: [], noRespondieron: [] },
      })),
    })),
    como_se_cuenta:
      `Cada seguimiento que mandó el agente de seguimientos con su paso y su variante. Respondió = la clienta escribió en las 24 h siguientes y antes del siguiente seguimiento. ` +
      `Venta = GANADO o venta pagada después del seguimiento. Los enviados hace menos de 24 h sin respuesta todavía no cuentan. Con menos de ${ENVIOS_MINIMOS_POR_VARIANTE} envíos por variante no se da el %.`,
    ...(cortado ? { advertencia: "Se leyeron 20.000 filas como máximo: pide menos días." } : {}),
    para_cambiar: "ver_variantes_de_seguimientos y después cambiar_variantes_de_seguimientos (declarar_ganadora o cambiar la B para cargar una retadora).",
  };
}

async function verVariantes(contexto: Contexto) {
  const guardado = await leerAjuste(contexto.workspaceId, AJUSTE_VARIANTES);
  return {
    version: guardado.version,
    actualizado_el: guardado.actualizadoEl,
    actualizado_por: guardado.actualizadoPor,
    es_el_de_fabrica: guardado.version === 0,
    pasos: variantesParaLeer(guardado.valor),
    ojo: [
      "El agente reparte mitad y mitad entre A y B (siempre la misma letra para el mismo chat). Sin B, todo el paso sale con la A.",
      "La guía cuenta como texto aprobado por el dueño: si habla del pago (50 %) o de la contraentrega, ese tema puede salir en ese paso (la contraentrega, solo en el Combo).",
      "Para cambiar: cambiar_variantes_de_seguimientos con version_leida = la versión de arriba.",
    ],
  };
}

function cambioDelArgumento(args: Argumentos): CambioDeVariantes {
  const paso = typeof args.paso === "string" ? args.paso.trim() : "";
  if (!paso) throw new Error("Falta el paso (\"15 min\", \"1 h\", \"3 d\" o \"7 d\").");
  const letra = args.letra === "A" || args.letra === "B" ? (args.letra as Letra) : null;
  if (args.accion === "cambiar") {
    if (!letra) throw new Error("Con 'cambiar' falta la letra (A o B).");
    if (typeof args.texto !== "string") throw new Error("Con 'cambiar' falta el texto.");
    if (args.texto.length > TEXTO_MAXIMO_DE_LA_VARIANTE) throw new Error(`El texto pasa de ${TEXTO_MAXIMO_DE_LA_VARIANTE} caracteres. No se guardó nada.`);
    return { accion: "cambiar", paso, letra, texto: args.texto };
  }
  if (args.accion === "declarar_ganadora") {
    if (!letra) throw new Error("Con 'declarar_ganadora' falta cuál ganó (A o B).");
    return { accion: "declarar_ganadora", paso, letra };
  }
  if (args.accion === "quitar_b") return { accion: "quitar_b", paso };
  throw new Error("La acción es 'cambiar', 'declarar_ganadora' o 'quitar_b'.");
}

async function cambiarVariantes(args: Argumentos, contexto: Contexto) {
  const quien = await quienPuedeCambiar(contexto);
  const cambio = cambioDelArgumento(args);
  const actual = await leerAjuste(contexto.workspaceId, AJUSTE_VARIANTES);
  const nuevo = aplicarCambio(actual.valor, cambio, new Date());
  const antes = variantesParaLeer(actual.valor).find((p) => p.paso === cambio.paso) ?? null;
  const despues = variantesParaLeer(nuevo).find((p) => p.paso === cambio.paso) ?? null;
  const versionLeida = numeroODefecto(args.version_leida);
  if (args.confirmado !== true) {
    return {
      guardado: false,
      version_actual: actual.version,
      paso: cambio.paso,
      antes,
      despues,
      ...(versionLeida !== null && versionLeida !== actual.version
        ? { version_distinta: `Leíste la versión ${versionLeida} y ahora es la ${actual.version}: vuelve a leer antes de confirmar.` }
        : {}),
      para_guardar: `Léele a la persona el antes y el después. Si dice que sí, llama otra vez igual con confirmado=true y version_leida=${actual.version}.`,
    };
  }
  if (versionLeida === null) throw new Error("No se guardó: falta version_leida. Lee primero con ver_variantes_de_seguimientos y pásala.");
  const resumenPorDefecto =
    cambio.accion === "cambiar"
      ? `${cambio.paso}: variante ${cambio.letra} nueva`
      : cambio.accion === "declarar_ganadora"
        ? `${cambio.paso}: ganó la ${cambio.letra}`
        : `${cambio.paso}: sin B`;
  const resumen = typeof args.resumen === "string" && args.resumen.trim() ? args.resumen : resumenPorDefecto;
  const guardado = await guardarAjuste({ workspaceId: contexto.workspaceId, definicion: AJUSTE_VARIANTES, versionLeida, valorNuevo: nuevo, quien, resumen });
  return {
    guardado: true,
    version: guardado.version,
    anterior: versionLeida,
    paso: cambio.paso,
    antes,
    despues,
    activo: "Ya está activo: el siguiente seguimiento de ese paso lo usa. Los ya enviados no cambian; una variante con texto nuevo empieza sus números de cero.",
    para_deshacer: "volver_variantes_de_seguimientos sin version vuelve a la anterior.",
  };
}

async function historialDeVariantes(contexto: Contexto) {
  const [actual, cambios] = await Promise.all([
    leerAjuste(contexto.workspaceId, AJUSTE_VARIANTES).catch(() => null),
    leerHistorialDelAjuste(contexto.workspaceId, AJUSTE_VARIANTES),
  ]);
  return {
    version_actual: actual?.version ?? null,
    cambios: cambios.map((c) => ({ version: c.version, anterior: c.anterior, fecha: c.fecha, quien: c.quien, resumen: c.resumen })),
    nota: "La versión 0 son las variantes de fábrica. Para volver: volver_variantes_de_seguimientos.",
  };
}

async function volverVariantes(args: Argumentos, contexto: Contexto) {
  const quien = await quienPuedeCambiar(contexto);
  const resultado = await volverAjuste({ workspaceId: contexto.workspaceId, definicion: AJUSTE_VARIANTES, version: versionDelArgumento(args), quien });
  return {
    guardado: true,
    volvio_a: resultado.a,
    version_nueva: resultado.guardado.version,
    pasos: variantesParaLeer(resultado.guardado.valor),
    activo: "Ya está activo: el siguiente seguimiento lo usa.",
  };
}

export async function ejecutarHerramientaMcpAgenteDeSeguimiento(nombre: string, args: Argumentos, contexto: Contexto) {
  switch (nombre) {
    case "ver_instrucciones_del_agente_de_seguimientos":
      return verInstrucciones(contexto);
    case "cambiar_instrucciones_del_agente_de_seguimientos":
      return cambiarInstrucciones(args, contexto);
    case "historial_de_instrucciones_del_agente_de_seguimientos":
      return historialDeInstrucciones(contexto);
    case "volver_instrucciones_del_agente_de_seguimientos":
      return volverInstrucciones(args, contexto);
    case "ver_tiempos_del_agente_de_seguimientos":
      return verTiempos(contexto);
    case "cambiar_tiempos_del_agente_de_seguimientos":
      return cambiarTiempos(args, contexto);
    case "historial_de_tiempos_del_agente_de_seguimientos":
      return historialDeTiempos(contexto);
    case "volver_tiempos_del_agente_de_seguimientos":
      return volverTiempos(args, contexto);
    case "ver_horario_del_agente_de_seguimientos":
      return verHorario(contexto);
    case "cambiar_horario_del_agente_de_seguimientos":
      return cambiarHorario(args, contexto);
    case "historial_del_horario_del_agente_de_seguimientos":
      return historialDelHorario(contexto);
    case "volver_horario_del_agente_de_seguimientos":
      return volverHorario(args, contexto);
    case "ver_flujos_del_agente_de_seguimientos":
      return verFlujos(contexto);
    case "cambiar_flujos_del_agente_de_seguimientos":
      return cambiarFlujos(args, contexto);
    case "historial_de_flujos_del_agente_de_seguimientos":
      return historialDeFlujos(contexto);
    case "volver_flujos_del_agente_de_seguimientos":
      return volverFlujos(args, contexto);
    case "ordenar_al_agente_de_seguimientos":
      return ordenar(args, contexto);
    case "ver_ordenes_del_agente_de_seguimientos":
      return verOrdenes(args, contexto);
    case "resultados_de_seguimientos":
      return resultadosDeSeguimientos(args, contexto);
    case "ver_variantes_de_seguimientos":
      return verVariantes(contexto);
    case "cambiar_variantes_de_seguimientos":
      return cambiarVariantes(args, contexto);
    case "historial_de_variantes_de_seguimientos":
      return historialDeVariantes(contexto);
    case "volver_variantes_de_seguimientos":
      return volverVariantes(args, contexto);
    default:
      throw new Error(`No existe la herramienta "${nombre}".`);
  }
}

// Para las pruebas: lo de fábrica de las instrucciones.
export { INSTRUCCIONES_DE_FABRICA };

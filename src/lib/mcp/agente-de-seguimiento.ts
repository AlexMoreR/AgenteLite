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
import { leerFlujosDelCrm } from "@/features/agente-de-seguimiento/servicios/flujos";
import {
  AJUSTE_FLUJOS,
  AJUSTE_INSTRUCCIONES,
  AJUSTE_TIEMPOS,
  guardarAjuste,
  leerAjuste,
  leerHistorialDelAjuste,
  volverAjuste,
} from "@/features/agente-de-seguimiento/servicios/ajustes";
import { versionesDeInstrucciones } from "@/features/agente-de-seguimiento/servicios/versiones";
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
    activo: "Ya está activo: el siguiente mensaje del agente lo usa. Los ya enviados no cambian.",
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
      "Los tiempos son de silencio de la clienta (desde su último mensaje). El agente escribe de lunes a sábado, de 8 a. m. a 7 p. m., y máximo un mensaje por clienta al día.",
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
    case "ver_flujos_del_agente_de_seguimientos":
      return verFlujos(contexto);
    case "cambiar_flujos_del_agente_de_seguimientos":
      return cambiarFlujos(args, contexto);
    case "historial_de_flujos_del_agente_de_seguimientos":
      return historialDeFlujos(contexto);
    case "volver_flujos_del_agente_de_seguimientos":
      return volverFlujos(args, contexto);
    default:
      throw new Error(`No existe la herramienta "${nombre}".`);
  }
}

// Para las pruebas: lo de fábrica de las instrucciones.
export { INSTRUCCIONES_DE_FABRICA };

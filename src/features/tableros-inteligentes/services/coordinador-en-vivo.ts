import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { registrarAlerta, resolverAlertasPorClave } from "@/features/alertas/servicios/alertas";

import {
  type CargaDelLatido,
  type EsperaDelLatido,
  type EtapaVisible,
  type HoyVista,
  type LatidoGuardado,
  type Lugar,
  type Modelo,
  type EstadoDelUsoDeClaude,
  type PausaUsoDelLatido,
  type Semaforo,
  type UsoDelLatido,
  type PasosVista,
  type RevisionDelLatido,
  type RevisorVisible,
  type EstadoDelRevisor,
  REVISORES_VISIBLES,
  NOMBRE_DEL_REVISOR,
  pasoDelError,
  pasosDeLaTarjeta,
  armarHoy,
  etapaDelEstado,
  estaApagado,
  haceTexto,
  duracionTexto,
  latidoDeEntrada,
  latidoGuardado,
  NOMBRE_DE_LA_ETAPA,
  NOMBRE_DEL_LUGAR,
  NOMBRE_DEL_MODELO,
  enQueVa,
  rangoDeHoyEnBogota,
  semaforoDeLaCarga,
  textoDelUso,
  textoDelUsoDeClaude,
  textoDeSesionClaude,
  tareasLargasEnLaNube,
  claveAlertaNubeLarga,
} from "./reglas-coordinador-en-vivo";
import {
  DIAS_DE_MEDICION_DE_PREGUNTAS,
  MEDICION_DE_PREGUNTAS_VACIA,
  medicionDePreguntasPrevias,
  type MedicionDePreguntas,
  DIAS_DE_DECISIONES_FALTANTES,
  MEDICION_DE_DECISIONES_VACIA,
  medicionDeDecisionesFaltantes,
  type MedicionDeDecisionesFaltantes,
} from "./reglas-coordinador-en-vivo";
import {
  NOMBRE_DE_LA_ZONA,
  areaPermitidaDeEntrada,
  esZona,
  etiquetaEsperando,
  madreDeUnaAprobacionHeredada,
  categoriaDeLaFila,
  prioridadDeLaFila,
  preguntaPreviaQueEspera,
  recogidaDelResultado,
  viaConHerencia,
  esReglaFeaturesConHerencia,
  viaDeUnaAprobacion,
  zonasQueEsperanLaPantalla,
} from "./reglas-trabajador";
import { VIA_REGLA_FEATURES } from "./reglas-features";
import { diaDeBogota } from "./archivadas";
import { horaBogota } from "./reglas-consumo-claude";
import { leerPausaPorUso } from "./pausa-por-uso-de-claude";
import {
  ESTADO_DE_META_VACIO,
  META_TRABAJANDO_POR_DEFECTO,
  contarTrabajando,
  horasConMetaDeHoy,
  leerEstadoDeMeta,
  leerMetaTrabajando,
  motivoBajoMeta,
  type EsperaConTitulos,
} from "./meta-de-trabajo";
import { ErrorDelTrabajador, type ContextoTrabajador } from "./trabajador";
import { linkDeLaTarjeta } from "./tableros";
import { motivoDeEsperaRespuesta, motivoDeLaTarjetaDeLaFila } from "./aviso-de-fila";
import { quienTraba, type FlechaDeDependencia } from "./aviso-de-bloqueo";
import { codigoDeTarjeta, ESTADOS_TARJETA } from "./reglas";
import { dondeTableroVivo } from "./tableros-archivados";

/*
  EL PANEL "COORDINADOR EN VIVO" (24-oct-2026): lo que el dueño ve para saber cómo trabaja el Coordinador.
  Solo lectura: no toca chats, el bot, Meta Ads ni el libro V3.

  - guardarLatido (POST /api/trabajador/latido): el Coordinador manda su estado cada 15 s con su clave. Se
    guarda SOLO el último, como un ajuste del negocio (AppSetting `trabajador:latido:<negocio>:<clave>`):
    sin tabla nueva y sin nada que borrar a las 24 h.
  - Máximos del día (31-oct-2026): con los `corriendo`, `enFila` y `cupos` del latido se guarda, por día de Bogotá, el
    máximo de "corriendo a la vez" y el de "en fila" (AppSetting `trabajador:cupos-del-dia:<negocio>`). Los lee el resumen
    de las 9 p. m. Solo se escribe cuando sube un máximo o cambian los cupos.
  - vistaDelCoordinador (GET /api/cliente/tableros-inteligentes/coordinador y la herramienta MCP
    ver_coordinador): junta el último latido con las tarjetas en marcha, la fila y lo de hoy.

  "Apagado" se calcula con la hora en que el CRM RECIBIÓ el latido, no con la del PC. Las tarjetas (qué está
  en marcha, la fila, lo de hoy) salen de la base, así que se ven aunque el Coordinador esté apagado.
*/

const PREFIJO = "trabajador:latido:";
const HOST_DEL_CRM = new URL(linkDeLaTarjeta("x")).hostname;
const HORAS_ATRAS_PARA_EL_INICIO = 12;
const MAXIMO_DE_FILA = 15;
const MAXIMO_DE_TRABAJOS_DE_HOY = 30;

export const claveDelLatido = (workspaceId: string, claveId: string) => `${PREFIJO}${workspaceId}:${claveId}`;

/* ───────────────────────────────────────────────────────────── los máximos del día ── */

/** No empieza por `trabajador:latido:`: ultimoLatido no lo confunde con un latido. */
/** La señal «recupérate» del vigilante de la fila (9-dic-2026): se entrega al Coordinador en la respuesta de su latido y se borra. */
export const claveDeLaSenalRecuperate = (workspaceId: string) => `tablero:vigilante-recuperate:${workspaceId}`;

/** El vigilante deja la señal «recupérate» con su hora (si ya había una, se queda la primera). */
export async function dejarSenalRecuperate(workspaceId: string, ahora: Date): Promise<void> {
  const key = claveDeLaSenalRecuperate(workspaceId);
  const value = JSON.stringify({ cuando: ahora.toISOString() });
  await prisma.appSetting.upsert({ where: { key }, create: { key, value }, update: {} });
}

/** Entrega la señal «recupérate» una sola vez: true si había y la borra; false si no había o no se pudo leer (el latido sigue). */
export async function tomarSenalRecuperate(workspaceId: string): Promise<boolean> {
  try {
    const key = claveDeLaSenalRecuperate(workspaceId);
    const hay = await prisma.appSetting.findUnique({ where: { key }, select: { value: true } });
    if (!hay) return false;
    await prisma.appSetting.deleteMany({ where: { key } });
    return true;
  } catch (error) {
    console.warn("[coordinador-en-vivo] no se pudo entregar la señal recupérate", error instanceof Error ? error.message : String(error));
    return false;
  }
}

export const claveDeCuposDelDia = (workspaceId: string) => `trabajador:cupos-del-dia:${workspaceId}`;

export type CuposDelDia = { dia: string; corriendoMax: number; enFilaMax: number; cupos: number | null };
type CuentasDelLatido = { corriendo?: unknown; enFila?: unknown; cupos?: unknown };

/** Un entero de 0 a 100; lo demás no cuenta (null). */
const cuentaValida = (valor: unknown): number | null => (typeof valor === "number" && Number.isInteger(valor) && valor >= 0 && valor <= 100 ? valor : null);

/** Lo guardado, si tiene la forma de siempre; si no, null. */
export function cuposDelDiaDeValor(valor: string | null | undefined): CuposDelDia | null {
  try {
    const leido = JSON.parse(valor ?? "") as Partial<CuposDelDia>;
    if (!leido || typeof leido.dia !== "string") return null;
    return { dia: leido.dia, corriendoMax: cuentaValida(leido.corriendoMax) ?? 0, enFilaMax: cuentaValida(leido.enFilaMax) ?? 0, cupos: cuentaValida(leido.cupos) };
  } catch {
    return null;
  }
}

/**
 * Los máximos de hoy con lo que trae este latido (pura). Al cambiar de día vuelven a cero. Devuelve null si no cambia nada
 * (no hay que escribir): solo se escribe cuando sube un máximo o cambian los cupos.
 */
export function maximosDelDia(anterior: CuposDelDia | null, entrada: CuentasDelLatido, dia: string): CuposDelDia | null {
  const corriendo = cuentaValida(entrada.corriendo);
  const enFila = cuentaValida(entrada.enFila);
  // 27-nov-2026: el Coordinador nuevo manda `cupos` como objeto { cupos, enFila, corriendo }; uno viejo, como número.
  const cuposCrudos = entrada.cupos && typeof entrada.cupos === "object" ? (entrada.cupos as { cupos?: unknown }).cupos : entrada.cupos;
  const cupos = cuentaValida(cuposCrudos);
  if (corriendo === null && enFila === null && cupos === null) return null;
  const base: CuposDelDia = anterior && anterior.dia === dia ? anterior : { dia, corriendoMax: 0, enFilaMax: 0, cupos: null };
  const nuevo: CuposDelDia = {
    dia,
    corriendoMax: Math.max(base.corriendoMax, corriendo ?? 0),
    enFilaMax: Math.max(base.enFilaMax, enFila ?? 0),
    cupos: cupos ?? base.cupos,
  };
  const igual = anterior && anterior.dia === dia && anterior.corriendoMax === nuevo.corriendoMax && anterior.enFilaMax === nuevo.enFilaMax && anterior.cupos === nuevo.cupos;
  return igual ? null : nuevo;
}

/** Guarda los máximos del día con este latido (una lectura; casi nunca una escritura). */
async function guardarCuposDelDia(workspaceId: string, cuerpo: unknown, ahora: Date) {
  if (!cuerpo || typeof cuerpo !== "object") return;
  const key = claveDeCuposDelDia(workspaceId);
  const fila = await prisma.appSetting.findUnique({ where: { key }, select: { value: true } });
  const nuevo = maximosDelDia(cuposDelDiaDeValor(fila?.value), cuerpo as CuentasDelLatido, diaDeBogota(ahora));
  if (!nuevo) return;
  const value = JSON.stringify(nuevo);
  await prisma.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
}

/** Los máximos del día `dia` (AAAA-MM-DD de Bogotá), o null si no hay de ese día o no se pueden leer. Nunca lanza. */
export async function leerCuposDelDia(workspaceId: string, dia: string): Promise<CuposDelDia | null> {
  try {
    const fila = await prisma.appSetting.findUnique({ where: { key: claveDeCuposDelDia(workspaceId) }, select: { value: true } });
    const leido = cuposDelDiaDeValor(fila?.value);
    return leido && leido.dia === dia ? leido : null;
  } catch {
    return null;
  }
}

/* ──────────────────────────────────────────────────────────────── el Área Features ── */

/**
 * Solo Features (23-nov-2026): el id del Área Features que el Coordinador manda en su latido (`areaPermitidaId`) se guarda acá.
 * /candidatas y /tomar lo usan cuando el pedido no lo trae: así un Coordinador que no lo manda en cada pedido igual trabaja
 * solo lo que cuelga de Features (más lo ya empezado). No empieza por `trabajador:latido:`.
 */
export const claveDelAreaFeatures = (workspaceId: string) => `tablero:area-features:${workspaceId}`;

/** Guarda el id del Área Features si el latido trae uno válido y cambió (una lectura; casi nunca una escritura). */
async function guardarAreaFeatures(workspaceId: string, cuerpo: unknown) {
  if (!cuerpo || typeof cuerpo !== "object") return;
  const area = areaPermitidaDeEntrada((cuerpo as { areaPermitidaId?: unknown }).areaPermitidaId);
  if (!area) return;
  const key = claveDelAreaFeatures(workspaceId);
  const fila = await prisma.appSetting.findUnique({ where: { key }, select: { value: true } });
  if (fila?.value === area) return;
  await prisma.appSetting.upsert({ where: { key }, create: { key, value: area }, update: { value: area } });
}

/** El último id del Área Features que mandó el Coordinador de este negocio, o null (sin guardar, dañado o si falla). Nunca lanza. */
export async function leerAreaFeatures(negocioId: string): Promise<string | null> {
  try {
    const fila = await prisma.appSetting.findUnique({ where: { key: claveDelAreaFeatures(negocioId) }, select: { value: true } });
    return areaPermitidaDeEntrada(fila?.value);
  } catch {
    return null;
  }
}

/** La clave de la alerta "la sesión de Claude en aizen1 se venció" (una sola abierta a la vez). */
export const CLAVE_ALERTA_SESION_CLAUDE = "coordinador:sesion-claude";

/**
 * Sesión de Claude del Coordinador (parte 4, 24-nov-2026): al vencerse deja UNA alerta ALTA en /cliente/alertas (nunca
 * sale por WhatsApp: no lleva `enviar`) y al volver la pasa a Resuelta. Solo actúa en el cambio de estado; si ya hay una
 * abierta, `refrescar: false` hace que no se cree otra ni se toque.
 */
async function avisarSesionClaude(workspaceId: string, antesVencida: boolean, ahoraVencida: boolean, ahora: Date) {
  if (!antesVencida && ahoraVencida) {
    await registrarAlerta({
      workspaceId,
      clave: CLAVE_ALERTA_SESION_CLAUDE,
      prioridad: "ALTA",
      titulo: "La sesión de Claude en aizen1 se venció",
      detalle: "La sesión de Claude en aizen1 se venció. Abre una terminal en aizen1 y ejecuta: claude auth login",
      origen: "Coordinador",
      refrescar: false,
    });
  } else if (antesVencida && !ahoraVencida) {
    await resolverAlertasPorClave(workspaceId, CLAVE_ALERTA_SESION_CLAUDE, ahora);
  }
}

/**
 * Tarjeta con más de 2 h en la nube sin "resultado:": una alerta MEDIA por tarjeta (nunca WhatsApp: no lleva `enviar`),
 * que se cierra cuando la tarea deja de estar larga en la nube (salió, terminó o ya no está en el latido).
 */
async function avisarNubeLarga(workspaceId: string, anterior: LatidoGuardado | null, actual: LatidoGuardado, ahora: Date) {
  const largas = tareasLargasEnLaNube(actual, ahora);
  const ids = new Set(largas.map((tarea) => tarea.tarjetaId));
  for (const tarea of largas) {
    const tiempo = duracionTexto(tarea.minutos);
    await registrarAlerta({
      workspaceId,
      clave: claveAlertaNubeLarga(tarea.tarjetaId),
      prioridad: "MEDIA",
      titulo: `La nube lleva ${tiempo} sin resultado: ${tarea.titulo}`,
      detalle: `La tarjeta "${tarea.titulo}" lleva ${tiempo} en la nube sin dejar el commit "resultado:".${tarea.linkSesion ? ` Sesión: ${tarea.linkSesion}` : ""}`,
      origen: "Coordinador",
      refrescar: false,
    });
  }
  for (const antes of tareasLargasEnLaNube(anterior, ahora)) {
    if (!ids.has(antes.tarjetaId)) await resolverAlertasPorClave(workspaceId, claveAlertaNubeLarga(antes.tarjetaId), ahora);
  }
}

/** El % de sesión y de semana del latido, en la fila de esta hora (Bogotá). Sin % de sesión no se guarda nada. */
async function guardarUsoDeLaHora(workspaceId: string, pausaUso: LatidoGuardado["pausaUso"], ahora: Date) {
  const sesionPct = pausaUso?.sesion?.porcentaje;
  if (typeof sesionPct !== "number") return;
  const semanaPct = pausaUso?.semana?.porcentaje ?? null;
  const hora = horaBogota(ahora);
  await prisma.usoClaudeHora.upsert({
    where: { workspaceId_hora: { workspaceId, hora } },
    create: { workspaceId, hora, sesionPct, semanaPct },
    // Un latido de la misma hora sin % de semana no borra el que ya estaba.
    update: { sesionPct, ...(semanaPct !== null ? { semanaPct } : {}) },
  });
}

/** POST /latido: guarda el último latido de esta clave. Un cuerpo que no es un objeto es un 400. */
export async function guardarLatido(contexto: ContextoTrabajador, cuerpo: unknown, ahora = new Date()) {
  const latido = latidoDeEntrada(cuerpo, ahora, HOST_DEL_CRM);
  if (!latido) throw new ErrorDelTrabajador("El latido tiene que ser un objeto JSON.", 400);
  const key = claveDelLatido(contexto.workspaceId, contexto.claveId);
  // El latido anterior (antes de pisarlo), para saber si la sesión de Claude acaba de vencerse o de volver. Si no se
  // puede leer, no se toca ninguna alerta (null = no se sabe).
  const anteriorLatido = await prisma.appSetting
    .findUnique({ where: { key }, select: { value: true } })
    .then((fila) => ({ latido: latidoGuardado(fila?.value, HOST_DEL_CRM) }))
    .catch(() => null);
  const anteriorVencida = anteriorLatido ? anteriorLatido.latido?.sesionClaude?.vencida === true : null;
  const value = JSON.stringify(latido);
  await prisma.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
  // La alerta de la sesión de Claude vencida: si falla, el latido sigue.
  if (anteriorVencida !== null) {
    await avisarSesionClaude(contexto.workspaceId, anteriorVencida, latido.sesionClaude?.vencida === true, ahora).catch((error) =>
      console.warn("[coordinador-en-vivo] no se pudo avisar la sesión de Claude", error instanceof Error ? error.message : String(error)),
    );
  }
  // La alerta de la nube larga: si falla, el latido sigue. Si no se pudo leer el anterior, no se resuelve nada este turno.
  if (anteriorLatido) {
    await avisarNubeLarga(contexto.workspaceId, anteriorLatido.latido, latido, ahora).catch((error) =>
      console.warn("[coordinador-en-vivo] no se pudo avisar la nube larga", error instanceof Error ? error.message : String(error)),
    );
  }
  // El Área Features del Coordinador (la usan /candidatas y /tomar si el pedido no la trae): si falla, el latido sigue.
  await guardarAreaFeatures(contexto.workspaceId, cuerpo).catch((error) =>
    console.warn("[coordinador-en-vivo] no se pudo guardar el área Features", error instanceof Error ? error.message : String(error)),
  );
  // Los máximos del día para el resumen de las 9 p. m.: si fallan, el latido sigue.
  await guardarCuposDelDia(contexto.workspaceId, cuerpo, ahora).catch((error) =>
    console.warn("[coordinador-en-vivo] no se pudieron guardar los máximos del día", error instanceof Error ? error.message : String(error)),
  );
  // El % de uso de Claude de esta hora (una fila por hora, el último latido gana): si falla, el latido sigue.
  await guardarUsoDeLaHora(contexto.workspaceId, latido.pausaUso, ahora).catch((error) =>
    console.warn("[coordinador-en-vivo] no se pudo guardar el uso de la hora", error instanceof Error ? error.message : String(error)),
  );
  // El interruptor y el umbral de la pausa por uso viajan en la respuesta: así el Coordinador los recibe cada 15 s. Si no se
  // pueden leer, se omiten (el Coordinador sigue con lo suyo).
  const pausaUso = await leerPausaPorUso(contexto.workspaceId).catch(() => null);
  // La señal «recupérate» del vigilante (9-dic-2026): se entrega una vez y se borra. Si el Coordinador la ignora, no pasa nada.
  const recuperate = await tomarSenalRecuperate(contexto.workspaceId);
  return { recibidoEn: latido.recibidoEn, ...(pausaUso ? { pausaUso } : {}), ...(recuperate ? { recuperate: true } : {}) };
}

/** El latido más reciente del negocio (de cualquiera de sus claves), o null. */
export async function ultimoLatido(workspaceId: string): Promise<LatidoGuardado | null> {
  const filas = await prisma.appSetting.findMany({
    where: { key: { startsWith: `${PREFIJO}${workspaceId}:` } },
    select: { value: true },
    take: 20,
  });
  const latidos = filas.map((fila) => latidoGuardado(fila.value, HOST_DEL_CRM)).filter((latido): latido is LatidoGuardado => latido !== null);
  latidos.sort((a, b) => Date.parse(b.recibidoEn) - Date.parse(a.recibidoEn));
  return latidos[0] ?? null;
}

/* ─────────────────────────────────────────────────────────────────────────── la vista ── */

export type TareaEnVivo = {
  tarjetaId: string;
  titulo: string;
  link: string;
  /** El agente del proyecto que la trabaja; null si el latido no lo trae (Coordinador viejo). */
  agente: string | null;
  etapa: EtapaVisible;
  etapaTexto: string;
  lugar: Lugar;
  lugarTexto: string;
  modelo: Modelo | null;
  modeloTexto: string | null;
  inicioEn: string | null;
  enQueVa: string;
  linkSesion: string | null;
  linkWorkflow: string | null;
  /** La línea de pasos Plan → Construir → Revisar → Aprobar → Subido (29-oct-2026). */
  pasos: PasosVista;
  /** Los 4 revisores mientras está en Revisar (vuelta R1, R2…); null si no revisa. */
  revision: RevisionVista | null;
};

export type RevisionVista = { vuelta: number; revisores: { clave: RevisorVisible; nombre: string; estado: EstadoDelRevisor }[] };

/** La revisión del latido como la muestra el panel (los 4 en orden, con su nombre). */
export function revisionVista(revision: RevisionDelLatido | null | undefined): RevisionVista | null {
  if (!revision) return null;
  return { vuelta: revision.vuelta, revisores: REVISORES_VISIBLES.map((clave) => ({ clave, nombre: NOMBRE_DEL_REVISOR[clave], estado: revision.revisores[clave] })) };
}

export type CargaVista = CargaDelLatido & { semaforo: Semaforo | null };

/** `pasos` (29-oct-2026): en las que esperan al dueño y las de ERROR, la línea de pasos con "Necesita humano". */
export type ItemDeFila = {
  tarjetaId: string;
  titulo: string;
  link: string;
  motivo: string | null;
  pasos?: PasosVista;
  /** En las que esperan a otra (31-oct-2026): la tarjeta de la que depende (la primera POR_REVISAR o, si no hay, la primera pendiente). */
  esperaA?: EsperaA;
  /** En las de la fila (8-dic-2026, para el aviso de 1 hora): el número T-n, el estado y desde cuándo (ISO) está en la fila. */
  numero?: number | null;
  estado?: string;
  enFilaDesde?: string | null;
  /** En las tomables (9-dic-2026): minutos desde el último latido de la sesión que la tiene tomada; null si nadie la tiene. */
  sinSenalMin?: number | null;
  /** En las tomables: el error que dejó un intento anterior (una línea); null si no hay. Solo lo usa la regla del motivo. */
  errorPrevio?: string | null;
  /** En las que esperan tu respuesta (8-dic-2026): la pregunta completa y su categoría. */
  pregunta?: { texto: string; categoria: string; ronda: number; cuando: string };
};

/** La tarjeta de la que depende una "esperando a otra"; `estado` va tal como está en la base (p. ej. "POR_REVISAR"). */
export type EsperaA = { tarjetaId: string; titulo: string; link: string; estado: string };

export type VistaDelCoordinador = {
  generadoEn: string;
  /** false = apagado o sin conexión (nunca mandó latido, o el último tiene más de 2 minutos). */
  enLinea: boolean;
  nunca: boolean;
  ultimoLatidoEn: string | null;
  nombre: string | null;
  tareas: TareaEnVivo[];
  carga: CargaVista | null;
  fila: { siguientes: ItemDeFila[]; bloqueadas: ItemDeFila[] };
  /** Las tarjetas del Coordinador en ERROR (26-oct-2026): cuántas son y cuáles (con la línea para el dueño, si la dejó). */
  errores: { cantidad: number; tarjetas: ItemDeFila[] };
  /**
   * Las APROBADO que esperan tu respuesta a una pregunta antes de planear (8-dic-2026): /candidatas y /tomar las saltan, así que
   * no van en la fila tomable. Motivo «Espera tu respuesta (categoría): <pregunta completa>».
   */
  esperanTuRespuesta: { cantidad: number; tarjetas: ItemDeFila[] };
  /** Las que esperan a otra tarjeta que no está HECHO: "Esperando a «X»" (o "…, que está en error"). Se calcula con las flechas, no es un estado. */
  esperandoAOtra: {
    cantidad: number;
    /**
     * Cuántas dependen de alguna tarjeta POR_REVISAR. Se cuentan todas, no solo las que se muestran. Ya no hay "sí final"
     * (1-nov-2026), pero el nombre y la clave del MCP (esperan_tu_si_final) se quedan: con ellos se mide el resultado.
     */
    esperanTuSiFinal: number;
    tarjetas: ItemDeFila[];
  };
  hoy: HoyVista;
  uso: UsoDelLatido & { texto: string };
  /**
   * El uso del plan de Claude (26-oct-2026): porcentaje de la sesión y de la semana, el estado ("Pausado por uso de Claude"),
   * y el interruptor y el umbral de la pausa (lo que el CRM tiene guardado).
   */
  usoDeClaude: { texto: string; estado: EstadoDelUsoDeClaude; activa: boolean; umbral: number; sesion: PausaUsoDelLatido["sesion"]; semana: PausaUsoDelLatido["semana"]; reiniciaEn: string | null };
  /**
   * La sesión de Claude en aizen1 (24-nov-2026), según el último latido. `texto` ("En pausa: sesión de Claude vencida desde…")
   * sale solo si está vencida, y entonces manda sobre el texto del uso de Claude.
   */
  sesionClaude: { vencida: boolean; desde: string | null; texto: string | null };
  /** La meta de tareas trabajando a la vez (27-nov-2026): cuántas trabajan ahora (construyendo a vigilando; planear no cuenta). */
  trabajando: number;
  /** La meta del negocio (1 a 20, 10 por defecto). */
  meta: number;
  /** Por qué hay menos que la meta, en una línea; null si se cumple. */
  motivoBajoMeta: string | null;
  /** Desde cuándo está por debajo (ISO), según la revisión de cada minuto; null si cumple o todavía no lo vio. */
  bajoMetaDesde: string | null;
  /** Las horas de hoy (Bogotá) con la meta cumplida, con un decimal. */
  horasConMetaHoy: number;
  /** La tarjeta en ERROR que deja más tarjetas esperando (la primera de la cadena); null si ninguna traba a otra. */
  trabaMas: TrabaMas | null;
  /** Las preguntas antes de planear de los últimos 7 días (29-nov-2026): tarjetas, respuestas y minutos esperando. Solo datos, sin pantalla. */
  preguntasPrevias: MedicionDePreguntas;
  /** Las decisiones que le faltaron al agente en los últimos 7 días (29-nov-2026): total, por categoría y las últimas 5. */
  decisionesFaltantes: MedicionDeDecisionesFaltantes;
};

/**
 * El contador de decisiones faltantes de los últimos 7 días: lee de IntentoTarjeta las filas 'decision_faltante' del negocio y
 * lo cuenta con la regla pura. Solo lectura. Si la lectura falla, sale en cero y el resto de la vista sale igual.
 */
export async function medirDecisionesFaltantes(workspaceId: string, ahora: Date): Promise<MedicionDeDecisionesFaltantes> {
  try {
    const desde = new Date(ahora.getTime() - DIAS_DE_DECISIONES_FALTANTES * 86_400_000);
    const filas = await prisma.intentoTarjeta.findMany({
      where: { categoria: "decision_faltante", creadoEn: { gte: desde }, tarjeta: { tablero: { workspaceId } } },
      orderBy: { creadoEn: "desc" },
      take: 500,
      select: { tarjetaId: true, causa: true, categoria: true, creadoEn: true, tarjeta: { select: { titulo: true } } },
    });
    return medicionDeDecisionesFaltantes(filas.map((fila) => ({ ...fila, titulo: fila.tarjeta?.titulo ?? null })), ahora);
  } catch {
    return { ...MEDICION_DE_DECISIONES_VACIA };
  }
}

/**
 * La medición de las preguntas previas de los últimos 7 días (29-nov-2026). Lee los resultados de las tarjetas que tienen
 * `preguntaPrevia` y la calcula con la regla pura. Si la lectura falla, sale vacía y el resto de la vista sale igual.
 */
export async function medirPreguntasPrevias(workspaceId: string, ahora: Date): Promise<MedicionDePreguntas> {
  try {
    const desde = new Date(ahora.getTime() - DIAS_DE_MEDICION_DE_PREGUNTAS * 86_400_000);
    const filas = await prisma.tarjetaTablero.findMany({
      where: {
        tablero: { workspaceId },
        borradoEn: null,
        estado: { in: [...ESTADOS_TARJETA] },
        // Una pregunta de los últimos 7 días deja la tarjeta tocada desde entonces.
        actualizadoEn: { gte: desde },
        resultado: { path: ["preguntaPrevia"], not: Prisma.DbNull },
      },
      take: 500,
      select: { resultado: true },
    });
    return medicionDePreguntasPrevias(filas.map((fila) => fila.resultado), ahora);
  } catch {
    return { ...MEDICION_DE_PREGUNTAS_VACIA };
  }
}

/** Quién traba más (28-nov-2026): la tarjeta en ERROR de la que más dependen, con su link y cuántas espera. */
export type TrabaMas = { tarjetaId: string; numero: number | null; codigo: string; titulo: string; link: string; esperan: number };

const ESTADOS_EN_MARCHA = ["PLANEANDO", "EN_CURSO", "SUBIENDO"] as const;
const ESTADOS_DE_FILA = ["APROBADO", "PLAN_APROBADO", "SUBIENDO"] as const;
const ESTADOS_EN_ERROR = ["ERROR"] as const;
const ESTADOS_ESPERANDO_AL_DUENO = ["POR_APROBAR", "PLAN_LISTO", "POR_REVISAR"] as const;

const MOTIVO_DEL_DUENO: Record<string, string> = {
  POR_APROBAR: "Espera tu aprobación",
  PLAN_LISTO: "Espera tu aprobación del plan",
  POR_REVISAR: "En Por revisar",
};

async function tarjetasEnMarcha(workspaceId: string, ahora: Date) {
  return prisma.tarjetaTablero.findMany({
    where: {
      tablero: { workspaceId },
      borradoEn: null,
      estado: { in: [...ESTADOS_EN_MARCHA] },
      trabajoVenceEn: { gt: ahora },
    },
    orderBy: { trabajoIniciadoEn: "asc" },
    take: 20,
    select: { id: true, titulo: true, estado: true, intentos: true, reparaciones: true, trabajoIniciadoEn: true, repo: true, resultado: true },
  });
}

/** Dónde se construye según el último latido de la tarjeta (resultado.construccion.lugar): "aizen1", "nube", "orquestador" o null. */
function lugarDeLaConstruccion(resultado: unknown): string | null {
  if (!resultado || typeof resultado !== "object" || Array.isArray(resultado)) return null;
  const construccion = (resultado as Record<string, unknown>).construccion;
  if (!construccion || typeof construccion !== "object" || Array.isArray(construccion)) return null;
  const lugar = (construccion as Record<string, unknown>).lugar;
  return typeof lugar === "string" ? lugar : null;
}

/**
 * Modo orquestador (1-nov-2026): una tarjeta EN_CURSO que construye la sesión del proyecto se ve "En la sesión de Gestión",
 * no como "Esperando a otra" ni "Bloqueada". El proyecto sale del agente del latido ("Agente Gestión" -> "Gestión") o, si no
 * viene, del repo. null si no es del orquestador (queda el lugar de siempre).
 */
export function lugarDelOrquestador(tarjeta: { estado: string; repo?: string | null; resultado?: unknown }, agente: string | null | undefined): string | null {
  if (tarjeta.estado !== "EN_CURSO" || lugarDeLaConstruccion(tarjeta.resultado) !== "orquestador") return null;
  const proyecto = (agente ?? "").replace(/^agente\s+/i, "").trim() || tarjeta.repo?.trim() || "el proyecto";
  return `la sesión de ${proyecto}`;
}

/**
 * La vía de la última aprobación vigente (la más nueva sin deshacer, `despues.via`): la misma que lee el filtro de /tomar
 * (VIA_DE_LA_ULTIMA_APROBACION en sql-trabajador.ts). '' si no hay.
 */
async function viaDelHistorial(tarjetaId: string, historial: readonly { despues: unknown }[]): Promise<string> {
  const despues = historial[0]?.despues;
  const via = viaDeUnaAprobacion(despues);
  const lector = async (id: string) => {
    if (id === tarjetaId) return despues;
    const fila = await prisma.historialTarjeta.findFirst({
      where: { tarjetaId: id, accion: "aprobar", deshechoEn: null },
      orderBy: { creadoEn: "desc" },
      select: { despues: true },
    });
    return fila?.despues ?? null;
  };
  // Sin vía propia pero heredada de una madre (partes y tarjetas del Coordinador): la de la madre, como en el filtro de /tomar.
  const efectiva = via || !madreDeUnaAprobacionHeredada(despues) ? via : await viaConHerencia(tarjetaId, lector);
  // Regla Features (23-nov-2026): la aprobación automática de la regla deja arrancar en todas las zonas.
  return efectiva === "automatica" && (await esReglaFeaturesConHerencia(tarjetaId, lector)) ? VIA_REGLA_FEATURES : efectiva;
}

/**
 * "Espera que la apruebes en la pantalla (Libro V3)" si la vía de su aprobación no deja que el Coordinador la tome
 * (zonasQueEsperanLaPantalla, la misma regla que /candidatas); null si la vía alcanza. Varias zonas: "(Libro V3, Meta Ads)".
 */
export function motivoDeLaPantalla(zonas: readonly string[], via: string | null | undefined): string | null {
  const faltan = zonasQueEsperanLaPantalla(zonas, via);
  if (!faltan.length) return null;
  return `Espera que la apruebes en la pantalla (${faltan.map((zona) => (esZona(zona) ? NOMBRE_DE_LA_ZONA[zona] : zona)).join(", ")})`;
}

/** Minutos desde el último latido de la sesión que tiene tomada la tarjeta (candado vigente); null si nadie la tiene. */
function minutosSinSenal(tarjeta: { trabajoIniciadoEn?: Date | null; trabajoVenceEn?: Date | null; ultimoLatidoEn?: Date | null }, ahora: Date): number | null {
  if (!tarjeta.trabajoIniciadoEn || !tarjeta.trabajoVenceEn || tarjeta.trabajoVenceEn.getTime() <= ahora.getTime()) return null;
  const ultimo = Math.max(tarjeta.trabajoIniciadoEn.getTime(), tarjeta.ultimoLatidoEn?.getTime() ?? 0);
  return Math.max(0, (ahora.getTime() - ultimo) / 60_000);
}

/** El error que dejó un intento anterior en `resultado.error.motivo`, en una línea corta; null si no hay. */
function errorDelResultado(resultado: unknown): string | null {
  const error = resultado && typeof resultado === "object" ? (resultado as { error?: unknown }).error : null;
  const motivo = error && typeof error === "object" ? (error as { motivo?: unknown }).motivo : null;
  if (typeof motivo !== "string" || !motivo.trim()) return null;
  const linea = motivo.replace(/\s+/g, " ").trim();
  return linea.length > 200 ? `${linea.slice(0, 197)}…` : linea;
}

async function filaDelCoordinador(workspaceId: string, ahora: Date, esperas: Map<string, string>) {
  // La fila, lo que espera al dueño y los errores: sin los tableros archivados (no reparten trabajo).
  const vivo = await dondeTableroVivo({ workspaceId });
  const dependencias = {
    where: { esDependencia: true, origen: { borradoEn: null, estado: { not: "HECHO" as const }, tipo: { usaEstados: true } } },
    select: { origen: { select: { id: true, titulo: true, estado: true } } },
  };
  const [paraTomar, esperandoAlDueno, enError] = await Promise.all([
    prisma.tarjetaTablero.findMany({
      where: {
        tablero: vivo,
        borradoEn: null,
        repo: { not: null },
        tipo: { requiereAprobacion: true, usaEstados: true },
        OR: [
          { estado: { in: ["APROBADO", "PLAN_APROBADO"] } },
          // Una SUBIENDO sin candado vigente espera su turno de subida.
          { estado: "SUBIENDO", OR: [{ trabajoVenceEn: null }, { trabajoVenceEn: { lte: ahora } }] },
        ],
      },
      // La más vieja primero (21-nov-2026): fecha de creación y, en empate, el número T-n, como ORDEN_PARA_TOMAR.
      orderBy: [{ creadoEn: "asc" }, { numero: "asc" }],
      take: 40,
      select: {
        id: true,
        numero: true,
        titulo: true,
        detalle: true,
        estado: true,
        // La pregunta previa (8-dic-2026): una APROBADO que espera tu respuesta no va en la fila tomable.
        resultado: true,
        // El candado y el último latido (9-dic-2026): una tomada que dejó de latir dice «Sesión sin señal hace N min».
        trabajoIniciadoEn: true,
        trabajoVenceEn: true,
        ultimoLatidoEn: true,
        creadoEn: true,
        urgente: true,
        prioridad: true,
        repo: true,
        zonaProtegida: true,
        tablero: { select: { nombre: true } },
        entrantes: dependencias,
        // La vía de la última aprobación vigente (31-oct-2026): con LIBRO_V3 o META_ADS solo la pantalla deja tomarla.
        historial: { where: { accion: "aprobar", deshechoEn: null }, orderBy: { creadoEn: "desc" }, take: 1, select: { despues: true } },
      },
    }),
    prisma.tarjetaTablero.findMany({
      where: {
        tablero: vivo,
        borradoEn: null,
        repo: { not: null },
        tipo: { requiereAprobacion: true, usaEstados: true },
        estado: { in: [...ESTADOS_ESPERANDO_AL_DUENO] },
      },
      orderBy: { actualizadoEn: "asc" },
      take: MAXIMO_DE_FILA,
      select: { id: true, titulo: true, estado: true },
    }),
    prisma.tarjetaTablero.findMany({
      where: {
        tablero: vivo,
        borradoEn: null,
        repo: { not: null },
        tipo: { requiereAprobacion: true, usaEstados: true },
        estado: { in: [...ESTADOS_EN_ERROR] },
      },
      orderBy: { actualizadoEn: "asc" },
      take: 50,
      select: { id: true, numero: true, titulo: true, estado: true, resultado: true, plan: true },
    }),
  ]);
  const trabaMas = await trabaMasDeLasEnError(vivo, enError);
  const desdeCuando = await entradaALaFila(paraTomar);

  const siguientes: ItemDeFila[] = [];
  const bloqueadas: ItemDeFila[] = [];
  const esperando: ItemDeFila[] = [];
  const esperanTuRespuesta: ItemDeFila[] = [];
  // Las que dependen de una POR_REVISAR (se muestra como "N en Por revisar"; el nombre se queda por la medición).
  let esperanTuSiFinal = 0;
  const item = (tarjeta: { id: string; titulo: string; numero?: number | null; estado?: string; enFilaDesde?: string | null }, motivo: string | null): ItemDeFila => ({
    tarjetaId: tarjeta.id,
    titulo: tarjeta.titulo,
    link: linkDeLaTarjeta(tarjeta.id),
    motivo,
    ...("enFilaDesde" in tarjeta ? { numero: tarjeta.numero ?? null, estado: tarjeta.estado, enFilaDesde: tarjeta.enFilaDesde ?? null } : {}),
  });
  // El mismo orden con que /tomar escoge (ORDEN_PARA_TOMAR, 21-nov-2026): SUBIENDO primero, después el nivel (prioridadDeLaFila:
  // Urgente, Alta, Media, Baja), el desempate (categoriaDeLaFila) y, en empate, la más vieja (sort es estable y paraTomar viene
  // por fecha de creación y número).
  const enOrden = paraTomar
    .map((tarjeta) => {
      const paraLaFila = { ...tarjeta, tablero: tarjeta.tablero?.nombre ?? null };
      return {
        tarjeta,
        sube: tarjeta.estado === "SUBIENDO" ? 0 : 1,
        prioridad: prioridadDeLaFila(paraLaFila),
        categoria: categoriaDeLaFila(paraLaFila),
      };
    })
    .sort((a, b) => a.sube - b.sube || a.prioridad - b.prioridad || a.categoria - b.categoria)
    .map(({ tarjeta }) => tarjeta);
  for (const enLaFila of enOrden) {
    if (!(ESTADOS_DE_FILA as readonly string[]).includes(enLaFila.estado)) continue;
    // El número, el estado y desde cuándo está en la fila viajan con cada item (el aviso de 1 hora los usa).
    const tarjeta = { ...enLaFila, numero: enLaFila.numero ?? null, enFilaDesde: desdeCuando.get(enLaFila.id) ?? null };
    // Espera tu respuesta (8-dic-2026): /candidatas y /tomar la saltan; va aparte, con la pregunta completa.
    const previa = preguntaPreviaQueEspera({ estado: enLaFila.estado, resultado: enLaFila.resultado }, ahora);
    if (previa) {
      esperanTuRespuesta.push({
        ...item({ ...tarjeta, enFilaDesde: previa.cuando ?? tarjeta.enFilaDesde }, motivoDeEsperaRespuesta(previa)),
        pregunta: { texto: previa.pregunta, categoria: previa.categoria, ronda: previa.ronda, cuando: previa.cuando },
        pasos: pasosDeLaTarjeta({ estado: enLaFila.estado, necesitaHumano: true }),
      });
      continue;
    }
    const espera = tarjeta.entrantes[0]?.origen.titulo;
    // Espera la pantalla (31-oct-2026): /candidatas nunca la da, así que no va en la fila sino en bloqueadas con su motivo.
    const pantalla = motivoDeLaPantalla(tarjeta.zonaProtegida ?? [], await viaDelHistorial(tarjeta.id, tarjeta.historial ?? []));
    if (espera && tarjeta.estado !== "SUBIENDO") {
      bloqueadas.push(item(tarjeta, `Espera a la tarjeta «${espera}»`));
      const origenes = tarjeta.entrantes.map((entrante) => entrante.origen);
      const porRevisar = origenes.find((origen) => origen.estado === "POR_REVISAR");
      if (porRevisar) esperanTuSiFinal += 1;
      const origen = porRevisar ?? origenes[0];
      esperando.push({
        ...item(tarjeta, etiquetaEsperando(origenes.map((entrante) => ({ titulo: entrante.titulo, estado: entrante.estado ?? "" })))),
        esperaA: { tarjetaId: origen.id, titulo: origen.titulo, link: linkDeLaTarjeta(origen.id), estado: origen.estado ?? "" },
      });
    }
    else if (pantalla) {
      bloqueadas.push({ ...item(tarjeta, pantalla), pasos: pasosDeLaTarjeta({ estado: tarjeta.estado, necesitaHumano: true }) });
    } else if (esperas.has(tarjeta.id)) bloqueadas.push(item(tarjeta, esperas.get(tarjeta.id) || "Espera a que termine otra tarea"));
    else siguientes.push({ ...item(tarjeta, null), sinSenalMin: minutosSinSenal(tarjeta, ahora), errorPrevio: errorDelResultado(tarjeta.resultado) });
  }
  for (const tarjeta of esperandoAlDueno) bloqueadas.push({ ...item(tarjeta, MOTIVO_DEL_DUENO[tarjeta.estado] ?? "Espera tu sí"), pasos: pasosDeLaTarjeta({ estado: tarjeta.estado }) });
  // En ERROR: el motivo es la línea para el dueño que dejó la recogida diaria, si hay una; si la revisión de los 4 no pasó
  // (29-oct-2026), las 2 líneas que dejó el Coordinador (por qué se paró / qué decisión necesita).
  const errores = enError.map((tarjeta) => ({
    ...item(tarjeta, recogidaDelResultado(tarjeta.resultado).linea ?? lineasDeRevisionQueNoPaso(tarjeta.resultado)),
    pasos: pasosDeLaTarjeta({ estado: tarjeta.estado, pasoDelError: pasoDelError({ resultado: tarjeta.resultado, plan: tarjeta.plan }) }),
  }));
  return {
    siguientes: siguientes.slice(0, MAXIMO_DE_FILA),
    bloqueadas: bloqueadas.slice(0, MAXIMO_DE_FILA),
    errores: { cantidad: errores.length, tarjetas: errores.slice(0, MAXIMO_DE_FILA) },
    esperanTuRespuesta: { cantidad: esperanTuRespuesta.length, tarjetas: esperanTuRespuesta.slice(0, MAXIMO_DE_FILA) },
    trabaMas,
    esperandoAOtra: { cantidad: esperando.length, esperanTuSiFinal, tarjetas: esperando.slice(0, MAXIMO_DE_FILA) },
    // Para el motivo de la meta (27-nov-2026): las que esperan tu aprobación (POR_APROBAR o PLAN_LISTO), no las de Por revisar.
    esperanAprobacion: esperandoAlDueno
      .filter((tarjeta) => tarjeta.estado === "POR_APROBAR" || tarjeta.estado === "PLAN_LISTO")
      .map((tarjeta) => ({ tarjetaId: tarjeta.id, titulo: tarjeta.titulo })),
  };
}

/**
 * Desde cuándo (ISO) está cada tarjeta de la fila (8-dic-2026, para el aviso de 1 hora): su último cambio en el historial (así
 * un latido o una edición de la base no cuentan), o su creación. Si la lectura falla, la creación; nunca lanza.
 */
async function entradaALaFila(tarjetas: readonly { id: string; creadoEn?: Date | null }[]): Promise<Map<string, string>> {
  const desde = new Map<string, string>();
  for (const tarjeta of tarjetas) if (tarjeta.creadoEn instanceof Date) desde.set(tarjeta.id, tarjeta.creadoEn.toISOString());
  if (!tarjetas.length) return desde;
  try {
    const ultimos = await prisma.historialTarjeta.groupBy({ by: ["tarjetaId"], where: { tarjetaId: { in: tarjetas.map((tarjeta) => tarjeta.id) } }, _max: { creadoEn: true } });
    for (const fila of ultimos) if (fila._max.creadoEn) desde.set(fila.tarjetaId, fila._max.creadoEn.toISOString());
  } catch {
    // Sin el historial queda la fecha de creación.
  }
  return desde;
}

/** Cuántas flechas se leen para saber quién traba (la fila del panel solo mira 40 tarjetas; esta cuenta usa la suya). */
const MAXIMO_DE_FLECHAS = 500;

/**
 * La tarjeta en ERROR que deja más tarjetas esperando (28-nov-2026). Consulta propia y protegida: si falla (o no hay nada en
 * ERROR) queda null y el panel sale igual, como antes.
 */
async function trabaMasDeLasEnError(vivo: Awaited<ReturnType<typeof dondeTableroVivo>>, enError: readonly { id: string; numero: number | null; titulo: string }[]): Promise<TrabaMas | null> {
  if (!enError.length) return null;
  try {
    const filas = await prisma.conexionTarjeta.findMany({
      where: { esDependencia: true, tablero: vivo, origen: { borradoEn: null, estado: { not: "HECHO" } }, destino: { borradoEn: null } },
      take: MAXIMO_DE_FLECHAS,
      select: { origenId: true, destinoId: true, destino: { select: { estado: true } } },
    });
    const flechas: FlechaDeDependencia[] = filas.map((fila) => ({ origenId: fila.origenId, destinoId: fila.destinoId, estadoDestino: fila.destino?.estado ?? null }));
    const traba = quienTraba(enError, flechas);
    if (!traba) return null;
    return { tarjetaId: traba.id, numero: traba.numero, codigo: codigoDeTarjeta(traba.numero), titulo: traba.titulo, link: linkDeLaTarjeta(traba.id), esperan: traba.esperan };
  } catch {
    return null;
  }
}

/** Las 2 líneas para el dueño de una tarjeta en ERROR porque la revisión de los 4 no pasó; null si no es eso. */
export function lineasDeRevisionQueNoPaso(resultado: unknown): string | null {
  if (!resultado || typeof resultado !== "object" || Array.isArray(resultado)) return null;
  const error = (resultado as Record<string, unknown>).error;
  if (!error || typeof error !== "object" || Array.isArray(error)) return null;
  const { categoria, motivo } = error as Record<string, unknown>;
  return categoria === "revision_no_paso" && typeof motivo === "string" && motivo.trim() ? motivo.trim() : null;
}

async function hoyDelCoordinador(workspaceId: string, ahora: Date): Promise<HoyVista> {
  const { desde, hasta } = rangoDeHoyEnBogota(ahora);
  const antes = new Date(desde.getTime() - HORAS_ATRAS_PARA_EL_INICIO * 3_600_000);
  // Lo de hoy, sin los tableros archivados (tableros-archivados.ts).
  const vivo = await dondeTableroVivo({ workspaceId });
  const [historial, reparaciones] = await Promise.all([
    prisma.historialTarjeta.findMany({
      where: { tarjeta: { tablero: vivo }, origen: "TRABAJADOR", accion: "estado", creadoEn: { gte: antes, lt: hasta } },
      orderBy: { creadoEn: "asc" },
      take: 2000,
      select: { tarjetaId: true, creadoEn: true, despues: true, tarjeta: { select: { titulo: true } } },
    }),
    prisma.intentoTarjeta.findMany({
      where: { tarjeta: { tablero: vivo }, accion: "reparar", creadoEn: { gte: desde, lt: hasta } },
      select: { tarjetaId: true, creadoEn: true },
      take: 500,
    }),
  ]);
  const hoy = armarHoy(
    desde,
    hasta,
    historial.map((fila) => ({ tarjetaId: fila.tarjetaId, titulo: fila.tarjeta.titulo, creadoEn: fila.creadoEn, despues: fila.despues })),
    reparaciones,
  );
  return { ...hoy, trabajos: hoy.trabajos.slice(0, MAXIMO_DE_TRABAJOS_DE_HOY) };
}

/** "Pausado por uso de Claude hasta ..." si la pausa está activa, «pausado» y su reanudación sigue en el futuro; si no, null. */
function pausaDeUsoVigenteTexto(pausa: LatidoGuardado["pausaUso"], ajuste: { activa: boolean; umbral: number }, ahora: Date): string | null {
  if (!pausa?.pausado || !ajuste.activa) return null;
  const hora = Date.parse(pausa.reiniciaEn ?? "");
  if (!Number.isFinite(hora) || hora <= ahora.getTime()) return null;
  const texto = textoDelUsoDeClaude(pausa, ajuste);
  return texto.estado === "pausado" ? texto.texto : null;
}

/** La vista completa del panel para un negocio. Solo lee. */
export async function vistaDelCoordinador(workspaceId: string, ahora = new Date()): Promise<VistaDelCoordinador> {
  const [latido, enMarcha, hoy, ajuste] = await Promise.all([
    ultimoLatido(workspaceId),
    tarjetasEnMarcha(workspaceId, ahora),
    hoyDelCoordinador(workspaceId, ahora),
    leerPausaPorUso(workspaceId),
  ]);
  const apagado = estaApagado(latido?.recibidoEn, ahora);
  const esperas = new Map((latido?.esperas ?? []).map((espera) => [espera.tarjetaId, espera.motivo]));
  const fila = await filaDelCoordinador(workspaceId, ahora, esperas);

  // Qué hay en marcha lo dice la base; el latido agrega el detalle (dónde, modelo, intento, links).
  const delLatido = new Map((latido?.tareas ?? []).map((tarea) => [tarea.tarjetaId, tarea]));
  const tareas: TareaEnVivo[] = [];
  for (const tarjeta of enMarcha) {
    const dato = delLatido.get(tarjeta.id);
    const etapa = dato?.etapa ?? etapaDelEstado(tarjeta.estado);
    if (!etapa) continue;
    const lugar: Lugar = dato?.lugar ?? "aizen1";
    const modelo = dato?.modelo ?? null;
    tareas.push({
      tarjetaId: tarjeta.id,
      titulo: tarjeta.titulo,
      link: linkDeLaTarjeta(tarjeta.id),
      agente: dato?.agente ?? null,
      etapa,
      etapaTexto: NOMBRE_DE_LA_ETAPA[etapa],
      lugar,
      lugarTexto: lugarDelOrquestador(tarjeta, dato?.agente) ?? NOMBRE_DEL_LUGAR[lugar],
      modelo,
      modeloTexto: modelo ? `${NOMBRE_DEL_MODELO[modelo]}${dato?.modeloPedido ? " (pedido)" : ""}` : dato?.motor === "codex" ? "Codex" : null,
      inicioEn: (dato?.inicioEn ?? tarjeta.trabajoIniciadoEn?.toISOString()) ?? null,
      enQueVa: dato ? enQueVa(dato) : enQueVa({ intento: tarjeta.intentos, reparacion: tarjeta.reparaciones, reparacionDe: null }),
      linkSesion: dato?.linkSesion ?? null,
      linkWorkflow: dato?.linkWorkflow ?? null,
      pasos: pasosDeLaTarjeta({ estado: tarjeta.estado, etapa }),
      revision: etapa === "revisando" ? revisionVista(dato?.revision) : null,
    });
  }

  const carga: CargaVista | null = latido ? { ...latido.carga, semaforo: semaforoDeLaCarga(latido.carga) } : null;
  const uso = latido?.uso ?? { limiteAlcanzado: false, reiniciaEn: null, motor: null };

  // La meta de tareas trabajando a la vez (27-nov-2026): el motivo sale en vivo con lo que ya se juntó; el estado (desde
  // cuándo está por debajo y las horas de hoy) lo guarda la revisión de cada minuto y acá solo se lee.
  const [meta, estadoDeMeta] = await Promise.all([
    leerMetaTrabajando(workspaceId).catch(() => META_TRABAJANDO_POR_DEFECTO),
    leerEstadoDeMeta(workspaceId).catch(() => ({ ...ESTADO_DE_META_VACIO })),
  ]);
  const trabajando = contarTrabajando(tareas);
  const motivo =
    trabajando >= meta
      ? null
      : motivoBajoMeta({
          trabajando,
          meta,
          // `activa` y el umbral, como los tiene guardados el CRM (el interruptor del panel manda).
          pausaUso: latido?.pausaUso ? { ...latido.pausaUso, activa: ajuste.activa, umbral: ajuste.umbral } : null,
          sesionVencida: latido?.sesionClaude?.vencida === true,
          apagado,
          cupos: latido?.cupos ?? null,
          nubeLlena: null,
          aizen1Ocupado: carga?.semaforo === "rojo" || carga?.esperandoPc === true,
          esperas: await esperasConTitulos(workspaceId, latido?.esperas ?? [], [
            ...tareas,
            ...fila.siguientes,
            ...fila.bloqueadas,
            ...fila.errores.tarjetas,
            ...fila.esperandoAOtra.tarjetas,
          ]),
          dependencias: fila.esperandoAOtra.tarjetas.map((item) => ({ tarjetaId: item.tarjetaId, titulo: item.titulo, esperaA: item.esperaA?.titulo ?? "otra tarjeta" })),
          esperanAprobacion: fila.esperanAprobacion,
          errores: fila.errores.cantidad,
          candidatas: fila.siguientes.length,
        });

  return {
    generadoEn: ahora.toISOString(),
    enLinea: !apagado,
    nunca: !latido,
    ultimoLatidoEn: latido?.recibidoEn ?? null,
    nombre: latido?.nombre ?? null,
    tareas,
    carga,
    // Cada tarjeta tomable dice por qué no arranca (9-dic-2026): nunca motivo vacío ni null.
    fila: {
      siguientes: fila.siguientes.map(({ sinSenalMin, errorPrevio, ...item }) => ({
        ...item,
        motivo: motivoDeLaTarjetaDeLaFila({
          error: errorPrevio ?? null,
          sinSenalMin: sinSenalMin ?? null,
          enLinea: !apagado,
          sesionClaudeTexto: textoDeSesionClaude(latido?.sesionClaude ?? null),
          // La pausa por uso solo cuenta con el interruptor activo y mientras la reanudación esté en el futuro.
          pausaDeUsoTexto: pausaDeUsoVigenteTexto(latido?.pausaUso ?? null, ajuste, ahora),
          limiteDeUso: { alcanzado: uso.limiteAlcanzado === true, texto: textoDelUso(uso, ahora) },
          trabajando,
          meta,
        }),
      })),
      bloqueadas: fila.bloqueadas.map((item) => ({ ...item, motivo: item.motivo?.trim() || "Espera a que termine otra tarea" })),
    },
    errores: fila.errores,
    esperanTuRespuesta: fila.esperanTuRespuesta,
    esperandoAOtra: fila.esperandoAOtra,
    hoy,
    uso: { ...uso, texto: textoDelUso(uso, ahora) },
    usoDeClaude: { ...textoDelUsoDeClaude(latido?.pausaUso ?? null, ajuste), activa: ajuste.activa, umbral: ajuste.umbral, sesion: latido?.pausaUso?.sesion ?? null, semana: latido?.pausaUso?.semana ?? null, reiniciaEn: latido?.pausaUso?.reiniciaEn ?? null },
    sesionClaude: {
      vencida: latido?.sesionClaude?.vencida === true,
      desde: latido?.sesionClaude?.desde ?? null,
      texto: textoDeSesionClaude(latido?.sesionClaude ?? null),
    },
    trabajando,
    meta,
    motivoBajoMeta: motivo,
    bajoMetaDesde: motivo ? estadoDeMeta.bajoMetaDesde : null,
    horasConMetaHoy: horasConMetaDeHoy(estadoDeMeta, ahora),
    trabaMas: fila.trabaMas,
    preguntasPrevias: await medirPreguntasPrevias(workspaceId, ahora),
    decisionesFaltantes: await medirDecisionesFaltantes(workspaceId, ahora),
  };
}

/**
 * Las esperas del latido con el título de su tarjeta y el de con la que choca: primero de lo que la vista ya tiene; lo que
 * falte, con UNA consulta del mismo negocio. Si esa consulta falla, quedan los ids (el motivo sale igual).
 */
async function esperasConTitulos(workspaceId: string, esperas: readonly EsperaDelLatido[], conocidas: readonly { tarjetaId: string; titulo: string }[]): Promise<EsperaConTitulos[]> {
  if (!esperas.length) return [];
  const titulos = new Map(conocidas.map((tarjeta) => [tarjeta.tarjetaId, tarjeta.titulo]));
  const faltan = [...new Set(esperas.flatMap((espera) => [espera.tarjetaId, espera.contra]).filter((id): id is string => Boolean(id) && !titulos.has(id as string)))];
  if (faltan.length) {
    const filas = await prisma.tarjetaTablero
      .findMany({ where: { id: { in: faltan.slice(0, 40) }, tablero: { workspaceId }, borradoEn: null }, select: { id: true, titulo: true } })
      .catch(() => [] as { id: string; titulo: string }[]);
    for (const fila of filas ?? []) titulos.set(fila.id, fila.titulo);
  }
  return esperas.map((espera) => ({ ...espera, titulo: titulos.get(espera.tarjetaId) ?? null, tituloContra: espera.contra ? (titulos.get(espera.contra) ?? null) : null }));
}

const TEXTO_DEL_REVISOR: Record<EstadoDelRevisor, string> = { revisando: "revisando", aprobado: "aprobó", cambios: "pidió cambios", no_aplica: "no aplica" };

/** "Construir (Plan hecho)" / "Necesita humano en Aprobar": la línea de pasos en palabras. */
export function textoDeLosPasos(pasos: PasosVista): string {
  const actual = pasos.pasos.find((paso) => paso.clave === pasos.actual)?.nombre ?? pasos.actual;
  return pasos.necesitaHumano ? `Necesita humano en ${actual}` : actual;
}

/** "Espera tu sí" -> "espera tu sí": solo la primera letra (los nombres, como «Libro V3» o un título, quedan como están). */
const primeraEnMinuscula = (texto: string) => texto.charAt(0).toLowerCase() + texto.slice(1);

/** La misma vista en texto sencillo, para que Claude la lea por voz (herramienta MCP ver_coordinador). */
export function textoDelCoordinador(vista: VistaDelCoordinador): string {
  const ahora = new Date(vista.generadoEn).getTime();
  const lineas: string[] = [];
  // La sesión de Claude vencida va primero: es lo que tiene parado al Coordinador y lo único que el dueño tiene que hacer.
  const sesionVencida = vista.sesionClaude?.texto ?? null;
  if (sesionVencida) lineas.push(`${sesionVencida}.`);
  if (vista.nunca) lineas.push("Coordinador apagado o sin conexión: todavía no ha mandado ningún latido.");
  else if (!vista.enLinea) {
    lineas.push(`Coordinador apagado o sin conexión: el último latido fue ${haceTexto(ahora - Date.parse(vista.ultimoLatidoEn ?? ""))}. Lo siguiente es el último dato conocido.`);
  } else lineas.push("Coordinador en línea.");
  // La meta (27-nov-2026): "Trabajando 4 de 10 — pausado por el uso de Claude (96 % de 95 %)"; el motivo ya trae el "4 de 10".
  if (typeof vista.trabajando === "number" && typeof vista.meta === "number") {
    const causa = vista.motivoBajoMeta ? vista.motivoBajoMeta.replace(/\s*—\s*\d+ de \d+ trabajando\s*$/, "") : null;
    lineas.push(`Trabajando ${vista.trabajando} de ${vista.meta}${causa ? ` — ${causa}` : " (meta cumplida)"}. Hoy: ${vista.horasConMetaHoy ?? 0} h con la meta cumplida.`);
  }

  if (vista.trabaMas) {
    const { codigo, titulo, esperan, link } = vista.trabaMas;
    lineas.push(`Lo traba ${codigo ? `${codigo} ` : ""}«${titulo}» (en ERROR): esperan ${esperan} tarjeta${esperan === 1 ? "" : "s"}. ${link}`);
  }

  if (vista.tareas.length) {
    lineas.push(`Ahora mismo (${vista.tareas.length}):`);
    for (const tarea of vista.tareas) {
      const desde = tarea.inicioEn ? `, empezó ${haceTexto(ahora - Date.parse(tarea.inicioEn))}` : "";
      lineas.push(`- «${tarea.titulo}»: ${tarea.etapaTexto.toLowerCase()} en ${tarea.lugarTexto}${tarea.agente ? ` (${tarea.agente})` : ""}${tarea.modeloTexto ? ` con ${tarea.modeloTexto}` : ""}${desde}, ${tarea.enQueVa}. Paso: ${textoDeLosPasos(tarea.pasos)}.`);
      if (tarea.revision) lineas.push(`  Revisión R${tarea.revision.vuelta}: ${tarea.revision.revisores.map((revisor) => `${revisor.nombre} ${TEXTO_DEL_REVISOR[revisor.estado]}`).join(", ")}.`);
    }
  } else lineas.push("Ahora mismo no tiene ninguna tarea en marcha.");

  const carga = vista.carga;
  if (carga) {
    const partes = [
      carga.cpu !== null ? `procesador ${carga.cpu} %` : null,
      carga.memoriaUsadaGb !== null && carga.memoriaTotalGb !== null ? `memoria ${carga.memoriaUsadaGb} de ${carga.memoriaTotalGb} GB` : carga.memoriaPorciento !== null ? `memoria ${carga.memoriaPorciento} %` : null,
      carga.discoLibreGb !== null ? `disco libre ${carga.discoLibreGb} GB` : null,
    ].filter(Boolean);
    const luz = carga.semaforo === "rojo" ? "ROJO (ahogado)" : carga.semaforo === "amarillo" ? "amarillo" : carga.semaforo === "verde" ? "verde" : "sin dato";
    lineas.push(`Carga de aizen1: ${luz}${partes.length ? ` — ${partes.join(", ")}` : ""}.${carga.esperandoPc ? ` Está esperando a que el PC se desocupe${carga.motivoEspera ? ` (${carga.motivoEspera})` : ""}.` : ""}`);
  }

  if (vista.fila.siguientes.length) lineas.push(`Sigue en la fila: ${vista.fila.siguientes.map((item, i) => `${i + 1}. «${item.titulo}»${item.motivo ? ` (${item.motivo})` : ""}`).join("; ")}.`);
  else lineas.push("La fila está vacía.");
  // 8-dic-2026: las que no se planean hasta que el dueño responda, con la pregunta completa.
  const esperanRespuesta = vista.esperanTuRespuesta?.tarjetas ?? [];
  if (esperanRespuesta.length) {
    lineas.push(`Esperan tu respuesta (${vista.esperanTuRespuesta.cantidad}): ${esperanRespuesta.map((item) => `«${item.titulo}» (${primeraEnMinuscula(item.motivo ?? "espera tu respuesta")})`).join("; ")}.`);
  }
  lineas.push(`En error: ${vista.errores.cantidad}${vista.errores.cantidad ? ` — ${vista.errores.tarjetas.map((item) => `«${item.titulo}»${item.motivo ? ` (${item.motivo})` : ""}`).join("; ")}` : ""}.`);
  const { esperanTuSiFinal } = vista.esperandoAOtra;
  const enPorRevisar = esperanTuSiFinal > 0 ? ` (${esperanTuSiFinal} en Por revisar)` : "";
  lineas.push(
    `Esperando a otra: ${vista.esperandoAOtra.cantidad}${enPorRevisar}${vista.esperandoAOtra.cantidad ? ` — ${vista.esperandoAOtra.tarjetas.map((item) => `«${item.titulo}» (${item.motivo ?? "espera"}${item.esperaA ? `; parte 1: ${item.esperaA.link}` : ""})`).join("; ")}` : ""}.`,
  );
  if (vista.fila.bloqueadas.length) lineas.push(`Bloqueadas: ${vista.fila.bloqueadas.map((item) => `«${item.titulo}» (${item.motivo ? primeraEnMinuscula(item.motivo) : "espera"})`).join("; ")}.`);

  const { hoy } = vista;
  lineas.push(`Hoy: ${hoy.terminadas} terminadas, ${hoy.falladas} falladas, ${hoy.reparadas} reparadas.`);
  for (const trabajo of hoy.trabajos.slice(0, 10)) {
    lineas.push(`- «${trabajo.titulo}»: ${trabajo.resultado === "terminada" ? "terminó" : "falló"} en ${duracionTexto(trabajo.duracionMinutos)}${trabajo.reparaciones ? ` (${trabajo.reparaciones} reparación${trabajo.reparaciones === 1 ? "" : "es"})` : ""}.`);
  }
  // Con la sesión vencida, su línea (arriba) manda: el uso de Claude no se repite como motivo de la pausa.
  if (!sesionVencida) lineas.push(`${vista.usoDeClaude.texto}${vista.usoDeClaude.activa ? ` (la pausa se activa al ${vista.usoDeClaude.umbral} %)` : ""}.`);
  lineas.push(`Límite de uso: ${vista.uso.texto}.`);
  return lineas.join("\n");
}

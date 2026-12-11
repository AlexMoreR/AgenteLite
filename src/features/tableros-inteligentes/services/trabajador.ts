import { createHash, randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";

import { prisma } from "@/lib/prisma";
import { archivarAlTerminar } from "./archivadas";
import { nombreDeLaFirma } from "./aviso-de-fila";
import { codigoDeTarjeta, esEstado, PEDIDA_POR_AGENTE, type EstadoTarjetaTablero } from "./reglas";
import {
  AL_TOMAR,
  ETAPA_DEL_ESTADO,
  MINUTOS_DE_GRACIA_DEL_LATIDO,
  MINUTOS_PARA_HUERFANA,
  MOTIVO_HUERFANA,
  MOTIVO_VENCIDA,
  NOMBRE_DE_LA_ZONA,
  REPOS_DEL_TRABAJADOR,
  TOPE_DE_ESPERAS_SEGUIDAS,
  TOPE_DE_INTENTOS_REALES,
  TOPE_DE_REPARACIONES,
  cuentaComoIntentoReal,
  puedeIntentarOtraVez,
  TOPE_DE_CHOQUES_SEGUIDOS,
  TRANSICIONES_DEL_TRABAJADOR,
  categoriaDeEntrada,
  causaConEstrategia,
  causaDeEntrada,
  causaExternaDeEntrada,
  destinoDelResultado,
  TEXTO_APROBACION_HEREDADA,
  aprobacionDelDuenoEnElHistorial,
  planAprobadoPorElDuenoEnElHistorial,
  esGastoEnMetaAds,
  esperaSoloPorLaPruebaExtra,
  esperaFrenaLaSubida,
  tareaAprobadaPorElDuenoEnElHistorial,
  soloChatsOBot,
  porQueNoHeredaLaAprobacion,
  errorDeIntentoDeEntrada,
  decisionDeRecogerDeEntrada,
  accionDeFlechaDeDependencia,
  dependenciaHaceCiclo,
  esperasSeguidas,
  hechaAManoSinSubida,
  idCortoDeTarjeta,
  choquesSeguidos,
  puedeReconstruirPorChoque,
  esZona,
  estadoDeLasHijas,
  estadoTrasRecoger,
  etiquetaEsperando,
  lineaParaElDueno,
  puedeRecoger,
  recogidaDelResultado,
  estadoTrasReparar,
  detalleDeArregloDeSubida,
  intentosDeSubida,
  LINEA_SUBE_SOLO,
  TOPE_INTENTOS_DE_SUBIDA,
  estrategiaDeEntrada,
  etapaDeEntrada,
  detalleDeLaParte,
  linkDeEntrada,
  opcionesDeTomar,
  padreDeTarjetaDelCoordinador,
  areaPermitidaDeEntrada,
  motivoDeEntrada,
  sinMotivoDelCoordinador,
  partesDeEntrada,
  partidaDelResultado,
  planDeEntrada,
  puedeElTrabajador,
  puedePartir,
  puedeReparar,
  cambiosDeRepo,
  notaDeCambioDeRepo,
  puedeCambiarDeRepo,
  repoDeEntrada,
  resultadoDeEntrada,
  fraseDeLaVigilancia,
  resumenDeTresLineasDeEntrada,
  porQueDeEntrada,
  vigilanciaDeEntrada,
  resumenDeEscalada,
  reversionDeEntrada,
  tituloDeLaParte,
  unirZonas,
  vencimientoDelCandado,
  latidoDeEntrada,
  notaDeYaHecha,
  CATEGORIA_POSIBLE_REPETIDA,
  DIAS_DE_PARECIDAS,
  ESTADOS_TERMINADOS_DE_PARECIDAS,
  NOTAS_PARA_LA_OTRA,
  commitDelResultado,
  destinoDeRepetida,
  detalleConLoAgregado,
  idDeTarjetaDeEntrada,
  lineaDeRepetida,
  motivoDePosibleRepetida,
  notaDeYaHechaPor,
  parejasRevisadas,
  repetidaDeEntrada,
  tituloDeLimpieza,
  tituloDeMejorarDiseno,
  PREFIJO_MEJORAR_DISENO,
  zonasDeEntrada,
  zonasQueNoArrancanSolas,
  zonasQuePidenTuSi,
  type AccionDeIntento,
  type AccionDelTrabajador,
  type CategoriaDeIntento,
  type EtapaDelTrabajador,
  type PedidoDeTomar,
  esperaRespuestaDelDueno,
  conservarLoQueLlegoTarde,
  motivoDeRechazoDelLatido,
  MINUTOS_SIN_LATIDO,
  NOTA_DE_SESION_MUERTA,
  sinSesionesMuertas,
  esRespuestaSoloAfirmativa,
  resultadoConDudaQueSigue,
  dudasQueSiguen,
  resultadoConDudasRespondidas,
  tarjetaYaConstruida,
  tieneDudaQueSigue,
  estadoTrasResponder,
  preguntaDeLaTarjeta,
  reparacionesAlResponder,
  esperaPreguntaPrevia,
  decisionFaltanteDeEntrada,
  historialDePreguntasPrevias,
  puedePreguntarAntes,
  preguntaPreviaDeEntrada,
  resultadoConPreguntaPrevia,
  resultadoConPreguntaRespondida,
  respuestaDelDuenoDeEntrada,
  respuestaDelDuenoDelResultado,
  ALCANCE_SISTEMAS,
  esRepo,
  puedeResponderPorVoz,
  vetoDeSistemas,
  viaConHerencia,
} from "./reglas-trabajador";
import {
  archivosDeEntrada,
  frase,
  motivosDeLosArchivos,
  motivosDelResultado,
  porQueElPlanEsperaTuSi,
  porQueElPlanTienePreguntas,
  porQueFaltanCriterios,
  porQueLaTareaEsperaTuSi,
  porQueNoSeApruebaSola,
  porQueUnSupuestoEsDeNegocio,
  riesgoDelPlan,
} from "./reglas-riesgo";
import {
  TABLERO_DE_FEATURES_ID,
  TARJETA_AREA_FEATURES_ID,
  decisionDelCoordinador,
  esDeFeatures,
  gastoDeVerdadEnMetaAds,
  registroDeAprobacionFeatures,
} from "./reglas-features";
import {
  tarjetaEsDeFeatures,
  anotarAprobacionAutomatica,
  aprobacionAutomaticaPrendida,
  aprobarPlanesSoloPrendido,
  motivoDeLaAprobacionAutomatica,
  registroDeAprobacionAutomatica,
  siDelPlanPorLaRegla,
  tareaAprobadaPorElDueno,
} from "./aprobacion-automatica";
import {
  SQL_ANCESTROS,
  SQL_ARRANQUE,
  SQL_SUELTAS_DEL_COORDINADOR_A_FEATURES,
  SQL_CANDADO_DEL_NEGOCIO,
  SQL_CANDIDATAS,
  SQL_CANDIDATAS_EN_AREA,
  SQL_ES_PARTE,
  SQL_LIBERAR_SIN_LATIDO,
  SQL_MADRES_PARTIDAS,
  SQL_PASAR_HUERFANAS_A_ERROR,
  SQL_PASAR_VENCIDAS_A_ERROR,
  SQL_TOMAR_UNA,
  SQL_TOMAR_UNA_EN_AREA,
  SQL_TRABAJANDO,
} from "./sql-trabajador";
import { cerrarAlertasDeTarjeta, leerAreasDeTarjetas } from "@/features/alertas/servicios/alertas";
import { QUIEN_RELOJ_DEL_CRM, QUIEN_TRABAJADOR, linkDeLaTarjeta, personaQueAprueba, textosDelCoordinador, type ContextoTablero } from "./tableros";
import { cerrarLaMadreDeLaParte, cerrarLaMadreSiToca as cerrarMadrePartida } from "./madre-partida";
import { dondeTableroVivo } from "./tableros-archivados";

/*
  EL TRABAJADOR del Tablero IA (fase 2, 20-oct-2026): lo que hace la API /api/trabajador/tablero/*.

  El Coordinador es un PC aparte ("aizen1", siempre encendido) que pregunta cada minuto por HTTPS si
  hay algo que hacer: sin webhook ni puertos abiertos, y NADA corre en el servidor de producción.
  Entra con una CLAVE DE TRABAJADOR (Bearer aizen_trab_...) que define el negocio: solo ve y mueve
  tarjetas de ese negocio. De la clave se guarda solo la huella sha256; se muestra una vez al crearla.

  - /tomar: primero pasa a ERROR las que se le vencieron (sin latido); después, si tiene en las manos
    menos de `maxParalelo` (PLANEANDO / EN_CURSO / SUBIENDO con trabajoVenceEn vigente; 1 si no lo
    manda, como antes del 22-oct-2026), toma UNA (la que más espera, salvo las de `excluir`) de forma
    atómica, con el candado del negocio (sql-trabajador.ts).
    Una SUBIENDO pendiente va primero: la que acaba de construir y sube sola se toma enseguida.
  - /candidatas: las que tomaría, sin tomarlas. El Coordinador las mira para no juntar en paralelo dos
    del mismo repo que tocan la misma zona o módulo, ni dos subidas del mismo repo (van en `excluir`).
  - /:id/soltar la devuelve sin ERROR ni contar el intento (Claude llegó a su límite de uso, o choca con
    otra que corre): PLANEANDO -> APROBADO, EN_CURSO -> PLAN_APROBADO, SUBIENDO -> SUBIENDO pendiente.
  - /:id/repo { repo, motivo } (27-nov-2026): el Coordinador vio con git, ANTES de planear, que los archivos de la tarjeta están solo en el otro
    repo. Guarda el repo nuevo y la tarjeta sigue en PLANEANDO; nota en el historial y un intento repo_equivocado que no cuenta (tope de
    cambios compartido con cambiar-repo, 409). 400 con un repo inválido.
  - /:id/cambiar-repo { repo?, causa, origen } (27-nov-2026): el plan nombra archivos del otro repo. Con `repo` (gestion o aizencrm;
    otro, 400) se lo cambia; PLANEANDO o EN_CURSO -> APROBADO para planearla de nuevo, sin ERROR y sin reparación. Deja un intento
    "repo_equivocado" que SÍ cuenta como intento real (28-nov-2026) y su línea en el historial. 409 con TOPE_DE_CAMBIOS_DE_REPO cambios.
  - /:id/latido corre el vencimiento (de a 5 min, hasta el tope de la etapa: 20 / 90 / 45 min; construyendo en la
    nube, 180 min; en el orquestador, 24 h). Construyendo trae { lugar, sesion }: se guarda en resultado.construccion (25-oct-2026).
  - /:id/subida acepta también resumenTres { hizo, ahora, revisar } (las 3 líneas del agente; se recortan y se descartan si vienen vacías).
  - /:id/plan, /resultado, /subida y /error la mueven de estado (reglas-trabajador.ts). /resultado
    pasa a SUBIENDO (sube sola) o a POR_REVISAR (espera el sí final) según destinoDelResultado.

  Cuando algo falla (24-oct-2026, "reparar"): el Coordinador diagnostica y cada paso deja una fila en
  IntentoTarjeta (el historial de intentos de la tarjeta):
  - /:id/reparar la devuelve a la fila SIN ERROR (PLANEANDO -> APROBADO; EN_CURSO y SUBIENDO ->
    PLAN_APROBADO) y suma una reparación (tope TOPE_DE_REPARACIONES; el 4.º aviso es un /error). Además 409 «llegó al tope de 2 intentos» si,
    contando esta falla, la tarjeta ya gastó TOPE_DE_INTENTOS_REALES intentos reales desde la última escalada (reglas-trabajador.ts).
  - /:id/partir (desde PLANEANDO o EN_CURSO) crea de 2 a 4 tarjetas hijas, una tras otra (flechas de dependencia),
    y deja a la madre en su etapa sin candado ("partida, esperando a sus partes"). Se cierra sola cuando todas
    sus partes terminaron: HECHO si todas quedaron HECHO, FALLIDO si alguna quedó FALLIDO (madre-partida.ts).
  - /tomar (26-oct-2026) además cierra las madres colgadas y pasa a ERROR las HUÉRFANAS: PLANEANDO o EN_CURSO sin
    candado, sin cambios hace más de 30 min, que no esperan a sus partes (SUBIENDO pendiente no es huérfana).
  - /:id/soltar con `categoria` (esperar) y /:id/error con `categoria` (escalar) también dejan su fila.
  - /arranque (ruta aparte): lo que el negocio tenía en PLANEANDO, EN_CURSO o SUBIENDO con candado vuelve a la fila
    (la SUBIENDO, a SUBIENDO pendiente).
  - Las vencidas sin latido vuelven a la fila (SQL_PASAR_VENCIDAS_A_ERROR) en vez de ERROR (una SUBIENDO, a SUBIENDO
    pendiente), salvo las que se pasaron del tope de su etapa o las que ya esperaron TOPE_DE_ESPERAS_SEGUIDAS veces.
  - /tomar no toma una tarjeta con una dependencia sin terminar (sql-trabajador.ts).

  Cada cambio deja su fila en HistorialTarjeta con origen TRABAJADOR (quien = "trabajador:<clave>")
  y toca TableroInteligente.actualizadoEn (el refresco de la pantalla). El latido no: no cambia nada
  que se vea y llenaría el historial (uno por minuto).
*/

const PREFIJO_CLAVE = "aizen_trab_";

const huella = (clave: string) => createHash("sha256").update(clave).digest("hex");

/** Un error con su código HTTP, para que la ruta conteste bien al Coordinador. */
export class ErrorDelTrabajador extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

// ── Claves ─────────────────────────────────────────────────────────────────────────────────

/** Crea una clave y la devuelve UNA vez. Después solo queda su huella. Lo llama la pantalla (dueño). */
export async function crearClaveTrabajador(workspaceId: string, nombre: unknown) {
  const limpio = (typeof nombre === "string" ? nombre.trim() : "").slice(0, 60) || "aizen1";
  const clave = `${PREFIJO_CLAVE}${randomBytes(32).toString("hex")}`;
  const fila = await prisma.claveTrabajador.create({
    data: { workspaceId, nombre: limpio, hash: huella(clave) },
    select: { id: true, nombre: true },
  });
  return { ...fila, clave };
}

export async function listarClavesTrabajador(workspaceId: string) {
  return prisma.claveTrabajador.findMany({
    where: { workspaceId },
    orderBy: { creadoEn: "desc" },
    take: 20,
    select: { id: true, nombre: true, creadoEn: true, ultimoUsoEn: true, revocadaEn: true },
  });
}

/** Revocar = marcar revocadaEn (la fila queda: el historial la nombra). */
export async function revocarClaveTrabajador(workspaceId: string, id: unknown) {
  const hecho = await prisma.claveTrabajador.updateMany({
    where: { id: typeof id === "string" ? id : "", workspaceId, revocadaEn: null },
    data: { revocadaEn: new Date() },
  });
  if (hecho.count !== 1) throw new Error("No existe esa clave (o ya estaba revocada).");
}

export type ContextoTrabajador = { claveId: string; workspaceId: string; nombre: string };

/** A qué negocio pertenece la clave, o null si no existe o fue revocada. Anota el último uso (cada 30 s como mucho). */
export async function validarClaveTrabajador(clave: string | null | undefined): Promise<ContextoTrabajador | null> {
  if (!clave || !clave.startsWith(PREFIJO_CLAVE) || clave.length > 200) return null;
  const fila = await prisma.claveTrabajador.findUnique({
    where: { hash: huella(clave) },
    select: { id: true, workspaceId: true, nombre: true, revocadaEn: true, ultimoUsoEn: true },
  });
  if (!fila || fila.revocadaEn) return null;
  if (!fila.ultimoUsoEn || Date.now() - fila.ultimoUsoEn.getTime() > 30_000) {
    await prisma.claveTrabajador
      .update({ where: { id: fila.id }, data: { ultimoUsoEn: new Date() } })
      .catch(() => undefined);
  }
  return { claveId: fila.id, workspaceId: fila.workspaceId, nombre: fila.nombre };
}

// ── Aprobadores ────────────────────────────────────────────────────────────────────────────

export async function listarAprobadores(workspaceId: string) {
  const [aprobadores, miembros, negocio] = await Promise.all([
    prisma.aprobadorTablero.findMany({
      where: { workspaceId },
      orderBy: { creadoEn: "asc" },
      select: { id: true, userId: true, alcance: true, puedeSubir: true, user: { select: { name: true, email: true } } },
    }),
    prisma.workspaceMember.findMany({
      where: { workspaceId, isActive: true },
      orderBy: { createdAt: "asc" },
      select: { userId: true, role: true, user: { select: { name: true, email: true } } },
    }),
    prisma.workspace.findUnique({ where: { id: workspaceId }, select: { ownerId: true } }),
  ]);
  const nombre = (user: { name: string | null; email: string }) => user.name?.trim() || user.email;
  const ya = new Set(aprobadores.map((fila) => fila.userId));
  return {
    aprobadores: aprobadores.map((fila) => ({
      id: fila.id,
      userId: fila.userId,
      nombre: nombre(fila.user),
      alcance: fila.alcance,
      puedeSubir: fila.puedeSubir,
    })),
    // A quién se puede agregar: miembros activos que no son el dueño ni ya aprobadores.
    candidatos: miembros
      .filter((miembro) => miembro.role !== "OWNER" && miembro.userId !== negocio?.ownerId && !ya.has(miembro.userId))
      .map((miembro) => ({ userId: miembro.userId, nombre: nombre(miembro.user) })),
  };
}

/**
 * Agrega un miembro activo del negocio como aprobador (alcance DESARROLLO, TODO o SISTEMAS). SISTEMAS (Emanuel, periodo de
 * prueba) es idempotente: si ya es aprobador, solo le cambia el alcance y puede dar el sí final (el límite lo pone reglas-trabajador).
 */
export async function agregarAprobador(workspaceId: string, userId: unknown, alcance: unknown) {
  const id = typeof userId === "string" ? userId : "";
  const elAlcance = alcance === "TODO" ? "TODO" : alcance === ALCANCE_SISTEMAS ? ALCANCE_SISTEMAS : "DESARROLLO";
  const miembro = await prisma.workspaceMember.findFirst({ where: { workspaceId, userId: id, isActive: true }, select: { id: true } });
  if (!miembro) throw new Error("Esa persona no es miembro activo del negocio. Cuando tenga usuario, se agrega.");
  if (elAlcance === ALCANCE_SISTEMAS) {
    await prisma.aprobadorTablero.upsert({
      where: { workspaceId_userId: { workspaceId, userId: id } },
      create: { workspaceId, userId: id, alcance: ALCANCE_SISTEMAS, puedeSubir: true },
      update: { alcance: ALCANCE_SISTEMAS, puedeSubir: true },
    });
    return;
  }
  try {
    await prisma.aprobadorTablero.create({ data: { workspaceId, userId: id, alcance: elAlcance } });
  } catch (fallo) {
    if (fallo instanceof Prisma.PrismaClientKnownRequestError && fallo.code === "P2002") throw new Error("Ya es aprobador.");
    throw fallo;
  }
}

export async function quitarAprobador(workspaceId: string, id: unknown) {
  const hecho = await prisma.aprobadorTablero.deleteMany({ where: { id: typeof id === "string" ? id : "", workspaceId } });
  if (hecho.count !== 1) throw new Error("No existe ese aprobador.");
}

// ── La API del Coordinador ──────────────────────────────────────────────────────────────────

type Tx = Prisma.TransactionClient;

/**
 * La vía (pantalla / voz / automatica) de la última aprobación vigente de la tarjeta madre, para que lo que se hereda de
 * ella (partes, limpieza, causa externa) la lleve: con zona protegida /tomar la exige (CONDICION_DE_LA_VIA). {} si la madre
 * no tiene vía: no se inventa ninguna.
 */
async function viaHeredadaDe(tx: Tx, madreId: string): Promise<{ via?: string }> {
  const via = await viaConHerencia(madreId, async (id) => {
    const fila = await tx.historialTarjeta.findFirst({
      where: { tarjetaId: id, accion: "aprobar", deshechoEn: null },
      orderBy: { creadoEn: "desc" },
      select: { despues: true },
    });
    return fila?.despues ?? null;
  });
  return via ? { via } : {};
}

const quienEs = (contexto: ContextoTrabajador) => `${QUIEN_TRABAJADOR}${contexto.claveId}`;

async function anotarTrabajador(
  tx: Tx,
  contexto: ContextoTrabajador,
  tarjetaId: string,
  antes: Record<string, unknown>,
  despues: Record<string, unknown>,
) {
  // Ninguna tarjeta pasa a ERROR sin motivo en el historial (30-oct-2026): si no llegó, se dice en qué etapa estaba.
  const sinMotivo = despues.estado === "ERROR" && !(typeof despues.motivo === "string" && despues.motivo.trim());
  const etapa = ETAPA_DEL_ESTADO[antes.estado as EstadoTarjetaTablero] ?? String(antes.estado ?? "?");
  const conMotivo = sinMotivo ? { ...despues, motivo: `El Coordinador no mandó motivo (etapa ${etapa}).` } : despues;
  await tx.historialTarjeta.create({
    data: {
      tarjetaId,
      quien: quienEs(contexto),
      origen: "TRABAJADOR",
      accion: "estado",
      antes: antes as Prisma.InputJsonValue,
      despues: conMotivo as Prisma.InputJsonValue,
    },
  });
}

async function tocarTableros(tx: Tx, tableroIds: string[], ahora: Date) {
  const ids = [...new Set(tableroIds)];
  if (ids.length) await tx.tableroInteligente.updateMany({ where: { id: { in: ids } }, data: { actualizadoEn: ahora } });
}

/** Lo que el Coordinador necesita de la tarjeta para hacer su etapa. */
const SELECT_PARA_TRABAJAR = {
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

type FilaParaTrabajar = Prisma.TarjetaTableroGetPayload<{ select: typeof SELECT_PARA_TRABAJAR }>;

/** Lo que el Coordinador necesita saber de los intentos de una tarjeta (protocolo de reparación). */
type DatosDeIntentos = {
  esperasSeguidas: number;
  esParte: boolean;
  ultimosIntentos: {
    numero: number;
    etapa: string;
    categoria: string;
    causa: string;
    accion: string;
    cuentaComoIntento: boolean;
  }[];
  ultimoError: string | null;
  /** La última aprobación del plan la dio una persona (no la automática): un plan con preguntas abiertas igual se construye. */
  planAprobadoPorElDueno: boolean;
};

/** Los últimos 6 intentos (del más viejo al más nuevo), las esperas seguidas, el último error y si es una parte. */
async function datosDeIntentos(tx: Tx, fila: { id: string; tableroId: string }): Promise<DatosDeIntentos> {
  const [recientes, madre, aprobaciones] = await Promise.all([
    tx.intentoTarjeta.findMany({
      where: { tarjetaId: fila.id },
      orderBy: { numero: "desc" },
      take: 50,
      select: { numero: true, etapa: true, categoria: true, causa: true, error: true, accion: true, cuentaComoIntento: true },
    }),
    tx.$queryRawUnsafe<{ id: string }[]>(SQL_ES_PARTE, fila.tableroId, fila.id),
    tx.historialTarjeta.findMany({
      where: { tarjetaId: fila.id, accion: "aprobar", deshechoEn: null },
      orderBy: { creadoEn: "desc" },
      take: 20,
      select: { accion: true, despues: true },
    }),
  ]);
  const viejoANuevo = [...recientes].reverse();
  return {
    esperasSeguidas: esperasSeguidas(viejoANuevo),
    esParte: madre.length > 0,
    ultimosIntentos: viejoANuevo.slice(-6).map(({ error: _error, ...intento }) => {
      void _error;
      return intento;
    }),
    ultimoError: recientes.find((intento) => intento.error)?.error ?? null,
    planAprobadoPorElDueno: planAprobadoPorElDuenoEnElHistorial(aprobaciones),
  };
}

/**
 * Las madres de cada tarjeta, de la más cercana a la más lejana (SQL_ANCESTROS): el Coordinador trabaja solo las que cuelgan de
 * su área (10-nov-2026, trabajador-tablero/lib/area-permitida.mjs). Una sin madre viva queda con [].
 */
async function ancestrosDe(tx: Tx, ids: string[]): Promise<Map<string, string[]>> {
  if (!ids.length) return new Map();
  const filas = await tx.$queryRawUnsafe<{ id: string; ancestros: string[] }[]>(SQL_ANCESTROS, [...new Set(ids)]);
  return new Map(filas.map((fila) => [fila.id, fila.ancestros ?? []]));
}

function paraElTrabajador(fila: FilaParaTrabajar, intentos: DatosDeIntentos, ancestros: string[]) {
  // Regla Features (23-nov-2026): el Coordinador no frena por zona, riesgo ALTO ni preguntas abiertas; sigue con su opción
  // recomendada y sube solo. Solo el gasto de verdad en Meta Ads espera al dueño (`gastoEnMetaAds`).
  const features = esDeFeatures({ tableroId: fila.tableroId, repo: fila.repo, ancestros });
  return {
    tableroId: fila.tableroId,
    ancestros,
    features,
    // Con `features`, el motivo si la tarjeta SUBE presupuesto / prende campañas / crea gasto en Meta Ads (null si no): ese sí es de Alexander.
    gastoEnMetaAds: features ? gastoDeVerdadEnMetaAds({ titulo: fila.titulo, detalle: fila.detalle, plan: fila.plan }) : null,
    reparaciones: fila.reparaciones,
    topeReparaciones: TOPE_DE_REPARACIONES,
    esperasSeguidas: intentos.esperasSeguidas,
    esParte: intentos.esParte,
    ultimosIntentos: intentos.ultimosIntentos,
    ultimoError: intentos.ultimoError,
    // Lo que el dueño contestó a la pregunta del Coordinador (null si no hay): él sigue con eso, sin volver a preguntar.
    respuestaDelDueno: respuestaDelDuenoDelResultado(fila.resultado),
    // En Features el plan con preguntas abiertas igual se construye (como si lo hubiera aprobado el dueño).
    planAprobadoPorElDueno: intentos.planAprobadoPorElDueno || features,
    id: fila.id,
    // El número de la tarjeta (T-123): la revisión de repetidas lo necesita para saber cuál es la más vieja.
    numero: fila.numero,
    titulo: fila.titulo,
    detalle: fila.detalle,
    tablero: fila.tablero.nombre,
    estado: fila.estado,
    repo: fila.repo,
    plan: fila.plan,
    resultado: fila.resultado,
    // Las zonas que ya tiene la tarjeta son las que el dueño aprobó en la pantalla (/tomar no toma una
    // con zona si su última aprobación no fue en la pantalla): el cambio puede tocar esas, no otras.
    zonasAprobadas: fila.zonaProtegida,
    // El riesgo que lleva la tarjeta (BAJO / ALTO / null): el trabajador lo recalcula al planear.
    riesgo: fila.riesgo,
    riesgoMotivo: fila.riesgoMotivo,
    intentos: fila.intentos,
    venceEn: fila.trabajoVenceEn ? fila.trabajoVenceEn.toISOString() : null,
    // Cuándo la tomó esta sesión: el latido la devuelve como `tomadaEn` y, si no coincide, otra sesión la tiene (409).
    tomadaEn: fila.trabajoIniciadoEn ? fila.trabajoIniciadoEn.toISOString() : null,
    link: linkDeLaTarjeta(fila.id),
  };
}

export type TarjetaParaTrabajar = ReturnType<typeof paraElTrabajador>;

/**
 * El plazo de las transacciones que esperan el candado del negocio (/tomar y /arranque). Prisma trae 5 s por defecto, y
 * con el servidor recién arrancado o la base ocupada (o con /arranque sosteniendo el candado) /tomar los pasaba y fallaba
 * con "Transaction API error ... expired transaction" (26-nov-2026). `maxWait` acota la espera por una conexión libre.
 */
const PLAZO_CON_CANDADO_DEL_NEGOCIO = { maxWait: 10_000, timeout: 30_000 };

/**
 * Suelta las tarjetas del negocio cuyo candado lleva MINUTOS_SIN_LATIDO sin latido (9-dic-2026). Corre dentro de una transacción
 * que ya tiene el candado del negocio (SQL_CANDADO_DEL_NEGOCIO). Cada una vuelve a la fila sin ERROR y sin gastar el intento, con su
 * fila `sesion_muerta` («no cuenta») y la línea del historial. `quien` = quién queda en el historial.
 */
async function liberarSinLatidoEnTx(tx: Tx, quien: string, workspaceId: string, ahora: Date) {
  const sueltas = await tx.$queryRawUnsafe<{ id: string; tableroId: string; antes: string; estado: string; seguidas: number }[]>(
    SQL_LIBERAR_SIN_LATIDO,
    workspaceId,
    ahora.toISOString(),
  );
  for (const suelta of sueltas) {
    await tx.historialTarjeta.create({
      data: {
        tarjetaId: suelta.id,
        quien,
        origen: "TRABAJADOR",
        accion: "estado",
        antes: { estado: suelta.antes } as Prisma.InputJsonValue,
        despues: { estado: suelta.estado, nota: NOTA_DE_SESION_MUERTA, categoria: "sesion_muerta", seguidas: Number(suelta.seguidas) } as Prisma.InputJsonValue,
      },
    });
  }
  await tocarTableros(tx, sueltas.map((fila) => fila.tableroId), ahora);
  return sueltas;
}

/**
 * La vuelta del reloj (cada minuto): en cada negocio con tableros suelta las tarjetas con el candado sin latido, aunque el
 * Coordinador no pida nada (antes solo se soltaban en /tomar). Usa el mismo candado atómico del negocio que /tomar. Nunca
 * lanza por un negocio. Devuelve los ids soltados.
 */
export async function liberarCandadosSinLatido(ahora = new Date()): Promise<{ liberadas: string[] }> {
  const negocios = await prisma.tableroInteligente.findMany({ distinct: ["workspaceId"], select: { workspaceId: true } });
  const liberadas: string[] = [];
  for (const { workspaceId } of negocios) {
    try {
      const sueltas = await prisma.$transaction(async (tx) => {
        await tx.$queryRawUnsafe(SQL_CANDADO_DEL_NEGOCIO, workspaceId);
        return liberarSinLatidoEnTx(tx, QUIEN_RELOJ_DEL_CRM, workspaceId, ahora);
      }, PLAZO_CON_CANDADO_DEL_NEGOCIO);
      liberadas.push(...sueltas.map((fila) => fila.id));
    } catch (error) {
      console.error("[trabajador] no se pudieron soltar los candados sin latido", { workspaceId, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return { liberadas };
}

/**
 * POST /tomar. Devuelve `{ tarjeta: null, motivo }` si no hay nada (o ya tiene `maxParalelo` en las
 * manos: "ocupado"), o la tarjeta con `hacer` = planear | construir | subir. Todo en UNA transacción
 * con el candado del negocio.
 */
export async function tomarTarjeta(contexto: ContextoTrabajador, pedido: PedidoDeTomar = {}, ahora = new Date()) {
  const { maxParalelo, excluir } = opcionesDeTomar(pedido);
  // Solo Features (23-nov-2026): con el id del Área no se toma una de fuera que nunca se empezó (intentos = 0).
  const areaPermitidaId = areaPermitidaDeEntrada(pedido.areaPermitidaId);
  const iso = ahora.toISOString();
  const vence = new Date(ahora.getTime() + MINUTOS_DE_GRACIA_DEL_LATIDO * 60_000).toISOString();
  const resultado = await prisma.$transaction(async (tx) => {
    await tx.$queryRawUnsafe(SQL_CANDADO_DEL_NEGOCIO, contexto.workspaceId);

    // Primero la regla de los MINUTOS_SIN_LATIDO (la misma que usa el reloj del CRM): sin latido, vuelven a la fila sin gastar
    // intentos ni contar como espera. Lo que queda vencido es solo lo que se pasó del tope de su etapa.
    const sinLatido = await liberarSinLatidoEnTx(tx, quienEs(contexto), contexto.workspaceId, ahora);

    // Las vencidas sin latido vuelven a la fila (sueltas; una SUBIENDO, a SUBIENDO pendiente) o, si se pasaron del tope
    // o esperaron mucho, pasan a ERROR (con su fila en IntentoTarjeta).
    const vencidasODejadas = await tx.$queryRawUnsafe<{ id: string; tableroId: string; antes: string; estado: string; motivo: string | null }[]>(
      SQL_PASAR_VENCIDAS_A_ERROR,
      contexto.workspaceId,
      iso,
      MOTIVO_VENCIDA,
      iso,
      TOPE_DE_ESPERAS_SEGUIDAS,
    );
    const vencidas = vencidasODejadas.filter((fila) => fila.estado === "ERROR");
    const sueltas = vencidasODejadas.filter((fila) => fila.estado !== "ERROR");
    for (const vencida of vencidas) {
      await anotarTrabajador(tx, contexto, vencida.id, { estado: vencida.antes }, { estado: "ERROR", motivo: vencida.motivo || MOTIVO_VENCIDA });
    }
    for (const suelta of sueltas) {
      await anotarTrabajador(
        tx,
        contexto,
        suelta.id,
        { estado: suelta.antes },
        { estado: suelta.estado, nota: "el Coordinador dejó de dar señales: vuelve a la fila, sin error" },
      );
    }
    // Las madres partidas cuyas partes ya terminaron (todas HECHO, o alguna FALLIDO) se cierran: antes del 26-oct
    // solo se cerraban si todas subían, y con una parte FALLIDO quedaban colgadas en su etapa, sin candado.
    const madresCerradas: string[] = [];
    const tablerosDeLasMadres: string[] = [];
    for (const { id } of await tx.$queryRawUnsafe<{ id: string }[]>(SQL_MADRES_PARTIDAS, contexto.workspaceId)) {
      const cerrada = await cerrarMadrePartida(tx, id);
      if (!cerrada) continue;
      await anotarTrabajador(tx, contexto, cerrada.id, { estado: cerrada.antes }, { estado: cerrada.estado, nota: cerrada.nota });
      madresCerradas.push(cerrada.id);
      tablerosDeLasMadres.push(cerrada.tableroId);
    }

    // Red de seguridad: las HUÉRFANAS (PLANEANDO o EN_CURSO sin candado, sin cambios hace más de
    // MINUTOS_PARA_HUERFANA, que no esperan a sus partes) pasan a ERROR: nadie las trabaja y nunca vencerían.
    // SUBIENDO pendiente no entra: esa sí espera, a propósito, sin candado.
    const huerfanas = await tx.$queryRawUnsafe<{ id: string; tableroId: string; antes: string; motivo: string | null }[]>(
      SQL_PASAR_HUERFANAS_A_ERROR,
      contexto.workspaceId,
      iso,
      MOTIVO_HUERFANA,
      iso,
      MINUTOS_PARA_HUERFANA,
    );
    for (const huerfana of huerfanas) {
      await anotarTrabajador(tx, contexto, huerfana.id, { estado: huerfana.antes }, { estado: "ERROR", motivo: huerfana.motivo || MOTIVO_HUERFANA });
    }

    await tocarTableros(
      tx,
      [...sinLatido.map((fila) => fila.tableroId), ...vencidasODejadas.map((fila) => fila.tableroId), ...tablerosDeLasMadres, ...huerfanas.map((fila) => fila.tableroId)],
      ahora,
    );
    const avisos = {
      vencidas: vencidas.map((fila) => fila.id),
      sueltas: [...sinLatido.map((fila) => fila.id), ...sueltas.map((fila) => fila.id)],
      huerfanas: huerfanas.map((fila) => fila.id),
      madresCerradas,
    };

    const enCurso = (await tx.$queryRawUnsafe<{ id: string }[]>(SQL_TRABAJANDO, contexto.workspaceId, iso)).map((fila) => fila.id);
    if (enCurso.length >= maxParalelo) {
      return { tarjeta: null, motivo: "ocupado" as const, enCurso: enCurso[0], enLasManos: enCurso, ...avisos };
    }

    // Sin el id del Área, la consulta de siempre; con él, la misma con el filtro y el id en $6.
    const valores: unknown[] = [contexto.workspaceId, iso, [...REPOS_DEL_TRABAJADOR], vence, excluir, ...(areaPermitidaId ? [areaPermitidaId] : [])];
    const [tomada] = await tx.$queryRawUnsafe<{ id: string; tableroId: string; antes: string; estado: string }[]>(
      areaPermitidaId ? SQL_TOMAR_UNA_EN_AREA : SQL_TOMAR_UNA,
      ...valores,
    );
    if (!tomada) return { tarjeta: null, motivo: "nada" as const, ...avisos };

    await anotarTrabajador(tx, contexto, tomada.id, { estado: tomada.antes }, { estado: tomada.estado, venceEn: vence });
    await tocarTableros(tx, [tomada.tableroId], ahora);
    const fila = await tx.tarjetaTablero.findUniqueOrThrow({ where: { id: tomada.id }, select: SELECT_PARA_TRABAJAR });
    const hacer = esEstado(tomada.estado) ? ETAPA_DEL_ESTADO[tomada.estado] : undefined;
    const ancestros = (await ancestrosDe(tx, [fila.id])).get(fila.id) ?? [];
    return { tomada: { fila, ancestros }, hacer: hacer as EtapaDelTrabajador, ...avisos };
  }, PLAZO_CON_CANDADO_DEL_NEGOCIO);
  if (!("tomada" in resultado)) return resultado;
  // Los intentos y el historial se leen después del commit: es solo lectura, para el Coordinador, y así la transacción
  // dura menos y esta lectura no choca con una transacción ya vencida (falla del 26-nov-2026 tras una subida).
  const { tomada, ...resto } = resultado;
  return { tarjeta: paraElTrabajador(tomada.fila, await datosDeIntentos(prisma, tomada.fila), tomada.ancestros), ...resto };
}

/** La nota del historial cuando el arranque cuelga de Features una tarjeta suelta del Coordinador. */
const NOTA_MOVIDA_A_FEATURES = "movida dentro de Features: el Coordinador no deja tarjetas sueltas";

/**
 * POST /arranque: el Coordinador acaba de arrancar; lo que el negocio tenía en PLANEANDO, EN_CURSO o SUBIENDO con
 * candado lo tenía el proceso anterior, que murió. Vuelve a la fila (sin ERROR, sin gastar el intento) con su
 * fila en IntentoTarjeta; una SUBIENDO queda SUBIENDO pendiente (sin candado): subir es repetible desde la parte 1 del
 * 1-nov-2026 (si la rama ya está en main no la vuelve a empujar). Con el candado del negocio.
 */
export async function arranqueDelTrabajador(contexto: ContextoTrabajador, ahora = new Date()) {
  const iso = ahora.toISOString();
  return prisma.$transaction(async (tx) => {
    await tx.$queryRawUnsafe(SQL_CANDADO_DEL_NEGOCIO, contexto.workspaceId);
    const filas = await tx.$queryRawUnsafe<{ id: string; tableroId: string; antes: string; estado: string }[]>(SQL_ARRANQUE, contexto.workspaceId, iso);
    for (const fila of filas) {
      await anotarTrabajador(
        tx,
        contexto,
        fila.id,
        { estado: fila.antes },
        { estado: fila.estado, nota: "el Coordinador arrancó de nuevo: vuelve a la fila, sin error" },
      );
    }
    // Las que creó el Coordinador y quedaron sin padre pasan a colgar de Features, sin cambiarles el estado (24-nov-2026).
    const movidas = await tx.$queryRawUnsafe<{ id: string; estado: string }[]>(
      SQL_SUELTAS_DEL_COORDINADOR_A_FEATURES,
      contexto.workspaceId,
      iso,
      TARJETA_AREA_FEATURES_ID,
      TABLERO_DE_FEATURES_ID,
    );
    for (const movida of movidas) {
      await anotarTrabajador(
        tx,
        contexto,
        movida.id,
        { estado: movida.estado, padreId: null },
        { estado: movida.estado, padreId: TARJETA_AREA_FEATURES_ID, nota: NOTA_MOVIDA_A_FEATURES },
      );
    }
    await tocarTableros(tx, [...filas.map((fila) => fila.tableroId), ...(movidas.length ? [TABLERO_DE_FEATURES_ID] : [])], ahora);
    return { ok: true, sueltas: filas.map((fila) => fila.id), movidasAFeatures: movidas.map((fila) => fila.id) };
  }, PLAZO_CON_CANDADO_DEL_NEGOCIO);
}

/**
 * /reparar con `cuenta: false` y choca_con_main (31-oct-2026): main cambió mientras se construía, no es culpa de la tarea.
 * Vuelve a construir (estadoTrasReparar) desde el main más nuevo SIN sumar reparación ni gastar el intento, y deja una fila
 * "esperar" que no cuenta. Con TOPE_DE_CHOQUES_SEGUIDOS choques seguidos, 409: el Coordinador escala con /error.
 */
async function reconstruirPorChoque(contexto: ContextoTrabajador, actual: FilaParaTrabajar, cuerpo: Record<string, unknown>, ahora: Date) {
  const estado = actual.estado as EstadoTarjetaTablero;
  const vuelve = estadoTrasReparar(estado, estrategiaDeEntrada(cuerpo.estrategia));
  const etapa = etapaDeEntrada(cuerpo.etapa, estado);
  const intento: IntentoPorGuardar = {
    etapa,
    categoria: "choca_con_main",
    causa: causaDeEntrada(cuerpo.causa, sinMotivoDelCoordinador(etapa, actual.intentos, "causa")),
    error: errorDeIntentoDeEntrada(cuerpo.error),
    accion: "esperar",
    cuentaComoIntento: false,
  };
  return prisma.$transaction(async (tx) => {
    const recientes = await tx.intentoTarjeta.findMany({
      where: { tarjetaId: actual.id },
      orderBy: { numero: "desc" },
      take: 50,
      select: { categoria: true, cuentaComoIntento: true },
    });
    const choques = choquesSeguidos([...recientes].reverse());
    const tope = puedeReconstruirPorChoque(choques);
    if (tope) throw new ErrorDelTrabajador(tope, 409);
    const hecho = await tx.tarjetaTablero.updateMany({
      where: { id: actual.id, estado: actual.estado, borradoEn: null },
      data: { estado: vuelve, trabajoVenceEn: null, intentos: Math.max(0, actual.intentos - 1) },
    });
    if (hecho.count !== 1) throw new ErrorDelTrabajador("La tarjeta cambió mientras tanto.", 409);
    await anotarTrabajador(
      tx,
      contexto,
      actual.id,
      { estado },
      { estado: vuelve, nota: `choca con main (${choques + 1} de ${TOPE_DE_CHOQUES_SEGUIDOS} seguidos, no cuenta): se reconstruye desde el main más nuevo: ${intento.causa}`, categoria: intento.categoria },
    );
    await anotarIntento(tx, actual.id, intento, ahora);
    await tocarTableros(tx, [actual.tableroId], ahora);
    return { ok: true, estado: vuelve, reparaciones: actual.reparaciones, choques: choques + 1, link: linkDeLaTarjeta(actual.id) };
  });
}

/** Guarda una fila de IntentoTarjeta (el número es consecutivo por tarjeta). */
async function anotarIntento(
  tx: Tx,
  tarjetaId: string,
  datos: {
    etapa: EtapaDelTrabajador;
    categoria: CategoriaDeIntento;
    causa: string;
    error: string | null;
    accion: AccionDeIntento;
    cuentaComoIntento: boolean;
  },
  ahora: Date,
) {
  const numero = (await tx.intentoTarjeta.count({ where: { tarjetaId } })) + 1;
  await tx.intentoTarjeta.create({ data: { tarjetaId, numero, ...datos, creadoEn: ahora } });
}

type IntentoPorGuardar = Parameters<typeof anotarIntento>[2];

/** Los intentos de la tarjeta (del más viejo al más nuevo) para contar los reales: los últimos 50 alcanzan para llegar a la última escalada. */
async function intentosParaContar(tx: Pick<Tx, "intentoTarjeta">, tarjetaId: string) {
  const recientes = await tx.intentoTarjeta.findMany({
    where: { tarjetaId },
    orderBy: { numero: "desc" },
    take: 50,
    select: { accion: true, categoria: true, causa: true },
  });
  return [...recientes].reverse();
}

/**
 * Cuando una parte termina, la madre partida se cierra si ya no espera a ninguna (HECHO si todas quedaron HECHO,
 * FALLIDO si alguna quedó FALLIDO: madre-partida.ts). Deja su fila en el historial (origen TRABAJADOR).
 */
async function cerrarLaMadreSiToca(tx: Tx, contexto: ContextoTrabajador, hija: { id: string; tableroId: string }) {
  const cerrada = await cerrarLaMadreDeLaParte(tx, hija);
  if (cerrada) await anotarTrabajador(tx, contexto, cerrada.id, { estado: cerrada.antes }, { estado: cerrada.estado, nota: cerrada.nota });
}

/**
 * POST /candidatas: las que /tomar podría tomar, sin tomarlas (con su repo, zonas y plan). Con `areaPermitidaId` (23-nov-2026),
 * solo las que cuelgan de esa Área (sub-áreas incluidas) MÁS las ya empezadas (intentos > 0), filtradas antes del tope de 50.
 */
export async function candidatasDelTrabajador(contexto: ContextoTrabajador, areaPermitidaId?: unknown) {
  const area = areaPermitidaDeEntrada(areaPermitidaId);
  const valores: unknown[] = [contexto.workspaceId, [...REPOS_DEL_TRABAJADOR], ...(area ? [area] : [])];
  const filas = await prisma.$queryRawUnsafe<
    { id: string; tableroId: string; titulo: string; estado: string; repo: string; zonaProtegida: string[]; plan: string | null; desbloquea: number; prioridad: number }[]
  >(area ? SQL_CANDIDATAS_EN_AREA : SQL_CANDIDATAS, ...valores);
  const ancestros = await ancestrosDe(prisma, filas.map((fila) => fila.id));
  return {
    candidatas: filas.map((fila) => ({
      ...fila,
      ancestros: ancestros.get(fila.id) ?? [],
      hacer: esEstado(fila.estado) ? (AL_TOMAR[fila.estado]?.etapa ?? null) : null,
    })),
  };
}

/**
 * POST /errores (26-oct-2026): las tarjetas que están en ERROR (con repo de la lista), las más viejas primero, con lo que
 * el Coordinador necesita para recogerlas una vez al día: si es una parte, cuántas veces se recogió, su último error y los
 * últimos intentos. Solo lee.
 */
export async function erroresDelTrabajador(contexto: ContextoTrabajador) {
  const filas = await prisma.tarjetaTablero.findMany({
    // Las de un tablero archivado no se recogen (tableros-archivados.ts): ese tablero no reparte trabajo.
    where: { estado: "ERROR", borradoEn: null, repo: { in: [...REPOS_DEL_TRABAJADOR] }, tablero: await dondeTableroVivo(contexto) },
    orderBy: { actualizadoEn: "asc" },
    take: 50,
    select: SELECT_PARA_TRABAJAR,
  });
  const tarjetas = [];
  const ancestros = await ancestrosDe(prisma, filas.map((fila) => fila.id));
  for (const fila of filas) {
    const intentos = await datosDeIntentos(prisma, fila);
    const recogida = recogidaDelResultado(fila.resultado);
    const resultado = resultadoComoObjeto(fila.resultado);
    const error = resultadoComoObjeto(resultado.error);
    tarjetas.push({
      id: fila.id,
      tableroId: fila.tableroId,
      ancestros: ancestros.get(fila.id) ?? [],
      titulo: fila.titulo,
      detalle: fila.detalle?.slice(0, 6000) ?? "",
      repo: fila.repo,
      tablero: fila.tablero.nombre,
      plan: fila.plan,
      zonaProtegida: fila.zonaProtegida,
      riesgo: fila.riesgo,
      riesgoMotivo: fila.riesgoMotivo,
      intentos: fila.intentos,
      reparaciones: fila.reparaciones,
      esParte: intentos.esParte,
      recogidas: recogida.veces,
      ultimaRecogida: recogida.ultima,
      lineaParaElDueno: recogida.linea,
      motivo: typeof error.motivo === "string" ? error.motivo : null,
      ultimoError: intentos.ultimoError,
      respuestaDelDueno: respuestaDelDuenoDelResultado(fila.resultado),
      ultimosIntentos: intentos.ultimosIntentos,
    });
  }
  return { tarjetas };
}

/**
 * Las tarjetas POR_REVISAR que pasaron build y pruebas y a las que solo les faltaba la prueba extra de su zona (o que ya traen
 * un sí del dueño): el Coordinador las revisa de nuevo con el diff real (/:id/rescatar). Solo lee.
 * `{ tarjetas: [{ id, titulo, repo, plan, zonaProtegida, rama, base, commit, archivos, esperaPor, aprobadaPorElDueno }], paraRevisarDeNuevo }`.
 * `paraRevisarDeNuevo` (30-oct-2026): las POR_REVISAR que pasaron, cuyas zonas son solo CHATS / BOT_VENTAS y que no esperan por gasto
 * en Meta Ads, también las que tienen un envío nuevo como motivo o esperan el sí sin otro motivo (la lista de arriba las deja fuera).
 * El Coordinador las vuelve a probar él mismo y llama /:id/revisar_de_nuevo.
 */
export async function porRevisarDelTrabajador(contexto: ContextoTrabajador) {
  const filas = await prisma.tarjetaTablero.findMany({
    where: { estado: "POR_REVISAR", borradoEn: null, repo: { in: [...REPOS_DEL_TRABAJADOR] }, tablero: await dondeTableroVivo(contexto) },
    orderBy: { actualizadoEn: "asc" },
    take: 50,
    select: SELECT_PARA_TRABAJAR,
  });
  const tarjetas = [];
  const paraRevisarDeNuevo = [];
  const ancestros = await ancestrosDe(prisma, filas.map((fila) => fila.id));
  for (const fila of filas) {
    const resultado = resultadoComoObjeto(fila.resultado);
    const esperaPor = typeof resultado.esperaPor === "string" ? resultado.esperaPor : null;
    const deDonde = { tableroId: fila.tableroId, ancestros: ancestros.get(fila.id) ?? [] };
    if (resultado.paso === true && soloChatsOBot(fila.zonaProtegida) && !esGastoEnMetaAds(esperaPor)) {
      paraRevisarDeNuevo.push({
        id: fila.id,
        ...deDonde,
        titulo: fila.titulo,
        repo: fila.repo,
        zonaProtegida: fila.zonaProtegida,
        paso: true,
        rama: typeof resultado.rama === "string" ? resultado.rama : null,
        base: typeof resultado.base === "string" ? resultado.base : null,
        commit: typeof resultado.commit === "string" ? resultado.commit : null,
        esperaPor,
      });
    }
    // Solo las que pasaron todo y sin zona que pida el sí.
    if (resultado.paso !== true || zonasQuePidenTuSi(fila.zonaProtegida).length) continue;
    const historial = await prisma.historialTarjeta.findMany({ where: { tarjetaId: fila.id, accion: "aprobar" }, select: { accion: true, despues: true }, take: 100 });
    const aprobada = aprobacionDelDuenoEnElHistorial(historial);
    // Un solo sí de verdad (1-nov-2026): con el sí humano, el motivo del Coordinador ya no la deja esperando (salvo gasto en
    // Meta Ads, dinero de una tarea sin sí a mano o una zona que falló). Sin sí humano, solo la que esperaba la prueba extra.
    if (esperaPor && !esperaSoloPorLaPruebaExtra(esperaPor) && (!aprobada || esperaFrenaLaSubida(esperaPor, tareaAprobadaPorElDuenoEnElHistorial(historial)))) continue;
    // Sin sí del dueño y sin motivo de la prueba extra: espera su sí por otra causa (riesgo, repo que no sube solo): no se toca.
    if (!esperaPor && !aprobada) continue;
    tarjetas.push({
      id: fila.id,
      ...deDonde,
      titulo: fila.titulo,
      detalle: fila.detalle?.slice(0, 6000) ?? "",
      repo: fila.repo,
      plan: fila.plan,
      zonaProtegida: fila.zonaProtegida,
      rama: typeof resultado.rama === "string" ? resultado.rama : null,
      base: typeof resultado.base === "string" ? resultado.base : null,
      commit: typeof resultado.commit === "string" ? resultado.commit : null,
      archivos: Array.isArray(resultado.archivos) ? resultado.archivos : [],
      esperaPor,
      aprobadaPorElDueno: aprobada,
      migracionDestructiva: Array.isArray(resultado.migracionDestructiva) ? resultado.migracionDestructiva : [],
      riesgo: fila.riesgo,
    });
  }
  return { tarjetas, paraRevisarDeNuevo };
}

/**
 * POST /:id/rescatar (desde POR_REVISAR): el Coordinador volvió a mirar el cambio con el diff real. `sube: true` con su
 * `confirmacion` (la frase de la prueba extra que escribió él): pasa a SUBIENDO (pendiente), con la misma vigilancia de 30
 * minutos. `sube: false` con `motivo`: sigue POR_REVISAR y el motivo queda en el resultado (por ejemplo, un envío nuevo en chats).
 * El CRM vuelve a comprobar lo suyo: que haya pasado todo, que ninguna zona pida el sí, que no toque dinero ni gasto en Meta Ads.
 */
async function rescatarTarjeta(contexto: ContextoTrabajador, actual: FilaParaTrabajar, cuerpo: Record<string, unknown>, ahora: Date) {
  const previo = resultadoComoObjeto(actual.resultado);
  if (previo.paso !== true) throw new ErrorDelTrabajador("Solo se rescata una tarjeta que pasó build y pruebas.", 409);
  const zonaQuePide = zonasQuePidenTuSi(actual.zonaProtegida);
  if (zonaQuePide.length) throw new ErrorDelTrabajador(`La zona ${zonaQuePide.join(", ")} espera el sí del dueño.`, 409);
  const esperaPor = typeof previo.esperaPor === "string" ? previo.esperaPor : null;
  const historial = await prisma.historialTarjeta.findMany({ where: { tarjetaId: actual.id, accion: "aprobar" }, select: { accion: true, despues: true }, take: 100 });
  const conSiHumano = aprobacionDelDuenoEnElHistorial(historial);
  const tareaAprobada = tareaAprobadaPorElDuenoEnElHistorial(historial);
  // Un solo sí de verdad (1-nov-2026): con el sí humano, el motivo que dejó el Coordinador ya no frena; solo el gasto en Meta
  // Ads, el dinero de una tarea sin sí a mano o una prueba extra de zona que falló (esperaFrenaLaSubida).
  if (esperaPor && !esperaSoloPorLaPruebaExtra(esperaPor) && (!conSiHumano || esperaFrenaLaSubida(esperaPor, tareaAprobada))) {
    throw new ErrorDelTrabajador(`Espera el sí del dueño: ${esperaPor}.`, 409);
  }

  if (cuerpo.sube !== true) {
    const motivo = motivoDeEntrada(cuerpo.motivo);
    return prisma.$transaction(async (tx) => {
      const hecho = await tx.tarjetaTablero.updateMany({
        where: { id: actual.id, estado: "POR_REVISAR", borradoEn: null },
        data: { resultado: { ...previo, esperaPor: motivo } as Prisma.InputJsonValue },
      });
      if (hecho.count !== 1) throw new ErrorDelTrabajador("La tarjeta cambió mientras tanto.", 409);
      await anotarTrabajador(tx, contexto, actual.id, { estado: actual.estado }, { estado: "POR_REVISAR", nota: `revisada de nuevo, sigue esperando tu sí (${motivo})` });
      await tocarTableros(tx, [actual.tableroId], ahora);
      return { ok: true, estado: "POR_REVISAR" as const, sube: false, link: linkDeLaTarjeta(actual.id) };
    });
  }

  const confirmacion = typeof cuerpo.confirmacion === "string" ? cuerpo.confirmacion.trim().slice(0, 300) : "";
  if (!confirmacion) throw new ErrorDelTrabajador("Falta la confirmación de la prueba extra.", 400);
  const migracion = Array.isArray(previo.migracionDestructiva) ? (previo.migracionDestructiva as unknown[]) : [];
  if (migracion.length) throw new ErrorDelTrabajador("La migración tiene cambios destructivos: espera el sí del dueño.", 409);
  const plan = porQueElPlanEsperaTuSi(actual.plan ?? "", { tareaAprobadaPorElDueno: tareaAprobada });
  if (plan) throw new ErrorDelTrabajador(`Espera el sí del dueño: ${plan}.`, 409);
  // Con la tarea aprobada a mano, el dinero de Gestión no pide otro sí (un solo sí, 1-nov-2026).
  const dinero = tareaAprobada ? undefined : motivosDeLosArchivos(Array.isArray(previo.archivos) ? (previo.archivos as string[]) : []).find((motivo) => motivo.startsWith("toca dinero"));
  if (dinero) throw new ErrorDelTrabajador(`Espera el sí del dueño: el cambio ${dinero}.`, 409);
  const tarea = porQueLaTareaEsperaTuSi({ titulo: actual.titulo, detalle: actual.detalle, zonaProtegida: [], zonasQueEsperan: [] });
  // Con dinero o gasto en Meta Ads en el texto de la tarea solo sube si el dueño ya dio su sí.
  if (tarea && !conSiHumano) throw new ErrorDelTrabajador(`Espera el sí del dueño: ${tarea}.`, 409);

  const { esperaPor: _quitada, ...sinEspera } = previo;
  void _quitada;
  const pruebas = typeof previo.pruebas === "string" ? previo.pruebas : "";
  return prisma.$transaction(async (tx) => {
    const hecho = await tx.tarjetaTablero.updateMany({
      where: { id: actual.id, estado: "POR_REVISAR", borradoEn: null },
      data: {
        estado: "SUBIENDO",
        trabajoVenceEn: null,
        resultado: { ...sinEspera, subeSolo: true, pruebas: `${pruebas}${pruebas ? "\n" : ""}${confirmacion}`.slice(0, 6000) } as Prisma.InputJsonValue,
      },
    });
    if (hecho.count !== 1) throw new ErrorDelTrabajador("La tarjeta cambió mientras tanto.", 409);
    await anotarTrabajador(tx, contexto, actual.id, { estado: actual.estado }, { estado: "SUBIENDO", nota: `revisada de nuevo por el Coordinador, sube sola (${confirmacion})` });
    await tocarTableros(tx, [actual.tableroId], ahora);
    return { ok: true, estado: "SUBIENDO" as const, sube: true, link: linkDeLaTarjeta(actual.id) };
  });
}

/**
 * POST /:id/revisar_de_nuevo (desde POR_REVISAR, 30-oct-2026): saca a una tarjeta de CHATS / BOT_VENTAS que ya esperaba el sí
 * del dueño. `subeSolo: true` -> SUBIENDO pendiente (sin candado, la toma enseguida y la vigila 30 min; sus zonasAprobadas
 * salen de sus zonas al tomarla); `subeSolo: false` -> ERROR con "construido, no sube: <motivo>". Solo vale si pasó la
 * construcción, todas sus zonas son CHATS o BOT_VENTAS y no espera por gasto en Meta Ads; si no, 409 y no cambia nada.
 * Con `subeSolo: true` acepta además `commit` y `base` (sha de la rama después del rebase del Coordinador y de main en ese momento) y
 * guarda las `pruebas` en el resultado: así subir() sabe que la rama actualizada ya se compiló y probó y no la manda de vuelta a la nube.
 */
async function revisarDeNuevo(contexto: ContextoTrabajador, actual: FilaParaTrabajar, cuerpo: Record<string, unknown>, ahora: Date) {
  if (typeof cuerpo.subeSolo !== "boolean") throw new ErrorDelTrabajador("Falta subeSolo (sí o no).", 400);
  const previo = resultadoComoObjeto(actual.resultado);
  if (previo.paso !== true) throw new ErrorDelTrabajador("Solo se revisa de nuevo una tarjeta que pasó build y pruebas.", 409);
  if (!soloChatsOBot(actual.zonaProtegida)) throw new ErrorDelTrabajador("Solo vale para tarjetas cuyas zonas son CHATS o BOT_VENTAS.", 409);
  const esperaPor = typeof previo.esperaPor === "string" ? previo.esperaPor : null;
  const historial = await prisma.historialTarjeta.findMany({ where: { tarjetaId: actual.id, accion: "aprobar" }, select: { accion: true, despues: true }, take: 100 });
  const tareaAprobada = tareaAprobadaPorElDuenoEnElHistorial(historial);
  if (esGastoEnMetaAds(esperaPor)) throw new ErrorDelTrabajador(`Espera el sí del dueño: ${esperaPor}.`, 409);
  const pruebas = Array.isArray(cuerpo.pruebas)
    ? cuerpo.pruebas.filter((texto): texto is string => typeof texto === "string" && texto.trim().length > 0).slice(0, 20).map((texto) => texto.trim().slice(0, 300))
    : [];
  const sube = cuerpo.subeSolo;
  const shaDe = (valor: unknown, nombre: string) => {
    if (valor === undefined || valor === null) return null;
    if (typeof valor !== "string" || !/^[0-9a-f]{7,40}$/i.test(valor)) throw new ErrorDelTrabajador(`${nombre} no es un commit válido.`, 400);
    return valor;
  };
  const commit = shaDe(cuerpo.commit, "commit");
  const base = shaDe(cuerpo.base, "base");
  if (sube) {
    // Lo mismo que comprueba rescatar: los cambios destructivos y el dinero de una tarea sin sí a mano siguen esperando al dueño.
    const migracion = Array.isArray(previo.migracionDestructiva) ? (previo.migracionDestructiva as unknown[]) : [];
    if (migracion.length) throw new ErrorDelTrabajador("La migración tiene cambios destructivos: espera el sí del dueño.", 409);
    const plan = porQueElPlanEsperaTuSi(actual.plan ?? "", { tareaAprobadaPorElDueno: tareaAprobada });
    if (plan) throw new ErrorDelTrabajador(`Espera el sí del dueño: ${plan}.`, 409);
    const dinero = tareaAprobada ? undefined : motivosDeLosArchivos(Array.isArray(previo.archivos) ? (previo.archivos as string[]) : []).find((m) => m.startsWith("toca dinero"));
    if (dinero) throw new ErrorDelTrabajador(`Espera el sí del dueño: el cambio ${dinero}.`, 409);
    const tarea = porQueLaTareaEsperaTuSi({ titulo: actual.titulo, detalle: actual.detalle, zonaProtegida: [], zonasQueEsperan: [] });
    if (tarea && !aprobacionDelDuenoEnElHistorial(historial)) throw new ErrorDelTrabajador(`Espera el sí del dueño: ${tarea}.`, 409);
  }
  const motivoDelCuerpo = typeof cuerpo.motivo === "string" && cuerpo.motivo.trim() ? cuerpo.motivo : null;
  const motivo = sube ? null : `construido, no sube: ${motivoDeEntrada(motivoDelCuerpo ?? esperaPor ?? "el Coordinador no la dejó subir sola")}`.slice(0, 600);
  const vuelve: EstadoTarjetaTablero = sube ? "SUBIENDO" : "ERROR";
  const resultado = sube
    ? (() => {
        const { esperaPor: _quitada, ...sinEspera } = previo;
        void _quitada;
        const antes = typeof previo.pruebas === "string" ? previo.pruebas : "";
        return {
          ...sinEspera,
          subeSolo: true,
          ...(commit ? { commit } : {}),
          ...(base ? { base } : {}),
          // Lo nuevo primero: las pruebas de antes del rebase quedan debajo y son las que se recortan.
          ...(pruebas.length ? { pruebas: `${pruebas.join("\n")}${antes ? `\n${antes}` : ""}`.slice(0, 6000) } : {}),
        };
      })()
    : { ...previo, error: { motivo, en: "POR_REVISAR", cuando: ahora.toISOString() } };
  return prisma.$transaction(async (tx) => {
    const hecho = await tx.tarjetaTablero.updateMany({
      where: { id: actual.id, estado: "POR_REVISAR", borradoEn: null },
      data: { estado: vuelve, trabajoVenceEn: null, resultado: resultado as Prisma.InputJsonValue },
    });
    if (hecho.count !== 1) throw new ErrorDelTrabajador("La tarjeta cambió mientras tanto.", 409);
    await anotarTrabajador(
      tx,
      contexto,
      actual.id,
      { estado: actual.estado },
      {
        estado: vuelve,
        nota: sube ? "revisada de nuevo por el Coordinador, sube sola (zona CHATS / BOT_VENTAS)" : motivo,
        ...(pruebas.length ? { pruebas } : {}),
      },
    );
    await tocarTableros(tx, [actual.tableroId], ahora);
    return { ok: true, estado: vuelve, sube, link: linkDeLaTarjeta(actual.id) };
  });
}

/** Una tarjeta de ESTE negocio, o 404. */
async function tarjetaDelTrabajador(contexto: ContextoTrabajador, tarjetaId: string) {
  const fila = await prisma.tarjetaTablero.findFirst({
    where: { id: tarjetaId, tablero: { workspaceId: contexto.workspaceId }, borradoEn: null },
    select: SELECT_PARA_TRABAJAR,
  });
  if (!fila) throw new ErrorDelTrabajador("No existe esa tarjeta en este negocio.", 404);
  return fila;
}

const resultadoComoObjeto = (valor: unknown) =>
  valor && typeof valor === "object" && !Array.isArray(valor) ? (valor as Record<string, unknown>) : {};

/**
 * POST /:id/<accion>. `cuerpo` es el JSON que mandó el Coordinador. Cada acción mueve la tarjeta solo
 * desde su estado (si no, 409) y condicionada a ese estado (dos llamadas a la vez no pisan nada).
 */
export async function accionDelTrabajador(
  contexto: ContextoTrabajador,
  tarjetaId: string,
  accion: AccionDelTrabajador,
  cuerpo: Record<string, unknown>,
  ahora = new Date(),
) {
  if (!(accion in TRANSICIONES_DEL_TRABAJADOR)) throw new ErrorDelTrabajador("Esa acción no existe.", 404);
  const actual = await tarjetaDelTrabajador(contexto, tarjetaId);
  const estado = actual.estado as EstadoTarjetaTablero;
  // Una duda que sigue (sigueCon) se puede responder con la tarjeta en cualquier estado.
  const veredicto = accion === "responder" && tieneDudaQueSigue(actual.resultado) ? null : puedeElTrabajador(accion, estado);
  if (veredicto) throw new ErrorDelTrabajador(veredicto, 409);

  if (accion === "latido") {
    const etapa = ETAPA_DEL_ESTADO[estado];
    // Una tarjeta ya soltada, vencida, sin latido hace 10 min o tomada por otra sesión (`tomadaEn` distinto): 409, y esa sesión se corta.
    const rechazo = motivoDeRechazoDelLatido(actual, ahora, cuerpo.tomadaEn);
    if (rechazo || !etapa || !actual.trabajoIniciadoEn) throw new ErrorDelTrabajador(rechazo ?? "El candado de esta tarjeta ya se soltó: corta la sesión.", 409);
    // Construyendo, el latido dice dónde (aizen1, nube u orquestador) y el link de la sesión de la nube. En la nube el tope
    // es de 180 min (no 90) y en el orquestador de 24 h, y la tarjeta muestra "La está construyendo Claude en la nube… Ver la sesión".
    const { lugar, linkSesion } = latidoDeEntrada(cuerpo);
    const venceEn = vencimientoDelCandado(etapa, actual.trabajoIniciadoEn, ahora, etapa === "construir" ? lugar : null);
    const previo = resultadoComoObjeto(actual.resultado);
    const construccionAntes = resultadoComoObjeto(previo.construccion);
    const cambiaConstruccion = etapa === "construir" && lugar !== null && (construccionAntes.lugar !== lugar || (construccionAntes.linkSesion ?? null) !== linkSesion);
    // En la misma operación atómica: sigue siendo la misma toma, el candado no venció y no pasaron MINUTOS_SIN_LATIDO desde el último latido.
    const limiteSinLatido = new Date(ahora.getTime() - MINUTOS_SIN_LATIDO * 60_000);
    const hecho = await prisma.tarjetaTablero.updateMany({
      where: {
        id: actual.id,
        estado: actual.estado,
        borradoEn: null,
        trabajoIniciadoEn: actual.trabajoIniciadoEn,
        trabajoVenceEn: { gt: ahora },
        OR: [{ ultimoLatidoEn: { gt: limiteSinLatido } }, { ultimoLatidoEn: null, trabajoIniciadoEn: { gt: limiteSinLatido } }],
      },
      data: {
        trabajoVenceEn: venceEn,
        ultimoLatidoEn: ahora,
        ...(cambiaConstruccion ? { resultado: { ...previo, construccion: { lugar, linkSesion } } as Prisma.InputJsonValue } : {}),
      },
    });
    if (hecho.count !== 1) throw new ErrorDelTrabajador("La tarjeta cambió mientras tanto (se soltó o la tiene otra sesión): corta la sesión.", 409);
    // Lo único visible que cambia un latido: dónde se construye y el link de la sesión (una o dos veces por tarjeta).
    if (cambiaConstruccion) await prisma.tableroInteligente.updateMany({ where: { id: actual.tableroId }, data: { actualizadoEn: ahora } });
    return { ok: true, venceEn: venceEn.toISOString(), topeAlcanzado: venceEn.getTime() < ahora.getTime() + MINUTOS_DE_GRACIA_DEL_LATIDO * 60_000 };
  }

  if (accion === "soltar") {
    // Claude llegó a su límite de uso o choca con otra que corre: vuelve a esperar su turno, sin ERROR y
    // sin gastar el intento (una SUBIENDO queda pendiente, como recién aprobada). Excepción (28-nov-2026): con una categoría que
    // cuenta (nube_sin_acceso_repo, coordinador_cortado…) que completa el tope de TOPE_DE_INTENTOS_REALES, pasa a ERROR.
    const vuelve: EstadoTarjetaTablero = estado === "PLANEANDO" ? "APROBADO" : estado === "EN_CURSO" ? "PLAN_APROBADO" : "SUBIENDO";
    const motivo = motivoDeEntrada(cuerpo.motivo ?? "El Coordinador la soltó para reintentarla después.");
    // Con `categoria` queda una fila de intentos: esperar (la fila no gasta el intento de la tarjeta, pero la categoría puede contar como intento real).
    const categoria = categoriaDeEntrada(cuerpo.categoria);
    const intento: IntentoPorGuardar | null = categoria
      ? {
          etapa: etapaDeEntrada(cuerpo.etapa, estado),
          categoria,
          causa: causaDeEntrada(cuerpo.causa, causaDeEntrada(motivo)),
          error: errorDeIntentoDeEntrada(cuerpo.error),
          accion: "esperar",
          cuentaComoIntento: false,
        }
      : null;
    // ¿Esta vuelta es el intento real que completa el tope? Entonces no vuelve a la fila: ERROR con la explicación.
    const topeDeSoltar = intento && cuentaComoIntentoReal(intento) ? puedeIntentarOtraVez(await intentosParaContar(prisma, actual.id)) : null;
    if (intento && topeDeSoltar) {
      const previo = resultadoComoObjeto(actual.resultado);
      const motivoDelTope = motivoDeEntrada(`llegó al tope de ${TOPE_DE_INTENTOS_REALES} intentos: ${intento.causa}`);
      const error = { motivo: motivoDelTope, en: estado, cuando: ahora.toISOString(), categoria: intento.categoria, causa: intento.causa };
      return prisma.$transaction(async (tx) => {
        const hecho = await tx.tarjetaTablero.updateMany({
          where: { id: actual.id, estado: actual.estado, borradoEn: null },
          data: { estado: "ERROR", trabajoVenceEn: null, resultado: { ...previo, error } as Prisma.InputJsonValue },
        });
        if (hecho.count !== 1) throw new ErrorDelTrabajador("La tarjeta cambió mientras tanto.", 409);
        await anotarTrabajador(tx, contexto, actual.id, { estado }, { estado: "ERROR", nota: motivoDelTope, categoria: intento.categoria, motivo: motivoDelTope });
        // La fila es una escalada que cuenta: de ahí empieza la cuenta cuando el dueño pulse Reintentar.
        await anotarIntento(tx, actual.id, { ...intento, accion: "escalar", cuentaComoIntento: true }, ahora);
        await tocarTableros(tx, [actual.tableroId], ahora);
        return { ok: true, estado: "ERROR", tope: true, motivo: motivoDelTope, link: linkDeLaTarjeta(actual.id) };
      });
    }
    return prisma.$transaction(async (tx) => {
      const hecho = await tx.tarjetaTablero.updateMany({
        where: { id: actual.id, estado: actual.estado, borradoEn: null },
        data: { estado: vuelve, trabajoVenceEn: null, intentos: Math.max(0, actual.intentos - 1) },
      });
      if (hecho.count !== 1) throw new ErrorDelTrabajador("La tarjeta cambió mientras tanto.", 409);
      // 27-nov-2026: el porqué de la decisión (causa, qué cambia, por qué es distinto) queda en el historial si llegó.
      const porQue = porQueDeEntrada(cuerpo.porQue);
      await anotarTrabajador(tx, contexto, actual.id, { estado }, { estado: vuelve, nota: `soltada sin error: ${motivo}`, ...(porQue ? { porQue } : {}) });
      if (intento) await anotarIntento(tx, actual.id, intento, ahora);
      await tocarTableros(tx, [actual.tableroId], ahora);
      return { ok: true, estado: vuelve, link: linkDeLaTarjeta(actual.id) };
    });
  }

  if (accion === "cambiar-repo") {
    // El plan nombra archivos del otro repo: se le cambia el repo (si llegó) y vuelve a APROBADO para planearla otra vez, sin
    // ERROR y sin sumar reparación. Desde el 28-nov-2026 su fila cuenta como intento real (intentosReales). Tope propio:
    // TOPE_DE_CAMBIOS_DE_REPO cambios por tarjeta.
    let nuevo: string | null;
    try {
      nuevo = repoDeEntrada(cuerpo.repo) ?? null;
    } catch (fallo) {
      throw new ErrorDelTrabajador(fallo instanceof Error ? fallo.message : "Ese repo no existe.", 400);
    }
    const anteriores = await prisma.intentoTarjeta.findMany({
      where: { tarjetaId: actual.id, categoria: "repo_equivocado" },
      select: { categoria: true, causa: true },
    });
    const tope = puedeCambiarDeRepo(cambiosDeRepo(anteriores));
    if (tope) throw new ErrorDelTrabajador(tope, 409);
    const cambia = nuevo !== null && nuevo !== actual.repo;
    const causa = causaDeEntrada(cuerpo.causa);
    const origen = typeof cuerpo.origen === "string" ? cuerpo.origen.replace(/\s+/g, " ").trim().slice(0, 100) : "";
    const nota = notaDeCambioDeRepo(actual.repo, cambia ? nuevo : null, causa);
    const vuelve: EstadoTarjetaTablero = "APROBADO";
    const intento: IntentoPorGuardar = {
      etapa: etapaDeEntrada(cuerpo.etapa, estado),
      categoria: "repo_equivocado",
      causa: causaDeEntrada(nota),
      error: null,
      accion: "esperar",
      cuentaComoIntento: true,
    };
    return prisma.$transaction(async (tx) => {
      const hecho = await tx.tarjetaTablero.updateMany({
        where: { id: actual.id, estado: actual.estado, borradoEn: null },
        data: { estado: vuelve, trabajoVenceEn: null, intentos: Math.max(0, actual.intentos - 1), ...(cambia ? { repo: nuevo } : {}) },
      });
      if (hecho.count !== 1) throw new ErrorDelTrabajador("La tarjeta cambió mientras tanto.", 409);
      await anotarTrabajador(
        tx,
        contexto,
        actual.id,
        { estado, ...(cambia ? { repo: actual.repo } : {}) },
        { estado: vuelve, nota, categoria: "repo_equivocado", ...(cambia ? { repo: nuevo } : {}), ...(origen ? { origen } : {}) },
      );
      await anotarIntento(tx, actual.id, intento, ahora);
      await tocarTableros(tx, [actual.tableroId], ahora);
      return { ok: true, estado: vuelve, repo: cambia ? nuevo : actual.repo, cambio: cambia, link: linkDeLaTarjeta(actual.id) };
    });
  }

  if (accion === "repo") {
    // Repo correcto ANTES de planear (27-nov-2026): el Coordinador vio con git que los archivos de la tarjeta están solo en el otro
    // repo. Se guarda el repo nuevo y la tarjeta SIGUE en PLANEANDO (el Coordinador planea en ese repo en la misma sesión). Deja un
    // intento repo_equivocado que no cuenta: comparte el tope de cambios con "cambiar-repo".
    let nuevo: string | null;
    try {
      nuevo = repoDeEntrada(cuerpo.repo) ?? null;
    } catch (fallo) {
      throw new ErrorDelTrabajador(fallo instanceof Error ? fallo.message : "Ese repo no existe.", 400);
    }
    if (!nuevo) throw new ErrorDelTrabajador("Falta el repo nuevo.", 400);
    if (nuevo === actual.repo) return { ok: true, estado, repo: actual.repo, cambio: false, link: linkDeLaTarjeta(actual.id) };
    const anteriores = await prisma.intentoTarjeta.findMany({
      where: { tarjetaId: actual.id, categoria: "repo_equivocado" },
      select: { categoria: true, causa: true },
    });
    const tope = puedeCambiarDeRepo(cambiosDeRepo(anteriores));
    if (tope) throw new ErrorDelTrabajador(tope, 409);
    const motivo = causaDeEntrada(cuerpo.motivo);
    const nota = `El Coordinador cambió el repo de ${actual.repo ?? "sin repo"} a ${nuevo}: ${motivo}`;
    const intento: IntentoPorGuardar = {
      etapa: "planear",
      categoria: "repo_equivocado",
      causa: causaDeEntrada(notaDeCambioDeRepo(actual.repo, nuevo, motivo)),
      error: null,
      accion: "esperar",
      cuentaComoIntento: false,
    };
    return prisma.$transaction(async (tx) => {
      const hecho = await tx.tarjetaTablero.updateMany({
        where: { id: actual.id, estado: actual.estado, borradoEn: null },
        data: { repo: nuevo },
      });
      if (hecho.count !== 1) throw new ErrorDelTrabajador("La tarjeta cambió mientras tanto.", 409);
      await anotarTrabajador(tx, contexto, actual.id, { estado, repo: actual.repo }, { estado, repo: nuevo, nota, categoria: "repo_equivocado" });
      await anotarIntento(tx, actual.id, intento, ahora);
      await tocarTableros(tx, [actual.tableroId], ahora);
      return { ok: true, estado, repo: nuevo, cambio: true, link: linkDeLaTarjeta(actual.id) };
    });
  }

  if (accion === "reparar" && cuerpo.cuenta === false && categoriaDeEntrada(cuerpo.categoria) === "choca_con_main") {
    return reconstruirPorChoque(contexto, actual, cuerpo, ahora);
  }

  if (accion === "reparar") {
    // Algo falló y el Coordinador sabe la causa: vuelve a la fila sin ERROR y suma una reparación.
    const tope = puedeReparar(actual.reparaciones);
    if (tope) throw new ErrorDelTrabajador(tope, 409);
    // Con la estrategia plan_nuevo vuelve a APROBADO: se planea otra vez con el main de hoy (estadoTrasReparar).
    const vuelve = estadoTrasReparar(estado, estrategiaDeEntrada(cuerpo.estrategia));
    const etapa = etapaDeEntrada(cuerpo.etapa, estado);
    const intento: IntentoPorGuardar = {
      etapa,
      categoria: categoriaDeEntrada(cuerpo.categoria) ?? "otra",
      causa: causaConEstrategia(causaDeEntrada(cuerpo.causa, sinMotivoDelCoordinador(etapa, actual.intentos, "causa")), estrategiaDeEntrada(cuerpo.estrategia)),
      error: errorDeIntentoDeEntrada(cuerpo.error),
      accion: "reparar",
      cuentaComoIntento: true,
    };
    // Tope de intentos reales (28-nov-2026): con la falla de ahora, el segundo intento real ya no se repara: se escala.
    const topeReal = cuentaComoIntentoReal(intento) ? puedeIntentarOtraVez(await intentosParaContar(prisma, actual.id)) : null;
    if (topeReal) throw new ErrorDelTrabajador(topeReal, 409);
    return prisma.$transaction(async (tx) => {
      const hecho = await tx.tarjetaTablero.updateMany({
        where: { id: actual.id, estado: actual.estado, reparaciones: actual.reparaciones, borradoEn: null },
        data: { estado: vuelve, trabajoVenceEn: null, reparaciones: { increment: 1 } },
      });
      if (hecho.count !== 1) throw new ErrorDelTrabajador("La tarjeta cambió mientras tanto.", 409);
      const reparaciones = actual.reparaciones + 1;
      const porQue = porQueDeEntrada(cuerpo.porQue);
      await anotarTrabajador(
        tx,
        contexto,
        actual.id,
        { estado },
        {
          estado: vuelve,
          nota: `reparación ${reparaciones} de ${TOPE_DE_REPARACIONES}: ${intento.causa}`,
          categoria: intento.categoria,
          // 27-nov-2026: la causa en una frase, qué cambia y por qué es distinto del intento anterior (ver_historial_tarjeta).
          ...(porQue ? { porQue } : {}),
        },
      );
      await anotarIntento(tx, actual.id, intento, ahora);
      await tocarTableros(tx, [actual.tableroId], ahora);
      return { ok: true, estado: vuelve, reparaciones, link: linkDeLaTarjeta(actual.id) };
    });
  }

  if (accion === "responder") return responderTarjeta(contexto, actual, cuerpo, ahora);
  if (accion === "preguntar") return preguntarAntesDePlanear(contexto, actual, cuerpo, ahora);
  if (accion === "decision-faltante") return anotarDecisionFaltante(contexto, actual, cuerpo, ahora);
  if (accion === "partir") return partirTarjeta(contexto, actual, cuerpo, ahora);
  if (accion === "depender") return ponerDependencias(contexto, actual, cuerpo, ahora);
  if (accion === "limpieza") return pedirLimpieza(contexto, actual, cuerpo, ahora);
  if (accion === "mejorar-diseno") return pedirMejorarDiseno(contexto, actual, cuerpo, ahora);
  if (accion === "causa-externa") return pedirCausaExterna(contexto, actual, cuerpo, ahora);
  if (accion === "recoger") return recogerTarjeta(contexto, actual, cuerpo, ahora);
  if (accion === "rescatar") return rescatarTarjeta(contexto, actual, cuerpo, ahora);
  if (accion === "revisar_de_nuevo") return revisarDeNuevo(contexto, actual, cuerpo, ahora);
  if (accion === "parecidas") return tarjetasParecidas(contexto, actual, ahora);
  if (accion === "repetida") return marcarRepetida(contexto, actual, cuerpo, ahora);

  let a = TRANSICIONES_DEL_TRABAJADOR[accion].a as EstadoTarjetaTablero;
  const previo = resultadoComoObjeto(actual.resultado);
  const datos: Prisma.TarjetaTableroUpdateManyMutationInput = { estado: a, trabajoVenceEn: null };
  const despues: Record<string, unknown> = { estado: a };
  // El plan de una tarjeta BAJO que se aprueba solo: se anota como una aprobación aparte (abajo).
  let aprobacionDelPlan: ReturnType<typeof registroDeAprobacionAutomatica> | ReturnType<typeof registroDeAprobacionFeatures> | null = null;
  // true si ese plan se aprobó por la regla del dueño (24-oct) y no por el riesgo BAJO.
  let reglaDelDueno = false;
  // Regla Features (23-nov): el plan se aprobó por la regla de Features; `decisionDeFeatures` = la nota de la opción recomendada.
  let reglaDeFeatures = false;
  let decisionDeFeatures: string | null = null;
  // La fila de intentos que deja una escalada (/error con categoria).
  let intentoPorGuardar: IntentoPorGuardar | null = null;
  // "ya-hecha" con repetidaDe: la otra tarjeta que ya lo hizo (recibe una fila en su historial).
  let hechaPor: OtraTarjeta | null = null;
  // Las zonas protegidas que marca el Coordinador (el cambio toca esas rutas): se suman, nunca se quitan.
  const marcarZonas = () => {
    const zonas = zonasDeEntrada(cuerpo.zonaProtegida);
    const final = zonas?.length ? unirZonas(actual.zonaProtegida, zonas) : actual.zonaProtegida;
    if (zonas?.length) {
      datos.zonaProtegida = final;
      despues.zonaProtegida = final;
    }
    return final;
  };

  try {
    if (accion === "plan") {
      const plan = planDeEntrada(cuerpo.plan);
      datos.plan = plan;
      // Un plan nuevo deja atrás el resultado (y el error) de un intento anterior.
      // Salvo la respuesta del dueño a una pregunta del Coordinador: esa se conserva.
      const conservado = { ...(previo.respuestaDelDueno ? { respuestaDelDueno: previo.respuestaDelDueno } : {}), ...historialDePreguntasPrevias(previo) };
      datos.resultado = Object.keys(conservado).length ? (conservado as unknown as Prisma.InputJsonValue) : Prisma.DbNull;
      despues.plan = plan;
      // Segunda revisión de riesgo: el CRM lee el plan (su línea RIESGO, la zona, la migración y los archivos).
      // Una tarjeta BAJO sigue BAJO solo si el plan lo confirma; si no, sube a ALTO y espera al dueño.
      const revision = riesgoDelPlan(plan);
      // Regla del dueño (24-oct): con "Aprobar planes solo" prendido, el plan espera su sí solo si toca dinero de Gestión
      // o gasto en Meta Ads. Una tarjeta con zona protegida también espera: /tomar exige que su plan se apruebe en la
      // pantalla, así que aprobarlo solo la dejaría parada en PLAN_APROBADO sin que nadie lo vea. Desde el 25-oct, CHATS y BOT_VENTAS
      // arrancan solas (ZONAS_QUE_ARRANCAN_SOLAS): su plan se aprueba solo igual que el de cualquier otra tarjeta.
      // Un solo sí (30-oct): si el dueño ya aprobó la tarea (pantalla o voz), el dinero de Gestión no pide otro sí al plan.
      // Regla Features (23-nov-2026): el plan pasa solo a construir (riesgo ALTO, zona o preguntas abiertas no lo frenan: queda
      // escrita la decisión del Coordinador). Solo espera si SUBE gasto de verdad en Meta Ads (gastoDeVerdadEnMetaAds, no menciones).
      const deFeatures = await tarjetaEsDeFeatures(prisma, actual);
      const planesSolos = deFeatures || (await aprobarPlanesSoloPrendido(contexto.workspaceId));
      let esperaPorRegla: string | null = null;
      let motivoPorRegla = "el plan no toca dinero de Gestión ni gasto en Meta Ads";
      if (deFeatures) {
        esperaPorRegla = gastoDeVerdadEnMetaAds({ plan, titulo: actual.titulo, detalle: actual.detalle });
        motivoPorRegla = "cuelga del área Features: plan aprobado solo (regla del dueño 23-nov)";
      } else if (planesSolos && zonasQueNoArrancanSolas(actual.zonaProtegida).length) {
        esperaPorRegla = `tiene zona protegida (${zonasQueNoArrancanSolas(actual.zonaProtegida).join(", ")}): su plan se aprueba en la pantalla`;
      } else if (planesSolos) {
        const si = siDelPlanPorLaRegla(plan, await tareaAprobadaPorElDueno(actual.id, contexto.workspaceId));
        esperaPorRegla = si.espera;
        if (si.espera === null) motivoPorRegla = si.motivo;
      }
      if (actual.riesgo === "BAJO") {
        const motivos = revision.motivosAlto;
        if (motivos.length) {
          datos.riesgo = "ALTO";
          datos.riesgoMotivo = frase(motivos).slice(0, 300);
          datos.riesgoPor = "TRABAJADOR";
          despues.riesgo = "ALTO";
          despues.riesgoMotivo = datos.riesgoMotivo;
          despues.nota = `plan listo: el riesgo subió a ALTO, espera tu sí (${datos.riesgoMotivo})`;
        } else {
          if (revision.motivoDeclarado) {
            datos.riesgoMotivo = revision.motivoDeclarado.slice(0, 300);
            datos.riesgoPor = "TRABAJADOR";
          }
          // Sigue BAJO y sin zona protegida: el plan se aprueba solo (con el interruptor prendido).
          // También se repasa el texto de la tarjeta (título y detalle) por si cambió desde que se marcó BAJO.
          const prendido = await aprobacionAutomaticaPrendida(contexto.workspaceId);
          const noSola = porQueNoSeApruebaSola({
            titulo: actual.titulo,
            detalle: actual.detalle,
            repo: actual.repo,
            zonaProtegida: actual.zonaProtegida,
            riesgo: actual.riesgo,
            prendido,
          });
          // 29-oct-2026: un plan con preguntas abiertas, sin criterios de aceptación o con un supuesto de negocio no se
          // aprueba solo, aunque sea BAJO.
          const preguntas = porQueElPlanTienePreguntas(plan) ?? porQueFaltanCriterios(plan) ?? porQueUnSupuestoEsDeNegocio(plan);
          if (preguntas && !deFeatures) despues.nota = `plan listo, espera tu sí (${preguntas})`;
          if (!deFeatures && !noSola && !esperaPorRegla && !preguntas) {
            const motivo = motivoDeLaAprobacionAutomatica(revision.motivoDeclarado ?? actual.riesgoMotivo);
            aprobacionDelPlan = registroDeAprobacionAutomatica({ estado: "PLAN_APROBADO", momento: "plan", motivo });
            a = "PLAN_APROBADO";
            datos.estado = a;
          }
        }
      }
      // Regla del dueño (24-oct): aprobada la tarea, el plan pasa solo a construir. Excepción: el plan toca gasto en
      // Meta Ads, o dinero de Gestión sin que el dueño haya aprobado la tarea (queda PLAN_LISTO con el motivo). Con el
      // interruptor apagado, todo como antes.
      if (!aprobacionDelPlan && planesSolos) {
        if (esperaPorRegla) {
          despues.nota = `plan listo, espera tu sí (${esperaPorRegla})`;
          if (actual.riesgoPor !== "DUENO") {
            datos.riesgo = "ALTO";
            datos.riesgoMotivo = esperaPorRegla.slice(0, 300);
            datos.riesgoPor = "TRABAJADOR";
            despues.riesgo = "ALTO";
            despues.riesgoMotivo = datos.riesgoMotivo;
          }
        } else if (deFeatures) {
          aprobacionDelPlan = registroDeAprobacionFeatures({ estado: "PLAN_APROBADO", momento: "plan", motivo: motivoPorRegla });
          reglaDeFeatures = true;
          // El riesgo ya quedó escrito en la tarjeta (arriba). Si el plan trae riesgo ALTO o preguntas abiertas, la opción
          // recomendada del Coordinador queda escrita al final del plan (visible en la tarjeta) y en el historial.
          const riesgoFinal = (typeof datos.riesgo === "string" ? datos.riesgo : null) ?? actual.riesgo ?? (revision.motivosAlto.length ? "ALTO" : null);
          const decision = decisionDelCoordinador(plan, riesgoFinal);
          if (decision) {
            datos.plan = `${plan.trimEnd()}\n\n${decision}`;
            despues.plan = datos.plan;
            decisionDeFeatures = decision;
          }
          a = "PLAN_APROBADO";
          datos.estado = a;
        } else {
          aprobacionDelPlan = registroDeAprobacionAutomatica({
            estado: "PLAN_APROBADO",
            momento: "plan",
            motivo: motivoPorRegla,
            regla: "dueno-24-oct",
          });
          reglaDelDueno = true;
          a = "PLAN_APROBADO";
          datos.estado = a;
        }
      }
    } else if (accion === "resultado") {
      const resultado = resultadoDeEntrada(cuerpo);
      const zonas = marcarZonas();
      // Última revisión de riesgo: los archivos que de verdad cambió y su migración. Una tarjeta BAJO que
      // toca algo de riesgo alto pasa a ALTO y no sube sola (espera el sí del dueño).
      let subeSolo = resultado.subeSolo;
      if (actual.riesgo === "BAJO") {
        const motivos = motivosDelResultado({
          // La lista completa del cuerpo (hasta 300): lo que se guarda en el resultado se recorta a 100.
          archivos: archivosDeEntrada(cuerpo.archivos),
          migracionDestructiva: resultado.migracionDestructiva ?? null,
          zonaProtegida: zonas,
        });
        if (motivos.length) {
          subeSolo = false;
          datos.riesgo = "ALTO";
          datos.riesgoMotivo = frase(motivos).slice(0, 300);
          datos.riesgoPor = "TRABAJADOR";
          despues.riesgo = "ALTO";
          despues.riesgoMotivo = datos.riesgoMotivo;
        }
      }
      // Regla del dueño (27-oct): el sí que ya dio vale aunque la tarea se reconstruya. Salvo dinero, gasto en Meta Ads,
      // un motivo del Coordinador para esperar (envío nuevo en chats...) o un riesgo que subió a ALTO con este resultado.
      let aprobacionHeredada = false;
      // Un solo sí de verdad (1-nov-2026): el sí humano a la TAREA decide si el dinero o el gasto en Meta Ads la frenan.
      const historial = resultado.paso
        ? await prisma.historialTarjeta.findMany({ where: { tarjetaId: actual.id, accion: "aprobar" }, select: { accion: true, despues: true }, take: 100 })
        : [];
      const tareaAprobadaPorElDueno = tareaAprobadaPorElDuenoEnElHistorial(historial);
      // Regla Features (23-nov-2026): sin "sí final". Si pasó las pruebas, sube sola en todas las zonas (aunque el riesgo haya
      // subido a ALTO: queda escrito). Solo esperan el gasto de verdad en Meta Ads y una migración destructiva.
      const deFeatures = await tarjetaEsDeFeatures(prisma, actual);
      const gastoEnMetaAds = deFeatures
        ? gastoDeVerdadEnMetaAds({ plan: actual.plan, titulo: actual.titulo, detalle: actual.detalle, esperaPor: resultado.esperaPor ?? null, archivos: archivosDeEntrada(cuerpo.archivos) })
        : null;
      if (deFeatures && resultado.paso) subeSolo = true;
      if (resultado.paso && !subeSolo && datos.riesgo === undefined) {
        aprobacionHeredada =
          porQueNoHeredaLaAprobacion({
            historial,
            titulo: actual.titulo,
            detalle: actual.detalle,
            plan: actual.plan,
            esperaPor: resultado.esperaPor ?? null,
            migracionDestructiva: resultado.migracionDestructiva ?? null,
          }) === null;
      }
      // Sube sola (SUBIENDO pendiente, la toma enseguida) o, solo por dinero sin sí humano o una zona que falló, POR_REVISAR.
      a = destinoDelResultado({
        paso: resultado.paso,
        subeSolo,
        zonaProtegida: zonas,
        aprobacionHeredada,
        esperaPor: resultado.esperaPor ?? null,
        tareaAprobadaPorElDueno,
        migracionDestructiva: resultado.migracionDestructiva ?? null,
        features: deFeatures,
        gastoEnMetaAds,
      });
      datos.estado = a;
      despues.estado = a;
      // CHATS / BOT_VENTAS que construyó bien y no puede subir sola: ERROR con el motivo en una línea (no espera el sí del dueño).
      let motivoDeError: string | null = null;
      if (a === "ERROR") {
        motivoDeError = `construido, no sube: ${resultado.esperaPor || datos.riesgoMotivo || "el Coordinador no la dejó subir sola"}`.slice(0, 600);
      }
      // Features: lo que espera el sí de Alexander (gasto de verdad en Meta Ads) lo dice con su motivo; lo que sube no arrastra el motivo del Coordinador.
      if (deFeatures && a === "POR_REVISAR" && gastoEnMetaAds && !resultado.esperaPor) resultado.esperaPor = gastoEnMetaAds.slice(0, 300);
      if (deFeatures && a === "SUBIENDO") delete resultado.esperaPor;
      // Lo que queda guardado dice lo que de verdad pasó: si el riesgo subió a ALTO, ya no "sube solo".
      if (a === "SUBIENDO" && aprobacionHeredada) {
        subeSolo = true;
        delete resultado.esperaPor;
      }
      resultado.subeSolo = subeSolo;
      // Mismo formato que deja /error: { motivo, en, cuando }.
      // También se conserva el historial de preguntas previas: si se perdiera, el tope de rondas volvería a cero.
      const conRespuesta = { ...resultado, ...(previo.respuestaDelDueno ? { respuestaDelDueno: previo.respuestaDelDueno } : {}), ...historialDePreguntasPrevias(previo) };
      const resultadoGuardado = motivoDeError ? { ...conRespuesta, error: { motivo: motivoDeError, en: estado, cuando: ahora.toISOString() } } : conRespuesta;
      datos.resultado = resultadoGuardado as unknown as Prisma.InputJsonValue;
      despues.resultado = resultadoGuardado;
      const zonasQueSuben = zonas.filter((zona) => !zonasQuePidenTuSi([zona]).length);
      despues.nota =
        motivoDeError
          ? motivoDeError
          : a === "SUBIENDO" && aprobacionHeredada
          ? TEXTO_APROBACION_HEREDADA
          : a === "SUBIENDO" && deFeatures
          ? "construido, sube solo (regla Features: sin sí final; vigilancia de 30 min y reversión sola si falla)"
          : a === "SUBIENDO"
          ? zonasQueSuben.length
            ? `construido, sube solo (zona ${zonasQueSuben.map((zona) => (esZona(zona) ? NOMBRE_DE_LA_ZONA[zona] : zona)).join(", ")})`
            : "construido, sube solo"
          : resultado.esperaPor
            ? `construido, espera tu sí (${resultado.esperaPor})`
            : zonas.length
              ? `construido, espera tu sí (zona ${zonas.map((zona) => (esZona(zona) ? NOMBRE_DE_LA_ZONA[zona] : zona)).join(", ")})`
              : "construido, espera tu sí";
    } else if (accion === "subida") {
      const resumenTres = resumenDeTresLineasDeEntrada(cuerpo.resumenTres);
      const subida = {
        commit: typeof cuerpo.commit === "string" ? cuerpo.commit.trim().slice(0, 80) : null,
        version: typeof cuerpo.version === "string" ? cuerpo.version.trim().slice(0, 120) : null,
        linkCommit: linkDeEntrada(cuerpo.linkCommit),
        cuando: ahora.toISOString(),
        // Las 3 líneas del agente (qué se hizo, qué se ve ahora, qué revisar juntos); sin ellas, la subida queda como antes.
        ...(resumenTres ? { resumenTres } : {}),
      };
      // La subida es una etapa que terminó bien: la cuenta de sesiones muertas seguidas vuelve a 0.
      const { error: _errorViejo, ...conMuertes } = previo;
      void _errorViejo;
      const sinError = sinSesionesMuertas(conMuertes);
      datos.resultado = { ...sinError, subida } as Prisma.InputJsonValue;
      despues.subida = subida;
      // Las zonas que suben solas (bot, Meta Ads, libro V3) se vigilan 30 min: el Coordinador manda lo que vio.
      const vigilancia = vigilanciaDeEntrada(cuerpo.vigilancia);
      if (vigilancia) {
        datos.resultado = { ...sinError, subida: { ...subida, vigilancia, resumenVigilancia: fraseDeLaVigilancia(vigilancia) } } as Prisma.InputJsonValue;
        despues.vigilancia = vigilancia;
      }
      despues.nota = `subido a main, commit ${subida.commit?.slice(0, 10) ?? "?"}; en producción, versión ${subida.version?.slice(0, 10) ?? "?"}`;
    } else if (accion === "ya-hecha") {
      // Ya estaba en main (el Coordinador comprobó el commit con git): HECHO con la nota, sin pedirle nada al dueño.
      const commit = typeof cuerpo.commit === "string" ? cuerpo.commit.trim().slice(0, 40) : "";
      if (!/^[0-9a-f]{7,40}$/i.test(commit)) throw new ErrorDelTrabajador("Falta el commit de main donde ya estaba hecho.", 400);
      const motivo = typeof cuerpo.motivo === "string" ? cuerpo.motivo.trim().slice(0, 300) : "";
      // repetidaDe (27-nov-2026): lo hizo otra tarjeta del mismo tablero. La línea dice cuál y la otra recibe una fila en su historial.
      if (cuerpo.repetidaDe !== undefined && cuerpo.repetidaDe !== null) {
        const otraId = idDeTarjetaDeEntrada(cuerpo.repetidaDe);
        if (!otraId || otraId === actual.id) throw new ErrorDelTrabajador("repetidaDe tiene que ser el id de otra tarjeta.", 400);
        hechaPor = await otraDelMismoTablero(prisma, actual, otraId);
      }
      const yaEstabaHecho = {
        commit,
        motivo,
        nota: hechaPor ? notaDeYaHechaPor(hechaPor.numero, commit) : notaDeYaHecha(commit),
        cuando: ahora.toISOString(),
        ...(hechaPor ? { repetidaDe: { id: hechaPor.id, numero: hechaPor.numero } } : {}),
      };
      const { error: _errorViejo, ...sinError } = previo;
      void _errorViejo;
      datos.resultado = { ...sinError, yaEstabaHecho } as Prisma.InputJsonValue;
      despues.yaEstabaHecho = yaEstabaHecho;
      despues.nota = motivo ? `${yaEstabaHecho.nota}: ${motivo}` : yaEstabaHecho.nota;
    } else if (accion === "error") {
      // Con `categoria` es una escalada del protocolo de reparación: el motivo es el resumen de máximo 3 líneas
      // para el dueño, y queda una fila de intentos (escalar, cuenta como intento) con el error técnico.
      const categoria = categoriaDeEntrada(cuerpo.categoria);
      // Sin motivo (30-oct-2026): queda "El Coordinador no mandó motivo (etapa X, intento N)", nunca vacío ni sin datos.
      const sinMotivo = sinMotivoDelCoordinador(etapaDeEntrada(cuerpo.etapa, estado), actual.intentos);
      const motivo = categoria ? resumenDeEscalada(cuerpo.motivo ?? cuerpo.resumen, sinMotivo) : motivoDeEntrada(cuerpo.motivo, sinMotivo);
      const reversion = reversionDeEntrada(cuerpo.reversion);
      const causa = categoria ? causaDeEntrada(cuerpo.causa, causaDeEntrada(motivo)) : null;
      const error = {
        motivo,
        en: estado,
        cuando: ahora.toISOString(),
        ...(categoria ? { categoria, causa } : {}),
        // 25-nov-2026 (parte 4): una falla repetida que llegó a su tope (3 intentos distintos): avisos-al-dueno.ts deja una sola
        // alerta, solo en la página (esSubidaAgotada).
        ...(categoria && cuerpo.agotado === true ? { agotado: true } : {}),
        ...(reversion ? { reversion } : {}),
      };
      datos.resultado = { ...previo, error } as Prisma.InputJsonValue;
      if (categoria && causa) {
        intentoPorGuardar = {
          etapa: etapaDeEntrada(cuerpo.etapa, estado),
          categoria,
          causa,
          error: errorDeIntentoDeEntrada(cuerpo.error),
          accion: "escalar",
          cuentaComoIntento: true,
        };
      }
      despues.motivo = motivo;
      if (reversion) despues.reversion = reversion;
      // 27-nov-2026: el porqué de la escalada (causa, qué cambia, por qué es distinto) queda en el historial si llegó.
      const porQue = porQueDeEntrada(cuerpo.porQue);
      if (porQue) despues.porQue = porQue;
      // Si el cambio toca una zona protegida, el Coordinador la marca: se aprueba solo en la pantalla.
      marcarZonas();
    }
  } catch (fallo) {
    if (fallo instanceof ErrorDelTrabajador) throw fallo;
    throw new ErrorDelTrabajador(fallo instanceof Error ? fallo.message : "Datos inválidos.", 400);
  }

  const respuesta = await prisma.$transaction(async (tx) => {
    // Una respuesta del dueño (o una duda que sigue) que llegó mientras se armaba este resultado no se pierde.
    const nuevoResultado = datos.resultado as unknown;
    if (nuevoResultado && typeof nuevoResultado === "object" && !Array.isArray(nuevoResultado)) {
      const fresca = await tx.tarjetaTablero.findFirst({ where: { id: actual.id }, select: { resultado: true } });
      if (fresca) datos.resultado = conservarLoQueLlegoTarde(nuevoResultado as Record<string, unknown>, fresca.resultado) as Prisma.InputJsonValue;
    }
    const hecho = await tx.tarjetaTablero.updateMany({
      // Condicionado también al riesgo que se leyó: si el dueño lo cambió un instante antes, no se pisa.
      where: {
        id: actual.id,
        estado: actual.estado,
        riesgo: actual.riesgo,
        borradoEn: null,
        // Si el plan se aprueba solo, que nadie haya tocado el texto ni las zonas desde que se revisó.
        ...(aprobacionDelPlan ? { titulo: actual.titulo, detalle: actual.detalle, zonaProtegida: { equals: actual.zonaProtegida } } : {}),
      },
      data: datos,
    });
    if (hecho.count !== 1) throw new ErrorDelTrabajador("La tarjeta cambió mientras tanto.", 409);
    if (aprobacionDelPlan) {
      // El plan queda PLAN_LISTO un instante y se aprueba solo: quedan las dos filas en el historial.
      despues.estado = "PLAN_LISTO";
      despues.nota = reglaDeFeatures
        ? `plan listo, se aprueba solo (regla Features 23-nov)${decisionDeFeatures ? `. ${decisionDeFeatures}` : ""}`
        : reglaDelDueno
          ? "plan listo, se aprueba solo (regla del dueño 24-oct)"
          : "plan listo, se aprueba solo (riesgo BAJO)";
    }
    await anotarTrabajador(tx, contexto, actual.id, { estado }, despues);
    if (aprobacionDelPlan) await anotarAprobacionAutomatica(tx, actual.id, { estado: "PLAN_LISTO" }, aprobacionDelPlan);
    if (intentoPorGuardar) await anotarIntento(tx, actual.id, intentoPorGuardar, ahora);
    if (hechaPor) await anotarEnLaOtra(tx, contexto, hechaPor, { nota: NOTAS_PARA_LA_OTRA.yaHecha(actual.numero), yaHechaPor: actual.numero });
    // Una parte que sube puede ser la última: entonces la madre se cierra (HECHO, o FALLIDO si otra parte quedó fallida).
    if (accion === "subida" || accion === "ya-hecha") await cerrarLaMadreSiToca(tx, contexto, actual);
    await tocarTableros(tx, [actual.tableroId], ahora);
    return { ok: true, estado: a, link: linkDeLaTarjeta(actual.id) };
  });
  // Subida o ya-hecha: la tarjeta quedó HECHO y sale del tablero en este momento (8-nov-2026), ya guardada y fuera de
  // la transacción. Nunca lanza: si falla, el reloj la recoge al minuto siguiente (archivadas.ts).
  if (respuesta.estado === "HECHO") await archivarAlTerminar(actual.id);
  return respuesta;
}

/**
 * POST /:id/partir (desde EN_CURSO): la tarjeta es muy grande y el Coordinador la divide en 2 a 4 partes.
 * Crea una hija por parte (mismo tablero, tipo, repo, área, zona protegida y riesgo; PLAN_APROBADO, con el
 * detalle de la parte como plan), unidas en orden por flechas de dependencia (parte 1 -> parte 2 -> ...).
 * Cuelgan de la madre si su tipo lo permite y, si no, del mismo padre de la madre; en el tablero de Features, si la madre no
 * está dentro de Features, cuelgan de Features (padreDeTarjetaDelCoordinador: nunca sueltas). Heredan la aprobación
 * (con zona protegida, /tomar exige una aprobación hecha en la pantalla). La madre queda EN_CURSO sin
 * candado (nadie la toma) y se cierra sola cuando terminan todas: HECHO, o FALLIDO si alguna falló (cerrarLaMadreSiToca).
 */
async function partirTarjeta(
  contexto: ContextoTrabajador,
  actual: FilaParaTrabajar,
  cuerpo: Record<string, unknown>,
  ahora: Date,
  desdeError = false,
) {
  let partes: ReturnType<typeof partesDeEntrada>;
  try {
    partes = partesDeEntrada(cuerpo.partes);
  } catch (fallo) {
    throw new ErrorDelTrabajador(fallo instanceof Error ? fallo.message : "Partes inválidas.", 400);
  }
  const [esParte] = await prisma.$queryRawUnsafe<{ id: string }[]>(SQL_ES_PARTE, actual.tableroId, actual.id);
  const veredicto = puedePartir({ yaPartida: Boolean(partidaDelResultado(actual.resultado)), esParte: Boolean(esParte) });
  if (veredicto) throw new ErrorDelTrabajador(veredicto, 409);
  const causa = causaDeEntrada(cuerpo.causa);
  // Dónde queda la madre: donde estaba (PLANEANDO o EN_CURSO, sin candado). Una que estaba en ERROR (se recoge) vuelve a
  // EN_CURSO si ya tenía plan y a PLANEANDO si no: así las hijas quedan "por planear" o "por construir" según el caso.
  const estadoActual = actual.estado as EstadoTarjetaTablero;
  const estadoDeLaMadre: EstadoTarjetaTablero = desdeError ? (actual.plan?.trim() ? "EN_CURSO" : "PLANEANDO") : estadoActual;
  const estadoDeLasPartes = estadoDeLasHijas(estadoDeLaMadre);
  const intento: IntentoPorGuardar = {
    etapa: etapaDeEntrada(cuerpo.etapa, estadoDeLaMadre),
    categoria: categoriaDeEntrada(cuerpo.categoria) ?? "tarea_muy_grande",
    causa,
    error: errorDeIntentoDeEntrada(cuerpo.error),
    accion: "partir",
    cuentaComoIntento: false,
  };

  return prisma.$transaction(async (tx) => {
    const madre = await tx.tarjetaTablero.findFirst({
      where: { id: actual.id, estado: actual.estado, borradoEn: null },
      select: { tipoId: true, area: true, padreId: true, creadoPor: true, orden: true, resultado: true, pedidaPor: true, pedidaPorNombre: true },
    });
    if (!madre) throw new ErrorDelTrabajador("La tarjeta cambió mientras tanto.", 409);
    // ¿Su tipo deja que una tarjeta del mismo tipo cuelgue de ella? Si no, las hijas cuelgan del padre de la madre.
    const puedeColgarDeLaMadre = Boolean(
      await tx.tipoTarjetaPadre.findUnique({
        where: { tipoId_tipoPadreId: { tipoId: madre.tipoId, tipoPadreId: madre.tipoId } },
        select: { tipoId: true },
      }),
    );
    // Nunca sueltas (24-nov-2026): en el tablero de Features, si la madre no está dentro de Features, las partes cuelgan de Features.
    const padreId = padreDeTarjetaDelCoordinador({
      caso: "parte",
      tableroId: actual.tableroId,
      idDeLaOriginal: actual.id,
      padreDeLaOriginal: madre.padreId,
      ancestrosDeLaOriginal: (await ancestrosDe(tx, [actual.id])).get(actual.id) ?? [],
      padreDeLaParte: puedeColgarDeLaMadre ? actual.id : madre.padreId,
    });
    // Con zona protegida, /tomar exige la vía de la última aprobación (CONDICION_DE_LA_VIA): las partes llevan la de la madre.
    const conZona = actual.zonaProtegida.length > 0;
    const viaDeLaMadre = await viaHeredadaDe(tx, actual.id);

    const hijas: string[] = [];
    for (const [indice, parte] of partes.entries()) {
      const numero = indice + 1;
      const hija = await tx.tarjetaTablero.create({
        data: {
          tableroId: actual.tableroId,
          titulo: tituloDeLaParte(actual.titulo, numero, parte.titulo),
          detalle: detalleDeLaParte(actual.titulo, numero, partes.length, parte.detalle),
          area: madre.area,
          estado: estadoDeLasPartes,
          orden: madre.orden + numero,
          tipoId: madre.tipoId,
          padreId,
          repo: actual.repo,
          // Partida al planear: las hijas quedan "aprobadas, por planear", sin plan copiado (cada una se planea aparte).
          plan: estadoDeLasPartes === "PLAN_APROBADO" ? parte.detalle : null,
          zonaProtegida: actual.zonaProtegida,
          riesgo: actual.riesgo,
          riesgoMotivo: actual.riesgoMotivo,
          riesgoPor: actual.riesgoPor,
          creadoPor: madre.creadoPor,
          // La parte hereda a quien pidió la tarjeta que se partió (si no tenía, la pidió el Agente).
          pedidaPor: madre.pedidaPor ?? PEDIDA_POR_AGENTE,
          pedidaPorNombre: madre.pedidaPor ? madre.pedidaPorNombre : "Agente",
        },
        select: { id: true, titulo: true },
      });
      hijas.push(hija.id);
      await tx.historialTarjeta.create({
        data: {
          tarjetaId: hija.id,
          quien: quienEs(contexto),
          origen: "TRABAJADOR",
          accion: "crear",
          despues: {
            titulo: hija.titulo,
            estado: estadoDeLasPartes,
            parteDe: actual.id,
            nota: `parte ${numero} de ${partes.length} de «${actual.titulo}»`,
          } as Prisma.InputJsonValue,
        },
      });
      // Hereda la aprobación de la madre (tarea y plan ya estaban aprobados).
      await tx.historialTarjeta.create({
        data: {
          tarjetaId: hija.id,
          quien: quienEs(contexto),
          origen: "TRABAJADOR",
          accion: "aprobar",
          antes: { estado: estadoDeLasPartes } as Prisma.InputJsonValue,
          despues: {
            estado: estadoDeLasPartes,
            momento: estadoDeLasPartes === "PLAN_APROBADO" ? "plan" : "tarea",
            // La vía es la de la última aprobación de la madre (no se inventa: antes salía "pantalla" aunque la madre fuera por voz).
            ...viaDeLaMadre,
            ...(conZona ? { quienNombre: "el dueño (en la tarjeta madre)", userId: quienEs(contexto), textoConfirmacion: null } : {}),
            como: "heredada",
            heredadaDe: actual.id,
          } as Prisma.InputJsonValue,
        },
      });
      if (indice > 0) {
        await tx.conexionTarjeta.create({
          data: { tableroId: actual.tableroId, origenId: hijas[indice - 1], destinoId: hija.id, esDependencia: true },
        });
      }
    }

    const previo = resultadoComoObjeto(madre.resultado);
    const hecho = await tx.tarjetaTablero.updateMany({
      where: { id: actual.id, estado: actual.estado, borradoEn: null },
      data: {
        estado: estadoDeLaMadre,
        trabajoVenceEn: null,
        resultado: { ...previo, partida: { hijas, causa, cuando: ahora.toISOString() } } as Prisma.InputJsonValue,
      },
    });
    if (hecho.count !== 1) throw new ErrorDelTrabajador("La tarjeta cambió mientras tanto.", 409);
    await anotarTrabajador(
      tx,
      contexto,
      actual.id,
      { estado: actual.estado },
      { estado: estadoDeLaMadre, nota: `partida en ${partes.length} partes: ${causa}`, hijas },
    );
    await anotarIntento(tx, actual.id, intento, ahora);
    await tocarTableros(tx, [actual.tableroId], ahora);
    return { ok: true, estado: estadoDeLaMadre, hijas, link: linkDeLaTarjeta(actual.id) };
  });
}


/**
 * POST /:id/depender (26-oct-2026): al medir, el texto de la tarjeta nombra a otra como molde o requisito. Pone la flecha
 * de dependencia (la otra → esta) por cada referencia que exista en el mismo tablero (por id o por título exacto) y que no
 * haga un ciclo. Si alguna no está HECHO, la tarjeta vuelve a la fila (PLANEANDO → APROBADO) sin ERROR y sin gastar el intento:
 * queda "Esperando a «X»". Cada flecha queda en el historial y se quita con un clic desde el tablero.
 * La respuesta trae `tarjetas: [{ id, idCorto, titulo, estado, hechaAMano }]`, una por cada referencia encontrada.
 */
async function ponerDependencias(contexto: ContextoTrabajador, actual: FilaParaTrabajar, cuerpo: Record<string, unknown>, ahora: Date) {
  const referencias = Array.isArray(cuerpo.referencias)
    ? cuerpo.referencias.filter((valor): valor is string => typeof valor === "string" && valor.trim().length > 0).map((valor) => valor.trim()).slice(0, 5)
    : [];
  if (!referencias.length) throw new ErrorDelTrabajador("Faltan las referencias: manda los ids o títulos de las tarjetas de las que depende.", 400);

  return prisma.$transaction(async (tx) => {
    const candidatas = await tx.tarjetaTablero.findMany({
      where: { tableroId: actual.tableroId, borradoEn: null, id: { not: actual.id }, tipo: { usaEstados: true } },
      select: { id: true, titulo: true, estado: true, resultado: true },
    });
    const origenes = new Map<string, { id: string; titulo: string; estado: string; resultado: Prisma.JsonValue }>();
    for (const referencia of referencias) {
      const buscada = referencia.toLowerCase();
      const encontrada = candidatas.find((tarjeta) => tarjeta.id === referencia) ?? candidatas.find((tarjeta) => tarjeta.titulo.trim().toLowerCase() === buscada);
      if (encontrada) origenes.set(encontrada.id, encontrada);
    }
    // Todas las flechas del tablero: la tabla es UNIQUE (origen, destino) sin mirar el tipo, así que una flecha simple ya puesta se convierte (11-dic-2026).
    const conexiones = await tx.conexionTarjeta.findMany({ where: { tableroId: actual.tableroId }, select: { id: true, origenId: true, destinoId: true, esDependencia: true } });
    const dependencias = conexiones.filter((flecha) => flecha.esDependencia).map(({ origenId, destinoId }) => ({ origenId, destinoId }));
    const creadas: string[] = [];
    for (const origen of origenes.values()) {
      const paso = accionDeFlechaDeDependencia(conexiones, origen.id, actual.id);
      if (paso.accion === "ya_es") continue;
      if (dependenciaHaceCiclo(dependencias, origen.id, actual.id)) continue;
      if (paso.accion === "convertir" && paso.id) await tx.conexionTarjeta.update({ where: { id: paso.id }, data: { esDependencia: true } });
      else await tx.conexionTarjeta.create({ data: { tableroId: actual.tableroId, origenId: origen.id, destinoId: actual.id, esDependencia: true } });
      dependencias.push({ origenId: origen.id, destinoId: actual.id });
      creadas.push(origen.id);
      await anotarTrabajador(tx, contexto, actual.id, { estado: actual.estado }, { estado: actual.estado, nota: `depende de «${origen.titulo}» (el Coordinador lo vio en el texto de la tarjeta)` });
    }
    // De quién depende ahora (con lo de antes): si alguna no está HECHO, espera.
    const flechas = dependencias.filter((flecha) => flecha.destinoId === actual.id);
    const pendientes = candidatas.filter((tarjeta) => flechas.some((flecha) => flecha.origenId === tarjeta.id) && tarjeta.estado !== "HECHO");
    const etiqueta = etiquetaEsperando(pendientes);
    let estado = actual.estado as EstadoTarjetaTablero;
    // Con candado (PLANEANDO / EN_CURSO) vuelve a la fila sin ERROR ni intento gastado: PLANEANDO -> APROBADO, EN_CURSO -> PLAN_APROBADO.
    const vuelve: EstadoTarjetaTablero | null = estado === "PLANEANDO" ? "APROBADO" : estado === "EN_CURSO" ? "PLAN_APROBADO" : null;
    let soltada = false;
    if (etiqueta && vuelve) {
      const hecho = await tx.tarjetaTablero.updateMany({
        where: { id: actual.id, estado: actual.estado, borradoEn: null },
        data: { estado: vuelve, trabajoVenceEn: null, intentos: Math.max(0, actual.intentos - 1) },
      });
      if (hecho.count !== 1) throw new ErrorDelTrabajador("La tarjeta cambió mientras tanto.", 409);
      await anotarTrabajador(tx, contexto, actual.id, { estado: actual.estado }, { estado: vuelve, nota: etiqueta });
      await anotarIntento(
        tx,
        actual.id,
        { etapa: estado === "EN_CURSO" ? "construir" : "planear", categoria: "otra", causa: causaDeEntrada(etiqueta), error: null, accion: "esperar", cuentaComoIntento: false },
        ahora,
      );
      estado = vuelve;
      soltada = true;
    }
    if (creadas.length || soltada) await tocarTableros(tx, [actual.tableroId], ahora);
    // 27-nov-2026 (incidente T-956): cada tarjeta nombrada que se encontró, para que el Coordinador compruebe con git si su código
    // ya está en main antes de soltar (`hechaAMano`: HECHO sin una subida del Coordinador ni un YA_ESTA_HECHO comprobado).
    const tarjetas = [...origenes.values()].map((origen) => ({
      id: origen.id,
      idCorto: idCortoDeTarjeta(origen.id),
      titulo: origen.titulo,
      estado: origen.estado,
      hechaAMano: hechaAManoSinSubida(origen),
    }));
    return { ok: true, estado, creadas, esperando: etiqueta, soltada, tarjetas, link: linkDeLaTarjeta(actual.id) };
  });
}

/**
 * POST /:id/limpieza (27-oct-2026): main ya traía errores viejos (lint, tipos, pruebas) al verificar esta tarea. No se le culpa a la
 * tarea: el Coordinador pide UNA sola tarjeta de limpieza por repo ("Limpieza: main trae errores viejos (<repo>)"), en el mismo tablero y en
 * APROBADO, que sigue el camino normal. Si ya hay una abierta (ni HECHO ni FALLIDO), no crea otra: le agrega los errores que no tenía.
 * No mueve la tarjeta que la pidió. -> { creada, agregados, tarjetaId }
 */
async function pedirLimpieza(contexto: ContextoTrabajador, actual: FilaParaTrabajar, cuerpo: Record<string, unknown>, ahora: Date) {
  const repo = typeof cuerpo.repo === "string" && cuerpo.repo.trim() ? cuerpo.repo.trim() : (actual.repo ?? "");
  if (!(REPOS_DEL_TRABAJADOR as readonly string[]).includes(repo)) throw new ErrorDelTrabajador("Falta el repo de la limpieza (gestion o aizencrm).", 400);
  const errores = [
    ...new Set(
      (Array.isArray(cuerpo.errores) ? cuerpo.errores : [])
        .filter((valor): valor is string => typeof valor === "string" && valor.trim().length > 0)
        .map((valor) => valor.trim().replace(/\s+/g, " ").slice(0, 300)),
    ),
  ].slice(0, 60);
  if (!errores.length) throw new ErrorDelTrabajador("Faltan los errores viejos de main.", 400);
  const titulo = tituloDeLimpieza(repo);

  return prisma.$transaction(async (tx) => {
    const abierta = await tx.tarjetaTablero.findFirst({
      where: { tableroId: actual.tableroId, borradoEn: null, titulo, estado: { notIn: ["HECHO", "FALLIDO"] } },
      orderBy: { creadoEn: "asc" },
      select: { id: true, detalle: true },
    });
    if (abierta) {
      const nuevos = errores.filter((error) => !abierta.detalle.includes(error));
      if (!nuevos.length) return { ok: true, creada: false, agregados: 0, tarjetaId: abierta.id, link: linkDeLaTarjeta(abierta.id) };
      const detalle = `${abierta.detalle.trimEnd()}\n${nuevos.map((error) => `- ${error}`).join("\n")}`.slice(0, 20_000);
      await tx.tarjetaTablero.update({ where: { id: abierta.id }, data: { detalle } });
      await anotarTrabajador(tx, contexto, abierta.id, {}, { nota: `se agregaron ${nuevos.length} error(es) viejo(s) de main que encontró «${actual.titulo}»` });
      await tocarTableros(tx, [actual.tableroId], ahora);
      return { ok: true, creada: false, agregados: nuevos.length, tarjetaId: abierta.id, link: linkDeLaTarjeta(abierta.id) };
    }
    const origen = await tx.tarjetaTablero.findFirst({ where: { id: actual.id }, select: { tipoId: true, area: true, creadoPor: true, orden: true, padreId: true } });
    if (!origen) throw new ErrorDelTrabajador("La tarjeta cambió mientras tanto.", 409);
    // Nunca suelta (24-nov-2026): en el tablero de Features cuelga de Features.
    const padreId = padreDeTarjetaDelCoordinador({
      caso: "limpieza",
      tableroId: actual.tableroId,
      idDeLaOriginal: actual.id,
      padreDeLaOriginal: origen.padreId,
      ancestrosDeLaOriginal: [],
    });
    const detalle = [
      `main de ${repo} ya trae errores que no son de ninguna tarea nueva: el Coordinador los encontró al verificar «${actual.titulo}» y dejó pasar la tarea porque no los empeoró.`,
      "Arréglalos sin cambiar lo que hace el sistema (solo lint, tipos o pruebas):",
      ...errores.map((error) => `- ${error}`),
    ]
      .join("\n")
      .slice(0, 20_000);
    const nueva = await tx.tarjetaTablero.create({
      data: { tableroId: actual.tableroId, titulo, detalle, area: origen.area, estado: "APROBADO", orden: origen.orden + 1, tipoId: origen.tipoId, padreId, repo, creadoPor: origen.creadoPor, pedidaPor: PEDIDA_POR_AGENTE, pedidaPorNombre: "Agente" },
      select: { id: true },
    });
    await tx.historialTarjeta.create({
      data: {
        tarjetaId: nueva.id,
        quien: quienEs(contexto),
        origen: "TRABAJADOR",
        accion: "crear",
        despues: { titulo, estado: "APROBADO", nota: `limpieza pedida al verificar «${actual.titulo}»` } as Prisma.InputJsonValue,
      },
    });
    await tx.historialTarjeta.create({
      data: {
        tarjetaId: nueva.id,
        quien: quienEs(contexto),
        origen: "TRABAJADOR",
        accion: "aprobar",
        antes: { estado: "APROBADO" } as Prisma.InputJsonValue,
        despues: { estado: "APROBADO", momento: "tarea", como: "heredada", heredadaDe: actual.id, ...(await viaHeredadaDe(tx, actual.id)) } as Prisma.InputJsonValue,
      },
    });
    await tocarTableros(tx, [actual.tableroId], ahora);
    return { ok: true, creada: true, agregados: errores.length, tarjetaId: nueva.id, link: linkDeLaTarjeta(nueva.id) };
  });
}

/**
 * POST /:id/mejorar-diseno (9-dic-2026): la revisión de diseño y experiencia nunca frena la tarjeta. Si lo que pidió es grande, el Coordinador
 * pide UNA tarjeta "Mejorar diseño de <pantalla>" (APROBADO, cuelga de Desarrollos en el tablero de Features, hereda repo, tipo y creador).
 * Si ya hay una abierta con ese título, le agrega los pedidos nuevos. Nunca mueve la tarjeta que la pidió. Sin cadena: si esa tarjeta ya
 * se titula "Mejorar diseño de ...", no crea otra y responde ok. -> { creada, agregados, tarjetaId }
 */
async function pedirMejorarDiseno(contexto: ContextoTrabajador, actual: FilaParaTrabajar, cuerpo: Record<string, unknown>, ahora: Date) {
  if (actual.titulo.startsWith(PREFIJO_MEJORAR_DISENO)) return { ok: true, creada: false, agregados: 0, motivo: "sin cadena: ya es una tarjeta de mejorar diseño" };
  const limpiar = (valor: unknown, tope: number) => (typeof valor === "string" ? valor.trim().replace(/\s+/g, " ").slice(0, tope) : "");
  const pantalla = limpiar(cuerpo.pantalla, 120) || actual.titulo.trim().slice(0, 120);
  const pedidos = [
    ...new Set(
      (Array.isArray(cuerpo.pedidos) ? cuerpo.pedidos : [])
        .map((pedido) => {
          const dato = pedido && typeof pedido === "object" ? (pedido as Record<string, unknown>) : {};
          const revisor = limpiar(dato.revisor, 40);
          const cambios = limpiar(dato.cambios, 600);
          return cambios ? `- ${revisor ? `${revisor}: ` : ""}${cambios}` : "";
        })
        .filter(Boolean),
    ),
  ].slice(0, 40);
  if (!pedidos.length) throw new ErrorDelTrabajador("Faltan los cambios que pidió la revisión de diseño.", 400);
  const capturas = [
    ...new Set(
      (Array.isArray(cuerpo.capturas) ? cuerpo.capturas : [])
        .map((ruta) => limpiar(ruta, 200))
        .filter((ruta) => ruta && !ruta.includes("..")),
    ),
  ].slice(0, 20);
  const titulo = tituloDeMejorarDiseno(pantalla);

  return prisma.$transaction(async (tx) => {
    const abierta = await tx.tarjetaTablero.findFirst({
      where: { tableroId: actual.tableroId, borradoEn: null, titulo, estado: { notIn: ["HECHO", "FALLIDO"] } },
      orderBy: { creadoEn: "asc" },
      select: { id: true, detalle: true },
    });
    if (abierta) {
      const nuevos = pedidos.filter((pedido) => !abierta.detalle.includes(pedido));
      if (!nuevos.length) return { ok: true, creada: false, agregados: 0, tarjetaId: abierta.id, link: linkDeLaTarjeta(abierta.id) };
      const detalle = `${abierta.detalle.trimEnd()}\n${nuevos.join("\n")}`.slice(0, 20_000);
      await tx.tarjetaTablero.update({ where: { id: abierta.id }, data: { detalle } });
      await anotarTrabajador(tx, contexto, abierta.id, {}, { nota: `se agregaron ${nuevos.length} pedido(s) de diseño que dejó «${actual.titulo}»` });
      await tocarTableros(tx, [actual.tableroId], ahora);
      return { ok: true, creada: false, agregados: nuevos.length, tarjetaId: abierta.id, link: linkDeLaTarjeta(abierta.id) };
    }
    const origen = await tx.tarjetaTablero.findFirst({ where: { id: actual.id }, select: { tipoId: true, area: true, creadoPor: true, orden: true, padreId: true } });
    if (!origen) throw new ErrorDelTrabajador("La tarjeta cambió mientras tanto.", 409);
    // Nunca suelta: en el tablero de Features cuelga de Desarrollos.
    const padreId = padreDeTarjetaDelCoordinador({
      caso: "mejorar-diseno",
      tableroId: actual.tableroId,
      idDeLaOriginal: actual.id,
      padreDeLaOriginal: origen.padreId,
      ancestrosDeLaOriginal: [],
    });
    const detalle = [
      `La revisión de diseño y experiencia de «${actual.titulo}» pidió cambios grandes. La tarjeta original siguió su camino; esto se mejora aparte, sin cambiar lo que hace la pantalla:`,
      ...pedidos,
      ...(capturas.length ? ["Capturas:", ...capturas.map((ruta) => `- ${ruta}`)] : []),
    ]
      .join("\n")
      .slice(0, 20_000);
    const nueva = await tx.tarjetaTablero.create({
      data: { tableroId: actual.tableroId, titulo, detalle, area: origen.area, estado: "APROBADO", orden: origen.orden + 1, tipoId: origen.tipoId, padreId, repo: actual.repo, creadoPor: origen.creadoPor, pedidaPor: PEDIDA_POR_AGENTE, pedidaPorNombre: "Agente" },
      select: { id: true },
    });
    await tx.historialTarjeta.create({
      data: {
        tarjetaId: nueva.id,
        quien: quienEs(contexto),
        origen: "TRABAJADOR",
        accion: "crear",
        despues: { titulo, estado: "APROBADO", nota: `mejora de diseño pedida al revisar «${actual.titulo}»` } as Prisma.InputJsonValue,
      },
    });
    await tx.historialTarjeta.create({
      data: {
        tarjetaId: nueva.id,
        quien: quienEs(contexto),
        origen: "TRABAJADOR",
        accion: "aprobar",
        antes: { estado: "APROBADO" } as Prisma.InputJsonValue,
        despues: { estado: "APROBADO", momento: "tarea", como: "heredada", heredadaDe: actual.id, ...(await viaHeredadaDe(tx, actual.id)) } as Prisma.InputJsonValue,
      },
    });
    await tocarTableros(tx, [actual.tableroId], ahora);
    return { ok: true, creada: true, agregados: pedidos.length, tarjetaId: nueva.id, link: linkDeLaTarjeta(nueva.id) };
  });
}

/**
 * POST /:id/causa-externa (31-oct-2026): la falla no es de la tarea (la vigilancia revirtió la subida, main ya trae lint o pruebas
 * rotas, choca con otra tarjeta, el servidor / SSH / base no responde). En una transacción:
 *  1. Busca una tarjeta abierta (ni HECHO ni FALLIDO) con ese título exacto en el mismo tablero y la reusa (le agrega el detalle nuevo):
 *     es el tope de 1 abierta por causa. Si no hay, la crea en APROBADO con la aprobación heredada (como la de limpieza). Con
 *     `referencia` (choque) no crea nada: busca esa tarjeta por id o por título.
 *  2. Pone la flecha de dependencia (causa -> esta), sin ciclos.
 *  3. Suelta esta sin ERROR ni intento gastado (PLANEANDO -> APROBADO; EN_CURSO y SUBIENDO -> PLAN_APROBADO), con la nota "Esperando a «X»".
 *     Vuelve sola cuando la otra llega a HECHO (el mecanismo de dependencia de siempre).
 * Si la otra ya está HECHO o la flecha haría un ciclo, no la suelta (soltada: false): el Coordinador sigue el camino de siempre.
 * Tipo "subida" (24-nov-2026, la subida se revirtió por un error de código o de arranque): el título empieza con "Arreglo de subida:";
 * en el tablero de Features la tarjeta cuelga de Features (la regla Features la aprueba, la construye y la sube sola); el detalle lleva
 * la causa, el log, el commit deshecho y el revert. La original vuelve a construir (PLAN_APROBADO, nunca a SUBIENDO) y el intento
 * `subida_revertida` SÍ cuenta. Con TOPE_INTENTOS_DE_SUBIDA no crea nada: { agotado: true } y la original sigue en SUBIENDO.
 * -> { creada, tarjetaId, esperando, soltada, estado, link } (+ agotado y subidas en "subida")
 */
async function pedirCausaExterna(contexto: ContextoTrabajador, actual: FilaParaTrabajar, cuerpo: Record<string, unknown>, ahora: Date) {
  const causa = causaExternaDeEntrada(cuerpo);
  if (typeof causa === "string") throw new ErrorDelTrabajador(causa, 400);
  const estado = actual.estado as EstadoTarjetaTablero;
  const etapa = etapaDeEntrada(cuerpo.etapa, estado);
  const categoria = categoriaDeEntrada(cuerpo.categoria) ?? "otra";
  const repo = (REPOS_DEL_TRABAJADOR as readonly string[]).includes(actual.repo ?? "") ? (actual.repo as string) : null;
  const esSubida = causa.tipo === "subida";
  // Arreglo de subida (24-nov-2026): el detalle lleva la causa, el log, el commit deshecho y el revert, y "sube solo a producción".
  const detalleNuevo = esSubida ? detalleDeArregloDeSubida({ detalle: causa.detalle, lineas: causa.lineas, reversion: causa.reversion }) : causa.detalle;

  return prisma.$transaction(async (tx) => {
    if (esSubida) {
      // Tope: con esta, ¿ya son TOPE_INTENTOS_DE_SUBIDA subidas revertidas? Entonces no se crea nada: queda el intento (escalar) y la
      // original sigue en SUBIENDO para que el Coordinador mande /error (queda en ERROR, en Alertas, sin WhatsApp).
      const anteriores = await tx.intentoTarjeta.findMany({ where: { tarjetaId: actual.id }, select: { categoria: true } });
      const subidas = intentosDeSubida(anteriores) + 1;
      if (subidas >= TOPE_INTENTOS_DE_SUBIDA) {
        await anotarIntento(
          tx,
          actual.id,
          {
            etapa,
            categoria: "subida_revertida",
            causa: causaDeEntrada(cuerpo.causa, causaDeEntrada(causa.detalle)),
            error: errorDeIntentoDeEntrada(cuerpo.error),
            accion: "escalar",
            cuentaComoIntento: true,
          },
          ahora,
        );
        await anotarTrabajador(tx, contexto, actual.id, { estado }, { estado, nota: `subida revertida ${subidas} de ${TOPE_INTENTOS_DE_SUBIDA}: se agotó el tope, no se pide otro arreglo` });
        await tocarTableros(tx, [actual.tableroId], ahora);
        return { ok: true, agotado: true, creada: false, tarjetaId: null, esperando: null, soltada: false, estado, subidas, link: linkDeLaTarjeta(actual.id) };
      }
    }
    let origen: { id: string; titulo: string; estado: string } | null = null;
    let creada = false;
    if (causa.referencia) {
      const buscada = causa.referencia.toLowerCase();
      const candidatas = await tx.tarjetaTablero.findMany({
        where: { tableroId: actual.tableroId, borradoEn: null, id: { not: actual.id }, tipo: { usaEstados: true } },
        select: { id: true, titulo: true, estado: true },
      });
      origen = candidatas.find((tarjeta) => tarjeta.id === causa.referencia) ?? candidatas.find((tarjeta) => tarjeta.titulo.trim().toLowerCase() === buscada) ?? null;
    } else {
      const abierta = await tx.tarjetaTablero.findFirst({
        where: { tableroId: actual.tableroId, borradoEn: null, titulo: causa.titulo, estado: { notIn: ["HECHO", "FALLIDO"] } },
        orderBy: { creadoEn: "asc" },
        select: { id: true, titulo: true, estado: true, detalle: true },
      });
      if (abierta) {
        origen = abierta;
        if (abierta.id !== actual.id && !abierta.detalle.includes(causa.detalle)) {
          // En un arreglo de subida se agrega solo la causa nueva: la línea "sube solo a producción" ya está.
          const agregado = esSubida ? detalleNuevo.replace(LINEA_SUBE_SOLO, "").trim() : causa.detalle;
          await tx.tarjetaTablero.update({ where: { id: abierta.id }, data: { detalle: `${abierta.detalle.trimEnd()}\n\n${agregado}`.slice(0, 20_000) } });
          await anotarTrabajador(tx, contexto, abierta.id, {}, { nota: `la misma causa frenó también a «${actual.titulo}»` });
        }
      } else {
        const madre = await tx.tarjetaTablero.findFirst({ where: { id: actual.id }, select: { tipoId: true, area: true, creadoPor: true, orden: true, padreId: true } });
        if (!madre) throw new ErrorDelTrabajador("La tarjeta cambió mientras tanto.", 409);
        // Nunca suelta (24-nov-2026): en el tablero de Features cuelga de Features (antes quedaba en la vista principal: T-819).
        const padreId = padreDeTarjetaDelCoordinador({
          caso: "causa-externa",
          tableroId: actual.tableroId,
          idDeLaOriginal: actual.id,
          padreDeLaOriginal: madre.padreId,
          ancestrosDeLaOriginal: [],
        });
        const nueva = await tx.tarjetaTablero.create({
          data: { tableroId: actual.tableroId, titulo: causa.titulo, detalle: detalleNuevo, area: madre.area, estado: "APROBADO", orden: madre.orden + 1, tipoId: madre.tipoId, padreId, repo, creadoPor: madre.creadoPor, pedidaPor: PEDIDA_POR_AGENTE, pedidaPorNombre: "Agente" },
          select: { id: true, titulo: true, estado: true },
        });
        await tx.historialTarjeta.create({
          data: {
            tarjetaId: nueva.id,
            quien: quienEs(contexto),
            origen: "TRABAJADOR",
            accion: "crear",
            despues: { titulo: causa.titulo, estado: "APROBADO", nota: `causa externa que frenó a «${actual.titulo}»` } as Prisma.InputJsonValue,
          },
        });
        await tx.historialTarjeta.create({
          data: {
            tarjetaId: nueva.id,
            quien: quienEs(contexto),
            origen: "TRABAJADOR",
            accion: "aprobar",
            antes: { estado: "APROBADO" } as Prisma.InputJsonValue,
            despues: { estado: "APROBADO", momento: "tarea", como: "heredada", heredadaDe: actual.id, ...(await viaHeredadaDe(tx, actual.id)) } as Prisma.InputJsonValue,
          },
        });
        origen = nueva;
        creada = true;
      }
    }
    const sinSoltar = { ok: true, creada, tarjetaId: origen?.id ?? null, esperando: null, soltada: false, estado, link: linkDeLaTarjeta(actual.id) };
    if (!origen || origen.estado === "HECHO") {
      if (creada) await tocarTableros(tx, [actual.tableroId], ahora);
      return sinSoltar;
    }

    const conexiones = await tx.conexionTarjeta.findMany({ where: { tableroId: actual.tableroId }, select: { id: true, origenId: true, destinoId: true, esDependencia: true } });
    const dependencias = conexiones.filter((flecha) => flecha.esDependencia).map(({ origenId, destinoId }) => ({ origenId, destinoId }));
    const paso = accionDeFlechaDeDependencia(conexiones, origen.id, actual.id);
    if (paso.accion !== "ya_es") {
      if (dependenciaHaceCiclo(dependencias, origen.id, actual.id)) {
        if (creada) await tocarTableros(tx, [actual.tableroId], ahora);
        return sinSoltar;
      }
      if (paso.accion === "convertir" && paso.id) await tx.conexionTarjeta.update({ where: { id: paso.id }, data: { esDependencia: true } });
      else await tx.conexionTarjeta.create({ data: { tableroId: actual.tableroId, origenId: origen.id, destinoId: actual.id, esDependencia: true } });
      dependencias.push({ origenId: origen.id, destinoId: actual.id });
      await anotarTrabajador(tx, contexto, actual.id, { estado }, { estado, nota: `depende de «${origen.titulo}» (causa externa: ${causa.tipo})` });
    }
    // De quién depende ahora (con lo de antes): la etiqueta "Esperando a «X»".
    const deQuien = dependencias.filter((flecha) => flecha.destinoId === actual.id).map((flecha) => flecha.origenId);
    const pendientes = await tx.tarjetaTablero.findMany({
      where: { id: { in: deQuien }, borradoEn: null, tipo: { usaEstados: true } },
      select: { titulo: true, estado: true },
    });
    const etiqueta = etiquetaEsperando(pendientes.map((tarjeta) => ({ titulo: tarjeta.titulo, estado: tarjeta.estado ?? "" }))) ?? `Esperando a «${origen.titulo}»`;
    // Nunca vuelve a SUBIENDO: vuelve a la fila de construir y se reconstruye sobre el main nuevo (con el revert y el arreglo). Si
    // volviera a SUBIENDO, ramaYaEnMain del Coordinador vería el commit viejo en main y no subiría nada.
    const vuelve = estadoTrasReparar(estado, estrategiaDeEntrada(cuerpo.estrategia));
    const hecho = await tx.tarjetaTablero.updateMany({
      where: { id: actual.id, estado: actual.estado, borradoEn: null },
      // Un arreglo de subida sí gasta el intento (cuenta); las demás causas no.
      data: { estado: vuelve, trabajoVenceEn: null, ...(esSubida ? {} : { intentos: Math.max(0, actual.intentos - 1) }) },
    });
    if (hecho.count !== 1) throw new ErrorDelTrabajador("La tarjeta cambió mientras tanto.", 409);
    await anotarTrabajador(tx, contexto, actual.id, { estado }, { estado: vuelve, nota: etiqueta, categoria: esSubida ? "subida_revertida" : categoria });
    await anotarIntento(
      tx,
      actual.id,
      esSubida
        ? {
            etapa,
            categoria: "subida_revertida",
            causa: causaDeEntrada(cuerpo.causa, causaDeEntrada(causa.detalle)),
            error: errorDeIntentoDeEntrada(cuerpo.error),
            accion: "reparar",
            cuentaComoIntento: true,
          }
        : { etapa, categoria, causa: causaDeEntrada(cuerpo.causa, causaDeEntrada(etiqueta)), error: errorDeIntentoDeEntrada(cuerpo.error), accion: "esperar", cuentaComoIntento: false },
      ahora,
    );
    await tocarTableros(tx, [actual.tableroId], ahora);
    return { ok: true, creada, tarjetaId: origen.id, esperando: etiqueta, soltada: true, estado: vuelve, link: linkDeLaTarjeta(actual.id) };
  });
}

/**
 * POST /:id/recoger (26-oct-2026, desde ERROR): lo que el Coordinador decidió al recoger una tarjeta vieja en ERROR.
 *  - reintentar: vuelve a la fila (PLAN_APROBADO con plan, si no APROBADO). Cuenta una recogida.
 *  - partir { partes }: la parte en 2 a 4 hijas (partirTarjeta) y la madre vuelve a su etapa sin candado. Cuenta una recogida.
 *  - dueno { linea }: sigue en ERROR; deja UNA línea para el dueño en resultado.recogida.linea (no cuenta como recogida).
 * Lo que hay que recordar (veces, última vez, línea) va en `resultado.recogida`: no hay migración.
 */
async function recogerTarjeta(contexto: ContextoTrabajador, actual: FilaParaTrabajar, cuerpo: Record<string, unknown>, ahora: Date) {
  const decision = decisionDeRecogerDeEntrada(cuerpo.decision);
  if (!decision) throw new ErrorDelTrabajador("Falta la decisión: reintentar, partir, dueno, ya_hecha o plan_nuevo.", 400);
  const previo = resultadoComoObjeto(actual.resultado);
  const antes = recogidaDelResultado(previo);
  const causa = causaDeEntrada(cuerpo.causa, "El Coordinador recogió la tarjeta que estaba en ERROR.");

  if (decision === "dueno") {
    const linea = lineaParaElDueno(cuerpo.linea);
    if (!linea) throw new ErrorDelTrabajador("Falta la línea para el dueño.", 400);
    return prisma.$transaction(async (tx) => {
      const hecho = await tx.tarjetaTablero.updateMany({
        where: { id: actual.id, estado: "ERROR", borradoEn: null },
        data: { resultado: { ...previo, recogida: { ...antes, linea, ultima: ahora.toISOString() } } as Prisma.InputJsonValue },
      });
      if (hecho.count !== 1) throw new ErrorDelTrabajador("La tarjeta cambió mientras tanto.", 409);
      await anotarTrabajador(tx, contexto, actual.id, { estado: "ERROR" }, { estado: "ERROR", nota: `necesita al dueño: ${linea}` });
      await tocarTableros(tx, [actual.tableroId], ahora);
      return { ok: true, estado: "ERROR", linea, link: linkDeLaTarjeta(actual.id) };
    });
  }

  const tope = puedeRecoger(previo);
  if (tope) throw new ErrorDelTrabajador(tope, 409);
  // Tope de intentos reales (28-nov-2026): una tarjeta en ERROR que ya gastó sus 2 intentos no se reintenta (solo el dueño, con Reintentar).
  if (decision === "reintentar") {
    const topeReal = puedeIntentarOtraVez(await intentosParaContar(prisma, actual.id), { yaEnError: true });
    if (topeReal) throw new ErrorDelTrabajador(topeReal, 409);
  }
  const recogida = { veces: antes.veces + 1, ultima: ahora.toISOString(), linea: null };

  if (decision === "ya_hecha") {
    // Ya estaba en main (el Coordinador comprobó el commit con git): ERROR -> HECHO sin construir, y cierra la madre si toca.
    // Las tarjetas que esperaban a esta se sueltan solas: su flecha de dependencia se libera cuando la tarjeta queda HECHO.
    const commit = typeof cuerpo.commit === "string" ? cuerpo.commit.trim().slice(0, 40) : "";
    if (!/^[0-9a-f]{7,40}$/i.test(commit)) throw new ErrorDelTrabajador("Falta el commit de main donde ya estaba hecho.", 400);
    const motivo = typeof cuerpo.motivo === "string" ? cuerpo.motivo.replace(/\s+/g, " ").trim().slice(0, 300) : "";
    const yaEstabaHecho = { commit, motivo, nota: notaDeYaHecha(commit), cuando: ahora.toISOString() };
    const { error: _errorViejo, ...sinError } = previo;
    void _errorViejo;
    const respuesta = await prisma.$transaction(async (tx) => {
      const hecho = await tx.tarjetaTablero.updateMany({
        where: { id: actual.id, estado: "ERROR", borradoEn: null },
        data: { estado: "HECHO", trabajoVenceEn: null, resultado: { ...sinError, recogida, yaEstabaHecho } as Prisma.InputJsonValue },
      });
      if (hecho.count !== 1) throw new ErrorDelTrabajador("La tarjeta cambió mientras tanto.", 409);
      await anotarTrabajador(tx, contexto, actual.id, { estado: "ERROR" }, { estado: "HECHO", nota: motivo ? `${yaEstabaHecho.nota}: ${motivo}` : yaEstabaHecho.nota, yaEstabaHecho });
      await cerrarLaMadreSiToca(tx, contexto, actual);
      await tocarTableros(tx, [actual.tableroId], ahora);
      return { ok: true, estado: "HECHO", recogidas: recogida.veces, link: linkDeLaTarjeta(actual.id) };
    });
    await archivarAlTerminar(actual.id);
    return respuesta;
  }

  if (decision === "plan_nuevo") {
    // Nunca el mismo reintento (29-nov-2026): vuelve a APROBADO para planearla otra vez con el main de hoy (el plan viejo queda en el
    // historial). Con `repo` (gestion o aizencrm) además se le cambia el repo, y eso comparte el tope de cambios de cambiar-repo.
    let nuevo: string | null;
    try {
      nuevo = repoDeEntrada(cuerpo.repo) ?? null;
    } catch (fallo) {
      throw new ErrorDelTrabajador(fallo instanceof Error ? fallo.message : "Ese repo no existe.", 400);
    }
    const cambia = nuevo !== null && nuevo !== actual.repo;
    if (cambia) {
      const anteriores = await prisma.intentoTarjeta.findMany({ where: { tarjetaId: actual.id, categoria: "repo_equivocado" }, select: { categoria: true, causa: true } });
      const topeRepo = puedeCambiarDeRepo(cambiosDeRepo(anteriores));
      if (topeRepo) throw new ErrorDelTrabajador(topeRepo, 409);
    }
    return prisma.$transaction(async (tx) => {
      const hecho = await tx.tarjetaTablero.updateMany({
        where: { id: actual.id, estado: "ERROR", borradoEn: null },
        data: { estado: "APROBADO", trabajoVenceEn: null, resultado: { ...previo, recogida } as Prisma.InputJsonValue, ...(cambia ? { repo: nuevo } : {}) },
      });
      if (hecho.count !== 1) throw new ErrorDelTrabajador("La tarjeta cambió mientras tanto.", 409);
      await anotarTrabajador(
        tx,
        contexto,
        actual.id,
        { estado: "ERROR", ...(cambia ? { repo: actual.repo } : {}) },
        { estado: "APROBADO", nota: `recogida ${recogida.veces} de 2: se vuelve a planear (${causa})`, ...(cambia ? { repo: nuevo } : {}) },
      );
      await anotarIntento(
        tx,
        actual.id,
        {
          etapa: "planear",
          categoria: cambia ? "repo_equivocado" : (categoriaDeEntrada(cuerpo.categoria) ?? "no_cambio_nada"),
          causa: cambia ? causaDeEntrada(notaDeCambioDeRepo(actual.repo, nuevo, causa)) : causaConEstrategia(causa, "plan_nuevo"),
          error: errorDeIntentoDeEntrada(cuerpo.error),
          accion: cambia ? "esperar" : "reparar",
          cuentaComoIntento: false,
        },
        ahora,
      );
      await tocarTableros(tx, [actual.tableroId], ahora);
      return { ok: true, estado: "APROBADO", recogidas: recogida.veces, repo: cambia ? nuevo : actual.repo, cambio: cambia, link: linkDeLaTarjeta(actual.id) };
    });
  }

  if (decision === "partir") {
    // Se marca la recogida antes de partir (si partir falla, la tarjeta sigue en ERROR pero ya gastó esta recogida).
    const hecho = await prisma.tarjetaTablero.updateMany({
      where: { id: actual.id, estado: "ERROR", borradoEn: null },
      data: { resultado: { ...previo, recogida } as Prisma.InputJsonValue },
    });
    if (hecho.count !== 1) throw new ErrorDelTrabajador("La tarjeta cambió mientras tanto.", 409);
    return partirTarjeta(contexto, { ...actual, resultado: { ...previo, recogida } as Prisma.JsonValue }, { ...cuerpo, categoria: cuerpo.categoria ?? "tarea_muy_grande" }, ahora, true);
  }

  const vuelve = estadoTrasRecoger(actual.plan);
  return prisma.$transaction(async (tx) => {
    const hecho = await tx.tarjetaTablero.updateMany({
      where: { id: actual.id, estado: "ERROR", borradoEn: null },
      data: { estado: vuelve, trabajoVenceEn: null, resultado: { ...previo, recogida } as Prisma.InputJsonValue },
    });
    if (hecho.count !== 1) throw new ErrorDelTrabajador("La tarjeta cambió mientras tanto.", 409);
    await anotarTrabajador(tx, contexto, actual.id, { estado: "ERROR" }, { estado: vuelve, nota: `recogida ${recogida.veces} de 2: se reintenta (${causa})` });
    await anotarIntento(
      tx,
      actual.id,
      {
        etapa: vuelve === "PLAN_APROBADO" ? "construir" : "planear",
        categoria: categoriaDeEntrada(cuerpo.categoria) ?? "otra",
        causa,
        error: errorDeIntentoDeEntrada(cuerpo.error),
        accion: "reparar",
        cuentaComoIntento: false,
      },
      ahora,
    );
    await tocarTableros(tx, [actual.tableroId], ahora);
    return { ok: true, estado: vuelve, recogidas: recogida.veces, link: linkDeLaTarjeta(actual.id) };
  });
}

/* ─────────────────────────────── responder las preguntas del Coordinador (28-nov-2026, parte 2 de 2) ── */

/**
 * POST /:id/responder { texto, quien? }: el dueño contestó lo que dejó parada a la tarjeta (ERROR, o una pregunta del agente en
 * PLAN_LISTO / POR_REVISAR). Se guarda en resultado.respuestaDelDueno y la tarjeta vuelve a la fila donde se paró, sin pedir
 * aprobación otra vez (nunca pasa por POR_APROBAR ni crea aprobaciones) y con una reparación más disponible.
 */
async function responderTarjeta(contexto: ContextoTrabajador, actual: FilaParaTrabajar, cuerpo: Record<string, unknown>, ahora: Date) {
  return responderPreguntaDeTarjeta({
    workspaceId: contexto.workspaceId,
    actual,
    cuerpo,
    ahora,
    quien: quienEs(contexto),
    anotar: (tx, estadoAntes, vuelve, corto) =>
      anotarTrabajador(tx, contexto, actual.id, { estado: estadoAntes }, { estado: vuelve, nota: `respuesta del dueño: ${corto}` }),
  });
}

/**
 * POST /:id/preguntar { pregunta, categoria } (29-nov-2026): mientras planea, el agente tiene una duda. La tarjeta vuelve a APROBADO
 * («esperando respuesta»), sin candado, sin ERROR, sin sumar reparación ni fila de intento, y el contador de intentos que subió al
 * tomarla baja 1. 400 sin pregunta o con otra categoría; 409 si ya hizo TOPE_DE_RONDAS_PREVIAS rondas. /tomar no la vuelve a tomar
 * hasta que el dueño responda (sql-trabajador.ts).
 */
async function preguntarAntesDePlanear(contexto: ContextoTrabajador, actual: FilaParaTrabajar, cuerpo: Record<string, unknown>, ahora: Date) {
  const entrada = preguntaPreviaDeEntrada(cuerpo);
  if (typeof entrada === "string") throw new ErrorDelTrabajador(entrada, 400);
  // `para`: el usuario de la persona del Equipo a la que va la duda (opcional); solo se usa con `sigueCon`. Un valor que no es texto da 400.
  if (cuerpo.para !== undefined && cuerpo.para !== null && typeof cuerpo.para !== "string") throw new ErrorDelTrabajador("para tiene que ser un texto: el usuario de una persona del Equipo.", 400);
  const para = typeof cuerpo.para === "string" ? cuerpo.para.trim().slice(0, 100) : "";
  // `de`: el agente que pregunta (opcional, p. ej. «TECNICO»): firma los WhatsApp de la duda. Sin él, COORDINADOR.
  if (cuerpo.de !== undefined && cuerpo.de !== null && typeof cuerpo.de !== "string") throw new ErrorDelTrabajador("de tiene que ser un texto: el agente que pregunta.", 400);
  const de = typeof cuerpo.de === "string" && cuerpo.de.trim() ? nombreDeLaFirma(cuerpo.de) : "";
  const estadoAntes = actual.estado;
  // Con `sigueCon` la duda no frena la tarjeta: no cambia el estado ni `intentos`, no cuenta para el tope de rondas y se guarda aparte.
  if (entrada.sigueCon) {
    const conDuda = resultadoConDudaQueSigue(actual.resultado, { ...entrada, sigueCon: entrada.sigueCon, ...(para ? { para } : {}), ...(de ? { de } : {}) }, ahora);
    return prisma.$transaction(async (tx) => {
      const hecho = await tx.tarjetaTablero.updateMany({
        where: { id: actual.id, estado: estadoAntes, borradoEn: null },
        data: { resultado: conDuda as Prisma.InputJsonValue },
      });
      if (hecho.count !== 1) throw new ErrorDelTrabajador("La tarjeta cambió mientras tanto.", 409);
      await anotarTrabajador(tx, contexto, actual.id, { estado: estadoAntes }, { estado: estadoAntes, nota: `Duda que sigue: ${entrada.pregunta} (sigue con: ${entrada.sigueCon})`, categoria: entrada.categoria });
      await tocarTableros(tx, [actual.tableroId], ahora);
      return { ok: true, estado: estadoAntes, sigueCon: true, link: linkDeLaTarjeta(actual.id) };
    });
  }
  const tope = puedePreguntarAntes(actual.resultado);
  if (tope) throw new ErrorDelTrabajador(tope, 409);
  const resultado = resultadoConPreguntaPrevia(actual.resultado, entrada, ahora);
  return prisma.$transaction(async (tx) => {
    const hecho = await tx.tarjetaTablero.updateMany({
      where: { id: actual.id, estado: estadoAntes, borradoEn: null },
      data: { estado: "APROBADO", trabajoVenceEn: null, intentos: Math.max(0, actual.intentos - 1), resultado: resultado as Prisma.InputJsonValue },
    });
    if (hecho.count !== 1) throw new ErrorDelTrabajador("La tarjeta cambió mientras tanto.", 409);
    await anotarTrabajador(tx, contexto, actual.id, { estado: estadoAntes }, { estado: "APROBADO", nota: `Esperando respuesta: ${entrada.pregunta}`, categoria: entrada.categoria });
    await tocarTableros(tx, [actual.tableroId], ahora);
    return { ok: true, estado: "APROBADO", ronda: resultado.preguntaPrevia.ronda, link: linkDeLaTarjeta(actual.id) };
  });
}

/**
 * POST /:id/decision-faltante { categoria, falto, asumio } (29-nov-2026): el agente avisa que le faltó una decisión del dueño y
 * asumió algo. Deja una fila en IntentoTarjeta (categoria decision_faltante, NO cuenta como intento ni como espera) y una línea
 * en el historial de la tarjeta. No cambia el estado ni el candado. 400 si la categoría no es una de las 4 o falta un texto.
 */
async function anotarDecisionFaltante(contexto: ContextoTrabajador, actual: FilaParaTrabajar, cuerpo: Record<string, unknown>, ahora: Date) {
  const entrada = decisionFaltanteDeEntrada(cuerpo);
  if (typeof entrada === "string") throw new ErrorDelTrabajador(entrada, 400);
  const nota = `Decisión faltante (${entrada.categoria}): faltaba ${entrada.falto}; asumió ${entrada.asumio}`;
  return prisma.$transaction(async (tx) => {
    await anotarIntento(
      tx,
      actual.id,
      {
        etapa: actual.estado === "EN_CURSO" ? "construir" : "planear",
        categoria: "decision_faltante",
        causa: causaDeEntrada(nota),
        error: null,
        accion: "esperar",
        cuentaComoIntento: false,
      },
      ahora,
    );
    await anotarTrabajador(tx, contexto, actual.id, { estado: actual.estado }, { estado: actual.estado, nota, categoria: "decision_faltante" });
    await tocarTableros(tx, [actual.tableroId], ahora);
    return { ok: true, estado: actual.estado, link: linkDeLaTarjeta(actual.id) };
  });
}

/**
 * El servicio que comparten las dos puertas (28-nov-2026): el Coordinador con su clave (acción `responder`) y una persona por
 * voz desde Claude (responder_pregunta_de_tarjeta). Revisa el texto y que la tarjeta espere una respuesta, la guarda en
 * resultado.respuestaDelDueno, la devuelve a la fila (nunca POR_APROBAR, sin aprobaciones) y cierra las alertas. Quién anota
 * en el historial lo decide `anotar`. El permiso de cada puerta se revisa ANTES de llamarla.
 */
export async function responderPreguntaDeTarjeta(pedido: {
  workspaceId: string;
  actual: FilaParaTrabajar;
  cuerpo: Record<string, unknown>;
  ahora: Date;
  anotar: (tx: Tx, estadoAntes: string, vuelve: string, corto: string) => Promise<void>;
  /** Quién queda en el historial de la tarjeta de ajuste (la clave del Coordinador o la cuenta de la persona). */
  quien?: string;
}) {
  const { actual, ahora } = pedido;
  const estadoAntes = actual.estado;
  const actualizadoEn = actual.actualizadoEn;
  const respuesta = respuestaDelDuenoDeEntrada(pedido.cuerpo);
  if (typeof respuesta === "string") throw new ErrorDelTrabajador(respuesta, 400);
  const previo = resultadoComoObjeto(actual.resultado);
  const base = { estado: estadoAntes, plan: actual.plan, resultado: previo };
  if (!esperaRespuestaDelDueno(base)) {
    // Sin pregunta que frene a la tarjeta: solo vale si hay una duda que sigue (sigueCon) sin responder.
    if (!tieneDudaQueSigue(previo)) throw new ErrorDelTrabajador("Esta tarjeta no está esperando una respuesta del dueño.", 409);
    return responderDudaQueSigue(pedido, respuesta, previo);
  }
  const vuelve = estadoTrasResponder(base);
  const reparaciones = reparacionesAlResponder(base, actual.reparaciones);
  // Una pregunta previa se marca respondida (respondidaEn) y no suma reparación: no fue una falla.
  const sinError = esperaPreguntaPrevia(base) ? { ...resultadoConPreguntaRespondida(previo, ahora, respuesta.texto) } : { ...previo };
  delete sinError.error;
  const resultado = {
    ...resultadoConDudasRespondidas(sinError, ahora, respuesta.texto),
    respuestaDelDueno: {
      texto: respuesta.texto,
      quien: respuesta.quien,
      cuando: ahora.toISOString(),
      pregunta: preguntaDeLaTarjeta(base),
      estadoAntes,
    },
  };
  const corto = respuesta.texto.replace(/\s+/g, " ").slice(0, 200);
  const salida = await prisma.$transaction(async (tx) => {
    const hecho = await tx.tarjetaTablero.updateMany({
      where: { id: actual.id, estado: estadoAntes, actualizadoEn, borradoEn: null },
      data: { estado: vuelve, trabajoVenceEn: null, reparaciones, resultado: resultado as Prisma.InputJsonValue },
    });
    if (hecho.count !== 1) throw new ErrorDelTrabajador("La tarjeta cambió mientras tanto.", 409);
    await pedido.anotar(tx, estadoAntes, vuelve, corto);
    await tocarTableros(tx, [actual.tableroId], ahora);
    return { ok: true, estado: vuelve, reparaciones, ajusteId: null as string | null, link: linkDeLaTarjeta(actual.id) };
  });
  // Ya hay respuesta: las alertas de esta tarjeta se cierran, igual que al editar el detalle en tableros.ts.
  await cerrarAlertasDeTarjeta(pedido.workspaceId, actual.id, "RESPUESTA");
  return salida;
}

/**
 * Responde una duda que sigue (sigueCon): la tarjeta no estaba parada, así que NO cambia de estado ni toca el candado.
 *  - Siempre guarda la respuesta en resultado.respuestaDelDueno y marca las dudas como respondidas.
 *  - Si la tarjeta aún no se construyó (por ejemplo PLAN_APROBADO), solo eso: el Coordinador la lee al construir.
 *  - Si ya se construyó o se está construyendo / subiendo (EN_CURSO, SUBIENDO, POR_REVISAR, HECHO), crea una tarjeta nueva en
 *    APROBADO «Ajustar T-n a tu respuesta», unida a la original (flecha sin dependencia, como conectar_tarjetas) y con la respuesta.
 *  - Si la respuesta es solo «sí» / «ok» / «dale» / «de acuerdo», solo la anota: no crea tarjeta.
 */
async function responderDudaQueSigue(
  pedido: Parameters<typeof responderPreguntaDeTarjeta>[0],
  respuesta: { texto: string; quien: string },
  previo: Record<string, unknown>,
) {
  const { actual, ahora } = pedido;
  const estadoAntes = actual.estado;
  const dudas = dudasQueSiguen(previo).filter((d) => d.respondida !== true);
  const pregunta = dudas.map((d) => d.pregunta).join(" / ").slice(0, 500) || null;
  const resultado = {
    ...resultadoConDudasRespondidas(previo, ahora, respuesta.texto),
    respuestaDelDueno: { texto: respuesta.texto, quien: respuesta.quien, cuando: ahora.toISOString(), pregunta, estadoAntes },
  };
  const corto = respuesta.texto.replace(/\s+/g, " ").slice(0, 200);
  const soloSi = esRespuestaSoloAfirmativa(respuesta.texto);
  const creaAjuste = !soloSi && tarjetaYaConstruida(estadoAntes);
  const salida = await prisma.$transaction(async (tx) => {
    // Solo el resultado: ni estado, ni candado, ni reparaciones (la tarjeta puede estar trabajándose).
    const hecho = await tx.tarjetaTablero.updateMany({
      where: { id: actual.id, estado: estadoAntes, actualizadoEn: actual.actualizadoEn, borradoEn: null },
      data: { resultado: resultado as Prisma.InputJsonValue },
    });
    if (hecho.count !== 1) throw new ErrorDelTrabajador("La tarjeta cambió mientras tanto.", 409);
    let ajuste: { id: string; titulo: string } | null = null;
    if (creaAjuste) {
      const origen = await tx.tarjetaTablero.findFirst({ where: { id: actual.id }, select: { tipoId: true, area: true, creadoPor: true, orden: true, padreId: true } });
      if (!origen) throw new ErrorDelTrabajador("La tarjeta cambió mientras tanto.", 409);
      const titulo = `Ajustar T-${actual.numero} a tu respuesta`;
      const detalle = [
        `El dueño respondió una duda de «${actual.titulo}» (T-${actual.numero}) cuando la tarjeta ya estaba ${estadoAntes}. El Coordinador siguió con otra opción mientras tanto${dudas.length ? `: ${dudas.map((d) => d.sigueCon).join(" / ")}` : ""}.`,
        pregunta ? `Pregunta: ${pregunta}` : "",
        `Respuesta del dueño: ${respuesta.texto}`,
        "Ajusta lo que ya se hizo para que quede como pidió el dueño (solo lo que cambia con su respuesta).",
      ]
        .filter(Boolean)
        .join("\n")
        .slice(0, 20_000);
      const padreId = padreDeTarjetaDelCoordinador({ caso: "limpieza", tableroId: actual.tableroId, idDeLaOriginal: actual.id, padreDeLaOriginal: origen.padreId, ancestrosDeLaOriginal: [] });
      const nueva = await tx.tarjetaTablero.create({
        data: { tableroId: actual.tableroId, titulo, detalle, area: origen.area, estado: "APROBADO", orden: origen.orden + 1, tipoId: origen.tipoId, padreId, repo: actual.repo, creadoPor: origen.creadoPor, pedidaPor: PEDIDA_POR_AGENTE, pedidaPorNombre: "Agente" },
        select: { id: true, titulo: true },
      });
      ajuste = nueva;
      await tx.historialTarjeta.create({
        data: { tarjetaId: nueva.id, quien: pedido.quien ?? `${QUIEN_TRABAJADOR}responder`, origen: "TRABAJADOR", accion: "crear", despues: { titulo, estado: "APROBADO", nota: `ajuste a la respuesta del dueño en T-${actual.numero}` } as Prisma.InputJsonValue },
      });
      await tx.historialTarjeta.create({
        data: {
          tarjetaId: nueva.id,
          quien: pedido.quien ?? `${QUIEN_TRABAJADOR}responder`,
          origen: "TRABAJADOR",
          accion: "aprobar",
          antes: { estado: "APROBADO" } as Prisma.InputJsonValue,
          despues: { estado: "APROBADO", momento: "tarea", como: "heredada", heredadaDe: actual.id, ...(await viaHeredadaDe(tx, actual.id)) } as Prisma.InputJsonValue,
        },
      });
      // Unida a la original: la misma flecha que crea conectar_tarjetas, sin dependencia (el ajuste no espera a nadie).
      await tx.conexionTarjeta.create({ data: { tableroId: actual.tableroId, origenId: actual.id, destinoId: nueva.id, esDependencia: false } });
    }
    const nota = ajuste
      ? `respuesta del dueño a una duda que sigue: ${corto} (creó «${ajuste.titulo}»)`
      : `respuesta del dueño a una duda que sigue: ${corto}${soloSi ? " (solo confirmó: no hay nada que ajustar)" : ""}`;
    await pedido.anotar(tx, estadoAntes, estadoAntes, nota.slice(0, 400));
    await tocarTableros(tx, [actual.tableroId], ahora);
    return { ok: true, estado: estadoAntes, reparaciones: actual.reparaciones, ajusteId: ajuste?.id ?? null, link: linkDeLaTarjeta(actual.id) };
  });
  await cerrarAlertasDeTarjeta(pedido.workspaceId, actual.id, "RESPUESTA");
  return salida;
}

/**
 * Responder por voz desde Claude (herramienta responder_pregunta_de_tarjeta). La clave es del negocio y la cuenta es la que la
 * creó: solo responde el dueño (o Sistemas en tarjetas de Tecnología, mientras dure su permiso) y nunca mientras el Coordinador
 * trabaja la tarjeta. Usa el mismo servicio que la acción `responder`; el historial queda con origen MCP y la cuenta de la persona.
 */
export async function responderPorVoz(contexto: ContextoTablero, tarjetaId: string, texto: unknown, ahora = new Date()) {
  const actual = await tarjetaDelTrabajador({ claveId: "", workspaceId: contexto.workspaceId, nombre: "voz" }, tarjetaId);
  const estadoAntes = actual.estado;
  const tituloDeLaTarjeta = actual.titulo;
  const persona = await personaQueAprueba(contexto.workspaceId, contexto.userId);
  const esSistemas = !persona.esDueno && persona.aprobador?.alcance === ALCANCE_SISTEMAS;
  const veto = esSistemas
    ? vetoDeSistemas(
        persona,
        {
          titulo: actual.titulo,
          detalle: actual.detalle,
          plan: actual.plan,
          extra: textosDelCoordinador(actual.resultado, actual.riesgoMotivo),
          area: (await leerAreasDeTarjetas(contexto.workspaceId, [actual.id])).get(actual.id) ?? null,
        },
        actual.repo && esRepo(actual.repo) ? actual.repo : null,
        actual.zonaProtegida,
        ahora,
      )
    : null;
  const prohibido = puedeResponderPorVoz({ estado: actual.estado, persona, vetoDeSistemas: veto, conDudaQueSigue: tieneDudaQueSigue(actual.resultado) });
  if (prohibido) throw new ErrorDelTrabajador(prohibido, 403);
  const base = { estado: actual.estado, plan: actual.plan, resultado: resultadoComoObjeto(actual.resultado) };
  const duda = dudasQueSiguen(base.resultado).find((d) => d.respondida !== true);
  const pregunta = esperaRespuestaDelDueno(base) ? preguntaDeLaTarjeta(base) : (duda?.pregunta.slice(0, 500) ?? null);
  const salida = await responderPreguntaDeTarjeta({
    workspaceId: contexto.workspaceId,
    actual,
    cuerpo: { texto, quien: persona.nombre.slice(0, 100) },
    ahora,
    quien: contexto.userId,
    anotar: async (tx, estadoAntes, vuelve, corto) => {
      await tx.historialTarjeta.create({
        data: {
          tarjetaId: actual.id,
          quien: contexto.userId,
          origen: "MCP",
          accion: "estado",
          antes: { estado: estadoAntes } as Prisma.InputJsonValue,
          despues: { estado: vuelve, nota: `respondida por voz desde Claude: ${corto}` } as Prisma.InputJsonValue,
        },
      });
    },
  });
  return { ...salida, antes: estadoAntes, titulo: tituloDeLaTarjeta, pregunta, quien: persona.nombre };
}

/* ───────────────────────────────────────────── tarjetas repetidas (27-nov-2026, parte 1 de 3: solo el CRM) ── */

/** La otra tarjeta de /repetida y de "ya-hecha" con repetidaDe: siempre del mismo tablero y sin borrar. */
type OtraTarjeta = { id: string; numero: number; tableroId: string; estado: string; detalle: string };

async function otraDelMismoTablero(db: Tx, actual: FilaParaTrabajar, otraId: string): Promise<OtraTarjeta> {
  if (otraId === actual.id) throw new ErrorDelTrabajador("Una tarjeta no puede ser repetida de sí misma.", 400);
  const otra = await db.tarjetaTablero.findFirst({
    where: { id: otraId, tableroId: actual.tableroId, borradoEn: null },
    select: { id: true, numero: true, tableroId: true, estado: true, detalle: true },
  });
  if (!otra) throw new ErrorDelTrabajador("No existe esa otra tarjeta en este tablero.", 404);
  return otra;
}

/**
 * La fila que queda en el historial de LA OTRA tarjeta. No cambia su estado: antes y después es el mismo, con la nota.
 * (No usa anotarTrabajador: una otra en ERROR recibiría el "no mandó motivo" que es solo para las que pasan a ERROR.)
 */
async function anotarEnLaOtra(tx: Tx, contexto: ContextoTrabajador, otra: OtraTarjeta, despues: Record<string, unknown>) {
  await tx.historialTarjeta.create({
    data: {
      tarjetaId: otra.id,
      quien: quienEs(contexto),
      origen: "TRABAJADOR",
      accion: "estado",
      antes: { estado: otra.estado } as Prisma.InputJsonValue,
      despues: { estado: otra.estado, ...despues } as Prisma.InputJsonValue,
    },
  });
}

/** Cuántos niveles sube hacia la tarjeta raíz y cuántos baja desde ella al recorrer la familia de una tarea partida. */
const NIVELES_DE_FAMILIA = 5;

/**
 * Las tarjetas que nunca cuentan como parecidas ni como repetidas de esta: ella misma; toda la familia de la tarea partida
 * (madre, abuela, hermanas, primas, hijas y nietas: se sube hasta la raíz y se baja por todas sus partes, con un tope de
 * NIVELES_DE_FAMILIA niveles hacia cada lado, siguiendo padreId y resultado.partida.hijas); y las unidas a ella por una flecha
 * de dependencia, en cualquier dirección (solo las de esta tarjeta).
 */
async function vecinasDe(tx: Tx, actual: FilaParaTrabajar): Promise<Set<string>> {
  const fuera = new Set<string>([actual.id]);

  // Hacia arriba: en cada nivel, la madre por padreId y la que la tiene como parte (SQL_ES_PARTE). Las vistas evitan los ciclos.
  const vistas = new Set<string>([actual.id]);
  let nivel = [actual.id];
  let raices = [actual.id];
  for (let i = 0; i < NIVELES_DE_FAMILIA && nivel.length; i++) {
    const [conPadre, porParte] = await Promise.all([
      tx.tarjetaTablero.findMany({ where: { id: { in: nivel } }, select: { padreId: true } }),
      Promise.all(nivel.map((id) => tx.$queryRawUnsafe<{ id: string }[]>(SQL_ES_PARTE, actual.tableroId, id))),
    ]);
    const madres = new Set<string>();
    for (const fila of conPadre) if (fila.padreId) madres.add(fila.padreId);
    for (const lista of porParte) for (const madre of lista) madres.add(madre.id);
    nivel = [...madres].filter((id) => !vistas.has(id));
    for (const id of nivel) {
      vistas.add(id);
      fuera.add(id);
    }
    if (nivel.length) raices = nivel;
  }

  // Hacia abajo desde la raíz: las hijas por padreId y por resultado.partida.hijas, un nivel entero por consulta.
  // La propia tarjeta también arranca la bajada, para que sus hijas nunca queden fuera aunque la raíz esté más lejos que el tope.
  const bajadas = new Set<string>([...raices, actual.id]);
  let abajo = [...new Set([...raices, actual.id])];
  for (let i = 0; i < NIVELES_DE_FAMILIA && abajo.length; i++) {
    const [porPadre, filas] = await Promise.all([
      tx.tarjetaTablero.findMany({ where: { padreId: { in: abajo } }, select: { id: true } }),
      tx.tarjetaTablero.findMany({ where: { id: { in: abajo } }, select: { resultado: true } }),
    ]);
    const hijas = new Set<string>(porPadre.map((fila) => fila.id));
    for (const fila of filas) for (const id of partidaDelResultado(fila.resultado)?.hijas ?? []) hijas.add(id);
    abajo = [...hijas].filter((id) => !bajadas.has(id));
    for (const id of abajo) {
      bajadas.add(id);
      fuera.add(id);
    }
  }
  for (const id of raices) fuera.add(id);

  const flechas = await tx.conexionTarjeta.findMany({
    where: { esDependencia: true, OR: [{ origenId: actual.id }, { destinoId: actual.id }] },
    select: { origenId: true, destinoId: true },
  });
  for (const flecha of flechas) {
    fuera.add(flecha.origenId);
    fuera.add(flecha.destinoId);
  }
  return fuera;
}

/** Cuántas parecidas devuelve como mucho, y cuánto de su detalle y su plan. */
const MAXIMO_DE_PARECIDAS = 100;
const MAXIMO_TEXTO_DE_PARECIDA = 4000;

const numerosDe = (valor: unknown): number[] =>
  Array.isArray(valor) ? valor.filter((numero): numero is number => Number.isInteger(numero) && (numero as number) > 0) : [];

/**
 * POST /:id/parecidas (desde PLANEANDO, solo lee): las tarjetas del mismo tablero y del mismo repo, sin borrar, que podrían repetir
 * a esta. Entran las activas y las terminadas (HECHO, FALLIDO o ERROR) en los últimos DIAS_DE_PARECIDAS días, aunque estén
 * archivadas. Quedan fuera las vecinas (vecinasDe) y las parejas que el dueño ya revisó (parejasRevisadas, en las dos direcciones):
 * sus números quedan en resultado.repetidasRevisadas. No cambia el estado.
 * -> { tarjetas: [{ id, numero, codigo, titulo, detalle, estado, plan, commit, creadaEn }], repetidasRevisadas, yaMarcada }
 */
async function tarjetasParecidas(contexto: ContextoTrabajador, actual: FilaParaTrabajar, ahora: Date) {
  void contexto;
  if (!actual.repo) return { ok: true, estado: actual.estado, tarjetas: [], repetidasRevisadas: [], yaMarcada: false, link: linkDeLaTarjeta(actual.id) };
  const desde = new Date(ahora.getTime() - DIAS_DE_PARECIDAS * 24 * 60 * 60_000);
  const terminados = [...ESTADOS_TERMINADOS_DE_PARECIDAS];
  return prisma.$transaction(async (tx) => {
    const fresca = await tx.tarjetaTablero.findFirst({ where: { id: actual.id, estado: actual.estado, borradoEn: null }, select: { resultado: true } });
    if (!fresca) throw new ErrorDelTrabajador("La tarjeta cambió mientras tanto.", 409);
    const fuera = await vecinasDe(tx, actual);
    const filas = await tx.tarjetaTablero.findMany({
      where: {
        tableroId: actual.tableroId,
        repo: actual.repo,
        borradoEn: null,
        id: { notIn: [...fuera] },
        tipo: { usaEstados: true },
        OR: [
          { estado: { notIn: terminados } },
          { estado: { in: terminados }, OR: [{ terminadaEn: { gte: desde } }, { terminadaEn: null, actualizadoEn: { gte: desde } }] },
        ],
      },
      orderBy: { creadoEn: "desc" },
      take: MAXIMO_DE_PARECIDAS,
      select: { id: true, numero: true, titulo: true, detalle: true, estado: true, plan: true, resultado: true, creadoEn: true },
    });

    // Las parejas revisadas: la marca de "posible repetida" puede estar en esta o en la otra (las dos direcciones).
    const resultados = new Map<string, unknown>([[actual.id, fresca.resultado], ...filas.map((fila) => [fila.id, fila.resultado] as [string, unknown])]);
    const marcadas = await tx.historialTarjeta.findMany({
      where: { tarjetaId: { in: [...resultados.keys()] }, despues: { path: ["categoria"], equals: CATEGORIA_POSIBLE_REPETIDA } },
      select: { tarjetaId: true },
    });
    const conMarca = new Set(marcadas.map((fila) => fila.tarjetaId));
    for (const [id, resultado] of resultados) {
      if (resultadoComoObjeto(resultadoComoObjeto(resultado).error).categoria === CATEGORIA_POSIBLE_REPETIDA) conMarca.add(id);
    }
    const historial = conMarca.size
      ? await tx.historialTarjeta.findMany({
          where: { tarjetaId: { in: [...conMarca] }, accion: { in: ["estado", "aprobar"] } },
          orderBy: { creadoEn: "asc" },
          select: { tarjetaId: true, accion: true, origen: true, antes: true, despues: true, creadoEn: true, deshechoEn: true },
        })
      : [];
    const revisadasDe = (id: string) => parejasRevisadas(historial.filter((fila) => fila.tarjetaId === id), resultados.get(id));
    // Ya marcada: esta tarjeta tuvo alguna vez la marca de posible repetida (historial, error.categoria o resultado.posibleRepetida).
    const yaMarcada = conMarca.has(actual.id) || resultadoComoObjeto(fresca.resultado).posibleRepetida != null;
    const revisadas = new Set<number>([...numerosDe(resultadoComoObjeto(fresca.resultado).repetidasRevisadas), ...(conMarca.has(actual.id) ? revisadasDe(actual.id) : [])]);
    for (const fila of filas) if (conMarca.has(fila.id) && revisadasDe(fila.id).includes(actual.numero)) revisadas.add(fila.numero);
    const repetidasRevisadas = [...revisadas].sort((a, b) => a - b);

    const previo = resultadoComoObjeto(fresca.resultado);
    const guardadas = numerosDe(previo.repetidasRevisadas);
    if (guardadas.length !== repetidasRevisadas.length || guardadas.some((numero, indice) => numero !== repetidasRevisadas[indice])) {
      const hecho = await tx.tarjetaTablero.updateMany({
        where: { id: actual.id, estado: actual.estado, borradoEn: null },
        data: { resultado: { ...previo, repetidasRevisadas } as Prisma.InputJsonValue },
      });
      if (hecho.count !== 1) throw new ErrorDelTrabajador("La tarjeta cambió mientras tanto.", 409);
    }

    const tarjetas = filas
      .filter((fila) => !revisadas.has(fila.numero))
      .map((fila) => ({
        id: fila.id,
        numero: fila.numero,
        codigo: codigoDeTarjeta(fila.numero),
        titulo: fila.titulo,
        detalle: (fila.detalle ?? "").slice(0, MAXIMO_TEXTO_DE_PARECIDA),
        estado: fila.estado,
        plan: fila.plan ? fila.plan.slice(0, MAXIMO_TEXTO_DE_PARECIDA) : null,
        commit: commitDelResultado(fila.resultado),
        creadaEn: fila.creadoEn.toISOString(),
      }));
    return { ok: true, estado: actual.estado, tarjetas, repetidasRevisadas, yaMarcada, link: linkDeLaTarjeta(actual.id) };
  });
}

/**
 * POST /:id/repetida (desde PLANEANDO) { tipo, otraId, linea, motivo?, detalleParaLaOtra? }. Todo en una transacción y condicionado
 * al estado que se leyó (si la tarjeta cambió mientras tanto, 409):
 *  - tipo "repetida": esta pasa a FALLIDO con la línea "Repetida de T-X". Si viene detalleParaLaOtra y la otra no lo tiene, se le
 *    agrega bajo "Agregado de T-Y (repetida):". Las flechas de dependencia que salían de esta (las que la esperaban) pasan a la otra,
 *    sin duplicar ni hacer un ciclo (esa no se mueve). La otra NUNCA cambia de estado. La madre partida se cierra si toca.
 *  - tipo "posible": esta pasa a ERROR con la categoría posible_repetida y el motivo "Posible repetida de T-X: <por qué>".
 * Las dos tarjetas quedan con su fila en el historial. La otra no puede ser una vecina (misma familia o unida por una flecha): 409.
 */
async function marcarRepetida(contexto: ContextoTrabajador, actual: FilaParaTrabajar, cuerpo: Record<string, unknown>, ahora: Date) {
  const entrada = repetidaDeEntrada(cuerpo);
  if (typeof entrada === "string") throw new ErrorDelTrabajador(entrada, 400);
  const estado = actual.estado as EstadoTarjetaTablero;
  const a = destinoDeRepetida(entrada.tipo);
  return prisma.$transaction(async (tx) => {
    const otra = await otraDelMismoTablero(tx, actual, entrada.otraId);
    if ((await vecinasDe(tx, actual)).has(otra.id)) {
      throw new ErrorDelTrabajador("Esa tarjeta es de la misma tarea partida o está unida a esta por una flecha de dependencia: no puede ser su repetida.", 409);
    }
    const fresca = await tx.tarjetaTablero.findFirst({ where: { id: actual.id, estado: actual.estado, borradoEn: null }, select: { resultado: true } });
    if (!fresca) throw new ErrorDelTrabajador("La tarjeta cambió mientras tanto.", 409);
    const previo = resultadoComoObjeto(fresca.resultado);
    const cuando = ahora.toISOString();

    if (entrada.tipo === "posible") {
      const motivo = motivoDePosibleRepetida(otra.numero, entrada.motivo ?? entrada.linea);
      const error = { motivo, en: estado, cuando, categoria: CATEGORIA_POSIBLE_REPETIDA, causa: causaDeEntrada(motivo) };
      const hecho = await tx.tarjetaTablero.updateMany({
        where: { id: actual.id, estado: actual.estado, borradoEn: null },
        data: {
          estado: a,
          trabajoVenceEn: null,
          resultado: { ...previo, error, posibleRepetida: { id: otra.id, numero: otra.numero, linea: entrada.linea, cuando } } as Prisma.InputJsonValue,
        },
      });
      if (hecho.count !== 1) throw new ErrorDelTrabajador("La tarjeta cambió mientras tanto.", 409);
      await anotarTrabajador(tx, contexto, actual.id, { estado }, { estado: a, motivo, nota: motivo, categoria: CATEGORIA_POSIBLE_REPETIDA, posibleRepetidaDe: otra.numero });
      await anotarEnLaOtra(tx, contexto, otra, { nota: NOTAS_PARA_LA_OTRA.posible(actual.numero), posibleRepetidaPor: actual.numero });
      await tocarTableros(tx, [actual.tableroId], ahora);
      return { ok: true, estado: a, otra: { id: otra.id, numero: otra.numero }, link: linkDeLaTarjeta(actual.id) };
    }

    // tipo "repetida": FALLIDO con su línea. La salida del tablero la hace el reloj, como con cualquier FALLIDO (archivadas.ts).
    const linea = lineaDeRepetida(otra.numero, entrada.linea);
    const { error: _errorViejo, ...sinError } = previo;
    void _errorViejo;
    const repetida = { de: otra.id, numero: otra.numero, linea, ...(entrada.motivo ? { motivo: entrada.motivo } : {}), cuando };

    // 1. El detalle para la otra (solo si no lo tiene ya). Condicionado al detalle que se leyó: si lo cambiaron recién, 409.
    const detalleNuevo = detalleConLoAgregado(otra.detalle, actual.numero, entrada.detalleParaLaOtra);
    if (detalleNuevo) {
      const cambio = await tx.tarjetaTablero.updateMany({ where: { id: otra.id, detalle: otra.detalle, borradoEn: null }, data: { detalle: detalleNuevo } });
      if (cambio.count !== 1) throw new ErrorDelTrabajador("La otra tarjeta cambió mientras tanto.", 409);
    }

    // 2. Las flechas que salían de esta (las tarjetas que la esperaban) pasan a salir de la otra.
    const conexiones = await tx.conexionTarjeta.findMany({
      where: { tableroId: actual.tableroId },
      select: { id: true, origenId: true, destinoId: true, esDependencia: true },
    });
    const dependencias = conexiones.filter((conexion) => conexion.esDependencia);
    let flechasMovidas = 0;
    let flechasQueQuedaron = 0;
    for (const flecha of dependencias.filter((conexion) => conexion.origenId === actual.id)) {
      const resto = dependencias.filter((conexion) => conexion.id !== flecha.id);
      const existente = conexiones.find((conexion) => conexion.origenId === otra.id && conexion.destinoId === flecha.destinoId);
      const yaDepende = Boolean(existente?.esDependencia);
      if (!yaDepende && dependenciaHaceCiclo(resto, otra.id, flecha.destinoId)) {
        flechasQueQuedaron += 1;
        continue;
      }
      await tx.conexionTarjeta.delete({ where: { id: flecha.id } });
      dependencias.splice(dependencias.indexOf(flecha), 1);
      if (existente && !existente.esDependencia) {
        // Ya había una flecha simple entre las dos: pasa a ser de dependencia (no se puede crear otra igual).
        await tx.conexionTarjeta.update({ where: { id: existente.id }, data: { esDependencia: true } });
        existente.esDependencia = true;
        dependencias.push(existente);
      } else if (!existente) {
        const creada = await tx.conexionTarjeta.create({
          data: { tableroId: actual.tableroId, origenId: otra.id, destinoId: flecha.destinoId, esDependencia: true },
          select: { id: true, origenId: true, destinoId: true, esDependencia: true },
        });
        conexiones.push(creada);
        dependencias.push(creada);
      }
      flechasMovidas += 1;
    }

    // 3. Esta tarjeta pasa a FALLIDO.
    const hecho = await tx.tarjetaTablero.updateMany({
      where: { id: actual.id, estado: actual.estado, borradoEn: null },
      data: { estado: a, trabajoVenceEn: null, resultado: { ...sinError, repetida } as Prisma.InputJsonValue },
    });
    if (hecho.count !== 1) throw new ErrorDelTrabajador("La tarjeta cambió mientras tanto.", 409);
    await anotarTrabajador(
      tx,
      contexto,
      actual.id,
      { estado },
      { estado: a, nota: linea, repetidaDe: otra.numero, ...(flechasMovidas || flechasQueQuedaron ? { flechasMovidas, flechasQueQuedaron } : {}) },
    );
    // 4. El historial de la otra: se cerró como repetida de ella y, si se agregó, el detalle (como una edición, con el antes).
    await anotarEnLaOtra(tx, contexto, otra, { nota: NOTAS_PARA_LA_OTRA.repetida(actual.numero), repetidaPor: actual.numero });
    if (detalleNuevo) {
      await tx.historialTarjeta.create({
        data: {
          tarjetaId: otra.id,
          quien: quienEs(contexto),
          origen: "TRABAJADOR",
          accion: "editar",
          antes: { detalle: otra.detalle } as Prisma.InputJsonValue,
          despues: { detalle: detalleNuevo, nota: NOTAS_PARA_LA_OTRA.detalle(actual.numero) } as Prisma.InputJsonValue,
        },
      });
    }
    // Una parte que se cierra como repetida puede ser la última: la madre se cierra (FALLIDO, como con cualquier parte fallida).
    await cerrarLaMadreSiToca(tx, contexto, actual);
    await tocarTableros(tx, [actual.tableroId], ahora);
    return {
      ok: true,
      estado: a,
      otra: { id: otra.id, numero: otra.numero },
      detalleAgregado: Boolean(detalleNuevo),
      flechasMovidas,
      flechasQueQuedaron,
      link: linkDeLaTarjeta(actual.id),
    };
  });
}

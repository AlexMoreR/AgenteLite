// Las tres etapas del trabajador: PLANEAR, CONSTRUIR y SUBIR. Cada una trabaja en un worktree
// temporal (carpetaTrabajo/wt/...), nunca en la copia del repo, y lo borra al terminar.
//
// - planear:   worktree desde origin/main; `claude -p --permission-mode plan` escribe el plan. -> /plan
// - construir: worktree en la rama tablero/<id>-<slug> desde origin/main; Claude edita (acceptEdits y
//              herramientas acotadas, sin push); el Coordinador (no Claude) hace commit, marca las zonas
//              protegidas que toca (chats, agentes, libro V3, Meta Ads), corre la verificación y las
//              pruebas él mismo, compara el lint con el de main, ensaya la migración (PGlite + producción
//              en BEGIN…ROLLBACK) y empuja SOLO la rama. -> /resultado, que dice si sube sola (subirSolo
//              del repo y sin zonas: el CRM la pasa a SUBIENDO) o espera el sí del dueño (POR_REVISAR).
//              En la nube (25-oct-2026, nube.mjs): las tareas GRANDES y las de desborde las escribe una sesión de
//              `claude --cloud` en la rama tablero/<id> (sin --force); al volver, el Coordinador hace aquí lo mismo.
// - subir:     rebase de la rama sobre origin/main; si main no cambió desde que se construyó no vuelve
//              a compilar, si cambió verifica y ensaya de nuevo; push a main, espera el CI y comprueba
//              la versión. Si el despliegue falla, revert del commit en main (sin --force). -> /subida
// Si algo falla se lanza ErrorDeEtapa con el motivo en palabras sencillas y el detalle técnico debajo
// (y la reversión, si la hubo): el bucle llama /error.
//
// Motores (23-oct-2026): planear y construir los hace Claude Code o Codex CLI (correrMotor), según
// config.motores y lo que decida el planificador (contexto.motorDe: uso de Claude, pausas por límite).
// Lo que construye Codex lo revisa después otro paso (Claude por defecto). El motor solo escribe
// archivos: commit, zonas, verificación, lint, ensayo y subida siguen siendo del Coordinador.
import fs from "node:fs";
import path from "node:path";

import crypto from "node:crypto";

import { agenteDelRepo, decisionDelNecesito, esperaElNecesito, leccionesParaElPrompt, necesitoDe, repoDelNecesito, textoDeIdentidad } from "./agentes.mjs";
import { anotarCorrida, leerSalidaClaude, modeloDeLosArgumentos, registroDeCorrida } from "./consumo.mjs";
import { anotarIncidente, bloqueDeIncidentes, incidentesParaElPrompt } from "./bitacora.mjs";
import { MAXIMO_DE_PARTES, MINIMO_DE_PARTES, FRASES_DE_LA_CAUSA, causaDeLaSubidaFallida, comandoDeLogsDesde, enUnaLinea, recortarAviso, textoDelLogVacio, esErrorDeSesionClaude, esLimiteDeUso, recortar, sinRuido } from "./diagnostico.mjs";
import { ensayarMigraciones, migracionesNuevas } from "./ensayo.mjs";
import { pruebaDeArranque } from "./prueba-de-arranque.mjs";
import { PISO_VERSION_MINUTOS } from "./config.mjs";
import {
  ErrorDeGit,
  archivosCambiados,
  buscarEnMain,
  buscarEnMainPorElPlan,
  crearWorktree,
  diffDeArchivos,
  esRamaDelTrabajador,
  git,
  idCorto,
  nombreDeRama,
  pushARamaBase,
  pushDeRama,
  quitarWorktree,
  ramaExisteEnElRemoto,
  rebaseSobre,
  revertirEnRamaBase,
  urlDelRemoto,
  webDeGithub,
} from "./git.mjs";
import { MODELO_DE_LA_REVISION_PREVIA, dificultadDeLaTarea, modeloDelPaso, nombreDelModelo } from "./modelos.mjs";
import {
  causaDeLaFallaPrevia,
  decidirAntesDePlanear,
  decisionFaltanteDelReintento,
  decisionFaltantePendiente,
  esDecisionYaAnotada,
  esReintentoDeLaTarjeta,
  promptDeRevisionPrevia,
  preguntasQueSeAsumenPorTiempo,
  seLePreguntaAlDueno,
  supuestosDelPlan,
  TOPE_DE_RONDAS,
} from "./decisiones-del-dueno.mjs";
import { dependenciasDeLaRespuesta, esSoloLoDeMain, firmasDeFalla, yaEstaHechoDe } from "./revision-previa.mjs";
import { evidenciaDeCriterios, instruccionDeEvidencia } from "./criterios.mjs";
import {
  dosLineasDeLaSesion,
  dosLineasDelCoordinador,
  motivoDeRevisionQueNoPaso,
  promptDeCorregir,
  promptDeRevisor,
  revisarConCuatro,
  revisorPorClave,
  textoParaLaNube,
} from "./revisores.mjs";
import { esLimiteDeCodex, nombreDelMotor } from "./motores.mjs";
import { abreSesionNueva, commitsDeLaRama, esOrquestador, esperarResultado, lanzarSesionDeLaNube, linksDeIntentosAnteriores, nombreDelProyecto, resultadoDelCommit, sesionFijaDe, tuvoNubeSinSenal } from "./nube.mjs";
import { archivosDelPlan, archivosExistentesDelPlan, noChoca } from "./choques.mjs";
import { archivosDelRepo, estaEn, repoCorrecto } from "./repo-correcto.mjs";
import { vigilarSesion } from "./atasco.mjs";
import { cerrarProcesosEn, comoTexto, correr, detalleDeFalla, lineasQueFallaron, ultimasLineas } from "./procesos.mjs";
import { esperarRecursos, faltanRecursos, medirUnaVez } from "./recursos.mjs";
import { crearSerieDeBuilds, conReintentoPorCandado } from "./candado-de-build.mjs";
import { PRIORIDAD } from "./cola.mjs";
import { tamanoDeLaRespuesta } from "./medir.mjs";
import { carpetaDeIntentos } from "./registro.mjs";
import { migracionDestructiva } from "./riesgo.mjs";
import { opcionDeLaPregunta, preguntasAbiertasDelPlan, repoDeLaRecomendada, seguirConLaRecomendada } from "./preguntas-abiertas.mjs";
import { motivoFrenaEnFeatures, repoParaLaTarjeta } from "./features-auto.mjs";
import { MINUTOS_PARA_RESOLVER, resolverChoque } from "./resolver-choque.mjs";
import { ORDEN_DE_DECISIONES_DEL_DUENO, bloqueDeLaRespuesta, respuestaDeLaTarjeta, respuestasDeLaTarjeta } from "./respuesta-del-dueno.mjs";
import {
  CONFIRMACION_BOT_VENTAS,
  CONFIRMACION_CHATS,
  CONFIRMACION_LIBRO_V3,
  MARCA_GASTO_META_ADS,
  enviosDeLog,
  enviosNuevosDeMensajes,
  erroresDeLog,
  esperaAlDueno,
  erroresNuevosDeLog,
  lineasDeEnvioFallidoDeLog,
  lineasDeErrorNuevasDeLog,
  minutosDeLaVentana,
  planDeclaraGastoEnMetaAds,
  pruebaExtraDeLasZonas,
  zonasTocadas,
} from "./zonas.mjs";

export class ErrorDeEtapa extends Error {
  constructor(message, { zonas = [], reversion = null, limiteDeUso = false, motor = null, categoria = null, archivosCambiados = null, esperaDeCola = false, verificarEnNube = false, paraElDueno = null, sinSesion = false, antesDeDeshacer = null, ciFallo = null } = {}) {
    super(message);
    // 9-dic-2026: el CI de GitHub fue lo que falló ({ paso, corrida }); así la reversión dice "falló el CI (paso: X)" y no "no arrancó".
    this.ciFallo = ciFallo;
    this.zonas = zonas;
    this.reversion = reversion;
    // La causa cuando la etapa ya la sabe (una de CATEGORIAS de diagnostico.mjs): así diagnosticar no adivina.
    this.categoria = categoria;
    // Cuántos archivos llevaba cambiados el trabajo que falló (lo llena construir): decide si se parte la tarea.
    this.archivosCambiados = archivosCambiados;
    // Claude o Codex llegó al límite de uso del plan: no es ERROR de la tarjeta, se suelta y se reintenta
    // después. `motor` dice cuál ("claude" | "codex"; null = ningún motor disponible ahora).
    this.limiteDeUso = limiteDeUso;
    this.motor = motor;
    // Una tarea nueva de aizen1 esperó demasiado turno en la cola de pasos pesados ANTES de empezar (conTurno): no es
    // culpa de la tarjeta; se suelta sin contar el intento y vuelve a la fila del tablero (26-oct-2026).
    this.esperaDeCola = esperaDeCola;
    // Lo que verificó la nube ya no es lo que se subiría (confiarEnResultado): se repara verificándolo otra vez en la nube.
    this.verificarEnNube = verificarEnNube;
    // 29-oct-2026: las 2 líneas para el dueño (por qué se paró / qué decisión necesita) cuando la revisión no pasó: el
    // bucle las manda tal cual como motivo del ERROR en vez del resumen de 3 líneas.
    this.paraElDueno = paraElDueno;
    // 24-nov-2026 (parte 2): la sesión de Claude de aizen1 se venció. No es ERROR de la tarjeta: se suelta sin contar intento
    // ni reparación y el Coordinador entra en pausa (sesion-claude.mjs) hasta que se entre otra vez (claude auth login).
    this.sinSesion = sinSesion;
    // 25-nov-2026: lo que se vio justo antes de deshacer una versión que "no arrancó" (esperarVersion): /api/version, las
    // últimas líneas del log de actualizar.sh y si la reversión es "falsa".
    this.antesDeDeshacer = antesDeDeshacer;
  }
}

// El reconocimiento del límite de uso de Claude vive ahora en diagnostico.mjs (puro); se sigue exportando de acá.
export { esLimiteDeUso };

const MINUTO = 60_000;

/** El entorno de los comandos: sin acceso a ninguna base real (DATABASE_URL apunta a nada). */
export function entornoSeguro() {
  return {
    ...process.env,
    DATABASE_URL: "postgresql://trabajador:no-usar@127.0.0.1:1/no_usar",
    DIRECT_URL: "postgresql://trabajador:no-usar@127.0.0.1:1/no_usar",
  };
}

/**
 * Los topes del CRM por etapa (minutos, reglas-trabajador.ts: MINUTOS_POR_ETAPA). Pasado el tope el CRM pasa la
 * tarjeta a ERROR por su cuenta (y cuenta), así que el reloj de la etapa nunca se estira más allá (1 min antes).
 */
export const TOPE_DEL_CRM = { planear: 20, construir: 90, subir: 80 };

/**
 * Un reloj de la etapa: cuánto le queda y un error claro si ya no queda. `extender` suma el tiempo que se esperó al PC
 * o a la cola de pasos pesados, pero sin pasar de `topeMinutos` (el del CRM menos 1; sin tope = como antes).
 * Si se acaba el tiempo y buena parte se fue esperando turno (cola.mjs), no es culpa de la tarea: la categoría es
 * pc_sobrecargado (se suelta y se reintenta sin contar), no tiempo_agotado.
 */
function relojDeEtapa(minutos, nombre, { topeMinutos = null } = {}) {
  const inicio = Date.now();
  let limite = inicio + minutos * MINUTO;
  const techo = topeMinutos ? inicio + (topeMinutos - 1) * MINUTO : Infinity;
  let esperadoMs = 0;
  return {
    resta() {
      const queda = limite - Date.now();
      if (queda <= 0) {
        if (esperadoMs >= 2 * MINUTO) {
          throw new ErrorDeEtapa(`Se acabó el tiempo de ${nombre} esperando turno para compilar (${Math.round(esperadoMs / MINUTO)} min en la cola de aizen1). Se reintenta sin contar.`, {
            categoria: "pc_sobrecargado",
          });
        }
        throw new ErrorDeEtapa(`Se pasó del tiempo de ${nombre} (${minutos} min).`, { categoria: "tiempo_agotado" });
      }
      return queda;
    },
    extender(ms) {
      esperadoMs += Math.max(0, ms);
      limite = Math.min(techo, limite + Math.max(0, ms));
    },
    esperado: () => esperadoMs,
  };
}

/**
 * Corre `fn` con un turno de la cola de pasos pesados de aizen1 (cola.mjs). El tiempo de espera se le devuelve al reloj
 * de la etapa (hasta el tope del CRM). Sin cola en el contexto (--una-vez), corre enseguida.
 * Con prioridad "preparar" (una tarea NUEVA de aizen1, antes de que Claude escriba nada) la espera tiene tope:
 * config.colaPesada.esperaMaximaMinutos. Pasado, ErrorDeEtapa con esperaDeCola y procesar() la suelta sin contar el
 * intento (26-oct-2026: "GitHub Actions 1/3" y "3/3" esperaron ~90 min detrás de las verificaciones de la nube y el
 * candado del CRM venció con ERROR). El latido no puede parar el tope del CRM (cuenta desde que se tomó la tarjeta).
 */
async function conTurno(contexto, reloj, prioridad, que, fn) {
  const cola = contexto.colaPesada;
  if (!cola) return fn();
  const inicio = Date.now();
  const antes = cola.estado();
  if (antes.ocupados >= antes.maximo) {
    contexto.registro?.info?.(`espero turno para ${que} (cola de pasos pesados: corre ${antes.corriendo.join(", ") || "otro"}; ${antes.esperando} en fila)`);
  }
  // Solo en aizen1: lo que vuelve de la nube ya tiene trabajo hecho (no se suelta por esperar el lint de main).
  const topeMinutos = prioridad === PRIORIDAD.preparar && contexto.lugar !== "nube" ? Number(contexto.config?.colaPesada?.esperaMaximaMinutos) || 0 : 0;
  let senal = contexto.senal;
  let vencimiento = null;
  let seCanso = false;
  let cortar = null;
  if (topeMinutos > 0) {
    const control = new AbortController();
    cortar = () => control.abort();
    if (contexto.senal?.aborted) control.abort();
    else contexto.senal?.addEventListener?.("abort", cortar, { once: true });
    vencimiento = setTimeout(() => {
      seCanso = true;
      control.abort();
    }, topeMinutos * MINUTO);
    senal = control.signal;
  }
  let liberar;
  try {
    liberar = await cola.tomar({ prioridad, senal, que: `${contexto.etiqueta ?? ""} ${que}`.trim() });
  } catch (error) {
    if (error?.cancelado && seCanso && !contexto.senal?.aborted) {
      const ahora = cola.estado();
      throw new ErrorDeEtapa(
        `Esperé ${topeMinutos} min turno para ${que} en la cola de pasos pesados de aizen1 (corre ${ahora.corriendo.join(", ") || "otro"}; ${ahora.esperando} en fila) sin empezar: la suelto sin contar el intento y vuelve a la fila del tablero.`,
        { esperaDeCola: true },
      );
    }
    if (error?.cancelado) throw new ErrorDeEtapa(`Se canceló la espera para ${que}: la tarjeta venció en el CRM.`, { categoria: "coordinador_cortado" });
    throw error;
  } finally {
    if (vencimiento) clearTimeout(vencimiento);
    if (cortar) contexto.senal?.removeEventListener?.("abort", cortar);
  }
  const esperado = Date.now() - inicio;
  if (esperado > 5000) {
    reloj.extender(esperado);
    contexto.registro?.info?.(`turno para ${que} después de ${Math.round(esperado / 1000)} s en la cola`);
  }
  try {
    return await fn();
  } finally {
    liberar();
  }
}

/**
 * Antes de un comando pesado (verificación, build): si OTRAS sesiones están corriendo y el PC pasó de los límites,
 * espera (hasta config.limites.esperaMaximaMinutos) a que baje, y ese tiempo NO se descuenta del reloj de la etapa.
 * Sin otras sesiones la carga es de esta misma, así que no espera.
 */
async function esperarAlPc(contexto, reloj, que) {
  const { medidor, config, registro, senal, otrasSesiones } = contexto;
  const maximoMs = (config.limites?.esperaMaximaMinutos ?? 0) * MINUTO;
  // Con la cola de pasos pesados, los comandos pesados ya van de a uno: la CPU alta es de ese mismo paso, no se espera.
  if (contexto.colaPesada) return;
  if (!medidor || !maximoMs || !(otrasSesiones?.() > 0)) return;
  const falta = faltanRecursos(medidor.medir(), config.limites);
  if (!falta) return;
  registro?.info?.(`espero al PC antes de ${que} (${falta}); como mucho ${config.limites.esperaMaximaMinutos} min y no se descuenta del reloj de la etapa`);
  const { esperadoMs, liberado } = await esperarRecursos({ medir: () => medidor.medir(), limites: config.limites, maximoMs, senal });
  reloj.extender(esperadoMs);
  registro?.info?.(`esperé ${Math.round(esperadoMs / 1000)} s al PC${liberado ? "" : " (sigue lleno: sigo igual)"}`);
}

/** Cierra lo que la sesión dejó corriendo dentro de su carpeta y borra el candado de Next (.next/lock). */
async function cerrarRestos(contexto, carpeta) {
  try {
    const cerrados = await cerrarProcesosEn(carpeta);
    fs.rmSync(path.join(carpeta, ".next", "lock"), { force: true });
    if (cerrados) contexto.registro?.aviso?.(`cerré ${cerrados} proceso(s) que la sesión dejó corriendo en ${carpeta}`);
  } catch {
    // Limpiar no puede tumbar la tarjeta.
  }
}

/**
 * Para carpeta_trabada: cierra procesos, borra .next/lock y saca las carpetas de trabajo (worktrees) de esta
 * tarjeta, para que el próximo intento arranque en una carpeta sana. Nunca lanza.
 */
export async function limpiarCarpetasDeTrabajo(contexto, tarjeta) {
  const repo = contexto.config.repos[tarjeta.repo];
  for (const etapa of ["plan", "construir", "subir", "partir", "nube"]) {
    const carpeta = carpetaDe(contexto, tarjeta, etapa);
    if (!fs.existsSync(carpeta)) continue;
    await cerrarRestos(contexto, carpeta);
    if (repo) await quitarWorktree(repo, carpeta, etapa === "subir" ? `subida/${idCorto(tarjeta.id)}` : etapa === "construir" ? nombreDeRama(tarjeta) : undefined);
    else fs.rmSync(carpeta, { recursive: true, force: true, maxRetries: 3 });
  }
}

function configDelRepo(contexto, tarjeta) {
  const repo = contexto.config.repos[tarjeta.repo];
  if (!repo) throw new ErrorDeEtapa(`El repo "${tarjeta.repo}" no está configurado en este PC (config.local.json -> repos).`);
  if (!fs.existsSync(repo.ruta)) throw new ErrorDeEtapa(`No existe la carpeta del repo ${tarjeta.repo}: ${repo.ruta}.`);
  // 23-nov-2026: las tarjetas de Features suben solas en todas las zonas (features-auto.mjs); las demás, como diga la configuración.
  return repoParaLaTarjeta(repo, tarjeta);
}

/**
 * YA_ESTA_HECHO (27-oct-2026): ¿ese commit existe de verdad y ya está en la rama base? Una sesión que se equivoca no cierra tarjetas:
 * si el commit no existe o no está en main, devuelve false y la etapa sigue como si la palabra no se hubiera escrito.
 */
export async function commitEstaEnMain(repo, commit) {
  if (!/^[0-9a-f]{7,40}$/i.test(String(commit ?? ""))) return false;
  const existe = await git(repo.ruta, ["cat-file", "-e", `${commit}^{commit}`], { permitirFallo: true });
  if (existe.codigo !== 0) return false;
  const dentro = await git(repo.ruta, ["merge-base", "--is-ancestor", commit, `${repo.remoto}/${repo.ramaBase}`], { permitirFallo: true });
  return dentro.codigo === 0;
}

/**
 * NO CAMBIÓ NADA (25-nov-2026, parte 3 de «las 4 fallas repetidas»): Claude terminó sin cambiar ningún archivo y no escribió
 * YA_ESTA_HECHO. ¿Lo pedido ya está en main? Busca con buscarEnMain (git.mjs: el commit con el id corto de la tarjeta, o la mayoría
 * de las palabras del título y un archivo del plan) y lo comprueba con commitEstaEnMain, el mismo chequeo de YA_ESTA_HECHO.
 * Devuelve { commit, motivo } (como yaEstaHechoDe) o null. Nunca lanza: si no se pudo buscar, null (y se repara como siempre).
 */
export async function yaEstaEnMain(contexto, tarjeta) {
  try {
    const repo = configDelRepo(contexto, tarjeta);
    // El manual y las notas de cambios pendientes los nombran casi todos los planes: no sirven para reconocer la tarea.
    const archivos = archivosDelPlan(tarjeta.plan).filter((ruta) => !noChoca(ruta, []));
    const encontrado = await buscarEnMain(repo, tarjeta, archivos);
    if (!encontrado) {
      // 29-nov-2026: si por id y título no hay nada, se prueban las comprobaciones del plan (migración repetida, archivos y funciones).
      const porElPlan = await yaEstaEnMainPorElPlan(contexto, tarjeta, repo);
      return porElPlan ? { commit: porElPlan.commit, motivo: enUnaLinea(`Claude no cambió ningún archivo. ${porElPlan.motivo}`, 300) } : null;
    }
    if (!(await commitEstaEnMain(repo, encontrado.commit))) {
      contexto.registro?.aviso?.(`buscarEnMain dio el commit ${encontrado.commit.slice(0, 10)}, pero no está en ${repo.remoto}/${repo.ramaBase}: no le creo`);
      return null;
    }
    const motivo =
      encontrado.por === "id"
        ? `Claude no cambió ningún archivo y el commit de la tarjeta «${encontrado.asunto}» ya está en ${repo.ramaBase}`
        : `Claude no cambió ningún archivo y el commit «${encontrado.asunto}» de ${repo.ramaBase} coincide con el título y toca ${encontrado.archivo}, que nombra el plan`;
    return { commit: encontrado.commit, motivo: enUnaLinea(motivo, 300) };
  } catch (error) {
    contexto.registro?.aviso?.(`no se pudo buscar en main si ya estaba hecho (${String(error?.message ?? error).split("\n")[0]}): se repara como siempre`);
    return null;
  }
}

/** Las comprobaciones del plan (git.mjs: buscarEnMainPorElPlan) confirmadas con commitEstaEnMain. { commit, motivo } o null. */
async function yaEstaEnMainPorElPlan(contexto, tarjeta, repo) {
  const encontrado = await buscarEnMainPorElPlan(repo, tarjeta.plan);
  if (!encontrado) return null;
  if (!(await commitEstaEnMain(repo, encontrado.commit))) {
    contexto.registro?.aviso?.(`buscarEnMainPorElPlan dio el commit ${encontrado.commit.slice(0, 10)}, pero no está en ${repo.remoto}/${repo.ramaBase}: no le creo`);
    return null;
  }
  return encontrado;
}

/**
 * ANTES DE PLANEAR O CONSTRUIR (29-nov-2026, «si ya está en main, HECHO sin construir»): solo las comprobaciones del plan, sin
 * Claude y sin buscar por título. `tarjeta.plan` puede ser el plan recién escrito (se pasa `plan`). { commit, motivo } o null.
 */
export async function yaEstaEnMainAntesDeConstruir(contexto, tarjeta, plan = tarjeta?.plan) {
  try {
    const repo = configDelRepo(contexto, tarjeta);
    const encontrado = await yaEstaEnMainPorElPlan(contexto, { ...tarjeta, plan }, repo);
    return encontrado ? { commit: encontrado.commit, motivo: enUnaLinea(`Ya estaba hecho en ${repo.ramaBase} antes de construir: ${encontrado.motivo}`, 300) } : null;
  } catch (error) {
    contexto.registro?.aviso?.(`no se pudo revisar si el plan ya estaba en main (${String(error?.message ?? error).split("\n")[0]}): se sigue como siempre`);
    return null;
  }
}

/** El otro repo de cada uno: el plan que nombra archivos de uno puede ser del otro. */
export const OTRO_REPO = { gestion: "aizencrm", aizencrm: "gestion" };
/** Tope de rutas que se miran con git (un plan normal nombra menos de 30). */
const MAX_RUTAS_POR_REVISAR = 80;

/**
 * NUNCA CONSTRUIR EN EL REPO EQUIVOCADO (27-nov-2026): ¿los archivos que el plan da por existentes (los de la parte 5 sin "(nuevo)")
 * están en la rama base del repo de la tarjeta? Los que faltan se buscan en el otro repo configurado (gestion ↔ aizencrm).
 * -> { faltan, repoCorrecto, accion }: "ninguna" (no falta nada, o no se pudo mirar), "cambiar_repo" (todos los que faltan están en
 * el otro repo: repoCorrecto es ese) o "replanear" (faltan y no están en ninguno). Nunca lanza: si algo falla, o si el otro repo
 * no está configurado en este PC (no se puede saber de cuál es), "ninguna".
 * No se miran los globs, el manual ni las notas de cambios pendientes (casi todos los planes los nombran).
 */
export async function revisarArchivosDelRepo({ tarjeta, plan, config, registro = null }) {
  const nada = { faltan: [], repoCorrecto: null, accion: "ninguna" };
  try {
    const rutas = archivosExistentesDelPlan(plan ?? tarjeta?.plan)
      .map((ruta) => ruta.replace(/\/+$/, ""))
      .filter((ruta) => ruta && !ruta.includes("*") && !noChoca(ruta, []))
      .slice(0, MAX_RUTAS_POR_REVISAR);
    if (!rutas.length) return nada;
    // Sin el otro repo en este PC no se puede saber si el plan es de allá: se sigue como hoy (nunca peor que antes).
    const claveDelOtro = OTRO_REPO[tarjeta.repo];
    const otro = claveDelOtro ? config.repos?.[claveDelOtro] : null;
    if (!otro || !fs.existsSync(otro.ruta)) return nada;
    const repo = configDelRepo({ config }, tarjeta);
    // 29-nov-2026: se compara con el listado de git ls-tree (repo-correcto.mjs), por nombre o por final de ruta: un nombre suelto
    // (quote-wizard-modal.tsx) o una ruta incompleta del plan que sí existe ya no se da por faltante. Siempre se miran los dos repos.
    const archivosPropios = await archivosDelRepo(repo);
    if (!archivosPropios) return nada;
    const faltan = rutas.filter((ruta) => !estaEn(archivosPropios, ruta));
    if (!faltan.length) return nada;
    const archivosDelOtro = await archivosDelRepo(otro);
    if (!archivosDelOtro) return nada;
    const enNingunoDeLosDos = faltan.filter((ruta) => !estaEn(archivosDelOtro, ruta));
    if (!enNingunoDeLosDos.length) return { faltan, repoCorrecto: claveDelOtro, accion: "cambiar_repo" };
    return { faltan: enNingunoDeLosDos, repoCorrecto: null, accion: "replanear" };
  } catch (error) {
    registro?.aviso?.(`no se pudo mirar si los archivos del plan están en el repo (${String(error?.message ?? error).split("\n")[0]}): se sigue como siempre`);
    return nada;
  }
}

/**
 * YA_ESTA_HECHO comprobado con git (27-nov-2026, incidente T-956; un solo criterio para el plan, construir en aizen1 y en la nube).
 * `ya` = { commit, motivo } (yaEstaHechoDe). Si el commit que citó la sesión está en main, vale tal cual. Si no, se busca el commit
 * equivalente de main con buscarEnMain (el del id corto de la tarjeta, o el que coincide con el título y toca un archivo del plan)
 * y se confirma con commitEstaEnMain: vale con el hash real de main y la nota dice los dos ("la sesión citó X; en main es Y").
 * Sin ningún equivalente -> null y el aviso "no le creo". Nunca lanza.
 */
export async function comprobarYaHecho(contexto, repo, tarjeta, ya) {
  if (!ya) return null;
  if (await commitEstaEnMain(repo, ya.commit)) return ya;
  try {
    const archivos = archivosDelPlan(tarjeta?.plan).filter((ruta) => !noChoca(ruta, []));
    const encontrado = await buscarEnMain(repo, tarjeta, archivos);
    if (encontrado && (await commitEstaEnMain(repo, encontrado.commit))) {
      const corto = encontrado.commit.slice(0, 10);
      contexto.registro?.info?.(`la sesión dijo YA_ESTA_HECHO con el commit ${ya.commit}, que no está en ${repo.ramaBase}; en ${repo.ramaBase} es ${corto} («${encontrado.asunto}»)`);
      const motivo = `la sesión citó ${ya.commit}; en ${repo.ramaBase} es ${corto}${ya.motivo ? ` — ${ya.motivo}` : ""}`;
      return { commit: encontrado.commit, motivo: enUnaLinea(motivo, 300), citado: ya.commit };
    }
  } catch (error) {
    contexto.registro?.aviso?.(`no se pudo buscar en main el commit equivalente a ${ya.commit} (${String(error?.message ?? error).split("\n")[0]})`);
  }
  contexto.registro?.aviso?.(`la sesión dijo YA_ESTA_HECHO con el commit ${ya.commit}, pero no está en ${repo.remoto}/${repo.ramaBase} ni hay uno equivalente: no le creo`);
  return null;
}

/** Lo que la sesión dijo de la revisión previa: { yaHecho: { commit, motivo } } (comprobado con git), { dependeDe: [...] } o null. */
async function palabrasDeRevisionPrevia(contexto, repo, tarjeta, texto, ventana) {
  const ya = await comprobarYaHecho(contexto, repo, tarjeta, yaEstaHechoDe(texto, ventana));
  if (ya) return { yaHecho: ya };
  const dependeDe = dependenciasDeLaRespuesta(texto, ventana);
  return dependeDe.length ? { dependeDe } : null;
}

const carpetaDe = (contexto, tarjeta, etapa) => path.join(contexto.config.carpetaTrabajo, "wt", `${idCorto(tarjeta.id)}-${etapa}`);

/**
 * Corre un comando de la etapa; si falla, ErrorDeEtapa con `motivo` (en palabras sencillas, para el
 * dueño) y debajo el detalle técnico (el comando y lo último que dijo).
 */
async function paso(contexto, comando, { cwd, reloj, que, motivo, entrada, prioridad = PRIORIDAD.verificar }) {
  const ejecutar = () => conTurno(contexto, reloj, prioridad, comoTexto(comando), () => pasoSinTurno(contexto, comando, { cwd, reloj, que, motivo, entrada }));
  if (!/\bbuild\b/.test(comoTexto(comando))) return ejecutar();
  // Un build (26-oct-2026): nunca dos a la vez en la misma carpeta; si aun así aparece el candado de Next, espera, limpia el
  // candado viejo y reintenta, SIN contar intento y sin descontar la espera del reloj de la etapa (candado-de-build.mjs).
  const candado = contexto.config.candadoDeBuild ?? {};
  const { valor } = await SERIE_DE_BUILDS.correr(cwd, () =>
    conReintentoPorCandado(ejecutar, {
      maximoEsperas: candado.maximoEsperas ?? 10,
      esperaMs: (candado.esperaSegundos ?? 60) * 1000,
      limpiar: () => cerrarRestos(contexto, cwd),
      // La serie ya garantiza que no hay otro build de este proceso en esta carpeta: lo que quede es un resto viejo.
      hayOtroBuild: () => false,
      esperar: contexto.esperar,
      extender: (ms) => reloj.extender(ms),
      registro: contexto.registro,
      senal: contexto.senal,
    }),
  );
  return valor;
}

/** Los builds de este Coordinador: uno a la vez por carpeta (candado-de-build.mjs). */
export const SERIE_DE_BUILDS = crearSerieDeBuilds();

async function pasoSinTurno(contexto, comando, { cwd, reloj, que, motivo, entrada }) {
  const { config, senal } = contexto;
  const timeoutMs = Math.min(reloj.resta(), config.tiempos.comandoMinutos * MINUTO);
  // La salida completa queda en un archivo (intentos/<tarjeta>/salida-...): si el comando falla, el diagnóstico
  // lee las líneas que fallaron y el final, no solo el principio.
  const tarjetaCorta = path.basename(cwd).replace(/-(?:plan|construir|subir|partir|revisar)$/, "");
  const archivoSalida = path.join(config.carpetaTrabajo, "intentos", tarjetaCorta, `salida-${new Date().toISOString().replace(/[:.]/g, "-")}-${path.basename(String(comando[comando.length - 1]))}.log`);
  const resultado = await correr(comando, { cwd, env: entornoSeguro(), senal, timeoutMs, entrada, archivoSalida });
  if (resultado.cancelado) throw new ErrorDeEtapa(`Se canceló ${que}: la tarjeta venció en el CRM.`, { categoria: "coordinador_cortado" });
  if (resultado.vencido) {
    // ¿Se pasó de tiempo porque el PC estaba saturado? (22-23-oct-2026: las pruebas tardaban el triple con 3 sesiones a la vez).
    const { cpu, memoria } = contexto.medidor ? contexto.medidor.medir() : await medirUnaVez(300);
    const saturado = faltanRecursos({ cpu, memoria }, config.limites);
    throw new ErrorDeEtapa(
      `${motivo ?? `Falló ${que}`}: se pasó del tiempo (${comoTexto(comando)})${saturado ? ` con el PC saturado (CPU ${cpu} %, memoria ${memoria} %)` : ""}.`,
      { categoria: saturado ? "pc_sobrecargado" : "tiempo_agotado" },
    );
  }
  if (resultado.codigo !== 0) {
    const falla = new ErrorDeEtapa(
      `${motivo ?? `Falló ${que}`}. No se subió nada.\nDetalle técnico (${comoTexto(comando)}):\n${detalleDeFalla(resultado)}`,
    );
    // La salida completa (el final): verificar() la compara con lo que ya fallaba en main (revision-previa.mjs).
    falla.salida = `${resultado.salida ?? ""}\n${resultado.errores ?? ""}`;
    throw falla;
  }
  // Salió bien: la salida completa ya no hace falta.
  if (resultado.archivoSalida) fs.rmSync(resultado.archivoSalida, { force: true });
  return resultado;
}

/** Por qué falló un comando de verificación, en palabras sencillas. */
function motivoDeVerificacion(comando, esPrueba) {
  if (esPrueba) return "Fallaron las pruebas que ya existen";
  const texto = comoTexto(comando);
  if (/\btsc\b/.test(texto)) return "No compiló: el código tiene errores de tipos (TypeScript)";
  if (/\bbuild\b/.test(texto)) return "No compiló: falló el build";
  if (/prisma\s+generate/.test(texto)) return "No compiló: el esquema de la base (Prisma) tiene un error";
  return "No pasó la verificación";
}

/** Anota en consumo-pendiente.jsonl lo que gastó una corrida de Claude. Nunca lanza ni rompe la corrida. */
function anotarConsumo(contexto, consumo, leida, ok) {
  if (!consumo) return;
  try {
    const { texto, ...medida } = leida;
    anotarCorrida(contexto.config.carpetaTrabajo, registroDeCorrida({ tarjetaId: consumo.tarjetaId, paso: consumo.paso, intento: consumo.intento, ok, ...medida }), contexto.registro);
  } catch (error) {
    contexto.registro?.aviso?.(`consumo: no se pudo armar la fila (${String(error?.message ?? error).split("\n")[0]})`);
  }
}

/** Correr Claude con el prompt por stdin. Devuelve lo que contestó. */
async function claude(contexto, argumentos, prompt, { cwd, timeoutMs, que, consumo }) {
  const { config, senal } = contexto;
  const comando = [...config.comandoClaude, ...argumentos];
  // Los subagentes que lance esta sesión usan el modelo de config.modelos.subagentes (Sonnet), no Opus.
  const env = { ...entornoSeguro(), CLAUDE_CODE_SUBAGENT_MODEL: config.modelos?.subagentes ?? "sonnet" };
  const vigia = vigilarSesion(config, cwd, contexto.vigilanteDeAtasco);
  const resultado = await correr(comando, { cwd, entrada: prompt, timeoutMs, senal, env, vigilar: vigia ?? undefined });
  if (resultado.cancelado) throw new ErrorDeEtapa(`Se canceló Claude (${que}): la tarjeta venció en el CRM.`, { categoria: "coordinador_cortado" });
  if (resultado.atascado) {
    throw new ErrorDeEtapa(
      `La sesión de Claude se quedó quieta ${Math.round((vigia?.quietoMs?.() ?? config.atasco.minutos * MINUTO) / MINUTO)} min al ${que} (no tocó archivos ni usó el procesador): se cortó como sesión atascada.`,
      { categoria: "sesion_atascada" },
    );
  }
  if (resultado.vencido) throw new ErrorDeEtapa(`Claude tardó más de ${Math.round(timeoutMs / MINUTO)} min en ${que}: se cortó.`, { categoria: "tiempo_agotado" });
  // Sin el aviso "Ignoring N permissions.allow entries… this workspace has not been trusted" (23-24-oct-2026: salía en
  // cada sesión, encabezaba el error y escondía la causa real: el límite de uso o las tareas en segundo plano). No hace
  // daño: las herramientas van por --allowedTools en la línea de comando, no por .claude/settings.json.
  const cola = ultimasLineas(sinRuido(`${resultado.errores}\n${resultado.salida}`), 20);
  // La sesión de Claude vencida (24-nov-2026, parte 2): no es culpa de la tarjeta; el bucle la suelta y pausa el Coordinador.
  if (resultado.codigo !== 0 && esErrorDeSesionClaude(cola)) {
    throw new ErrorDeEtapa(`La sesión de Claude está vencida al ${que}:\n${cola}`, { sinSesion: true, motor: "claude" });
  }
  if (resultado.codigo !== 0) {
    anotarConsumo(contexto, consumo, leerSalidaClaude(resultado.salida, { modelo: modeloDeLosArgumentos(argumentos) }), false);
    throw new ErrorDeEtapa(`Claude falló al ${que} (código ${resultado.codigo}):\n${cola}`, { limiteDeUso: esLimiteDeUso(cola), motor: "claude" });
  }
  // Con --output-format json la salida trae el uso real: se saca el texto y la medida; el resto del código sigue recibiendo el texto.
  const leida = leerSalidaClaude(resultado.salida, { modelo: modeloDeLosArgumentos(argumentos) });
  const texto = leida.texto.trim();
  const anotar = (ok) => anotarConsumo(contexto, consumo, leida, ok);
  if (!texto) {
    anotar(false);
    throw new ErrorDeEtapa(`Claude no contestó nada al ${que}.`);
  }
  // A veces sale con código 0 y solo el aviso (un texto corto, no un plan ni un resumen): la sesión vencida o el límite.
  const crudo = resultado.salida.trim();
  if ((texto.length < 300 && esErrorDeSesionClaude(texto)) || (crudo.length < 300 && esErrorDeSesionClaude(crudo))) {
    anotar(false);
    throw new ErrorDeEtapa(`La sesión de Claude está vencida al ${que}: ${texto}`, { sinSesion: true, motor: "claude" });
  }
  if ((texto.length < 300 && esLimiteDeUso(texto)) || (crudo.length < 300 && esLimiteDeUso(crudo))) {
    anotar(false);
    throw new ErrorDeEtapa(`Claude llegó a su límite de uso al ${que}: ${texto}`, { limiteDeUso: true, motor: "claude" });
  }
  anotar(!leida.esError);
  return texto;
}

/**
 * Correr Codex CLI (23-oct-2026) sin interacción:
 *   codex exec --cd <worktree> --sandbox <read-only|workspace-write> --skip-git-repo-check --color never
 *              --output-last-message <archivo> -
 * El prompt va por stdin ("-"); la respuesta final la deja Codex en el archivo (fuera del worktree, para
 * que no entre en el commit). Nunca --dangerously-bypass-approvals-and-sandbox: Codex solo escribe
 * archivos dentro del worktree; el commit, las verificaciones y la subida los hace el Coordinador.
 */
async function codex(contexto, prompt, { cwd, timeoutMs, que, sandbox }) {
  const { config, senal } = contexto;
  const respuesta = path.join(config.carpetaTrabajo, "codex", `${path.basename(cwd)}-${Date.now()}.txt`);
  fs.mkdirSync(path.dirname(respuesta), { recursive: true });
  const comando = [
    ...config.comandoCodex,
    "exec",
    "--cd",
    cwd,
    "--sandbox",
    sandbox,
    "--skip-git-repo-check",
    "--color",
    "never",
    "--output-last-message",
    respuesta,
    "-",
  ];
  try {
    const resultado = await correr(comando, { cwd, entrada: prompt, timeoutMs, senal, env: entornoSeguro() });
    if (resultado.cancelado) throw new ErrorDeEtapa(`Se canceló Codex (${que}): la tarjeta venció en el CRM.`, { categoria: "coordinador_cortado" });
    if (resultado.vencido) throw new ErrorDeEtapa(`Codex tardó más de ${Math.round(timeoutMs / MINUTO)} min en ${que}: se cortó.`, { categoria: "tiempo_agotado" });
    const cola = ultimasLineas(`${resultado.errores}\n${resultado.salida}`, 20);
    if (resultado.codigo !== 0) {
      throw new ErrorDeEtapa(`Codex falló al ${que} (código ${resultado.codigo}):\n${cola}`, { limiteDeUso: esLimiteDeCodex(cola), motor: "codex" });
    }
    const texto = (fs.existsSync(respuesta) ? fs.readFileSync(respuesta, "utf8") : resultado.salida).trim();
    if (!texto) throw new ErrorDeEtapa(`Codex no contestó nada al ${que}.`);
    if (texto.length < 300 && esLimiteDeCodex(texto)) {
      throw new ErrorDeEtapa(`Codex llegó a su límite de uso al ${que}: ${texto}`, { limiteDeUso: true, motor: "codex" });
    }
    return texto;
  } finally {
    fs.rmSync(respuesta, { force: true });
  }
}

/** Los argumentos de Claude para cada paso: planear en modo plan; construir y revisar con acceptEdits acotado. */
function argumentosDeClaude(config, paso, tarjeta, modeloElegido) {
  const modelo = ["--model", modeloElegido ?? modeloDelPaso(config, paso, tarjeta)];
  if (paso === "planear") return ["-p", ...modelo, "--permission-mode", "plan", "--output-format", "json"];
  // Construir y revisar NO lanzan subagentes (24-oct-2026: una sesión lanzó 2 en segundo plano y se quedó
  // esperándolos horas): hacen todo ellas, en primer plano. Planear sí puede, porque ahí no se queda esperando.
  const sinSubagentes = (herramientas) => herramientas.filter((herramienta) => !HERRAMIENTAS_DE_SUBAGENTES.includes(herramienta));
  return [
    "-p",
    ...modelo,
    "--permission-mode",
    "acceptEdits",
    "--output-format",
    "json",
    "--allowedTools",
    ...sinSubagentes(config.herramientasPermitidas),
    "--disallowedTools",
    ...new Set([...config.herramientasProhibidas, ...HERRAMIENTAS_DE_SUBAGENTES]),
  ];
}

/** Las herramientas con las que una sesión lanza subagentes o tareas en segundo plano. */
export const HERRAMIENTAS_DE_SUBAGENTES = ["Agent", "Task"];

/**
 * Correr un MOTOR ("claude" | "codex") para un paso ("planear" | "construir" | "revisar") en `cwd`.
 * Planear solo lee (Claude en modo plan, Codex con --sandbox read-only); construir y revisar editan el
 * worktree (Claude acceptEdits con herramientas acotadas, Codex --sandbox workspace-write).
 */
export async function correrMotor(contexto, motor, paso, prompt, { cwd, timeoutMs, que, tarjeta, modelo, pasoConsumo }) {
  contexto.registro?.info?.(`${que}: motor: ${motor}${motor === "claude" ? `, modelo: ${nombreDelModelo(modelo ?? modeloDelPaso(contexto.config, paso, tarjeta))}` : ""}`);
  if (motor === "codex") return codex(contexto, prompt, { cwd, timeoutMs, que, sandbox: paso === "planear" ? "read-only" : "workspace-write" });
  const pasoDeConsumo = pasoConsumo ?? (paso === "planear" ? "plan" : paso === "construir" && tarjeta?.reparacion ? "reparar" : paso);
  return claude(contexto, argumentosDeClaude(contexto.config, paso, tarjeta, modelo), prompt, { cwd, timeoutMs, que, consumo: { tarjetaId: tarjeta?.id, paso: pasoDeConsumo, intento: tarjeta?.intentos ?? 1 } });
}

/** Qué motor hace `paso` ahora (lo decide el planificador con el uso de Claude y las pausas). */
function motorDelPaso(contexto, paso) {
  const motor = contexto.motorDe ? contexto.motorDe(paso) : paso === "revisar" ? contexto.config.motores.revisar : contexto.config.motores[paso];
  if (!motor && paso !== "revisar") {
    throw new ErrorDeEtapa(`Ningún motor disponible para ${paso} (Codex en pausa por su límite y sin respaldo de Claude): se reintenta después.`, {
      limiteDeUso: true,
      motor: null,
    });
  }
  return motor ?? null;
}

/** La última línea del plan dice quién lo escribió: así el resultado sabe el motor del plan. */
// Con modelo: "Plan escrito con: Claude Code (Opus)". Sin modelo (planes viejos o Codex): como antes.
const MARCA_DEL_PLAN = /^Plan escrito con: (Claude Code|Codex)(?: \(([^)\n]+)\))?\s*$/im;
const firmaDelPlan = (motor, modelo) => `Plan escrito con: ${motor === "codex" ? "Codex" : `Claude Code${modelo ? ` (${nombreDelModelo(modelo)})` : ""}`}`;
/** El modelo con que se escribió el plan ("Opus", "Sonnet"...), o null. */
export function modeloDelPlan(plan) {
  return String(plan ?? "").match(MARCA_DEL_PLAN)?.[2]?.trim() || null;
}
export function motorDelPlan(plan) {
  const marca = String(plan ?? "").match(MARCA_DEL_PLAN);
  return marca ? (marca[1] === "Codex" ? "codex" : "claude") : null;
}

/** La revisión no se come el tiempo de construir: como mucho esto. */
const REVISAR_MAXIMO_MINUTOS = 20;

export const MOTIVO_ENSAYO = "El ensayo de la migración falló: la migración no corre bien en la base. No se subió nada.";

const REGLAS_DE_ZONAS =
  "No toques Meta Ads (anuncios, campañas, píxel), el bot de ventas (el agente que atiende WhatsApp) ni el libro del agente V3.";

/**
 * El manual (26-oct-2026): las tareas NO lo editan (todas lo tocaban y eso las ponía en fila, de a una). Dejan una nota
 * en su propio archivo y el Coordinador junta las notas en el manual una vez por noche (manual-nocturno.mjs).
 */
export const rutaDeLaNota = (tarjeta) => `docs/cambios-pendientes/${idCorto(tarjeta.id)}.md`;
const reglaDelManual = (tarjeta) =>
  `No edites docs/que-es-esta-aplicacion.md, aunque el plan lo diga. Si tu cambio agrega un modelo, una pantalla, una automatización, una limitación o una advertencia de operación, escríbelo en ${rutaDeLaNota(tarjeta)} (formato en docs/cambios-pendientes/README.md: la sección con su título "## ..." del manual y la línea "- \`clave\`: descripción").`;

/** Subagentes (22-oct-2026): más rápido y mejor revisado. Los subagentes siguen las mismas reglas. */
const SUBAGENTES_AL_PLANEAR =
  "Usa subagentes (herramienta Agent) para investigar el código en paralelo: por ejemplo uno que encuentre dónde vive lo que hay que cambiar y otro que busque las pruebas y los usos que se pueden romper. Ellos tampoco cambian archivos.";
// Construir NO usa subagentes (24-oct-2026): el intento de las 2:23 p. m. lanzó 2 en segundo plano, dijo
// "Revisaré de nuevo en unos 30 minutos" y se quedó esperando desde las 3:11 p. m.
const SUBAGENTES_AL_CONSTRUIR = [
  "- Haz TODO tú, en esta misma sesión, en orden y en PRIMER PLANO. PROHIBIDO lanzar subagentes (herramienta Agent o Task) o cualquier cosa en segundo plano, y PROHIBIDO quedarte esperando algo (nada de \"reviso de nuevo en unos minutos\"): si un comando tarda, córrelo en primer plano y espera su resultado aquí mismo.",
  "- Trabaja en este orden: primero investiga el código que toca el plan; después edita; escribe o completa las pruebas del cambio;",
  "  al terminar, REVISA tu cambio completo (git diff y git status) buscando errores, casos que faltan y reglas rotas, y arréglalo antes de entregar.",
].join("\n");
/** Codex no tiene subagentes: lo mismo, hecho por él en orden. */
const SIN_SUBAGENTES_AL_PLANEAR = "Antes de planear, investiga el código: dónde vive lo que hay que cambiar, las pruebas y los usos que se pueden romper.";
const SIN_SUBAGENTES_AL_CONSTRUIR = [
  "- Haz todo tú, en orden y en primer plano; nunca dejes nada corriendo en segundo plano ni te quedes esperando algo para después.",
  "- Trabaja en este orden: primero investiga el código que toca el plan; después edita; escribe o completa las pruebas del cambio;",
  "  al terminar, REVISA tu cambio completo (git diff y git status) buscando errores, casos que faltan y reglas rotas, y arréglalo antes de entregar.",
  "- Si un comando necesita internet o la base y no puede correr acá, sigue: el Coordinador corre tsc, build, lint y las pruebas después.",
].join("\n");

function contextoDeLaTarjeta(tarjeta) {
  const error = tarjeta.resultado?.error?.motivo;
  return [
    `Tarea: ${tarjeta.titulo}`,
    `Tablero: ${tarjeta.tablero}`,
    `Detalle:\n${tarjeta.detalle || "(sin detalle)"}`,
    // 29-nov-2026: lo que el dueño ya contestó a una pregunta del Coordinador; vacío (y se descarta) si no hay respuesta.
    bloqueDeLaRespuesta(respuestasDeLaTarjeta(tarjeta)),
    tarjeta.intentos > 1 ? `Es el intento ${tarjeta.intentos}.${error ? ` El anterior falló así:\n${error}` : ""}` : "",
    // Lo que el cerebro del negocio (Google Drive) ya tiene decidido sobre esto: se respeta, no se vuelve a discutir.
    tarjeta.cerebro ? `Lo que el CEREBRO del negocio ya tiene decidido y toca esta tarea (respétalo al planear; si el plan lo contradice, dilo claro):\n${tarjeta.cerebro}` : "",
    tarjeta.riesgo
      ? `Riesgo que ya tiene la tarjeta en el CRM: ${tarjeta.riesgo}${tarjeta.riesgoMotivo ? ` (${tarjeta.riesgoMotivo})` : ""}. Es solo un punto de partida: tú revisas el plan y pones tu propia línea RIESGO.`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/**
 * Reparación (24-oct-2026): lo que el Coordinador ya sabe del intento anterior que falló. `tarjeta.reparacion` =
 * { numero, de, causa, categoria, error, estrategia, queCambia } (lo arma el bucle con lo que trae /tomar). `patchAplicado`:
 * el trabajo del intento anterior ya está puesto en los archivos del worktree.
 */
export function bloqueDeReparacion(tarjeta, { patchAplicado = false } = {}) {
  const r = tarjeta.reparacion;
  // Retomada sin haber fallado (pausa por uso de Claude, límite de uso, espera en fila): lo escrito antes ya está puesto.
  if (!r) {
    return patchAplicado
      ? [
          "RETOMADA: esta tarjeta se detuvo a medias sin ningún error (por ejemplo la pausa por uso de Claude) y el trabajo que ya habías escrito YA está aplicado en los archivos de este worktree (míralo con git status y git diff).",
          "Continúa desde ahí: no lo escribas otra vez, termina lo que falte del plan.",
          patchAplicado?.conflictos?.length ? `OJO: main cambió y estos archivos quedaron con MARCAS DE CONFLICTO (<<<<<<< / ======= / >>>>>>>): ${patchAplicado.conflictos.join(", ")}. Resuélvelas PRIMERO y borra todas las marcas.` : "",
        ]
          .filter(Boolean)
          .join("\n")
      : "";
  }
  // 30-oct-2026: el bloque empieza con la causa y qué cambia frente al intento anterior (no se repite a ciegas).
  return [
    `CAUSA: ${enUnaLinea(r.causa) || "el Coordinador no supo la causa"}${r.categoria ? ` (categoría: ${r.categoria})` : ""}`,
    `QUÉ CAMBIA: ${enUnaLinea(r.queCambia) || "se corrige solo la causa de arriba, sin rehacer lo demás"}`,
    `REPARACIÓN ${r.numero} de ${r.de ?? 3}: el intento anterior falló y SOLO eso hay que corregir.`,
    r.error ? `El error exacto es:\n${recortar(r.error, 3500)}` : "",
    "Corrige solo eso y no rehagas lo demás.",
    r.categoria === "sesion_atascada"
      ? "El intento anterior se atascó esperando tareas en segundo plano. En ESTE intento no lances subagentes ni dejes nada en segundo plano, y no esperes nada: haz todo tú, en primer plano, y termina."
      : "",
    patchAplicado
      ? "El trabajo del intento anterior YA está aplicado en los archivos de este worktree (míralo con git status y git diff): parte de ahí, no lo escribas otra vez."
      : "El trabajo del intento anterior no se pudo conservar: empieza desde la base, pero con la causa de arriba presente para no repetir el error.",
    patchAplicado?.conflictos?.length
      ? `OJO: main cambió desde el intento anterior y estos archivos quedaron con MARCAS DE CONFLICTO (<<<<<<< / ======= / >>>>>>>): ${patchAplicado.conflictos.join(", ")}. Resuélvelas PRIMERO: deja lo nuevo de main y suma lo de esta tarea, y borra todas las marcas. El Coordinador no sube nada que tenga marcas.`
      : "",
    r.estrategia === "opus" ? "Ya falló dos veces por lo mismo: antes de editar, piensa con calma por qué y busca otra forma de resolverlo." : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** La identidad del agente del proyecto de la tarjeta: va al principio del primer bloque de las instrucciones. */
function identidadDelAgente(repo) {
  return textoDeIdentidad(agenteDelRepo(repo));
}

/** Las lecciones que el agente aprendió de sus fallas (agentes.mjs): van en las instrucciones de planear y de construir. Vacío si no hay. */
export function bloqueDeLecciones(lecciones) {
  const texto = String(lecciones ?? "").trim();
  return texto ? `Lecciones de este proyecto: no repitas estas fallas.\n${texto}` : "";
}

/** Las lecciones de ESTE agente leídas de su archivo en aizen1 (carpetaTrabajo/lecciones/<clave>.md); "" si no hay o no se pueden leer. */
function leccionesDelAgente(contexto, repo) {
  try {
    return leccionesParaElPrompt(agenteDelRepo(repo, undefined, contexto.config.carpetaTrabajo));
  } catch {
    return "";
  }
}

/**
 * Los incidentes ya vistos en el repo (bitacora.mjs): docs/incidentes.md de la copia `raiz` (por defecto la carpeta del repo) y
 * los anotados en carpetaTrabajo/incidentes/<repo>.md. "" si no hay o no se pueden leer.
 */
function incidentesDelRepo(contexto, repo, raiz = repo?.ruta) {
  try {
    return incidentesParaElPrompt({ raizDelRepo: raiz, carpetaTrabajo: contexto.config.carpetaTrabajo, repo: repo.clave, config: contexto.config });
  } catch {
    return "";
  }
}

/** El cierre de construir (26-oct-2026): el resumen termina con 3 líneas fijas que el Coordinador manda al CRM con la subida. */
const INSTRUCCION_DEL_RESUMEN =
  'Termina con un RESUMEN corto en español sencillo: qué cambiaste, qué archivos y cómo lo probaste. Las ÚLTIMAS 3 líneas de tu respuesta, en este orden y con estas palabras exactas al comienzo de cada una:\nQué se hizo: <una frase>\nQué se ve ahora: <una frase: lo que cambia para el dueño o las asesoras>\nQué revisar juntos: <una frase: lo que conviene mirar con el dueño>';

/** Cuándo usar "NECESITO:" (26-oct-2026): el Coordinador lo ve, deja la tarjeta esperando y le avisa UNA vez al dueño. */
const INSTRUCCION_NECESITO =
  'Si de verdad no puedes seguir sin algo que solo el dueño puede darte (una clave, un acceso o una decisión), escribe en una línea sola, al principio de la línea: "NECESITO: <clave|acceso|decisión> <qué necesitas y para qué>". Úsalo SOLO cuando no hay otra salida (no por una duda pequeña): la tarea queda parada esperando al dueño y no se reintenta. Nunca le escribas a un cliente.';

/**
 * Revisión previa (27-oct-2026): dos palabras que la sesión escribe cuando lo pedido no se puede hacer ahora. El Coordinador las lee
 * y deja la tarjeta esperando (DEPENDE_DE) o la cierra como HECHO (YA_ESTA_HECHO, solo si el commit está de verdad en main).
 */
const INSTRUCCION_DEPENDE_DE =
  'Si descubres que lo pedido necesita algo que OTRA tarjeta todavía no subió a main (una página, una función, una tabla), no lo inventes ni lo dupliques: escribe en una línea sola, al principio de la línea: "DEPENDE_DE: <id o «título» de esa tarjeta>". La tarjeta queda esperando a esa otra y arranca sola cuando suba, sin gastar intentos.';
const INSTRUCCION_YA_HECHO =
  'Si lo pedido YA está hecho en main, escribe en una línea sola, al principio de la línea: "YA_ESTA_HECHO: <commit> — <motivo en una frase>" (el commit de main donde quedó, que el Coordinador comprueba con git).';

/** Los repos entre los que se puede pasar una tarjeta (/cambiar-repo acepta solo estos). */
const REPOS_PARA_CAMBIAR = ["gestion", "aizencrm"];

/** El texto en minúsculas y sin tildes (para buscar frases en el plan). */
const sinTildesNiMayusculas = (texto) =>
  String(texto ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/**
 * CAMBIO DE REPO DESDE EL PLAN (27-nov-2026, parte 3 de «nunca construir en el repo equivocado»): ¿el plan dice que lo pedido vive
 * en el otro repo? { repo, motivo } o null. En este orden: la línea "OTRO_REPO: <gestion|aizencrm> — motivo" (la pide
 * promptDelPlan), un "NECESITO: … pasar la tarjeta a Gestion" (repoDelNecesito), una pregunta abierta cuya opción recomendada es
 * pasar al otro repo (repoDeLaRecomendada) o una frase como "solo existe en el repo Gestion". Un repo igual al de la tarjeta, o
 * que no sea gestion ni aizencrm, no cuenta.
 */
export function otroRepoDelPlan(texto, repoActual) {
  const sirve = (repo) => (REPOS_PARA_CAMBIAR.includes(repo) && repo !== repoActual ? repo : null);
  const lineas = String(texto ?? "").split(/\r?\n/);
  for (const linea of lineas) {
    const calce = /^[\s>*_#-]*\**otro_repo\**\s*:\s*\**\s*["'«`]?([a-z]+)["'»`]?\**\s*(?:[—–:-]+\s*)?(.*)$/.exec(sinTildesNiMayusculas(linea));
    const repo = calce && sirve(calce[1]);
    if (repo) {
      const motivo = linea.replace(/^[^:]*:\s*\**\s*["'«`]?\p{L}+["'»`]?\**\s*(?:[—–:-]+\s*)?/u, "").replace(/\*+/g, "").trim();
      return { repo, motivo: enUnaLinea(motivo || `El plan dice que lo pedido vive en el repo ${repo}`, 300) };
    }
  }
  const delNecesito = sirve(repoDelNecesito(texto));
  if (delNecesito) return { repo: delNecesito, motivo: enUnaLinea(`El plan pide: ${necesitoDe(texto)?.detalle ?? `pasar la tarjeta a ${delNecesito}`}`, 300) };
  for (const pregunta of preguntasAbiertasDelPlan(texto)) {
    const elegida = opcionDeLaPregunta(pregunta);
    const repo = sirve(repoDeLaRecomendada(elegida));
    if (repo) return { repo, motivo: enUnaLinea(`La opción recomendada del plan es «${elegida.opcion}» (pregunta: ${elegida.pregunta})`, 300) };
  }
  for (const linea of lineas) {
    const calce = /\b(?:solo|unicamente)\s+(?:existe|existen|esta|estan|vive|viven)\s+en\s+(?:el\s+)?repo(?:sitorio)?\s+(?:de\s+)?["'«`]?([a-z]+)\b/.exec(sinTildesNiMayusculas(linea));
    const repo = calce && sirve(calce[1]);
    if (repo) return { repo, motivo: enUnaLinea(linea.replace(/^[\s>*_#-]*/, "").replace(/\*+/g, ""), 300) };
  }
  return null;
}

/** La instrucción de la línea OTRO_REPO para el plan (el otro repo es el que no es el de la tarjeta). */
function instruccionDeOtroRepo(repo) {
  const otro = REPOS_PARA_CAMBIAR.find((clave) => clave !== repo.clave) ?? "gestion";
  return `Si lo pedido vive en el OTRO repo (los archivos, pantallas o tablas que hay que cambiar están en "${otro}" y no en "${repo.clave}"), no planees aquí: escribe en una línea sola, al principio de la línea, "OTRO_REPO: ${otro} — <motivo en una frase>". El Coordinador le cambia el repo a la tarjeta y la vuelve a planear allá. No lo pidas con NECESITO ni como pregunta abierta.`;
}

/**
 * Las decisiones del dueño que faltaban y el plan debe dejar escritas como supuesto (3.ª ronda de preguntas previas, o desde el
 * 8-dic-2026 las de caso raro y clienta, que no se preguntan: `sinPreguntar`); vacío sin ellas.
 */
export function bloqueDeLoQueAsumi(asumido) {
  const todas = (Array.isArray(asumido) ? asumido : []).filter((decision) => decision?.pregunta);
  if (!todas.length) return "";
  // 10-dic-2026 (regla de las 12 h): preguntas de caso raro o de la clienta que el dueño no contestó en más de 12 h.
  const vencidas = todas.filter((decision) => decision.pasaron12h);
  const lista = todas.filter((decision) => !decision.pasaron12h);
  // 9-dic-2026: lo que ya se le avisó al dueño por WhatsApp con su opción (`sigueCon`): se planea con esa opción y queda en «Lo que asumí».
  const avisadas = lista.filter((decision) => decision.sigueCon);
  const otras = lista.filter((decision) => !decision.sigueCon);
  const bloques = [];
  if (avisadas.length) {
    bloques.push(
      [
        "Estas decisiones del dueño no están escritas. Ya se le avisaron por WhatsApp y la tarjeta NO espera su respuesta: no se las preguntes. Planea con la opción que va después de «sigue con» y escribe en el plan una sección \"Lo que asumí:\" con cada una y esa opción, para que el dueño la pueda corregir:",
        ...avisadas.map((decision) =>
          decision.anterior
            ? `- (${decision.categoria}) ${decision.pregunta} — sigue con: ${decision.sigueCon}; el intento anterior asumió ${decision.anterior} y falló: no lo vuelvas a asumir`
            : `- (${decision.categoria}) ${decision.pregunta} — sigue con: ${decision.sigueCon}`,
        ),
      ].join("\n"),
    );
  }
  // Las que no se avisaron: cada grupo con su encabezado (no se mezclan: «no se le preguntan», «solo se avisó la más importante» y «3 rondas»).
  const grupos = [
    [
      otras.filter((decision) => decision.sinPreguntar),
      "Estas decisiones del dueño no están escritas y no se le preguntan (son de caso raro o de lo que ve la clienta, sin precios, envíos, garantía ni promesas). No las preguntes: planea con la opción que recomiendas y escribe en el plan una sección \"Lo que asumí:\" con cada una y la opción que tomaste, para que el dueño la pueda corregir:",
    ],
    [
      otras.filter((decision) => decision.sinAvisar),
      "Estas decisiones del dueño tampoco están escritas; en esta pasada solo se le avisó la más importante y la tarjeta no espera respuesta. No las preguntes: planea con la opción que recomiendas y escribe en el plan una sección \"Lo que asumí:\" con cada una y la opción que tomaste, para que el dueño la pueda corregir:",
    ],
    [
      otras.filter((decision) => !decision.sinPreguntar && !decision.sinAvisar),
      "Al dueño ya se le hicieron 3 rondas de preguntas y estas decisiones siguen sin respuesta. No se las vuelvas a preguntar: planea igual y escribe en el plan una sección \"Lo que asumí:\" con cada una de estas decisiones y la opción que tomaste (la más prudente), para que el dueño la pueda corregir:",
    ],
  ];
  for (const [decisiones, encabezado] of grupos) {
    if (!decisiones.length) continue;
    bloques.push(
      [
        encabezado,
        ...decisiones.map((decision) =>
          decision.anterior
            ? `- (${decision.categoria}) ${decision.pregunta} — el intento anterior asumió ${decision.anterior} y falló: no lo vuelvas a asumir`
            : `- (${decision.categoria}) ${decision.pregunta}`,
        ),
      ].join("\n"),
    );
  }
  if (vencidas.length) {
    bloques.push(
      [
        `Estas decisiones del dueño no están escritas y se le preguntaron hace más de ${12} horas sin respuesta (son de caso raro o de lo que ve la clienta, sin precios, envíos, garantía ni promesas). La tarjeta no espera más: no se las vuelvas a preguntar. Planea con la opción recomendada y escribe en el plan una sección "Lo que asumí:" con cada una y la opción que tomaste, para que el dueño la pueda corregir:`,
        ...vencidas.map((decision) => `- (${decision.categoria}) ${decision.pregunta} — opción recomendada: ${decision.opcion}`),
      ].join("\n"),
    );
  }
  return bloques.join("\n\n");
}

export function promptDelPlan(tarjeta, repo, motor = "claude", { lecciones = "", incidentes = "" } = {}) {
  return [
    `${identidadDelAgente(repo)} Eres parte del Coordinador de Sistemas de Magilus. Tienes que escribir un PLAN para esta tarea del repositorio "${repo.clave}". ${
      motor === "codex" ? "Estás en modo de solo lectura" : "Estás en modo plan"
    }: NO cambies ningún archivo, solo lee el código y planea.`,
    contextoDeLaTarjeta(tarjeta),
    bloqueDeLecciones(lecciones),
    bloqueDeIncidentes(incidentes),
    bloqueDeReparacion(tarjeta),
    [
      "Escribe el plan en español sencillo, para el dueño del negocio (no es programador), con estas partes:",
      "1. Qué se cambia.",
      "2. Qué efecto tiene (para el negocio, las asesoras o los clientes).",
      "3. Riesgos.",
      "4. Migración de base de datos: sí o no. Si sí, cuál (solo aditiva y escrita a mano). El CRM revisa esta parte buscando SQL destructivo: NO escribas las palabras DROP, DELETE, UPDATE, RENAME ni TRUNCATE (ni siquiera para decir que no se usan) salvo que de verdad se vayan a usar.",
      "5. Archivos que se tocan.",
      "6. Cómo se va a probar.",
      // 2-nov-2026 (un solo sí de verdad): cada pregunta abierta trae su opción recomendada y el Coordinador sigue con esa
      // (preguntas-abiertas.mjs: seguirConLaRecomendada); el plan ya no espera al dueño por preguntas.
      // 29-oct-2026 (spec-writer de la Software Factory): criterios de aceptación, fuera de alcance y supuestos (criterios.mjs).
      'Al final, en este orden: "CRITERIOS DE ACEPTACIÓN:" (lista numerada; cada punto un comportamiento observable y cómo se comprueba: un comando, una página y qué debe mostrar, o un archivo y qué debe contener; que lo compruebe alguien que solo tiene el repo), "FUERA DE ALCANCE:" (lo que quien construye podría querer hacer y no debe) y "SUPUESTOS:" (las decisiones que tomaste donde el pedido era ambiguo, cada una con su razón en una línea; una decisión de negocio, como precios, textos públicos, qué es gratis o pagado o dinero, no se supone: va a PREGUNTAS ABIERTAS). Corto. Un plan sin criterios no se aprueba solo.',
      'De ÚLTIMA, una sección "PREGUNTAS ABIERTAS:" con cada duda que no pudiste resolver leyendo el código (lo que hay que confirmar, decidir o revisar antes de construir, una pieza de otro sistema que no comprobaste), una por línea, y en la MISMA línea tu opción recomendada: "- ¿A o B? Recomendada: A". Si no tienes ninguna, escribe "PREGUNTAS ABIERTAS: ninguna". No las escondas en los riesgos. NUNCA le preguntes al dueño cosas técnicas (código, rutas, endpoints, nombres de campos o de archivos, migraciones, refactors, pruebas, "ruta vieja", "firmar la confirmación"): esas las decides tú y las escribes en SUPUESTOS. En PREGUNTAS ABIERTAS solo va lo que cambia algo que el dueño o una clienta ven, o lo que toca plata (precios, envíos, garantía, promesas, políticas). El plan no espera al dueño por una pregunta: el Coordinador sigue con la opción recomendada (si no la escribes, con la primera opción que pusiste) y se lo avisa al dueño, así que recomienda la que harías tú.',
    ].join("\n"),
    `Reglas: ${REGLAS_DE_ZONAS} Si la tarea lo requiere, dilo claro al principio del plan: "TOCA ZONA PROTEGIDA: <cuál y por qué>".`,
    motor === "codex" ? SIN_SUBAGENTES_AL_PLANEAR : SUBAGENTES_AL_PLANEAR,
    "En la parte 5 escribe cada archivo con su ruta completa desde la raíz del repo (por ejemplo src/features/coach/servicio.ts): el Coordinador la usa para no construir a la vez dos tareas que tocan lo mismo. Marca con \"(nuevo)\" cada archivo que se crea (por ejemplo src/features/coach/nuevo.ts (nuevo)): antes de construir, el Coordinador mira que los demás ya existan en este repo y, si son de otro repo, cambia la tarjeta de repo.",
    fraseAlTerminar(repo),
    instruccionDeRiesgo(Boolean(repo.featuresAuto)),
    bloqueDeLoQueAsumi(tarjeta.decisionesAsumidas),
    // Solo si el dueño ya respondió algo: sin respuesta no sale (el plan no lleva una sección vacía).
    respuestasDeLaTarjeta(tarjeta).length ? ORDEN_DE_DECISIONES_DEL_DUENO : "",
    INSTRUCCION_NECESITO,
    instruccionDeOtroRepo(repo),
    `Antes de planear revisa que se pueda hacer. ${INSTRUCCION_DEPENDE_DE} ${INSTRUCCION_YA_HECHO} En esos dos casos contesta SOLO esa línea, sin plan.`,
    "Contesta SOLO con el plan.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/**
 * El riesgo del plan (24-oct-2026): el CRM lee esta línea para aprobar solo las tareas sencillas. Los
 * criterios espejan src/features/tableros-inteligentes/services/reglas-riesgo.ts; el CRM además lo
 * revisa por su cuenta (la parte 4 y las rutas de la parte 5), así que marcar BAJO no basta.
 */
export const INSTRUCCION_DE_RIESGO = instruccionDeRiesgo(false);

/**
 * La misma instrucción para Features (23-nov-2026): el RIESGO ALTO y las preguntas abiertas no frenan nada; solo lo que sube presupuesto,
 * prende campañas o crea gasto nuevo en Meta Ads escribe ESPERA TU SÍ.
 */
export function instruccionDeRiesgo(features) {
  return [
  'En las PRIMERAS líneas del plan (junto a la frase "Al terminar: ...") escribe una línea exacta con este formato:',
  "RIESGO: BAJO — <motivo en una frase>",
  "o bien",
  "RIESGO: ALTO — <motivo en una frase>",
  "Es BAJO solo si cumple TODO esto:",
  "- no toca ninguna zona protegida (CHATS, BOT_VENTAS, LIBRO_V3, META_ADS);",
  "- no hay migración, o es solo aditiva (nada de DROP, ALTER destructivo, RENAME, DELETE, UPDATE ni TRUNCATE);",
  "- no toca dinero (abonos, saldos, nómina, comisiones, facturación, pagos), ni permisos, usuarios, contraseñas o credenciales, ni envía mensajes a clientes;",
  "- no toca el propio trabajador (trabajador-tablero/) ni las reglas de aprobación del tablero.",
  "Si algo de eso no se cumple, o tienes duda, es ALTO. Es mejor pedirle permiso al dueño de más que de menos.",
  "",
  "Además, en otra línea exacta, di si el plan puede pasar solo a construir sin esperar el sí del dueño (regla del dueño del 24-oct):",
  "APROBAR PLAN: SOLO",
  "o bien",
  "APROBAR PLAN: ESPERA TU SÍ — <motivo en una línea>",
  features
    ? "Escribe ESPERA TU SÍ SOLO si el plan sube presupuesto, prende (activa) campañas, conjuntos o anuncios o crea gasto nuevo en Meta Ads (son acciones del cambio, no que el texto nombre la regla). En cualquier otro caso (aunque el RIESGO sea ALTO, toque dinero de Gestión o una zona protegida) escribe SOLO: en este tablero el riesgo se escribe para que quede constancia, no para frenar."
    : "Escribe ESPERA TU SÍ solo si el plan toca dinero en Gestión (abonos, saldos, nómina, comisiones, facturación, pagos) o puede subir presupuesto, activar campañas o crear gasto en Meta Ads. En cualquier otro caso (aunque el RIESGO sea ALTO) escribe SOLO.",
  ].join("\n");
}

/**
 * Las pruebas extra de las zonas que suben solas (24-oct-2026): lo que el que construye tiene que dejar escrito en su
 * resumen para que la tarjeta suba sola. Vacío si el repo no tiene zonas que suban solas.
 */
export function reglasDeZonasQueSubenSolas(repo) {
  const zonas = repo.zonasQueSubenSolas ?? [];
  if (!zonas.length) return "";
  const lineas = [
    repo.featuresAuto
      ? `Zonas que suben solas a producción (sin el sí final del dueño; en este tablero lo único que frena es el gasto en Meta Ads): ${zonas.join(", ")}. Deja escrito en tu RESUMEN final lo siguiente (si falta, el Coordinador lo anota como aviso y sube igual con su vigilancia de 30 min):`
      : `Zonas que suben solas a producción (sin el sí final del dueño): ${zonas.join(", ")}. Para que suban solas, deja escrito en tu RESUMEN final lo siguiente (si falta, no sube sola: el libro V3 espera el sí del dueño; chats y el bot de ventas quedan en ERROR con el motivo):`,
  ];
  if (zonas.includes("LIBRO_V3")) {
    lineas.push(
      `- Libro V3: corre el simulador (v3_probar_mensaje / v3_simular_conversacion) con conversaciones reales recientes y escribe "${CONFIRMACION_LIBRO_V3}" y "versión anterior del libro: <número>" (con ese número se vuelve atrás con v3_volver_a_version).`,
    );
  }
  if (zonas.includes("BOT_VENTAS")) {
    lineas.push(`- Bot de ventas: comprueba que no se manda ningún mensaje nuevo ni distinto a clientes fuera de lo pedido y escribe "${CONFIRMACION_BOT_VENTAS}". Si agrega un envío nuevo a clientes que el plan no menciona, la tarjeta queda en ERROR con el motivo. Si se te olvida la frase, el Coordinador lo comprueba con el diff real y la escribe él.`);
  }
  if (zonas.includes("CHATS")) {
    lineas.push(
      `- Chats: sube sola solo si está actualizada con main, compila, pasa TODAS las pruebas, nunca usa force-push y queda con la vigilancia de 30 minutos. COMPRUEBA primero que el cambio no manda ningún mensaje nuevo ni distinto a clientes (ningún envío nuevo en las rutas de chats) y RECIÉN ENTONCES escribe "${CONFIRMACION_CHATS}". Si agrega un envío nuevo a clientes, aunque el plan lo mencione, la tarjeta queda en ERROR con el motivo. Si se te olvida la frase, el Coordinador comprueba el diff real y la escribe él.`,
    );
  }
  if (zonas.includes("META_ADS")) {
    lineas.push(
      `- Meta Ads: NUNCA subas presupuesto (daily_budget, lifetime_budget, bid_amount), prendas (ACTIVE) ni crees campañas, conjuntos o anuncios, ni crees gasto nuevo: eso sigue esperando el sí del dueño (el plan dice "${MARCA_GASTO_META_ADS}"). Leer, reportes, pausar, textos y configuraciones sin gasto sí suben solos.`,
    );
  }
  return lineas.join("\n");
}

/** Lo que el plan tiene que decir al principio: si al terminar sube solo o espera el sí del dueño. */
function fraseAlTerminar(repo) {
  // 23-nov-2026: en Features todo sube solo (zonas incluidas); solo el gasto en Meta Ads espera.
  if (repo.featuresAuto) {
    return [
      'Al principio del plan escribe esta frase: "Al terminar: sube solo a producción" (si toca una zona protegida, agrega "(zona X, con vigilancia de 30 min)"). En este tablero ninguna zona espera el sí del dueño.',
      `Única excepción: si el cambio sube presupuesto, prende (activa) campañas, conjuntos o anuncios o crea gasto nuevo en Meta Ads, escribe una línea "${MARCA_GASTO_META_ADS}: <qué gasta>" y "Al terminar: espera tu sí". Si NO gasta, no escribas esa línea (o escribe "${MARCA_GASTO_META_ADS}: ninguno"): nombrar la regla en el texto no es gastar.`,
    ].join("\n");
  }
  // 1-nov-2026: cada repositorio sube solo salvo `subirSolo: false` explícito.
  if (repo.subirSolo === false) {
    return 'Al principio del plan escribe esta frase: "Al terminar: espera tu sí".';
  }
  const rutas = Object.entries(repo.zonasProtegidas ?? {})
    .map(([zona, globs]) => `${zona}: ${(globs ?? []).join(", ")}`)
    .join("\n");
  return [
    "Al principio del plan escribe UNA de estas dos frases:",
    '- "Al terminar: sube solo a producción" si el cambio NO toca ninguna de las rutas de abajo.',
    '- "Al terminar: espera tu sí (toca chats / agentes / Meta Ads)" si toca alguna (di cuál). Esos cambios se construyen y prueban igual, pero no suben sin el sí del dueño.',
    `Las rutas de chats, agentes, libro V3 y Meta Ads:\n${rutas || "(ninguna configurada)"}`,
    (repo.zonasQueSubenSolas ?? []).length
      ? `Excepción (decisión del dueño, 24-oct-2026; chats, 26-oct-2026): ${repo.zonasQueSubenSolas.join(", ")} SÍ suben solas ("Al terminar: sube solo a producción (zona X, con vigilancia de 30 min)")${repo.zonasQueSubenSolas.includes("CHATS") ? ", CHATS siempre que esté actualizada con main, compile, pase TODAS las pruebas, no use force-push, tenga la confirmación de que no manda mensajes nuevos a clientes y quede con la vigilancia de 30 minutos" : ""}. Si el cambio de Meta Ads sube presupuesto, prende (activa) campañas, conjuntos o anuncios o crea gasto nuevo, escribe "${MARCA_GASTO_META_ADS}" en el plan y "Al terminar: espera tu sí".`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** Cuántas decisiones seguidas el Coordinador toma solo al construir antes de dejar la tarjeta esperando. */
const MAXIMO_DECISIONES_SOLO = 3;

/**
 * Las opciones que el Coordinador ya eligió para las preguntas abiertas del plan (seguirConLaRecomendada), para que quien construye
 * las aplique y no las vuelva a preguntar (27-nov-2026). Las de cambio de repo no van: esas las resuelve el bucle con /cambiar-repo.
 */
export function bloqueDeDecisiones(plan) {
  const decisiones = (seguirConLaRecomendada(plan)?.decisiones ?? []).filter((una) => !una.repo);
  if (!decisiones.length) return "";
  return ["Decisiones ya tomadas (aplícalas, no las vuelvas a preguntar):", ...decisiones.map((una) => `- ${enUnaLinea(una.pregunta, 200)} -> ${enUnaLinea(una.opcion, 200)}`)].join("\n");
}

export function promptDeConstruir(tarjeta, repo, rama, motor = "claude", { patchAplicado = false, decididasSolo = [], lecciones = "", incidentes = "" } = {}) {
  const aprobadas = tarjeta.zonasAprobadas?.length ? tarjeta.zonasAprobadas.join(", ") : "ninguna";
  return [
    `${identidadDelAgente(repo)} Implementa EXACTAMENTE el plan que aprobó el dueño, en este repositorio ("${repo.clave}"). Estás en un worktree aparte, en la rama ${rama}.`,
    contextoDeLaTarjeta(tarjeta),
    `PLAN APROBADO:\n${tarjeta.plan}`,
    bloqueDeDecisiones(tarjeta.plan),
    decididasSolo.length ? ["Decisiones que el dueño ya dejó tomadas (Decisiones de Magilus): sigue con ellas y NO vuelvas a pedirlas con NECESITO; lo hecho en la carpeta se queda:", ...decididasSolo.map((linea) => `- ${linea}`)].join("\n") : "",
    bloqueDeLecciones(lecciones),
    bloqueDeIncidentes(incidentes),
    bloqueDeReparacion(tarjeta, { patchAplicado }),
    [
      "Reglas:",
      "- No hagas git push ni commit, no cambies de rama ni toques el remoto: el Coordinador hace el commit y sube la rama él mismo.",
      "- Migraciones: solo aditivas, escritas a mano (una carpeta nueva en prisma/migrations con su migration.sql, con BEGIN/COMMIT y guardas IF NOT EXISTS). NUNCA prisma migrate dev, migrate deploy, db push ni nada contra una base de datos.",
      `- ${REGLAS_DE_ZONAS} Zonas protegidas aprobadas por el dueño para esta tarea: ${aprobadas}.`,
      ...(reglasDeZonasQueSubenSolas(repo) ? [`- ${reglasDeZonasQueSubenSolas(repo)}`] : []),
      "- Respeta el estilo del repo y escribe los comentarios en español.",
      `- ${reglaDelManual(tarjeta)}`,
      motor === "codex" ? SIN_SUBAGENTES_AL_CONSTRUIR : SUBAGENTES_AL_CONSTRUIR,
      "- NO corras `npm run build` ni `next build` (ni `next dev`, ni nada que quede corriendo): el Coordinador compila él mismo al terminar, y dos builds en la misma carpeta se traban en `.next/lock`.",
      // 25-oct-2026: `eslint .` y toda la batería dentro de la sesión corrían FUERA de la cola de pasos pesados (cola.mjs)
      // y, con 3 sesiones, saturaban el i3. Claude prueba lo suyo; lo completo lo corre el Coordinador, de a uno.
      "- Al final corre `npx tsc --noEmit`, el lint SOLO de los archivos que cambiaste (`npx eslint <esos archivos>`, sin errores nuevos) y las pruebas del módulo que tocaste, y arregla lo que falle. NO corras `eslint .` del repo entero ni toda la batería de pruebas: el Coordinador corre todo eso al terminar, de a uno en aizen1.",
      "- Si terminas SIN haber cambiado ningún archivo (porque ya estaba hecho, o no se puede hacer), escribe como última línea: NO_CAMBIE: <el motivo en una frase>. Es la única forma de decir que no hacía falta cambiar nada.",
      `- ${INSTRUCCION_NECESITO}`,
      `- ${INSTRUCCION_DEPENDE_DE}`,
      `- ${INSTRUCCION_YA_HECHO}`,
      `- ${INSTRUCCION_DEL_RESUMEN}`,
      ...(instruccionDeEvidencia(tarjeta.plan, "en tu RESUMEN final, antes de las 3 últimas líneas") ? [`- ${instruccionDeEvidencia(tarjeta.plan, "en tu RESUMEN final, antes de las 3 últimas líneas")}`] : []),
    ].join("\n"),
  ]
    .filter(Boolean)
    .join("\n\n");
}

/**
 * La instrucción para la sesión de la NUBE (25-oct-2026, `claude --cloud`): el plan aprobado completo, la orden de
 * leer CLAUDE.md, las 4 lecciones, las prohibiciones y la orden de dejar todo en la rama tablero/<id>. Nunca lleva
 * claves, .env ni tokens: `entorno` solo trae variables NO secretas (la dirección de base falsa de siempre).
 */
/**
 * El plan tal como va a la nube, sin las órdenes de subir a main (30-oct-2026, pedido del dueño): a veces el plan dice
 * "Sube a main", pero la sesión solo empuja SU rama y el que sube es el Coordinador.
 */
export function planParaLaNube(plan) {
  return String(plan ?? "").replace(
    /(?<!Coordinador )\b(?:s[uú]belo|sube|subir|haz(?: un)? (?:git )?push|push|merge|mezcla)(?: directo)? (?:a|en|hacia) (?:la rama )?(?:`main`|main\b|producci[oó]n\b)\.?/gi,
    "Deja todo en tu rama (el Coordinador lo sube a main).",
  );
}

/**
 * MODO ORQUESTADOR, parte 3 (1-nov-2026): ¿esta tarjeta la sube a main la propia sesión del proyecto? Solo si el proyecto
 * está en modo orquestador y sube solo (repos.<x>.subirSolo), el plan dice "Al terminar: sube solo" y NO es de zona
 * protegida (ni aprobada ni en los archivos del plan: CHATS, BOT_VENTAS, LIBRO_V3 siguen con su subida y su vigilancia de
 * 30 min en el Coordinador), ni de "espera tu sí", ni declara gasto en Meta Ads. En los demás casos deja la rama lista.
 */
export function laSesionSubeAMain(tarjeta, repo) {
  if (!esOrquestador(repo) || repo?.subirSolo === false) return false;
  const plan = String(tarjeta?.plan ?? "");
  if (/^\s*APROBAR PLAN:\s*ESPERA TU S[IÍ]/im.test(plan) || planDeclaraGastoEnMetaAds(plan)) return false;
  const alTerminar = plan.match(/Al terminar\**\s*:\**\s*([^\n]*)/i)?.[1] ?? "";
  if (!/^\**\s*sube solo/i.test(alTerminar) || /espera tu s[ií]|zona|vigilancia/i.test(alTerminar)) return false;
  if ((tarjeta?.zonasAprobadas ?? []).length) return false;
  return !Object.keys(zonasTocadas(archivosDelPlan(plan), repo.zonasProtegidas ?? {})).length;
}

export function promptDeNube(tarjeta, repo, rama, { entorno = {}, modelo = null, lecciones = "", incidentes = "", revision = true, modeloRevisar = "sonnet", modeloRevisarSeguridad = "sonnet", vueltasRevision = 2, sesionFija = false, orquestador = false } = {}) {
  const aprobadas = tarjeta.zonasAprobadas?.length ? tarjeta.zonasAprobadas.join(", ") : "ninguna";
  const pasos = [repo.instalar, ...(repo.verificar ?? []), ...(repo.pruebas ?? [])].filter(Boolean).map((comando) => `\`${comoTexto(comando)}\``);
  const variables = Object.entries(entorno).map(([nombre, valor]) => `export ${nombre}="${valor}"`);
  // 29-oct-2026: la SESIÓN FIJA del proyecto ya hizo otras tareas y está en otra rama. Lo primero (en el primer bloque, el
  // que nunca se recorta): la tarea es nueva y se cambia a la rama de esta tarjeta (el Coordinador ya la subió).
  // 1-nov-2026 (modo orquestador): la sesión del proyecto recibe varias tarjetas sin /clear y las organiza ella. El primer
  // bloque dice cuál es esta (id, título y rama) y que cada una deja su resultado en SU rama (el Coordinador sigue subiendo).
  // Parte 3: si la tarjeta sube sola y no es de zona protegida ni de "espera tu sí", la sesión la sube a main ella misma
  // (git merge con main, nunca rebase ni --force) y deja "main=<sha>" en su commit "resultado:"; el Coordinador lo comprueba.
  const subeLaSesion = orquestador && laSesionSubeAMain(tarjeta, repo);
  const tarjetaParaOrquestador = orquestador
    ? [
        `TARJETA NUEVA PARA LA SESIÓN DEL PROYECTO: id ${tarjeta.id} — «${tarjeta.titulo}». Su rama: ${rama} (ya existe en GitHub).`,
        "Llegan varias tarjetas a esta sesión; tú decides el orden, qué va al mismo tiempo (puedes usar subagentes) y qué se junta. Resuelves los choques con main.",
        subeLaSesion
          ? `Para trabajar ESTA tarjeta: git fetch origin && git checkout -B ${rama} origin/${rama}. Todo lo de esta tarjeta va en esa rama; nunca hagas push a la rama de otra tarjeta. ESTA TARJETA LA SUBES TÚ A MAIN (sube sola y no es de zona protegida): con build y pruebas en OK (y la revisión aprobada), git fetch origin && git merge origin/main (sin rebase); si main trajo cambios, vuelve a compilar y a probar; después git push origin HEAD:main (sin --force) y git push origin ${rama}. Al final deja en SU rama el commit vacío "resultado: build=OK tests=OK segundos=<N> main=<sha>" (el sha que quedó en main: git rev-parse HEAD). Si no se puede subir (choque que no resuelves, push rechazado, algo en FALLO), no subas nada a main y deja el "resultado:" sin main=: el Coordinador decide. No uses ningún conector ni herramienta MCP de esta sesión.`
          : `Para trabajar ESTA tarjeta: git fetch origin && git checkout -B ${rama} origin/${rama}. Todo lo de esta tarjeta va en esa rama; nunca hagas push a main ni a la rama de otra tarjeta. Al terminarla deja en SU rama el commit "resultado:" de siempre (o "pregunta: …"). No subas nada a main: el Coordinador verifica y sube. No uses ningún conector ni herramienta MCP de esta sesión.`,
      ].join("\n") + "\n"
    : "";
  const nuevaEnSesionFija = orquestador
    ? tarjetaParaOrquestador
    : sesionFija
    ? `TAREA NUEVA E INDEPENDIENTE de las anteriores de esta sesión: no sigas nada de lo que hiciste antes. ANTES DE TODO: git fetch origin && git checkout -B ${rama} origin/${rama}. Todo tu trabajo va en esa rama; nunca hagas push a main ni a otra rama. No uses ningún conector ni herramienta MCP de esta sesión.\n`
    : "";
  return [
    `${nuevaEnSesionFija}${identidadDelAgente(repo)} Implementa EXACTAMENTE el plan que aprobó el dueño, en este repositorio ("${repo.clave}"). Estás en una sesión de Claude en la nube, sobre la rama ${rama} (ya existe en GitHub: es la tuya).`,
    contextoDeLaTarjeta(tarjeta),
    subeLaSesion
      ? 'Esta tarjeta la subes tú a main, como dice arriba (las líneas "Al terminar: …" del plan son para el Coordinador). Nada de --force ni de rebase sobre main.'
      : 'Subir a main y a producción lo hace el Coordinador, nunca tú: las líneas "Al terminar: …" del plan son para él. Tú solo empujas tu rama.',
    `PLAN APROBADO:\n${subeLaSesion ? String(tarjeta.plan ?? "") : planParaLaNube(tarjeta.plan)}`,
    bloqueDeLecciones(lecciones),
    bloqueDeIncidentes(incidentes),
    bloqueDeReparacion(tarjeta),
    modelo ? `MODELO PEDIDO: ${nombreDelModelo(modelo)} (construir se hace con ese modelo; no cambies a otro).` : "",
    "LO PRIMERO: lee el archivo CLAUDE.md de la raíz del repositorio y cumple sus REGLAS DE EJECUCIÓN (son obligatorias).",
    [
      "LECCIONES OBLIGATORIAS:",
      `0. SEÑAL DE INICIO, en tus primeros minutos y antes de cualquier otra cosa: git commit --allow-empty -m "inicio: ${rama}" && git push origin ${rama}. Si el Coordinador no ve ese commit (ni ningún otro) en unos minutos, da la sesión por perdida. Después del push comprueba con \`git ls-remote origin ${rama}\` que la punta de la rama ya es ese commit (git rev-parse HEAD); si no está, vuelve a subirlo hasta 3 veces, cada 20 s (si el primer push falla en silencio, el commit no llega a GitHub y el Coordinador no ve que arrancaste).`,
      `   SI TIENES UNA PREGUNTA O TE FALTA ALGO (una decisión, un dato, una pieza de otro sistema): NO preguntes en el chat (nadie lo lee). Deja un commit vacío con la pregunta en UNA línea, súbelo y TERMINA: git commit --allow-empty -m "pregunta: <la pregunta en una línea>" && git push origin ${rama}. (O, si ya intentaste y no se puede, el commit "resultado:" con FALLO del punto 4.)`,
      `   DEPENDE_DE Y YA_ESTA_HECHO (de las reglas del final): además de escribirlas en tu respuesta, déjalas como commit vacío en UNA línea, súbelo y TERMINA, igual que la pregunta (el chat nadie lo lee): git commit --allow-empty -m "DEPENDE_DE: <id o «título» de esa tarjeta>" && git push origin ${rama}, o git commit --allow-empty -m "YA_ESTA_HECHO: <commit de main> — <motivo en una frase>" && git push origin ${rama}.`,
      `1. PREPARACIÓN, en este orden: ${pasos.join(" → ")}. Sin \`npx prisma generate\` el build falla con errores de tipos falsos.`,
      variables.length
        ? `   Antes de compilar o probar, exporta estas variables (NO son secretas, son direcciones falsas a propósito):\n${variables.map((linea) => `   ${linea}`).join("\n")}`
        : "",
      `2. TODO EN PRIMER PLANO: nada en segundo plano ni subagentes esperando. No digas "reviso más tarde": la sesión no termina hasta tener el resultado (OK o error).${orquestador ? " Los subagentes que uses para llevar varias tarjetas a la vez, también en primer plano y esperando su respuesta." : revision ? " Los ÚNICOS subagentes permitidos son los 4 de la REVISIÓN de abajo, en primer plano y esperando su respuesta." : ""}`,
      `3. DEJA TODO EN LA RAMA ${rama}: haz commit y \`git push origin ${rama}\` (sin --force). No uses otra rama ${subeLaSesion ? "(salvo el push a main de arriba) " : ""}ni abras pull requests. Como ÚLTIMO paso deja un commit VACÍO y súbelo:`,
      `   git commit --allow-empty -m "resultado: build=OK tests=OK segundos=<N> modelo=<tu id de modelo>${subeLaSesion ? " main=<sha>" : ""}${revision ? " revision=OK" : ""}"`,
      `   (modelo=<tu id de modelo> es el id con que trabajas, p. ej. modelo=claude-sonnet-5-5: va justo después de segundos=, antes de cualquier otro campo, y también en el commit con FALLO: segundos=<N> modelo=<id>).`,
      `   (build=FALLO o tests=FALLO si algo falló; <N> = los segundos que tardó todo${revision ? "; revision= como dice la REVISIÓN de abajo" : ""}).`,
      '4. SI FALLA: no preguntes ni te quedes dando vueltas. Si no lo puedes arreglar, deja el commit vacío con FALLO y pon en su CUERPO las últimas 30 líneas del error: git commit --allow-empty -m "resultado: build=FALLO tests=FALLO segundos=<N> modelo=<tu id de modelo>" -m "<últimas 30 líneas>", y súbelo.',
    ]
      .filter(Boolean)
      .join("\n"),
    // 29-oct-2026: los 4 revisores (revisores.mjs) los lanza esta misma sesión antes de su commit "resultado:".
    // 29-oct-2026: comprobar los criterios de aceptación del plan y dejar la evidencia (criterios.mjs); un plan viejo sin criterios no lo pide.
    instruccionDeEvidencia(tarjeta.plan, 'en el CUERPO del commit "resultado:"'),
    revision ? textoParaLaNube({ modelo: modeloRevisar, modeloSeguridad: modeloRevisarSeguridad, vueltas: vueltasRevision, rama }) : "",
    [
      "PROHIBIDO:",
      "- Tocar bases de datos (nada de prisma migrate, db push, psql ni conexiones reales), claves, tokens, archivos .env ni nada secreto. No hay claves de producción acá y no se piden.",
      "- git push --force (ni --force-with-lease) a ninguna rama.",
      // 29-oct-2026: la sesión fija de Gestión trae conectores de claude.ai (Meta Ads, AizenCRM, Gmail…): ni uno.
      "- Usar CUALQUIER conector o herramienta MCP (Meta Ads, AizenCRM, Gmail, Drive ni ninguna otra), aunque la sesión los tenga. Trabaja SOLO con git, el código del repo, la terminal y los subagentes.",
      `- ${REGLAS_DE_ZONAS} Zonas protegidas aprobadas por el dueño para esta tarea: ${aprobadas}.`,
      ...(reglasDeZonasQueSubenSolas(repo) ? [`- ${reglasDeZonasQueSubenSolas(repo)}`] : []),
      "- Migraciones: solo aditivas, escritas a mano (una carpeta nueva en prisma/migrations con su migration.sql, con BEGIN/COMMIT y guardas IF NOT EXISTS). El Coordinador las ensaya después contra producción, no tú.",
      `- ${reglaDelManual(tarjeta)}`,
    ].join("\n"),
    `Respeta el estilo del repo y escribe los comentarios en español. Si terminas SIN haber cambiado ningún archivo, escribe como última línea de tu resumen: NO_CAMBIE: <el motivo en una frase>. ${INSTRUCCION_NECESITO} ${INSTRUCCION_DEPENDE_DE} ${INSTRUCCION_YA_HECHO} ${INSTRUCCION_DEL_RESUMEN}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

/**
 * Una rama que no exista todavía en GitHub: tablero/<id>-<nombre>, o con -nube2, -nube3… si un intento anterior ya la
 * dejó (la de la nube no se rehace con --force: cada intento usa la suya).
 */
export async function ramaParaLaNube(repo, tarjeta) {
  const principal = nombreDeRama(tarjeta);
  for (let n = 1; n <= 20; n += 1) {
    const rama = n === 1 ? principal : `${principal}-nube${n}`;
    if (!(await ramaExisteEnElRemoto(repo.ruta, repo.remoto, rama))) return rama;
  }
  throw new ErrorDeEtapa(`Ya hay 20 ramas de la nube para esta tarjeta en GitHub (${principal}-nube…): hay que borrarlas a mano.`);
}

/** ¿Está prendida la revisión de los 4 (config.revision.activa, sí por defecto)? */
export const revisionActiva = (config) => config?.revision?.activa !== false;

/** Cuántas correcciones como mucho tras la 1ª revisión (config.revision.vueltas; 2 por defecto). */
const vueltasDeRevision = (config) => config?.revision?.vueltas ?? 2;

/** La línea de la revisión de la nube para el resumen de la tarjeta (o "" si la revisión está apagada). */
export function revisionDeLaNube(resultado, { conRevision = true } = {}) {
  if (!conRevision) return "";
  if (resultado?.revision === "OK") return "Revisión (4 revisores, en la nube): APROBADA.";
  if (resultado?.revision === "FALLO") return `Revisión (4 revisores, en la nube): NO PASÓ (${resultado.revisor ?? "?"}: ${resultado.motivoRevision ?? "?"}).`;
  return "Revisión (4 revisores): la sesión de la nube no dejó revision= en su commit (sesión vieja o se le pasó): no consta.";
}

/**
 * La revisión de los 4 en aizen1 (29-oct-2026, revisores.mjs): sobre lo que dejó el que construyó (sin commit), antes de
 * la verificación completa del Coordinador (así tsc, build, pruebas y lint cubren también las correcciones). Cada revisor
 * es `claude -p --model <modelos.revisar> --permission-mode plan` (solo lee; Codex en solo lectura si Claude está en pausa)
 * y el que corrige es el MISMO motor y modelo que construyó. -> { texto } o ErrorDeEtapa "revision_no_paso".
 */
async function revisarEnAizen1(contexto, { tarjeta, repo, rama, carpeta, baseSha, reloj, motor, modelo, evidencia = [] }) {
  const { config, registro } = contexto;
  await git(carpeta, ["add", "-A"]);
  const archivos = (await git(carpeta, ["diff", "--cached", "--name-only", baseSha])).salida.split(/\r?\n/).filter(Boolean);
  if (!archivos.length) return null;
  const vueltas = vueltasDeRevision(config);
  const revisorMotor = motorDelPaso(contexto, "revisar") ?? motor;
  // Seguridad va en Opus (modelos.revisarSeguridad); experiencia, diseño y código en modelos.revisar (Sonnet).
  const modeloRevisar = modeloDelPaso(config, "revisar", tarjeta);
  const modeloSeguridad = modeloDelPaso(config, "revisarSeguridad", tarjeta);
  const modeloDe = (revisor) => (revisor.clave === "seguridad" ? modeloSeguridad : modeloRevisar);
  registro.info(
    `revisión de los 4 (${archivos.length} archivo(s)): ${revisorMotor === "claude" ? `claude ${nombreDelModelo(modeloRevisar)} (seguridad: ${nombreDelModelo(modeloSeguridad)})` : revisorMotor}, solo lectura`,
  );
  const tiempo = () => Math.max(1000, Math.min(reloj.resta(), REVISORES_MAXIMO_MINUTOS * MINUTO));
  const revision = await revisarConCuatro({
    archivos,
    vueltas,
    registro,
    // El panel "Coordinador en vivo": etapa Revisar con la vuelta y cada revisor (gris, verde, rojo).
    alAvanzar: (progreso) => contexto.fase?.("revisando", { lugar: "aizen1", revision: progreso }),
    revisar: async (revisor, { vuelta, anterior }) => {
      await git(carpeta, ["add", "-A"]);
      const diff = (await git(carpeta, ["diff", "--cached", baseSha])).salida;
      const prompt = promptDeRevisor(revisor, { tarjeta, repo, rama, diff, vuelta, anterior, evidencia, contexto: contextoDeLaTarjeta(tarjeta) });
      const que = `revisar (${revisor.nombre})`;
      if (revisorMotor === "codex") return codex(contexto, prompt, { cwd: carpeta, timeoutMs: tiempo(), que, sandbox: "read-only" });
      return claude(contexto, ["-p", "--model", modeloDe(revisor), "--permission-mode", "plan", "--output-format", "json"], prompt, { cwd: carpeta, timeoutMs: tiempo(), que, consumo: { tarjetaId: tarjeta.id, paso: "revisar", intento: tarjeta.intentos ?? 1 } });
    },
    corregir: async (pendientes, vuelta) => {
      try {
        return await correrMotor(
          contexto,
          motor,
          "construir",
          promptDeCorregir({ tarjeta, repo, rama, pendientes, vuelta, de: vueltas, identidad: identidadDelAgente(repo), reglas: REGLAS_DE_ZONAS }),
          { cwd: carpeta, timeoutMs: reloj.resta(), que: `corregir la revisión (${vuelta} de ${vueltas})`, tarjeta, modelo },
        );
      } finally {
        await cerrarRestos(contexto, carpeta);
      }
    },
  });
  // Las 2 líneas para el dueño las arma el Coordinador con el informe de los revisores (en aizen1 cada corrección es una
  // sesión `-p` aparte: no queda una sesión viva que las redacte).
  if (!revision.paso) {
    throw new ErrorDeEtapa(`${motivoDeRevisionQueNoPaso(revision.pendientes, { vueltas: revision.correcciones })}\nNo se subió nada.`, {
      categoria: "revision_no_paso",
      paraElDueno: dosLineasDelCoordinador(revision.pendientes),
    });
  }
  return revision;
}

/** Modo orquestador (1-nov-2026): cuánto espera el Coordinador a la sesión del proyecto (el CRM da 1440 min; 2 de margen). */
const MINUTOS_EN_ORQUESTADOR = 1438;

/** Cada vuelta de los revisores (corren a la vez) no pasa de esto. */
const REVISORES_MAXIMO_MINUTOS = 10;

/**
 * 29-nov-2026 (un "sin señal" falso no gasta intento): si un intento anterior de la tarjeta terminó en `nube_sin_resultado`, su
 * sesión pudo haber terminado bien después del corte. Antes de lanzar otra sesión se leen las ramas que dejaron los intentos
 * (la principal, -nube2, …), de la más nueva a la más vieja: la que trae un "resultado: build=OK tests=OK" (un commit que no
 * es de main) se usa tal cual y sigue a la verificación en aizen1. Un resultado con FALLO no se rescata (sigue como hoy).
 * -> { rama, resultado, link } o null. Solo lee; si algo no se puede leer, null y todo sigue como antes.
 */
async function rescatarDeRamasAnteriores(contexto, tarjeta, { repo, base }) {
  if (!tuvoNubeSinSenal(tarjeta)) return null;
  const { registro } = contexto;
  try {
    const principal = nombreDeRama(tarjeta);
    const existentes = [];
    for (let n = 1; n <= 20; n += 1) {
      const rama = n === 1 ? principal : `${principal}-nube${n}`;
      if (!(await ramaExisteEnElRemoto(repo.ruta, repo.remoto, rama))) break;
      existentes.push(rama);
    }
    const deMain = new Set((await git(repo.ruta, ["rev-list", "-n", "100", base])).salida.split(/\r?\n/).filter(Boolean));
    const links = linksDeIntentosAnteriores(tarjeta);
    for (const rama of existentes.reverse()) {
      const { commits, error } = await commitsDeLaRama(contexto, repo, rama);
      if (error) continue;
      const commit = commits.find((c) => !deMain.has(c.sha) && resultadoDelCommit(c.mensaje));
      const resultado = commit ? resultadoDelCommit(commit.mensaje) : null;
      if (!resultado) continue;
      if (!resultado.paso) {
        registro?.info?.(`la rama ${rama} de un intento anterior trae un resultado con FALLO (build=${resultado.build} tests=${resultado.tests}): sigo como siempre`);
        return null;
      }
      registro?.info?.(`la rama ${rama} de un intento anterior ya trae "resultado: build=OK tests=OK": la uso y no lanzo otra sesión de la nube`);
      return { rama, link: links[links.length - 1] ?? `(sesión de un intento anterior de ${rama})`, resultado: { ...resultado, sha: commit.sha, mensaje: commit.mensaje } };
    }
  } catch (error) {
    registro?.aviso?.(`no pude revisar las ramas de los intentos anteriores (sigo como siempre): ${String(error?.message ?? error).split("\n")[0]}`);
  }
  return null;
}

/**
 * La parte de CONSTRUIR que pasa en la nube: crea la rama desde main y la sube (sin --force), lanza `claude --cloud`,
 * guarda el link de la sesión (contexto.fase -> el latido se lo cuenta al CRM) y vigila la rama hasta el commit
 * "resultado:". Si dejó FALLO lanza el error con las últimas 30 líneas. Devuelve lo que necesita el resto de construir.
 */
async function construirLaParteDeLaNube(contexto, tarjeta, { repo, rama, base, reloj, rescatado = null }) {
  const { config, registro } = contexto;
  const carpeta = carpetaDe(contexto, tarjeta, "nube");
  try {
    if (rescatado) return await terminarLaParteDeLaNube(contexto, tarjeta, { repo, rama, base, reloj, lanzado: { link: rescatado.link, via: "rama de un intento anterior", modeloForzado: false }, resultado: rescatado.resultado, modelo: modeloDelPaso(config, "construir", tarjeta), conRevision: revisionActiva(config) });
    await crearWorktree(repo, carpeta, base, rama);
    await pushDeRama(carpeta, repo.remoto, rama, { forzar: false });
    const vistos = new Set((await git(carpeta, ["rev-list", "-n", "100", "HEAD"])).salida.split(/\r?\n/).filter(Boolean));
    const entorno = { ...Object.fromEntries(["DATABASE_URL", "DIRECT_URL"].map((nombre) => [nombre, entornoSeguro()[nombre]])), ...config.nube.entorno };
    contexto.fase?.("construyendo", { lugar: "nube", linkSesion: null });
    // El modelo sale de la misma regla fija que en aizen1 (modelos.mjs): construir -> Sonnet, nunca Opus.
    const modelo = modeloDelPaso(config, "construir", tarjeta);
    registro.info(`construir en la nube: modelo ${nombreDelModelo(modelo)}`);
    const conRevision = revisionActiva(config);
    const prompt = promptDeNube(tarjeta, repo, rama, { entorno, modelo, lecciones: leccionesDelAgente(contexto, repo), incidentes: incidentesDelRepo(contexto, repo, carpeta), revision: conRevision, modeloRevisar: modeloDelPaso(config, "revisar", tarjeta), modeloRevisarSeguridad: modeloDelPaso(config, "revisarSeguridad", tarjeta), vueltasRevision: vueltasDeRevision(config), sesionFija: Boolean(sesionFijaDe(repo)) && contexto.sesionNueva !== true, orquestador: contexto.orquestador === true && esOrquestador(repo) });
    // 29-oct-2026: a la sesión fija del proyecto (repos.<repo>.nube.sesionFija) si la tiene; si no, `claude --cloud` con el
    // chequeo previo. La rama ya está en GitHub (pushDeRama de arriba) antes de lanzar: la sesión fija la baja con git fetch.
    const lanzado = await lanzarSesionDeLaNube(contexto, { repo, cwd: carpeta, prompt, modelo, tarjeta });
    // desdeNube: cuándo empieza la espera del resultado (alerta del CRM a las 2 h). En el modo orquestador la espera es de 24 h a propósito: null.
    contexto.fase?.("construyendo", { lugar: "nube", linkSesion: lanzado.link, desdeNube: contexto.orquestador === true ? null : new Date().toISOString() });
    registro.info(`construyo en la nube: sesión ${lanzado.link}, rama ${rama} (${lanzado.via})`);
    let resultado;
    try {
      resultado = await esperarResultado(contexto, { repo, rama, vistos, reloj, link: lanzado.link, cwd: carpeta, ...(contexto.orquestador === true ? { esperaMinutos: MINUTOS_EN_ORQUESTADOR, sinSenal: MINUTOS_EN_ORQUESTADOR } : {}) });
    } catch (error) {
      // Modo orquestador (parte 3): la pregunta de la sesión del proyecto va al dueño con el aviso "necesita" de siempre.
      if (contexto.orquestador === true && error instanceof ErrorDeEtapa && error.categoria === "nube_pregunta" && error.pregunta) {
        registro.info(`la sesión de ${nombreDelProyecto(repo)} hizo una pregunta: ${error.pregunta}`);
        return { link: lanzado.link, pregunta: error.pregunta };
      }
      if (error instanceof ErrorDeEtapa && !error.message.includes(lanzado.link)) error.message += `\nSesión de la nube: ${lanzado.link}`;
      throw error;
    }
    return await terminarLaParteDeLaNube(contexto, tarjeta, { repo, rama, base, reloj, lanzado, resultado, modelo, conRevision });
  } finally {
    await quitarWorktree(repo, carpeta, rama);
  }
}

/**
 * Lo que sigue a tener el resultado de la nube (de la sesión que se esperó o de la rama de un intento anterior, 29-nov-2026):
 * DEPENDE_DE, YA_ESTA_HECHO, FALLO, revisión y la vuelta a aizen1. Devuelve lo que necesita el resto de construir.
 */
async function terminarLaParteDeLaNube(contexto, tarjeta, { repo, rama, base, lanzado, resultado, modelo, conRevision }) {
  const { config, registro } = contexto;
  {
    // 27-nov-2026 (incidente T-956): la sesión dejó el commit vacío "DEPENDE_DE: …" o "YA_ESTA_HECHO: …". Mismo camino que la
    // revisión previa: la tarjeta espera a la otra sin gastar intento, o pasa a HECHO si git confirma el commit en main (el citado
    // o su equivalente). Nunca nube_sin_resultado ni una reparación.
    if (resultado.dependeDe?.length) {
      registro.info(`la sesión de la nube dice que depende de otra tarjeta: ${resultado.dependeDe.join(", ")}`);
      return { link: lanzado.link, dependeDe: resultado.dependeDe };
    }
    if (resultado.yaHecho) {
      await git(repo.ruta, ["fetch", repo.remoto]);
      const yaHecho = await comprobarYaHecho(contexto, repo, tarjeta, resultado.yaHecho);
      if (yaHecho) return { link: lanzado.link, yaHecho };
      // Sin nada en main que lo respalde: la etapa falla como "no cambió nada", que ya tiene su camino (mirar main o volver a planear).
      throw new ErrorDeEtapa(
        `La sesión de la nube dijo YA_ESTA_HECHO con el commit ${resultado.yaHecho.commit}, pero ese commit no está en ${repo.remoto}/${repo.ramaBase} ni hay uno equivalente: no le creo. No se subió nada.\nSesión de la nube: ${lanzado.link}`,
        { categoria: "no_cambio_nada", archivosCambiados: 0 },
      );
    }
    let verificarEnAizen1 = false;
    registro.info(
      `la nube terminó: build=${resultado.build} tests=${resultado.tests} segundos=${resultado.segundos ?? "?"}${resultado.revision ? ` revision=${resultado.revision}${resultado.revisor ? ` revisor=${resultado.revisor}` : ""}` : ""}`,
    );
    if (!resultado.paso) {
      if (esErrorDeSesionClaude(resultado.detalle)) {
        throw new ErrorDeEtapa(`La sesión de Claude está vencida (nube): ${ultimasLineas(resultado.detalle, 5)}\nSesión de la nube: ${lanzado.link}`, { sinSesion: true, motor: "claude" });
      }
      if (esLimiteDeUso(resultado.detalle)) {
        throw new ErrorDeEtapa(`Claude llegó a su límite de uso en la nube: ${ultimasLineas(resultado.detalle, 5)}`, { limiteDeUso: true, motor: "claude" });
      }
      // 9-dic-2026: compiló y solo fallaron las pruebas: no se marca ERROR de una vez, porque puede ser una prueba que ya fallaba en
      // main. Se verifica la rama en aizen1 por el camino normal (verificar compara con main): si solo fallan las viejas, sigue
      // y sube; si hay una falla nueva, queda en ERROR (fallan_pruebas) como siempre.
      if (resultado.build === "OK" && resultado.tests === "FALLO") {
        registro.aviso(`la nube dejó build=OK tests=FALLO: se verifica la rama en aizen1 (compara con lo que ya fallaba en main)`);
        verificarEnAizen1 = true;
      } else {
        throw new ErrorDeEtapa(
          `La sesión de la nube dejó el resultado FALLO (build=${resultado.build} tests=${resultado.tests}). No se subió nada.\nÚltimas líneas del error que dejó en la rama ${rama}:\n${ultimasLineas(resultado.detalle, 30) || "(no dejó líneas)"}\nSesión de la nube: ${lanzado.link}`,
        );
      }
    }
    // La revisión de los 4 (29-oct-2026, revisores.mjs): con FALLO no se sube nada y va al dueño (revision_no_paso, sin
    // reparar). Un commit sin `revision=` (sesión vieja, o la sesión no lo puso) sigue como antes: se anota en el resumen.
    const textoRevision = revisionDeLaNube(resultado, { conRevision });
    if (resultado.revision === "FALLO" && conRevision) {
      const revisor = revisorPorClave(resultado.revisor) ?? { nombre: resultado.revisor || "un revisor" };
      const informes = ultimasLineas(resultado.detalle, 12);
      throw new ErrorDeEtapa(
        `${motivoDeRevisionQueNoPaso([{ revisor, cambios: [resultado.motivoRevision || "(no dijo qué)"] }], { vueltas: vueltasDeRevision(config) })}${informes ? `\nInformes de los revisores:\n${informes}` : ""}\nNo se subió nada.\nSesión de la nube: ${lanzado.link}`,
        // Las 2 líneas para el dueño: las que redactó la sesión (DUEÑO 1 / DUEÑO 2); si no las dejó bien, las arma el Coordinador.
        { categoria: "revision_no_paso", paraElDueno: dosLineasDeLaSesion(resultado.detalle) ?? dosLineasDelCoordinador([{ revisor, cambios: [resultado.motivoRevision || "(no dijo qué)"] }]) },
      );
    }
    if (conRevision && !resultado.revision) registro.aviso(`la nube no dejó revision= en su commit "resultado:": no consta la revisión de los 4 (sigo como antes)`);
    // La rama vuelve a aizen1: se verifica sobre el commit de main del que salió (así lo que se prueba es lo de la nube).
    await git(repo.ruta, ["fetch", repo.remoto]);
    // Modo orquestador, parte 3: la sesión del proyecto dice que ya la subió a main (main=<sha>). Solo vale en las tarjetas
    // que ella sube (laSesionSubeAMain) y si git confirma que el commit está en main: entonces pasa a HECHO sin volver a
    // subir. Una de zona protegida o de "espera tu sí" sigue por el Coordinador aunque traiga main= (su sí, su vigilancia).
    if (contexto.orquestador === true && resultado.main) {
      if (laSesionSubeAMain(tarjeta, repo)) {
        if (!(await commitEstaEnMain(repo, resultado.main))) {
          // `sesionViva`: la sesión sí respondió (no murió): sigue el camino de reparación de siempre, no la relanza como sesión muerta.
          throw Object.assign(
            new ErrorDeEtapa(
              `La sesión de ${nombreDelProyecto(repo)} dejó main=${resultado.main} en su commit "resultado:", pero ese commit no está en main (${repo.remoto}/${repo.ramaBase}). No se subió nada.\nSesión de la nube: ${lanzado.link}`,
              { categoria: "nube_sin_resultado" },
            ),
            { sesionViva: true },
          );
        }
        registro.info(`la sesión de ${nombreDelProyecto(repo)} subió la tarjeta a main (${resultado.main.slice(0, 10)}): comprobado con git`);
        return { link: lanzado.link, segundos: resultado.segundos, modelo: resultado.modelo ?? modelo, modeloDicho: Boolean(resultado.modelo), modeloPedido: !resultado.modelo && !lanzado.modeloForzado, subidaPorLaSesion: { commit: resultado.main } };
      }
      registro.aviso(`la sesión dejó main=${resultado.main}, pero esta tarjeta no la sube ella (zona protegida o espera tu sí): sigue por el Coordinador`);
    }
    const baseComun = (await git(repo.ruta, ["merge-base", base, `${repo.remoto}/${rama}`])).salida.trim();
    return {
      link: lanzado.link,
      segundos: resultado.segundos,
      baseComun,
      // Siempre hay un modelo para la tarjeta (parte 2, 27-nov-2026): el que dijo la sesión (modelo= en su commit), o el pedido,
      // marcado como forzado (--model aceptado) o como pedido (no se pudo forzar; solo va en el prompt).
      modelo: resultado.modelo ?? modelo,
      modeloDicho: Boolean(resultado.modelo),
      modeloPedido: !resultado.modelo && !lanzado.modeloForzado,
      // El commit "resultado: build=OK tests=OK": lo que se empuje tiene que tener su mismo código (confiarEnResultado).
      commitVerificado: resultado.sha,
      // 9-dic-2026: la nube dejó tests=FALLO con build=OK: aizen1 sí compila y prueba (no confía en el resultado de la nube).
      verificarEnAizen1,
      resumen: [
        resultado.modelo ? `Modelo que dijo la sesión: ${resultado.modelo}.` : lanzado.modeloForzado ? "" : "La nube no deja elegir modelo; se pidió en el prompt.",
        `Construido por Claude en la nube (${resultado.segundos === null ? "sin tiempo" : `${resultado.segundos} s`}): build=${resultado.build} tests=${resultado.tests}. Sesión: ${lanzado.link}`,
        textoRevision,
        resultado.detalle ? `Lo que dejó en la rama:\n${resultado.detalle}` : "",
      ]
        .filter(Boolean)
        .join("\n"),
    };
  }
}

/** Regla que se agrega a la consulta que parte cuando la tarea toca plata y manda mensajes a clientes (caso T-1064, 29-nov-2026). */
export const REGLA_PLATA_Y_MENSAJES =
  "- Esta tarea toca plata y manda mensajes a clientes: cada parte es de UN solo tema y van en este orden: 1) la lógica del servidor (cálculos y datos), sin pantalla; 2) la pantalla; 3) el envío del mensaje o el documento al cliente.";

/**
 * La sesión de PARTIR (24-oct-2026): una tarea que se pasó del tiempo (o es muy grande) se divide en 2 a 4
 * partes pequeñas, en orden. Solo lee; contesta SOLO con un JSON { "partes": [{ "titulo", "detalle" }] }.
 */
export function promptDePartir(tarjeta, repo, { causa, error, motor = "claude", orden = null } = {}) {
  return [
    `Eres el Coordinador del Tablero IA de Magilus. Tienes que DIVIDIR en partes pequeñas esta tarea del repositorio "${repo.clave}", porque no se pudo hacer de una sola vez. ${
      motor === "codex" ? "Estás en modo de solo lectura" : "Estás en modo plan"
    }: NO cambies ningún archivo, solo lee el código.`,
    contextoDeLaTarjeta(tarjeta),
    tarjeta.plan
      ? `PLAN APROBADO (lo que hay que lograr entre todas las partes):\n${tarjeta.plan}`
      : "Todavía NO hay plan: la tarea es muy grande para planearla de una sola vez (medida antes de planear). Divide la TAREA que pide el detalle; cada parte se planeará aparte después.",
    `Por qué no se pudo: ${causa || "(no se sabe)"}${error ? `\nÚltimo error:\n${recortar(error, 2000)}` : ""}`,
    [
      `Divide el trabajo en entre ${MINIMO_DE_PARTES} y ${MAXIMO_DE_PARTES} partes. Reglas:`,
      "- Las partes se hacen EN ORDEN, cada una en su propia sesión y subida a main: la parte 2 parte de main con la parte 1 ya subida.",
      "- Cada parte es PEQUEÑA (ideal: menos de 6 archivos), tiene sentido por sí sola y deja el proyecto compilando y con las pruebas pasando.",
      "- Todas juntas cubren TODO el plan, sin repetir trabajo ni dejar huecos. No hagas partes que solo sean pruebas o solo documentación.",
      "- `titulo`: corto, qué logra esa parte. `detalle`: qué hay que hacer EXACTO en esa parte (archivos con su ruta desde la raíz, qué cambia, cómo se prueba), escrito para quien no vio el resto.",
      orden === "plata_y_mensajes" ? REGLA_PLATA_Y_MENSAJES : null,
      REGLAS_DE_ZONAS,
    ]
      .filter(Boolean)
      .join("\n"),
    'Contesta SOLO con un JSON válido, sin texto antes ni después: {"partes":[{"titulo":"...","detalle":"..."},{"titulo":"...","detalle":"..."}]}',
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** Las partes que contestó la sesión de partir (2 a 4 con título y detalle), o ErrorDeEtapa si no sirven. */
export function partesDeLaRespuesta(texto) {
  const bruto = String(texto ?? "");
  const candidatos = [];
  const cerca = bruto.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (cerca) candidatos.push(cerca[1]);
  const primera = bruto.indexOf("{");
  const ultima = bruto.lastIndexOf("}");
  if (primera >= 0 && ultima > primera) candidatos.push(bruto.slice(primera, ultima + 1));
  const primeraLista = bruto.indexOf("[");
  const ultimaLista = bruto.lastIndexOf("]");
  if (primeraLista >= 0 && ultimaLista > primeraLista) candidatos.push(bruto.slice(primeraLista, ultimaLista + 1));
  for (const candidato of candidatos) {
    let datos;
    try {
      datos = JSON.parse(candidato);
    } catch {
      continue;
    }
    const lista = Array.isArray(datos) ? datos : datos?.partes;
    if (!Array.isArray(lista)) continue;
    const partes = lista
      .map((parte) => ({ titulo: enUnaLinea(parte?.titulo, 120), detalle: String(parte?.detalle ?? "").trim().slice(0, 6000) }))
      .filter((parte) => parte.titulo && parte.detalle);
    if (partes.length !== lista.length) continue;
    if (partes.length >= MINIMO_DE_PARTES && partes.length <= MAXIMO_DE_PARTES) return partes;
    throw new ErrorDeEtapa(`La sesión de dividir devolvió ${partes.length} parte(s): tienen que ser de ${MINIMO_DE_PARTES} a ${MAXIMO_DE_PARTES}.`, { categoria: "otra" });
  }
  throw new ErrorDeEtapa(`La sesión de dividir no devolvió partes válidas (un JSON con "partes" de título y detalle):\n${ultimasLineas(bruto, 10)}`, { categoria: "otra" });
}

/** La revisión (23-oct-2026): otro motor (por defecto Claude) revisa y corrige lo que construyó Codex. */
export function promptDeRevisar(tarjeta, repo, rama, quienConstruyo) {
  return [
    `Eres el REVISOR del Coordinador del Tablero IA de Magilus, en el repositorio "${repo.clave}" (worktree aparte, rama ${rama}). ${
      quienConstruyo === "codex" ? "Codex" : "Claude"
    } acaba de implementar el plan aprobado; los cambios están sin commit.`,
    contextoDeLaTarjeta(tarjeta),
    `PLAN APROBADO:\n${tarjeta.plan}`,
    [
      "Qué hacer:",
      "- Mira el cambio completo (git status y git diff, también los archivos nuevos) y compáralo con el plan.",
      "- Busca errores, casos que faltan, pruebas que faltan y reglas rotas. Arréglalos tú mismo editando los archivos.",
      "- No rehagas lo que está bien ni agregues cosas que el plan no pide.",
      "- No hagas git push ni commit, no cambies de rama ni toques el remoto.",
      `- ${REGLAS_DE_ZONAS}`,
      "- Termina con una REVISIÓN corta en español sencillo: qué encontraste y qué arreglaste (o \"todo bien\").",
    ].join("\n"),
  ].join("\n\n");
}

/**
 * El lint de main se guarda por commit (25-oct-2026): <carpetaTrabajo>/cache/lint/<repo>-<sha>.json. Varias tareas
 * salen del mismo commit de main y `eslint .` en un i3 tarda minutos: con el guardado, solo la primera lo mide.
 */
function archivoDeLintGuardado(contexto, repo, sha) {
  const llave = crypto.createHash("sha1").update(JSON.stringify(repo.lint?.comando ?? [])).digest("hex").slice(0, 8);
  return path.join(contexto.config.carpetaTrabajo, "cache", "lint", `${String(repo.clave ?? "repo").replace(/[^\w-]/g, "")}-${sha}-${llave}.json`);
}

/** El lint de la base: del guardado si ya se midió ese commit; si no, se mide (con turno en la cola) y se guarda. */
async function lintDeLaBase(contexto, repo, cwd, reloj, sha) {
  const archivo = sha ? archivoDeLintGuardado(contexto, repo, sha) : null;
  if (archivo) {
    try {
      const guardado = new Map(JSON.parse(fs.readFileSync(archivo, "utf8")));
      contexto.registro?.info?.(`lint de main ${sha.slice(0, 8)}: ya estaba medido (no se vuelve a correr)`);
      return guardado;
    } catch {
      // No estaba o no se pudo leer: se mide.
    }
  }
  const cuenta = await conTurno(contexto, reloj, PRIORIDAD.preparar, "medir el lint de main", () => erroresDeLint(contexto, repo, cwd, reloj));
  if (archivo) {
    try {
      fs.mkdirSync(path.dirname(archivo), { recursive: true });
      fs.writeFileSync(archivo, JSON.stringify([...cuenta]));
      // Solo los últimos 20 commits medidos.
      const carpeta = path.dirname(archivo);
      const viejos = fs
        .readdirSync(carpeta)
        .map((nombre) => ({ nombre, cuando: fs.statSync(path.join(carpeta, nombre)).mtimeMs }))
        .sort((a, b) => b.cuando - a.cuando)
        .slice(20);
      for (const viejo of viejos) fs.rmSync(path.join(carpeta, viejo.nombre), { force: true });
    } catch {
      // Guardar es una ayuda: si falla, la próxima vez se mide de nuevo.
    }
  }
  return cuenta;
}

/** Los errores de lint (no avisos) como firmas "archivo|regla|mensaje", contados. */
async function erroresDeLint(contexto, repo, cwd, reloj) {
  const timeoutMs = Math.min(reloj.resta(), contexto.config.tiempos.comandoMinutos * MINUTO);
  const resultado = await correr(repo.lint.comando, { cwd, env: entornoSeguro(), senal: contexto.senal, timeoutMs });
  if (resultado.vencido || resultado.cancelado) {
    throw new ErrorDeEtapa(`El lint (${comoTexto(repo.lint.comando)}) se pasó del tiempo. No se subió nada.`, { categoria: resultado.cancelado ? "coordinador_cortado" : "tiempo_agotado" });
  }
  let datos;
  try {
    datos = JSON.parse(resultado.salida.slice(resultado.salida.indexOf("[")));
  } catch {
    throw new ErrorDeEtapa(`El lint no devolvió JSON (${comoTexto(repo.lint.comando)}):\n${ultimasLineas(`${resultado.errores}\n${resultado.salida}`, 20)}`);
  }
  const cuenta = new Map();
  for (const archivo of datos) {
    const relativo = path.relative(cwd, archivo.filePath ?? "").replace(/\\/g, "/");
    for (const mensaje of archivo.messages ?? []) {
      if (mensaje.severity !== 2) continue;
      const firma = `${relativo}|${mensaje.ruleId ?? "?"}|${mensaje.message}`;
      cuenta.set(firma, (cuenta.get(firma) ?? 0) + 1);
    }
  }
  return cuenta;
}

function erroresNuevos(base, despues) {
  const nuevos = [];
  for (const [firma, veces] of despues) if (veces > (base.get(firma) ?? 0)) nuevos.push(firma);
  return nuevos;
}

/**
 * Lo que ya fallaba en main (27-oct-2026): las firmas de falla de UN comando de verificación en el commit `sha` de main.
 * Se guardan por commit y comando (<carpetaTrabajo>/cache/main/…json), como el lint: cada versión de main se revisa una vez.
 * Corre el comando parado en `sha` (el trabajo ya está en commit) y vuelve a donde estaba. -> Set de firmas (vacío = main pasa).
 */
async function firmasDeMain(contexto, repo, cwd, reloj, comando, sha, prioridad) {
  const llave = crypto.createHash("sha1").update(JSON.stringify(comando)).digest("hex").slice(0, 8);
  const archivo = path.join(contexto.config.carpetaTrabajo, "cache", "main", `${String(repo.clave ?? "repo").replace(/[^\w-]/g, "")}-${sha}-${llave}.json`);
  try {
    const guardado = new Set(JSON.parse(fs.readFileSync(archivo, "utf8")));
    contexto.registro?.info?.(`${comoTexto(comando)} en main ${sha.slice(0, 8)}: ya estaba medido (no se vuelve a correr)`);
    return guardado;
  } catch {
    // No estaba o no se pudo leer: se mide.
  }
  const rama = (await git(cwd, ["symbolic-ref", "--short", "-q", "HEAD"], { permitirFallo: true })).salida.trim();
  const cabeza = (await git(cwd, ["rev-parse", "HEAD"])).salida.trim();
  await git(cwd, ["checkout", "--detach", sha]);
  let firmas;
  try {
    const timeoutMs = Math.min(reloj.resta(), contexto.config.tiempos.comandoMinutos * MINUTO);
    const resultado = await conTurno(contexto, reloj, prioridad, `correr ${comoTexto(comando)} en main`, () =>
      correr(comando, { cwd, env: entornoSeguro(), senal: contexto.senal, timeoutMs }),
    );
    if (resultado.vencido || resultado.cancelado) return new Set();
    firmas = resultado.codigo === 0 ? new Set() : firmasDeFalla(`${resultado.salida}\n${resultado.errores}`);
  } finally {
    await git(cwd, rama ? ["checkout", rama] : ["checkout", "--detach", cabeza]);
  }
  try {
    fs.mkdirSync(path.dirname(archivo), { recursive: true });
    fs.writeFileSync(archivo, JSON.stringify([...firmas]));
  } catch {
    // Guardar es una ayuda: si falla, la próxima vez se mide de nuevo.
  }
  return firmas;
}

/**
 * Un comando de verificación falló: ¿falla SOLO en lo que main ya fallaba? Devuelve las firmas viejas (la tarea pasa) o null
 * (la falla es de la tarea: sigue frenando). Cualquier falla nueva, o una salida sin firmas reconocibles, deja la falla como está.
 */
async function perdonarSiYaFallabaEnMain(contexto, repo, cwd, reloj, comando, error, { sha, prioridad }) {
  if (!sha || !(error instanceof ErrorDeEtapa) || error.categoria || typeof error.salida !== "string") return null;
  const deLaTarea = firmasDeFalla(error.salida);
  if (!deLaTarea.size) return null;
  let deMain;
  try {
    deMain = await firmasDeMain(contexto, repo, cwd, reloj, comando, sha, prioridad);
  } catch (otro) {
    if (contexto.senal?.aborted) throw otro;
    contexto.registro?.aviso?.(`no se pudo medir ${comoTexto(comando)} en main (la falla se cuenta como de la tarea): ${String(otro.message).split("\n")[0]}`);
    return null;
  }
  return esSoloLoDeMain(deLaTarea, deMain) ? [...deLaTarea] : null;
}

/**
 * Instalar + verificar + pruebas en el worktree. Devuelve el texto de "pruebas" para el resultado.
 * `base` { sha, viejos } (27-oct-2026): si un comando falla SOLO en lo que main ya fallaba en `sha`, la tarea pasa ese comando y las
 * firmas viejas se anotan en `viejos` (el bucle crea UNA tarjeta de limpieza). Cualquier falla nueva sigue frenando.
 */
async function verificar(contexto, repo, cwd, reloj, prioridad = PRIORIDAD.verificar, base = null) {
  const lineas = [];
  // Panel "Coordinador en vivo": desde acá la tarea está "probando".
  contexto.fase?.("probando");
  const comandos = [...repo.verificar.map((comando) => [comando, false]), ...repo.pruebas.map((comando) => [comando, true])];
  for (const [comando, esPrueba] of comandos) {
    await esperarAlPc(contexto, reloj, `correr ${comoTexto(comando)}`);
    // Un build que quedó a medias (otro intento, una sesión) deja .next/lock: se borra antes de compilar (24-oct-2026).
    if (/\bbuild\b/.test(comoTexto(comando))) await cerrarRestos(contexto, cwd);
    let resultado;
    try {
      resultado = await paso(contexto, comando, { cwd, reloj, que: "la verificación", motivo: motivoDeVerificacion(comando, esPrueba), prioridad });
    } catch (error) {
      const viejas = base ? await perdonarSiYaFallabaEnMain(contexto, repo, cwd, reloj, comando, error, { sha: base.sha, prioridad }) : null;
      if (!viejas) throw error;
      contexto.registro?.aviso?.(`${comoTexto(comando)} falla igual en main (${viejas.length} falla(s) vieja(s)): no se le cobra a esta tarea`);
      base.viejos?.push(...viejas);
      lineas.push(`⚠ ${comoTexto(comando)} falla igual en main (${viejas.length} falla(s) vieja(s)); la tarea no agregó ninguna nueva`);
      continue;
    }
    const cola = ultimasLineas(resultado.salida, 3);
    lineas.push(`✔ ${comoTexto(comando)}${cola ? `\n  ${cola.replace(/\n/g, "\n  ")}` : ""}`);
  }
  return lineas;
}

/** PLANEANDO -> el texto del plan. */
export async function planear(contexto, tarjetaOriginal) {
  const { tarjeta, repoCambiado } = await corregirRepoAntesDePlanear(contexto, tarjetaOriginal);
  // Preguntar antes de planear (29-nov-2026): si al dueño le falta una decisión, se le pregunta y no se abre la sesión del plan.
  const previa = await revisarDecisionesAntesDePlanear(contexto, tarjeta);
  // La duda ya se avisó con su opción (sigueCon): el plan la lleva en «Lo que asumí» y no espera respuesta.
  const { dudaQueSigue, ...salida } = await planearEnElRepo(contexto, previa.asumido?.length ? { ...tarjeta, decisionesAsumidas: previa.asumido } : tarjeta);
  // UNA sola llamada a /preguntar por planeación: si la revisión previa ya avisó una duda, la del plan queda solo en la nota arriba del plan.
  const conDuda = previa.avisada || !dudaQueSigue ? salida : { ...salida, dudaQueSigue };
  return repoCambiado ? { ...conDuda, repoCambiado } : conDuda;
}

/** Cuántos cambios de repo (intentos "repo_equivocado") se le permiten a una tarjeta; el CRM usa el mismo tope. */
const TOPE_DE_CAMBIOS_AL_PLANEAR = 2;

/**
 * REPO CORRECTO ANTES DE PLANEAR (27-nov-2026, caso T-940): si los archivos que nombra la tarjeta están solo en el otro repo, le cambia
 * el repo (crm.cambiarRepoAlPlanear: la tarjeta sigue en PLANEANDO), deja el incidente en la bitácora y sigue planeando en el repo
 * nuevo, sin preguntarle a nadie. -> { tarjeta, repoCambiado }: la tarjeta con el repo nuevo y el repo nuevo, o la misma tarjeta y
 * null. Nunca lanza: con un CRM viejo (404), el tope (409), un fallo del CRM o de git, se planea en el repo de antes.
 */
async function corregirRepoAntesDePlanear(contexto, tarjeta) {
  const sinCambio = { tarjeta, repoCambiado: null };
  try {
    if (typeof contexto.crm?.cambiarRepoAlPlanear !== "function") return sinCambio;
    const yaCambios = (tarjeta.ultimosIntentos ?? []).filter((intento) => intento?.categoria === "repo_equivocado").length;
    if (yaCambios >= TOPE_DE_CAMBIOS_AL_PLANEAR) return sinCambio;
    const cambio = await repoCorrecto(contexto, tarjeta);
    if (!cambio || !contexto.config.repos?.[cambio.repo]) return sinCambio;
    const respuesta = await contexto.crm.cambiarRepoAlPlanear(tarjeta.id, { repo: cambio.repo, motivo: cambio.motivo });
    if (respuesta?.ok === false) {
      contexto.registro?.aviso?.(`el CRM no dejó cambiar el repo de "${tarjeta.titulo}" (${respuesta.status ?? "?"}): se planea en ${tarjeta.repo}`);
      return sinCambio;
    }
    contexto.registro?.info?.(`"${tarjeta.titulo}": ${cambio.motivo}; se pasa de ${tarjeta.repo} a ${cambio.repo} y se planea allá`);
    anotarIncidente({
      config: contexto.config,
      registro: contexto.registro,
      tarjeta,
      repo: tarjeta.repo,
      queFallo: "repo_equivocado",
      causa: cambio.motivo,
      lineasDelError: [],
      comoSeResolvio: "cambio_de_repo",
      clase: "repo_equivocado",
      queSeIntento: { numero: yaCambios + 1, de: TOPE_DE_CAMBIOS_AL_PLANEAR, detalle: `antes de planear; pasó de ${tarjeta.repo} a ${cambio.repo}` },
    });
    return { tarjeta: { ...tarjeta, repo: cambio.repo }, repoCambiado: cambio.repo };
  } catch (error) {
    contexto.registro?.aviso?.(`no se pudo revisar el repo de "${tarjeta?.titulo}" antes de planear (${String(error?.message ?? error).split("\n")[0]}): se planea como siempre`);
    return sinCambio;
  }
}

/** Letras de cada manual y del total que se le dan a la revisión previa (que sea barata). El total lo recorta también promptDeRevisionPrevia. */
const TOPE_DE_LETRAS_POR_MANUAL = 4000;
const TOPE_DE_LETRAS_DE_MANUALES = 12000;
const MINUTOS_DE_LA_REVISION_PREVIA = 2;

/**
 * Los manuales del repo que la revisión previa lee (git ls-tree + git show sobre la rama principal): los .md de docs/asesor y
 * docs/politicas y CLAUDE.md, más lo que trae la tarjeta del cerebro. Cada uno recortado. Lo que no exista se salta. Nunca lanza.
 */
async function manualesParaLaRevisionPrevia(repo, tarjeta) {
  const textos = [];
  try {
    const rama = `${repo.remoto ?? "origin"}/${repo.ramaBase ?? "main"}`;
    const lista = await git(repo.ruta, ["ls-tree", "-r", "--name-only", rama, "--", "docs/asesor", "docs/politicas", "CLAUDE.md"], { permitirFallo: true, timeoutMs: 60_000 });
    if (lista.codigo === 0) {
      const archivos = lista.salida.split(/\r?\n/).map((linea) => linea.trim()).filter((archivo) => archivo.endsWith(".md"));
      const orden = (archivo) => (archivo.startsWith("docs/asesor/") ? 0 : archivo.startsWith("docs/politicas/") ? 1 : 2);
      archivos.sort((a, b) => orden(a) - orden(b) || a.localeCompare(b));
      for (const archivo of archivos) {
        const leido = await git(repo.ruta, ["show", `${rama}:${archivo}`], { permitirFallo: true, timeoutMs: 60_000 });
        if (leido.codigo === 0 && leido.salida.trim()) textos.push(`### ${archivo}\n${leido.salida.trim().slice(0, TOPE_DE_LETRAS_POR_MANUAL)}`);
      }
    }
  } catch {
    // Sin manuales se revisa igual (solo con lo que trae la tarjeta).
  }
  if (typeof tarjeta?.cerebro === "string" && tarjeta.cerebro.trim()) textos.push(`### Cerebro del negocio\n${tarjeta.cerebro.trim().slice(0, TOPE_DE_LETRAS_POR_MANUAL)}`);
  return textos;
}

/**
 * REVISIÓN PREVIA DE DECISIONES (29-nov-2026, «Coordinador: preguntar ANTES de planear»). Una lectura corta con Sonnet (nunca Opus) mira si
 * a la tarjeta le falta una decisión del dueño (plata, política, caso raro o lo que ve la clienta), que no esté ya escrita en los manuales.
 * -> { asumido, avisada? } (9-dic-2026: la duda ya NO frena la tarjeta): la pregunta más importante se avisa con crm.preguntar({ sigueCon }) (`avisada`)
 * y viaja en `asumido` con su opción para que el plan la deje escrita en «Lo que asumí»; lo demás que faltaba también va en `asumido`.
 * Nunca lanza: si Sonnet falla, llega al límite de uso, contesta algo que no se entiende, el CRM no tiene la acción (404), ya van 3 rondas
 * (409) o falla la red, queda una línea en el registro y se planea como siempre.
 */
export async function revisarDecisionesAntesDePlanear(contexto, tarjeta) {
  // Regla de las 12 h (10-dic-2026, decisiones-del-dueno.mjs): caso raro y clienta (sin plata ni promesas; también SEO) sin respuesta en más de 12 h
  // se planean con la opción recomendada y quedan en «Lo que asumí»; plata y política siguen esperando. Nunca se vuelve a preguntar lo ya respondido.
  const porTiempo = preguntasQueSeAsumenPorTiempo(tarjeta, contexto.ahora?.() ?? Date.now());
  for (const asumida of porTiempo) contexto.registro?.info?.(`"${tarjeta.titulo}": la pregunta (${asumida.categoria}) lleva ${asumida.horas} h sin respuesta; se planea con la opción recomendada y queda en «Lo que asumí»`);
  const previa = await revisarDecisionesSinElTiempo(contexto, tarjeta, porTiempo);
  return porTiempo.length ? { ...previa, asumido: [...porTiempo, ...(previa.asumido ?? [])] } : previa;
}

async function revisarDecisionesSinElTiempo(contexto, tarjeta, porTiempo) {
  const { config, registro, crm } = contexto;
  try {
    if (typeof crm?.preguntar !== "function") return { asumido: [] };
    // Con Claude en pausa por el límite de uso (planea Codex) no se le pide la revisión a Claude, pero una decisión pendiente se pregunta igual.
    const conClaude = motorDelPaso(contexto, "planear") === "claude";
    const repo = configDelRepo(contexto, tarjeta);
    const historial = Array.isArray(tarjeta.resultado?.preguntasPrevias) ? tarjeta.resultado.preguntasPrevias : [];
    const rondasHechas = historial.length;
    // Las respuestas ya dadas: la última (respuestaDelDueno) y las de las rondas viejas, para no volver a preguntar lo mismo.
    const respuestas = [respuestaDeLaTarjeta(tarjeta), ...historial.filter((ronda) => ronda?.respondidaEn)].filter(Boolean);
    // Reintento (30-nov-2026, parte 3): a la misma lectura se le da la causa de la falla, los supuestos del plan anterior y las respuestas.
    const reintento = esReintentoDeLaTarjeta(tarjeta)
      ? { causa: causaDeLaFallaPrevia(tarjeta), supuestos: supuestosDelPlan(tarjeta.plan), respuestas: respuestasDeLaTarjeta(tarjeta) }
      : null;
    let texto = null;
    if (conClaude) try {
      const manuales = await manualesParaLaRevisionPrevia(repo, tarjeta);
      const carpeta = path.join(config.carpetaTrabajo, "revision-previa", idCorto(tarjeta.id));
      fs.mkdirSync(carpeta, { recursive: true });
      const prompt = promptDeRevisionPrevia({ tarjeta, manuales: manuales.join("\n\n").slice(0, TOPE_DE_LETRAS_DE_MANUALES), reintento });
      const argumentos = ["-p", "--model", MODELO_DE_LA_REVISION_PREVIA, "--permission-mode", "plan", "--output-format", "json", "--disallowedTools", "Edit", "Write", "Bash", "WebFetch", "Read", "Grep"];
      texto = await claude(contexto, argumentos, prompt, {
        cwd: carpeta,
        timeoutMs: MINUTOS_DE_LA_REVISION_PREVIA * MINUTO,
        que: "revisar las decisiones antes de planear",
        consumo: { tarjetaId: tarjeta.id, paso: "revision-previa", intento: tarjeta.intentos ?? 1 },
      });
    } catch (error) {
      if (contexto.senal?.aborted) throw error;
      registro?.aviso?.(`no se pudo revisar las decisiones de "${tarjeta?.titulo}" antes de planear (${String(error?.message ?? error).split("\n")[0]}): se planea como siempre`);
      // Sin la lectura de Sonnet igual se mira si ya había una decisión faltante anotada sin respuesta.
    }

    // La decisión que faltó y causó la falla: se anota una sola vez (CRM + bitácora) y no frena nunca la tarjeta.
    let conAnotada = tarjeta;
    const faltaba = reintento && texto ? decisionFaltanteDelReintento(texto) : null;
    if (faltaba && !esDecisionYaAnotada(tarjeta, faltaba)) {
      await anotarDecisionFaltante(contexto, tarjeta, repo, faltaba);
      conAnotada = { ...tarjeta, ultimosIntentos: [...(tarjeta.ultimosIntentos ?? []), { categoria: "decision_faltante", causa: `Decisión faltante (${faltaba.categoria}): faltaba ${faltaba.falto}; asumió ${faltaba.asumio}`, cuentaComoIntento: false }] };
    }

    // Decisión pendiente sin respuesta posterior: se pregunta aunque Sonnet haya fallado o dicho que no falta nada.
    const pendiente = decisionFaltantePendiente(conAnotada);
    if (pendiente) {
      // Menos preguntas (8-dic-2026): caso raro y clienta (salvo precios, envíos, garantía o promesas) no frenan: se asumen.
      if (!seLePreguntaAlDueno({ categoria: pendiente.categoria, pregunta: pendiente.falto })) {
        registro?.info?.(`"${tarjeta.titulo}": faltó una decisión (${pendiente.categoria}) que no se pregunta; se planea y se deja escrito lo que se asume`);
        return { asumido: [{ ...asumidoPorElPendiente(pendiente), sinPreguntar: true }] };
      }
      if (rondasHechas >= TOPE_DE_RONDAS) {
        registro?.info?.(`"${tarjeta.titulo}": ya hizo ${rondasHechas} ronda(s) de preguntas; se planea y se deja escrito que el intento anterior asumió «${pendiente.asumio}» y falló`);
        return { asumido: [asumidoPorElPendiente(pendiente)] };
      }
      // 9-dic-2026: la duda ya no frena la tarjeta: se le avisa al dueño y se planea con la opción más prudente (no la que falló).
      const sigueCon = `la opción más prudente (no «${enUnaLinea(pendiente.asumio, 120) || "lo que asumió el intento anterior"}», que ya falló)`;
      const comoAsumido = { ...asumidoPorElPendiente(pendiente), sigueCon };
      try {
        await crm.preguntar(tarjeta.id, { pregunta: pendiente.falto, categoria: pendiente.categoria, sigueCon });
      } catch (error) {
        registro?.aviso?.(`no se pudo avisar la decisión faltante de "${tarjeta.titulo}" (${error?.status ?? "?"}: ${String(error?.message ?? error).split("\n")[0]}): se planea como siempre`);
        // 409 (el CRM ya contó las 3 rondas): se planea dejando escrito lo que el intento anterior asumió y falló.
        return { asumido: error?.status === 409 ? [asumidoPorElPendiente(pendiente)] : [] };
      }
      registro?.info?.(`"${tarjeta.titulo}": faltó una decisión (${pendiente.categoria}) y el dueño no ha respondido; se le avisó y se planea con la opción más prudente`);
      return { asumido: [comoAsumido], avisada: { pregunta: pendiente.falto, categoria: pendiente.categoria, sigueCon } };
    }
    if (texto === null) return { asumido: [] };

    const decision = decidirAntesDePlanear({ revision: texto, rondasHechas, respuestaDelDueno: respuestas, asumidasPorTiempo: porTiempo });
    if (decision.accion !== "avisar_y_seguir") {
      if (decision.asumido.length) {
        const porque = decision.asumido.every((una) => una.sinPreguntar) ? "son decisiones que no se le preguntan al dueño" : `ya hizo ${rondasHechas} ronda(s) de preguntas`;
        registro?.info?.(`"${tarjeta.titulo}": ${porque}; se planea y se deja escrito lo que se asume (${decision.asumido.length})`);
      }
      return { asumido: decision.asumido };
    }
    // 9-dic-2026: UNA llamada a /preguntar con `sigueCon`: el dueño recibe la duda por WhatsApp y la tarjeta sigue planeando con esa opción.
    const aviso = { pregunta: decision.pregunta, categoria: decision.categoria, sigueCon: decision.sigueCon };
    try {
      await crm.preguntar(tarjeta.id, aviso);
    } catch (error) {
      registro?.aviso?.(`no se pudo avisar la duda de "${tarjeta.titulo}" antes de planear (${error?.status ?? "?"}: ${String(error?.message ?? error).split("\n")[0]}): se planea como siempre`);
      return { asumido: decision.asumido };
    }
    registro?.info?.(`"${tarjeta.titulo}": le falta una decisión (${decision.categoria}); se le avisó al dueño y se planea con «${enUnaLinea(decision.sigueCon, 120)}»`);
    return {
      asumido: [{ categoria: decision.categoria, importancia: 3, pregunta: decision.pregunta, sigueCon: decision.sigueCon }, ...decision.asumido],
      avisada: aviso,
    };
  } catch (error) {
    if (contexto.senal?.aborted) throw error;
    registro?.aviso?.(`no se pudo revisar las decisiones de "${tarjeta?.titulo}" antes de planear (${String(error?.message ?? error).split("\n")[0]}): se planea como siempre`);
    return { asumido: [] };
  }
}

/** La decisión pendiente como «supuesto que falló» para el prompt del plan (bloqueDeLoQueAsumi). */
function asumidoPorElPendiente(pendiente) {
  return { categoria: pendiente.categoria, importancia: 3, pregunta: pendiente.falto, anterior: pendiente.asumio };
}

/** Avisa al CRM (decision-faltante) y deja la bitácora local (categoría decision_faltante). Un 404 del CRM o cualquier fallo: solo la bitácora; nunca lanza. */
async function anotarDecisionFaltante(contexto, tarjeta, repo, faltaba) {
  const { config, registro, crm } = contexto;
  try {
    if (typeof crm?.decisionFaltante === "function") {
      const respuesta = await crm.decisionFaltante(tarjeta.id, { categoria: faltaba.categoria, falto: faltaba.falto, asumio: faltaba.asumio });
      if (respuesta?.ok === false) registro?.aviso?.(`el CRM no aceptó la decisión faltante de "${tarjeta.titulo}" (${respuesta.status ?? "?"}): queda solo en la bitácora`);
    }
  } catch (error) {
    registro?.aviso?.(`no se pudo avisar al CRM la decisión faltante de "${tarjeta.titulo}" (${String(error?.message ?? error).split("\n")[0]}): queda solo en la bitácora`);
  }
  try {
    anotarIncidente({
      config,
      registro,
      tarjeta,
      repo: tarjeta.repo,
      queFallo: "decision_faltante",
      causa: `faltaba ${faltaba.falto}; asumió ${faltaba.asumio}`,
      lineasDelError: [],
      comoSeResolvio: "pregunta_al_dueno",
      clase: "decision_faltante",
      decision: { falto: faltaba.falto, asumio: faltaba.asumio },
    });
  } catch (error) {
    registro?.aviso?.(`no se pudo anotar la decisión faltante en la bitácora (${String(error?.message ?? error).split("\n")[0]})`);
  }
}

async function planearEnElRepo(contexto, tarjeta) {
  const repo = configDelRepo(contexto, tarjeta);
  const reloj = relojDeEtapa(contexto.config.tiempos.planMinutos, "escribir el plan");
  const carpeta = carpetaDe(contexto, tarjeta, "plan");
  await git(repo.ruta, ["fetch", repo.remoto]);
  try {
    await crearWorktree(repo, carpeta, `${repo.remoto}/${repo.ramaBase}`, null);
    const motor = motorDelPaso(contexto, "planear");
    // El modelo lo decide el código, con reglas fijas (modelos.mjs), no una IA.
    const dificultad = dificultadDeLaTarea(tarjeta);
    const modelo = motor === "claude" ? modeloDelPaso(contexto.config, "planear", tarjeta) : null;
    if (modelo) {
      contexto.registro?.info?.(`plan: ${dificultad.dificil ? `tarea difícil (${dificultad.motivos.join("; ")})` : "tarea sencilla"} -> ${nombreDelModelo(modelo)}`);
    }
    const texto = await correrMotor(contexto, motor, "planear", promptDelPlan(tarjeta, repo, motor, { lecciones: leccionesDelAgente(contexto, repo), incidentes: incidentesDelRepo(contexto, repo, carpeta) }), {
      cwd: carpeta,
      timeoutMs: reloj.resta(),
      que: "escribir el plan",
      tarjeta,
      modelo,
    });
    // Revisión previa (27-oct-2026): la sesión contestó "DEPENDE_DE: …" o "YA_ESTA_HECHO: …" en vez del plan.
    const previa = await palabrasDeRevisionPrevia(contexto, repo, tarjeta, texto, { inicio: 5 });
    if (previa) return { ...previa, motor, modelo };
    const plan = `${texto.replace(MARCA_DEL_PLAN, "").trimEnd()}\n\n${firmaDelPlan(motor, modelo)}`;
    // Lo pedido vive en el otro repo (27-nov-2026): OTRO_REPO, un NECESITO de "pasar la tarjeta a Gestion", la recomendada de una
    // pregunta abierta o "solo existe en el repo Gestion". El bucle llama /cambiar-repo y NO manda el plan ni el aviso «necesita».
    // Lo de siempre (plan, necesita, dudaQueSigue) viaja igual: si el CRM no deja cambiar el repo (404 o 409) sigue el camino de hoy.
    const otroRepo = otroRepoDelPlan(texto, tarjeta.repo);
    if (otroRepo) contexto.registro?.info?.(`el plan dice que lo pedido vive en ${otroRepo.repo}: ${otroRepo.motivo}`);
    const conOtroRepo = otroRepo ? { otroRepo } : {};
    // "NECESITO: …" (26-oct-2026): el plan queda en "Plan listo" esperando el sí del dueño (la línea APROBAR PLAN que espera
    // gana sobre cualquier "SOLO") y el bucle manda UN aviso "necesita".
    const necesita = necesitoDe(texto);
    if (necesita && esperaElNecesito(necesita)) return { plan: `APROBAR PLAN: ESPERA TU SÍ — el agente necesita ${necesita.tipo}: ${necesita.detalle}\n\n${plan}`, motor, modelo, necesita, ...conOtroRepo };
    // Decisión (regla del dueño, 9-dic-2026): ya no espera ni avisa. Sigue con la opción recomendada (o la primera) y lo deja escrito arriba del plan.
    if (necesita) {
      const decidida = decisionDelNecesito(necesita);
      contexto.registro?.info?.(`el agente pidió una decisión; sigo solo: ${enUnaLinea(decidida.linea, 300)}`);
      const sinLaLinea = plan.split(/\r?\n/).filter((linea) => !/^[\s>*_#-]*\**NECESITO\**\s*:/i.test(linea)).join("\n");
      const conNota = `${decidida.linea}\n\n${sinLaLinea}`;
      const resueltasDeLaDecision = seguirConLaRecomendada(conNota, tarjeta.titulo);
      if (resueltasDeLaDecision) return { plan: `${resueltasDeLaDecision.nota}\n\n${conNota}`, motor, modelo, dudaQueSigue: resueltasDeLaDecision.duda, ...conOtroRepo };
      return { plan: conNota, motor, modelo, ...conOtroRepo };
    }
    // Preguntas abiertas (2-nov-2026, un solo sí de verdad): ya no esperan el sí del dueño. Por cada pregunta se sigue con su
    // opción recomendada (o la primera escrita); la nota va arriba del plan (queda en el historial de la tarjeta y quien
    // construye la lee) y el bucle hace UNA llamada a /preguntar con `sigueCon` (`dudaQueSigue`: la primera pregunta con su recomendada,
    // 9-dic-2026): el dueño recibe la duda por WhatsApp y la tarjeta no espera.
    const resueltas = seguirConLaRecomendada(plan, tarjeta.titulo);
    if (resueltas) {
      contexto.registro?.info?.(`el plan tenía ${resueltas.elegidas.length} pregunta(s) abierta(s): ${enUnaLinea(resueltas.nota, 300)}`);
      return { plan: `${resueltas.nota}\n\n${plan}`, motor, modelo, dudaQueSigue: resueltas.duda, ...conOtroRepo };
    }
    return { plan, motor, modelo, ...conOtroRepo };
  } finally {
    await quitarWorktree(repo, carpeta);
  }
}

/**
 * EN_CURSO -> el resultado (rama empujada, todo verificado).
 * `contexto.lugar === "nube"` (25-oct-2026, lo decide el planificador): el trabajo de escribir el código lo hace una
 * sesión de `claude --cloud` en la rama tablero/<id>; al volver, esta etapa trae la rama a aizen1 y hace lo mismo
 * que con cualquier tarea (instalar, prisma generate, tipos, build, pruebas, lint, zonas, ensayo y subir la rama).
 */
export async function construir(contexto, tarjeta) {
  const { config, registro } = contexto;
  if (!tarjeta.plan) throw new ErrorDeEtapa("La tarjeta no tiene plan aprobado.");
  const repo = configDelRepo(contexto, tarjeta);
  const enNube = contexto.lugar === "nube";
  // 25-nov-2026 (parte 2 de «las 4 fallas repetidas»): si la nube ya no dio señal en un intento de esta tarjeta (o la sesión fija
  // es la de un intento anterior), esta tarjeta va a una sesión NUEVA de `claude --cloud`: sin la sesión fija ni el modo
  // orquestador (su espera, su prompt), solo para ella. La rama sigue con su sufijo nuevo (-nube2, -nube3: ramaParaLaNube).
  if (enNube && abreSesionNueva(repo, tarjeta)) contexto = { ...contexto, sesionNueva: true, orquestador: false };
  // En la nube el reloj de la espera es el de construirNubeMinutos; al volver, la verificación en aizen1 tiene el suyo.
  // Modo orquestador (1-nov-2026): la sesión del proyecto lleva varias a la vez y el CRM le da 24 h; el Coordinador espera lo mismo.
  const enOrquestador = enNube && contexto.orquestador === true;
  let reloj = relojDeEtapa(enOrquestador ? MINUTOS_EN_ORQUESTADOR : enNube ? config.tiempos.construirNubeMinutos : config.tiempos.construirMinutos, enNube ? "construir en la nube" : "construir", {
    topeMinutos: enNube ? null : TOPE_DEL_CRM.construir,
  });
  let liberarPuesto = null;
  let rama = nombreDeRama(tarjeta);
  const base = `${repo.remoto}/${repo.ramaBase}`;
  const carpeta = carpetaDe(contexto, tarjeta, "construir");
  const intentos = carpetaDeIntentos(config.carpetaTrabajo, tarjeta.id);
  // La 2ª reparación seguida por lo mismo (decidir -> estrategia "opus") se hace con el modelo de `reparar` (27-nov-2026: Sonnet).
  const modeloElegido = tarjeta.reparacion?.estrategia === "opus" ? modeloDelPaso(config, "reparar", tarjeta) : undefined;
  await git(repo.ruta, ["fetch", repo.remoto]);
  let baseSha = null;
  try {
    // En la nube: primero la rama sale de main, la sesión trabaja y deja su resultado; la verificación parte del
    // commit de main del que salió la rama (nube.baseComun) para medir el lint de la base y comparar.
    let nube = null;
    if (enNube) {
      const rescatado = await rescatarDeRamasAnteriores(contexto, tarjeta, { repo, base });
      rama = rescatado ? rescatado.rama : await ramaParaLaNube(repo, tarjeta);
      nube = await construirLaParteDeLaNube(contexto, tarjeta, { repo, rama, base, reloj, rescatado });
      // Modo orquestador, parte 3: una pregunta de la sesión del proyecto -> "Por revisar" con UN aviso "necesita" (como
      // NECESITO); lo que ella ya subió a main (comprobado con git) -> HECHO sin volver a subir (como YA_ESTA_HECHO).
      const proyecto = nombreDelProyecto(repo);
      if (nube.pregunta) {
        const detalle = enUnaLinea(nube.pregunta, 400);
        return { necesita: { tipo: "decisión", detalle }, resumen: `La sesión de ${proyecto} hizo una pregunta y paró: ${detalle}\nSesión de la nube: ${nube.link}`, pruebas: "", paso: false, subeSolo: false };
      }
      if (nube.dependeDe) {
        return { dependeDe: nube.dependeDe, resumen: `La sesión de la nube dice que depende de otra tarjeta: ${nube.dependeDe.join(", ")}\nSesión de la nube: ${nube.link}`, pruebas: "", paso: false, subeSolo: false };
      }
      if (nube.yaHecho) {
        registro.info(`ya estaba hecho (commit ${nube.yaHecho.commit}): ${nube.yaHecho.motivo}`);
        return { yaHecho: nube.yaHecho, resumen: `La sesión de la nube dice que ya estaba hecho (commit ${nube.yaHecho.commit.slice(0, 10)}). Sesión: ${nube.link}`, pruebas: "", paso: false, subeSolo: false };
      }
      if (nube.subidaPorLaSesion) {
        const { commit } = nube.subidaPorLaSesion;
        return {
          yaHecho: { commit, motivo: `la sesión de ${proyecto} lo subió a main con build y pruebas en OK (${nube.link})` },
          resumen: `Construida y subida a main por la sesión de ${proyecto} (commit ${commit.slice(0, 10)}). Sesión: ${nube.link}`,
          pruebas: "",
          paso: false,
          subeSolo: false,
        };
      }
    }
    // CONFIAR EN LA NUBE (26-oct-2026, regla del dueño; config.nube.confiarEnResultado, sí por defecto): si allá pasaron
    // build y pruebas, aizen1 NO compila ni prueba NADA (ni npm ci, prisma generate, tsc, build, pruebas ni lint). Solo
    // lee los nombres de archivos (zonas protegidas, .env), ensaya la migración en producción dentro de BEGIN…ROLLBACK si
    // hay, y empuja la rama. El código que se empuja tiene que ser EXACTAMENTE el que verificó la nube.
    const confiarEnLaNube = Boolean(nube) && config.nube?.confiarEnResultado !== false && !nube.verificarEnAizen1;
    // Ya volvió de la nube: sin confiar, lo que sigue (instalar, tipos, build, pruebas, ensayo) corre en aizen1. Hace fila
    // por un puesto (no más verificaciones a la vez que puestos de aizen1) y tiene su propio reloj, que no gastó la espera
    // de la nube. Confiando no hay nada pesado: no ocupa puesto.
    if (nube) {
      contexto.fase?.("probando", { lugar: "aizen1" });
      if (!confiarEnLaNube) liberarPuesto = (await contexto.puestoParaVerificar?.(contexto.senal)) ?? null;
      reloj = relojDeEtapa(config.nube.verificarMinutos, "verificar lo que volvió de la nube");
    }
    await crearWorktree(repo, carpeta, nube ? nube.baseComun : base, rama);
    baseSha = (await git(carpeta, ["rev-parse", "HEAD"])).salida.trim();
    // Lo que vuelve de la nube ya esperó: se verifica con la prioridad de verificar; una tarea nueva de aizen1, con la de preparar.
    const prioridadDeInstalar = nube ? PRIORIDAD.verificar : PRIORIDAD.preparar;
    if (repo.instalar && !confiarEnLaNube) await paso(contexto, repo.instalar, { cwd: carpeta, reloj, que: "instalar dependencias", motivo: "No se pudieron instalar las dependencias", prioridad: prioridadDeInstalar });
    // El lint de main, para que solo cuenten los errores NUEVOS (guardado por commit: el mismo commit no se mide dos veces).
    // Con ciDeRama prendido el lint lo hace GitHub Actions: el de main solo se mide si hay que caer al modo de antes.
    const usarActions = !confiarEnLaNube && ciDeRamaPrendido(repo);
    let lintBase = repo.lint && !confiarEnLaNube && !usarActions ? await lintDeLaBase(contexto, repo, carpeta, reloj, baseSha) : null;
    if (nube) {
      // La rama de la nube se trae encima de esa base. Si cambió las dependencias, se instala otra vez.
      await git(carpeta, ["merge", "--ff-only", `${repo.remoto}/${rama}`]);
      if (confiarEnLaNube) {
        const sinVerificar = await cambiosSinVerificar(carpeta, nube.commitVerificado);
        if (sinVerificar.length) throw errorDeVerificarEnNube(`La rama ${rama} trae cambios después del commit "resultado:" que verificó la nube`, sinVerificar, nube.link);
      }
      else {
        const tocoPaquetes = (await archivosCambiados(carpeta, nube.baseComun)).some((cambio) => /(^|\/)package(-lock)?\.json$/.test(cambio.archivo));
        if (tocoPaquetes && repo.instalar) await paso(contexto, repo.instalar, { cwd: carpeta, reloj, que: "instalar dependencias", motivo: "No se pudieron instalar las dependencias", prioridad: PRIORIDAD.verificar });
      }
    }
    // Lo ya hecho en el intento anterior se reaplica (si encaja sobre main) DESPUÉS de medir el lint de la base.
    const patchAplicado = nube ? false : await reaplicarTrabajo(contexto, tarjeta, carpeta, intentos);

    let motor = nube ? "claude" : motorDelPaso(contexto, "construir");
    let resumenDelMotor;
    if (nube) resumenDelMotor = nube.resumen;
    else try {
      resumenDelMotor = await correrMotor(contexto, motor, "construir", promptDeConstruir(tarjeta, repo, rama, motor, { patchAplicado, lecciones: leccionesDelAgente(contexto, repo), incidentes: incidentesDelRepo(contexto, repo, carpeta) }), {
        cwd: carpeta,
        timeoutMs: reloj.resta(),
        que: "construir",
        tarjeta,
        modelo: modeloElegido,
      });
    } catch (error) {
      // Codex se agotó: se pausa. Pasa a Claude SOLO con motores.respaldoClaude (y si Claude está disponible).
      if (!(error instanceof ErrorDeEtapa && error.limiteDeUso && error.motor === "codex")) throw error;
      contexto.alLimite?.("codex");
      const respaldo = config.motores.respaldoClaude ? motorDelPaso(contexto, "construir") : null;
      if (respaldo !== "claude") throw error;
      registro.aviso("Codex llegó a su límite de uso: construyo con Claude (respaldoClaude)");
      // Lo que Codex alcanzó a escribir se descarta: Claude empieza limpio desde la base.
      await git(carpeta, ["reset", "--hard", baseSha]);
      await git(carpeta, ["clean", "-fd"]);
      motor = "claude";
      resumenDelMotor = await correrMotor(contexto, motor, "construir", promptDeConstruir(tarjeta, repo, rama, motor, { patchAplicado: false, lecciones: leccionesDelAgente(contexto, repo), incidentes: incidentesDelRepo(contexto, repo, carpeta) }), {
        cwd: carpeta,
        timeoutMs: reloj.resta(),
        que: "construir",
        tarjeta,
        modelo: modeloElegido,
      });
    } finally {
      // Lo que la sesión dejó corriendo (un next build colgado, un servidor) y el candado .next/lock.
      await cerrarRestos(contexto, carpeta);
    }
    // "NECESITO: …" (26-oct-2026): no se verifica ni se sube nada. La tarjeta queda en "Por revisar" con el motivo y el bucle
    // manda UN aviso "necesita"; no se reintenta.
    // Regla del dueño (9-dic-2026): un NECESITO de decisión no frena. Se decide con la recomendada (o la primera opción) y se vuelve a
    // correr a quien construye con esa decisión (hasta MAXIMO_DECISIONES_SOLO veces). Clave y acceso sí esperan; en la nube no se puede
    // reanudar la sesión, así que ahí sigue como siempre.
    const decididasSolo = [];
    let necesita = necesitoDe(resumenDelMotor);
    while (necesita && !esperaElNecesito(necesita) && !nube && decididasSolo.length < MAXIMO_DECISIONES_SOLO) {
      const decidida = decisionDelNecesito(necesita);
      decididasSolo.push(decidida.linea);
      registro.info(`el agente pidió una decisión; sigo solo: ${enUnaLinea(decidida.linea, 300)}`);
      try {
        resumenDelMotor = await correrMotor(contexto, motor, "construir", promptDeConstruir(tarjeta, repo, rama, motor, { patchAplicado, decididasSolo, lecciones: leccionesDelAgente(contexto, repo), incidentes: incidentesDelRepo(contexto, repo, carpeta) }), {
          cwd: carpeta,
          timeoutMs: reloj.resta(),
          que: "construir",
          tarjeta,
          modelo: modeloElegido,
        });
      } finally {
        await cerrarRestos(contexto, carpeta);
      }
      necesita = necesitoDe(resumenDelMotor);
    }
    if (necesita) {
      registro.info(`el agente necesita ${necesita.tipo}: ${necesita.detalle}`);
      return { necesita, resumen: `El agente necesita ${necesita.tipo}: ${necesita.detalle}\n\n${String(resumenDelMotor).slice(-3000)}`, pruebas: "", paso: false, subeSolo: false };
    }
    // Revisión previa (27-oct-2026): "DEPENDE_DE: …" -> la tarjeta espera a la otra, sin intento ni reparación; "YA_ESTA_HECHO: …"
    // (con el commit comprobado en main) solo vale si la sesión no cambió ningún archivo.
    const dependeDe = dependenciasDeLaRespuesta(resumenDelMotor, { final: 12 });
    if (dependeDe.length) {
      registro.info(`la sesión dice que depende de otra tarjeta: ${dependeDe.join(", ")}`);
      return { dependeDe, resumen: String(resumenDelMotor).slice(-1500), pruebas: "", paso: false, subeSolo: false };
    }
    const motores = { ...(motorDelPlan(tarjeta.plan) ? { plan: motorDelPlan(tarjeta.plan) } : {}), construir: motor };
    // Qué modelo hizo cada paso (para mostrarlo en la tarjeta). Codex no tiene modelo que elijamos acá.
    const modelos = {
      ...(modeloDelPlan(tarjeta.plan) ? { plan: modeloDelPlan(tarjeta.plan) } : {}),
      ...(motor === "claude" && !nube ? { construir: modeloElegido ?? modeloDelPaso(config, "construir", tarjeta), subagentes: modeloDelPaso(config, "subagentes", tarjeta) } : {}),
      ...(nube?.modelo ? { construir: nube.modelo, ...(nube.modeloDicho ? { construirDicho: true } : {}), ...(nube.modeloPedido ? { construirPedido: true } : {}) } : {}),
    };

    // Lo que construyó Codex lo revisa otro paso (Claude por defecto; Codex si Claude está alto). Claude ya
    // se revisa con un subagente. Si la revisión falla, no se pierde lo construido: siguen las verificaciones.
    let revision = null;
    if (motor === "codex") {
      const revisor = motorDelPaso(contexto, "revisar");
      if (revisor) {
        try {
          revision = await correrMotor(contexto, revisor, "revisar", promptDeRevisar(tarjeta, repo, rama, motor), {
            cwd: carpeta,
            timeoutMs: Math.min(reloj.resta(), REVISAR_MAXIMO_MINUTOS * MINUTO),
            que: "revisar",
            tarjeta,
          });
          motores.revisar = revisor;
          if (revisor === "claude") modelos.revisar = modeloDelPaso(config, "revisar", tarjeta);
        } catch (error) {
          if (contexto.senal?.aborted) throw error;
          if (error instanceof ErrorDeEtapa && error.limiteDeUso && error.motor) contexto.alLimite?.(error.motor);
          registro.aviso(`la revisión con ${revisor} no se pudo (sigo con las verificaciones): ${error.message.split("\n")[0]}`);
        }
      }
    }

    // La revisión de los 4 (29-oct-2026): en la nube la hizo la propia sesión (nube.resumen trae su línea); en aizen1, acá.
    // Si no pasa tras las correcciones, ErrorDeEtapa "revision_no_paso": a ERROR sin reparar (diagnostico.mjs).
    let revisionDeLos4 = null;
    if (!nube && revisionActiva(config)) {
      revisionDeLos4 = await revisarEnAizen1(contexto, { tarjeta, repo, rama, carpeta, baseSha, reloj, motor, modelo: modeloElegido, evidencia: evidenciaDeCriterios(resumenDelMotor) });
    }

    // Marcas de conflicto que quedaron (de reaplicar a 3 vías): no se compila ni se sube nada con ellas.
    const sinResolver = await archivosConMarcasDeConflicto(carpeta);
    if (sinResolver.length) {
      throw new ErrorDeEtapa(`Quedaron marcas de conflicto (<<<<<<<) sin resolver en: ${sinResolver.slice(0, 10).join(", ")}. No se subió nada.`, { categoria: "no_compila" });
    }
    // El commit lo hace el Coordinador (si el motor hizo alguno, queda debajo).
    await git(carpeta, ["add", "-A"]);
    const pendiente = await git(carpeta, ["diff", "--cached", "--quiet"], { permitirFallo: true });
    if (pendiente.codigo !== 0) {
      await git(carpeta, ["commit", "-m", `tablero: ${tarjeta.titulo} (${idCorto(tarjeta.id)})`, "-m", `Tarjeta del Tablero IA: ${tarjeta.link}`], {
        identidad: config.git,
      });
    }
    const cambios = await archivosCambiados(carpeta, base);
    if (!cambios.length) {
      const previa = await palabrasDeRevisionPrevia(contexto, repo, tarjeta, resumenDelMotor, { final: 12 });
      if (previa?.yaHecho) {
        registro.info(`ya estaba hecho (commit ${previa.yaHecho.commit}): ${previa.yaHecho.motivo}`);
        return { yaHecho: previa.yaHecho, resumen: String(resumenDelMotor).slice(-1500), pruebas: "", paso: false, subeSolo: false };
      }
      // "NO_CAMBIE: <motivo>" es la forma de decir que no hacía falta cambiar nada: ese motivo es la causa.
      const noCambie = String(resumenDelMotor).match(/^\s*NO_CAMBIE:\s*(.+)$/im)?.[1]?.trim();
      throw new ErrorDeEtapa(`${nombreDelMotor(motor)} no cambió ningún archivo${noCambie ? ` (NO_CAMBIE: ${noCambie})` : ""}.`, { categoria: "no_cambio_nada", archivosCambiados: 0 });
    }
    const archivos = cambios.map((cambio) => cambio.archivo);
    if (nube) {
      // Los .env nunca viajan: si la sesión de la nube dejó uno en la rama, no se sube nada.
      const secretos = archivos.filter((archivo) => /(^|\/)\.env(\.|$)/.test(archivo) && !/\.(example|sample|template)$/.test(archivo));
      if (secretos.length) throw new ErrorDeEtapa(`La sesión de la nube dejó archivos .env en la rama (${secretos.join(", ")}): no se sube nada. Sesión de la nube: ${nube.link}`);
    }

    // Zonas protegidas (chats, agentes, libro V3, Meta Ads): ya no es ERROR. Se construye y prueba igual,
    // pero no sube sola: el CRM la deja POR_REVISAR con la zona marcada, esperando el sí del dueño.
    const tocadas = zonasTocadas(archivos, repo.zonasProtegidas);
    const zonas = Object.keys(tocadas);
    // Zonas que suben solas (24-oct-2026; chats, 26-oct-2026): bot de ventas, Meta Ads, libro V3 y chats no piden el sí final
    // del dueño si pasan sus pruebas extra (motivoPorElQueNoSubeSola). Cualquier otra zona sigue pidiéndolo.
    const zonasSolas = repo.zonasQueSubenSolas ?? [];
    const zonasDeLaTarjeta = [...new Set([...zonas, ...(tarjeta.zonasAprobadas ?? [])])];
    const zonasQuePidenSi = zonasDeLaTarjeta.filter((zona) => !zonasSolas.includes(zona));
    const zonasTexto = zonas.map((zona) => `${zona} (${tocadas[zona].slice(0, 5).join(", ")}${tocadas[zona].length > 5 ? "…" : ""})`).join("; ");

    // GITHUB ACTIONS (ciDeRama): se sube la rama (de trabajo, nunca main) y GitHub compila y prueba; aizen1 no compila nada.
    // Si Actions no responde en `minutos`, se compila y prueba aquí como siempre y se anota en la tarjeta.
    let pruebas = null;
    let linkWorkflow = null;
    let verificadoEn = confiarEnLaNube ? "nube" : "aizen1";
    let yaSubida = false;
    // Lo que main ya traía mal (27-oct-2026): no se le cobra a la tarea; el bucle crea UNA tarjeta de limpieza con esta lista.
    const erroresViejos = [];
    if (usarActions) {
      reloj.resta();
      await pushDeRama(carpeta, repo.remoto, rama, { forzar: !nube });
      yaSubida = true;
      const commitSubido = (await git(carpeta, ["rev-parse", "HEAD"])).salida.trim();
      // 31-oct-2026: GitHub Actions compila y prueba; aquí solo se espera: la tarea suelta su puesto mientras tanto.
      contexto.alSoltarPuesto?.("esperando pruebas");
      const ci = await esperarCiDeRama(contexto, repo, commitSubido, carpeta, reloj);
      if (ci.estado === "ok") {
        pruebas = [`✔ verificado en GitHub Actions (corrida ${ci.corrida})`];
        linkWorkflow = ci.link;
        verificadoEn = "github-actions";
      } else {
        registro.aviso(`Actions no respondió (${ci.motivo}): compilo y pruebo en aizen1`);
        pruebas = [`⚠ Actions no respondió en ${repo.ciDeRama.minutos} min: se compiló en aizen1 (${ci.motivo})`];
      }
    }
    if (verificadoEn !== "github-actions") {
      if (confiarEnLaNube) {
        pruebas = [`✔ build=OK y tests=OK en la nube sobre este mismo código (commit ${nube.commitVerificado.slice(0, 10)}): aizen1 no vuelve a compilar ni a probar`];
      } else {
        pruebas = [...(pruebas ?? []), ...(await verificar(contexto, repo, carpeta, reloj, PRIORIDAD.verificar, { sha: baseSha, viejos: erroresViejos }))];
        // Cayó al modo de antes: el lint de main no se midió, se mide ahora parado un momento en la base.
        if (repo.lint && !lintBase) {
          await git(carpeta, ["checkout", "--detach", baseSha]);
          try {
            lintBase = await lintDeLaBase(contexto, repo, carpeta, reloj, baseSha);
          } finally {
            await git(carpeta, ["checkout", rama]);
          }
        }
      }
    }
    if (lintBase?.size) erroresViejos.push(...[...lintBase.keys()].map((firma) => `lint|${firma}`));
    if (lintBase && verificadoEn !== "github-actions") {
      const nuevos = erroresNuevos(lintBase, await conTurno(contexto, reloj, PRIORIDAD.verificar, "lint", () => erroresDeLint(contexto, repo, carpeta, reloj)));
      if (nuevos.length) throw new ErrorDeEtapa(`El lint tiene ${nuevos.length} error(es) nuevo(s):\n${nuevos.slice(0, 15).join("\n")}\nNo se subió nada.`, { categoria: "lint" });
      pruebas.push("✔ lint sin errores nuevos");
    }
    const migraciones = migracionesNuevas(cambios, repo.carpetaMigraciones);
    let migracion = null;
    try {
      const ensayar = () =>
        ensayarMigraciones({
          migraciones,
          // Confiando en la nube no hay node_modules: el ensayo en PGlite (npm run …) lo cubrieron las pruebas de allá;
          // queda el de producción dentro de BEGIN…ROLLBACK (psql por ssh, sin compilar nada).
          repo: confiarEnLaNube ? { ...repo, ensayoPglite: null } : repo,
          ssh: config.ssh,
          cwd: carpeta,
          env: entornoSeguro(),
          senal: contexto.senal,
          timeoutMs: Math.min(reloj.resta(), config.tiempos.comandoMinutos * MINUTO),
        });
      migracion = migraciones.length ? await conTurno(contexto, reloj, PRIORIDAD.verificar, "ensayar la migración", ensayar) : await ensayar();
    } catch (error) {
      // Cortada esperando turno, o sin tiempo por la cola: no es la migración.
      if (error instanceof ErrorDeEtapa && ["coordinador_cortado", "pc_sobrecargado"].includes(error.categoria)) throw error;
      throw new ErrorDeEtapa(`${MOTIVO_ENSAYO}\nDetalle técnico: ${error.message}`, { categoria: "migracion" });
    }
    if (migracion) pruebas.push(`✔ ensayo de la migración: ${migracion}`);
    // Riesgo: lo destructivo de las migraciones nuevas. No hace fallar nada: el CRM decide si pide el sí del dueño.
    const destructivo = migracionDestructiva(migraciones, (ruta) => fs.readFileSync(path.join(carpeta, ruta), "utf8"));
    if (destructivo.length) pruebas.push(`⚠ migración con cambios destructivos: ${destructivo.join(", ")}`);
    // Las pruebas extra de la zona se miran con todo ya probado: lo que escribió el que construyó y el diff.
    let esperaPor = null;
    // 1-nov-2026 (un solo sí de verdad): cada repositorio sube solo salvo `subirSolo: false` explícito.
    const repoSubeSolo = repo.subirSolo !== false;
    if (repoSubeSolo && !zonasQuePidenSi.length && zonasDeLaTarjeta.length) {
      const diffs = { todo: await diffDeArchivos(carpeta, base, archivos) };
      for (const zona of zonasDeLaTarjeta) if (tocadas[zona]) diffs[zona] = await diffDeArchivos(carpeta, base, tocadas[zona]);
      // La prueba extra de chats y del bot la hace el Coordinador con el diff real (27-oct-2026): si el constructor no escribió la
      // frase y no hay envíos nuevos, la escribe él y la tarea sigue sin pedirle nada al dueño.
      const prueba = pruebaExtraDeLasZonas({ zonas: zonasDeLaTarjeta, zonasQueSubenSolas: zonasSolas, diffs, plan: tarjeta.plan, texto: `${resumenDelMotor}\n${(pruebas ?? []).join("\n")}` });
      esperaPor = prueba.esperaPor;
      pruebas.push(...prueba.confirmaciones);
    }
    // 23-nov-2026 (Features sube solo): ahí solo el gasto en Meta Ads frena. Cualquier otro motivo (falta la simulación V3, un envío
    // nuevo, una frase de la prueba extra) queda como aviso en las pruebas y la tarjeta sube con su vigilancia de 30 min.
    if (esperaPor && repo.featuresAuto && !motivoFrenaEnFeatures(esperaPor, esperaAlDueno)) {
      pruebas.push(`⚠ no frena (Features sube solo): ${esperaPor}`);
      esperaPor = null;
    }
    // 30-oct-2026: chats y el bot de ventas ya no esperan el sí del dueño. Si no pueden subir solas (p. ej. un envío nuevo a
    // clientes), la tarjeta queda en ERROR con el motivo, sin reintentos (categoría "zona"). El gasto en Meta Ads sigue esperando.
    if (esperaPor && !esperaAlDueno(esperaPor) && zonasDeLaTarjeta.every((zona) => ["CHATS", "BOT_VENTAS"].includes(zona))) {
      throw new ErrorDeEtapa(`No sube: ${esperaPor}`, { categoria: "zona", zonas: zonasDeLaTarjeta });
    }
    // 1-nov-2026: subeSolo depende del repositorio (sube solo salvo `subirSolo: false`) y de las zonas que piden el sí.
    // `esperaPor` viaja tal cual en el resultado y el CRM decide con él; mientras el CRM no lo mire, un motivo de espera
    // (gasto en Meta Ads, falta la simulación V3, un envío nuevo a clientes) sigue sin subir solo: no se sube a ciegas.
    const subeSolo = repoSubeSolo && !zonasQuePidenSi.length && !esperaPor;
    const alTerminar = !repoSubeSolo
      ? `construido, no sube: el repositorio ${repo.clave} tiene subirSolo: false en la configuración del Coordinador`
      : subeSolo
      ? zonasDeLaTarjeta.length
        ? `construido, sube solo (zona ${zonasDeLaTarjeta.join(", ")}; la vigilan 30 min)`
        : "construido, sube solo"
      : esperaPor
        ? `construido, espera tu sí (${esperaPor})`
        : `construido, espera tu sí (zona ${zonasTexto || zonasQuePidenSi.join(", ")})`;
    pruebas.push(`→ ${alTerminar}`);

    reloj.resta();
    // La rama de la nube se sube sin --force, encima de lo que dejó la sesión; las de aizen1 se rehacen cada intento.
    if (!yaSubida) await pushDeRama(carpeta, repo.remoto, rama, { forzar: !nube });
    // `subirSolo: false` explícito: la rama queda empujada y la tarjeta va a ERROR con el motivo (no se queda esperando un sí).
    if (!repoSubeSolo) {
      throw new ErrorDeEtapa(
        `No sube: el repositorio ${repo.clave} tiene subirSolo: false en la configuración del Coordinador. La rama ${rama} quedó lista con build y pruebas en OK; para que suba, quita esa línea (o ponla en true).`,
        { categoria: "zona", zonas: zonasDeLaTarjeta },
      );
    }
    const commit = (await git(carpeta, ["rev-parse", "HEAD"])).salida.trim();
    const web = webDeGithub(await urlDelRemoto(repo));
    registro.info(`rama ${rama} empujada (${commit.slice(0, 10)}): ${alTerminar}`);
    // Terminó bien: el patch del trabajo a medias de un intento anterior ya no sirve.
    borrarTrabajoGuardado(intentos);
    const textoMotores = Object.entries(motores)
      .map(([paso, cual]) => `${paso} ${cual}${modelos[paso] ? ` (${nombreDelModelo(modelos[paso])})` : ""}`)
      .join(" · ");
    return {
      resumen: [
        decididasSolo.length ? decididasSolo.join("\n") : null,
        resumenDelMotor.slice(-3500),
        revision ? `Revisión (${motores.revisar}): ${revision.slice(-800)}` : null,
        revisionDeLos4?.texto ?? null,
        `Archivos (${archivos.length}): ${archivos.slice(0, 40).join(", ")}${archivos.length > 40 ? "…" : ""}`,
        `Motores: ${textoMotores}.`,
        `Construida en: ${nube ? `la nube (${nube.link})` : "aizen1"}.`,
        `Al terminar: ${alTerminar}.`,
      ]
        .filter(Boolean)
        .join("\n\n"),
      motor: motores,
      modelo: modelos,
      pruebas: pruebas.join("\n").slice(0, 7000),
      paso: true,
      rama,
      linkRama: web ? `${web}/compare/${repo.ramaBase}...${encodeURIComponent(rama).replace(/%2F/g, "/")}` : null,
      commit,
      migracion,
      subeSolo,
      ...(esperaPor ? { esperaPor } : {}),
      base: baseSha,
      ...(erroresViejos.length ? { erroresViejos: [...new Set(erroresViejos)].slice(0, 60) } : {}),
      // Para la última revisión de riesgo del CRM: los archivos que de verdad cambió y lo destructivo de la migración.
      archivos: archivos.slice(0, 300),
      migracionDestructiva: destructivo,
      // Dónde se construyó y el link de la sesión de la nube: la tarjeta lo muestra.
      construidoEn: nube ? "nube" : "aizen1",
      // Quién compiló y probó, y la corrida de Actions (la tarjeta la muestra junto al link de la rama).
      verificadoEn,
      ...(linkWorkflow ? { linkWorkflow } : {}),
      ...(nube ? { linkSesion: nube.link, segundosNube: nube.segundos } : {}),
      ...(zonas.length ? { zonaProtegida: zonas } : {}),
    };
  } catch (error) {
    // Lo ya hecho se guarda para el siguiente intento (un patch) y se anota cuántos archivos llevaba.
    // (En la nube lo hecho queda en la rama de GitHub: no hay patch que guardar.) Si se soltó esperando turno en la cola
    // (esperaDeCola) todavía no se hizo nada: no se toca lo guardado del intento anterior (guardar "nada" lo borraría).
    if (baseSha && !enNube && error instanceof Error && !error.esperaDeCola) await guardarTrabajo(contexto, tarjeta, carpeta, baseSha, intentos, error);
    throw error;
  } finally {
    fs.rmSync(path.join(carpeta, ".next", "lock"), { force: true });
    await quitarWorktree(repo, carpeta, rama);
    liberarPuesto?.();
  }
}

/* ── Confiar en lo que verificó la nube (26-oct-2026) ── */

/** Los archivos que no cambian lo que se compila ni lo que se prueba: si solo cambian estos, lo verificado sigue valiendo. */
const SOLO_TEXTO = /\.md$/i;

/** Lo que cambió entre el commit que verificó la nube y HEAD, sin contar los .md (solo nombres: no compila nada). */
async function cambiosSinVerificar(carpeta, commitVerificado) {
  const distintos = (await git(carpeta, ["diff", "--name-only", commitVerificado, "HEAD"])).salida.split(/\r?\n/).filter(Boolean);
  return distintos.filter((archivo) => !SOLO_TEXTO.test(archivo));
}

/**
 * El código que se iba a subir ya no es el que verificó la nube: no se sube a ciegas ni se compila en aizen1; se manda
 * a verificar otra vez a la NUBE (bucle.mjs: la reparación lleva la estrategia "nube" y el reparto la manda allá).
 */
function errorDeVerificarEnNube(que, archivos, link) {
  return new ErrorDeEtapa(
    `${que} (${archivos.slice(0, 10).join(", ")}${archivos.length > 10 ? "…" : ""}): no se sube a ciegas; se manda a verificar otra vez a la nube.${link ? ` Sesión de la nube: ${link}` : ""}`,
    { categoria: "choca_con_main", verificarEnNube: true },
  );
}

/**
 * Al subir lo de la nube (26-oct-2026, decisión del orquestador para entregar 20 al día): solo obliga a volver a la nube
 * lo que main cambió en los MISMOS archivos que la tarea cambió (sin contar .md), desde la base de lo que verificó la
 * nube. Si main cambió otros archivos, el rebase deja el diff de la tarea intacto y se sube sin compilar: el CI de main
 * y la reversión automática del despliegue cubren el resto. Solo nombres de archivos: no compila nada.
 */
async function archivosQueChocanConMain(carpeta, commitVerificado, refMain) {
  const nombres = async (desde, hasta) => (await git(carpeta, ["diff", "--name-only", desde, hasta])).salida.split(/\r?\n/).filter(Boolean);
  const baseVerificada = (await git(carpeta, ["merge-base", commitVerificado, refMain])).salida.trim();
  const deMain = new Set(await nombres(baseVerificada, refMain));
  return (await nombres(baseVerificada, commitVerificado)).filter((archivo) => !SOLO_TEXTO.test(archivo) && deMain.has(archivo));
}


/* ── El trabajo a medias entre intentos: <carpetaTrabajo>/intentos/<idCorto>/trabajo.patch ── */

const firmaDelPlanAprobado = (tarjeta) => crypto.createHash("sha1").update(String(tarjeta.plan ?? "")).digest("hex").slice(0, 16);

function borrarTrabajoGuardado(carpetaIntentos) {
  for (const nombre of ["trabajo.patch", "trabajo.json"]) fs.rmSync(path.join(carpetaIntentos, nombre), { force: true });
}

/**
 * Al fallar construir: guarda lo que se alcanzó a cambiar como un patch contra main (con el commit, si el
 * Coordinador ya lo hizo, y los archivos nuevos) y anota en el error cuántos archivos eran. Nunca lanza.
 */
async function guardarTrabajo(contexto, tarjeta, carpeta, baseSha, carpetaIntentos, error) {
  try {
    if (!fs.existsSync(carpeta)) return;
    await git(carpeta, ["add", "-A"], { permitirFallo: true });
    const nombres = (await git(carpeta, ["diff", "--cached", "--name-only", baseSha], { permitirFallo: true })).salida.split(/\r?\n/).filter(Boolean);
    if (error.archivosCambiados === null || error.archivosCambiados === undefined) error.archivosCambiados = nombres.length;
    if (!nombres.length) {
      borrarTrabajoGuardado(carpetaIntentos);
      return;
    }
    const patch = await git(carpeta, ["diff", "--cached", "--binary", baseSha], { permitirFallo: true });
    if (patch.codigo !== 0 || !patch.salida.trim()) return;
    fs.mkdirSync(carpetaIntentos, { recursive: true });
    fs.writeFileSync(path.join(carpetaIntentos, "trabajo.patch"), patch.salida.endsWith("\n") ? patch.salida : `${patch.salida}\n`);
    fs.writeFileSync(path.join(carpetaIntentos, "trabajo.json"), JSON.stringify({ plan: firmaDelPlanAprobado(tarjeta), archivos: nombres.length, guardado: new Date().toISOString() }));
    contexto.registro?.info?.(`guardé el trabajo a medias (${nombres.length} archivo(s)) en ${path.join(carpetaIntentos, "trabajo.patch")}`);
  } catch (otro) {
    contexto.registro?.aviso?.(`no se pudo guardar el trabajo a medias: ${otro.message}`);
  }
}

/** Los archivos (versionados o nuevos) que tienen marcas de conflicto de git al principio de una línea. */
async function archivosConMarcasDeConflicto(carpeta) {
  const r = await git(carpeta, ["grep", "-l", "--untracked", "-E", "^(<<<<<<<|>>>>>>>)( |$)"], { permitirFallo: true });
  return r.codigo === 0 ? r.salida.split(/\r?\n/).map((linea) => linea.trim()).filter(Boolean) : [];
}

/**
 * Reaplica el patch del intento anterior sobre la base limpia si encaja (git apply --check); si no encaja, a 3 vías.
 * true = quedó aplicado; { conflictos: [archivos] } = aplicado con marcas de conflicto por resolver; false = limpio.
 */
async function reaplicarTrabajo(contexto, tarjeta, carpeta, carpetaIntentos) {
  const archivoPatch = path.join(carpetaIntentos, "trabajo.patch");
  if (!fs.existsSync(archivoPatch)) return false;
  const { registro } = contexto;
  try {
    const meta = JSON.parse(fs.readFileSync(path.join(carpetaIntentos, "trabajo.json"), "utf8"));
    if (meta.plan !== firmaDelPlanAprobado(tarjeta)) {
      registro?.info?.("el trabajo guardado es de otro plan: empiezo limpio");
      borrarTrabajoGuardado(carpetaIntentos);
      return false;
    }
  } catch {
    borrarTrabajoGuardado(carpetaIntentos);
    return false;
  }
  const comprobacion = await git(carpeta, ["apply", "--check", archivoPatch], { permitirFallo: true });
  if (comprobacion.codigo !== 0) {
    // 25-oct-2026: antes se tiraba el trabajo y Claude rehacía TODO. Ahora se aplica a 3 vías: lo que encaja queda, y lo
    // que choca con lo nuevo de main queda con marcas de conflicto (<<<<<<<) para que Claude solo resuelva eso.
    const tresVias = await git(carpeta, ["apply", "--3way", "--whitespace=nowarn", archivoPatch], { permitirFallo: true });
    const conMarcas = await archivosConMarcasDeConflicto(carpeta);
    if (tresVias.codigo === 0 || conMarcas.length) {
      // Las marcas quedan como cambios normales (sin "unmerged" en el índice): Claude las ve con git diff y las arregla.
      await git(carpeta, ["reset", "-q"], { permitirFallo: true });
      registro?.info?.(`reapliqué el trabajo del intento anterior a 3 vías${conMarcas.length ? `; quedan conflictos por resolver en: ${conMarcas.join(", ")}` : ""}`);
      return conMarcas.length ? { conflictos: conMarcas } : true;
    }
    await git(carpeta, ["checkout", "--", "."], { permitirFallo: true });
    await git(carpeta, ["clean", "-fd"], { permitirFallo: true });
    registro?.aviso?.("el trabajo del intento anterior no encaja sobre main: empiezo limpio (con la causa escrita en el prompt)");
    borrarTrabajoGuardado(carpetaIntentos);
    return false;
  }
  const aplicado = await git(carpeta, ["apply", "--whitespace=nowarn", archivoPatch], { permitirFallo: true });
  if (aplicado.codigo !== 0) {
    await git(carpeta, ["checkout", "--", "."], { permitirFallo: true });
    await git(carpeta, ["clean", "-fd"], { permitirFallo: true });
    borrarTrabajoGuardado(carpetaIntentos);
    return false;
  }
  registro?.info?.("reapliqué el trabajo del intento anterior sobre main");
  return true;
}

const dormir = (ms) => new Promise((resolver) => setTimeout(resolver, ms));

/** Reemplaza {commit} y {run} en un comando de la configuración. */
const conValores = (comando, valores) => comando.map((parte) => parte.replace(/\{(\w+)\}/g, (todo, clave) => valores[clave] ?? todo));

// 9-dic-2026: un `gh run watch --exit-status` que sale con código != 0 NO prueba que el CI falló (corte de red, error de la
// API, gh que se cierra): el 8-dic la corrida 48154772190 de Gestión seguía en curso (y terminó en success) y se deshizo una
// subida buena. Ante ese código se pregunta el estado real con `gh run view <run> --json status,conclusion,jobs`.
const CONCLUSIONES_QUE_FALLAN = new Set(["failure", "cancelled", "timed_out", "startup_failure"]);
const CONCLUSIONES_BUENAS = new Set(["success", "neutral", "skipped"]);
const esperaDeLaConsultaDeCi = () => {
  const ms = Number(process.env.TRABAJADOR_CI_ESPERA_MS);
  return Number.isFinite(ms) && ms >= 0 ? ms : 10_000;
};

/**
 * El comando que consulta el estado real de la corrida a partir de `esperar`: para `gh run watch {run} --repo X --exit-status`
 * es `gh run view {run} --repo X --json status,conclusion,jobs` (mismo repo). Con `estado` configurado se usa ese. Si el
 * comando no es de gh ni hay `estado`, null (se confía en el código de salida, como antes). Puro.
 */
export function comandoDeEstadoDeLaCorrida(esperar, estado = null) {
  if (Array.isArray(estado) && estado.length) return estado;
  if (!Array.isArray(esperar)) return null;
  const i = esperar.findIndex((parte, k) => parte === "watch" && esperar[k - 1] === "run");
  if (i < 1) return null;
  const comando = [...esperar.slice(0, i), "view", "{run}"];
  const r = esperar.findIndex((parte) => parte === "--repo" || parte === "-R");
  if (r >= 0 && esperar[r + 1]) comando.push(esperar[r], esperar[r + 1]);
  else {
    const unido = esperar.find((parte) => parte.startsWith("--repo="));
    if (unido) comando.push(unido);
  }
  return [...comando, "--json", "status,conclusion,jobs"];
}

/** El nombre del primer paso que falló de la respuesta de `gh run view --json …jobs` ("" si no se ve). Puro. */
export function pasoQueFalloDeLaCorrida(datos) {
  for (const trabajo of datos?.jobs ?? []) {
    const paso = (trabajo?.steps ?? []).find((p) => CONCLUSIONES_QUE_FALLAN.has(String(p?.conclusion ?? "").toLowerCase()));
    if (paso?.name) return String(paso.name);
    if (CONCLUSIONES_QUE_FALLAN.has(String(trabajo?.conclusion ?? "").toLowerCase()) && trabajo?.name) return String(trabajo.name);
  }
  return "";
}

/** Una consulta del estado (hasta 3 intentos espaciados). -> { ok:true, status, conclusion, paso } | { ok:false, motivo }. */
async function consultarEstadoDeLaCorrida(contexto, comando, valores, cwd) {
  let motivo = "";
  for (let intento = 1; intento <= 3; intento += 1) {
    const r = await correr(conValores(comando, valores), { cwd, timeoutMs: 60_000, senal: contexto.senal });
    if (r.cancelado) return { ok: false, cancelado: true, motivo: "cancelado" };
    if (r.codigo === 0) {
      try {
        const datos = JSON.parse(r.salida.trim());
        const status = String(datos?.status ?? "").toLowerCase();
        if (status) return { ok: true, status, conclusion: String(datos?.conclusion ?? "").toLowerCase(), paso: pasoQueFalloDeLaCorrida(datos) };
        motivo = "la respuesta no trae status";
      } catch {
        motivo = "la respuesta no es JSON";
      }
    } else motivo = (String(r.errores || r.salida || "").trim().split("\n")[0] || `código ${r.codigo}`).slice(0, 200);
    if (intento < 3) await dormir(esperaDeLaConsultaDeCi());
  }
  return { ok: false, motivo };
}

/**
 * Espera a que termine la corrida con `esperar` (gh run watch) hasta `limite` (ms epoch) y decide con el ESTADO REAL, no con el
 * código de salida del watch. -> { estado: "ok" | "fallo" | "vencido" | "cancelado" | "sin_consulta", paso, motivo, resultado }.
 *  - watch sale 0: ok. Vencido o cancelado: se devuelve tal cual (como siempre).
 *  - watch sale != 0: se consulta la corrida (3 intentos). En curso: se vuelve a esperar hasta el límite. success: ok.
 *    failure/cancelled/timed_out: fallo. Consulta que no responde: sin_consulta (NUNCA cuenta como CI fallado).
 *  - sin forma de consultar (comando que no es de gh y sin `estado`): se confía en el código, como antes.
 */
export async function esperarFinDeCorrida(contexto, { esperar, estado = null, valores, cwd, limite }) {
  const consulta = comandoDeEstadoDeLaCorrida(esperar, estado);
  for (;;) {
    const resultado = await correr(conValores(esperar, valores), { cwd, timeoutMs: Math.max(1, limite - Date.now()), senal: contexto.senal });
    if (resultado.cancelado) return { estado: "cancelado", resultado };
    if (resultado.codigo === 0) return { estado: "ok", resultado };
    if (resultado.vencido) return { estado: "vencido", resultado };
    if (!consulta) return { estado: "fallo", paso: "", resultado };
    const visto = await consultarEstadoDeLaCorrida(contexto, consulta, valores, cwd);
    if (visto.cancelado) return { estado: "cancelado", resultado };
    if (!visto.ok) {
      contexto.registro?.aviso?.(`el seguimiento del CI se cortó (código ${resultado.codigo}) y no se pudo consultar la corrida: ${visto.motivo}`);
      return { estado: "sin_consulta", motivo: visto.motivo, resultado };
    }
    if (visto.status !== "completed") {
      if (Date.now() >= limite) return { estado: "vencido", resultado: { ...resultado, vencido: true } };
      contexto.registro?.aviso?.(`el seguimiento del CI se cortó (código ${resultado.codigo}) pero la corrida sigue ${visto.status}: se sigue esperando`);
      await dormir(Math.min(esperaDeLaConsultaDeCi(), Math.max(0, limite - Date.now())));
      continue;
    }
    if (CONCLUSIONES_BUENAS.has(visto.conclusion)) return { estado: "ok", resultado };
    if (CONCLUSIONES_QUE_FALLAN.has(visto.conclusion)) return { estado: "fallo", paso: visto.paso, conclusion: visto.conclusion, resultado };
    return { estado: "sin_consulta", motivo: `conclusión "${visto.conclusion}" que no se sabe leer`, resultado };
  }
}

/**
 * Espera el CI del commit (si está configurado): busca la corrida y la mira hasta que termine.
 * Solo lanza si el CI corrió y FALLÓ. Si no se pudo consultar GitHub (gh sin sesión, que pasa cuando el
 * Coordinador corre como tarea programada, o la corrida no aparece) devuelve el motivo y sigue: la prueba
 * de verdad es que /api/version diga el commit nuevo (22-10-2026: por esto se deshizo un cambio bueno).
 */
export async function esperarCi(contexto, repo, commit, cwd, reloj) {
  const { ciEsperar, ciMinutos, workflowDespliegue } = repo.subida;
  // Solo cuenta la corrida del workflow que DESPLIEGA (26-oct-2026: el mismo commit tenía una corrida fallida de
  // "CI tablero" por lint viejo, se tomó por el despliegue y se deshizo una subida que sí desplegaba).
  const ciBuscar = buscarCorridaDelDespliegue(repo.subida.ciBuscar, workflowDespliegue);
  if (!ciBuscar || !ciEsperar) return "CI: no configurado";
  if (!workflowDespliegue && !ciBuscar.some((parte) => parte === "--workflow" || parte === "-w")) {
    contexto.registro?.aviso?.(
      `subida.workflowDespliegue sin configurar en ${repo.ruta}: cualquier workflow del commit puede deshacer la subida (poner p. ej. "docker-image.yml")`,
    );
  }
  const limite = Date.now() + Math.min(ciMinutos * MINUTO, reloj.resta());
  let corrida = "";
  while (!corrida) {
    const resultado = await correr(conValores(ciBuscar, { commit, workflow: workflowDespliegue ?? "" }), { cwd, timeoutMs: 60_000, senal: contexto.senal });
    if (resultado.cancelado) throw new ErrorDeEtapa("Se canceló la espera del CI: la tarjeta venció en el CRM.");
    if (resultado.codigo !== 0 && /gh auth login|GH_TOKEN|authentication/i.test(resultado.errores)) {
      return "CI: no se pudo consultar (gh sin sesión en este PC; poner GH_TOKEN)";
    }
    // Solo un número es una corrida: con la lista vacía `--jq .[0].databaseId` escribe "null" (25-oct-2026: eso se
    // tomaba por una corrida, `gh run watch null` fallaba y se deshacía una subida buena).
    corrida = resultado.codigo === 0 ? (resultado.salida.trim().split(/\s+/).find((palabra) => /^\d+$/.test(palabra)) ?? "") : "";
    if (corrida) break;
    if (Date.now() > limite) return `CI: no apareció la corrida de ${commit.slice(0, 10)} (se revisa la versión)`;
    await dormir(10_000);
  }
  // Panel "Coordinador en vivo": mientras espera las pruebas automáticas, la tarea figura en GitHub Actions.
  const web = webDeGithub(await urlDelRemoto(repo));
  contexto.fase?.("subiendo", { lugar: "github", linkWorkflow: web ? `${web}/actions/runs/${corrida}` : null });
  let fin;
  try {
    fin = await esperarFinDeCorrida(contexto, { esperar: ciEsperar, estado: repo.subida.ciEstado, valores: { commit, run: corrida }, cwd, limite });
  } finally {
    contexto.fase?.("subiendo", { lugar: "aizen1", linkWorkflow: null });
  }
  if (fin.estado === "cancelado") throw new ErrorDeEtapa("Se canceló la espera del CI: la tarjeta venció en el CRM.");
  if (fin.estado === "sin_consulta") return `CI: no se pudo consultar (${fin.motivo}; se revisa la versión)`;
  if (fin.estado !== "ok") {
    const resultado = fin.resultado;
    const paso = fin.paso ? ` (paso: ${fin.paso})` : "";
    throw new ErrorDeEtapa(
      `Subió a ${repo.ramaBase} (commit ${commit.slice(0, 10)}) pero ${fin.estado === "vencido" ? "el CI se pasó del tiempo" : `falló el CI${paso}`}: ${ultimasLineas(
        `${resultado.errores}\n${resultado.salida}`,
        20,
      )}`,
      fin.estado === "fallo" ? { ciFallo: { paso: fin.paso || "", corrida } } : {},
    );
  }
  return `CI ${corrida}${workflowDespliegue ? ` (${workflowDespliegue})` : ""}: ok`;
}

/**
 * El comando para buscar la corrida del DESPLIEGUE (subida.ciBuscar) fijado a `workflowDespliegue`: si el comando es
 * `gh run list` sin `--workflow`, se le agrega `--workflow <archivo>` justo después de "list". Así un workflow de
 * revisión (p. ej. "CI tablero") que falle en el mismo commit no se toma por el despliegue. Puro (se prueba solo).
 */
export function buscarCorridaDelDespliegue(ciBuscar, workflowDespliegue) {
  if (!Array.isArray(ciBuscar) || !workflowDespliegue) return ciBuscar ?? null;
  if (ciBuscar.some((parte) => parte === "--workflow" || parte === "-w" || parte.includes("{workflow}"))) return ciBuscar;
  const lista = ciBuscar.findIndex((parte, i) => parte === "list" && ciBuscar[i - 1] === "run");
  if (lista < 0) return ciBuscar;
  return [...ciBuscar.slice(0, lista + 1), "--workflow", workflowDespliegue, ...ciBuscar.slice(lista + 1)];
}

/** ¿Está prendido el ciDeRama de este repo y trae sus tres comandos? */
function ciDeRamaPrendido(repo) {
  const ci = repo.ciDeRama;
  return Boolean(ci?.activo && ci.buscar && ci.esperar && ci.log);
}

/** Quita el prefijo "<job>\t<paso>\t<hora> " que `gh run view --log-failed` pone en cada línea. */
const SIN_PREFIJO_DE_LOG = /^[^\t]*\t[^\t]*\t(?:\d{4}-\d\d-\d\dT[\d:.]+Z\s?)?/;

/**
 * Del log de `gh run view --log-failed` (líneas "<job>\t<paso>\t<hora> texto"): el nombre del paso que falló, su
 * categoría ("no compila" = build o tipos, "fallan pruebas", "lint") y el texto limpio, listo para detalleDeFalla.
 */
export function logDelPasoQueFallo(log) {
  const lineas = String(log ?? "").split(/\r?\n/).filter((linea) => linea.trim());
  const pasos = [];
  for (const linea of lineas) {
    const paso = linea.split("\t")[1]?.trim();
    if (paso && linea.split("\t").length >= 3 && !pasos.includes(paso)) pasos.push(paso);
  }
  const nombres = pasos.join(" / ");
  const categoria = /lint|eslint/i.test(nombres) ? "lint" : /test|prueba/i.test(nombres) ? "fallan_pruebas" : "no_compila";
  return { pasos, categoria, texto: lineas.map((linea) => linea.replace(SIN_PREFIJO_DE_LOG, "")).join("\n") };
}

/**
 * Espera el resultado de GitHub Actions para el commit de la rama (ciDeRama), con las mismas piezas que esperarCi:
 * busca la corrida (solo un número lo es), la sigue hasta el final y, si falló, trae el log del paso que falló.
 *  - pasó: { estado: "ok", corrida, link }
 *  - falló: lanza ErrorDeEtapa con las líneas exactas del error (la autorreparación las recibe) y la categoría del paso.
 *  - no respondió en `minutos` (no aparece la corrida, gh sin sesión, se pasó del tiempo): { estado: "sin_respuesta", motivo }
 *    y el que llama compila en aizen1 como siempre.
 */
export async function esperarCiDeRama(contexto, repo, commit, cwd, reloj) {
  const { buscar, esperar, log, minutos } = repo.ciDeRama;
  const limite = Date.now() + Math.min(minutos * MINUTO, reloj.resta());
  let corrida = "";
  while (!corrida) {
    const resultado = await correr(conValores(buscar, { commit }), { cwd, timeoutMs: 60_000, senal: contexto.senal });
    if (resultado.cancelado) throw new ErrorDeEtapa("Se canceló la espera de Actions: la tarjeta venció en el CRM.", { categoria: "coordinador_cortado" });
    if (resultado.codigo !== 0 && /gh auth login|GH_TOKEN|authentication/i.test(resultado.errores)) {
      return { estado: "sin_respuesta", motivo: "gh sin sesión en este PC; poner GH_TOKEN" };
    }
    // Con la lista vacía `--jq .[0].databaseId` escribe "null": solo un número es una corrida.
    corrida = resultado.codigo === 0 ? (resultado.salida.trim().split(/\s+/).find((palabra) => /^\d+$/.test(palabra)) ?? "") : "";
    if (corrida) break;
    if (Date.now() > limite) return { estado: "sin_respuesta", motivo: `no apareció la corrida de ${commit.slice(0, 10)}` };
    await dormir(Math.min(10_000, Math.max(100, limite - Date.now())));
  }
  const web = webDeGithub(await urlDelRemoto(repo));
  const link = web ? `${web}/actions/runs/${corrida}` : null;
  // Panel "Coordinador en vivo": mientras GitHub prueba, la tarea figura "en GitHub".
  contexto.fase?.("probando", { lugar: "github", linkWorkflow: link });
  let fin;
  try {
    fin = await esperarFinDeCorrida(contexto, { esperar, estado: repo.ciDeRama.estado, valores: { commit, run: corrida }, cwd, limite });
  } finally {
    contexto.fase?.("probando", { lugar: "aizen1", linkWorkflow: null });
  }
  if (fin.estado === "cancelado") throw new ErrorDeEtapa("Se canceló la espera de Actions: la tarjeta venció en el CRM.", { categoria: "coordinador_cortado" });
  if (fin.estado === "vencido") return { estado: "sin_respuesta", motivo: `la corrida ${corrida} se pasó del tiempo` };
  // Una consulta fallida nunca cuenta como CI fallado: se compila en aizen1 como siempre.
  if (fin.estado === "sin_consulta") return { estado: "sin_respuesta", motivo: `no se pudo consultar la corrida ${corrida} (${fin.motivo})` };
  if (fin.estado === "ok") return { estado: "ok", corrida, link };

  // Falló: el log del paso que falló. Sin ese log (corrida cancelada, gh sin red) no se puede decir qué falló: se compila aquí.
  const traido = await correr(conValores(log, { commit, run: corrida }), { cwd, timeoutMs: 120_000, senal: contexto.senal });
  const logFallido = traido.codigo === 0 ? traido.salida : "";
  if (!logFallido.trim()) return { estado: "sin_respuesta", motivo: `la corrida ${corrida} terminó sin un paso fallido que leer` };
  const fallo = logDelPasoQueFallo(logFallido);
  const motivo = { lint: "El lint falló en GitHub Actions", fallan_pruebas: "Fallaron las pruebas en GitHub Actions" }[fallo.categoria] ?? "No compiló: falló en GitHub Actions";
  throw new ErrorDeEtapa(
    `${motivo} (paso: ${fallo.pasos.join(", ") || "?"}; corrida ${corrida}${link ? `: ${link}` : ""}). La rama quedó en GitHub, no en main.\nDetalle técnico:\n${detalleDeFalla({ salida: fallo.texto }, { ultimas: 30 })}`,
    { categoria: fallo.categoria },
  );
}

/** ¿`version` (lo que dice /api/version) es el commit subido o uno más nuevo que ya lo incluye? */
async function versionIncluye(repo, version, commit) {
  if (!version) return false;
  if (version === commit || commit.startsWith(version) || version.startsWith(commit)) return true;
  // Otro push llegó justo después y quedó en producción: si ese commit contiene el nuestro, también arrancó.
  await git(repo.ruta, ["fetch", repo.remoto], { permitirFallo: true });
  const ancestro = await git(repo.ruta, ["merge-base", "--is-ancestor", commit, version], { permitirFallo: true });
  return ancestro.codigo === 0;
}

/** Lo que dice la URL de versión (el campo `campoVersion`), o null si no contesta o no es JSON. */
async function leerVersion(urlVersion, campoVersion) {
  try {
    const respuesta = await fetch(urlVersion, { headers: { "Cache-Control": "no-cache" }, signal: AbortSignal.timeout(15_000) });
    const datos = await respuesta.json();
    return String(datos?.[campoVersion] ?? "");
  } catch {
    return null;
  }
}

// 13-nov-2026: la comprobación de urlArranque (/login) se reintenta. Justo cuando /api/version ya dice el commit nuevo,
// el servidor está cambiando de contenedor (/opt/crm/actualizar.sh: declara sana la app nueva, `docker rm -f` de la vieja,
// recrea aizenbot_realtime) y Traefik tarda unos segundos en dejar de mandar a la vieja: una sola pregunta daba "nada" o
// 502 y se deshacían subidas buenas (b3f6969b33, 12ff4fbfae, cc6fde97a7, 891d57f8d5, c186ba5943: el servidor registró
// "listo: version …" 0-10 s antes del "contesta nada"). El plazo sale de subida.arranqueMinutos (3 por defecto); la
// espera entre intentos se puede acortar con TRABAJADOR_ARRANQUE_ESPERA_MS (solo las pruebas lo usan).
const ARRANQUE_TIMEOUT_POR_INTENTO_MS = 15_000;
const ARRANQUE_ESPERA_ENTRE_INTENTOS_MS = 10_000;
const esperaEntreIntentosDeArranque = () => {
  const ms = Number(process.env.TRABAJADOR_ARRANQUE_ESPERA_MS);
  return Number.isFinite(ms) && ms >= 0 ? ms : ARRANQUE_ESPERA_ENTRE_INTENTOS_MS;
};
const duracion = (ms) => (ms >= MINUTO ? `${Math.round(ms / MINUTO)} min` : `${Math.round(ms / 1000)} s`);

/**
 * Pregunta a urlArranque hasta que conteste algo que no sea 5xx (2xx, 3xx y 4xx cuentan: la app responde) o se acabe el
 * plazo. Devuelve { ok, intentos, estados, ms }: `estados` son los últimos que contestó ("nada" = sin respuesta).
 * Con el reloj de la etapa ya gastado o la tarjeta vencida en el CRM se hace al menos un intento y no se reintenta: no
 * lanza, para que quien llama decida con /api/version si deshacer.
 */
async function comprobarArranque(contexto, urlArranque, plazoMs, reloj) {
  const inicio = Date.now();
  let queda;
  try {
    queda = reloj.resta();
  } catch {
    queda = 0;
  }
  const limite = inicio + Math.min(plazoMs, queda);
  const estados = [];
  for (let intento = 1; ; intento += 1) {
    const porTiempo = AbortSignal.timeout(ARRANQUE_TIMEOUT_POR_INTENTO_MS);
    const senal = contexto.senal && typeof AbortSignal.any === "function" ? AbortSignal.any([porTiempo, contexto.senal]) : porTiempo;
    const respuesta = await fetch(urlArranque, { headers: { "Cache-Control": "no-cache" }, signal: senal }).catch(() => null);
    if (respuesta && respuesta.status < 500) return { ok: true, intentos: intento, estados, ms: Date.now() - inicio };
    estados.push(respuesta ? String(respuesta.status) : "nada");
    if (contexto.senal?.aborted || Date.now() >= limite) return { ok: false, intentos: intento, estados: estados.slice(-5), ms: Date.now() - inicio };
    await dormir(Math.min(esperaEntreIntentosDeArranque(), Math.max(0, limite - Date.now())));
  }
}

/** "listo: version <sha>": la línea que escribe /opt/crm/actualizar.sh cuando la versión nueva quedó arriba. */
const LISTO_CON_VERSION = /listo:\s*version\s+([0-9a-f]{7,40})/gi;
/** Cuántas líneas de cada log (actualizar.sh y el arranque del contenedor) van en la causa (las últimas). */
const LINEAS_DEL_LOG_EN_LA_CAUSA = 30;
/** De las 30 líneas de reversion.ultimas ("Últimas 30 líneas…" en la tarjeta): 10 de actualizar.sh y el resto del arranque. */
const LINEAS_DE_ACTUALIZAR_EN_ULTIMAS = 10;

/** El reloj de esperarVersion: el de verdad, o el falso de las pruebas (contexto.tiempo: { ahora, dormir }). */
const tiempoDe = (contexto) => ({
  ahora: typeof contexto?.tiempo?.ahora === "function" ? contexto.tiempo.ahora : () => Date.now(),
  dormir: typeof contexto?.tiempo?.dormir === "function" ? contexto.tiempo.dormir : dormir,
});

/**
 * Antes de deshacer una versión que "no arrancó" (25-nov-2026, T-902 470c7f1 y T-800): se pregunta otra vez a /api/version y
 * se leen las últimas líneas del log de actualizar.sh por ssh (subida.logActualizar, solo lectura) y, en otra lectura también de
 * solo lectura, las del arranque del contenedor (repo.logsArranque o, si no está, ssh.logs; 29-nov-2026). Nunca lanza.
 * -> { version, arriba, falsa, ssh, lineas, arranque: { ok, lineas }, texto }
 *   arriba  /api/version ya dice el commit (o uno que lo incluye): no se deshace.
 *   falsa   el log no muestra "listo: version <sha>" de una versión que incluye la subida, o pasaron menos de pisoMinutos
 *           desde la subida: la reversión no cuenta como falla del código. Sin ssh decide solo el piso.
 */
async function revisarAntesDeDeshacer(contexto, repo, commit, subidoEn) {
  const { urlVersion, campoVersion, pisoMinutos, logActualizar } = repo.subida;
  const { ahora } = tiempoDe(contexto);
  const piso = Math.max(Number(pisoMinutos) || PISO_VERSION_MINUTOS, PISO_VERSION_MINUTOS);
  const version = await leerVersion(urlVersion, campoVersion);
  if (version !== null && (await versionIncluye(repo, version, commit).catch(() => false))) {
    return { version, arriba: true, falsa: false, ssh: null, lineas: [], arranque: { ok: false, lineas: [] }, texto: "" };
  }
  const minutos = (ahora() - subidoEn) / MINUTO;
  const antesDelPiso = minutos < piso;
  const { config } = contexto;
  let lectura = null;
  if (logActualizar && config?.ssh?.destino && Array.isArray(config.ssh.comando)) {
    try {
      lectura = await leerDelServidor(config, logActualizar, contexto.senal);
    } catch {
      lectura = null;
    }
  }
  const sshOk = Boolean(lectura?.ok);
  const lineasDe = (salida) =>
    String(salida ?? "")
      .split(/\r?\n/)
      .map((linea) => linea.trimEnd())
      .filter((linea) => linea.trim())
      .slice(-LINEAS_DEL_LOG_EN_LA_CAUSA);
  const lineas = sshOk ? lineasDe(lectura.salida) : [];
  // Segunda lectura, solo lectura: el arranque del contenedor (el de Gestión es su propio contenedor: repo.logsArranque).
  // 10-dic-2026: se lee desde la hora de la subida (`docker logs --since <ISO>`), no con la ventana fija de 3 o 10 min.
  const comandoArranque = repo.logsArranque ?? config?.ssh?.logs ?? null;
  const comandoDelArranque = comandoArranque ? comandoDeLogsDesde(comandoArranque, subidoEn) : null;
  let lecturaArranque = null;
  let falloArranque = "";
  if (!comandoArranque) {
    falloArranque = "no hay comando de logs configurado";
  } else if (!config?.ssh?.destino || !Array.isArray(config.ssh.comando)) {
    falloArranque = "no hay ssh configurado";
  } else {
    try {
      lecturaArranque = await leerDelServidor(config, comandoDelArranque, contexto.senal);
      if (!lecturaArranque.ok) falloArranque = textoDelLogVacio({ comando: comandoDelArranque, codigo: lecturaArranque.codigo, errores: lecturaArranque.errores, salida: lecturaArranque.salida });
    } catch (error) {
      lecturaArranque = null;
      falloArranque = enUnaLinea(String(error?.message ?? error), 160) || "error al leer";
    }
  }
  const arranqueOk = Boolean(lecturaArranque?.ok) && Boolean(lecturaArranque.salida.trim());
  // Nunca «el log salió vacío» a secas: se dice qué comando se corrió y qué devolvió.
  if (lecturaArranque?.ok && !arranqueOk) falloArranque = textoDelLogVacio({ comando: comandoDelArranque, codigo: lecturaArranque.codigo, errores: lecturaArranque.errores });
  const lineasArranque = arranqueOk ? lineasDe(lecturaArranque.salida) : [];
  let listo = false;
  if (sshOk) {
    const shas = [...new Set([...lectura.salida.matchAll(LISTO_CON_VERSION)].map((calce) => calce[1].toLowerCase()))];
    for (const sha of shas) {
      if (await versionIncluye(repo, sha, commit).catch(() => false)) {
        listo = true;
        break;
      }
    }
  }
  const falsa = antesDelPiso || (sshOk && !listo);
  const porQue = antesDelPiso
    ? `pasaron ${Math.round(minutos)} min desde la subida, menos que el piso de ${piso}`
    : sshOk && !listo
      ? `el log del servidor no dice "listo: version" con ${commit.slice(0, 10)} (todavía no había bajado la imagen)`
      : "";
  const deLaLectura = sshOk
    ? `Log del servidor (${logActualizar}), últimas ${lineas.length} líneas:\n${lineas.join("\n") || "(vacío)"}`
    : `No se pudo leer el log del servidor (${logActualizar ?? "sin comando"}${lectura ? `: ${enUnaLinea(lectura.salida, 160) || "sin respuesta"}` : ""}): decide solo ${urlVersion} con el piso de ${piso} min.`;
  const deArranque = arranqueOk
    ? `Arranque del contenedor (${comandoDelArranque}), últimas ${lineasArranque.length} líneas:\n${lineasArranque.join("\n")}`
    : `No se pudo leer el arranque del contenedor (${comandoArranque ?? "sin comando"}): ${falloArranque}.`;
  const texto = [`${urlVersion} dice "${version ?? "nada"}" justo antes de deshacer.`, deLaLectura, deArranque, falsa ? `Reversión falsa: ${porQue}. No cuenta como falla del código.` : ""]
    .filter(Boolean)
    .join("\n");
  return { version, arriba: false, falsa, ssh: sshOk, lineas, arranque: { ok: arranqueOk, lineas: lineasArranque }, texto };
}

/**
 * Espera que la URL de versión diga el commit nuevo, o uno posterior que lo incluya (= arrancó la versión nueva).
 *
 * 25-nov-2026 (T-902 470c7f1 y T-800): el plazo ya NO sale de reloj.resta(). Ese es el reloj de toda la etapa subir (44 min):
 * si el CI tardó ya estaba gastado, resta() lanzaba al instante y la versión se deshacía a los ~2 min, antes de que el servidor
 * bajara la imagen. Ahora se espera como mínimo pisoMinutos (15) desde `subidoEn` (el push), más el tiempo del CI si no se
 * encontró su corrida, y nunca lanza por el reloj de la etapa. Antes de deshacer se mira otra vez /api/version y el log de
 * actualizar.sh (revisarAntesDeDeshacer): si la versión ya está arriba no se deshace, y el error lleva `antesDeDeshacer`
 * con `falsa` para que la reversión quede con clase "falsa". Ver README, "Si el despliegue falla después de subir".
 */
export async function esperarVersion(contexto, repo, commit, reloj, { sinCi = false, subidoEn = null } = {}) {
  const { urlVersion, campoVersion, versionMinutos, pisoMinutos, urlArranque, arranqueMinutos, ciMinutos } = repo.subida;
  if (!urlVersion) return { version: null, texto: "versión: no configurada" };
  const { ahora, dormir: esperar } = tiempoDe(contexto);
  const desde = Number.isFinite(subidoEn) ? subidoEn : ahora();
  // Si no se encontró la corrida del CI, el despliegue puede venir atrasado: se le da también el tiempo del CI
  // antes de decir "no arrancó" y deshacer (25-oct-2026).
  const base = Math.max(Number(versionMinutos) || 0, Number(pisoMinutos) || 0, PISO_VERSION_MINUTOS);
  const minutos = sinCi ? base + (ciMinutos ?? 0) : base;
  const limite = desde + minutos * MINUTO;
  /** "No arrancó": antes de lanzar se revisa otra vez; si ya está arriba, se sigue sin deshacer. */
  const noArranco = async (mensaje) => {
    const revision = await revisarAntesDeDeshacer(contexto, repo, commit, desde);
    if (revision.arriba) {
      contexto.registro?.aviso?.(`${mensaje} Pero justo antes de deshacer ${urlVersion} dice ${revision.version.slice(0, 10)}: no se deshace`);
      return { version: revision.version, texto: `versión ${revision.version.slice(0, 10)}: ok (al final; no se deshace)` };
    }
    throw new ErrorDeEtapa(`${mensaje}\n${revision.texto}`, { antesDeDeshacer: revision });
  };
  let ultima = "";
  for (;;) {
    // El servidor puede estar reiniciando (null): se vuelve a preguntar.
    const leida = await leerVersion(urlVersion, campoVersion);
    if (leida !== null) {
      ultima = leida;
      if (await versionIncluye(repo, ultima, commit)) break;
    }
    if (ahora() > limite) {
      return noArranco(
        `Subió a ${repo.ramaBase} y el CI pasó, pero ${urlVersion} sigue diciendo "${ultima || "nada"}" en vez de ${commit.slice(0, 10)} después de ${Math.round((ahora() - desde) / MINUTO)} min: la versión nueva no arrancó.`,
      );
    }
    await esperar(10_000);
  }
  if (urlArranque) {
    const arranque = await comprobarArranque(contexto, urlArranque, (arranqueMinutos ?? 3) * MINUTO, reloj);
    if (!arranque.ok) {
      const contesto = `contestó ${[...new Set(arranque.estados)].join(" / ")} durante ${duracion(arranque.ms)} (${arranque.intentos} intento${arranque.intentos === 1 ? "" : "s"})`;
      // Última pregunta a /api/version antes de deshacer: si sigue diciendo el commit nuevo (o uno que lo incluye), la
      // app sigue sirviendo y no se deshace; queda el aviso en el registro.
      const ahoraDice = await leerVersion(urlVersion, campoVersion);
      if (ahoraDice !== null && (await versionIncluye(repo, ahoraDice, commit))) {
        contexto.registro?.aviso?.(`${urlArranque} ${contesto}, pero ${urlVersion} sigue diciendo ${ahoraDice.slice(0, 10)}: no se deshace`);
        return { version: ahoraDice, texto: `versión ${ahoraDice.slice(0, 10)}: ok (${urlArranque} ${contesto}; no se deshace)` };
      }
      return noArranco(`La versión nueva arrancó pero ${urlArranque} ${contesto}, y ${urlVersion} ya no dice ${commit.slice(0, 10)} (dice "${ahoraDice ?? "nada"}").`);
    }
  }
  return { version: ultima, texto: `versión ${ultima.slice(0, 10)}: ok` };
}

/* ─────────────────────────── vigilancia de 30 minutos (zonas que suben solas, 24-oct-2026) ── */

// Una sola vigilancia a la vez: mientras se vigila una tarjeta no sube otra, para que si hay que deshacer algo no se
// mezcle con otro cambio. Es una promesa compartida por todo el proceso del Coordinador.
let vigilandoAhora = null;

/** ¿Hay una subida en su vigilancia de 30 min ahora? (revisar de nuevo no arranca mientras tanto). */
export const hayVigilanciaEnCurso = () => Boolean(vigilandoAhora);

/** Espera a que termine la vigilancia en curso (si hay). El tiempo esperado se le devuelve al reloj de la etapa. */
async function esperarFinDeLaVigilancia(contexto, reloj, registro) {
  while (vigilandoAhora) {
    const desde = Date.now();
    registro.info("otra tarjeta está en vigilancia de 30 min: espero para subir");
    await vigilandoAhora.catch(() => {});
    reloj.extender(Date.now() - desde);
    if (contexto.senal?.aborted) throw new ErrorDeEtapa("La tarjeta venció en el CRM mientras esperaba su turno para subir.");
  }
}

/** Toma el turno de la vigilancia (síncrono, justo después de esperar). Devuelve cómo soltarlo. */
function tomarLaVigilancia() {
  let soltar;
  vigilandoAhora = new Promise((resolver) => {
    soltar = () => {
      vigilandoAhora = null;
      resolver();
    };
  });
  return soltar;
}

const redondear = (numero) => Math.round(numero * 10) / 10;

/** Lee algo del servidor por ssh (solo lectura). -> { ok, salida } */
async function leerDelServidor(config, remoto, senal) {
  const resultado = await correr([...config.ssh.comando, config.ssh.destino, remoto], { timeoutMs: 60_000, senal, env: entornoSeguro() });
  return { ok: resultado.codigo === 0 && !resultado.vencido, salida: `${resultado.salida}\n${resultado.errores ?? ""}`.trim(), codigo: resultado.codigo ?? null, errores: resultado.errores ?? "" };
}

/** Los reinicios del contenedor y si corre ("true 0"), o null si no se pudo leer o no hay comando de estado. */
async function estadoDelContenedor(config, senal) {
  if (!config.ssh?.estado) return null;
  const lectura = await leerDelServidor(config, config.ssh.estado, senal);
  const calce = lectura.salida.match(/\b(true|false)\s+(\d+)\b/);
  return calce ? { corre: calce[1] === "true", reinicios: Number(calce[2]) } : null;
}

// 4-nov-2026: antes de subir se intenta leer los logs hasta 3 veces, separadas por 20 segundos, por si el contenedor del
// CRM se está reiniciando. La espera se puede acortar con TRABAJADOR_FOTO_ESPERA_MS (solo las pruebas lo usan).
const INTENTOS_DE_LA_FOTO = 3;
const esperaEntreIntentosDeLaFoto = () => {
  const ms = Number(process.env.TRABAJADOR_FOTO_ESPERA_MS);
  return Number.isFinite(ms) && ms >= 0 ? ms : 20_000;
};

/**
 * Docker no encontró el contenedor del CRM: el nombre quedó vacío (la búsqueda del contenedor no devolvió nada y
 * `docker logs` se queja de que le falta el argumento), no existe o no corre. Sin salida también cuenta así.
 */
const faltaElContenedor = (salida) =>
  !salida.trim() || /requires exactly 1 argument|No such container|is not running|container .* not found/i.test(salida);

/** Lo que había en los logs ANTES de subir: los errores que ya existían no cuentan como nuevos. */
async function fotoDelServidor(contexto) {
  const { config, registro } = contexto;
  let logs;
  for (let intento = 1; intento <= INTENTOS_DE_LA_FOTO; intento += 1) {
    if (contexto.senal?.aborted) throw new ErrorDeEtapa("La tarjeta venció en el CRM mientras se leían los logs del servidor antes de subir.");
    logs = await leerDelServidor(config, config.ssh.logs, contexto.senal);
    if (logs.ok) break;
    if (intento < INTENTOS_DE_LA_FOTO) {
      registro?.info?.(`no se pudieron leer los logs del servidor antes de subir (intento ${intento} de ${INTENTOS_DE_LA_FOTO}): se reintenta`);
      await dormir(esperaEntreIntentosDeLaFoto());
    }
  }
  if (!logs.ok) {
    // El comienzo «No se pudieron leer los logs del servidor (ssh)» no cambia: diagnostico.mjs lo reconoce como servidor caído.
    const causa = faltaElContenedor(logs.salida)
      ? " el contenedor del CRM no está corriendo en el servidor configurado (¿se movió o está apagado?); revisa ssh.destino/ssh.logs en la configuración del Coordinador."
      : "";
    throw new ErrorDeEtapa(`No se pudieron leer los logs del servidor (ssh) antes de subir (${INTENTOS_DE_LA_FOTO} intentos):${causa} Una tarjeta de zona que sube sola no sube sin poder vigilarla. No se subió nada.\nDetalle técnico: ${ultimasLineas(logs.salida, 8)}`);
  }
  return { errores: erroresDeLog(logs.salida), envios: enviosDeLog(logs.salida, undefined, minutosDeLaVentana(config.ssh.logs)), estado: await estadoDelContenedor(config, contexto.senal) };
}

/**
 * Vigila los logs del servidor `minutos` minutos después de subir. Devuelve { ok: true } si no pasó nada, o
 * { ok: false, motivo } con lo primero que se rompió: errores nuevos (más de `maxErroresNuevos`), el contenedor
 * caído o reiniciado, o no poder leer los logs varias veces seguidas.
 */
async function vigilarElServidor(contexto, repo, foto) {
  const { config, registro } = contexto;
  const { minutos, cadaSegundos, maxErroresNuevos, maxSubidaDeEnvios = 1.5, minEnviosParaComparar = 5 } = repo.vigilancia;
  // La hora en que arranca la vigilancia (la versión nueva ya corre): de acá se cuentan los minutos desde la subida.
  const inicio = Date.now();
  const fin = inicio + minutos * MINUTO;
  const nuevos = new Map();
  let fallosSeguidos = 0;
  registro.info(`vigilancia de ${minutos} min del servidor después de subir`);
  // 31-oct-2026: vigilar solo lee logs; suelta su puesto de aizen1 para que otra tarjeta trabaje mientras tanto.
  contexto.alSoltarPuesto?.("vigilando");
  for (;;) {
    if (contexto.senal?.aborted) throw new ErrorDeEtapa("La tarjeta venció en el CRM mientras se vigilaba el servidor.");
    const logs = await leerDelServidor(config, config.ssh.logs, contexto.senal);
    if (logs.ok) {
      fallosSeguidos = 0;
      const minutosDesdeSubir = (Date.now() - inicio) / MINUTO;
      const opciones = { minutosDesdeSubir, graciaServerActionMin: repo.vigilancia.graciaServerActionMinutos };
      for (const { huella, linea } of lineasDeErrorNuevasDeLog(logs.salida, foto.errores, opciones)) {
        if (!nuevos.has(huella)) nuevos.set(huella, { linea, minuto: Math.floor(minutosDesdeSubir) });
      }
      // Los envíos de mensajes por minuto, contra los de antes de subir: un bucle que repite mensajes o envíos que fallan.
      const envios = enviosDeLog(logs.salida, undefined, minutosDeLaVentana(config.ssh.logs), opciones);
      const antes = foto.envios ?? { enviados: 0, fallidos: 0 };
      if (envios.fallidos > antes.fallidos && envios.fallidos > 0) {
        return { ok: false, motivo: `suben los envíos de mensajes que fallan: ${redondear(antes.fallidos)} por minuto antes de subir y ${redondear(envios.fallidos)} ahora. Líneas: ${lineasDeEnvioFallidoDeLog(logs.salida, undefined, opciones).slice(0, 3).map((linea) => linea.trim().slice(0, 200)).join(" | ")}` };
      }
      if (envios.enviados > antes.enviados * maxSubidaDeEnvios && envios.enviados > minEnviosParaComparar) {
        return { ok: false, motivo: `suben mucho los envíos de mensajes: ${redondear(antes.enviados)} por minuto antes de subir y ${redondear(envios.enviados)} ahora (más de ${maxSubidaDeEnvios} veces)` };
      }
    } else {
      fallosSeguidos += 1;
    }
    const estado = await estadoDelContenedor(config, contexto.senal);
    if (estado && !estado.corre) return { ok: false, motivo: "el contenedor del CRM se cayó después de subir" };
    if (estado && foto.estado && estado.reinicios > foto.estado.reinicios) {
      return { ok: false, motivo: `el contenedor del CRM se reinició después de subir (${estado.reinicios - foto.estado.reinicios} vez/veces)` };
    }
    if (nuevos.size >= maxErroresNuevos) {
      return { ok: false, motivo: `${nuevos.size} línea(s) de falla nueva(s) en los logs: ${[...nuevos.values()].slice(0, 5).map(({ linea, minuto }) => `[minuto ${minuto}] ${linea.slice(0, 200)}`).join(" | ")}` };
    }
    if (fallosSeguidos >= 5) return { ok: false, motivo: "no se pudieron leer los logs del servidor 5 veces seguidas (no se puede vigilar)" };
    const falta = fin - Date.now();
    if (falta <= 0) return { ok: true };
    await dormir(Math.min(cadaSegundos * 1000, falta));
  }
}

/**
 * SUBIENDO -> sube a main. Llega acá sola (construir pasó todo, subirSolo y sin zona protegida) o con
 * el sí final del dueño (las de zona protegida y las que ya estaban POR_REVISAR).
 */
export async function subir(contexto, tarjeta) {
  const { config, registro } = contexto;
  // 31-oct-2026: subir casi todo el tiempo espera (el deploy, las pruebas, la vigilancia): suelta su puesto desde que empieza.
  // Lo pesado que le quede (compilar) hace fila en la cola de pasos pesados y respeta el límite de CPU.
  contexto.alSoltarPuesto?.("subiendo");
  const repo = configDelRepo(contexto, tarjeta);
  const reloj = relojDeEtapa(config.tiempos.subirMinutos, "subir", { topeMinutos: TOPE_DEL_CRM.subir });
  const rama = tarjeta.resultado?.rama;
  if (!esRamaDelTrabajador(rama)) throw new ErrorDeEtapa(`La tarjeta no tiene una rama del Coordinador para subir (rama: ${rama ?? "ninguna"}).`);
  if (tarjeta.resultado?.paso !== true) throw new ErrorDeEtapa("El resultado no dice que todo pasó: no se sube.");
  const base = `${repo.remoto}/${repo.ramaBase}`;
  const carpeta = carpetaDe(contexto, tarjeta, "subir");
  const ramaLocal = `subida/${idCorto(tarjeta.id)}`;
  // Zonas que suben solas (bot de ventas, Meta Ads, libro V3): después de subir se vigilan los logs 30 minutos y, si algo
  // se rompe, se deshace con un commit nuevo. Mientras se vigila, no sube otra tarjeta.
  // 23-nov-2026: en Features también se vigilan las zonas que el cambio tocó (resultado.zonaProtegida), no solo las aprobadas.
  const zonasDeLaSubida = [...new Set([...(tarjeta.zonasAprobadas ?? []), ...(repo.featuresAuto ? tarjeta.resultado?.zonaProtegida ?? [] : [])])];
  const zonasAVigilar = zonasDeLaSubida.filter((zona) => (repo.zonasQueSubenSolas ?? []).includes(zona));
  await git(repo.ruta, ["fetch", repo.remoto]);
  await esperarFinDeLaVigilancia(contexto, reloj, registro);
  // Sin ningún await entre esperar y tomar el turno: no se cuela otra tarjeta.
  const soltarVigilancia = zonasAVigilar.length ? tomarLaVigilancia() : null;
  try {
    if (zonasAVigilar.length && !config.ssh?.logs) {
      throw new ErrorDeEtapa(`La tarjeta tiene zona que sube sola (${zonasAVigilar.join(", ")}) pero falta ssh.logs en la configuración del Coordinador: sin vigilancia no se sube.`);
    }
    const foto = zonasAVigilar.length ? await fotoDelServidor(contexto) : null;
    await crearWorktree(repo, carpeta, `${repo.remoto}/${rama}`, ramaLocal);
    const cabeza = (await git(carpeta, ["rev-parse", "HEAD"])).salida.trim();
    // Construida en la nube con build y pruebas OK (nube.confiarEnResultado): aizen1 no compila ni prueba nada al subir.
    // Solo el ensayo de la migración (BEGIN…ROLLBACK) si main cambió, y subir. Si el rebase cambió algo además de .md
    // respecto del commit que verificó la nube, no se sube: se manda a verificar otra vez a la nube.
    // 9-dic-2026: si al construir se verificó en aizen1 (la nube dejó tests=FALLO), aquí también se verifica en aizen1.
    let confiarEnLaNube = tarjeta.resultado?.construidoEn === "nube" && tarjeta.resultado?.verificadoEn !== "aizen1" && config.nube?.confiarEnResultado !== false && Boolean(tarjeta.resultado?.commit);
    let antes;
    let pruebas;
    let commit;
    // 1-nov-2026 (subida que se puede repetir sin daño): si todo lo de la rama ya está en main (un intento anterior lo subió
    // y se cayó esperando el despliegue, o la sesión lo juntó), no se empuja nada: se espera el despliegue del commit de
    // main que lo contiene, como siempre. Así un reintento no deshace en vacío ni vuelve a compilar lo que ya está arriba.
    let yaEnMain = await ramaYaEnMain(carpeta, base, { baseDeLaTarjeta: tarjeta.resultado?.base });
    // 24-nov-2026 (parte 3): lo de la rama está en main pero DESHECHO (main tiene después un revert de ese commit): no vale como
    // subido. La carpeta se pone sobre main, se deshace el revert y sigue lo de siempre (verificar, pruebas y push) en aizen1.
    const revertido = yaEnMain ? await revertQueLoDeshace(carpeta, base, yaEnMain.commit) : null;
    if (revertido) {
      registro.info(`lo de la rama ${rama} está en ${repo.ramaBase} (${yaEnMain.commit.slice(0, 10)}) pero se deshizo (revert ${revertido.slice(0, 10)}): no vale como subido; se deshace el revert sobre ${repo.ramaBase}`);
      await git(carpeta, ["reset", "--hard", base]);
      const deshecho = await git(carpeta, ["revert", "--no-edit", revertido], { identidad: config.git, permitirFallo: true });
      if (deshecho.codigo !== 0) {
        await git(carpeta, ["revert", "--abort"], { permitirFallo: true });
        throw new ErrorDeEtapa(
          `Choca con lo nuevo de ${repo.ramaBase}: no se pudo deshacer el revert ${revertido.slice(0, 10)} de la subida anterior (${ultimasLineas(`${deshecho.errores}\n${deshecho.salida}`, 5)}). No se subió nada; hay que construir de nuevo desde ${repo.ramaBase}.`,
          { categoria: "choca_con_main" },
        );
      }
      yaEnMain = null;
      // Lo que se sube ya no es lo que verificó la nube: se verifica y se prueba otra vez en aizen1.
      confiarEnLaNube = false;
    }
    if (yaEnMain) {
      ({ commit, antes } = yaEnMain);
      pruebas = [`✔ lo de la rama ya estaba en ${repo.ramaBase} (commit ${commit.slice(0, 10)}): no se vuelve a subir; se espera su despliegue`];
      registro.info(`la rama ${rama} ya estaba en ${repo.ramaBase} (${commit.slice(0, 10)}): no se empuja, se espera el despliegue`);
    }
    // 25-oct-2026: rebase (con los .md y demás "sin choque" juntados solos, git.mjs: rebaseSobre), verificar y push. Si
    // main cambió MIENTRAS se verificaba (push rechazado), se reintenta UNA vez sola: fetch, rebase y verificar de nuevo.
    // El arreglo automático del arranque se hace UNA sola vez por subida, aunque el push rechazado repita la vuelta.
    let arregloDelArranqueHecho = false;
    for (let vuelta = 1; !yaEnMain; vuelta += 1) {
      antes = (await git(carpeta, ["rev-parse", base])).salida.trim();
      // Si main sigue donde estaba al construir y la rama es la que se probó, ya está todo verificado.
      const mainIgual = vuelta === 1 && Boolean(tarjeta.resultado?.base) && tarjeta.resultado.base === antes && tarjeta.resultado?.commit === cabeza;
      // El ensayo de las migraciones nuevas del commit (10-dic-2026: se repite después del arreglo automático del arranque).
      const ensayarLoQueSube = async () => {
        const cambios = await archivosCambiados(carpeta, base);
        const migraciones = migracionesNuevas(cambios, repo.carpetaMigraciones);
        try {
          const ensayar = () =>
            ensayarMigraciones({
              migraciones,
              // Confiando en la nube no hay node_modules: queda el ensayo de producción dentro de BEGIN…ROLLBACK.
              repo: confiarEnLaNube ? { ...repo, ensayoPglite: null } : repo,
              ssh: config.ssh,
              cwd: carpeta,
              env: entornoSeguro(),
              senal: contexto.senal,
              timeoutMs: Math.min(reloj.resta(), config.tiempos.comandoMinutos * MINUTO),
            });
          return migraciones.length ? await conTurno(contexto, reloj, PRIORIDAD.subir, "ensayar la migración", ensayar) : await ensayar();
        } catch (error) {
          if (error instanceof ErrorDeEtapa && ["coordinador_cortado", "pc_sobrecargado"].includes(error.categoria)) throw error;
          throw new ErrorDeEtapa(`${MOTIVO_ENSAYO}\nDetalle técnico: ${error.message}`, { categoria: "migracion" });
        }
      };
      // Lo de siempre antes de subir: instalar, verificar y pruebas (las fallas que main ya traía no frenan).
      const verificarLaSubida = async () => {
        if (repo.instalar) await paso(contexto, repo.instalar, { cwd: carpeta, reloj, que: "instalar dependencias", motivo: "No se pudieron instalar las dependencias", prioridad: PRIORIDAD.subir });
        const viejas = { sha: antes, viejos: [] };
        const lineas = await verificar(contexto, repo, carpeta, reloj, PRIORIDAD.subir, viejas);
        // main ya traía esas fallas: la subida sigue y el resumen lo dice (la tarjeta de limpieza ya se creó al construir).
        if (viejas.viejos.length) registro.info(`al subir: ${viejas.viejos.length} falla(s) vieja(s) de ${repo.ramaBase}; no son de esta tarea`);
        return lineas;
      };
      // 31-oct-2026: si choca, el rebase queda a medias y una sesión corta de Claude junta solo los archivos en conflicto
      // (resolver-choque.mjs). Lo de la nube no se compila en aizen1: su choque vuelve a verificarse en la nube, como hoy.
      const rebase = await rebaseSobre(carpeta, base, { ...opcionesDeRebase(config, repo), dejarAbierto: !confiarEnLaNube });
      let resuelto = null;
      if (!rebase.ok) {
        const enConflicto = `conflicto en el rebase de ${rama}${rebase.conflicto.length ? `: ${rebase.conflicto.join(", ")}` : ""}`;
        if (confiarEnLaNube && rebase.conflicto.length) {
          throw errorDeVerificarEnNube(`Choca con lo nuevo de ${repo.ramaBase} (${enConflicto}) y la nube no verificó lo juntado`, rebase.conflicto, tarjeta.resultado?.linkSesion);
        }
        const salida = rebase.abierto ? await resolverElChoque(contexto, tarjeta, repo, carpeta, rebase.conflicto, { reloj, verificar: verificarLaSubida }) : null;
        if (salida?.resultado === "logica") {
          throw new ErrorDeEtapa(
            `Choque de lógica con lo nuevo de ${repo.ramaBase}: ${salida.motivo}\nArchivos en conflicto: ${salida.archivos.join(", ")}. No se subió nada.`,
            { categoria: "choque_de_logica" },
          );
        }
        if (salida?.resultado !== "resuelto") {
          throw new ErrorDeEtapa(
            `Choca con lo nuevo de ${repo.ramaBase}: alguien cambió los mismos archivos mientras se construía (${enConflicto}).${salida ? ` No se pudo juntar solo: ${salida.motivo}.` : ""} No se subió nada; hay que reintentar (construir de nuevo).`,
            { categoria: "choca_con_main" },
          );
        }
        resuelto = salida;
        registro.info(`choque con ${repo.ramaBase} resuelto solo (${salida.archivos.join(", ")}): build y pruebas OK`);
      }
      if (confiarEnLaNube) {
        const chocan = await archivosQueChocanConMain(carpeta, tarjeta.resultado.commit, base);
        if (chocan.length) {
          throw errorDeVerificarEnNube(`Al hacer rebase, ${repo.ramaBase} cambió archivos que la tarea también cambia y la nube no verificó juntos`, chocan, tarjeta.resultado?.linkSesion);
        }
      }
      if (mainIgual) {
        pruebas = [`✔ ${repo.ramaBase} no cambió desde que se construyó: no se vuelve a compilar`];
      } else {
        if (confiarEnLaNube) {
          pruebas = [`✔ la nube verificó build y pruebas (commit ${tarjeta.resultado.commit.slice(0, 10)}); ${repo.ramaBase} no cambió los archivos de la tarea (salvo .md): aizen1 no compila ni prueba (el CI de ${repo.ramaBase} cubre el resto)`];
        } else if (resuelto) {
          pruebas = [lineaDelChoqueResuelto(repo, resuelto), ...resuelto.pruebas];
        } else {
          pruebas = await verificarLaSubida();
        }
        contexto.fase?.("subiendo");
        const migracion = await ensayarLoQueSube();
        if (migracion) pruebas.push(`✔ ensayo de la migración: ${migracion}`);
      }
      if (vuelta > 1) pruebas.unshift(`✔ ${repo.ramaBase} cambió mientras se verificaba: rebase y verificación otra vez (reintento automático)`);

      reloj.resta();
      commit = (await git(carpeta, ["rev-parse", "HEAD"])).salida.trim();
      // 10-dic-2026: la prueba de arranque. Después del ensayo de la migración y ANTES del push: si la imagen de este commit
      // no arranca en un contenedor de prueba, no se sube nada. Apagada con repo.pruebaDeArranque.activo = false.
      if (repo.pruebaDeArranque?.activo) {
        const probarElArranque = () =>
          pruebaDeArranque({
            repo,
            commit,
            carpeta,
            ssh: config.ssh ? { ...config.ssh, env: entornoSeguro() } : null,
            // La limpieza (sinSenal) corre aunque la tarjeta se haya cancelado: no puede dejar contenedores con variables de producción.
            ejecutar: (comando, { sinSenal, ...opciones } = {}) => correr(comando, { ...opciones, ...(sinSenal ? {} : { senal: contexto.senal }) }),
          });
        let arranque = await probarElArranque();
        if (contexto.senal?.aborted) throw new ErrorDeEtapa("Se canceló la prueba de arranque: la tarjeta venció en el CRM.", { categoria: "coordinador_cortado" });
        if (!arranque.ok) {
          // 10-dic-2026: la 1.ª falla se intenta arreglar UNA vez por el camino de «reparar» (una sesión corta de Claude con el log y la causa),
          // se repite el ensayo de la migración y la prueba. Si falla otra vez: ERROR con el log y UN aviso «arranque» al dueño.
          const primera = describirLaFallaDeArranque(arranque);
          registro.info(`la prueba de arranque falló (${arranque.segundos} s): ${arranque.motivo ?? "no respondió"}; causa: ${primera.causa.clase}; se intenta un arreglo automático`);
          let arreglo = { resumen: "ya se había intentado un arreglo antes en esta subida" };
          if (!arregloDelArranqueHecho) {
            arregloDelArranqueHecho = true;
            arreglo = await repararElArranque(contexto, tarjeta, repo, carpeta, { causa: primera.causa, lineas: primera.lineas, reloj });
            if (arreglo.commit) commit = arreglo.commit;
            registro.info(`arreglo automático del arranque: ${arreglo.resumen}`);
          }
          const migracion = await ensayarLoQueSube();
          if (migracion) pruebas.push(`✔ ensayo de la migración (después del arreglo): ${migracion}`);
          arranque = await probarElArranque();
          if (contexto.senal?.aborted) throw new ErrorDeEtapa("Se canceló la prueba de arranque: la tarjeta venció en el CRM.", { categoria: "coordinador_cortado" });
          if (!arranque.ok) {
            const segunda = describirLaFallaDeArranque(arranque);
            registro.info(`la prueba de arranque falló otra vez (${arranque.segundos} s): ${arranque.motivo ?? "no respondió"}; causa: ${segunda.causa.clase}`);
            await avisarQueNoArranco(contexto, tarjeta, segunda.causa);
            throw new ErrorDeEtapa(
              `La prueba de arranque falló.\nÚltimas líneas del log de la prueba de arranque:\n${segunda.lineas}\nCausa (en sencillo): ${segunda.causa.sencilla}\nSe intentó un arreglo automático (${arreglo.resumen}) y volvió a fallar: no se subió nada.`,
              { categoria: "otra" },
            );
          }
          pruebas.push(`✔ prueba de arranque: respondió en ${arranque.segundos} s (después de un arreglo automático)`);
        } else if (arranque.salto) {
          pruebas.push(`⚠ prueba de arranque saltada: ${arranque.motivo}`);
          registro.aviso?.(`prueba de arranque saltada: ${arranque.motivo}`);
        } else {
          pruebas.push(`✔ prueba de arranque: respondió en ${arranque.segundos} s`);
        }
      }
      try {
        await pushARamaBase(carpeta, repo.remoto, repo.ramaBase);
        break;
      } catch (error) {
        const rechazado = /rejected|fetch first|non-fast-forward|failed to push/i.test(String(error?.message ?? ""));
        if (rechazado && vuelta === 1) {
          registro.info(`${repo.ramaBase} cambió mientras se verificaba (push rechazado): rebase de nuevo y reintento una vez`);
          await git(repo.ruta, ["fetch", repo.remoto]);
          continue;
        }
        throw new ErrorDeEtapa(`No se pudo subir a ${repo.ramaBase} (¿cambió mientras tanto?). No se subió nada.\nDetalle técnico: ${error.message}`, { categoria: "choca_con_main" });
      }
    }
    if (!yaEnMain) registro.info(`subido a ${repo.ramaBase}: ${commit.slice(0, 10)} (${tarjeta.titulo})`);
    // 25-nov-2026: desde acá se cuentan los 15 min mínimos de esperarVersion (no desde que empezó la etapa).
    const subidoEn = Date.now();
    let version;
    try {
      const ci = await esperarCi(contexto, repo, commit, carpeta, reloj);
      const comprobada = await esperarVersion(contexto, repo, commit, reloj, { sinCi: !/: ok$/.test(ci), subidoEn });
      version = comprobada.version;
      registro.info(`${ci}; ${comprobada.texto}`);
    } catch (error) {
      // Se subió y no arrancó: se deshace lo subido para que producción vuelva a la versión anterior.
      throw await deshacerOAvisar(contexto, repo, carpeta, { antes, commit, motivo: error instanceof Error ? error.message : String(error), antesDeDeshacer: error?.antesDeDeshacer ?? null, ciFallo: error?.ciFallo ?? null, subidoEn });
    }
    let vigilancia = null;
    if (foto) {
      contexto.fase?.("vigilando");
      const visto = await vigilarElServidor(contexto, repo, foto);
      if (!visto.ok) {
        throw await deshacerOAvisar(contexto, repo, carpeta, { antes, commit, motivo: visto.motivo, vigilancia: true, subidoEn });
      }
      vigilancia = { zona: zonasAVigilar.join(", "), minutos: Math.round(repo.vigilancia.minutos), ok: true };
      registro.info(`vigilancia de ${repo.vigilancia.minutos} min OK (zona ${vigilancia.zona})`);
    }
    const web = webDeGithub(await urlDelRemoto(repo));
    return { commit, version: version ?? commit, pruebas, linkCommit: web ? `${web}/commit/${commit}` : null, ...(vigilancia ? { vigilancia } : {}) };
  } finally {
    soltarVigilancia?.();
    await quitarWorktree(repo, carpeta, ramaLocal);
  }
}

/* ─────────────────────────── cuando falla la prueba de arranque (10-dic-2026) ── */

/** Cuánto se le da a la sesión corta que arregla el arranque. */
const MINUTOS_PARA_ARREGLAR_EL_ARRANQUE = 15;

/** El log y la causa en sencillo de una prueba de arranque que falló. Con el log vacío dice el comando y qué devolvió (nunca queda vacío). */
function describirLaFallaDeArranque(arranque) {
  const lineas = arranque.lineasLog.length ? arranque.lineasLog.join("\n") : arranque.sinLog || `(el log de la prueba quedó vacío) ${arranque.motivo ?? ""}`.trim();
  const causa = causaDeLaSubidaFallida({ motivo: arranque.motivo ?? "", logs: arranque.lineasLog.length ? arranque.lineasLog.join("\n") : (arranque.sinLog ?? "") });
  return { lineas, causa };
}

/**
 * UN intento de arreglar solo un arranque que falló: la misma sesión corta de Claude de «reparar» (bloqueDeReparacion), con el
 * log y la causa. Si la causa es una migración, se le pide una migración NUEVA, aditiva y escrita a mano. Edita en el worktree
 * (sin Bash, sin subagentes) y el cambio queda en un commit nuevo. Se descarta lo que toque .env, una zona protegida o una
 * migración que ya existía. Un error de la sesión que no sea del entorno no frena: el arreglo queda sin hacer y se vuelve a probar.
 * -> { commit?: string, resumen }
 */
async function repararElArranque(contexto, tarjeta, repo, carpeta, { causa, lineas, reloj }) {
  const { config, registro } = contexto;
  const esMigracion = causa.sencilla === FRASES_DE_LA_CAUSA.migracion;
  const carpetaMigraciones = repo.carpetaMigraciones ?? "prisma/migrations";
  contexto.fase?.("construyendo", { lugar: "aizen1" });
  const prompt = [
    "Eres el REPARADOR DEL ARRANQUE. El cambio de esta tarjeta ya pasó build y pruebas, pero la imagen de producción NO arranca en la prueba de arranque (un contenedor desechable con las mismas variables y una base vacía). Corrígelo.",
    `Tarjeta: ${enUnaLinea(tarjeta.titulo, 200)}`,
    bloqueDeReparacion(
      { reparacion: { numero: 1, de: 1, causa: causa.sencilla, categoria: "arranque", error: lineas, queCambia: "solo lo que impide que la versión arranque, sin rehacer el resto del cambio" } },
      { patchAplicado: true },
    ),
    esMigracion
      ? `La causa es una MIGRACIÓN: NO edites ni borres ninguna migración que ya existe en ${carpetaMigraciones}. Agrega una migración NUEVA, aditiva, escrita a mano: una carpeta nueva con su migration.sql, con BEGIN/COMMIT y guardas IF NOT EXISTS. Nunca corras prisma migrate ni toques una base.`
      : "",
    causa.variable ? `La variable que falta es ${causa.variable}: si el código la exige, hazla opcional con un valor por defecto seguro; nunca escribas un valor secreto ni toques archivos .env.` : "",
    "Reglas: edita solo lo necesario, no corras comandos (no tienes terminal), no lances subagentes y no escribas claves. Termina con una frase de qué cambiaste.",
  ]
    .filter(Boolean)
    .join("\n\n");
  const argumentos = [
    "-p",
    "--model",
    modeloDelPaso(config, "reparar", tarjeta),
    "--permission-mode",
    "acceptEdits",
    "--output-format",
    "json",
    "--allowedTools",
    ...HERRAMIENTAS_DEL_RESOLVEDOR,
    "--disallowedTools",
    ...new Set([...config.herramientasProhibidas, "Bash", "WebFetch", "WebSearch", ...HERRAMIENTAS_DE_SUBAGENTES]),
  ];
  try {
    await claude(contexto, argumentos, prompt, {
      cwd: carpeta,
      timeoutMs: Math.min(MINUTOS_PARA_ARREGLAR_EL_ARRANQUE * MINUTO, reloj.resta()),
      que: "arreglar el arranque",
      consumo: { tarjetaId: tarjeta.id, paso: "reparar", intento: tarjeta.intentos ?? 1 },
    });
  } catch (error) {
    // La pausa por uso, la sesión vencida o la tarjeta cancelada se manejan como en cualquier etapa.
    if (error instanceof ErrorDeEtapa && esFallaDelEntorno(error)) throw error;
    return { resumen: `la sesión de Claude no pudo arreglarlo (${enUnaLinea(String(error?.message ?? error), 120)})` };
  }
  const estado = (await git(carpeta, ["status", "--porcelain", "-uall"])).salida.split(/\r?\n/).filter(Boolean);
  if (!estado.length) return { resumen: "Claude no cambió nada" };
  const descartar = async (motivo) => {
    await git(carpeta, ["reset", "--hard", "HEAD"]);
    await git(carpeta, ["clean", "-fd"]);
    return { resumen: `se descartó lo que escribió Claude (${motivo})` };
  };
  const archivos = estado.map((linea) => linea.slice(3).replace(/^"|"$/g, "").trim());
  if (archivos.some((archivo) => /(^|\/)\.env(\.|$)/.test(archivo) && !/\.(example|sample|template)$/.test(archivo))) return descartar("tocó un archivo .env");
  const protegidas = Object.keys(zonasTocadas(archivos, repo.zonasProtegidas ?? {}));
  if (protegidas.length) return descartar(`tocó una zona protegida: ${protegidas.join(", ")}`);
  const prefijo = `${carpetaMigraciones.replace(/\/+$/, "")}/`;
  // Solo migraciones NUEVAS: una que ya existía (modificada ' M', borrada ' D') no se toca nunca.
  if (estado.some((linea) => !linea.startsWith("??") && linea.slice(3).startsWith(prefijo))) return descartar("cambió una migración que ya existía");
  await git(carpeta, ["add", "-A"]);
  await git(carpeta, ["commit", "-m", `arreglo del arranque: ${enUnaLinea(tarjeta.titulo, 80)}`], { identidad: config.git });
  const nuevo = (await git(carpeta, ["rev-parse", "HEAD"])).salida.trim();
  registro.info(`arreglo del arranque en un commit nuevo (${nuevo.slice(0, 10)}): ${archivos.slice(0, 5).join(", ")}`);
  return { commit: nuevo, resumen: `commit ${nuevo.slice(0, 10)} (${archivos.length} archivo(s))` };
}

/**
 * UN aviso «arranque» al WhatsApp del dueño (por la línea Admin; el CRM respeta las horas de silencio y deja un candado por tarjeta):
 * 3 líneas o menos, en sencillo. Si el aviso no sale, la tarjeta igual queda en ERROR: nunca lanza.
 */
async function avisarQueNoArranco(contexto, tarjeta, causa) {
  const texto = recortarAviso(
    [`La tarjeta "${enUnaLinea(tarjeta.titulo, 100)}" no se subió: la versión nueva no arranca.`, "Falló la prueba de arranque dos veces, con un arreglo automático entre las dos.", `Causa: ${enUnaLinea(causa.sencilla, 200)}`].join("\n"),
  );
  try {
    if (typeof contexto.crm?.aviso !== "function") return;
    await contexto.crm.aviso(texto, "arranque", tarjeta.id);
  } catch (error) {
    contexto.registro?.aviso?.(`no salió el aviso de que la versión nueva no arranca (${error?.status ?? "sin respuesta"}): ${String(error?.message ?? error).split("\n")[0]}`);
  }
}

/* ─────────────────────────── el choque con main al subir (31-oct-2026, resolver-choque.mjs) ── */

/** Las opciones de rebaseSobre / seguirRebase del repo (los .md y demás "sin choque" se juntan solos). */
const opcionesDeRebase = (config, repo) => ({ identidad: config.git, carpetaTrabajo: config.carpetaTrabajo, sinChoque: repo.sinChoque, nombre: repo.clave });

/** La sesión corta que resuelve el choque: edita archivos (acceptEdits), sin Bash (no corre git ni comandos) ni subagentes. */
const HERRAMIENTAS_DEL_RESOLVEDOR = ["Read", "Edit", "Write", "Grep", "Glob"];

/**
 * Resolver el choque del rebase a medias en `carpeta` con una sesión corta de Claude (máximo MINUTOS_PARA_RESOLVER).
 * Devuelve lo de resolverChoque: { resultado: "resuelto" | "logica" | "no_se_pudo", motivo?, archivos, pruebas? }.
 */
async function resolverElChoque(contexto, tarjeta, repo, carpeta, conflicto, { reloj, verificar: verificarLoJuntado, esFallaDelEntorno: delEntorno }) {
  const { config, registro } = contexto;
  // Panel "Coordinador en vivo": Claude vuelve a escribir (solo los archivos en conflicto).
  contexto.fase?.("construyendo", { lugar: "aizen1" });
  registro.info(`choca con ${repo.ramaBase} (${conflicto.join(", ")}): una sesión corta de Claude junta solo esos archivos`);
  const modelo = modeloDelPaso(config, "construir", tarjeta);
  const argumentos = [
    "-p",
    "--model",
    modelo,
    "--permission-mode",
    "acceptEdits",
    "--output-format",
    "json",
    "--allowedTools",
    ...HERRAMIENTAS_DEL_RESOLVEDOR,
    "--disallowedTools",
    ...new Set([...config.herramientasProhibidas, "Bash", "WebFetch", "WebSearch", ...HERRAMIENTAS_DE_SUBAGENTES]),
  ];
  return resolverChoque({
    cwd: carpeta,
    tarjeta,
    ramaBase: repo.ramaBase,
    conflicto,
    carpetaMigraciones: repo.carpetaMigraciones,
    opcionesDeRebase: opcionesDeRebase(config, repo),
    correrClaude: (prompt, { cwd, timeoutMs }) => claude(contexto, argumentos, prompt, { cwd, timeoutMs, que: "resolver el choque con main", consumo: { tarjetaId: tarjeta.id, paso: "choque", intento: tarjeta.intentos ?? 1 } }),
    verificar: verificarLoJuntado,
    timeoutMs: Math.min(MINUTOS_PARA_RESOLVER * MINUTO, reloj.resta()),
    ...(delEntorno ? { esFallaDelEntorno: delEntorno } : {}),
    registro,
  });
}

/** La línea de las pruebas que dice que el choque se resolvió solo. */
const lineaDelChoqueResuelto = (repo, resuelto) =>
  `✔ choque con ${repo.ramaBase} resuelto solo por Claude (${resuelto.archivos.join(", ")}): sin marcas de conflicto, solo cambiaron esos archivos, build y pruebas otra vez`;

/* ─────────────────────────── revisar de nuevo lo que quedó en Por revisar (30-oct-2026) ── */

// Las tarjetas de CHATS y del bot de ventas que se construyeron antes de la regla nueva quedaron en POR_REVISAR esperando un sí
// del dueño que ya no hace falta. El Coordinador las revisa de nuevo él mismo, sin creerle a lo que escribió quien las construyó:
// rebase sobre main, build y pruebas otra vez, y la revisión mecánica de envíos nuevos a clientes con el diff real. Si pasa, el
// CRM la pasa a SUBIENDO y subir() la lleva a producción con la vigilancia de 30 min y la reversión automática de siempre.

/** Las zonas que se pueden revisar de nuevo: las que nunca esperan el sí final del dueño. */
const ZONAS_QUE_SE_REVISAN_DE_NUEVO = ["CHATS", "BOT_VENTAS"];

/** La frase que deja el Coordinador en las pruebas cuando la revisión mecánica no encontró envíos nuevos. */
export const CONFIRMACION_REVISION_DE_NUEVO = `${CONFIRMACION_CHATS} (revisión del Coordinador)`;

/** ¿Se puede revisar de nuevo? Pasó la construcción, su rama es del Coordinador (tablero/...) y sus zonas son solo CHATS y/o BOT_VENTAS. */
export function sePuedeRevisarDeNuevo(tarjeta) {
  const zonas = tarjeta?.zonaProtegida ?? [];
  return (
    tarjeta?.paso === true &&
    esRamaDelTrabajador(tarjeta.rama) &&
    zonas.length > 0 &&
    zonas.every((zona) => ZONAS_QUE_SE_REVISAN_DE_NUEVO.includes(zona))
  );
}

const PALABRAS_DE_RED = /ENOTFOUND|EAI_AGAIN|ECONNRESET|ETIMEDOUT|socket hang up|network|Could not resolve host|unable to access/i;

/**
 * ¿La falla es del PC, de la red o del Coordinador (y no de la tarjeta)? Esas no la pasan a ERROR: sigue en Por revisar y se
 * reintenta en la vuelta siguiente. `deRed`: el paso que falló depende de la red (instalar), así que una palabra de red cuenta.
 */
function esFallaDelEntorno(error, { deRed = false } = {}) {
  if (error instanceof ErrorDeGit) return true;
  if (error?.esperaDeCola || error?.limiteDeUso || error?.sinSesion) return true;
  if (["pc_sobrecargado", "coordinador_cortado", "carpeta_trabada", "tiempo_agotado"].includes(error?.categoria)) return true;
  return deRed && PALABRAS_DE_RED.test(String(error?.message ?? error));
}

/** El motivo de una verificación que falló, en una línea con las líneas que fallaron (o lo último que dijo). */
function motivoDeVerificacionFallida(error) {
  const texto = String(error?.message ?? error);
  const titular = enUnaLinea(texto.split("\n")[0].replace(/\s*No se subió nada\.?$/, ""), 160);
  const fallas = lineasQueFallaron(error?.salida ?? texto, { contexto: 0, maximo: 6 }) || ultimasLineas(error?.salida ?? texto, 3);
  return enUnaLinea(`no pasa build o pruebas: ${titular}${fallas ? ` — ${fallas.replace(/\n/g, " | ")}` : ""}`, 500);
}

/**
 * POR_REVISAR -> SUBIENDO o ERROR. `contexto.crm` es el cliente del CRM (crm.mjs). Devuelve { accion: "subir", commit, base } o
 * { accion: "error", motivo }. Lanza solo si la falla es del PC, de la red o del Coordinador (la tarjeta queda como estaba).
 * Pasos: fetch; worktree de la rama; rebase sobre main (rebaseSobre, el mismo de subir); vacía o solo .md = obsoleta; npm ci,
 * build y pruebas (verificar); envíos nuevos en los archivos de CHATS y BOT_VENTAS; push de la rama (solo la tablero/..., con
 * --force porque el rebase la reescribe; a main nunca) y /revisar_de_nuevo con subeSolo, las pruebas, el commit y la base.
 */
export async function revisarDeNuevo(contexto, tarjeta) {
  const { config, registro, crm } = contexto;
  if (!sePuedeRevisarDeNuevo(tarjeta)) {
    throw new ErrorDeEtapa(`"${tarjeta?.titulo}" no se puede revisar de nuevo: no pasó la construcción, su rama no es del Coordinador o tiene zonas fuera de CHATS y BOT_VENTAS.`);
  }
  const repo = configDelRepo(contexto, tarjeta);
  const reloj = relojDeEtapa(config.tiempos.subirMinutos, "revisar de nuevo", { topeMinutos: TOPE_DEL_CRM.subir });
  const base = `${repo.remoto}/${repo.ramaBase}`;
  const carpeta = carpetaDe(contexto, tarjeta, "revisar");
  const ramaLocal = `revisar/${idCorto(tarjeta.id)}`;
  const frenar = async (motivo) => {
    registro.info(`revisar de nuevo: "${tarjeta.titulo}" queda en ERROR: ${motivo}`);
    await crm.revisarDeNuevo(tarjeta.id, { subeSolo: false, motivo });
    return { accion: "error", motivo };
  };
  await git(repo.ruta, ["fetch", repo.remoto]);
  // Sin red, ls-remote falla y lanza (se reintenta); solo una respuesta vacía dice que la rama ya no está.
  const enElRemoto = await git(repo.ruta, ["ls-remote", "--heads", repo.remoto, `refs/heads/${tarjeta.rama}`]);
  if (!enElRemoto.salida.trim()) return frenar(`la rama ${tarjeta.rama} ya no existe en GitHub: no hay qué subir`);
  try {
    await crearWorktree(repo, carpeta, `${repo.remoto}/${tarjeta.rama}`, ramaLocal);
    const antes = (await git(carpeta, ["rev-parse", base])).salida.trim();
    const instalar = async () => {
      if (repo.instalar) await paso(contexto, repo.instalar, { cwd: carpeta, reloj, que: "instalar dependencias", motivo: "No se pudieron instalar las dependencias", prioridad: PRIORIDAD.subir });
    };
    const verificarLaRevision = async () => {
      const viejas = { sha: antes, viejos: [] };
      const lineas = await verificar(contexto, repo, carpeta, reloj, PRIORIDAD.subir, viejas);
      if (viejas.viejos.length) registro.info(`revisar de nuevo: ${viejas.viejos.length} falla(s) vieja(s) de ${repo.ramaBase}; no son de esta tarea`);
      return lineas;
    };
    // 31-oct-2026: si choca, una sesión corta de Claude junta solo los archivos en conflicto (resolver-choque.mjs), igual que al subir.
    const rebase = await rebaseSobre(carpeta, base, { ...opcionesDeRebase(config, repo), dejarAbierto: true });
    let resuelto = null;
    if (!rebase.ok) {
      const enConflicto = rebase.conflicto.length ? rebase.conflicto.join(", ") : "conflicto en el rebase";
      const salida = rebase.abierto
        ? await resolverElChoque(contexto, tarjeta, repo, carpeta, rebase.conflicto, {
            reloj,
            verificar: async () => {
              await instalar();
              return verificarLaRevision();
            },
            esFallaDelEntorno: (error) => esFallaDelEntorno(error, { deRed: true }),
          })
        : null;
      if (salida?.resultado === "logica") return frenar(`choque de lógica con lo ya subido: ${salida.motivo} (${enConflicto})`);
      if (salida?.resultado !== "resuelto") return frenar(`choca con lo ya subido: ${enConflicto}${salida ? ` (no se pudo juntar solo: ${salida.motivo})` : ""}`);
      resuelto = salida;
    }
    const cambios = await archivosCambiados(carpeta, base);
    if (!cambios.some(({ archivo }) => !SOLO_TEXTO.test(archivo))) return frenar("obsoleta: lo que hacía ya está en main");

    let pruebas;
    if (resuelto) pruebas = [lineaDelChoqueResuelto(repo, resuelto), ...resuelto.pruebas];
    else {
      try {
        try {
          await instalar();
        } catch (error) {
          if (esFallaDelEntorno(error, { deRed: true })) throw error;
          return frenar(motivoDeVerificacionFallida(error));
        }
        pruebas = await verificarLaRevision();
      } catch (error) {
        if (esFallaDelEntorno(error)) throw error;
        return frenar(motivoDeVerificacionFallida(error));
      }
    }

    // La revisión mecánica, con el diff real después del rebase: solo lo que agregan los archivos de CHATS y BOT_VENTAS.
    const tocadas = zonasTocadas(cambios.map(({ archivo }) => archivo), repo.zonasProtegidas);
    const archivosDeLasZonas = [...new Set(ZONAS_QUE_SE_REVISAN_DE_NUEVO.flatMap((zona) => tocadas[zona] ?? []))];
    const envios = archivosDeLasZonas.length ? enviosNuevosDeMensajes(await diffDeArchivos(carpeta, base, archivosDeLasZonas)) : [];
    if (envios.length) return frenar(`agrega envío nuevo a clientes: ${enUnaLinea(envios[0].trim(), 200)}`);

    reloj.resta();
    const commit = (await git(carpeta, ["rev-parse", "HEAD"])).salida.trim();
    // Solo la rama tablero/... de la tarjeta (pushDeRama se niega con cualquier otra); a main la sube subir() sin --force.
    await pushDeRama(carpeta, repo.remoto, tarjeta.rama, { forzar: true });
    const lineas = [`✔ revisada de nuevo por el Coordinador: rebase sobre ${repo.ramaBase} (${antes.slice(0, 10)}), build y pruebas otra vez`, ...pruebas, CONFIRMACION_REVISION_DE_NUEVO];
    await crm.revisarDeNuevo(tarjeta.id, { subeSolo: true, pruebas: lineas, commit, base: antes });
    registro.info(`revisar de nuevo: "${tarjeta.titulo}" pasa a SUBIENDO (rama ${tarjeta.rama} en ${commit.slice(0, 10)})`);
    return { accion: "subir", commit, base: antes };
  } finally {
    await quitarWorktree(repo, carpeta, ramaLocal);
  }
}

/**
 * PARTIR (24-oct-2026): una sesión de SOLO LECTURA (worktree desde origin/main, modo plan / sandbox read-only)
 * divide la tarea en 2 a 4 partes pequeñas, en orden. Devuelve [{ titulo, detalle }]; el bucle llama /partir.
 */
export async function partirTarea(contexto, tarjeta, { causa = "", error = "", orden = null } = {}) {
  const repo = configDelRepo(contexto, tarjeta);
  const reloj = relojDeEtapa(Math.min(contexto.config.tiempos.planMinutos, 15), "dividir la tarea");
  const carpeta = carpetaDe(contexto, tarjeta, "partir");
  await git(repo.ruta, ["fetch", repo.remoto]);
  try {
    await crearWorktree(repo, carpeta, `${repo.remoto}/${repo.ramaBase}`, null);
    const motor = motorDelPaso(contexto, "planear");
    const modelo = motor === "claude" ? modeloDelPaso(contexto.config, "planear", { ...tarjeta, intentos: 2 }) : null;
    const texto = await correrMotor(contexto, motor, "planear", promptDePartir(tarjeta, repo, { causa, error, motor, orden }), {
      cwd: carpeta,
      timeoutMs: reloj.resta(),
      que: "dividir la tarea",
      tarjeta,
      modelo,
      pasoConsumo: "partir",
    });
    return partesDeLaRespuesta(texto);
  } finally {
    await quitarWorktree(repo, carpeta);
  }
}

/**
 * MEDIR con Claude (26-oct-2026): cuando los puntos de medir.mjs no deciden (tarjeta "dudosa"), una consulta corta y barata
 * (Haiku, de solo lectura, menos de 2 min) dice si la tarea cabe en UNA sesión de plan + construcción o hay que partirla.
 * Devuelve "grande" | "chica" | null (sin respuesta útil). Puede lanzar (el bucle lo ignora y la deja como chica).
 */
export async function medirConClaude(contexto, tarjeta) {
  const { config } = contexto;
  const carpeta = path.join(config.carpetaTrabajo, "medir", idCorto(tarjeta.id));
  fs.mkdirSync(carpeta, { recursive: true });
  const prompt = [
    "Eres el MEDIDOR del Coordinador del Tablero IA de Magilus. Decide si esta tarea cabe en UNA sola sesión de Claude Code (escribir el plan en menos de 19 minutos y construirlo en menos de 90) o si hay que partirla en tarjetas hijas más pequeñas. SOLO LEES el texto: no cambies nada ni corras comandos.",
    `Tarea: ${tarjeta.titulo}\n\nDetalle:\n${recortar(String(tarjeta.detalle ?? ""), 6000)}`,
    "Es GRANDE si toca muchos archivos (más de unos 15), mezcla una migración con una pantalla o un módulo nuevo, o junta varias cosas independientes. Contesta SOLO con una palabra: grande o chica.",
  ].join("\n\n");
  const modelo = modeloDelPaso(config, "leer");
  const argumentos = ["-p", "--model", modelo, "--permission-mode", "plan", "--output-format", "json", "--disallowedTools", "Edit", "Write", "Bash", "WebFetch", "Read", "Grep"];
  const texto = await claude(contexto, argumentos, prompt, { cwd: carpeta, timeoutMs: 2 * MINUTO, que: "medir el tamaño", consumo: { tarjetaId: tarjeta.id, paso: "medir", intento: tarjeta.intentos ?? 1 } });
  return tamanoDeLaRespuesta(texto);
}

/**
 * DIAGNÓSTICO de una causa desconocida (categoría "otra"): una sesión corta de Claude, SOLO LECTURA (herramientas
 * Read y Grep, sin editar ni correr nada), lee el log del intento y escribe la causa en UNA línea.
 * Devuelve el texto de la causa, o "" si no contestó nada útil. Puede lanzar (el bucle lo ignora).
 */
export async function diagnosticarConClaude(contexto, { rutaLog, error, tarjeta }) {
  const { config } = contexto;
  const cwd = path.dirname(rutaLog);
  const prompt = [
    "Eres el DIAGNOSTICADOR del Coordinador del Tablero IA de Magilus. Una etapa falló y no se reconoció la causa por reglas. SOLO LEES: no cambies nada ni corras comandos.",
    `El log completo del intento está en el archivo ${path.basename(rutaLog)} (en tu carpeta de trabajo: léelo con Read; busca con Grep). Lo último del error:`,
    recortar(String(error ?? ""), 2500),
    "Escribe la causa de la falla en UNA sola línea, en español sencillo, de máximo 200 caracteres: qué pasó de verdad (no repitas el comando). Contesta SOLO con esa línea.",
  ].join("\n\n");
  const modelo = modeloDelPaso(config, "leer");
  const argumentos = ["-p", "--model", modelo, "--permission-mode", "plan", "--output-format", "json", "--allowedTools", "Read", "Grep", "--disallowedTools", "Edit", "Write", "Bash", "WebFetch"];
  const texto = await claude(contexto, argumentos, prompt, { cwd, timeoutMs: (config.reparar?.diagnosticoMinutos ?? 3) * MINUTO, que: "diagnosticar", consumo: { tarjetaId: tarjeta?.id, paso: "diagnosticar", intento: tarjeta?.intentos ?? 1 } });
  return enUnaLinea(texto.split(/\r?\n/).find((linea) => linea.trim()) ?? "").replace(/^["'`]+|["'`]+$/g, "");
}

/** Revert del commit en main después de un despliegue fallido. Devuelve el ErrorDeEtapa para la tarjeta. */
/**
 * ¿Todo lo de la rama (HEAD de `carpeta`) ya está en `base` (remoto/main)? (1-nov-2026, subida que se puede repetir sin daño.)
 * Lo mira `git cherry` por el contenido de cada commit, así cuenta también lo que entró con rebase (otro sha). Devuelve null si
 * falta algo; si ya está, { commit, antes }: `commit` es el commit de main que lo contiene (el que se espera desplegado) y
 * `antes` el de main justo antes de la tarea (con él se deshace `antes..commit` si el despliegue falla), o null si no se puede
 * saber sin riesgo de deshacer trabajo ajeno (la rama trae merges o entró mezclada con otros commits).
 */
export async function ramaYaEnMain(carpeta, base, { baseDeLaTarjeta = null } = {}) {
  const lineasDe = (texto) => texto.split(/\r?\n/).map((linea) => linea.trim()).filter(Boolean);
  const cherry = lineasDe((await git(carpeta, ["cherry", base, "HEAD"])).salida);
  if (cherry.some((linea) => linea.startsWith("+"))) return null;
  const cabeza = (await git(carpeta, ["rev-parse", "HEAD"])).salida.trim();
  const esAncestro = async (viejo, nuevo) => (await git(carpeta, ["merge-base", "--is-ancestor", viejo, nuevo], { permitirFallo: true })).codigo === 0;
  const sinMerges = async (desde, hasta) => !lineasDe((await git(carpeta, ["rev-list", "--merges", `${desde}..${hasta}`])).salida).length;
  if (await esAncestro(cabeza, base)) {
    // Entró tal cual (fast-forward o merge): el commit es la punta de la rama. Se deshace desde la base con que se construyó,
    // solo si la tarea es una fila de commits propios encima de ella.
    const desde = typeof baseDeLaTarjeta === "string" && /^[0-9a-f]{7,40}$/i.test(baseDeLaTarjeta) ? baseDeLaTarjeta : null;
    const seguro = desde && desde !== cabeza && (await esAncestro(desde, cabeza)) && (await sinMerges(desde, cabeza));
    return { commit: cabeza, antes: seguro ? desde : null };
  }
  // Entró con rebase (otro sha): los commits de main con el mismo contenido que los de la rama, del más nuevo al más viejo.
  const iguales = lineasDe((await git(carpeta, ["rev-list", "--left-only", "--cherry-mark", "--no-merges", `${base}...HEAD`])).salida)
    .filter((linea) => linea.startsWith("="))
    .map((linea) => linea.slice(1).trim());
  // La rama no tiene commits propios con contenido (solo merges): no se da por subida, sigue el camino de siempre.
  if (!iguales.length) return null;
  const commit = iguales[0];
  const padre = await git(carpeta, ["rev-parse", `${iguales.at(-1)}^`], { permitirFallo: true });
  const antes = padre.codigo === 0 ? padre.salida.trim() : null;
  // Seguro solo si esos commits están juntos en main (nada ajeno en medio) y sin merges.
  const juntos = antes && Number((await git(carpeta, ["rev-list", "--count", `${antes}..${commit}`])).salida.trim()) === iguales.length;
  return { commit, antes: juntos && (await sinMerges(antes, commit)) ? antes : null };
}

/** ¿El mensaje del commit dice que deshace `sha`? ("This reverts commit <sha>" de git o "revert: deshacer <sha corto>" del Coordinador). */
function deshaceAlCommit(mensaje, sha) {
  const buscado = String(sha ?? "").toLowerCase();
  for (const encontrado of String(mensaje ?? "").matchAll(/This reverts commit ([0-9a-f]{7,40})|revert: deshacer ([0-9a-f]{7,40})/gi)) {
    if (buscado.startsWith((encontrado[1] ?? encontrado[2]).toLowerCase())) return true;
  }
  return false;
}

/**
 * ¿`commit` (ya en `base`) quedó deshecho por un revert posterior de main? (24-nov-2026, parte 3.) Sigue la cadena: el revert de
 * `commit`, el revert de ese revert, … Con un número impar de reverts el contenido NO está en main y devuelve el sha del último (el
 * que hay que deshacer para volver a subirlo); con cero o un número par, null (el contenido sí está en main). Solo lectura.
 */
export async function revertQueLoDeshace(carpeta, base, commit) {
  const salida = (await git(carpeta, ["log", "--reverse", "-n", "2000", "--format=%H%x1f%B%x1e", `${commit}..${base}`], { permitirFallo: true })).salida ?? "";
  let actual = commit;
  const cadena = [];
  for (const bloque of salida.split("\x1e")) {
    const [sha, mensaje = ""] = bloque.trim().split("\x1f");
    if (!/^[0-9a-f]{40}$/i.test(sha ?? "")) continue;
    if (deshaceAlCommit(mensaje, actual)) {
      cadena.push(sha);
      actual = sha;
    }
  }
  return cadena.length % 2 === 1 ? cadena.at(-1) : null;
}

/**
 * Deshacer lo subido; si no se sabe con seguridad desde dónde (ramaYaEnMain sin `antes`), no se revierte nada a ciegas: el
 * error lo dice para revisarlo a mano.
 */
async function deshacerOAvisar(contexto, repo, carpeta, { antes, commit, motivo, vigilancia = false, antesDeDeshacer = null, ciFallo = null, subidoEn = null }) {
  if (antes) return deshacerSubida(contexto, repo, carpeta, { antes, commit, motivo, vigilancia, antesDeDeshacer, ciFallo, subidoEn });
  contexto.registro.error(`URGENTE: ${commit.slice(0, 10)} ya estaba en ${repo.ramaBase}, falló y no se puede deshacer solo: ${motivo}`);
  return new ErrorDeEtapa(
    `URGENTE: no se pudo deshacer solo, revisar a mano. Lo de la tarea ya estaba en ${repo.ramaBase} (commit ${commit.slice(0, 10)}) junto con otros cambios o con merges, y ${vigilancia ? "la vigilancia vio una falla" : "el despliegue falló"}.\nDetalle técnico: ${motivo}`,
    { reversion: { commit, revert: null, ok: false } },
  );
}

async function deshacerSubida(contexto, repo, carpeta, { antes, commit, motivo, vigilancia = false, antesDeDeshacer = null, ciFallo = null, subidoEn = null }) {
  const { config, registro } = contexto;
  registro.error(`${vigilancia ? "la vigilancia de" : "el despliegue de"} ${commit.slice(0, 10)} ${vigilancia ? "vio una falla" : "falló"}; se deshace: ${motivo}`);
  try {
    const revert = await revertirEnRamaBase(carpeta, {
      remoto: repo.remoto,
      ramaBase: repo.ramaBase,
      antes,
      commit,
      carpetaMigraciones: repo.carpetaMigraciones,
      identidad: config.git,
      razon: vigilancia ? "la vigilancia de 30 min vio una falla" : ciFallo ? "falló el CI" : "el despliegue falló",
    });
    registro.info(`deshecho: revert ${revert.slice(0, 10)} de ${commit.slice(0, 10)} en ${repo.ramaBase}`);
    // Recién ahora (producción ya vuelve a la versión anterior) se leen los logs para decir la causa en sencillo. Nunca lanza.
    // 25-nov-2026: la versión se deshizo antes de que el servidor la bajara (el log de actualizar.sh no dice "listo" con el
    // commit, o fue antes del piso de 15 min): reversión "falsa", no es falla del código. En la vuelta siguiente se sube el
    // mismo commit (revertQueLoDeshace) y no suma al tope de subidas.
    // 9-dic-2026: si lo que falló fue el CI de GitHub (no el contenedor) no se lee el log de arranque: la causa es el paso del CI.
    const pasoCi = ciFallo?.paso ? ` (paso: ${ciFallo.paso})` : "";
    const causa = ciFallo
      ? { clase: "codigo", ci: true, sencilla: `Falló el CI de GitHub${pasoCi}: el cambio tiene un error en el programa y no se llegó a desplegar.`, lineas: [], ultimas: [] }
      : antesDeDeshacer?.falsa
      ? { clase: "falsa", sencilla: FRASES_DE_LA_CAUSA.falsa, lineas: (antesDeDeshacer.lineas ?? []).slice(-8).map((linea) => recortar(linea, 300)), ultimas: [] }
      : await causaDeLaSubida(contexto, repo, carpeta, { commit, motivo, vigilancia, subidoEn });
    if (causa.clase === "falsa") registro.info(`causa de la subida que se deshizo: falsa — ${causa.sencilla}`);
    // 29-nov-2026: lo que se adjunta a la tarjeta (conElLogDeLaSubida, 30 líneas) = 10 de actualizar.sh y 20 del arranque del
    // contenedor; si esa lectura falló, las que ya leyó causaDeLaSubida. Sin la revisión, queda lo de siempre.
    const ultimas = antesDeDeshacer
      ? [
          ...(antesDeDeshacer.lineas ?? []).slice(-LINEAS_DE_ACTUALIZAR_EN_ULTIMAS),
          ...(antesDeDeshacer.arranque?.ok ? antesDeDeshacer.arranque.lineas : (causa.ultimas ?? [])).slice(-(30 - LINEAS_DE_ACTUALIZAR_EN_ULTIMAS)),
        ].map((linea) => recortar(String(linea), 300))
      : Array.isArray(causa.ultimas)
        ? causa.ultimas
        : [];
    const sencilla = `Causa (en sencillo): ${causa.sencilla}`;
    // La 1ª línea de la vigilancia sigue empezando con "Revertida:" (causaExterna la busca así): la sencilla va después.
    return new ErrorDeEtapa(
      vigilancia
        ? `Revertida: ${motivo}\n${sencilla}\nSubió sola, la vigilancia de 30 min vio la falla y se deshizo; producción vuelve a la versión anterior.\nCommit deshecho: ${commit.slice(0, 10)} (revert ${revert.slice(0, 10)}).`
        : `Se subió, ${ciFallo ? `falló el CI${pasoCi}` : "no arrancó"} y se deshizo; producción vuelve a la versión anterior.\nCommit deshecho: ${commit.slice(0, 10)} (revert ${revert.slice(0, 10)}).\n${sencilla}\nDetalle técnico: ${motivo}`,
      { reversion: { ok: true, commit, revert, clase: causa.clase, ...(causa.ci ? { ci: true } : {}), sencilla: causa.sencilla, lineas: causa.lineas, ultimas }, ...(vigilancia ? { categoria: "otra" } : {}) },
    );
  } catch (error) {
    registro.error(`URGENTE: no se pudo deshacer ${commit}: ${error.message}`);
    return new ErrorDeEtapa(
      `URGENTE: no se pudo deshacer, revisar a mano. El commit ${commit} quedó en ${repo.ramaBase} y el despliegue falló.\nPor qué falló el despliegue: ${motivo}\nPor qué no se pudo deshacer: ${error.message}`,
      { reversion: { commit, revert: null, ok: false } },
    );
  }
}

/**
 * La causa de una subida que ya se deshizo (parte 1 de 3, 23-nov-2026): lee los logs y la clasifica con causaDeLaSubidaFallida.
 * Se llama SOLO después de que revertirEnRamaBase salió bien. Nunca lanza: si algo falla, la clase queda "desconocida".
 * -> { clase, sencilla, lineas }
 */
async function causaDeLaSubida(contexto, repo, carpeta, { commit, motivo, vigilancia, subidoEn = null }) {
  let logs = "";
  try {
    logs = await logsDeLaSubidaFallida(contexto, repo, carpeta, commit, subidoEn);
  } catch (error) {
    logs = "";
    try {
      contexto.registro?.aviso?.(`no se pudieron leer los logs de la subida que falló (queda la causa sin logs): ${String(error?.message ?? error).split("\n")[0]}`);
    } catch {
      // El registro tampoco puede frenar la reversión.
    }
  }
  try {
    const causa = causaDeLaSubidaFallida({ motivo, logs, vigilancia });
    contexto.registro?.info?.(`causa de la subida que falló: ${causa.clase} — ${causa.sencilla}`);
    return causa;
  } catch {
    return { clase: "desconocida", sencilla: FRASES_DE_LA_CAUSA.desconocida, lineas: [], ultimas: [] };
  }
}

/**
 * Los logs de la subida que falló: primero los del servidor (repo.logsArranque o, si no está, ssh.logs); si no se pueden
 * leer, el log de la corrida fallida de GitHub del commit (como esperarCi: subida.ciBuscar y ciDeRama.log, `gh run view
 * --log-failed`). "" si no hay ninguno. Solo lectura.
 */
async function logsDeLaSubidaFallida(contexto, repo, carpeta, commit, subidoEn = null) {
  const { config, registro } = contexto;
  // 10-dic-2026: `docker logs --since <hora ISO de la subida>` (si el comando ya traía --since, se reemplaza).
  const configurado = repo.logsArranque ?? config.ssh?.logs ?? null;
  const remoto = configurado && subidoEn !== null ? comandoDeLogsDesde(configurado, subidoEn) : configurado;
  // Si no hay ninguna línea, queda escrito qué comando se corrió y qué devolvió (nunca un error vacío ni «No quedó causa»).
  let sinLineas = "";
  if (remoto && config.ssh?.destino) {
    const leido = await leerDelServidor(config, remoto, contexto.senal);
    if (leido.ok && leido.salida.trim()) return leido.salida;
    sinLineas = textoDelLogVacio({ comando: remoto, codigo: leido.codigo, errores: leido.errores, salida: leido.ok ? "" : leido.salida });
    registro?.aviso?.("no se pudieron leer los logs del servidor después de deshacer: se busca el log de GitHub");
  }
  const { workflowDespliegue } = repo.subida ?? {};
  const buscar = buscarCorridaDelDespliegue(repo.subida?.ciBuscar, workflowDespliegue);
  const traerLog = repo.ciDeRama?.log;
  if (!buscar || !traerLog) return sinLineas;
  const buscado = await correr(conValores(buscar, { commit, workflow: workflowDespliegue ?? "" }), { cwd: carpeta, timeoutMs: 60_000, senal: contexto.senal });
  // Solo un número es una corrida (con la lista vacía `--jq .[0].databaseId` escribe "null").
  const corrida = buscado.codigo === 0 ? (buscado.salida.trim().split(/\s+/).find((palabra) => /^\d+$/.test(palabra)) ?? "") : "";
  if (!corrida) return sinLineas;
  const traido = await correr(conValores(traerLog, { commit, run: corrida }), { cwd: carpeta, timeoutMs: 120_000, senal: contexto.senal });
  return traido.codigo === 0 && traido.salida.trim() ? logDelPasoQueFallo(traido.salida).texto : sinLineas;
}

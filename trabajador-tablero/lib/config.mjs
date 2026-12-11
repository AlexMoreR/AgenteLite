// La configuración del trabajador: trabajador-tablero/config.local.json (NO se versiona: tiene la clave).
// La plantilla es config.example.json. Acá se leen, se completan los valores por defecto y se revisan.
import fs from "node:fs";
import path from "node:path";

import { agenteDelRepo } from "./agentes.mjs";
import { BITACORA_POR_DEFECTO } from "./bitacora.mjs";
import { TOPE_DE_INTENTOS_REALES } from "./diagnostico.mjs";
import { MODELOS_POR_DEFECTO, PLANEACION_POR_DEFECTO, cambiosDeModeloConFecha } from "./modelos.mjs";
import { problemaDeRuta } from "./notas-boveda.mjs";
import { SUELTAS_POR_DEFECTO } from "./sueltas-gratis.mjs";
import { GRACIA_SERVER_ACTION_MIN } from "./zonas.mjs";

/** Lo que Claude puede usar al CONSTRUIR (acceptEdits): editar dentro del worktree y correr pruebas. */
export const HERRAMIENTAS_PERMITIDAS = [
  "Read",
  "Edit",
  "Write",
  "Glob",
  "Grep",
  "Bash(npm run:*)",
  "Bash(npx tsc:*)",
  "Bash(npx eslint:*)",
  "Bash(npx prisma generate:*)",
  "Bash(npx prisma validate:*)",
  "Bash(npx prisma format:*)",
  "Bash(node scripts/:*)",
  "Bash(git status:*)",
  "Bash(git diff:*)",
  "Bash(git log:*)",
  "Bash(git show:*)",
  // Sin "Agent" ni "Task" (24-oct-2026): construir no lanza subagentes ni tareas en segundo plano, porque una
  // sesión se quedó esperándolos durante horas. Planear sí puede (no usa esta lista).
];

/** Lo que Claude NUNCA puede usar, aunque se cuele en la lista de arriba. */
export const HERRAMIENTAS_PROHIBIDAS = [
  "Bash(git push:*)",
  "Bash(git remote:*)",
  "Bash(git reset:*)",
  "Bash(git checkout:*)",
  "Bash(git rebase:*)",
  "Bash(npx prisma migrate:*)",
  "Bash(npx prisma db:*)",
  "Bash(npm run db:*)",
  "Bash(ssh:*)",
  "Bash(curl:*)",
  // El build lo hace el Coordinador (dos builds en la misma carpeta se traban en .next/lock): la sesión no lo corre.
  "Bash(npm run build:*)",
  "Bash(npx next:*)",
  "Bash(next:*)",
  "WebFetch",
  // Subagentes y tareas en segundo plano: una sesión de construir las lanzó y se quedó esperándolas.
  "Agent",
  "Task",
];

/** Un número de minutos mayor que 0; si no lo es (o falta), el valor por defecto. */
const minutosPositivos = (valor, porDefecto) => (Number.isFinite(Number(valor)) && Number(valor) > 0 ? Number(valor) : porDefecto);

const TIEMPOS_POR_DEFECTO = {
  // Un poco menos que el tope del CRM (20 / 90 / 45 min), para avisar el error antes de que venza.
  planMinutos: 19,
  construirMinutos: 88,
  subirMinutos: 44,
  // Construir en la nube (25-oct-2026): el CRM da 180 min cuando el latido dice "nube". Un poco menos, igual que arriba.
  construirNubeMinutos: 178,
  latidoSegundos: 60,
  intervaloSegundos: 60,
  // Cada comando de verificación (tsc, build, pruebas) como mucho esto.
  comandoMinutos: 30,
  // Si Claude llega a su límite de uso, la tarjeta se suelta sin ERROR y no se abren sesiones por esto.
  pausaLimiteMinutos: 30,
};

/** Los motores que se pueden usar en cada paso (23-oct-2026): Claude Code y Codex CLI (ChatGPT Plus). */
export const MOTORES = ["claude", "codex"];

/**
 * Quién hace cada paso: Claude planea y revisa lo que construyó Codex; Codex construye; sin pasar a Claude
 * si Codex se agota. `revisar` puede ser "ninguno" (no hay revisión aparte).
 */
// 23-10-2026: Alexander ya no tiene ChatGPT Plus. Por defecto todo con Claude; Codex queda listo para
// activarlo poniendo "construir": "codex". respaldoCodex: si Claude pasa el umbral o se agota, ¿sus pasos
// pasan a Codex? Apagado: sobre el umbral solo se avisa, y si Claude se agota la tarjeta espera.
const MOTORES_POR_DEFECTO = { planear: "claude", construir: "claude", revisar: "claude", respaldoClaude: false, respaldoCodex: false };

// Los modelos por paso y las reglas de "tarea difícil" están en modelos.mjs (MODELOS_POR_DEFECTO).

/** Cuántas tarjetas a la vez como mucho EN AIZEN1 (22-oct-2026). El CRM tampoco da más de 12 en total (aizen1 + nube). */
const MAXIMO_EN_PARALELO = 5;
/** Lo mínimo que se espera a que /api/version diga el commit nuevo antes de decir "no arrancó" y deshacer. */
export const PISO_VERSION_MINUTOS = 15;
/**
 * Lo que se lee del servidor (por ssh.destino) antes de deshacer una versión que "no arrancó" (25-nov-2026, T-902 y T-800):
 * el log de /opt/crm/actualizar.sh. Si no dice "listo: version <sha>" con el commit subido (o uno que lo incluye), el
 * servidor todavía no había bajado la imagen y la reversión es "falsa". Solo lectura: no se cambia nada en el servidor.
 */
export const LOG_ACTUALIZAR_POR_DEFECTO = "tail -n 300 /var/log/crm-actualizar.log";
/** Cuánto se reintenta subida.urlArranque (/login) después de que /api/version diga el commit nuevo, antes de deshacer. */
export const ARRANQUE_MINUTOS_POR_DEFECTO = 3;

/**
 * Tareas grandes y de desborde a la nube con `claude --cloud` (25-oct-2026, decisión del dueño). Reglas fijas, sin IA:
 *  - GRANDE (más de `maxArchivosChica` archivos en el plan, migración, agente nuevo, o ya falló por tamaño o recursos) -> nube;
 *  - chica -> aizen1 si tiene puesto; si aizen1 ya tiene `maxParalelo`, la siguiente aprobada también va a la nube (desborde).
 * `maxTareas` es un tope de seguridad de tareas en la nube a la vez (no un tope del plan de Claude).
 * `terminal`: "auto" (primero sin terminal, y si no sirve una terminal real con node-pty), "sin-terminal" o "pty".
 * `entorno`: variables NO secretas que van dentro de la instrucción (nunca claves, .env ni tokens).
 */
const NUBE_POR_DEFECTO = {
  activa: true,
  maxTareas: 8,
  maxArchivosChica: 8,
  vigilarCadaSegundos: 60,
  // Cuánto se espera el commit "resultado:" de la nube y, aparte, cuánto se da para verificar en aizen1 lo que volvió
  // (instalar, tipos, build, pruebas, ensayo): 120 + 45 caben en los 180 min que da el CRM.
  esperaMinutos: 120,
  // 29-oct-2026: si en estos minutos la sesión no dejó el commit "inicio:" ni ningún otro, se corta (nube_sin_resultado) y
  // pasa al dueño con el link, en vez de esperar las 2 horas enteras.
  sinSenalMinutos: 20,
  verificarMinutos: 45,
  terminal: "auto",
  lanzarMinutos: 5,
  // 26-oct-2026 (regla del dueño): si la nube dejó build=OK y tests=OK, aizen1 no compila ni prueba lo que volvió (ni
  // npm ci, tsc, build, pruebas ni lint): solo zonas, .env, el ensayo de la migración (BEGIN…ROLLBACK) y subir.
  confiarEnResultado: true,
  // 26-oct-2026 (decisión del dueño): TODO el desarrollo se construye y prueba en la nube; aizen1 queda solo para el
  // Coordinador (planear, ensayar migraciones, subir) y el editor de video. Ninguna tarea construye en aizen1.
  // Se prende en config.local.json / config.example.json (por defecto apagado para no cambiar las pruebas de aizen1).
  todoEnLaNube: false,
  // 29-oct-2026 (pedido del dueño): CHEQUEO PREVIO de la nube. Con `claude --cloud` (modo "cli") se lanza con --debug-file y
  // se lee si la CLI subió una copia SIN el repo conectado ("GitHub app is not installed", "Bundling (reason:
  // github_preflight_failed)"): esa sesión no puede subir nada. Si pasa (o si la sesión fija no responde), la tarjeta
  // va a ERROR nube_sin_acceso_repo y el proyecto no se manda a la nube durante `sinAccesoMinutos` (no gasta uso).
  chequeoPrevio: true,
  sinAccesoMinutos: 60,
};

/** Puestos de la nube que no pone tope propio: 1 si no se escribe la clave. */
const CUPOS_NUBE_POR_DEFECTO = 1;

/**
 * repos.<repo>.cuposNube (31-oct-2026): cuántas tarjetas de este proyecto construyen a la vez en la nube.
 * Un entero de 1 o más; null = sin tope propio (solo el de nube.maxTareas); sin la clave = 1.
 * Parte 4 (31-oct-2026): config.example.json trae el CRM con 3 y Gestión con 2, los dos con construirEn "nube". Con más de 1,
 * durante 3 días el cupo baja solo en 1 si con varias a la vez chocan más con main (ajuste-de-cupos.mjs); el bajado vale
 * hasta que se cambia este número. Con sesión fija, la 1.ª va a esa sesión y las demás abren sesiones nuevas.
 */
function cuposNubeDelRepo(repo, clave, errores) {
  if (repo.cuposNube === undefined) return CUPOS_NUBE_POR_DEFECTO;
  if (repo.cuposNube === null) return null;
  if (Number.isInteger(repo.cuposNube) && repo.cuposNube >= 1) return repo.cuposNube;
  errores.push(`repos.${clave}.cuposNube: cuántas tarjetas de este proyecto a la vez en la nube, un entero de 1 o más (o null para no poner tope propio).`);
  return null;
}

/**
 * repos.<repo>.nube (29-oct-2026): { sesionFija: "session_…", orquestador }. Con sesión fija, construir en la nube le manda la
 * tarea a esa sesión (creada a mano en claude.ai/code con el repo seleccionado: así puede subir su rama) en vez de crear otra con
 * `claude --cloud`. Una tarea a la vez en esa sesión: con cuposNube de 2 o más, la 2.ª y la 3.ª abren sesiones nuevas
 * (31-oct-2026). Sin sesión fija, todo como siempre.
 * orquestador (1-nov-2026): booleano, false si no se escribe. Con true, la sesión fija es la sesión del proyecto que organiza
 * las tarjetas (por eso necesita sesionFija); construir en ese modo tiene 24 h en el CRM. Nace apagado: el reparto todavía no cambia.
 */
function nubeDelRepo(valor, clave, errores) {
  if (valor === undefined || valor === null) return { sesionFija: null, orquestador: false };
  if (typeof valor !== "object" || Array.isArray(valor)) {
    errores.push(`repos.${clave}.nube: un bloque { sesionFija, orquestador }.`);
    return { sesionFija: null, orquestador: false };
  }
  let orquestador = false;
  if (valor.orquestador !== undefined) {
    if (typeof valor.orquestador === "boolean") orquestador = valor.orquestador;
    else errores.push(`repos.${clave}.nube.orquestador: true o false (false si no se escribe).`);
  }
  const sesionFija = sesionFijaDelRepo(valor, clave, errores);
  if (orquestador && !sesionFija) {
    errores.push(`repos.${clave}.nube.orquestador: necesita repos.${clave}.nube.sesionFija (la sesión del proyecto que organiza las tarjetas).`);
    orquestador = false;
  }
  return { sesionFija, orquestador };
}

/** repos.<repo>.nube.sesionFija limpia: el id "session_…" o null (vacía, como en config.example.json, = sin sesión fija). */
function sesionFijaDelRepo(valor, clave, errores) {
  const sesionFija = typeof valor.sesionFija === "string" ? valor.sesionFija.trim() : "";
  if (!sesionFija) return null;
  if (!/^session_[A-Za-z0-9_-]+$/.test(sesionFija)) {
    errores.push(`repos.${clave}.nube.sesionFija: el id de la sesión ("session_…", sale en su link claude.ai/code/session_…).`);
    return null;
  }
  return sesionFija;
}


/** Si la CPU (promedio SOSTENIDO de los últimos cpuPromedioMinutos) o la memoria pasan de esto, no se abre otra sesión. */
// esperaMaximaMinutos (24-oct-2026): con 0 sesiones y el PC por encima de los límites, el Coordinador espera
// hasta esto antes de tomar una tarjeta (y después la toma igual); la espera dentro de una etapa tampoco se
// come el reloj de la etapa. 0 = no espera.
// cpuPromedioMinutos (25-oct-2026): antes era 1 min y un build de otro worktree ("CPU 100 %") frenaba todo; ahora 3.
const LIMITES_POR_DEFECTO = { cpuPorciento: 85, memoriaPorciento: 85, esperaMaximaMinutos: 10, cpuPromedioMinutos: 3 };

/**
 * Cola de pasos pesados de aizen1 (25-oct-2026, cola.mjs): cuántos npm ci / lint / tsc / build / pruebas corren a la
 * vez en todo aizen1, sin importar cuántas sesiones haya. 0 = sin cola (como antes).
 */
// esperaMaximaMinutos (26-oct-2026): lo más que una tarea NUEVA de aizen1 espera turno para instalar o medir el lint de main
// (prioridad "preparar", antes de que Claude escriba nada). Pasado eso se suelta sin contar el intento y vuelve a la fila del
// tablero, en vez de dejar que el candado del CRM (90 min desde que se tomó) venza con ERROR. 0 = sin límite.
const COLA_PESADA_POR_DEFECTO = { maximo: 1, esperaMaximaMinutos: 20 };

/** Cuándo se parte una tarea en partes más chicas (24-oct-2026): con tantos archivos cambiados a medias, o por contexto, o si se pasa dos veces del tiempo. */
// archivosAntes / archivosConMigracion (25-oct-2026, reparto.mjs: debePartirAntes): una tarea de aizen1 con más archivos
// de código que esto en el plan se parte ANTES de construir. 0 = no se parte antes.
// Medir antes de planear (26-oct-2026, medir.mjs) y recoger los errores viejos una vez al día (recoger-errores.mjs).
const MEDIR_POR_DEFECTO = { activo: true, puntosGrande: 4, puntosDudosa: 2, consultaHaiku: true };
const RECOGER_POR_DEFECTO = { activo: true, maximoPorDia: 6, maximoPorTarjeta: 2 };
/** Tarjetas repetidas (27-nov-2026; dos niveles desde el 29-nov): igual = mismo título, o igualPalabras y los mismos archivos; posible = posibleSinArchivo, o posibleConArchivo con un archivo en común. dias: hasta cuántos días atrás se miran. */
export const REPETIDAS_POR_DEFECTO = { igualPalabras: 0.8, posibleSinArchivo: 0.6, posibleConArchivo: 0.5, dias: 30 };
// Candado de build (candado-de-build.mjs): cuántas veces espera el aviso "another instance of next build" y cuánto entre una y otra.
const CANDADO_DE_BUILD_POR_DEFECTO = { esperaSegundos: 60, maximoEsperas: 10 };

const PARTIR_POR_DEFECTO = { archivosMinimos: 8, archivosAntes: 8, archivosConMigracion: 15 };

/** Reparar solo (24-oct-2026). diagnosticoConClaude: si no se reconoce la causa, una sesión corta de Claude (solo lectura) lee el log. */
// maximoReparaciones (11-dic-2026): cuántas reparaciones se hacen como mucho por tarjeta (2; el CRM manda 3 y gana el menor).
// pararSiMismaCausa: si el diagnóstico repite la causa del intento real anterior, la tarjeta para ANTES de gastar otro intento.
const REPARAR_POR_DEFECTO = { diagnosticoConClaude: true, diagnosticoMinutos: 3, maximoReparaciones: 2, pararSiMismaCausa: true };

/**
 * La revisión de los 4 (29-oct-2026, revisores.mjs): seguridad, experiencia, diseño y código miran el diff antes de subir;
 * hasta `vueltas` correcciones del que construyó. activa: false la apaga (en aizen1 y en la instrucción de la nube).
 */
const REVISION_POR_DEFECTO = { activa: true, vueltas: 2 };

/** Sesión atascada (24-oct-2026): sin tocar archivos ni usar el procesador por `minutos`, se corta. 0 = apagado. */
const ATASCO_POR_DEFECTO = { minutos: 15, revisarCadaSegundos: 60, cpuMinimaSegundos: 0.3 };

/** Autoactualización (25-oct-2026): cada tanto mira si main trae código nuevo del Coordinador y se reinicia solo. Ver lib/autoactualizar.mjs. */
const AUTOACTUALIZAR_POR_DEFECTO = { activo: true, cadaMinutos: 10, rama: "main", remoto: "origin" };

/**
 * El manual de la noche (26-oct-2026, manual-nocturno.mjs): una vez al día, pasada `hora` (Bogotá), junta las notas de
 * docs/cambios-pendientes/ en docs/que-es-esta-aplicacion.md y sube el cambio a main. Solo para el repo `repo`.
 */
const MANUAL_POR_DEFECTO = { activo: true, hora: 23, repo: "aizencrm" };

/**
 * La bóveda de Obsidian del dueño (26-oct-2026, notas-boveda.mjs): la carpeta de aizen1 sincronizada con Google Drive para
 * escritorio (la carpeta del cerebro). Si `ruta` está, cada minuto se crean ahí las notas NUEVAS que pidió el CRM (la cuenta
 * de servicio no puede crear en un Drive personal). Sin ruta: apagado.
 */
const BOVEDA_POR_DEFECTO = { ruta: null, cadaSegundos: 60 };

export function leerConfig(ruta) {
  if (!fs.existsSync(ruta)) {
    throw new Error(`No existe ${ruta}. Copia config.example.json a config.local.json y complétalo (ver README.md).`);
  }
  let datos;
  try {
    datos = JSON.parse(fs.readFileSync(ruta, "utf8").replace(/^﻿/, ""));
  } catch (error) {
    throw new Error(`${ruta} no es un JSON válido: ${error.message}`);
  }
  return completarConfig(datos, path.dirname(ruta));
}

const lista = (valor) => (Array.isArray(valor) ? valor : []);
const comando = (valor, campo) => {
  if (valor === undefined || valor === null) return null;
  if (!Array.isArray(valor) || !valor.length || !valor.every((parte) => typeof parte === "string")) {
    throw new Error(`${campo} va como lista: ["npm", "run", "build"].`);
  }
  return valor;
};

export function completarConfig(datos, base = process.cwd()) {
  const errores = [];
  const urlCrm = typeof datos.urlCrm === "string" ? datos.urlCrm.replace(/\/+$/, "") : "";
  if (!/^https?:\/\//.test(urlCrm)) errores.push('urlCrm: la dirección del CRM, por ejemplo "https://app.aizenbot.com".');
  if (urlCrm.startsWith("http://") && !/^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(urlCrm)) {
    errores.push("urlCrm tiene que ser https (salvo localhost, para pruebas).");
  }
  const claveTrabajador = typeof datos.claveTrabajador === "string" ? datos.claveTrabajador.trim() : "";
  if (!claveTrabajador.startsWith("aizen_trab_")) errores.push("claveTrabajador: la clave que se crea en el panel Coordinador (aizen_trab_...).");
  const carpetaTrabajo = path.resolve(base, typeof datos.carpetaTrabajo === "string" ? datos.carpetaTrabajo : "../../trabajador-tablero-trabajo");

  const repos = {};
  for (const [clave, repo] of Object.entries(datos.repos ?? {})) {
    // Un proyecto apagado (`activo: false`, por ejemplo marketing antes de arrancar) no se valida ni se usa: sus tarjetas
    // reciben el aviso de siempre, "no está configurado en este PC".
    if (repo && typeof repo === "object" && repo.activo === false) continue;
    if (!repo || typeof repo.ruta !== "string") {
      errores.push(`repos.${clave}.ruta: la carpeta del repositorio en este PC.`);
      continue;
    }
    const zonasProtegidas = repo.zonasProtegidas && typeof repo.zonasProtegidas === "object" ? repo.zonasProtegidas : {};
    // 1-nov-2026 (un solo sí de verdad): sin la clave, el repositorio sube solo; solo `false` explícito lo apaga.
    const subirSolo = repo.subirSolo !== false;
    // Dónde se CONSTRUYE este proyecto (29-oct-2026): "aizen1" lo saca de la nube aunque nube.todoEnLaNube esté prendido
    // (Gestión: las sesiones de la nube arrancan sin el repo conectado y no pueden subir). Por defecto, como diga nube.
    if (repo.construirEn !== undefined && !["nube", "aizen1"].includes(repo.construirEn)) {
      errores.push(`repos.${clave}.construirEn: "nube" o "aizen1".`);
    }
    // Un descuido en la configuración no puede hacer que un cambio de chats suba solo: en AizenCRM,
    // subirSolo exige la zona CHATS con sus rutas.
    if (subirSolo && clave === "aizencrm" && !(Array.isArray(zonasProtegidas.CHATS) && zonasProtegidas.CHATS.length)) {
      errores.push(`repos.${clave}.subirSolo está prendido pero falta la zona CHATS en zonasProtegidas: no se prende sin ella.`);
    }
    // Zonas que suben solas (24-oct-2026): las mismas que ZONAS_QUE_SUBEN_SOLAS del CRM. Sin la lista, todas piden el sí.
    const zonasQueSubenSolas = lista(repo.zonasQueSubenSolas).filter((zona) => typeof zona === "string" && zona.trim());
    for (const zona of zonasQueSubenSolas) {
      if (!(Array.isArray(zonasProtegidas[zona]) && zonasProtegidas[zona].length)) {
        errores.push(`repos.${clave}.zonasQueSubenSolas: la zona ${zona} no tiene rutas en zonasProtegidas.`);
      }
    }
    const vigilancia = {
      minutos: Number(repo.vigilancia?.minutos) > 0 ? Number(repo.vigilancia.minutos) : 30,
      cadaSegundos: Number(repo.vigilancia?.cadaSegundos) > 0 ? Number(repo.vigilancia.cadaSegundos) : 60,
      // Cuántos errores nuevos en los logs (que no estaban antes de subir) hacen deshacer el cambio.
      maxErroresNuevos: Number(repo.vigilancia?.maxErroresNuevos) >= 1 ? Math.floor(Number(repo.vigilancia.maxErroresNuevos)) : 3,
      // Cuántas veces más envíos por minuto que antes de subir hacen deshacer el cambio (1.5 = 50 % más).
      maxSubidaDeEnvios: Number(repo.vigilancia?.maxSubidaDeEnvios) >= 1 ? Number(repo.vigilancia.maxSubidaDeEnvios) : 1.5,
      // Por debajo de estos envíos por minuto no se compara (un número chico daría falsas alarmas).
      minEnviosParaComparar: Number(repo.vigilancia?.minEnviosParaComparar) >= 0 ? Number(repo.vigilancia.minEnviosParaComparar) : 5,
      // Minutos después de subir en los que "Failed to find Server Action" no cuenta (celulares con la versión vieja abierta).
      graciaServerActionMinutos: [undefined, null, ""].includes(repo.vigilancia?.graciaServerActionMinutos) || !(Number(repo.vigilancia.graciaServerActionMinutos) >= 0)
        ? GRACIA_SERVER_ACTION_MIN
        : Number(repo.vigilancia.graciaServerActionMinutos),
    };
    if (repo.vigilancia?.maxSubidaDeEnvios !== undefined && !(Number(repo.vigilancia.maxSubidaDeEnvios) >= 1)) {
      errores.push(`repos.${clave}.vigilancia.maxSubidaDeEnvios: 1 o más (1.5 = hasta 50 % más envíos que antes de subir).`);
    }
    if (vigilancia.minutos > 40) errores.push(`repos.${clave}.vigilancia.minutos: de 1 a 40 (el candado de subir en el CRM es de 80 min).`);
    // El agente del proyecto (agentes.mjs): nombre, archivo de lecciones y cuántas tarjetas suyas a la vez.
    const agente = repo.agente;
    if (agente !== undefined && (!agente || typeof agente !== "object" || Array.isArray(agente))) {
      errores.push(`repos.${clave}.agente: un bloque con nombre, lecciones y maxEnParalelo.`);
    } else if (agente) {
      if (agente.nombre !== undefined && (typeof agente.nombre !== "string" || !agente.nombre.trim())) {
        errores.push(`repos.${clave}.agente.nombre: el nombre del agente, un texto que no esté vacío.`);
      }
      if (agente.lecciones !== undefined && typeof agente.lecciones !== "string") {
        errores.push(`repos.${clave}.agente.lecciones: la ruta del archivo de lecciones, un texto (desde la carpeta del repo).`);
      }
      if (agente.maxEnParalelo !== undefined && (!Number.isInteger(agente.maxEnParalelo) || agente.maxEnParalelo < 1 || agente.maxEnParalelo > MAXIMO_EN_PARALELO)) {
        errores.push(`repos.${clave}.agente.maxEnParalelo: cuántas tarjetas de este proyecto a la vez, un entero de 1 a ${MAXIMO_EN_PARALELO}.`);
      }
    }
    // El comando remoto (por ssh) que lee los logs del arranque de ESTE proyecto cuando una subida falla (23-nov-2026). Opcional;
    // sin él se usa ssh.logs (el del contenedor del CRM). Gestión no corre en el contenedor del CRM: necesita el suyo.
    if (repo.logsArranque !== undefined && (typeof repo.logsArranque !== "string" || !repo.logsArranque.trim())) {
      errores.push(`repos.${clave}.logsArranque: el comando remoto que lee los logs del arranque del proyecto, un texto no vacío.`);
    }
    // La prueba de arranque antes de subir (10-dic-2026): bloque opcional. Sin él, o con activo:false, la prueba no corre.
    // Los comandos son texto remoto (por ssh), como logsArranque; llevan {commit} {nombre} {imagen} {red} {baseDeDatos}.
    const prueba = repo.pruebaDeArranque;
    let pruebaDeArranque = null;
    if (prueba !== undefined) {
      if (!prueba || typeof prueba !== "object" || Array.isArray(prueba)) {
        errores.push(`repos.${clave}.pruebaDeArranque: un bloque con activo, construir, variables, correr, esperar, logs y limpiar.`);
      } else {
        if (typeof prueba.activo !== "boolean") errores.push(`repos.${clave}.pruebaDeArranque.activo: true o false (false apaga la prueba).`);
        const texto = (valor) => typeof valor === "string" && valor.trim();
        for (const campo of ["construir", "variables", "correr", "logs", "limpiar"]) {
          if (prueba[campo] !== undefined ? !texto(prueba[campo]) : prueba.activo === true) {
            errores.push(`repos.${clave}.pruebaDeArranque.${campo}: el comando remoto, un texto no vacío.`);
          }
        }
        const esperar = prueba.esperar;
        if (esperar !== undefined && (!esperar || typeof esperar !== "object" || Array.isArray(esperar))) {
          errores.push(`repos.${clave}.pruebaDeArranque.esperar: un bloque con url (ruta, por defecto /api/version) y segundos.`);
        } else if (esperar) {
          if (esperar.url !== undefined && !texto(esperar.url)) errores.push(`repos.${clave}.pruebaDeArranque.esperar.url: la ruta que se pregunta, un texto no vacío.`);
          if (esperar.segundos !== undefined && !(Number(esperar.segundos) > 0)) errores.push(`repos.${clave}.pruebaDeArranque.esperar.segundos: más de 0 (por defecto 300).`);
        }
        pruebaDeArranque = {
          activo: prueba.activo === true,
          construir: texto(prueba.construir) ? prueba.construir.trim() : null,
          variables: texto(prueba.variables) ? prueba.variables.trim() : null,
          correr: texto(prueba.correr) ? prueba.correr.trim() : null,
          esperar: {
            url: texto(esperar?.url) ? esperar.url.trim() : "/api/version",
            segundos: Number(esperar?.segundos) > 0 ? Number(esperar.segundos) : 300,
          },
          logs: texto(prueba.logs) ? prueba.logs.trim() : null,
          limpiar: texto(prueba.limpiar) ? prueba.limpiar.trim() : null,
        };
      }
    }
    try {
      repos[clave] = {
        clave,
        agente: agente && typeof agente === "object" && !Array.isArray(agente) ? { nombre: agente.nombre, lecciones: agente.lecciones, maxEnParalelo: agente.maxEnParalelo } : undefined,
        subirSolo,
        construirEn: repo.construirEn === "aizen1" ? "aizen1" : "nube",
        // Puestos de aizen1 de este proyecto (31-oct-2026, decisión del dueño: CRM 2 y Gestión 1, que nunca se frenen entre sí).
        // null = sin tope propio (comparte los de config.maxParalelo, como antes).
        cuposAizen1: Number.isInteger(repo.cuposAizen1) && repo.cuposAizen1 >= 1 ? repo.cuposAizen1 : null,
        // Puestos de la nube de este proyecto (31-oct-2026): el CRM nunca llena la nube y deja a Gestión esperando.
        // Sin la clave vale 1; null = sin tope propio (solo el de nube.maxTareas). La suma no pasa de nube.maxTareas.
        // El ejemplo trae CRM 3 y Gestión 2 (parte 4); el ajuste de cupos puede bajarlo solo (ajuste-de-cupos.mjs).
        cuposNube: cuposNubeDelRepo(repo, clave, errores),
        // La sesión fija de la nube de este proyecto (29-oct-2026), o null.
        nube: nubeDelRepo(repo.nube, clave, errores),
        zonasQueSubenSolas,
        vigilancia,
        logsArranque: typeof repo.logsArranque === "string" && repo.logsArranque.trim() ? repo.logsArranque.trim() : null,
        pruebaDeArranque,
        // "dueño/repo" en GitHub: la vigilancia de la rama en la nube lo usa (si falta, se saca del remoto).
        github: typeof repo.github === "string" && /^[\w.-]+\/[\w.-]+$/.test(repo.github) ? repo.github : null,
        ruta: path.resolve(base, repo.ruta),
        ramaBase: typeof repo.ramaBase === "string" ? repo.ramaBase : "main",
        remoto: typeof repo.remoto === "string" ? repo.remoto : "origin",
        instalar: comando(repo.instalar, `repos.${clave}.instalar`),
        verificar: lista(repo.verificar).map((uno, i) => comando(uno, `repos.${clave}.verificar[${i}]`)),
        pruebas: lista(repo.pruebas).map((uno, i) => comando(uno, `repos.${clave}.pruebas[${i}]`)),
        lint: repo.lint?.comando ? { comando: comando(repo.lint.comando, `repos.${clave}.lint.comando`) } : null,
        carpetaMigraciones: typeof repo.carpetaMigraciones === "string" ? repo.carpetaMigraciones.replace(/\\/g, "/") : null,
        ensayoPglite: comando(repo.ensayoPglite, `repos.${clave}.ensayoPglite`),
        ensayoProduccion: repo.ensayoProduccion?.tablaGuia ? { tablaGuia: String(repo.ensayoProduccion.tablaGuia) } : null,
        zonasProtegidas,
        // Archivos de solo agregar que no hacen chocar y se juntan (merge=union) al subir (choques.mjs: noChoca); por defecto los .md.
        sinChoque: Array.isArray(repo.sinChoque) ? repo.sinChoque.filter((glob) => typeof glob === "string" && glob.trim()) : ["**/*.md"],
        // GitHub Actions revisa la rama antes que aizen1 (ciDeRama.activo). Apagado o sin comandos: todo como antes.
        ciDeRama: {
          activo: repo.ciDeRama?.activo === true,
          buscar: comando(repo.ciDeRama?.buscar, `repos.${clave}.ciDeRama.buscar`),
          esperar: comando(repo.ciDeRama?.esperar, `repos.${clave}.ciDeRama.esperar`),
          log: comando(repo.ciDeRama?.log, `repos.${clave}.ciDeRama.log`),
          // Opcional: cómo consultar el estado real de la corrida si `esperar` se corta (por defecto se deduce de `gh run watch`).
          estado: comando(repo.ciDeRama?.estado, `repos.${clave}.ciDeRama.estado`),
          minutos: Number(repo.ciDeRama?.minutos) > 0 ? Number(repo.ciDeRama.minutos) : 20,
        },
        subida: {
          ciBuscar: comando(repo.subida?.ciBuscar, `repos.${clave}.subida.ciBuscar`),
          ciEsperar: comando(repo.subida?.ciEsperar, `repos.${clave}.subida.ciEsperar`),
          ciEstado: comando(repo.subida?.ciEstado, `repos.${clave}.subida.ciEstado`),
          ciMinutos: Number(repo.subida?.ciMinutos) || 20,
          // El workflow que publica la imagen (p. ej. "docker-image.yml"): solo su corrida decide "falló el despliegue → deshacer".
          workflowDespliegue:
            typeof repo.subida?.workflowDespliegue === "string" && repo.subida.workflowDespliegue.trim() ? repo.subida.workflowDespliegue.trim() : null,
          urlVersion: typeof repo.subida?.urlVersion === "string" ? repo.subida.urlVersion : null,
          campoVersion: typeof repo.subida?.campoVersion === "string" ? repo.subida.campoVersion : "version",
          // Piso de 15 min (10-11-2026): el servidor nuevo del CRM tarda ~10 min en tomar la versión después
          // del CI. Con 8 el Coordinador se rendía antes y deshacía cambios que sí arrancaban.
          versionMinutos: Math.max(Number(repo.subida?.versionMinutos) || PISO_VERSION_MINUTOS, PISO_VERSION_MINUTOS),
          // 25-nov-2026: lo mínimo desde la subida antes de deshacer por "no arrancó" (nunca menos de PISO_VERSION_MINUTOS) y
          // el comando remoto que lee el log de actualizar.sh antes de deshacer.
          pisoMinutos: Math.max(Number(repo.subida?.pisoMinutos) || PISO_VERSION_MINUTOS, PISO_VERSION_MINUTOS),
          logActualizar:
            typeof repo.subida?.logActualizar === "string" && repo.subida.logActualizar.trim() ? repo.subida.logActualizar.trim() : LOG_ACTUALIZAR_POR_DEFECTO,
          urlArranque: typeof repo.subida?.urlArranque === "string" ? repo.subida.urlArranque : null,
          // Cuánto se reintenta urlArranque mientras el servidor cambia de contenedor (13-11-2026). Sin la línea, 3.
          arranqueMinutos: Number(repo.subida?.arranqueMinutos) > 0 ? Number(repo.subida.arranqueMinutos) : ARRANQUE_MINUTOS_POR_DEFECTO,
        },
      };
    } catch (error) {
      errores.push(error.message);
    }
  }
  if (!Object.keys(repos).length) errores.push("repos: falta al menos un repositorio (gestion, aizencrm).");

  const ssh =
    datos.ssh && typeof datos.ssh.destino === "string" && typeof datos.ssh.psql === "string"
      ? {
          comando: comando(datos.ssh.comando, "ssh.comando") ?? ["ssh"],
          destino: datos.ssh.destino,
          psql: datos.ssh.psql,
          // Vigilancia de 30 min (zonas que suben solas): el comando remoto que imprime los últimos logs del contenedor
          // y el que dice si sigue corriendo ("true <reinicios>"). Solo lectura.
          logs: typeof datos.ssh.logs === "string" && datos.ssh.logs.trim() ? datos.ssh.logs.trim() : null,
          estado: typeof datos.ssh.estado === "string" && datos.ssh.estado.trim() ? datos.ssh.estado.trim() : null,
        }
      : null;
  for (const repo of Object.values(repos)) {
    if (repo.zonasQueSubenSolas.length && !ssh?.logs) {
      errores.push(`repos.${repo.clave}.zonasQueSubenSolas necesita ssh.logs (el comando que lee los logs): sin vigilancia de 30 minutos no suben solas.`);
    }
  }

  const maxParalelo = datos.maxParalelo === undefined ? 2 : Math.floor(Number(datos.maxParalelo));
  if (!Number.isFinite(maxParalelo) || maxParalelo < 1 || maxParalelo > MAXIMO_EN_PARALELO) {
    errores.push(`maxParalelo: cuántas tarjetas a la vez en aizen1, de 1 a ${MAXIMO_EN_PARALELO}.`);
  }
  // Cada proyecto queda con su agente completo. Sin `maxEnParalelo` queda en null: el agente no tiene tope propio y
  // vale el general (maxParalelo + nube), así quien no configure nada sigue trabajando igual que antes.
  for (const repo of Object.values(repos)) {
    const { nombre } = agenteDelRepo(repo);
    const { lecciones, maxEnParalelo } = repo.agente ?? {};
    repo.agente = { nombre, lecciones: typeof lecciones === "string" ? lecciones.trim() : "", maxEnParalelo: maxEnParalelo ?? null };
  }
  const limites = { ...LIMITES_POR_DEFECTO, ...(datos.limites ?? {}) };
  for (const campo of ["cpuPorciento", "memoriaPorciento"]) {
    limites[campo] = Number(limites[campo]);
    if (!Number.isFinite(limites[campo]) || limites[campo] < 10 || limites[campo] > 100) {
      errores.push(`limites.${campo}: un porcentaje de 10 a 100.`);
    }
  }

  limites.cpuPromedioMinutos = Number(limites.cpuPromedioMinutos);
  if (!Number.isFinite(limites.cpuPromedioMinutos) || limites.cpuPromedioMinutos < 0.5 || limites.cpuPromedioMinutos > 15) {
    errores.push("limites.cpuPromedioMinutos: de 0.5 a 15 minutos (el promedio de CPU que decide si se abre otra sesión).");
  }
  const colaPesada = { ...COLA_PESADA_POR_DEFECTO, ...(datos.colaPesada ?? {}) };
  colaPesada.maximo = Math.floor(Number(colaPesada.maximo));
  if (!Number.isFinite(colaPesada.maximo) || colaPesada.maximo < 0 || colaPesada.maximo > 5) errores.push("colaPesada.maximo: de 0 a 5 (0 = sin cola).");
  colaPesada.esperaMaximaMinutos = Number(colaPesada.esperaMaximaMinutos);
  if (!Number.isFinite(colaPesada.esperaMaximaMinutos) || colaPesada.esperaMaximaMinutos < 0 || colaPesada.esperaMaximaMinutos > 80) {
    errores.push("colaPesada.esperaMaximaMinutos: de 0 a 80 minutos (0 = sin límite; el candado del CRM al construir es de 90).");
  }
  limites.esperaMaximaMinutos = Number(limites.esperaMaximaMinutos);
  if (!Number.isFinite(limites.esperaMaximaMinutos) || limites.esperaMaximaMinutos < 0 || limites.esperaMaximaMinutos > 240) {
    errores.push("limites.esperaMaximaMinutos: minutos de 0 a 240 (0 = no espera al PC).");
  }
  const partir = { ...PARTIR_POR_DEFECTO, ...(datos.partir ?? {}) };
  partir.archivosMinimos = Number(partir.archivosMinimos);
  if (!Number.isFinite(partir.archivosMinimos) || partir.archivosMinimos < 1) errores.push("partir.archivosMinimos: cuántos archivos cambiados a medias hacen partir la tarea (1 o más).");
  for (const campo of ["archivosAntes", "archivosConMigracion"]) {
    partir[campo] = Number(partir[campo]);
    if (!Number.isFinite(partir[campo]) || partir[campo] < 0) errores.push(`partir.${campo}: un número de archivos, 0 o más (0 = no se parte antes de construir).`);
  }
  const medir = { ...MEDIR_POR_DEFECTO, ...(datos.medir ?? {}) };
  for (const campo of ["activo", "consultaHaiku"]) {
    if (typeof medir[campo] !== "boolean") errores.push(`medir.${campo}: true o false.`);
  }
  for (const campo of ["puntosGrande", "puntosDudosa"]) {
    medir[campo] = Number(medir[campo]);
    if (!Number.isFinite(medir[campo]) || medir[campo] < 1) errores.push(`medir.${campo}: un número de puntos, 1 o más.`);
  }
  if (medir.puntosDudosa > medir.puntosGrande) errores.push("medir.puntosDudosa no puede pasar de medir.puntosGrande.");
  const recoger = { ...RECOGER_POR_DEFECTO, ...(datos.recogerErrores ?? {}) };
  if (typeof recoger.activo !== "boolean") errores.push("recogerErrores.activo: true o false.");
  for (const campo of ["maximoPorDia", "maximoPorTarjeta"]) {
    recoger[campo] = Math.floor(Number(recoger[campo]));
    if (!Number.isFinite(recoger[campo]) || recoger[campo] < 1 || recoger[campo] > 50) errores.push(`recogerErrores.${campo}: de 1 a 50.`);
  }
  // 11-dic-2026: si el CRM no deja poner la flecha de dependencia, se reintenta la llamada y se suelta sin intento como mucho esta cantidad de veces por tarjeta (sueltas-gratis.mjs).
  const dependencia = { ...SUELTAS_POR_DEFECTO, ...(datos.dependencia ?? {}) };
  dependencia.maximoSueltasSinIntento = Math.floor(Number(dependencia.maximoSueltasSinIntento));
  if (!Number.isFinite(dependencia.maximoSueltasSinIntento) || dependencia.maximoSueltasSinIntento < 0 || dependencia.maximoSueltasSinIntento > 10) errores.push("dependencia.maximoSueltasSinIntento: de 0 a 10 (por defecto 2).");
  dependencia.reintentosDeLaLlamada = Math.floor(Number(dependencia.reintentosDeLaLlamada));
  if (!Number.isFinite(dependencia.reintentosDeLaLlamada) || dependencia.reintentosDeLaLlamada < 0 || dependencia.reintentosDeLaLlamada > 5) errores.push("dependencia.reintentosDeLaLlamada: de 0 a 5 (por defecto 1).");
  // 28-nov-2026: tope de intentos reales por tarjeta (2). Subirlo solo conserva las estrategias de siempre (pruebas viejas).
  const topeDeIntentosReales = datos.topeDeIntentosReales === undefined ? TOPE_DE_INTENTOS_REALES : Math.floor(Number(datos.topeDeIntentosReales));
  if (!Number.isFinite(topeDeIntentosReales) || topeDeIntentosReales < 2 || topeDeIntentosReales > 20) errores.push("topeDeIntentosReales: de 2 a 20 (por defecto 2).");
  const repetidas = { ...REPETIDAS_POR_DEFECTO, ...(datos.repetidas ?? {}) };
  for (const campo of ["igualPalabras", "posibleSinArchivo", "posibleConArchivo"]) {
    repetidas[campo] = Number(repetidas[campo]);
    if (!Number.isFinite(repetidas[campo]) || repetidas[campo] < 0 || repetidas[campo] > 1) errores.push(`repetidas.${campo}: una fracción de 0 a 1.`);
  }
  repetidas.dias = Math.floor(Number(repetidas.dias));
  if (!Number.isFinite(repetidas.dias) || repetidas.dias < 1 || repetidas.dias > 365) errores.push("repetidas.dias: de 1 a 365.");
  const candadoDeBuild = { ...CANDADO_DE_BUILD_POR_DEFECTO, ...(datos.candadoDeBuild ?? {}) };
  for (const campo of ["esperaSegundos", "maximoEsperas"]) {
    candadoDeBuild[campo] = Number(candadoDeBuild[campo]);
    if (!Number.isFinite(candadoDeBuild[campo]) || candadoDeBuild[campo] < 0) errores.push(`candadoDeBuild.${campo}: un número, 0 o más (maximoEsperas en 0 = no reintenta).`);
  }
  const atasco = { ...ATASCO_POR_DEFECTO, ...(datos.atasco ?? {}) };
  for (const campo of ["minutos", "revisarCadaSegundos", "cpuMinimaSegundos"]) {
    atasco[campo] = Number(atasco[campo]);
    if (!Number.isFinite(atasco[campo]) || atasco[campo] < 0) errores.push(`atasco.${campo}: un número, 0 o más (atasco.minutos en 0 apaga el vigilante).`);
  }
  const revision = { ...REVISION_POR_DEFECTO, ...(datos.revision ?? {}) };
  if (typeof revision.activa !== "boolean") errores.push("revision.activa: true o false.");
  revision.vueltas = Number(revision.vueltas);
  if (!Number.isInteger(revision.vueltas) || revision.vueltas < 0 || revision.vueltas > 2) errores.push("revision.vueltas: cuántas correcciones tras la revisión, un entero de 0 a 2.");
  const reparar = { ...REPARAR_POR_DEFECTO, ...(datos.reparar ?? {}) };
  reparar.diagnosticoMinutos = Number(reparar.diagnosticoMinutos);
  if (typeof reparar.diagnosticoConClaude !== "boolean") errores.push("reparar.diagnosticoConClaude: true o false.");
  if (!Number.isFinite(reparar.diagnosticoMinutos) || reparar.diagnosticoMinutos <= 0) errores.push("reparar.diagnosticoMinutos: minutos, más de 0.");
  reparar.maximoReparaciones = Math.floor(Number(reparar.maximoReparaciones));
  if (!Number.isFinite(reparar.maximoReparaciones) || reparar.maximoReparaciones < 1 || reparar.maximoReparaciones > 3) errores.push("reparar.maximoReparaciones: de 1 a 3 (por defecto 2).");
  if (typeof reparar.pararSiMismaCausa !== "boolean") errores.push("reparar.pararSiMismaCausa: true o false.");

  const manual = { ...MANUAL_POR_DEFECTO, ...(datos.manual ?? {}) };
  if (typeof manual.activo !== "boolean") errores.push("manual.activo: true o false.");
  manual.hora = Number(manual.hora);
  if (!Number.isInteger(manual.hora) || manual.hora < 0 || manual.hora > 23) errores.push("manual.hora: la hora de la noche, un entero de 0 a 23 (hora de Bogotá).");
  if (typeof manual.repo !== "string" || !manual.repo.trim()) errores.push("manual.repo: el nombre del repo (en repos) que tiene el manual.");

  const boveda = { ...BOVEDA_POR_DEFECTO, ...(datos.boveda ?? {}) };
  if (boveda.ruta !== null && (typeof boveda.ruta !== "string" || !boveda.ruta.trim())) errores.push('boveda.ruta: la carpeta de la bóveda, por ejemplo "D:/Magilus" (o null para apagar).');
  boveda.cadaSegundos = Number(boveda.cadaSegundos);
  if (!Number.isFinite(boveda.cadaSegundos) || boveda.cadaSegundos < 10) errores.push("boveda.cadaSegundos: segundos, 10 o más.");

  // La bitácora de incidentes (24-nov-2026, bitacora.mjs): cada subida que falla deja una línea en `rutaEnBoveda` (dentro de la
  // bóveda; sin boveda.ruta solo queda la copia de <carpetaTrabajo>/incidentes). `entradasEnPrompt`: cuántas lee quien construye.
  const bitacora = { ...BITACORA_POR_DEFECTO, ...(datos.bitacora ?? {}) };
  if (problemaDeRuta(bitacora.rutaEnBoveda)) errores.push(`bitacora.rutaEnBoveda: la ruta del archivo .md dentro de la bóveda, por ejemplo "${BITACORA_POR_DEFECTO.rutaEnBoveda}" (${problemaDeRuta(bitacora.rutaEnBoveda)}).`);
  bitacora.entradasEnPrompt = Number(bitacora.entradasEnPrompt);
  if (!Number.isInteger(bitacora.entradasEnPrompt) || bitacora.entradasEnPrompt < 0) errores.push("bitacora.entradasEnPrompt: cuántas entradas, un entero de 0 o más.");

  const auto = { ...AUTOACTUALIZAR_POR_DEFECTO, ...(datos.autoactualizar ?? {}) };
  if (typeof auto.activo !== "boolean") errores.push("autoactualizar.activo: true o false.");
  auto.cadaMinutos = Number(auto.cadaMinutos);
  if (!Number.isFinite(auto.cadaMinutos) || auto.cadaMinutos < 1) errores.push("autoactualizar.cadaMinutos: minutos, 1 o más.");
  for (const campo of ["rama", "remoto"]) {
    if (typeof auto[campo] !== "string" || !/^[\w./-]+$/.test(auto[campo])) errores.push(`autoactualizar.${campo}: un nombre de git.`);
  }

  const nube = { ...NUBE_POR_DEFECTO, ...(datos.nube ?? {}) };
  if (typeof nube.activa !== "boolean") errores.push("nube.activa: true o false.");
  for (const campo of ["maxTareas", "maxArchivosChica"]) {
    nube[campo] = Number(nube[campo]);
    if (!Number.isFinite(nube[campo]) || nube[campo] < 1) errores.push(`nube.${campo}: un número, 1 o más.`);
  }
  for (const campo of ["vigilarCadaSegundos", "esperaMinutos", "sinSenalMinutos", "verificarMinutos", "lanzarMinutos"]) {
    nube[campo] = Number(nube[campo]);
    if (!Number.isFinite(nube[campo]) || nube[campo] <= 0) errores.push(`nube.${campo}: un número, más de 0.`);
  }
  // Sin señal no se espera más que la espera entera: si se pone más, vale la espera.
  if (Number.isFinite(nube.sinSenalMinutos) && Number.isFinite(nube.esperaMinutos)) nube.sinSenalMinutos = Math.min(nube.sinSenalMinutos, nube.esperaMinutos);
  // El CRM da 12 tarjetas a la vez entre aizen1 y la nube: más que eso lo recorta en silencio y contesta "ocupado".
  if (nube.activa === true && Number.isFinite(maxParalelo) && maxParalelo + nube.maxTareas > 12) {
    errores.push(`maxParalelo (${maxParalelo}) + nube.maxTareas (${nube.maxTareas}) no pueden pasar de 12: es lo que da el CRM a la vez entre aizen1 y la nube.`);
  }
  // Los puestos de la nube de cada proyecto (repos.<repo>.cuposNube) no pueden sumar más que el tope de la nube.
  {
    const suma = Object.values(repos).reduce((total, repo) => total + (repo?.cuposNube ?? 0), 0);
    if (Number.isFinite(nube.maxTareas) && suma > nube.maxTareas) {
      const detalle = Object.values(repos).filter((repo) => repo?.cuposNube).map((repo) => `${repo.clave} ${repo.cuposNube}`).join(", ");
      errores.push(`repos.*.cuposNube suman ${suma} (${detalle}) y no pueden pasar de nube.maxTareas (${nube.maxTareas}).`);
    }
  }
  if (!["auto", "sin-terminal", "pty"].includes(nube.terminal)) errores.push('nube.terminal: "auto", "sin-terminal" o "pty".');
  if (typeof nube.confiarEnResultado !== "boolean") errores.push("nube.confiarEnResultado: true o false.");
  if (typeof nube.todoEnLaNube !== "boolean") errores.push("nube.todoEnLaNube: true o false.");
  if (typeof nube.chequeoPrevio !== "boolean") errores.push("nube.chequeoPrevio: true o false.");
  nube.sinAccesoMinutos = Number(nube.sinAccesoMinutos);
  if (!Number.isFinite(nube.sinAccesoMinutos) || nube.sinAccesoMinutos < 0) errores.push("nube.sinAccesoMinutos: minutos, 0 o más.");
  let comandoGh = ["gh"];
  let comandoClaudeNube = null;
  try {
    comandoGh = comando(nube.comandoGh, "nube.comandoGh") ?? ["gh"];
    comandoClaudeNube = comando(nube.comandoClaude, "nube.comandoClaude");
  } catch (error) {
    errores.push(error.message);
  }
  const entornoNube = {};
  for (const [nombre, valor] of Object.entries(nube.entorno ?? {})) {
    if (!/^[A-Z][A-Z0-9_]*$/.test(nombre) || typeof valor !== "string") errores.push(`nube.entorno.${nombre}: NOMBRE_EN_MAYUSCULAS con un texto.`);
    else entornoNube[nombre] = valor;
  }

  const motores = { ...MOTORES_POR_DEFECTO, ...(datos.motores ?? {}) };
  for (const paso of ["planear", "construir"]) {
    if (!MOTORES.includes(motores[paso])) errores.push(`motores.${paso}: "claude" o "codex".`);
  }
  if (![...MOTORES, "ninguno"].includes(motores.revisar)) errores.push('motores.revisar: "claude", "codex" o "ninguno".');
  if (typeof motores.respaldoClaude !== "boolean") errores.push("motores.respaldoClaude: true o false.");
  if (typeof motores.respaldoCodex !== "boolean") errores.push("motores.respaldoCodex: true o false.");
  const modelos = { ...MODELOS_POR_DEFECTO, ...(datos.modelos ?? {}) };
  for (const paso of Object.keys(MODELOS_POR_DEFECTO)) {
    if (typeof modelos[paso] !== "string" || !/^[\w.:-]+$/.test(modelos[paso])) errores.push(`modelos.${paso}: un nombre de modelo ("opus", "sonnet" o el id completo).`);
  }
  // 29-oct-2026: cambios de modelo con fecha (modelos.mjs: cambiosDeModeloConFecha). Fecha ISO, paso conocido y modelo no vacío.
  const conFecha = cambiosDeModeloConFecha(datos.modelos?.desde);
  errores.push(...conFecha.errores);
  // 11-dic-2026: la regla de qué modelo planea (modelos.mjs: modeloDelPlan). Todos son interruptores true/false.
  const planeacion = { ...PLANEACION_POR_DEFECTO, ...(datos.planeacion ?? {}) };
  for (const campo of Object.keys(PLANEACION_POR_DEFECTO)) {
    if (typeof planeacion[campo] !== "boolean") errores.push(`planeacion.${campo}: true o false.`);
  }
  const pausaLimiteCodexMinutos = datos.pausaLimiteCodexMinutos === undefined ? 30 : Number(datos.pausaLimiteCodexMinutos);
  if (!Number.isFinite(pausaLimiteCodexMinutos) || pausaLimiteCodexMinutos < 1) errores.push("pausaLimiteCodexMinutos: minutos, 1 o más.");
  const umbralClaude = datos.umbralClaude === undefined ? 80 : Number(datos.umbralClaude);
  if (!Number.isFinite(umbralClaude) || umbralClaude < 1 || umbralClaude > 100) errores.push("umbralClaude: un porcentaje de 1 a 100.");
  // La pausa por uso (26-oct-2026, pausa-uso.mjs): al llegar al umbral (50 a 95 %) todo se detiene. El interruptor y el umbral
  // del panel (que llegan en la respuesta del latido) mandan sobre esto; esto es lo que vale si el CRM no contesta.
  const pausaUso = { activa: true, umbral: umbralClaude, cercaDesde: 70, vigilarCercaMinutos: 2, ...(datos.pausaUso ?? {}) };
  if (typeof pausaUso.activa !== "boolean") errores.push("pausaUso.activa: true o false.");
  if (!Number.isFinite(Number(pausaUso.umbral)) || Number(pausaUso.umbral) < 50 || Number(pausaUso.umbral) > 95) errores.push("pausaUso.umbral: un porcentaje de 50 a 95.");
  for (const campo of ["cercaDesde", "vigilarCercaMinutos"]) {
    if (!Number.isFinite(Number(pausaUso[campo])) || Number(pausaUso[campo]) <= 0) errores.push(`pausaUso.${campo}: un número, más de 0.`);
  }
  let comandoCodex = ["codex"];
  try {
    comandoCodex = comando(datos.comandoCodex, "comandoCodex") ?? ["codex"];
  } catch (error) {
    errores.push(error.message);
  }

  // Perro guardián (27-oct-2026): lanzador.mjs reinicia el Coordinador si la marca de vida (vivo.json) no se mueve en estos minutos.
  const perroGuardianMinutos = datos.perroGuardianMinutos === undefined ? 10 : Number(datos.perroGuardianMinutos);
  if (!Number.isFinite(perroGuardianMinutos) || perroGuardianMinutos < 0) errores.push("perroGuardianMinutos: minutos sin marca de vida antes de que el lanzador reinicie (0 = apagado).");

  // Solo el área permitida (10-nov-2026, lib/area-permitida.mjs): ids de la tarjeta Área y de su tablero. Sin ellas, todo el tablero como antes.
  const idDeTarjeta = (clave, queEs) => {
    const valor = datos[clave];
    if (valor === undefined || valor === null || valor === "") return null;
    if (typeof valor !== "string" || !/^[A-Za-z0-9_-]{20,64}$/.test(valor.trim())) {
      errores.push(`${clave}: el id ${queEs} (por ejemplo "cmwbcu28700b732qmru2nd890"), o quítala para tomar de todo el tablero.`);
      return null;
    }
    return valor.trim();
  };
  const areaPermitidaId = idDeTarjeta("areaPermitidaId", "de la tarjeta Área de la que cuelgan las tarjetas que se toman");
  const tableroId = idDeTarjeta("tableroId", "del tablero de esa área");

  if (errores.length) throw new Error(`La configuración tiene problemas:\n- ${errores.join("\n- ")}`);

  return {
    perroGuardianMinutos,
    areaPermitidaId,
    tableroId,
    urlCrm,
    claveTrabajador,
    carpetaTrabajo,
    repos,
    ssh,
    maxParalelo,
    nube: {
      activa: nube.activa,
      maxTareas: Math.floor(nube.maxTareas),
      maxArchivosChica: Math.floor(nube.maxArchivosChica),
      vigilarCadaSegundos: nube.vigilarCadaSegundos,
      esperaMinutos: nube.esperaMinutos,
      sinSenalMinutos: nube.sinSenalMinutos,
      verificarMinutos: nube.verificarMinutos,
      lanzarMinutos: nube.lanzarMinutos,
      terminal: nube.terminal,
      confiarEnResultado: nube.confiarEnResultado,
      todoEnLaNube: nube.todoEnLaNube,
      chequeoPrevio: nube.chequeoPrevio,
      sinAccesoMinutos: nube.sinAccesoMinutos,
      comandoGh,
      comandoClaude: comandoClaudeNube,
      entorno: entornoNube,
    },
    limites,
    manual: { activo: manual.activo, hora: manual.hora, repo: manual.repo },
    boveda: { ruta: typeof boveda.ruta === "string" ? path.resolve(base, boveda.ruta.trim()) : null, cadaSegundos: boveda.cadaSegundos },
    bitacora: { rutaEnBoveda: bitacora.rutaEnBoveda, entradasEnPrompt: bitacora.entradasEnPrompt },
    autoactualizar: { activo: auto.activo, cadaMinutos: auto.cadaMinutos, rama: auto.rama, remoto: auto.remoto },
    colaPesada: { maximo: colaPesada.maximo, esperaMaximaMinutos: colaPesada.esperaMaximaMinutos },
    medir: { activo: medir.activo, puntosGrande: medir.puntosGrande, puntosDudosa: medir.puntosDudosa, consultaHaiku: medir.consultaHaiku },
    topeDeIntentosReales,
    dependencia: { maximoSueltasSinIntento: dependencia.maximoSueltasSinIntento, reintentosDeLaLlamada: dependencia.reintentosDeLaLlamada },
    recogerErrores: { activo: recoger.activo, maximoPorDia: recoger.maximoPorDia, maximoPorTarjeta: recoger.maximoPorTarjeta },
    repetidas: { igualPalabras: repetidas.igualPalabras, posibleSinArchivo: repetidas.posibleSinArchivo, posibleConArchivo: repetidas.posibleConArchivo, dias: repetidas.dias },
    candadoDeBuild: { esperaSegundos: candadoDeBuild.esperaSegundos, maximoEsperas: candadoDeBuild.maximoEsperas },
    partir: { archivosMinimos: partir.archivosMinimos, archivosAntes: partir.archivosAntes, archivosConMigracion: partir.archivosConMigracion },
    atasco: { minutos: atasco.minutos, revisarCadaSegundos: atasco.revisarCadaSegundos, cpuMinimaSegundos: atasco.cpuMinimaSegundos },
    reparar: { diagnosticoConClaude: reparar.diagnosticoConClaude, diagnosticoMinutos: reparar.diagnosticoMinutos, maximoReparaciones: reparar.maximoReparaciones, pararSiMismaCausa: reparar.pararSiMismaCausa },
    revision: { activa: revision.activa, vueltas: revision.vueltas },
    comandoClaude: comando(datos.comandoClaude, "comandoClaude") ?? ["claude"],
    comandoCodex,
    motores: {
      planear: motores.planear,
      construir: motores.construir,
      revisar: motores.revisar === "ninguno" ? null : motores.revisar,
      respaldoClaude: motores.respaldoClaude,
      respaldoCodex: motores.respaldoCodex,
    },
    planeacion: Object.fromEntries(Object.keys(PLANEACION_POR_DEFECTO).map((campo) => [campo, planeacion[campo]])),
    modelos: { ...Object.fromEntries(Object.keys(MODELOS_POR_DEFECTO).map((paso) => [paso, modelos[paso]])), desde: conFecha.desde },
    pausaLimiteCodexMinutos,
    umbralClaude,
    pausaUso: { activa: pausaUso.activa, umbral: Number(pausaUso.umbral), cercaDesde: Number(pausaUso.cercaDesde), vigilarCercaMinutos: Number(pausaUso.vigilarCercaMinutos) },
    // Cada cuánto se mira el uso del plan de Claude (`claude -p /usage`). 0 = no se mira.
    vigilarUsoMinutos: datos.vigilarUsoMinutos === undefined ? 5 : Math.max(0, Number(datos.vigilarUsoMinutos) || 0),
    herramientasPermitidas: lista(datos.herramientasPermitidas).length ? datos.herramientasPermitidas : HERRAMIENTAS_PERMITIDAS,
    herramientasProhibidas: [...new Set([...HERRAMIENTAS_PROHIBIDAS, ...lista(datos.herramientasProhibidas)])],
    tiempos: { ...TIEMPOS_POR_DEFECTO, ...(datos.tiempos ?? {}) },
    // 24-nov-2026 (lib/sesion-claude.mjs): con la sesión de Claude vencida, cada cuántos minutos se vuelve a revisar.
    sesionClaude: { revisarMinutos: minutosPositivos(datos.sesionClaude?.revisarMinutos, 3) },
    // 18-nov-2026 (lib/sin-latido.mjs): cada cuánto se mira si las tarjetas tomadas siguen vivas y cuántos minutos sin señal es "sesión muerta".
    sinLatido: {
      revisarCadaMinutos: minutosPositivos(datos.sinLatido?.revisarCadaMinutos, 15),
      minutosSinSenal: minutosPositivos(datos.sinLatido?.minutosSinSenal, 30),
    },
    git: {
      nombre: typeof datos.git?.nombre === "string" ? datos.git.nombre : "Coordinador Tablero IA",
      correo: typeof datos.git?.correo === "string" ? datos.git.correo : "gestionmagilus@gmail.com",
    },
  };
}

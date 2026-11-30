// REVISAR SOLO LA SESIÓN DE LA NUBE (29-nov-2026, parte 1 de «revisar solo la sesión de la nube antes de preguntarle al dueño»).
// Cuando una construcción en la nube falla con la categoría `nube_sin_resultado` (no dio señal, no dejó commit o se quedó sin el
// commit "resultado:"), el Coordinador junta él mismo lo que se puede leer desde aizen1 y escribe la causa en una frase:
//   - los commits de la rama en GitHub (commitsDeLaRama, de nube.mjs);
//   - el archivo de depuración del lanzamiento (`<cwd>.debug-nube.log`, archivoDeDepuracion), sus últimas líneas;
//   - la corrida del workflow de la rama (`gh run list`), si hay uno.
// SOLO LEE. No usa `claude --teleport` ni tareas en segundo plano. Nunca lanza error y nunca inventa una causa.
//
// La `causa` es una FRASE FIJA por paso (sin horas, SHAs ni links): así `esLaMismaCausa` y `causaParaComparar` de diagnostico.mjs
// reconocen que la causa se repite. Lo que cambia de un caso a otro (último commit, hora, líneas de depuración) va en `detalle`.
import fs from "node:fs";
import { archivoDeDepuracion, commitsDeLaRama, esCommitDeInicio, lineaSinRepo, repoDeGithub } from "./nube.mjs";
import { correr, ultimasLineas } from "./procesos.mjs";

/** Los pasos en que se puede haber quedado la sesión, cada uno con su frase fija (que nombra el paso). */
export const CAUSAS_DE_LA_NUBE = {
  nunca_lanzo: "Paso nunca_lanzo: no dejó ni un commit ni registro; no hay más que leer desde aizen1",
  sin_repo: "Paso sin_repo: la sesión se lanzó sin el repo conectado y no pudo subir su rama",
  sin_senal: "Paso sin_senal: la sesión se lanzó (hay registro) pero no dejó ni un commit en la rama",
  solo_inicio: 'Paso solo_inicio: la sesión dejó el commit "inicio:" y nada más',
  sin_resultado: 'Paso sin_resultado: la sesión dejó commits pero no el commit "resultado:"',
  // GitHub no contestó y tampoco hay registro del lanzamiento: se dice qué no se pudo leer, no se adivina.
  no_se_pudo_leer: "Paso no_se_pudo_leer: no se pudo leer GitHub y no hay registro del lanzamiento",
};

const LINEAS_DE_DEPURACION = 15;
const LARGO_DE_UNA_LINEA = 300;

const primeraLinea = (texto) => String(texto ?? "").split(/\r?\n/).find((linea) => linea.trim())?.trim().slice(0, 200) ?? "";

/** Las últimas líneas del archivo de depuración del lanzamiento: { texto, lineas } o null si no hay archivo (o está vacío). */
function leerDepuracion(cwd) {
  if (!cwd) return null;
  let texto;
  try {
    texto = fs.readFileSync(archivoDeDepuracion(cwd), "utf8");
  } catch {
    return null;
  }
  if (!texto.trim()) return null;
  const lineas = texto.split(/\r?\n/).filter((linea) => linea.trim()).slice(-LINEAS_DE_DEPURACION).map((linea) => linea.slice(0, LARGO_DE_UNA_LINEA));
  return { texto, lineas };
}

/** La punta de la rama en el remoto (sha) o null si la rama no está. Lanza si git no pudo consultar. */
async function leerPunta(contexto, repo, rama) {
  const resultado = await correr(["git", "ls-remote", "--heads", repo.remoto, `refs/heads/${rama}`], { cwd: repo.ruta, timeoutMs: 60_000, senal: contexto.senal });
  if (resultado.codigo !== 0) throw new Error(ultimasLineas(`${resultado.errores}\n${resultado.salida}`, 3) || `git salió con código ${resultado.codigo}`);
  return resultado.salida.trim().split(/\s+/)[0] || null;
}

/** La corrida más nueva del workflow de la rama (gh run list): una línea de texto, "" si no hay workflow o null si no se pudo leer. */
async function leerCorrida(contexto, repo, rama) {
  const { config, senal } = contexto;
  const github = await repoDeGithub(repo);
  const comando = [...config.nube.comandoGh, "run", "list", "--repo", github, "--branch", rama, "--limit", "1", "--json", "workflowName,status,conclusion"];
  const resultado = await correr(comando, { cwd: repo.ruta, timeoutMs: 60_000, senal });
  if (resultado.codigo !== 0) throw new Error(ultimasLineas(`${resultado.errores}\n${resultado.salida}`, 3) || `gh salió con código ${resultado.codigo}`);
  const corridas = JSON.parse(resultado.salida.trim() || "[]");
  const corrida = Array.isArray(corridas) ? corridas[0] : null;
  if (!corrida) return "";
  return `${corrida.workflowName ?? "workflow"}: ${corrida.status ?? "?"}${corrida.conclusion ? ` (${corrida.conclusion})` : ""}`;
}

/**
 * Junta lo que se puede leer de la sesión de la nube y dice en qué paso se quedó.
 *   contexto  { config, senal }; repo: el repo del tablero; rama: la rama de la tarjeta
 *   opciones  cwd (el worktree del lanzamiento: de él sale el archivo de depuración), inicio (ms: cuándo empezó la espera),
 *             vistos (Set de SHAs que ya estaban en la rama antes de lanzar: no son de la sesión),
 *             commits (29-nov-2026: los que ya leyó la espera; así no vuelve a leer GitHub ni dice algo distinto de lo que vio ella)
 * Devuelve { paso, causa, detalle, leido, noSePudoLeer }. NUNCA lanza error.
 */
export async function revisarLaNube(contexto, repo, rama, { cwd = null, inicio = null, vistos = null, commits: leidos = null } = {}) {
  const leido = [];
  const noSePudoLeer = [];
  try {
    // 1. Los commits de la rama.
    let commits = [];
    let errorDeGithub = null;
    try {
      if (Array.isArray(leidos)) commits = leidos;
      else {
        const respuesta = await commitsDeLaRama(contexto, repo, rama);
        commits = respuesta.commits ?? [];
        errorDeGithub = respuesta.error ?? null;
      }
    } catch (error) {
      errorDeGithub = error?.message ?? String(error);
    }
    // gh responde 404 cuando la rama no está en GitHub: eso es un dato (rama inexistente), no una lectura fallida.
    const ramaInexistente = Boolean(errorDeGithub) && /\bnot found\b|\b404\b/i.test(errorDeGithub);
    if (errorDeGithub && !ramaInexistente) noSePudoLeer.push(`GitHub: ${primeraLinea(errorDeGithub)}`);
    else if (ramaInexistente) leido.push("la rama no está en GitHub");
    else leido.push(`commits de la rama (${commits.length})`);
    const nuevos = vistos instanceof Set ? commits.filter((commit) => !vistos.has(commit.sha)) : commits;

    // 2. El archivo de depuración del lanzamiento.
    const depuracion = leerDepuracion(cwd);
    if (depuracion) leido.push(`depuración del lanzamiento (${depuracion.lineas.length} líneas)`);
    else leido.push("sin archivo de depuración");

    // 3. La corrida del workflow (si hay uno). Una falla de esta lectura no cambia el paso.
    let corrida = "";
    if (!errorDeGithub) {
      try {
        corrida = await leerCorrida(contexto, repo, rama);
        if (corrida) leido.push("corrida del workflow");
      } catch (error) {
        noSePudoLeer.push(`workflow: ${primeraLinea(error?.message ?? error)}`);
      }
    }

    // 3b. La punta de la rama en el remoto (git ls-remote). 29-nov-2026 (T-1126): un commit de la sesión puede estar en la rama y no
    // salir en la consulta de la API; "nunca_lanzo" solo si de verdad no hay nada nuevo. Una falla de esta lectura no cambia el paso.
    let puntaNueva = null;
    if (!nuevos.length && vistos instanceof Set && repo.remoto) {
      try {
        const punta = await leerPunta(contexto, repo, rama);
        if (punta && !vistos.has(punta)) {
          puntaNueva = punta;
          leido.push("punta de la rama (git ls-remote)");
        }
      } catch (error) {
        noSePudoLeer.push(`git ls-remote: ${primeraLinea(error?.message ?? error)}`);
      }
    }

    // 4. El paso.
    const sinRepo = depuracion ? lineaSinRepo(depuracion.texto) : null;
    const conInicio = nuevos.some((commit) => esCommitDeInicio(commit.mensaje));
    const otros = nuevos.filter((commit) => !esCommitDeInicio(commit.mensaje));
    let paso;
    if (sinRepo) paso = "sin_repo";
    else if (errorDeGithub && !ramaInexistente) paso = depuracion ? "sin_senal" : "no_se_pudo_leer";
    else if (!nuevos.length) paso = depuracion || puntaNueva ? "sin_senal" : "nunca_lanzo";
    else if (conInicio && !otros.length) paso = "solo_inicio";
    else paso = "sin_resultado";
    // Una causa del tablero no cambia por hora ni SHA: lo variable solo va en el detalle.
    const causa = CAUSAS_DE_LA_NUBE[paso];

    const detalle = [];
    if (inicio) detalle.push(`Espera de ${Math.max(0, Math.round((Date.now() - inicio) / 60_000))} min.`);
    if (ramaInexistente) detalle.push(`La rama ${rama} no está en GitHub.`);
    if (puntaNueva) detalle.push(`La punta de la rama en GitHub (${puntaNueva.slice(0, 7)}) no es un commit de main: la sesión sí subió algo.`);
    if (nuevos.length) detalle.push(`Último commit de la sesión: ${String(nuevos[0].sha).slice(0, 7)} ${primeraLinea(nuevos[0].mensaje)}`);
    if (corrida) detalle.push(`Workflow: ${corrida}.`);
    if (sinRepo) detalle.push(`Depuración: ${sinRepo}`);
    if (depuracion) detalle.push(`Últimas líneas de la depuración:\n${depuracion.lineas.join("\n")}`);
    for (const falla of noSePudoLeer) detalle.push(`No se pudo leer ${falla}`);
    return { paso, causa, detalle: detalle.join("\n"), leido, noSePudoLeer };
  } catch (error) {
    // Nunca lanza: si algo inesperado falla, la causa lo dice con honestidad.
    const motivo = primeraLinea(error?.message ?? error);
    return {
      paso: "no_se_pudo_leer",
      causa: CAUSAS_DE_LA_NUBE.no_se_pudo_leer,
      detalle: `La revisión falló: ${motivo}`,
      leido,
      noSePudoLeer: [...noSePudoLeer, `revisión: ${motivo}`],
    };
  }
}

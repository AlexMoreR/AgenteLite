// TARJETAS REPETIDAS (27-nov-2026; 29-nov-2026: «posible repetida» solo avisa y pregunta, nunca pone ERROR). Antes de planear, el
// Coordinador compara la tarjeta con las parecidas del mismo tablero y repo (crm.parecidas) y decide:
//   - ya-hecha: otra igual ya está HECHO y su commit está de verdad en main -> esta se cierra "Ya lo hizo T-X (commit abc1234)";
//   - esperar: la otra, igual, está en curso o subiendo -> flecha de espera;
//   - preguntar: casi igual a otra pendiente más vieja -> se planea y el plan empieza con "APROBAR PLAN: ESPERA TU SÍ — …: ¿T-Y repite a T-X?"
//     (UN aviso "necesita" al dueño; la tarjeta no se cierra);
//   - aviso: se parece, o la otra está en ERROR/FALLIDO -> el plan empieza con "Aviso: se parece a T-X (…); se siguió planeando."; sin WhatsApp;
//   - seguir: nada que hacer. También si el CRM ya la marcó (yaMarcada) o su plan ya trae el aviso.
// Las partes de un mismo grupo («— parte N de M») nunca se comparan entre sí. NADA de aquí pone ERROR ni cierra como FALLIDO.
// La llama el bucle (bucle.mjs, procesar) justo antes de medir y planear. Si algo falla, la tarjeta se planea igual.
import { archivosDeTexto, archivosDelPlan, noChoca } from "./choques.mjs";
import { REPETIDAS_POR_DEFECTO } from "./config.mjs";
import { palabrasDelTitulo } from "./git.mjs";
import { commitEstaEnMain } from "./etapas.mjs";

/** Los estados en que la otra ya está trabajándose: no se cierra nada, se espera. */
const ESTADOS_EN_MARCHA = new Set(["EN_CURSO", "POR_REVISAR", "SUBIENDO"]);
/** Los estados "pendientes" (esperan a hacerse): solo con estos se le pregunta al dueño. Los demás (p. ej. IDEA) solo dejan aviso. */
const ESTADOS_PENDIENTES = new Set(["POR_APROBAR", "APROBADO", "PLANEANDO", "PLAN_LISTO", "PLAN_APROBADO"]);
/** Los estados terminados mal: con la otra aquí solo se deja el aviso. */
const ESTADOS_CON_FALLA = new Set(["ERROR", "FALLIDO"]);

const MARCA_SUFIJO = /\s*[—–-]\s*parte\s+\d+\s+de\s+\d+\s*$/i;
const MARCA_PREFIJO = /^\s*parte\s+\d+(\s+de\s+\d+)?\s*[:.\-—–]\s*/i;
const sinTildes = (texto) => String(texto ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "");

/** El título sin la marca de grupo: «— parte N de M» al final o «Parte N:» al comienzo. */
function quitarGrupo(titulo) {
  return String(titulo ?? "").replace(MARCA_SUFIJO, "").replace(MARCA_PREFIJO, "").trim();
}
const tieneMarcaDeGrupo = (titulo) => MARCA_SUFIJO.test(String(titulo ?? "")) || MARCA_PREFIJO.test(String(titulo ?? ""));

/** El título sin tildes, en minúscula, sin signos ni prefijos "Parte N", "parte N de M" ni "T-123". */
export function normalizarTitulo(titulo) {
  return sinTildes(quitarGrupo(titulo))
    .toLowerCase()
    .replace(/\bt-\d+\b/g, " ")
    .replace(/\bparte\s+\d+(\s+de\s+\d+)?\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * ¿Son partes (hijas o primas) del mismo grupo? Las dos traen la marca «parte N de M» y, sin ella, el mismo título.
 * Regla pura: esa pareja se salta, nunca se marca. Acepta títulos o tarjetas ({ titulo }).
 */
export function mismoGrupo(a, b) {
  const ta = typeof a === "string" ? a : a?.titulo;
  const tb = typeof b === "string" ? b : b?.titulo;
  if (!tieneMarcaDeGrupo(ta) || !tieneMarcaDeGrupo(tb)) return false;
  const base = normalizarTitulo(ta);
  return base !== "" && base === normalizarTitulo(tb);
}

/** Los archivos que nombra la tarjeta (en el detalle y en el plan), sin los que nunca cuentan (manual, notas de cambios). */
function archivosDeLaTarjeta(tarjeta) {
  const rutas = [...archivosDeTexto(String(tarjeta?.detalle ?? "")), ...archivosDelPlan(tarjeta?.plan)];
  return new Set(rutas.filter((ruta) => !noChoca(ruta, [])));
}

const porcentaje = (fraccion) => `${Math.round(fraccion * 100)} %`;

/**
 * Compara dos tarjetas ({ titulo, detalle, plan }). -> { nivel: "igual" | "posible" | "distinta", porque }
 * - igual: el mismo título (sin el prefijo del grupo), o al menos `igualPalabras` del título y los mismos archivos;
 * - posible: `posibleSinArchivo` del título, o `posibleConArchivo` con un archivo en común.
 * El % de palabras se mide en las dos direcciones y vale el menor (así un título corto dentro de uno largo no basta).
 */
export function compararTarjetas(a, b, umbrales = REPETIDAS_POR_DEFECTO) {
  const u = { ...REPETIDAS_POR_DEFECTO, ...(umbrales ?? {}) };
  const titulo = normalizarTitulo(a?.titulo);
  if (titulo && titulo === normalizarTitulo(b?.titulo)) return { nivel: "igual", porque: "el título es el mismo" };
  const palabrasA = new Set(palabrasDelTitulo(titulo));
  const palabrasB = new Set(palabrasDelTitulo(normalizarTitulo(b?.titulo)));
  if (!palabrasA.size || !palabrasB.size) return { nivel: "distinta", porque: "títulos sin palabras para comparar" };
  const comunes = [...palabrasA].filter((palabra) => palabrasB.has(palabra)).length;
  const fraccion = Math.min(comunes / palabrasA.size, comunes / palabrasB.size);
  const archivosA = archivosDeLaTarjeta(a);
  const archivosB = archivosDeLaTarjeta(b);
  const enComun = [...archivosB].filter((ruta) => archivosA.has(ruta));
  const mismosArchivos = archivosA.size > 0 && archivosA.size === archivosB.size && enComun.length === archivosA.size;
  const conArchivo = enComun.length ? ` y los dos nombran ${enComun[0]}` : "";
  const detalle = `comparten ${porcentaje(fraccion)} de las palabras del título${conArchivo}`;
  if (fraccion >= u.igualPalabras && mismosArchivos) return { nivel: "igual", porque: detalle };
  if (fraccion >= u.posibleSinArchivo) return { nivel: "posible", porque: detalle };
  if (enComun.length && fraccion >= u.posibleConArchivo) return { nivel: "posible", porque: detalle };
  return { nivel: "distinta", porque: "no se parecen" };
}

const codigo = (numero) => `T-${numero}`;
const numeroDe = (tarjeta) => (Number.isFinite(Number(tarjeta?.numero)) ? Number(tarjeta.numero) : null);

/** Cuánto pesa cada decisión cuando hay varias parecidas: gana la más fuerte. */
const PESO = { "ya-hecha": 5, preguntar: 4, esperar: 3, aviso: 2, seguir: 1 };

/**
 * Qué hacer con `tarjeta` según sus `parecidas` (las de crm.parecidas). Nunca hay una acción que cierre como repetida ni ponga ERROR.
 *   - yaMarcada (el CRM ya la marcó) o el plan de la tarjeta ya trae «Aviso: se parece a T-» -> "seguir";
 *   - la otra está HECHO, es igual y su commit está en main -> "ya-hecha" (sin commit en main, esa otra no cuenta);
 *   - la otra, igual, EN_CURSO, POR_REVISAR o SUBIENDO -> "esperar";
 *   - la otra, igual, pendiente y con número menor -> "preguntar" (si la otra es la nueva, "seguir");
 *   - cualquier otro parecido (posible, o la otra en ERROR/FALLIDO, o sin números para saber cuál es la vieja) -> "aviso".
 * Se saltan las parejas de resultado.repetidasRevisadas y las del mismo grupo. -> { accion, otra?, linea?, motivo, commit? }
 */
export async function decidirRepetida({ tarjeta, parecidas, repo, config, yaMarcada = false }) {
  if (yaMarcada) return { accion: "seguir", motivo: "el CRM ya la marcó" };
  if (/Aviso: se parece a T-/.test(String(tarjeta?.plan ?? ""))) return { accion: "seguir", motivo: "el plan ya trae el aviso" };
  const umbrales = config?.repetidas ?? REPETIDAS_POR_DEFECTO;
  const revisadas = new Set((tarjeta?.resultado?.repetidasRevisadas ?? []).map(Number));
  const miNumero = numeroDe(tarjeta);
  let mejor = { accion: "seguir", motivo: "ninguna tarjeta parecida" };
  for (const otra of parecidas ?? []) {
    const suNumero = numeroDe(otra);
    if (suNumero !== null && revisadas.has(suNumero)) continue;
    if (mismoGrupo(tarjeta, otra)) continue;
    const { nivel, porque } = compararTarjetas(tarjeta, otra, umbrales);
    if (nivel === "distinta") continue;
    const nombre = suNumero !== null ? codigo(suNumero) : `«${otra.titulo}»`;
    const aviso = { accion: "aviso", otra, linea: `Aviso: se parece a ${nombre} (${porque}); se siguió planeando.`, motivo: porque };
    let decision = null;
    if (nivel === "igual") {
      if (otra.estado === "HECHO") {
        // Si git falla con esta pareja, ese commit no cuenta y se sigue con las demás.
        const enMain = otra.commit ? await commitEstaEnMain(repo, otra.commit).catch(() => false) : false;
        if (enMain) {
          decision = { accion: "ya-hecha", otra, commit: otra.commit, linea: `Ya lo hizo ${nombre} (commit ${String(otra.commit).slice(0, 7)})`, motivo: porque };
        }
      } else if (ESTADOS_EN_MARCHA.has(otra.estado)) {
        decision = { accion: "esperar", otra, motivo: `${nombre} ya lo está haciendo (${otra.estado}): ${porque}` };
      } else if (ESTADOS_CON_FALLA.has(otra.estado)) {
        decision = aviso;
      } else if (ESTADOS_PENDIENTES.has(otra.estado) && suNumero !== null && miNumero !== null) {
        decision =
          suNumero < miNumero
            ? { accion: "preguntar", otra, linea: `¿${codigo(miNumero)} repite a ${nombre}?`, motivo: porque }
            : { accion: "seguir", otra, motivo: `${nombre} es más nueva: esta sigue` };
      } else {
        decision = aviso;
      }
    } else {
      decision = aviso;
    }
    if (decision && PESO[decision.accion] > PESO[mejor.accion]) mejor = decision;
  }
  return mejor;
}

/**
 * Revisa la tarjeta: pide las parecidas al CRM, decide y hace la llamada que corresponde.
 * -> { cerrada, esperar?: otraId, aviso?: "Aviso: …", preguntar?: "¿T-Y repite a T-X?" }
 * Solo "ya hecha" cambia algo en el CRM (crm.yaHecha). "Posible" y "casi igual" no cierran ni ponen ERROR: el bucle las escribe en el plan.
 * Todo va en try/catch: un CRM viejo sin la ruta, la red cortada o git que falla solo dejan un aviso y la tarjeta se planea igual.
 */
export async function revisarRepetidas({ crm, config, registro, repo }, tarjeta) {
  try {
    const respuesta = await crm.parecidas(tarjeta.id);
    const revisadas = Array.isArray(respuesta?.repetidasRevisadas) ? respuesta.repetidasRevisadas : [];
    const decision = await decidirRepetida({
      tarjeta: { ...tarjeta, resultado: { ...(tarjeta.resultado ?? {}), repetidasRevisadas: revisadas } },
      parecidas: Array.isArray(respuesta?.tarjetas) ? respuesta.tarjetas : [],
      repo,
      config,
      yaMarcada: respuesta?.yaMarcada === true,
    });
    if (decision.accion === "ya-hecha") {
      await crm.yaHecha(tarjeta.id, { commit: decision.commit, motivo: decision.linea, repetidaDe: decision.otra.id, etapa: "planear" });
      registro.info(`"${tarjeta.titulo}": ${decision.linea}; pasó a HECHO`);
      return { cerrada: true };
    }
    if (decision.accion === "preguntar") {
      registro.info(`"${tarjeta.titulo}": ${decision.linea} (${decision.motivo}); se planea y se le pregunta al dueño`);
      return { cerrada: false, preguntar: decision.linea };
    }
    if (decision.accion === "aviso") {
      registro.info(`"${tarjeta.titulo}": ${decision.linea}`);
      return { cerrada: false, aviso: decision.linea };
    }
    if (decision.accion === "esperar") {
      registro.info(`"${tarjeta.titulo}": ${decision.motivo}`);
      return { cerrada: false, esperar: decision.otra.id };
    }
    return { cerrada: false };
  } catch (error) {
    registro.aviso(`"${tarjeta?.titulo}": no se pudo revisar si está repetida (${String(error?.message ?? error).split("\n")[0]}); se planea igual`);
    return { cerrada: false };
  }
}

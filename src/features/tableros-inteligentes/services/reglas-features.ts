/*
  REGLA FEATURES (23-nov-2026, decisión de Alexander): lo que cuelga del área Features se aprueba, se construye y sube solo,
  en todas las zonas (dinero de Gestión, libro V3, bot de ventas, chats y Meta Ads), con UNA excepción: lo que suba presupuesto,
  prenda campañas o cree gasto nuevo en Meta Ads sigue esperando el sí de Alexander.

  Funciones puras, sin base ni Next (prueba: npm run test:features-auto-aprobar). Se mantienen: la bitácora (HistorialTarjeta),
  el riesgo escrito en cada tarjeta y la vigilancia de 30 minutos tras subir (con reversión sola si algo falla).

  PARA APAGARLO: poner FEATURES_AUTO_APROBAR en false (un solo lugar). Fuera de Features todo sigue igual.
*/

import { claveDeNombre } from "./reglas";
import { gastoDeclaradoEnElPlan, normalizar, preguntasAbiertasDelPlan, rutasDelTexto, seccionFinalDelPlan } from "./reglas-riesgo";

/** El interruptor de TODA la regla. false = todo como antes de esta regla. */
export const FEATURES_AUTO_APROBAR = true;

/** El tablero (Empresa Magilus) donde vive el área Features. Se usan ids, nunca nombres. */
export const TABLERO_DE_FEATURES_ID = "cmvg35cqq001i2io6q1hfwvio";
/** La tarjeta "Features" (T-736): todo lo que cuelga de ella, a cualquier profundidad, entra en la regla. */
export const TARJETA_AREA_FEATURES_ID = "cmwbcu28700b732qmru2nd890";

/** Lo que queda escrito en `despues.como` y `despues.regla` de la aprobación de la regla. */
export const COMO_REGLA_FEATURES = "regla-features";
/** "Vía" interna (solo en memoria) de una aprobación de la regla: deja arrancar en todas las zonas. */
export const VIA_REGLA_FEATURES = "automatica-features";

export const TEXTO_REGLA_FEATURES = "aprobado solo: la tarjeta cuelga de Features (regla del dueño 23-nov)";

/**
 * ¿Esta tarjeta cae en la regla? Debe ser del tablero de Features, tener un repo de código y colgar (a cualquier profundidad)
 * de la tarjeta Área Features. `ancestros` = sus madres de la más cercana a la más lejana (SQL_ANCESTROS).
 * Una tarjeta fuera de Features, o sin repo (no es de código, como T-266), nunca entra.
 */
export function esDeFeatures(
  datos: { tableroId: string; repo: string | null | undefined; ancestros: readonly string[] },
  activa: boolean = FEATURES_AUTO_APROBAR,
): boolean {
  if (!activa) return false;
  if (!datos.repo) return false;
  return datos.tableroId === TABLERO_DE_FEATURES_ID && datos.ancestros.includes(TARJETA_AREA_FEATURES_ID);
}

/* ──────────────────────────────────────────── toda Tarea nueva cae en Features (27-nov) ── */

/*
  El Coordinador solo toma lo que cuelga de Features. Las Tareas de desarrollo que se creaban sueltas (o en otra área) en el
  tablero de Features nadie las hacía. Regla (crearTarjeta, en el MCP y en la pantalla; ajustada el 27-nov): una Tarea nueva
  CON repo de desarrollo (gestion o aizencrm) en ese tablero queda dentro de Features sola, traiga o no padre, y conserva su
  área (la pedida, o la de la madre que se pidió). Si la madre pedida ya cuelga de Features, se respeta. Lo que no es
  desarrollo (una Tarea sin repo, una Idea o un Área) queda donde se pidió y sin aviso. Si una Tarea con repo no puede
  entrar a Features, se crea igual con AVISO_TAREA_FUERA_DE_FEATURES. Crear una tarjeta nunca falla por esta regla.
  Prueba: npm run test:tareas-a-features.
*/

/** La regla, escrita en un solo lugar: va en la descripción de crear_tarjeta y en las instrucciones del servidor MCP. */
export const REGLA_TAREAS_EN_FEATURES =
  "Todo pedido de desarrollo nuevo o corrección en Gestión o en el CRM, venga del área o de la persona que venga (SEO, ventas, marketing, Ingrid, otro agente), se crea como Tarea dentro del Área Desarrollos (T-736, antes llamada Features), con repo y con el área de donde vino: ahí queda en la tabla Desarrollos y el Coordinador lo construye solo. No lo dejes como Idea en otra área. Lo que no es de código (una idea de negocio, un trámite) queda donde se pidió.";

/** Lo que devuelve crear_tarjeta (aviso_features) cuando la Tarea no queda dentro de Features. */
export const AVISO_TAREA_FUERA_DE_FEATURES = "Esta Tarea no la va a tomar el Coordinador; muévela a Desarrollos (T-736).";

/** Lo que queda en la nota del historial de la creación cuando la regla la puso en Features. */
export const NOTA_PUESTA_EN_FEATURES = "puesta dentro de Features sola";

/** ¿Es el tipo Tarea? Por su nombre, con claveDeNombre (sin tildes ni mayúsculas), como lo distingue el tablero. */
export function esTipoTarea(tipo: { nombre: string } | string | null | undefined): boolean {
  const nombre = typeof tipo === "string" ? tipo : tipo?.nombre;
  return typeof nombre === "string" && claveDeNombre(nombre) === claveDeNombre("Tarea");
}

/** ¿Es el tipo Idea? Por su nombre, como esTipoTarea. */
export function esTipoIdea(tipo: { nombre: string } | string | null | undefined): boolean {
  const nombre = typeof tipo === "string" ? tipo : tipo?.nombre;
  return typeof nombre === "string" && claveDeNombre(nombre) === claveDeNombre("Idea");
}

/** Los repos de desarrollo: una Tarea con uno de estos es trabajo del Coordinador y va a Features. */
export const REPOS_DE_DESARROLLO = ["gestion", "aizencrm"] as const;

/** ¿Es un repo de desarrollo? Sin espacios ni mayúsculas (" AizenCRM " cuenta). */
export function esRepoDeDesarrollo(repo: string | null | undefined): boolean {
  if (typeof repo !== "string") return false;
  const limpio = repo.trim().toLowerCase();
  return (REPOS_DE_DESARROLLO as readonly string[]).includes(limpio);
}

/**
 * El padre de una tarjeta nueva: Features (TARJETA_AREA_FEATURES_ID) solo si es del tablero de Features, de tipo Tarea o Idea y
 * con repo de desarrollo, traiga o no padre (si la madre pedida ya está en Features, quien llama la deja). Desde el 28-nov-2026
 * (Alex: «todo pedido de desarrollo cae en un solo lugar, Desarrollos») también la Idea con repo: Features Solas la vuelve
 * Tarea y sigue sola. En cualquier otro caso (sin repo, Área, otro tablero o sin tipo) devuelve el padre que venía, o null.
 */
export function padreParaTareaNueva(datos: {
  tableroId: string;
  tipo: { nombre: string } | string | null | undefined;
  padreId: string | null | undefined;
  repo: string | null | undefined;
}): string | null {
  const padre = datos.padreId || null;
  const esDeDesarrollo = esTipoTarea(datos.tipo) || esTipoIdea(datos.tipo);
  if (datos.tableroId !== TABLERO_DE_FEATURES_ID || !esDeDesarrollo || !esRepoDeDesarrollo(datos.repo)) return padre;
  return TARJETA_AREA_FEATURES_ID;
}

/**
 * El área de una Tarea que la regla pasa a Features, en este orden: la pedida (si no viene vacía); si no, el área de la madre
 * que se pidió; si no, el título de esa madre cuando es de tipo Área; si no, null.
 */
export function areaAlMoverAFeatures(datos: {
  areaPedida: string | null | undefined;
  madre: { area: string | null | undefined; titulo: string | null | undefined; tipoNombre: string | null | undefined } | null;
}): string | null {
  const limpio = (texto: string | null | undefined) => (typeof texto === "string" && texto.trim() !== "" ? texto.trim() : null);
  const pedida = limpio(datos.areaPedida);
  if (pedida) return pedida;
  const madre = datos.madre;
  if (!madre) return null;
  const deLaMadre = limpio(madre.area);
  if (deLaMadre) return deLaMadre;
  if (typeof madre.tipoNombre === "string" && claveDeNombre(madre.tipoNombre) === claveDeNombre("Área")) return limpio(madre.titulo);
  return null;
}

/** ¿El padre (o alguna de sus madres, `ancestrosDelPadre` de SQL_ANCESTROS) es Features? */
export function padreEstaEnFeatures(padreId: string, ancestrosDelPadre: readonly string[]): boolean {
  return padreId === TARJETA_AREA_FEATURES_ID || ancestrosDelPadre.includes(TARJETA_AREA_FEATURES_ID);
}

/* ──────────────────────────────────────────── gasto de VERDAD en Meta Ads (excepción) ── */

/*
  El chequeo viejo marcaba "gasto en Meta Ads" por palabras sueltas del plan. T-845 y T-855 solo MENCIONABAN la regla
  ("sigue esperando si sube presupuesto...") y quedaron frenadas. Acá se mira lo que la tarjeta de verdad hace:
  1. una línea "GASTO EN META ADS: <algo>" que afirma un gasto (no "ninguno" ni una mención de la regla);
  2. una frase que ORDENA subir presupuesto / prender o crear campañas o anuncios / crear gasto (no una que la niega o habla de la regla);
  3. archivos de Meta Ads (pauta) que ESCRIBEN en Meta: presupuesto, campañas, anuncios, publicar, activar, crear.
*/

/** La frase habla de la regla o la niega: no es una orden de gastar. */
const MENCION_DE_LA_REGLA =
  /\b(regla\w*|excepcion\w*|chequeo\w*|revision de gasto|falso positivo\w*|detect\w*|menciona\w*|sigue(n)? (esperando|pidiendo)|queda(n)? (como hoy|esperando)|se mantiene\w*|espera(n)? (el |tu )?si|pide(n)? (el |tu )?si|no (se )?(sub\w*|tocar?\w*|prend\w*|cre\w*|activ\w*|gast\w*|cambi\w*|modific\w*|escrib\w*|publica\w*|aument\w*|mueve\w*|incluye\w*)|sin (sub\w*|toc\w*|prend\w*|cre\w*|activ\w*|gast\w*|cambi\w*|modific\w*|escrib\w*|publica\w*|presupuesto)|nunca|ni (sub\w*|prend\w*|cre\w*|activ\w*|gast\w*)|ningun\w*|evit\w*)\b/;

/**
 * Una ORDEN de gastar: un verbo que sube o crea (subir, aumentar, crear, activar, prender, lanzar, publicar) sobre el presupuesto,
 * el gasto, las campañas o los anuncios. Más estricta que las palabras sueltas de reglas-riesgo.ts: "el gasto en Meta Ads de ayer"
 * (leer) o "presupuesto" a secas (mencionar) no cuentan.
 */
const ORDEN_DE_GASTO =
  /\b((sub\w*|aument\w*|increment\w*|elev\w*|duplic\w*|ampli\w*|cambi\w*|modific\w*|ajust\w*|edit\w*|actualiz\w*|fij\w*|defin\w*|cre[ao]\w*|gener\w*|configur\w*) (el |los |la |las |un |una |nuevo |nueva |nuevos |nuevas |mas )*(presupuesto\w*|budget\w*|gasto\w*)|(activ\w*|encend\w*|prend\w*|lanz\w*|reanud\w*|publica\w*|cre[ao]\w*|duplic\w*) (las |los |la |el |una |un |nuevas? |nuevos? |todas? las |todos los )*(campan\w*|anuncio\w*|ads|conjunto\w*))\b/;

/** Las líneas que cuentan del texto: sin "FUERA DE ALCANCE" ni "CRITERIOS DE ACEPTACIÓN" (ahí se dice lo que NO se hace o cómo se prueba). */
function lineasQueCuentan(texto: string): string[] {
  const lineas = texto.replace(/\r\n/g, "\n").split("\n");
  const aparte = new Set<string>(
    [...seccionFinalDelPlan(texto, "fuera de alcance"), ...seccionFinalDelPlan(texto, "criterios de aceptacion"), ...seccionFinalDelPlan(texto, "preguntas abiertas")].map((l) => normalizar(l)),
  );
  // La nota que deja el CRM al aprobar sola (decisionDelCoordinador) repite las preguntas: tampoco cuenta.
  return lineas.filter((linea) => {
    const limpia = normalizar(linea.replace(/^[\s>*_#-]*(?:\d+[.)]\s*)?/, "").replace(/\*+/g, ""));
    return !aparte.has(limpia) && !limpia.startsWith("decision del coordinador");
  });
}

/** Archivo de Meta Ads (pauta) que ESCRIBE en Meta (presupuesto, campañas, anuncios): no los de lectura, pruebas ni documentos. */
const ARCHIVO_DE_META = /(^|\/)(pauta|meta-?ads|ads|anuncios)\//;
const NOMBRE_QUE_ESCRIBE = /(presupuesto|budget|campan|anuncio|adset|publicar|activar|prender|crear|escritur|escribir|mutacion|pausar|lanzar)/;
const NOMBRE_QUE_NO_ESCRIBE = /(lectura|leer|\.test\.|\.spec\.|check-|^readme|\.md$|\.mjs$|tipos?\b|types?\b)/;

/** Los archivos de la lista que escriben gasto en Meta Ads (cada uno tal cual). */
export function archivosQueGastanEnMeta(archivos: readonly string[]): string[] {
  return archivos.filter((ruta) => {
    const limpia = normalizar(String(ruta).replace(/\\/g, "/")).replace(/^\.\//, "");
    const nombre = limpia.split("/").pop() ?? "";
    return ARCHIVO_DE_META.test(limpia) && NOMBRE_QUE_ESCRIBE.test(nombre) && !NOMBRE_QUE_NO_ESCRIBE.test(nombre);
  });
}

/**
 * ¿Esto SUBE presupuesto, prende campañas o crea gasto nuevo en Meta Ads de verdad? Devuelve el motivo en una línea o null.
 * `plan`, `titulo`, `detalle` y `esperaPor` son texto libre (se ignoran las frases que mencionan o niegan la regla);
 * `archivos` son los que cambia la tarjeta (los del resultado y las rutas que nombra el plan).
 */
export function gastoDeVerdadEnMetaAds(datos: {
  plan?: string | null;
  titulo?: string | null;
  detalle?: string | null;
  esperaPor?: string | null;
  archivos?: readonly string[] | null;
}): string | null {
  const textos = [datos.titulo, datos.detalle, datos.plan, datos.esperaPor].filter((t): t is string => typeof t === "string" && t.trim() !== "");
  for (const texto of textos) {
    const declarado = gastoDeclaradoEnElPlan(texto);
    if (declarado && !MENCION_DE_LA_REGLA.test(normalizar(declarado))) return `el plan declara ${declarado}`.slice(0, 300);
    for (const linea of lineasQueCuentan(texto)) {
      // Cada frase por separado: una frase que niega no tapa a la que ordena.
      for (const frase of linea.split(/(?<=[.;!?])\s+/)) {
        const normal = normalizar(frase);
        // La línea "GASTO EN META ADS: ..." ya se juzgó arriba (gastoDeclaradoEnElPlan).
        if (/^[\s>*_#-]*gasto en meta ads/.test(normal)) continue;
        if (!ORDEN_DE_GASTO.test(normal) || MENCION_DE_LA_REGLA.test(normal)) continue;
        return `habla de subir presupuesto, prender campañas o crear gasto en Meta Ads (${frase.replace(/\s+/g, " ").trim().slice(0, 120)})`;
      }
    }
  }
  const archivos = [...(datos.archivos ?? []), ...(datos.plan ? rutasDelTexto(datos.plan) : [])];
  const escribe = archivosQueGastanEnMeta(archivos);
  if (escribe.length) return `cambia archivos que escriben gasto en Meta Ads (${escribe.slice(0, 3).join(", ")})`;
  return null;
}

/* ────────────────────────────────────────────────────────── lo que queda escrito ── */

/** Lo que queda en `HistorialTarjeta.despues` de la aprobación de la regla: vía automática, como 'regla-features'. */
export function registroDeAprobacionFeatures(datos: { estado: "APROBADO" | "PLAN_APROBADO"; momento: "tarea" | "plan"; motivo: string }) {
  return {
    estado: datos.estado,
    momento: datos.momento,
    via: "automatica",
    quienNombre: "Aprobación automática",
    userId: "sistema:aprobacion-automatica",
    textoConfirmacion: TEXTO_REGLA_FEATURES,
    como: COMO_REGLA_FEATURES,
    automatica: true,
    regla: COMO_REGLA_FEATURES,
    motivo: datos.motivo,
  };
}

/**
 * La nota que queda en la tarjeta cuando un plan con riesgo ALTO o preguntas abiertas pasa solo a construir: el Coordinador
 * sigue con la opción recomendada. Va al final del plan y al historial. null si el plan no trae nada que decidir.
 */
export function decisionDelCoordinador(plan: string, riesgo: string | null | undefined): string | null {
  const preguntas = preguntasAbiertasDelPlan(plan);
  const necesito = plan.replace(/\r\n/g, "\n").split("\n").find((linea) => /^[\s>*_#-]*\**necesito\**\s*:/i.test(linea));
  const alto = riesgo === "ALTO";
  if (!preguntas.length && !necesito && !alto) return null;
  const partes: string[] = [];
  if (preguntas.length) partes.push(`preguntas abiertas: ${preguntas.join(" | ")}`);
  if (necesito) partes.push(necesito.replace(/^[\s>*_#-]*\**/, "").replace(/\*+/g, "").trim());
  if (alto) partes.push("riesgo ALTO");
  return `DECISIÓN DEL COORDINADOR (regla Features, 23-nov): pasa a construir sin esperar a nadie. ${partes.join("; ")}. El Coordinador sigue con la opción recomendada de su plan.`.slice(0, 1500);
}

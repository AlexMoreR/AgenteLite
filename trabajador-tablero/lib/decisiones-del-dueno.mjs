// REVISIÓN PREVIA DE DECISIONES DEL DUEÑO (29-nov-2026, parte 1 de «Coordinador: preguntar ANTES de planear»).
// Reglas PURAS, sin disco, red ni procesos (mismo estilo que revision-previa.mjs y respuesta-del-dueno.mjs). Todavía no están
// conectadas al bucle: aquí solo vive qué se le pide a Sonnet, cómo se lee lo que contesta y cuándo se pregunta o se planea.
import { esLaMismaPregunta, respuestaSinUsar, respuestasDeLaTarjeta } from "./respuesta-del-dueno.mjs";

/** Las únicas 4 cosas por las que el Coordinador le pregunta al dueño antes de planear (clave -> explicación). */
export const CATEGORIAS_DE_DECISION = {
  plata: "abonos, saldos, precios, comisiones, descuentos",
  politica: "políticas del negocio",
  caso_raro: "qué hacer en un caso raro",
  clienta: "qué ve o qué recibe la clienta",
};

/** Máximo de rondas de preguntas por tarjeta; con 3 hechas se planea y lo que faltaba se deja escrito como supuesto. */
export const TOPE_DE_RONDAS = 3;
/** Letras máximas de una pregunta (8-dic-2026: eran 200 y el dueño recibía la pregunta cortada; el CRM guarda hasta 2000). */
export const TOPE_DE_LETRAS_DE_LA_PREGUNTA = 2000;
/** Letras máximas de «qué hago mientras tanto» (el CRM guarda hasta 500 en `sigueCon`). */
const TOPE_DE_LETRAS_DE_LA_OPCION = 500;
/** Lo que se sigue cuando la duda no trae opción propia (línea vieja de 3 campos, o plan sin «Recomendada»). */
export const OPCION_POR_DEFECTO = "lo que dice el plan";
/** Letras máximas de «dónde está escrito» en un YA_DECIDIDO. */
const TOPE_DE_LETRAS_DE_DONDE = 200;

/**
 * MENOS PREGUNTAS (8-dic-2026, aprobado por el dueño): solo frenan y se le preguntan las de plata y política. Las de caso raro y
 * las de la clienta se planean con la opción recomendada y quedan escritas en «Lo que asumí». Excepción (regla SEO del dueño: el
 * agente decide solo salvo precios, envíos, garantía o promesas): una de la clienta que toca eso sí se pregunta.
 */
export const CATEGORIAS_QUE_PREGUNTAN = ["plata", "politica"];
const TOCA_PLATA_O_PROMESAS = /\b(precio|precios|cobr\w*|cuesta|valor(es)?|descuento\w*|env[ií]o\w*|despach\w*|flete\w*|garant[ií]a\w*|devoluci[oó]n\w*|reembols\w*|promet\w*|promesa\w*|compromis\w*)\b/i;

/**
 * LO TÉCNICO NUNCA SE PREGUNTA (9-dic-2026, T-1243): al dueño solo se le pregunta lo que cambia algo que él o una clienta ven, o lo que toca plata
 * (plata, política, precios, envíos, garantía, promesas). Código, rutas, campos, migraciones, «firmar la confirmación»… se decide solo con la opción
 * recomendada. Esta lista corta una pregunta aunque venga marcada como plata o política (salvo que además hable de precios, envíos, garantía o promesas).
 */
export const TERMINOS_TECNICOS = [
  "ruta", "endpoint", "api", "campo", "columna", "migracion", "codigo", "firmar", "firma", "confirmacion interna",
  "nombre de la funcion", "nombre de funcion", "nombre del archivo", "nombre de archivo", "funcion", "archivo", "refactor", "test", "prueba",
  "base de datos", "esquema", "token", "webhook", "variable de entorno", "deploy", "rama", "commit", "script",
];
const ES_TECNICA = new RegExp(String.raw`\b(${TERMINOS_TECNICOS.map((termino) => termino.replace(/ /g, String.raw`\s+`)).join("|")})(s|es)?\b`);
const sinTildes = (texto) => String(texto ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** ¿La pregunta habla de algo técnico (código, rutas, campos, migraciones, firmar la confirmación…)? */
export function esPreguntaTecnica(texto) {
  return ES_TECNICA.test(sinTildes(texto));
}

/** ¿Esta decisión frena la tarjeta y se le pregunta al dueño? Si no, se planea y se deja escrita como supuesto. */
export function seLePreguntaAlDueno(decision) {
  const categoria = decision?.categoria;
  const texto = String(decision?.pregunta ?? decision?.falto ?? "");
  if (esPreguntaTecnica(texto) && !TOCA_PLATA_O_PROMESAS.test(texto)) return false;
  if (CATEGORIAS_QUE_PREGUNTAN.includes(categoria)) return true;
  if (categoria === "clienta") return TOCA_PLATA_O_PROMESAS.test(String(decision?.pregunta ?? decision?.falto ?? ""));
  return false;
}

// ---- Las 12 horas (9-dic-2026, parte 4 de «que la fila nunca se quede parada en silencio») ---------------------------------------------
// Lo mismo que hace el CRM al decidir qué tarjeta se puede tomar (preguntaPreviaVencida, reglas-trabajador.ts, y sql-trabajador.ts), del
// lado del Coordinador: una pregunta previa de caso raro o de la clienta (SEO se trata como caso raro) sin respuesta en más de 12 h ya no
// frena: se planea con la opción recomendada y queda escrita en «Lo que asumí». Plata y política siguen esperando sin límite.

/** Horas sin respuesta a partir de las cuales una pregunta de caso raro o de la clienta se planea como asumida. */
export const HORAS_PARA_ASUMIR = 12;
/** Las categorías que se asumen pasadas las 12 h (`seo` cuenta como `caso_raro`). Plata y política nunca. */
export const CATEGORIAS_QUE_SE_ASUMEN = ["caso_raro", "clienta"];

/** La categoría de una pregunta previa con SEO tratado como caso raro; "" si no trae. */
function categoriaDeLaPrevia(categoria) {
  const clave = String(categoria ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[`*_\s]+/g, "_").replace(/^_|_$/g, "");
  return clave === "seo" ? "caso_raro" : clave;
}

/**
 * La pregunta previa de la tarjeta (resultado.preguntaPrevia) que ya pasó las 12 h sin respuesta y se puede asumir -> { categoria,
 * importancia, pregunta, sigueCon, horas } o null (no hay, ya se respondió, es de plata o política, o aún no pasan las 12 h). Sin fecha
 * válida sigue esperando. `sigueCon` es la opción que trajo la pregunta (OPCION_POR_DEFECTO, la del plan, si no trae).
 */
export function preguntaVencidaParaAsumir(tarjeta, ahora = Date.now()) {
  const previa = tarjeta?.resultado?.preguntaPrevia;
  if (!previa || typeof previa !== "object" || previa.respondidaEn) return null;
  const pregunta = enUnaLineaCorta(previa.pregunta);
  const categoria = categoriaDeLaPrevia(previa.categoria);
  if (!pregunta || !CATEGORIAS_QUE_SE_ASUMEN.includes(categoria)) return null;
  const desde = typeof previa.cuando === "string" ? Date.parse(previa.cuando) : Number.NaN;
  const horas = (Number(ahora) - desde) / 3_600_000;
  if (!Number.isFinite(horas) || horas <= HORAS_PARA_ASUMIR) return null;
  // Si el dueño ya contestó esa pregunta (en otro lado de la tarjeta), no se asume: se usa su respuesta.
  if (respuestasDeLaTarjeta(tarjeta).some((respuesta) => esLaMismaPregunta(respuesta.pregunta, pregunta))) return null;
  return { categoria, importancia: 3, pregunta, sigueCon: enUnaLineaCorta(previa.sigueCon, TOPE_DE_LETRAS_DE_LA_OPCION) || OPCION_POR_DEFECTO, horas: Math.floor(horas) };
}

function enUnaLineaCorta(texto, tope = TOPE_DE_LETRAS_DE_LA_PREGUNTA) {
  return String(texto ?? "").replace(/\s+/g, " ").trim().slice(0, tope).trim();
}

const CLAVES = Object.keys(CATEGORIAS_DE_DECISION);
const TOPE_DE_LETRAS_DE_UN_MANUAL = 12000;

/** "Caso raro" / "política" / "CLIENTA" -> "caso_raro" / "politica" / "clienta"; null si no es de la lista. */
function categoriaDe(texto) {
  const clave = String(texto ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[`*_]+/g, " ")
    .trim()
    .replace(/\s+/g, "_");
  return CLAVES.includes(clave) ? clave : null;
}

/** El texto corto y barato para Sonnet. `manuales`: texto ya leído (docs/asesor/*.md, CLAUDE.md, políticas escritas). `reintento`: ver bloqueDelReintento. */
export function promptDeRevisionPrevia({ tarjeta, manuales, reintento } = {}) {
  const lista = Array.isArray(manuales) ? manuales : [manuales];
  const escritos = lista
    .map((manual) => String(manual ?? "").trim())
    .filter(Boolean)
    .join("\n\n")
    .slice(0, TOPE_DE_LETRAS_DE_UN_MANUAL);
  return [
    "Eres el revisor previo del Coordinador. Antes de planear, mira si a esta tarjeta le falta una decisión del dueño.",
    "Solo cuentan estas 4 categorías (usa la clave tal cual):",
    ...CLAVES.map((clave) => `- ${clave}: ${CATEGORIAS_DE_DECISION[clave]}`),
    "Si algo no es de estas 4 categorías, no lo menciones.",
    "NUNCA pongas como FALTA algo técnico: código, rutas, endpoints, nombres de campos, columnas, migraciones, nombres de funciones o archivos, refactors, pruebas, \"ruta vieja\", \"firmar la confirmación\" o confirmaciones internas. Eso lo decide el agente solo con la opción recomendada. Solo cuenta lo que cambia algo que el dueño o una clienta ven, o lo que toca plata (precios, envíos, garantía, promesas, políticas).",
    "",
    `Título: ${String(tarjeta?.titulo ?? "").trim()}`,
    `Detalle: ${String(tarjeta?.detalle ?? "").trim()}`,
    "",
    "Lo que ya está escrito en los manuales y las políticas:",
    escritos || "(nada)",
    "",
    "Contesta SOLO con líneas de estos tipos, sin más texto:",
    "FALTA: <categoria> | <importancia 1-3> | <pregunta en una línea, en palabras sencillas> | <qué hago mientras tanto: la opción que recomiendas, en una línea>",
    "YA_DECIDIDO: <categoria> | <dónde está escrito>",
    "NADA_FALTA",
    "La tarjeta NO se frena por la duda: el dueño recibe tu pregunta por WhatsApp y el plan sigue con tu opción del 4.º campo. Recomienda la opción más prudente.",
    "Importancia 3 = lo más importante. Si la decisión ya está en los manuales, usa YA_DECIDIDO. Si no falta nada, solo NADA_FALTA.",
    ...bloqueDelReintento(reintento),
  ].join("\n");
}

/**
 * Lo que contestó Sonnet -> { faltan: [{ categoria, importancia, pregunta, sigueCon }], yaDecididas: [{ categoria, donde }] }.
 * Línea nueva (9-dic-2026): `FALTA: cat | importancia | pregunta | qué hago mientras tanto`. La línea vieja, sin el 4.º campo, también se
 * lee y entonces `sigueCon` es OPCION_POR_DEFECTO («lo que dice el plan»).
 */
export function leerRevisionPrevia(texto) {
  const faltan = [];
  const yaDecididas = [];
  for (const linea of String(texto ?? "").split(/\r?\n/)) {
    const falta = linea.match(/^[\s>*`_-]*FALTA:[ \t]*(.*)$/i);
    const decidido = falta ? null : linea.match(/^[\s>*`_-]*YA_DECIDIDO:[ \t]*(.*)$/i);
    if (falta) {
      const [categoriaCruda, importanciaCruda, ...resto] = falta[1].split("|");
      const categoria = categoriaDe(categoriaCruda);
      const importancia = Number(String(importanciaCruda ?? "").trim());
      // Con 2 campos o más después de la importancia, el último es «qué hago mientras tanto»; con uno solo es la línea vieja.
      const cruda = resto.length >= 2 ? resto.slice(0, -1) : resto;
      const opcion = resto.length >= 2 ? resto.at(-1) : "";
      const pregunta = cruda.join("|").replace(/\s+/g, " ").trim().slice(0, TOPE_DE_LETRAS_DE_LA_PREGUNTA).trim();
      if (!categoria || ![1, 2, 3].includes(importancia) || !pregunta) continue;
      const sigueCon = String(opcion).replace(/\s+/g, " ").trim().slice(0, TOPE_DE_LETRAS_DE_LA_OPCION).trim() || OPCION_POR_DEFECTO;
      faltan.push({ categoria, importancia, pregunta, sigueCon });
    } else if (decidido) {
      const [categoriaCruda, ...resto] = decidido[1].split("|");
      const categoria = categoriaDe(categoriaCruda);
      if (!categoria) continue;
      yaDecididas.push({ categoria, donde: resto.join("|").replace(/\s+/g, " ").trim().slice(0, TOPE_DE_LETRAS_DE_DONDE) });
    }
  }
  return { faltan, yaDecididas };
}

/** Las respuestas del dueño como lista de { pregunta, texto }: acepta un objeto, una lista o nada. */
function respuestasDe(valor) {
  const lista = Array.isArray(valor) ? valor : valor ? [valor] : [];
  return lista.filter((respuesta) => respuesta && typeof respuesta === "object");
}

/**
 * ¿Se avisa la duda o se planea sin más? -> { accion: 'planear' | 'avisar_y_seguir', pregunta?, categoria?, sigueCon?, ronda?, asumido: [] }.
 * 9-dic-2026: la duda ya NO frena la tarjeta (reemplaza la regla del 8-dic: tampoco frenan plata ni política). 'avisar_y_seguir' trae la
 * pregunta más importante y su opción (`sigueCon`): el Coordinador se la manda al dueño y sigue planeando con esa opción.
 * `revision`: lo que devuelve leerRevisionPrevia (o el texto crudo de Sonnet). `rondasHechas`: avisos que ya frenaron esta tarjeta.
 * Empate de importancia: gana el orden de CATEGORIAS_DE_DECISION y después la que vino primero.
 * Solo se avisa lo que pide seLePreguntaAlDueno (plata, política y la clienta con precios, envíos, garantía o promesas); lo demás se
 * asume en silencio (`sinPreguntar: true`). Las demás dudas pendientes viajan en `asumido` para quedar escritas en «Lo que asumí».
 */
export function decidirAntesDePlanear({ revision, rondasHechas = 0, respuestaDelDueno } = {}) {
  const leida = typeof revision === "string" ? leerRevisionPrevia(revision) : revision;
  const faltan = Array.isArray(leida?.faltan) ? leida.faltan : [];
  const yaDecididas = new Set((Array.isArray(leida?.yaDecididas) ? leida.yaDecididas : []).map((decidida) => decidida.categoria));
  const respuestas = respuestasDe(respuestaDelDueno);

  const pendientes = faltan
    .map((falta, orden) => ({ ...falta, orden }))
    .filter((falta) => CLAVES.includes(falta.categoria) && falta.pregunta)
    .filter((falta) => !yaDecididas.has(falta.categoria))
    .filter((falta) => !respuestas.some((respuesta) => esLaMismaPregunta(falta.pregunta, respuesta.pregunta)));

  if (pendientes.length === 0) return { accion: "planear", asumido: [] };

  const ordenadas = [...pendientes].sort(
    (a, b) => b.importancia - a.importancia || CLAVES.indexOf(a.categoria) - CLAVES.indexOf(b.categoria) || a.orden - b.orden,
  );

  const rondas = Number.isFinite(Number(rondasHechas)) ? Number(rondasHechas) : 0;
  // Solo la duda que de verdad se avisa lleva `sigueCon` (en etapas.mjs); las demás son supuestos sin aviso.
  const comoSupuesto = ({ categoria, importancia, pregunta }) => ({ categoria, importancia, pregunta });
  if (rondas >= TOPE_DE_RONDAS) {
    return { accion: "planear", asumido: ordenadas.map(comoSupuesto) };
  }
  const aAvisar = ordenadas.filter((falta) => seLePreguntaAlDueno(falta));
  if (aAvisar.length === 0) {
    return { accion: "planear", asumido: ordenadas.map((falta) => ({ ...comoSupuesto(falta), sinPreguntar: true })) };
  }
  const primera = aAvisar[0];
  // Las demás dudas no se avisan en esta pasada: quedan como supuesto y el plan las escribe en «Lo que asumí».
  // `sinPreguntar`: no se le pregunta al dueño nunca; `sinAvisar`: sí se preguntaría, pero en esta pasada solo se avisa la más importante.
  const resto = ordenadas.filter((falta) => falta !== primera).map((falta) => ({ ...comoSupuesto(falta), ...(seLePreguntaAlDueno(falta) ? { sinAvisar: true } : { sinPreguntar: true }) }));
  return {
    accion: "avisar_y_seguir",
    pregunta: primera.pregunta,
    categoria: primera.categoria,
    sigueCon: primera.sigueCon || OPCION_POR_DEFECTO,
    ronda: rondas + 1,
    asumido: resto,
  };
}

// ---- Parte 3 (30-nov-2026): en el reintento se detecta la decisión faltante que causó la falla --------------------------------------------

const TOPE_DE_LETRAS_DE_UNA_DECISION = 300;
const TOPE_DE_LETRAS_DE_LOS_SUPUESTOS = 1500;

function enUnaLinea(texto, tope) {
  return String(texto ?? "").replace(/\s+/g, " ").trim().slice(0, tope).trim();
}

/** Los SUPUESTOS: del plan anterior (desde «SUPUESTOS:» hasta la siguiente sección en mayúsculas); "" si no hay. */
export function supuestosDelPlan(plan) {
  const lineas = String(plan ?? "").split(/\r?\n/);
  const inicio = lineas.findIndex((linea) => /^[\s>*#_`-]*SUPUESTOS[\s*_`]*:/i.test(linea));
  if (inicio < 0) return "";
  const salida = [lineas[inicio].replace(/^[\s>*#_`-]*SUPUESTOS[\s*_`]*:/i, "").trim()];
  for (const linea of lineas.slice(inicio + 1)) {
    if (/^[\s>*#_`-]*(PREGUNTAS ABIERTAS|CRITERIOS DE ACEPTACI[OÓ]N|FUERA DE ALCANCE|RIESGO|APROBAR PLAN)[\s*_`]*:/i.test(linea)) break;
    salida.push(linea.trim());
  }
  return enUnaLinea(salida.filter(Boolean).join(" ; "), TOPE_DE_LETRAS_DE_LOS_SUPUESTOS);
}

/** La causa de la falla previa de la tarjeta (resultado.error o el último intento que no es una decisión faltante); "" si no hay. */
export function causaDeLaFallaPrevia(tarjeta) {
  const error = tarjeta?.resultado?.error;
  const deError = typeof error === "string" ? error : [error?.mensaje, error?.causa, error?.motivo].find((valor) => typeof valor === "string" && valor.trim());
  if (deError) return enUnaLinea(deError, 600);
  const intentos = (Array.isArray(tarjeta?.ultimosIntentos) ? tarjeta.ultimosIntentos : []).filter((intento) => intento && intento.categoria !== "decision_faltante" && intento.cuentaComoIntento);
  return enUnaLinea(intentos.at(-1)?.causa, 600);
}

/** ¿Es un reintento? La tarjeta tiene una falla previa (la respuesta del dueño dada después de la falla también la supone). */
export function esReintentoDeLaTarjeta(tarjeta) {
  return Boolean(causaDeLaFallaPrevia(tarjeta) || tarjeta?.resultado?.error);
}

/** Lo que se le agrega al prompt de la revisión previa en un reintento (vacío si no hay `reintento`). `reintento`: { causa, supuestos, respuestas }. */
export function bloqueDelReintento(reintento) {
  if (!reintento) return [];
  const respuestas = (Array.isArray(reintento.respuestas) ? reintento.respuestas : []).filter((respuesta) => respuesta?.texto);
  return [
    "",
    "ESTA TARJETA ES UN REINTENTO: un intento anterior falló. Mira si lo que le faltó al agente era una decisión del dueño de estas 4 categorías.",
    `Causa de la falla: ${enUnaLinea(reintento.causa, 600) || "(no se sabe)"}`,
    `Supuestos del plan anterior: ${enUnaLinea(reintento.supuestos, TOPE_DE_LETRAS_DE_LOS_SUPUESTOS) || "(ninguno escrito)"}`,
    ...(respuestas.length
      ? ["Respuestas del dueño:", ...respuestas.map((respuesta) => `- ${respuesta.pregunta ? `${enUnaLinea(respuesta.pregunta, 300)} -> ` : ""}${enUnaLinea(respuesta.texto, 600)}`)]
      : ["Respuesta del dueño: (ninguna todavía)"]),
    "Si la falla vino de una decisión del dueño que el plan anterior supuso (y no estaba escrita ni respondida), agrega UNA línea más:",
    "FALTABA: <categoria> | <qué decisión faltaba> | <qué asumió el plan>",
    "Si la falla no tiene que ver con una decisión del dueño, no escribas FALTABA.",
  ];
}

/** De la respuesta de Sonnet saca la decisión faltante: { categoria, falto, asumio } de la primera línea «FALTABA:» válida, o null. */
export function decisionFaltanteDelReintento(texto) {
  for (const linea of String(texto ?? "").split(/\r?\n/)) {
    const encontrada = linea.match(/^[\s>*`_-]*FALTABA:[ \t]*(.*)$/i);
    if (!encontrada) continue;
    const [categoriaCruda, faltoCrudo, ...resto] = encontrada[1].split("|");
    const categoria = categoriaDe(categoriaCruda);
    const falto = enUnaLinea(faltoCrudo, TOPE_DE_LETRAS_DE_UNA_DECISION);
    const asumio = enUnaLinea(resto.join("|"), TOPE_DE_LETRAS_DE_UNA_DECISION);
    if (categoria && falto && asumio) return { categoria, falto, asumio };
  }
  return null;
}

/** Las decisiones faltantes ya anotadas en la tarjeta (de la más vieja a la más nueva): { categoria, falto, asumio, cuando }. */
function decisionesAnotadas(tarjeta) {
  const lista = [];
  for (const intento of Array.isArray(tarjeta?.ultimosIntentos) ? tarjeta.ultimosIntentos : []) {
    if (intento?.categoria !== "decision_faltante") continue;
    const partes = String(intento.causa ?? "").match(/^Decisi[oó]n faltante \(([^)]*)\):\s*faltaba (.*?)(?:;\s*asumi[oó]\s+(.*))?$/i);
    const categoria = categoriaDe(intento.decision?.categoria ?? partes?.[1]);
    const falto = enUnaLinea(intento.decision?.falto ?? partes?.[2], TOPE_DE_LETRAS_DE_UNA_DECISION);
    if (!categoria || !falto) continue;
    const cuando = [intento.cuando, intento.creadoEn].find((valor) => typeof valor === "string" && !Number.isNaN(new Date(valor).getTime())) ?? null;
    lista.push({ categoria, falto, asumio: enUnaLinea(intento.decision?.asumio ?? partes?.[3], TOPE_DE_LETRAS_DE_UNA_DECISION), cuando });
  }
  return lista;
}

/** ¿El dueño respondió después de anotada esta decisión? Con fecha: una respuesta más nueva. Sin fecha: la respuesta es de esa pregunta, o no se ha probado aún. */
function respondidaDespues(tarjeta, decision) {
  const respuestas = respuestasDeLaTarjeta(tarjeta);
  if (respuestas.some((respuesta) => esLaMismaPregunta(respuesta.pregunta, decision.falto))) return true;
  if (decision.cuando) return respuestas.some((respuesta) => respuesta.cuando && new Date(respuesta.cuando) > new Date(decision.cuando));
  return respuestaSinUsar(tarjeta);
}

/** Hay una decision_faltante anotada y el dueño no respondió después -> la decisión ({ categoria, falto, asumio }) o null. La más nueva sin respuesta. */
export function decisionFaltantePendiente(tarjeta) {
  const pendientes = decisionesAnotadas(tarjeta).filter((decision) => !respondidaDespues(tarjeta, decision));
  const ultima = pendientes.at(-1);
  return ultima ? { categoria: ultima.categoria, falto: ultima.falto, asumio: ultima.asumio } : null;
}

/** Misma tarjeta + misma categoría + misma pregunta (esLaMismaPregunta): para no anotar dos veces la misma decisión. */
export function esDecisionYaAnotada(tarjeta, decision) {
  return decisionesAnotadas(tarjeta).some((anotada) => anotada.categoria === decision?.categoria && esLaMismaPregunta(anotada.falto, decision?.falto));
}

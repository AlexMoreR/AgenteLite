// REVISIÓN PREVIA DE DECISIONES DEL DUEÑO (29-nov-2026, parte 1 de «Coordinador: preguntar ANTES de planear»).
// Reglas PURAS, sin disco, red ni procesos (mismo estilo que revision-previa.mjs y respuesta-del-dueno.mjs). Todavía no están
// conectadas al bucle: aquí solo vive qué se le pide a Sonnet, cómo se lee lo que contesta y cuándo se pregunta o se planea.
import { bloqueDeLaRespuesta, esLaMismaPregunta, respuestaSinUsar, respuestasDeLaTarjeta } from "./respuesta-del-dueno.mjs";

/** Las únicas 4 cosas por las que el Coordinador le pregunta al dueño antes de planear (clave -> explicación). */
export const CATEGORIAS_DE_DECISION = {
  plata: "abonos, saldos, precios, comisiones, descuentos",
  politica: "políticas del negocio",
  caso_raro: "qué hacer en un caso raro",
  clienta: "qué ve o qué recibe la clienta",
};

/** Máximo de rondas de preguntas por tarjeta; con 3 hechas se planea y lo que faltaba se deja escrito como supuesto. */
export const TOPE_DE_RONDAS = 3;
/** Letras máximas de una pregunta. */
export const TOPE_DE_LETRAS_DE_LA_PREGUNTA = 200;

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

const TOPE_DE_SUPUESTOS = 1500;
const TOPE_DE_LA_CAUSA = 600;

function enUnaLinea(valor, tope) {
  return String(valor ?? "").replace(/\s+/g, " ").trim().slice(0, tope).trim();
}

/** Los SUPUESTOS del plan anterior (la última sección «SUPUESTOS:» hasta la que sigue); "" si no hay. */
export function supuestosDelPlan(plan) {
  const texto = String(plan ?? "");
  const inicios = [...texto.matchAll(/^[\s>*#_`-]*SUPUESTOS:?[*_`]*[ \t]*/gim)];
  const ultimo = inicios[inicios.length - 1];
  if (!ultimo) return "";
  const resto = texto.slice(ultimo.index + ultimo[0].length);
  const fin = resto.search(/\n[\s>*#_`-]*(?:PREGUNTAS ABIERTAS|FUERA DE ALCANCE|CRITERIOS DE ACEPTACI[ÓO]N|RIESGO)\b/i);
  return (fin >= 0 ? resto.slice(0, fin) : resto).trim().slice(0, TOPE_DE_SUPUESTOS);
}

/** La falla previa de la tarjeta: la causa del error guardado o la del último intento que contó; "" si no hay (primer intento). */
export function causaDeLaFallaPrevia(tarjeta) {
  const motivo = tarjeta?.resultado?.error?.motivo;
  if (typeof motivo === "string" && motivo.trim()) return enUnaLinea(motivo, TOPE_DE_LA_CAUSA);
  const intentos = Array.isArray(tarjeta?.ultimosIntentos) ? tarjeta.ultimosIntentos : [];
  const ultimo = [...intentos].reverse().find((intento) => intento?.cuentaComoIntento === true && intento?.categoria !== "decision_faltante");
  return ultimo ? enUnaLinea(ultimo.causa, TOPE_DE_LA_CAUSA) || "falló sin causa conocida" : "";
}

/** ¿Es un reintento? La tarjeta tiene una falla previa (con respuesta del dueño o sin ella). */
export function esReintentoDeLaTarjeta(tarjeta) {
  return Boolean(causaDeLaFallaPrevia(tarjeta));
}

/** El texto corto y barato para Sonnet. `manuales`: texto ya leído (docs/asesor/*.md, CLAUDE.md, políticas escritas). */
export function promptDeRevisionPrevia({ tarjeta, manuales } = {}) {
  const lista = Array.isArray(manuales) ? manuales : [manuales];
  const escritos = lista
    .map((manual) => String(manual ?? "").trim())
    .filter(Boolean)
    .join("\n\n")
    .slice(0, TOPE_DE_LETRAS_DE_UN_MANUAL);
  const reintento = esReintentoDeLaTarjeta(tarjeta);
  const respuesta = bloqueDeLaRespuesta(respuestasDeLaTarjeta(tarjeta));
  const supuestos = supuestosDelPlan(tarjeta?.plan);
  return [
    "Eres el revisor previo del Coordinador. Antes de planear, mira si a esta tarjeta le falta una decisión del dueño.",
    "Solo cuentan estas 4 categorías (usa la clave tal cual):",
    ...CLAVES.map((clave) => `- ${clave}: ${CATEGORIAS_DE_DECISION[clave]}`),
    "Si algo no es de estas 4 categorías, no lo menciones.",
    "",
    `Título: ${String(tarjeta?.titulo ?? "").trim()}`,
    `Detalle: ${String(tarjeta?.detalle ?? "").trim()}`,
    "",
    "Lo que ya está escrito en los manuales y las políticas:",
    escritos || "(nada)",
    ...(reintento
      ? [
          "",
          "Es un REINTENTO: el intento anterior falló.",
          `Causa de la falla: ${causaDeLaFallaPrevia(tarjeta)}`,
          `SUPUESTOS del plan anterior:\n${supuestos || "(el plan anterior no escribió supuestos)"}`,
          respuesta || "Respuesta del dueño: (todavía no hay)",
          "Si la falla se debió a que el plan anterior asumió algo que era del dueño (de las 4 categorías), que no está escrito en los manuales ni en la respuesta del dueño, agrega UNA línea:",
          "FALTABA: <categoria> | <qué decisión faltaba> | <qué asumió el plan>",
          "Si la falla fue otra cosa (un error técnico, por ejemplo), no escribas esa línea.",
        ]
      : []),
    "",
    "Contesta SOLO con líneas de estos tipos, sin más texto:",
    "FALTA: <categoria> | <importancia 1-3> | <pregunta en una línea, en palabras sencillas>",
    "YA_DECIDIDO: <categoria> | <dónde está escrito>",
    "NADA_FALTA",
    "Importancia 3 = lo más importante. Si la decisión ya está en los manuales, usa YA_DECIDIDO. Si no falta nada, solo NADA_FALTA.",
  ].join("\n");
}

/** Lo que contestó Sonnet -> { faltan: [{ categoria, importancia, pregunta }], yaDecididas: [{ categoria, donde }] }. */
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
      const pregunta = resto.join("|").replace(/\s+/g, " ").trim().slice(0, TOPE_DE_LETRAS_DE_LA_PREGUNTA).trim();
      if (!categoria || ![1, 2, 3].includes(importancia) || !pregunta) continue;
      faltan.push({ categoria, importancia, pregunta });
    } else if (decidido) {
      const [categoriaCruda, ...resto] = decidido[1].split("|");
      const categoria = categoriaDe(categoriaCruda);
      if (!categoria) continue;
      yaDecididas.push({ categoria, donde: resto.join("|").replace(/\s+/g, " ").trim().slice(0, TOPE_DE_LETRAS_DE_LA_PREGUNTA) });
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
 * ¿Se pregunta o se planea? -> { accion: 'planear' | 'preguntar', pregunta?, categoria?, ronda?, asumido: [] }.
 * `revision`: lo que devuelve leerRevisionPrevia (o el texto crudo de Sonnet). `rondasHechas`: preguntas ya hechas a esta tarjeta.
 * Empate de importancia: gana el orden de CATEGORIAS_DE_DECISION y después la que vino primero.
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
  if (rondas >= TOPE_DE_RONDAS) {
    return { accion: "planear", asumido: ordenadas.map(({ categoria, importancia, pregunta }) => ({ categoria, importancia, pregunta })) };
  }
  return { accion: "preguntar", pregunta: ordenadas[0].pregunta, categoria: ordenadas[0].categoria, ronda: rondas + 1, asumido: [] };
}

/**
 * La línea `FALTABA: <categoria> | <qué decisión faltaba> | <qué asumió el plan>` de la respuesta de Sonnet en un reintento.
 * -> { categoria, falto, asumio } o null. Descarta las categorías que no son de las 4 y las líneas con partes vacías.
 */
export function decisionFaltanteDelReintento(texto) {
  for (const linea of String(texto ?? "").split(/\r?\n/)) {
    const calce = linea.match(/^[\s>*`_-]*FALTABA:[ \t]*(.*)$/i);
    if (!calce) continue;
    const [categoriaCruda, faltoCrudo, ...resto] = calce[1].split("|");
    const categoria = categoriaDe(categoriaCruda);
    const falto = enUnaLinea(faltoCrudo, TOPE_DE_LETRAS_DE_LA_PREGUNTA);
    const asumio = enUnaLinea(resto.join("|"), TOPE_DE_LETRAS_DE_LA_PREGUNTA);
    if (categoria && falto && asumio) return { categoria, falto, asumio };
  }
  return null;
}

/** Las decisiones faltantes que el CRM ya tiene anotadas en la tarjeta (del más viejo al más nuevo), leídas de la causa del intento. */
function decisionesAnotadasDe(tarjeta) {
  const intentos = Array.isArray(tarjeta?.ultimosIntentos) ? tarjeta.ultimosIntentos : [];
  const lista = [];
  for (const intento of intentos) {
    if (intento?.categoria !== "decision_faltante") continue;
    const calce = String(intento.causa ?? "").match(/^Decisión faltante \(([^)]*)\): faltaba (.*?); asumió (.*)$/i);
    const categoria = calce ? categoriaDe(calce[1]) : null;
    if (calce && categoria) lista.push({ tarjetaId: tarjeta.id, categoria, falto: calce[2].trim(), asumio: calce[3].trim() });
  }
  return lista;
}

/** ¿El dueño ya contestó esta decisión? Una respuesta después de la falla, o una respuesta/ronda con la misma pregunta. */
function yaRespondida(tarjeta, falto) {
  if (respuestaSinUsar(tarjeta)) return true;
  if (respuestasDeLaTarjeta(tarjeta).some((respuesta) => esLaMismaPregunta(respuesta.pregunta, falto))) return true;
  const rondas = Array.isArray(tarjeta?.resultado?.preguntasPrevias) ? tarjeta.resultado.preguntasPrevias : [];
  return rondas.some((ronda) => ronda?.respondidaEn && esLaMismaPregunta(ronda.pregunta, falto));
}

/**
 * La decisión faltante anotada (la última) a la que el dueño todavía no contestó: { categoria, falto, asumio } o null.
 * Contesta después si hay una respuesta posterior a la falla o una respuesta a esa misma pregunta.
 */
export function decisionFaltantePendiente(tarjeta) {
  const ultima = decisionesAnotadasDe(tarjeta).at(-1);
  if (!ultima || yaRespondida(tarjeta, ultima.falto)) return null;
  const { categoria, falto, asumio } = ultima;
  return { categoria, falto, asumio };
}

/**
 * ¿Esta decisión ya está anotada? Misma tarjeta + misma categoría + esLaMismaPregunta (para no anotarla dos veces).
 * `anotadas`: otras anotaciones conocidas [{ tarjetaId, categoria, falto }]; además se miran las de la propia tarjeta.
 */
export function esDecisionYaAnotada({ tarjeta, decision, anotadas = [] } = {}) {
  if (!decision?.categoria || !decision?.falto) return false;
  const id = tarjeta?.id;
  return [...decisionesAnotadasDe(tarjeta), ...(Array.isArray(anotadas) ? anotadas : [])].some(
    (anotada) => anotada?.tarjetaId === id && anotada.categoria === decision.categoria && esLaMismaPregunta(anotada.falto, decision.falto),
  );
}

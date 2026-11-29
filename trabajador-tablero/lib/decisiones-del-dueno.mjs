// REVISIÓN PREVIA DE DECISIONES DEL DUEÑO (29-nov-2026, parte 1 de «Coordinador: preguntar ANTES de planear»).
// Reglas PURAS, sin disco, red ni procesos (mismo estilo que revision-previa.mjs y respuesta-del-dueno.mjs). Todavía no están
// conectadas al bucle: aquí solo vive qué se le pide a Sonnet, cómo se lee lo que contesta y cuándo se pregunta o se planea.
import { esLaMismaPregunta } from "./respuesta-del-dueno.mjs";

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

/** El texto corto y barato para Sonnet. `manuales`: texto ya leído (docs/asesor/*.md, CLAUDE.md, políticas escritas). */
export function promptDeRevisionPrevia({ tarjeta, manuales } = {}) {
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
    "",
    `Título: ${String(tarjeta?.titulo ?? "").trim()}`,
    `Detalle: ${String(tarjeta?.detalle ?? "").trim()}`,
    "",
    "Lo que ya está escrito en los manuales y las políticas:",
    escritos || "(nada)",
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

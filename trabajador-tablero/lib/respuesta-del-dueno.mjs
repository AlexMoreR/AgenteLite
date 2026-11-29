// Respuesta del dueño a una pregunta del Coordinador (29-nov-2026, parte 2 de «el Coordinador sigue solo con la respuesta del dueño»).
// Reglas PURAS, sin leer ni escribir nada: el CRM entrega `respuestaDelDueno` en /tomar y /errores (parte 1) y el Coordinador la
// pone en todos sus prompts para seguirla tal cual, sin volver a preguntar lo mismo.

/** Tope de letras de la pregunta y de la respuesta (el mismo que aplica el CRM). */
export const TOPE_DE_LETRAS_DE_LA_RESPUESTA = 4000;
/** Igual que LARGO_PARA_PREFIJO de diagnostico.mjs: desde cuántas letras una pregunta cuenta como el principio de la otra. */
const LARGO_PARA_PREFIJO = 60;

function objeto(valor) {
  return valor && typeof valor === "object" && !Array.isArray(valor) ? valor : null;
}

/** { texto, pregunta, cuando } o null (sin texto, `cuando` que no es fecha o algo que no es un objeto). Mismo criterio que el CRM. */
export function respuestaDeLaTarjeta(tarjeta) {
  const raiz = objeto(tarjeta);
  if (!raiz) return null;
  const datos = objeto(raiz.respuestaDelDueno) ?? objeto(objeto(raiz.resultado)?.respuestaDelDueno);
  if (!datos) return null;
  const texto = typeof datos.texto === "string" ? datos.texto.trim().slice(0, TOPE_DE_LETRAS_DE_LA_RESPUESTA) : "";
  if (!texto) return null;
  if (typeof datos.cuando !== "string" || Number.isNaN(new Date(datos.cuando).getTime())) return null;
  const pregunta = typeof datos.pregunta === "string" ? datos.pregunta.trim().slice(0, TOPE_DE_LETRAS_DE_LA_RESPUESTA) : "";
  return { texto, pregunta: pregunta || null, cuando: datos.cuando };
}

/** true si hay respuesta y ningún error posterior a ella: todavía no se probó con esta respuesta. */
export function respuestaSinUsar(tarjeta) {
  const respuesta = respuestaDeLaTarjeta(tarjeta);
  if (!respuesta) return false;
  const cuandoFallo = objeto(objeto(tarjeta?.resultado)?.error)?.cuando;
  if (typeof cuandoFallo !== "string") return true;
  const falloEn = new Date(cuandoFallo).getTime();
  if (Number.isNaN(falloEn)) return true;
  return !(falloEn > new Date(respuesta.cuando).getTime());
}

function preguntaParaComparar(texto) {
  return typeof texto === "string"
    ? texto
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, "")
        .toLowerCase()
        .replace(/\s+/g, " ")
        .trim()
    : "";
}

/** Sin mayúsculas, tildes ni espacios repetidos; también si una empieza con la otra (desde 60 letras, como esLaMismaCausa). */
export function esLaMismaPregunta(a, b) {
  const una = preguntaParaComparar(a);
  const otra = preguntaParaComparar(b);
  if (!una || !otra) return false;
  if (una === otra) return true;
  const [corta, larga] = una.length < otra.length ? [una, otra] : [otra, una];
  return corta.length >= LARGO_PARA_PREFIJO && larga.startsWith(corta);
}

/** El bloque que va a los prompts, justo después del Detalle. Sin respuesta, texto vacío. */
export function bloqueDeLaRespuesta(respuesta) {
  const texto = typeof respuesta?.texto === "string" ? respuesta.texto.trim().slice(0, TOPE_DE_LETRAS_DE_LA_RESPUESTA) : "";
  if (!texto) return "";
  const pregunta = typeof respuesta.pregunta === "string" ? respuesta.pregunta.trim().slice(0, TOPE_DE_LETRAS_DE_LA_RESPUESTA) : "";
  return [
    "Respuesta del dueño (síguela tal cual):",
    pregunta ? `Pregunta: ${pregunta}` : "",
    `Respuesta: ${texto}`,
    "Ya respondió esto: no lo vuelvas a preguntar ni pongas NECESITO por lo mismo.",
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * Parte 3: si hay una respuesta sin usar y lo que el agente pide ahora es la misma pregunta que el dueño ya respondió, devuelve el
 * motivo con que se para la tarjeta (sin aviso «necesita»). Si la pregunta es distinta, o no hay respuesta sin usar, null.
 */
export function motivoDeLaPreguntaRepetida(tarjeta, pedido) {
  if (!respuestaSinUsar(tarjeta)) return null;
  const respuesta = respuestaDeLaTarjeta(tarjeta);
  if (!esLaMismaPregunta(respuesta?.pregunta, pedido)) return null;
  const una = String(pedido).replace(/\s+/g, " ").trim().slice(0, 300);
  return `Volvió a preguntar lo que ya respondiste: ${una}`;
}

/** Decisiones que gastan un intento de reparar el trabajo: con respuesta del dueño sin usar, ya no hay otro intento. */
const GASTAN_INTENTO = new Set(["reparar", "partir"]);

/**
 * Parte 3: con una respuesta del dueño sin usar, la respuesta da UN intento más. Si falla (reparar, partir u otra estrategia) se
 * escala con «Falló aun siguiendo tu respuesta: <causa>», sin `agotado` (el aviso de parada sale una sola vez). Esperar, la
 * dependencia, el arreglo de subida y lo que ya escala quedan igual. Sin respuesta sin usar, la decisión va tal cual.
 */
export function decisionConRespuesta(decision, tarjeta) {
  if (!decision || !GASTAN_INTENTO.has(decision.accion) || !respuestaSinUsar(tarjeta)) return decision;
  const causa = String(decision.causa ?? decision.motivo ?? "sin causa").replace(/\s+/g, " ").trim().slice(0, 300);
  const { agotado: _agotado, estrategia: _estrategia, arreglo: _arreglo, ...resto } = decision;
  void _agotado; void _estrategia; void _arreglo;
  return { ...resto, accion: "escalar", cuenta: true, conRespuesta: true, motivo: `Falló aun siguiendo tu respuesta: ${causa}` };
}

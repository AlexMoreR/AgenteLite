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

/** Texto recortado de un campo, o "" si no es texto. */
function textoRecortado(valor) {
  return typeof valor === "string" ? valor.trim().slice(0, TOPE_DE_LETRAS_DE_LA_RESPUESTA) : "";
}

/**
 * TODAS las respuestas del dueño (29-nov-2026, parte 2 de «preguntar antes de planear»): las de las rondas viejas
 * (`resultado.preguntasPrevias[].respuesta` con texto) y la última (`respuestaDeLaTarjeta`). De la más vieja a la más nueva.
 * Las rondas sin texto se saltan; si la última ya está en el historial (misma pregunta y mismo texto), sale una sola vez.
 * -> [{ texto, pregunta, cuando }]
 */
export function respuestasDeLaTarjeta(tarjeta) {
  const historial = objeto(tarjeta)?.resultado?.preguntasPrevias;
  const lista = [];
  for (const ronda of Array.isArray(historial) ? historial : []) {
    const datos = objeto(ronda);
    if (!datos) continue;
    const texto = textoRecortado(objeto(datos.respuesta)?.texto ?? datos.respuesta);
    if (!texto) continue;
    const cuando = [datos.respondidaEn, datos.cuando, objeto(datos.respuesta)?.cuando].find((valor) => typeof valor === "string" && !Number.isNaN(new Date(valor).getTime())) ?? null;
    lista.push({ texto, pregunta: textoRecortado(datos.pregunta) || null, cuando });
  }
  const ultima = respuestaDeLaTarjeta(tarjeta);
  if (ultima && !lista.some((otra) => otra.texto === ultima.texto && (otra.pregunta ?? "") === (ultima.pregunta ?? ""))) lista.push(ultima);
  return lista
    .map((respuesta, orden) => ({ respuesta, orden }))
    .sort((a, b) => (a.respuesta.cuando && b.respuesta.cuando ? new Date(a.respuesta.cuando) - new Date(b.respuesta.cuando) : 0) || a.orden - b.orden)
    .map(({ respuesta }) => respuesta);
}

/**
 * El bloque que va a los prompts, justo después del Detalle. Acepta UNA respuesta ({ texto, pregunta }) o la lista de
 * respuestasDeLaTarjeta: un solo título y un par Pregunta/Respuesta por cada una. Sin respuesta, texto vacío.
 */
export function bloqueDeLaRespuesta(respuestas) {
  const lista = (Array.isArray(respuestas) ? respuestas : [respuestas])
    .map((respuesta) => ({ texto: textoRecortado(respuesta?.texto), pregunta: textoRecortado(respuesta?.pregunta) }))
    .filter((respuesta) => respuesta.texto);
  if (!lista.length) return "";
  return [
    "Respuesta del dueño (síguela tal cual):",
    ...lista.flatMap(({ texto, pregunta }) => [pregunta ? `Pregunta: ${pregunta}` : "", `Respuesta: ${texto}`]),
    "Ya respondió esto: no lo vuelvas a preguntar ni pongas NECESITO por lo mismo.",
  ]
    .filter(Boolean)
    .join("\n");
}

/** La orden del plan cuando el dueño ya respondió algo (solo se pone si hay al menos una respuesta). */
export const ORDEN_DE_DECISIONES_DEL_DUENO =
  'Repite las respuestas del dueño de arriba, tal cual, en la sección "SUPUESTOS:", bajo una línea "Decisiones del dueño:" (una por línea), y haz el plan siguiéndolas: así el dueño ve que se siguió lo que dijo.';

/** Las acciones que gastan otro intento con la misma tarea (reparar, otra estrategia dentro de reparar, partir). */
const ACCIONES_QUE_REINTENTAN = new Set(["reparar", "partir"]);

/**
 * Un solo intento más con la respuesta del dueño (29-nov-2026, parte 3). Si hay una respuesta sin usar y la falla iba a repararse,
 * partirse o probar otra estrategia, se escala: la tarjeta se para en ERROR con «Falló aun siguiendo tu respuesta: <causa>», sin
 * `agotado` (así revisarParadas manda el aviso de parada UNA vez). Esperar (límite de Claude, Coordinador cortado, PC cargado,
 * choque con main) y las demás decisiones siguen igual. Sin respuesta (o ya usada) devuelve la decisión tal cual.
 */
export function decisionConRespuesta(decision, tarjeta) {
  if (!decision || !ACCIONES_QUE_REINTENTAN.has(decision.accion)) return decision;
  if (!respuestaSinUsar(tarjeta)) return decision;
  const causa = String(decision.causa ?? decision.motivo ?? "sin causa conocida").replace(/\s+/g, " ").trim().replace(/[.\s]+$/, "");
  return {
    accion: "escalar",
    cuenta: true,
    conRespuestaDelDueno: true,
    ...(decision.categoria ? { categoria: decision.categoria } : {}),
    causa,
    motivo: `Falló aun siguiendo tu respuesta: ${causa}`,
  };
}

/** Regla pura de bucle.mjs: ¿lo que pide el agente es lo mismo que el dueño ya respondió (y esa respuesta aún no se probó)? -> motivo o null. */
export function motivoDePreguntaRepetida(tarjeta, necesita) {
  if (!respuestaSinUsar(tarjeta)) return null;
  const respuesta = respuestaDeLaTarjeta(tarjeta);
  const pedido = typeof necesita === "string" ? necesita : necesita?.detalle;
  if (!respuesta?.pregunta || !esLaMismaPregunta(respuesta.pregunta, pedido)) return null;
  return `Volvió a preguntar lo que ya respondiste: ${String(pedido).replace(/\s+/g, " ").trim().slice(0, 300)}`;
}

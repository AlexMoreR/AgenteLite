// Aviso de parada: reglas puras (sin base de datos y sin envíos) del WhatsApp que se le manda al dueño
// cuando una tarjeta del Coordinador se para y necesita su respuesta.
//
// EXCEPCIÓN pedida por Alexander el 27-nov-2026: este aviso lleva un formato FIJO de 3 líneas
// (encabezado, «T-número: pregunta» y el link) y por eso NO pasa por `conVerDeLaTarjeta` ni por
// `aTresLineas`, que arman los demás avisos al dueño.
import { codigoDeTarjeta } from "./reglas";
import { esperaPreguntaPrevia, esperaRespuestaDelDueno, preguntaDeLaTarjeta } from "./reglas-trabajador";
import { tituloCorto } from "./resumen-corto";
import { linkDeLaTarjeta } from "./tableros";

export type TarjetaParada = {
  id: string;
  numero?: number | null;
  titulo?: string | null;
  estado: string;
  plan?: string | null;
  resultado?: unknown;
};

const ENCABEZADO = "👩‍💻 *COORDINADOR*";
const PREGUNTA_FIJA = "¿La reintento, la parto o la cierro?";
const MAXIMO_DE_LETRAS = 200;

function objetoDe(valor: unknown): Record<string, unknown> {
  return valor && typeof valor === "object" && !Array.isArray(valor) ? (valor as Record<string, unknown>) : {};
}

function unaLinea(texto: string): string {
  return texto.replace(/\s+/g, " ").trim().slice(0, MAXIMO_DE_LETRAS).trim();
}

function textoConAlgo(valor: unknown): string | null {
  return typeof valor === "string" && valor.trim() ? valor : null;
}

/** ¿La tarjeta está parada esperando al dueño? Es la misma regla de `esperaRespuestaDelDueno`. */
export function estaParada(tarjeta: TarjetaParada): boolean {
  return esperaRespuestaDelDueno({ estado: tarjeta.estado, plan: tarjeta.plan, resultado: tarjeta.resultado });
}

/** La pregunta del aviso, en una sola línea de máximo 200 letras. */
export function preguntaDeLaParada(tarjeta: TarjetaParada): string {
  const resultado = objetoDe(tarjeta.resultado);
  // Pregunta previa (29-nov-2026): gana sobre cualquier `resultado.pregunta` viejo de una parada anterior.
  const previa = esperaPreguntaPrevia({ estado: tarjeta.estado, resultado: tarjeta.resultado }) ? textoConAlgo(objetoDe(resultado.preguntaPrevia).pregunta) : null;
  const elegida =
    previa ??
    textoConAlgo(objetoDe(resultado.error).pregunta) ??
    textoConAlgo(resultado.pregunta) ??
    preguntaDeLaTarjeta({ estado: tarjeta.estado, plan: tarjeta.plan, resultado: tarjeta.resultado }) ??
    PREGUNTA_FIJA;
  return unaLinea(elegida) || PREGUNTA_FIJA;
}

/** El texto del WhatsApp: exactamente 3 líneas unidas con \n. */
export function textoDelAvisoDeParada(tarjeta: TarjetaParada): string {
  const codigo = codigoDeTarjeta(tarjeta.numero);
  const nombre = codigo || tituloCorto(tarjeta.titulo ?? "") || "Tarjeta";
  return [ENCABEZADO, `*${nombre}:* ${preguntaDeLaParada(tarjeta)}`, linkDeLaTarjeta(tarjeta.id)].join("\n");
}

/**
 * Texto estable `estado|pregunta`: sirve para no repetir el aviso por la misma parada. Con una pregunta previa es
 * `APROBADO|ronda N|pregunta`: un aviso nuevo por cada ronda y uno solo por pregunta.
 */
export function marcaDeLaParada(tarjeta: TarjetaParada): string {
  if (esperaPreguntaPrevia({ estado: tarjeta.estado, resultado: tarjeta.resultado })) {
    const ronda = Number(objetoDe(objetoDe(tarjeta.resultado).preguntaPrevia).ronda);
    return `${tarjeta.estado}|ronda ${Number.isFinite(ronda) ? ronda : 1}|${preguntaDeLaParada(tarjeta)}`;
  }
  return `${tarjeta.estado}|${preguntaDeLaParada(tarjeta)}`;
}

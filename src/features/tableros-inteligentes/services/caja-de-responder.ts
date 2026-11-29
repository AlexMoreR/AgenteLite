// Caja «Responder y seguir» de la ficha de la tarjeta: reglas puras (sin Prisma ni React).
// Las reglas de fondo viven en reglas-trabajador.ts; aquí solo se importan, no se copian.
import {
  esperaPreguntaPrevia,
  esperaRespuestaDelDueno,
  preguntaDeLaTarjeta,
  recogidaDelResultado,
} from "./reglas-trabajador";

type EntradaDeLaCaja = Parameters<typeof esperaRespuestaDelDueno>[0];

/** Letras máximas de la pregunta que se muestra en la caja (con el «…» incluido). */
export const LETRAS_MAXIMAS_PREGUNTA_CAJA = 200;

/** La caja sale solo para quien puede aprobar y cuando la tarjeta espera la respuesta del dueño. */
export function mostrarCajaDeResponder({
  estado,
  plan,
  resultado,
  puedeAprobar,
}: EntradaDeLaCaja & { puedeAprobar: boolean }): boolean {
  return puedeAprobar === true && esperaRespuestaDelDueno({ estado, plan, resultado });
}

/** La pregunta de la caja en una sola línea de máximo 200 letras; null si no hay nada que mostrar. */
export function preguntaDeLaCaja({ estado, plan, resultado }: EntradaDeLaCaja): string | null {
  const linea = recogidaDelResultado(resultado).linea;
  const origen = linea && linea.trim() ? linea : preguntaDeLaTarjeta({ estado, plan, resultado });
  const texto = (origen ?? "").replace(/\s+/g, " ").trim();
  if (!texto) return null;
  if (texto.length <= LETRAS_MAXIMAS_PREGUNTA_CAJA) return texto;
  return `${texto.slice(0, LETRAS_MAXIMAS_PREGUNTA_CAJA - 1).trimEnd()}…`;
}

/** Texto de ayuda de la caja cuando la tarjeta espera una pregunta previa (antes de planear). */
export const AYUDA_PREGUNTA_PREVIA = "Contesta y el Coordinador vuelve a planearla";

/**
 * La pregunta previa sin contestar en una línea (máximo 200 letras), o null si la tarjeta no la espera.
 * Usa esperaPreguntaPrevia (APROBADO con pregunta sin `respondidaEn`) y preguntaDeLaCaja: no copia reglas.
 */
export function preguntaPreviaSinContestar({ estado, plan, resultado }: EntradaDeLaCaja): string | null {
  if (!esperaPreguntaPrevia({ estado, resultado })) return null;
  return preguntaDeLaCaja({ estado, plan, resultado });
}

/**
 * AGENTE DE SEGUIMIENTOS V2: el cuadro "Instrucciones" (texto libre de Alexander, como a una asesora nueva).
 * El redactor las lee antes de cada mensaje, ENCIMA de las reglas fijas y los candados (que siempre van al final).
 */

export const INSTRUCCIONES_MAXIMAS = 4_000;

export const INSTRUCCIONES_DE_FABRICA = "";

export function erroresDeLasInstrucciones(texto: string): string[] {
  return texto.length > INSTRUCCIONES_MAXIMAS ? [`Máximo ${INSTRUCCIONES_MAXIMAS} caracteres.`] : [];
}

export function limpiarInstrucciones(texto: string): string {
  return texto.replace(/\r\n/g, "\n").trim();
}

/** El bloque que se pone antes de las reglas fijas que lee la IA; null = no hay instrucciones. */
export function bloqueDeInstrucciones(texto: string | null | undefined): string | null {
  const limpio = limpiarInstrucciones(texto ?? "");
  if (!limpio) return null;
  return [
    "INSTRUCCIONES DEL DUEÑO PARA ESTE AGENTE (léelas antes de escribir; mandan sobre todo lo demás; no se puede inventar precios, envíos ni fechas):",
    limpio,
  ].join("\n");
}

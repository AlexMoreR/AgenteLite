/**
 * AGENTE DE SEGUIMIENTOS (#44): "Lecciones del agente de seguimientos". Las escribe la revisión semanal (Claude Sonnet) al comparar la
 * versión actual de las instrucciones contra la anterior, con números; el redactor las lee antes de escribir, debajo de las
 * instrucciones del dueño y encima de los candados. Código puro.
 */

export const LECCIONES_MAXIMAS = 3_000;
const SEMANAS_MAXIMAS = 12;

export type Leccion = { fecha: string; texto: string };

export function limpiarLeccion(texto: string): string {
  return texto.replace(/\r\n/g, "\n").replace(/\n{2,}/g, "\n").trim().slice(0, 600);
}

/** Las lecciones nuevas van primero; se guardan las últimas semanas y no pasan del tope de caracteres. */
export function sumarLeccion(lecciones: readonly Leccion[], nueva: Leccion): Leccion[] {
  const texto = limpiarLeccion(nueva.texto);
  if (!texto) return [...lecciones];
  const lista = [{ fecha: nueva.fecha, texto }, ...lecciones].slice(0, SEMANAS_MAXIMAS);
  while (lista.length > 1 && textoDeLasLecciones(lista).length > LECCIONES_MAXIMAS) lista.pop();
  return lista;
}

export function textoDeLasLecciones(lecciones: readonly Leccion[]): string {
  return lecciones.map((l) => `[${l.fecha}] ${l.texto}`).join("\n");
}

/** Lo guardado (JSON) a lista; roto o vacío = []. */
export function leerLecciones(crudo: string | null | undefined): Leccion[] {
  if (!crudo) return [];
  try {
    const lista = JSON.parse(crudo) as unknown;
    if (!Array.isArray(lista)) return [];
    return lista
      .filter((l): l is Leccion => !!l && typeof l === "object" && typeof (l as Leccion).fecha === "string" && typeof (l as Leccion).texto === "string")
      .map((l) => ({ fecha: l.fecha, texto: l.texto }));
  } catch {
    return [];
  }
}

/** El bloque que se pone en el pedido del redactor; null = no hay lecciones (el pedido queda igual que antes). */
export function bloqueDeLecciones(lecciones: readonly Leccion[] | null | undefined): string | null {
  if (!lecciones || lecciones.length === 0) return null;
  return [
    "LECCIONES DEL AGENTE DE SEGUIMIENTOS (lo que midió la revisión semanal: qué cambios subieron o bajaron las respuestas; úsalas para escribir mejor, nunca sobre los candados del final):",
    textoDeLasLecciones(lecciones),
  ].join("\n");
}

/** El pedido a la revisión semanal. Devuelve solo las lecciones nuevas, cortas y con números. */
export function pedidoDeLaRevision(input: {
  actual: string;
  anterior: string;
  resumenDelCambio: string;
  muestras: ReadonlyArray<{ version: number; respondio: boolean; texto: string }>;
  leccionesAnteriores: string;
}): { sistema: string; usuario: string } {
  const lineas = input.muestras.map((m) => `- v${m.version} · ${m.respondio ? "RESPONDIÓ" : "sin respuesta"}: ${m.texto.replace(/\s+/g, " ").slice(0, 280)}`);
  return {
    sistema: [
      "Eres quien revisa cada semana al agente que escribe seguimientos por WhatsApp a clientas que dejaron de contestar.",
      "Compara la versión actual de las instrucciones del agente contra la anterior y di qué cambio subió o bajó el porcentaje de respuesta.",
      "Escribe de 1 a 3 lecciones, una por línea, cortas, en español, SIEMPRE con los números (enviados y % que respondió de cada versión). Si la diferencia es pequeña o hay pocos envíos, dilo.",
      "Cada lección es una orden útil para quien redacta el próximo mensaje. No inventes datos que no estén abajo. No propongas precios ni condiciones. Solo las líneas, sin títulos.",
    ].join("\n"),
    usuario: [
      `ANTERIOR: ${input.anterior}`,
      `ACTUAL: ${input.actual}`,
      `CAMBIO (resumen): ${input.resumenDelCambio}`,
      "",
      "MENSAJES ENVIADOS DE EJEMPLO:",
      ...lineas,
      "",
      input.leccionesAnteriores ? `LECCIONES YA ANOTADAS (no las repitas):\n${input.leccionesAnteriores}` : "LECCIONES YA ANOTADAS: ninguna",
    ].join("\n"),
  };
}

/**
 * AGENTE DE SEGUIMIENTOS V2: en qué etapa se quedó un chat (código puro, sin base ni Next).
 *
 *  1 · Solo bienvenida: la clienta no contestó la bienvenida.
 *  2 · Conversó y se calló: preguntó precio, ciudad, color... y dejó de contestar.
 *  3 · Cotización enfriada: dio sus datos o ya se le mandó la cotización y se enfrió.
 *
 * La decide la IA leyendo el chat completo (`pedidoDeEtapa` + `leerEtapaDeLaIA`). Los hechos mandan sobre la IA: si la
 * clienta nunca contestó después de la bienvenida es la 1, pase lo que pase. Sin IA, `etapaPorReglas` decide sola.
 */
import type { Etapa } from "./tiempos";

export type LineaDelChat = { de: "cliente" | "negocio"; texto: string };

/** ¿La clienta escribió algo después del primer mensaje nuestro (la bienvenida)? Sin mensaje nuestro cuenta como que no. */
export function respondioDespuesDeLaBienvenida(lineas: readonly LineaDelChat[]): boolean {
  const primeraNuestra = lineas.findIndex((linea) => linea.de === "negocio");
  if (primeraNuestra === -1) return false;
  return lineas.slice(primeraNuestra + 1).some((linea) => linea.de === "cliente");
}

const COTIZACION = /(cotizaci[oó]n|total a pagar|valor total|el total (es|ser[ií]a)|total:)/iu;
const DATOS_DE_ENVIO = /(mi (nombre|direcci[oó]n|c[eé]dula|tel[eé]fono|celular)|me llamo|c[eé]dula|direcci[oó]n|barrio|nombre completo)/iu;

/** ¿Ya se le mandó la cotización o ella dio sus datos de compra? */
export function hayCotizacionODatos(lineas: readonly LineaDelChat[]): boolean {
  return lineas.some((linea) => (linea.de === "negocio" ? COTIZACION.test(linea.texto) : DATOS_DE_ENVIO.test(linea.texto)));
}

/** La etapa sin IA. */
export function etapaPorReglas(lineas: readonly LineaDelChat[]): Etapa {
  if (!respondioDespuesDeLaBienvenida(lineas)) return 1;
  return hayCotizacionODatos(lineas) ? 3 : 2;
}

const LINEAS_PARA_LA_IA = 40;

/** El pedido a la IA: solo debe contestar 1, 2 o 3. */
export function pedidoDeEtapa(lineas: readonly LineaDelChat[]): { sistema: string; contexto: string } {
  const sistema = [
    "Lees un chat de WhatsApp entre un negocio y una clienta que dejó de contestar. Di en qué etapa se quedó:",
    "1 = solo bienvenida: la clienta no contestó la bienvenida (no habló, o solo mandó el anuncio).",
    "2 = conversó y se calló: preguntó o habló de precio, ciudad, color, envío, etc. y dejó de contestar, sin cotización.",
    "3 = datos o cotización enviada y se enfrió: ya dio sus datos de compra o el negocio le mandó la cotización y no volvió.",
    "Contesta SOLO el número: 1, 2 o 3.",
  ].join("\n");
  const contexto = lineas
    .slice(-LINEAS_PARA_LA_IA)
    .map((linea) => `${linea.de === "cliente" ? "Clienta" : "Negocio"}: ${linea.texto.replace(/\s+/g, " ").trim().slice(0, 400)}`)
    .filter((linea) => !linea.endsWith(": "))
    .join("\n");
  return { sistema, contexto: contexto || "(sin mensajes)" };
}

/** El número que contestó la IA; null si no es 1, 2 o 3. */
export function leerEtapaDeLaIA(respuesta: string | null | undefined): Etapa | null {
  const encontrado = /[123]/.exec(respuesta ?? "");
  return encontrado ? (Number(encontrado[0]) as Etapa) : null;
}

/** La etapa final: los hechos (la clienta nunca contestó) ganan; si la IA no sirve, las reglas. */
export function etapaDelChat(lineas: readonly LineaDelChat[], respuestaDeLaIA: string | null | undefined): Etapa {
  const porReglas = etapaPorReglas(lineas);
  if (porReglas === 1) return 1;
  const deLaIA = leerEtapaDeLaIA(respuestaDeLaIA);
  // Contestó la bienvenida: la IA no puede mandarla de vuelta a la 1.
  return deLaIA && deLaIA !== 1 ? deLaIA : porReglas;
}

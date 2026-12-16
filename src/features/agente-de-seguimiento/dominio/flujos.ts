/**
 * AGENTE DE SEGUIMIENTOS (#45): los flujos (fotos y videos del CRM) conectados a cada caso (etapa). Código puro, sin base y sin
 * Next: lo prueba `npm run test:agente-de-seguimiento`.
 *
 * Un flujo conectado se guarda por NOMBRE (así salen los iniciales, que no conocen el id) y, si se eligió en la pantalla, también
 * con su id. La IA decide, leyendo el chat, si manda uno de los flujos conectados a la etapa del chat o un texto; aquí vive todo lo
 * que no depende de la IA: cuáles pueden salir (sin repetir) y cómo se lee su respuesta.
 */
import type { Etapa } from "./tiempos";
import { ETAPAS } from "./tiempos";

export type FlujoConectado = { nombre: string; id: string | null };
export type FlujosPorEtapa = Record<Etapa, FlujoConectado[]>;

export const FLUJOS_MAXIMOS_POR_ETAPA = 6;
const NOMBRE_MAXIMO = 120;
const ID_MAXIMO = 200;

/** Lo que trae el agente de fábrica (versión 0), pedido por Alexander el 15-dic-2026. */
export const FLUJOS_INICIALES: FlujosPorEtapa = {
  1: [{ nombre: "Foto de combo de camilla", id: null }],
  2: [{ nombre: "Video combo armado", id: null }],
  3: [
    { nombre: "Colores", id: null },
    { nombre: "Medio de pago", id: null },
  ],
};

/** Sin mayúsculas, tildes ni signos: "Medio de pago" = "medio  de pago!". */
export function normalizarNombre(texto: string): string {
  return texto
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function leerFlujo(crudo: unknown): FlujoConectado | null {
  if (typeof crudo === "string") {
    const nombre = crudo.trim();
    return nombre ? { nombre, id: null } : null;
  }
  if (!crudo || typeof crudo !== "object" || Array.isArray(crudo)) return null;
  const { nombre, id } = crudo as { nombre?: unknown; id?: unknown };
  if (typeof nombre !== "string" || !nombre.trim()) return null;
  return { nombre: nombre.trim(), id: typeof id === "string" && id.trim() ? id.trim() : null };
}

/** Lee lo guardado o lo que llega de la pantalla o del MCP. null = no tiene la forma esperada (nunca se guarda algo raro). */
export function leerFlujosCrudos(crudo: unknown): FlujosPorEtapa | null {
  if (!crudo || typeof crudo !== "object" || Array.isArray(crudo)) return null;
  const fuente = crudo as Record<string, unknown>;
  const flujos: FlujosPorEtapa = { 1: [], 2: [], 3: [] };
  for (const etapa of ETAPAS) {
    const lista = fuente[String(etapa)];
    if (lista === undefined) continue;
    if (!Array.isArray(lista)) return null;
    for (const item of lista) {
      const flujo = leerFlujo(item);
      if (!flujo) return null;
      flujos[etapa].push(flujo);
    }
  }
  return normalizarFlujos(flujos);
}

/** Sin repetidos dentro de una etapa (mismo id o mismo nombre), conservando el orden. */
export function normalizarFlujos(flujos: FlujosPorEtapa): FlujosPorEtapa {
  const salida: FlujosPorEtapa = { 1: [], 2: [], 3: [] };
  for (const etapa of ETAPAS) {
    const nombres = new Set<string>();
    const ids = new Set<string>();
    for (const flujo of flujos[etapa] ?? []) {
      const nombre = flujo.nombre.trim();
      const clave = normalizarNombre(nombre);
      if (!clave || nombres.has(clave) || (flujo.id && ids.has(flujo.id))) continue;
      nombres.add(clave);
      if (flujo.id) ids.add(flujo.id);
      salida[etapa].push({ nombre, id: flujo.id?.trim() || null });
    }
  }
  return salida;
}

export function erroresDeLosFlujos(flujos: FlujosPorEtapa): string[] {
  const errores: string[] = [];
  for (const etapa of ETAPAS) {
    const lista = flujos[etapa] ?? [];
    if (lista.length > FLUJOS_MAXIMOS_POR_ETAPA) errores.push(`La etapa ${etapa} admite hasta ${FLUJOS_MAXIMOS_POR_ETAPA} flujos.`);
    if (lista.some((f) => !f.nombre.trim() || f.nombre.length > NOMBRE_MAXIMO || (f.id?.length ?? 0) > ID_MAXIMO)) {
      errores.push(`Un flujo de la etapa ${etapa} no es válido.`);
    }
  }
  return errores;
}

export function mismosFlujos(a: FlujosPorEtapa, b: FlujosPorEtapa): boolean {
  const forma = (flujos: FlujosPorEtapa) =>
    JSON.stringify(ETAPAS.map((etapa) => (flujos[etapa] ?? []).map((f) => `${normalizarNombre(f.nombre)}|${f.id ?? ""}`)));
  return forma(a) === forma(b);
}

/** Para leerle a la persona: "Etapa 1: Foto de combo de camilla · Etapa 3: Colores, Medio de pago". */
export function textoDeLosFlujos(flujos: FlujosPorEtapa): string {
  return ETAPAS.map((etapa) => `Etapa ${etapa}: ${(flujos[etapa] ?? []).map((f) => f.nombre).join(", ") || "sin flujos"}`).join(" · ");
}

/* ------------------------------------------------------------------------------------------------
   Cuáles pueden salir en un chat
------------------------------------------------------------------------------------------------ */

/** Un flujo real del CRM (lo que devuelve getCreatedFlowItems). */
export type FlujoDelCrm = { id: string; nombre: string };

/** Un flujo conectado que sí existe en el CRM: el que se puede mandar. */
export type FlujoPosible = { id: string; nombre: string };

/** El flujo real de un conectado: por id si lo trae y existe; si no, por nombre (sin tildes ni mayúsculas). */
export function flujoDelCrm(conectado: FlujoConectado, disponibles: readonly FlujoDelCrm[]): FlujoDelCrm | null {
  if (conectado.id) {
    const porId = disponibles.find((d) => d.id === conectado.id);
    if (porId) return porId;
  }
  const clave = normalizarNombre(conectado.nombre);
  return disponibles.find((d) => normalizarNombre(d.nombre) === clave) ?? null;
}

/**
 * Los flujos que la IA puede elegir para este chat: los conectados a su etapa que existen en el CRM y que NO se le han mandado
 * ya a este chat (`yaEnviados` = ids y nombres de flujos que el agente o una asesora ya mandó en él). Nunca hay repetidos.
 */
export function flujosPosibles(input: {
  etapa: Etapa;
  conectados: FlujosPorEtapa;
  disponibles: readonly FlujoDelCrm[];
  yaEnviados: readonly string[];
}): FlujoPosible[] {
  const enviados = new Set(input.yaEnviados.flatMap((x) => [x, normalizarNombre(x)]));
  const posibles: FlujoPosible[] = [];
  for (const conectado of input.conectados[input.etapa] ?? []) {
    const real = flujoDelCrm(conectado, input.disponibles);
    if (!real || posibles.some((p) => p.id === real.id)) continue;
    if (enviados.has(real.id) || enviados.has(normalizarNombre(real.nombre))) continue;
    posibles.push({ id: real.id, nombre: real.nombre });
  }
  return posibles;
}

/* ------------------------------------------------------------------------------------------------
   Lo que contesta la IA
------------------------------------------------------------------------------------------------ */

const MARCA = /^\[\s*FLUJO\s*:\s*([^\]]+?)\s*\]/i;

/**
 * La IA empieza con `[FLUJO: nombre]` cuando quiere mandar un flujo (y sigue, si quiere, con una pregunta corta).
 * Solo vale si el nombre es uno de los posibles: cualquier otro (inventado, ya enviado, de otra etapa) se ignora y lo que sigue
 * se trata como el texto de siempre. Sin marca válida = texto.
 */
export function separarMarcaDeFlujo(respuesta: string, posibles: readonly FlujoPosible[]): { flujo: FlujoPosible | null; texto: string } {
  const limpio = respuesta.trim();
  const marca = MARCA.exec(limpio);
  if (!marca) return { flujo: null, texto: limpio };
  const resto = limpio.slice(marca[0].length).trim();
  const clave = normalizarNombre(marca[1]);
  const flujo = posibles.find((p) => normalizarNombre(p.nombre) === clave) ?? null;
  return { flujo, texto: resto };
}

/** El bloque del pedido a la IA con los flujos que puede mandar en este chat; null = no hay (el pedido queda como antes). */
export function bloqueDeFlujos(posibles: readonly FlujoPosible[], producto: string | null): string | null {
  if (posibles.length === 0) return null;
  return [
    "FLUJOS QUE PUEDES MANDAR (fotos y videos reales del negocio, a veces convencen más que un texto):",
    ...posibles.map((p) => `- ${p.nombre}`),
    `Para mandar uno, empieza tu respuesta con [FLUJO: nombre exacto] y, si quieres, sigue con UNA pregunta corta (o nada). Sin esa marca se manda un texto.`,
    `Manda un flujo solo si encaja con lo que habló la clienta${producto ? ` y con su producto (${producto})` : ""}. Si el flujo es de otro producto (por ejemplo, lavacabezas cuando ella pregunta por camillas) o no encaja con el chat, escribe un texto normal sin marca.`,
    "Nunca nombres un flujo que no esté en esta lista.",
  ].join("\n");
}

/* ------------------------------------------------------------------------------------------------
   La medición: flujo contra texto
------------------------------------------------------------------------------------------------ */

export type EnvioPorFormato = { flujo: string | null; respondioEn: Date | string | null; compro: boolean };

export type TasaDeFormato = { formato: "Flujo" | "Texto"; enviados: number; respondieron: number; porcentajeQueRespondio: number; ventas: number };

/** Cuántos de los enviados con flujo y cuántos con solo texto respondieron, para ver si los flujos recuperan más. */
export function tasasPorFormato(envios: readonly EnvioPorFormato[]): TasaDeFormato[] {
  const tasa = (formato: "Flujo" | "Texto", lista: readonly EnvioPorFormato[]): TasaDeFormato => {
    const respondieron = lista.filter((e) => e.respondioEn).length;
    return {
      formato,
      enviados: lista.length,
      respondieron,
      porcentajeQueRespondio: lista.length > 0 ? Math.round((respondieron / lista.length) * 100) : 0,
      ventas: lista.filter((e) => e.compro).length,
    };
  };
  return [tasa("Flujo", envios.filter((e) => e.flujo)), tasa("Texto", envios.filter((e) => !e.flujo))];
}

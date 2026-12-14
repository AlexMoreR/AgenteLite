/**
 * AGENTE DE SEGUIMIENTOS V2: los tiempos por etapa (código puro, sin base ni Next).
 *
 * UNA sola lista de tiempos (minutos, horas o días de silencio de la clienta) que vale igual para las 3 etapas, y un
 * "pasa a Perdido a los X días". Se guarda repetida en cada etapa para no tocar el motor ni el historial; al leer y al
 * guardar manda la lista de la etapa 1 (pedido de Alex del 14-dic-2026: "todas las etapas con la misma frecuencia"). Lo guarda `servicios/ajustes.ts` en AppSetting y se cambia desde la pantalla o por MCP.
 */

export type Etapa = 1 | 2 | 3;
export const ETAPAS: readonly Etapa[] = [1, 2, 3];

export type Unidad = "min" | "h" | "d";
export type Tiempo = { valor: number; unidad: Unidad };
export type TiemposPorEtapa = { etapas: Record<Etapa, Tiempo[]>; perdidoDias: number };

export const NOMBRE_DE_LA_ETAPA: Record<Etapa, string> = {
  1: "Etapa 1 · Solo bienvenida",
  2: "Etapa 2 · Conversó y se calló",
  3: "Etapa 3 · Cotización enfriada",
};

const LISTA_INICIAL: readonly Tiempo[] = [
  { valor: 15, unidad: "min" },
  { valor: 1, unidad: "h" },
  { valor: 1, unidad: "d" },
  { valor: 3, unidad: "d" },
];

/** La misma lista en las 3 etapas. */
export function conUnaSolaLista(lista: readonly Tiempo[], perdidoDias: number): TiemposPorEtapa {
  return { etapas: { 1: [...lista], 2: [...lista], 3: [...lista] }, perdidoDias };
}

export const TIEMPOS_INICIALES: TiemposPorEtapa = conUnaSolaLista(LISTA_INICIAL, 7);

export const TIEMPOS_MAXIMOS_POR_ETAPA = 8;
export const PERDIDO_DIAS_MAXIMOS = 60;
const UNIDADES: readonly Unidad[] = ["min", "h", "d"];
const MINUTOS_DE: Record<Unidad, number> = { min: 1, h: 60, d: 1_440 };

export function enMinutos(tiempo: Tiempo): number {
  return tiempo.valor * MINUTOS_DE[tiempo.unidad];
}

export function etiquetaDelTiempo(tiempo: Tiempo): string {
  if (tiempo.unidad === "min") return `${tiempo.valor} min`;
  if (tiempo.unidad === "h") return `${tiempo.valor} h`;
  return tiempo.valor === 1 ? "1 día" : `${tiempo.valor} días`;
}

export const esEtapa = (valor: unknown): valor is Etapa => valor === 1 || valor === 2 || valor === 3;

/** El código que se guarda en `SeguimientoDelAgente.toque`: etapa * 10 + posición (1 a 8). Los viejos (0, 1, 3, 7) no chocan. */
export function codigoDelToque(etapa: Etapa, posicion: number): number {
  return etapa * 10 + posicion;
}

export function descifrarToque(codigo: number): { etapa: Etapa; posicion: number } | null {
  const etapa = Math.floor(codigo / 10);
  const posicion = codigo % 10;
  return esEtapa(etapa) && posicion >= 1 ? { etapa, posicion } : null;
}

export function etiquetaDelToque(codigo: number): string {
  const toque = descifrarToque(codigo);
  if (toque) return `Etapa ${toque.etapa} · toque ${toque.posicion}`;
  const viejos: Record<number, string> = { 0: "1 hora", 1: "Día 1", 3: "Día 3", 7: "Día 7" };
  return viejos[codigo] ?? `Toque ${codigo}`;
}

/** Ordena de menor a mayor y quita repetidos. */
export function ordenarTiempos(lista: readonly Tiempo[]): Tiempo[] {
  const vistos = new Set<number>();
  return [...lista]
    .sort((a, b) => enMinutos(a) - enMinutos(b))
    .filter((tiempo) => {
      const minutos = enMinutos(tiempo);
      if (vistos.has(minutos)) return false;
      vistos.add(minutos);
      return true;
    });
}

/** Ordena la lista y la deja igual en las 3 etapas (manda la de la etapa 1, también con lo guardado antes por etapa). */
export function normalizarTiempos(tiempos: TiemposPorEtapa): TiemposPorEtapa {
  return conUnaSolaLista(ordenarTiempos(tiempos.etapas[1]), tiempos.perdidoDias);
}

const esTiempo = (valor: unknown): valor is Tiempo => {
  const t = valor as Partial<Tiempo> | null;
  return !!t && typeof t === "object" && Number.isInteger(t.valor) && (t.valor as number) >= 1 && UNIDADES.includes(t.unidad as Unidad);
};

/** Lo que sale mal con unos tiempos; vacío = están bien. */
export function erroresDeLosTiempos(tiempos: TiemposPorEtapa): string[] {
  const errores: string[] = [];
  if (!Number.isInteger(tiempos.perdidoDias) || tiempos.perdidoDias < 1 || tiempos.perdidoDias > PERDIDO_DIAS_MAXIMOS) {
    errores.push(`Perdido: de 1 a ${PERDIDO_DIAS_MAXIMOS} días.`);
  }
  const lista = tiempos.etapas[1];
  if (!Array.isArray(lista) || lista.length === 0) {
    errores.push("Pon al menos un tiempo.");
    return errores;
  }
  if (lista.length > TIEMPOS_MAXIMOS_POR_ETAPA) errores.push(`Máximo ${TIEMPOS_MAXIMOS_POR_ETAPA} tiempos.`);
  for (const tiempo of lista) {
    if (!esTiempo(tiempo) || tiempo.valor > 999) {
      errores.push("Cada tiempo es un número entero de 1 a 999 en minutos, horas o días.");
      break;
    }
    if (enMinutos(tiempo) >= tiempos.perdidoDias * 1_440) {
      errores.push(`${etiquetaDelTiempo(tiempo)} no cabe antes de Perdido (${tiempos.perdidoDias} días).`);
    }
  }
  return errores;
}

/** Lee lo guardado (JSON) o lo que llega de la pantalla. null = ilegible. */
export function leerTiemposCrudos(crudo: unknown): TiemposPorEtapa | null {
  const dato = crudo as { etapas?: Record<string, unknown>; perdidoDias?: unknown } | null;
  if (!dato || typeof dato !== "object" || !dato.etapas || typeof dato.etapas !== "object") return null;
  const etapas = {} as Record<Etapa, Tiempo[]>;
  for (const etapa of ETAPAS) {
    const lista = dato.etapas[String(etapa)];
    if (!Array.isArray(lista) || !lista.every(esTiempo)) return null;
    etapas[etapa] = lista.map((t) => ({ valor: t.valor, unidad: t.unidad }));
  }
  if (typeof dato.perdidoDias !== "number") return null;
  return { etapas, perdidoDias: dato.perdidoDias };
}

export function mismosTiempos(a: TiemposPorEtapa, b: TiemposPorEtapa): boolean {
  return JSON.stringify(normalizarTiempos(a)) === JSON.stringify(normalizarTiempos(b));
}

/** Para decirlo por voz: "Tiempos (iguales en las 3 etapas): 15 min, 1 h, 1 día, 3 días ...". */
export function textoDeLosTiempos(tiempos: TiemposPorEtapa): string {
  return [
    `Tiempos (iguales en las 3 etapas): ${tiempos.etapas[1].map(etiquetaDelTiempo).join(", ")}`,
    `Pasa a Perdido a los ${tiempos.perdidoDias} días`,
  ].join("\n");
}

/**
 * AGENTE DE SEGUIMIENTOS V2: los tiempos por etapa (código puro, sin base ni Next).
 *
 * Cada etapa del chat tiene su lista de tiempos (minutos, horas o días de silencio de la clienta) y hay un
 * "pasa a Perdido a los X días". Lo guarda `servicios/ajustes.ts` en AppSetting y se cambia desde la pantalla o por MCP.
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

export const TIEMPOS_INICIALES: TiemposPorEtapa = {
  etapas: {
    1: [
      { valor: 15, unidad: "min" },
      { valor: 1, unidad: "h" },
      { valor: 1, unidad: "d" },
      { valor: 3, unidad: "d" },
    ],
    2: [
      { valor: 1, unidad: "h" },
      { valor: 1, unidad: "d" },
      { valor: 3, unidad: "d" },
    ],
    3: [
      { valor: 1, unidad: "h" },
      { valor: 1, unidad: "d" },
      { valor: 3, unidad: "d" },
    ],
  },
  perdidoDias: 7,
};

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

export function normalizarTiempos(tiempos: TiemposPorEtapa): TiemposPorEtapa {
  return {
    etapas: { 1: ordenarTiempos(tiempos.etapas[1]), 2: ordenarTiempos(tiempos.etapas[2]), 3: ordenarTiempos(tiempos.etapas[3]) },
    perdidoDias: tiempos.perdidoDias,
  };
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
  for (const etapa of ETAPAS) {
    const lista = tiempos.etapas[etapa];
    if (!Array.isArray(lista) || lista.length === 0) {
      errores.push(`Etapa ${etapa}: pon al menos un tiempo.`);
      continue;
    }
    if (lista.length > TIEMPOS_MAXIMOS_POR_ETAPA) errores.push(`Etapa ${etapa}: máximo ${TIEMPOS_MAXIMOS_POR_ETAPA} tiempos.`);
    for (const tiempo of lista) {
      if (!esTiempo(tiempo) || tiempo.valor > 999) {
        errores.push(`Etapa ${etapa}: cada tiempo es un número entero de 1 a 999 en minutos, horas o días.`);
        break;
      }
      if (enMinutos(tiempo) >= tiempos.perdidoDias * 1_440) {
        errores.push(`Etapa ${etapa}: ${etiquetaDelTiempo(tiempo)} no cabe antes de Perdido (${tiempos.perdidoDias} días).`);
      }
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

/** Para decirlo por voz: "Etapa 1: 15 min, 1 h, 1 día, 3 días ...". */
export function textoDeLosTiempos(tiempos: TiemposPorEtapa): string {
  return [
    ...ETAPAS.map((etapa) => `${NOMBRE_DE_LA_ETAPA[etapa]}: ${tiempos.etapas[etapa].map(etiquetaDelTiempo).join(", ")}`),
    `Pasa a Perdido a los ${tiempos.perdidoDias} días`,
  ].join("\n");
}

/**
 * AGENTE DE SEGUIMIENTOS V2: los tiempos por etapa (código puro, sin base ni Next).
 *
 * El PRIMER seguimiento depende del grupo del chat (decisión de Alexander del 14-dic-2026, "Decisiones de Magilus"): a los
 * 15 min si la clienta solo recibió la bienvenida (etapa 1) y a la 1 h si venía conversando con la asesora (etapa 2, y también
 * la 3, cotización, porque ahí también hubo charla). Los dos se cambian desde la pantalla. Después sigue UNA sola lista igual
 * para todas (1 día, 3 días...) y "pasa a Perdido a los X días".
 *
 * Se guarda como una lista por etapa (el motor y el historial no cambian): etapa 1 = [primero de bienvenida, ...después] y
 * etapas 2 y 3 = [primero de conversando, ...después], con `porGrupo: true`. Lo guardado antes de este cambio (una sola lista
 * repetida en las 3 etapas, sin `porGrupo`) se lee así: el 1.º tiempo es el de bienvenida y, si el 2.º es de menos de un día,
 * ese es el de conversando (15 min, 1 h, 1 día... -> 15 min / 1 h / después 1 día...). Lo guarda `servicios/ajustes.ts` en
 * AppSetting y se cambia desde la pantalla o por MCP.
 */

export type Etapa = 1 | 2 | 3;
export const ETAPAS: readonly Etapa[] = [1, 2, 3];

export type Unidad = "min" | "h" | "d";
export type Tiempo = { valor: number; unidad: Unidad };
export type TiemposPorEtapa = { etapas: Record<Etapa, Tiempo[]>; perdidoDias: number; porGrupo?: true };

/** Lo que se edita en la pantalla y por MCP. */
export type TiemposEditables = { primeroBienvenida: Tiempo; primeroConversando: Tiempo; despues: Tiempo[]; perdidoDias: number };

export const NOMBRE_DE_LA_ETAPA: Record<Etapa, string> = {
  1: "Etapa 1 · Solo bienvenida",
  2: "Etapa 2 · Conversó y se calló",
  3: "Etapa 3 · Cotización enfriada",
};

const MINUTOS_DE_UN_DIA = 1_440;

/** Etapa 1 = [primero de bienvenida, ...después]; etapas 2 y 3 = [primero de conversando, ...después]. */
export function armarTiempos(editables: TiemposEditables): TiemposPorEtapa {
  const despues = ordenarTiempos(editables.despues);
  const conversando = [editables.primeroConversando, ...despues];
  return {
    etapas: { 1: [editables.primeroBienvenida, ...despues], 2: [...conversando], 3: [...conversando] },
    perdidoDias: editables.perdidoDias,
    porGrupo: true,
  };
}

/** Lo contrario de armarTiempos; también lee lo guardado antes con una sola lista (ver arriba). Sin tiempos devuelve null. */
export function separarTiempos(tiempos: TiemposPorEtapa): TiemposEditables | null {
  if (tiempos.porGrupo) {
    const [primeroBienvenida, ...despues] = tiempos.etapas[1] ?? [];
    if (!primeroBienvenida) return null;
    return { primeroBienvenida, primeroConversando: tiempos.etapas[2]?.[0] ?? primeroBienvenida, despues, perdidoDias: tiempos.perdidoDias };
  }
  const lista = ordenarTiempos(tiempos.etapas[1] ?? []);
  if (!lista[0]) return null;
  const segundoEsCorto = lista[1] !== undefined && enMinutos(lista[1]) < MINUTOS_DE_UN_DIA;
  return {
    primeroBienvenida: lista[0],
    primeroConversando: segundoEsCorto ? lista[1] : lista[0],
    despues: lista.slice(segundoEsCorto ? 2 : 1),
    perdidoDias: tiempos.perdidoDias,
  };
}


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

/** Un mensaje que salió por una ORDEN del dueño (ver ordenes.ts) se guarda con 1000 + el número de la orden: no choca con los de las etapas. */
export const BASE_DEL_TOQUE_DE_ORDEN = 1_000;
export const toqueDeOrden = (numero: number): number => BASE_DEL_TOQUE_DE_ORDEN + numero;
export const esToqueDeOrden = (codigo: number): boolean => codigo > BASE_DEL_TOQUE_DE_ORDEN;

export function etiquetaDelToque(codigo: number): string {
  if (esToqueDeOrden(codigo)) return `Orden ${codigo - BASE_DEL_TOQUE_DE_ORDEN}`;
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

/** Deja los tiempos en su forma de hoy (primero por grupo + una lista de después ordenada), también lo guardado antes. */
export function normalizarTiempos(tiempos: TiemposPorEtapa): TiemposPorEtapa {
  const editables = separarTiempos(tiempos);
  return editables ? armarTiempos(editables) : { etapas: { 1: [], 2: [], 3: [] }, perdidoDias: tiempos.perdidoDias, porGrupo: true };
}

const esTiempo = (valor: unknown): valor is Tiempo => {
  const t = valor as Partial<Tiempo> | null;
  return !!t && typeof t === "object" && Number.isInteger(t.valor) && (t.valor as number) >= 1 && UNIDADES.includes(t.unidad as Unidad);
};

/** Lo que sale mal con los tiempos editables; vacío = están bien. */
export function erroresDeLosEditables(editables: TiemposEditables): string[] {
  const errores: string[] = [];
  const perdido = editables.perdidoDias;
  if (!Number.isInteger(perdido) || perdido < 1 || perdido > PERDIDO_DIAS_MAXIMOS) {
    errores.push(`Perdido: de 1 a ${PERDIDO_DIAS_MAXIMOS} días.`);
  }
  const todos = [editables.primeroBienvenida, editables.primeroConversando, ...editables.despues];
  if (!todos.every((tiempo) => esTiempo(tiempo) && tiempo.valor <= 999)) {
    errores.push("Cada tiempo es un número entero de 1 a 999 en minutos, horas o días.");
    return errores;
  }
  if (editables.despues.length + 1 > TIEMPOS_MAXIMOS_POR_ETAPA) errores.push(`Máximo ${TIEMPOS_MAXIMOS_POR_ETAPA} tiempos.`);
  const primeroMasLargo = Math.max(enMinutos(editables.primeroBienvenida), enMinutos(editables.primeroConversando));
  if (editables.despues.some((tiempo) => enMinutos(tiempo) <= primeroMasLargo)) {
    errores.push("Los tiempos de después tienen que ser más largos que los dos primeros.");
  }
  if (Number.isInteger(perdido)) {
    for (const tiempo of todos) {
      if (enMinutos(tiempo) >= perdido * MINUTOS_DE_UN_DIA) {
        errores.push(`${etiquetaDelTiempo(tiempo)} no cabe antes de Perdido (${perdido} días).`);
        break;
      }
    }
  }
  return errores;
}

/** Lo que sale mal con unos tiempos; vacío = están bien. */
export function erroresDeLosTiempos(tiempos: TiemposPorEtapa): string[] {
  const lista = tiempos.etapas[1];
  if (!Array.isArray(lista) || lista.length === 0) {
    const errores = ["Pon al menos un tiempo."];
    if (!Number.isInteger(tiempos.perdidoDias) || tiempos.perdidoDias < 1 || tiempos.perdidoDias > PERDIDO_DIAS_MAXIMOS) {
      errores.unshift(`Perdido: de 1 a ${PERDIDO_DIAS_MAXIMOS} días.`);
    }
    return errores;
  }
  const editables = separarTiempos(tiempos);
  return editables ? erroresDeLosEditables(editables) : ["Pon al menos un tiempo."];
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
  return { etapas, perdidoDias: dato.perdidoDias, ...((dato as { porGrupo?: unknown }).porGrupo === true ? { porGrupo: true as const } : {}) };
}

export function mismosTiempos(a: TiemposPorEtapa, b: TiemposPorEtapa): boolean {
  return JSON.stringify(normalizarTiempos(a)) === JSON.stringify(normalizarTiempos(b));
}

/** Para decirlo por voz: "Primer seguimiento: 15 min si solo recibió la bienvenida; 1 h si venía conversando ...". */
export function textoDeLosTiempos(tiempos: TiemposPorEtapa): string {
  const editables = separarTiempos(tiempos);
  if (!editables) return `Sin tiempos\nPasa a Perdido a los ${tiempos.perdidoDias} días`;
  return [
    `Primer seguimiento: ${etiquetaDelTiempo(editables.primeroBienvenida)} si solo recibió la bienvenida; ` +
      `${etiquetaDelTiempo(editables.primeroConversando)} si venía conversando con la asesora (también con cotización)`,
    `Después (igual para todas): ${editables.despues.length ? editables.despues.map(etiquetaDelTiempo).join(", ") : "ninguno"}`,
    `Pasa a Perdido a los ${tiempos.perdidoDias} días`,
  ].join("\n");
}

/** Los de fábrica (versión 0). Al final del archivo: arma la lista con funciones y constantes de arriba. */
export const TIEMPOS_INICIALES: TiemposPorEtapa = armarTiempos({
  // La escalera de Alexander (22-dic-2026): 15 min → 1 h → 3 d → 7 d para todas. El de 7 días es el cierre amable y 24 h
  // después sin respuesta pasa a Descarte (8 días). El papel de cada paso está en dominio/variantes.ts (prueba A/B).
  primeroBienvenida: { valor: 15, unidad: "min" },
  primeroConversando: { valor: 15, unidad: "min" },
  despues: [
    { valor: 1, unidad: "h" },
    { valor: 3, unidad: "d" },
    { valor: 7, unidad: "d" },
  ],
  perdidoDias: 8,
});

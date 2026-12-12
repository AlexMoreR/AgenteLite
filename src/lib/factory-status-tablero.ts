import { type ColumnaFabrica, type JobTablero } from "@/lib/factory-status";
import { MINUTOS_SIN_SENAL_ACTIVA, MINUTOS_SIN_SENAL_INACTIVA, formatearDuracion } from "@/lib/factory-status";

/*
  Funciones puras del tablero de /admin/fabrica: agrupar por columna, contar y dar formato.
  Sin React, sin base y sin `next`, para probarlas solas.
*/

/*
  Solo se dibujan cinco columnas: «entrada» se muestra dentro de Especificación y «revision» dentro de
  Construcción (la tarjeta lleva un badge). Es solo agrupación visual; los estados de la fábrica no cambian.
*/
export type ColumnaVisible = Exclude<ColumnaFabrica, "entrada" | "revision">;

export const COLUMNAS_VISIBLES: readonly ColumnaVisible[] = [
  "especificacion",
  "construccion",
  "aprobacion",
  "necesita_humano",
  "terminado",
];

export const TITULOS_COLUMNA: Record<ColumnaVisible, string> = {
  especificacion: "Especificación",
  construccion: "Construcción",
  aprobacion: "Aprobación",
  necesita_humano: "Necesita humano",
  terminado: "Terminado",
};

/** Columna donde se dibuja un trabajo. */
export function columnaVisible(columna: ColumnaFabrica): ColumnaVisible {
  if (columna === "entrada") return "especificacion";
  if (columna === "revision") return "construccion";
  return columna;
}

/** Texto del badge de una tarjeta cuya columna real se absorbió en otra; null si no aplica. */
export function badgeDeColumna(columna: ColumnaFabrica): string | null {
  if (columna === "entrada") return "Entrada";
  if (columna === "revision") return "En revisión";
  return null;
}

export type ColumnaTablero = {
  id: ColumnaVisible;
  titulo: string;
  tarjetas: JobTablero[];
  cantidad: number;
};

function marcaDeOrden(job: JobTablero): number {
  // Lo más reciente arriba: por `startedAt`, y en Terminado por `finishedAt`.
  const valor = job.column === "terminado" ? (job.finishedAt ?? job.startedAt) : job.startedAt;
  const ms = valor ? Date.parse(valor) : NaN;
  return Number.isNaN(ms) ? 0 : ms;
}

/** Las cinco columnas, en orden fijo, aunque estén vacías. */
export function agruparPorColumna(jobs: readonly JobTablero[]): ColumnaTablero[] {
  return COLUMNAS_VISIBLES.map((id) => {
    const tarjetas = jobs.filter((job) => columnaVisible(job.column) === id).sort((a, b) => marcaDeOrden(b) - marcaDeOrden(a));
    return { id, titulo: TITULOS_COLUMNA[id], tarjetas, cantidad: tarjetas.length };
  });
}

export function hayTarjetasActivas(jobs: readonly JobTablero[]): boolean {
  return jobs.some((job) => job.state === "active");
}

/** "AlexMoreR/AgenteLite" → "AgenteLite". */
export function repoCorto(repo: string): string {
  const partes = repo.split("/");
  return partes[partes.length - 1] || repo;
}

/** "12 min", "1 h 05 min", "2 d 3 h". Menos de un minuto: "< 1 min". */
export function formatearTiempo(segundos: number): string {
  const total = Math.max(0, Math.floor(segundos));
  const minutosTotales = Math.floor(total / 60);
  if (minutosTotales < 1) return "< 1 min";
  if (minutosTotales < 60) return `${minutosTotales} min`;
  const horasTotales = Math.floor(minutosTotales / 60);
  if (horasTotales < 24) return `${horasTotales} h ${String(minutosTotales % 60).padStart(2, "0")} min`;
  return `${Math.floor(horasTotales / 24)} d ${horasTotales % 24} h`;
}

/** Tiempo de la tarjeta: de `startedAt` a ahora, o hasta `finishedAt` si ya terminó. Null si no hay inicio. */
export function tiempoDeTarjeta(job: Pick<JobTablero, "startedAt" | "finishedAt">, ahoraMs: number): string | null {
  const inicio = job.startedAt ? Date.parse(job.startedAt) : NaN;
  if (Number.isNaN(inicio)) return null;
  const fin = job.finishedAt ? Date.parse(job.finishedAt) : NaN;
  const hasta = Number.isNaN(fin) ? ahoraMs : fin;
  return formatearTiempo((hasta - inicio) / 1000);
}

const numeroCosto = new Intl.NumberFormat("es-CO", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** "US$ 1,69"; "—" si no hay costo. */
export function formatearCosto(costo: number | null): string {
  if (costo === null || !Number.isFinite(costo)) return "—";
  return `US$ ${numeroCosto.format(costo)}`;
}

export const ETIQUETAS_CHEQUEO = {
  build: "build",
  code: "código",
  tests: "pruebas",
  security: "seguridad",
} as const;

export const TEXTO_RESULTADO = { pass: "Pasó", fail: "Falló", pending: "Pendiente" } as const;

export const TEXTO_RIESGO = { low: "Bajo", medium: "Medio", high: "Alto" } as const;

/** Aviso de datos viejos del tablero, o null si está al día. */
export function avisoSinSenal(receivedAtMs: number, hayActivas: boolean, ahoraMs: number): string | null {
  const segundos = (ahoraMs - receivedAtMs) / 1000;
  const limite = (hayActivas ? MINUTOS_SIN_SENAL_ACTIVA : MINUTOS_SIN_SENAL_INACTIVA) * 60;
  return segundos > limite ? `Sin señal de la fábrica desde hace ${formatearDuracion(segundos)}` : null;
}

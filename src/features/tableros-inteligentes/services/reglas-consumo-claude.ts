/*
  Reglas puras del consumo de Claude por pieza (T-587, parte 3). Sin Prisma ni red: las usan el servicio, el latido y las pruebas.
  Todo en hora de Bogotá (UTC-5, sin cambio de horario).
*/

const MS_HORA = 3_600_000;
const MS_DIA = 24 * MS_HORA;
const DESFASE_BOGOTA_MS = -5 * MS_HORA;

/** Una fecha corrida a la hora de Bogotá: sus getUTC* leen la hora de pared de Bogotá. */
const enBogota = (fecha: Date) => new Date(fecha.getTime() + DESFASE_BOGOTA_MS);
const dosDigitos = (n: number) => String(n).padStart(2, "0");
const diaTexto = (f: Date) => `${f.getUTCFullYear()}-${dosDigitos(f.getUTCMonth() + 1)}-${dosDigitos(f.getUTCDate())}`;

export type SemanaBogota = {
  /** Lunes, 'AAAA-MM-DD'. */
  lunes: string;
  /** Domingo, 'AAAA-MM-DD'. */
  domingo: string;
  /** El lunes a las 00:00 de Bogotá (inclusive). */
  desde: Date;
  /** El lunes siguiente a las 00:00 de Bogotá (exclusive). */
  hasta: Date;
  /** Hora de Bogotá del primer y último tramo de la semana: 'AAAA-MM-DDT00' y 'AAAA-MM-DDT23'. */
  horaDesde: string;
  horaHasta: string;
};

/** El lunes a domingo (hora de Bogotá) que contiene a `fecha`. */
export function semanaBogota(fecha: Date): SemanaBogota {
  const local = enBogota(fecha);
  const diasDesdeLunes = (local.getUTCDay() + 6) % 7;
  const lunesLocal = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - diasDesdeLunes));
  const domingoLocal = new Date(lunesLocal.getTime() + 6 * MS_DIA);
  const desde = new Date(lunesLocal.getTime() - DESFASE_BOGOTA_MS);
  const lunes = diaTexto(lunesLocal);
  const domingo = diaTexto(domingoLocal);
  return { lunes, domingo, desde, hasta: new Date(desde.getTime() + 7 * MS_DIA), horaDesde: `${lunes}T00`, horaHasta: `${domingo}T23` };
}

/** La semana a partir de su lunes 'AAAA-MM-DD'; null si el texto no es una fecha. */
export function semanaDeLunes(lunes: unknown): SemanaBogota | null {
  if (typeof lunes !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(lunes)) return null;
  const mediodia = new Date(`${lunes}T12:00:00-05:00`);
  if (Number.isNaN(mediodia.getTime())) return null;
  const semana = semanaBogota(mediodia);
  return semana.lunes === lunes ? semana : null;
}

/** La hora de Bogotá como 'AAAA-MM-DDTHH'. */
export function horaBogota(fecha: Date): string {
  const local = enBogota(fecha);
  return `${diaTexto(local)}T${dosDigitos(local.getUTCHours())}`;
}

/** El mediodía del lunes de la semana (hora de Bogotá): la fecha de las filas «a mano». */
export const lunesAMediodia = (semana: SemanaBogota): Date => new Date(semana.desde.getTime() + 12 * MS_HORA);

export type FilaDeConsumo = {
  pieza: string;
  paso: string;
  modelo: string;
  intento: number;
  ok: boolean;
  costoUsd: number;
  origen: string;
};

export type PuntoDeHistorial = { hora: string; sesionPct: number; semanaPct: number | null };

export type PiezaResumen = {
  pieza: string;
  costoUsd: number;
  /** % del costo total; la suma de todas las piezas da 100 (0 si no hay costo). */
  porcentaje: number;
  corridas: number;
  /** Lo gastado en reintentos (intento >= 2 o ok = falso). */
  reintentosUsd: number;
  reintentos: number;
  aMano: boolean;
};

export type ResumenSemanal = {
  piezas: PiezaResumen[];
  totalUsd: number;
  historial: PuntoDeHistorial[];
};

const modeloCorto = (modelo: string) => {
  const m = modelo.toLowerCase();
  for (const nombre of ["sonnet", "opus", "haiku"]) if (m.includes(nombre)) return nombre;
  return modelo || "desconocido";
};

/** El nombre con que se muestra la pieza de una fila. */
export function nombreDePieza(fila: Pick<FilaDeConsumo, "pieza" | "paso" | "modelo">): string {
  const { pieza } = fila;
  if (pieza === "coach") return "Coach";
  if (pieza === "conversaciones-alexander") return "Conversaciones de Alexander";
  if (pieza.startsWith("rutina:")) return `Rutina · ${pieza.slice(7)}`;
  if (pieza.startsWith("agente:")) return `Agente · ${pieza.slice(7)}`;
  return `Coordinador · ${fila.paso} · ${modeloCorto(fila.modelo)}`;
}

/** Los % enteros de cada valor, repartidos por mayor resto para que sumen exactamente 100 (todo 0 si el total es 0). */
export function porcentajesQueSuman100(valores: number[]): number[] {
  const total = valores.reduce((a, b) => a + b, 0);
  if (!(total > 0)) return valores.map(() => 0);
  const exactos = valores.map((v) => (v / total) * 100);
  const piso = exactos.map(Math.floor);
  let faltan = 100 - piso.reduce((a, b) => a + b, 0);
  const orden = exactos.map((e, i) => ({ i, resto: e - Math.floor(e) })).sort((a, b) => b.resto - a.resto || a.i - b.i);
  for (const { i } of orden) {
    if (faltan <= 0) break;
    piso[i] += 1;
    faltan -= 1;
  }
  return piso;
}

/** Agrupa las filas por pieza, de la que más costó a la que menos. */
export function resumenSemanal(filas: FilaDeConsumo[], historial: PuntoDeHistorial[] = []): ResumenSemanal {
  const grupos = new Map<string, Omit<PiezaResumen, "porcentaje">>();
  for (const fila of filas) {
    const nombre = nombreDePieza(fila);
    const g = grupos.get(nombre) ?? { pieza: nombre, costoUsd: 0, corridas: 0, reintentosUsd: 0, reintentos: 0, aMano: false };
    const costo = Number.isFinite(fila.costoUsd) ? fila.costoUsd : 0;
    g.costoUsd += costo;
    g.corridas += 1;
    if (fila.intento >= 2 || fila.ok === false) {
      g.reintentosUsd += costo;
      g.reintentos += 1;
    }
    if (fila.origen === "manual") g.aMano = true;
    grupos.set(nombre, g);
  }
  const ordenadas = [...grupos.values()].sort((a, b) => b.costoUsd - a.costoUsd || a.pieza.localeCompare(b.pieza));
  const porcentajes = porcentajesQueSuman100(ordenadas.map((g) => g.costoUsd));
  return {
    piezas: ordenadas.map((g, i) => ({ ...g, porcentaje: porcentajes[i] })),
    totalUsd: ordenadas.reduce((a, g) => a + g.costoUsd, 0),
    historial: [...historial].sort((a, b) => a.hora.localeCompare(b.hora)),
  };
}

/**
 * Pasa un % de uso semanal a dólares: cuánto cuesta 1 % = lo medido de la semana (sin las filas a mano) / el % semanal
 * más alto que se vio. Null si no hay con qué estimarlo (sin costo medido o sin % semanal).
 */
export function costoDePorcentaje(porcentaje: number, filas: FilaDeConsumo[], historial: PuntoDeHistorial[]): number | null {
  const medido = filas.filter((f) => f.origen !== "manual").reduce((a, f) => a + (Number.isFinite(f.costoUsd) ? f.costoUsd : 0), 0);
  const tope = historial.reduce((a, p) => Math.max(a, p.semanaPct ?? 0), 0);
  if (!(medido > 0) || !(tope > 0)) return null;
  return Math.round(((porcentaje * medido) / tope) * 10_000) / 10_000;
}

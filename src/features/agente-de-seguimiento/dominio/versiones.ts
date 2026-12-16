/**
 * AGENTE DE SEGUIMIENTOS (#44): los números de cada versión de las instrucciones y de los tiempos. Código puro, sin base y sin Next:
 * lo prueba `npm run test:agente-de-seguimiento`.
 *
 * Cada envío guarda con qué versión se escribió. Los envíos de antes de que se guardara (versión null) se atribuyen por la
 * fecha: la versión que estaba vigente cuando salieron, según la fecha de cada cambio del historial.
 */
import { porcentaje } from "./medicion";

export type CambioDeVersion = { version: number; fecha: string; resumen: string };

export type EnvioPorVersion = {
  creadoEn: Date;
  /** La versión guardada en el envío; null = envío de antes de guardarla. */
  version: number | null;
  respondioEn: Date | null;
  avisoCalienteEn: Date | null;
  compro: boolean;
};

export type NumerosDeVersion = {
  version: number;
  /** Cuándo empezó a regir; null = la versión 0 (de fábrica). */
  desde: string | null;
  resumen: string;
  enviados: number;
  respondieron: number;
  /** % que respondió, entero. */
  porcentajeQueRespondio: number;
  calientes: number;
  ventas: number;
  esLaActual: boolean;
};

/** La versión vigente en una fecha según el historial (el cambio más nuevo primero o en cualquier orden). */
export function versionVigenteEn(cambios: readonly CambioDeVersion[], cuando: Date): number {
  let version = 0;
  let desde = -Infinity;
  for (const cambio of cambios) {
    const t = Date.parse(cambio.fecha);
    if (Number.isNaN(t) || t > cuando.getTime()) continue;
    if (t >= desde) {
      desde = t;
      version = cambio.version;
    }
  }
  return version;
}

/**
 * Una fila por versión que existe (la 0, la actual y las del historial), la más nueva primero, con sus envíos.
 * El resumen de la versión 0 es "De fábrica".
 */
export function armarVersiones(input: {
  envios: readonly EnvioPorVersion[];
  cambios: readonly CambioDeVersion[];
  versionActual: number;
  deFabrica?: string;
}): NumerosDeVersion[] {
  const filas = new Map<number, NumerosDeVersion>();
  const fila = (version: number): NumerosDeVersion => {
    let f = filas.get(version);
    if (!f) {
      f = { version, desde: null, resumen: version === 0 ? (input.deFabrica ?? "De fábrica") : "—", enviados: 0, respondieron: 0, porcentajeQueRespondio: 0, calientes: 0, ventas: 0, esLaActual: version === input.versionActual };
      filas.set(version, f);
    }
    return f;
  };
  fila(0);
  fila(input.versionActual);
  for (const cambio of input.cambios) {
    const f = fila(cambio.version);
    f.desde = cambio.fecha;
    f.resumen = cambio.resumen || "Cambio";
  }
  for (const envio of input.envios) {
    const f = fila(envio.version ?? versionVigenteEn(input.cambios, envio.creadoEn));
    f.enviados += 1;
    if (envio.respondioEn) f.respondieron += 1;
    if (envio.avisoCalienteEn) f.calientes += 1;
    if (envio.compro) f.ventas += 1;
  }
  const lista = [...filas.values()];
  for (const f of lista) f.porcentajeQueRespondio = porcentaje(f.respondieron, f.enviados);
  return lista.sort((a, b) => b.version - a.version);
}

/** La versión actual y la que la precede en el tiempo (la de más abajo que tuvo envíos o, si no, la inmediata). null = no hay con qué comparar. */
export function paraComparar(versiones: readonly NumerosDeVersion[]): { actual: NumerosDeVersion; anterior: NumerosDeVersion } | null {
  const actual = versiones.find((v) => v.esLaActual);
  if (!actual) return null;
  const previas = versiones.filter((v) => v.version < actual.version);
  const anterior = previas.find((v) => v.enviados > 0) ?? null;
  return anterior ? { actual, anterior } : null;
}

export const ENVIADOS_MINIMOS_PARA_COMPARAR = 20;

export function sePuedeComparar(par: { actual: NumerosDeVersion; anterior: NumerosDeVersion } | null): par is { actual: NumerosDeVersion; anterior: NumerosDeVersion } {
  return par !== null && par.actual.enviados >= ENVIADOS_MINIMOS_PARA_COMPARAR && par.anterior.enviados >= ENVIADOS_MINIMOS_PARA_COMPARAR;
}

export const lineaDeVersion = (v: NumerosDeVersion) =>
  `v${v.version}: ${v.enviados} enviados, ${v.respondieron} respondieron (${v.porcentajeQueRespondio} %), ${v.calientes} calientes, ${v.ventas} ventas`;

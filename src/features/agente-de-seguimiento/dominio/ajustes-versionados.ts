/**
 * AGENTE DE SEGUIMIENTOS V2: ajustes con versión, historial y deshacer (código puro). Sirve para las instrucciones
 * (texto) y para los tiempos por etapa. Versión 0 = lo de fábrica (sin fila guardada). Mismas reglas que las
 * instrucciones de seguimientos: leer la versión antes de cambiar, cada cambio sube la versión y deja la foto anterior.
 */

export type Guardado<T> = { version: number; actualizadoEl: string | null; actualizadoPor: string | null; valor: T };
export type CambioGuardado<T> = { version: number; anterior: number; fecha: string; quien: string; resumen: string; valorAnterior: T };

export const CAMBIOS_QUE_SE_GUARDAN = 30;

export function guardadoInicial<T>(valor: T): Guardado<T> {
  return { version: 0, actualizadoEl: null, actualizadoPor: null, valor };
}

/** El guardado nuevo y el historial (el cambio más nuevo primero, con tope). */
export function nuevaVersionDelAjuste<T>(input: {
  actual: Guardado<T>;
  valorNuevo: T;
  historial: readonly CambioGuardado<T>[];
  quien: string;
  resumen: string;
  ahora: Date;
}): { guardado: Guardado<T>; historial: CambioGuardado<T>[] } {
  const version = input.actual.version + 1;
  const fecha = input.ahora.toISOString();
  const cambio: CambioGuardado<T> = {
    version,
    anterior: input.actual.version,
    fecha,
    quien: input.quien,
    resumen: input.resumen.trim().slice(0, 200) || "Cambio",
    valorAnterior: input.actual.valor,
  };
  return {
    guardado: { version, actualizadoEl: fecha, actualizadoPor: input.quien, valor: input.valorNuevo },
    historial: [cambio, ...input.historial].slice(0, CAMBIOS_QUE_SE_GUARDAN),
  };
}

/** El valor que había en una versión (la actual, una del historial, o la de fábrica para la 0). null = ya no está. */
export function valorDeLaVersion<T>(input: { actual: Guardado<T>; historial: readonly CambioGuardado<T>[]; inicial: T; version: number }): T | null {
  if (input.version === input.actual.version) return input.actual.valor;
  if (input.version === 0) return input.inicial;
  // La foto de la versión N es el "valorAnterior" del cambio que la reemplazó (N + 1 se hizo desde N).
  const reemplazo = input.historial.find((cambio) => cambio.anterior === input.version);
  return reemplazo ? reemplazo.valorAnterior : null;
}

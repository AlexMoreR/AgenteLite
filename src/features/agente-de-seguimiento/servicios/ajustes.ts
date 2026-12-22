import { prisma } from "@/lib/prisma";

import {
  guardadoInicial,
  nuevaVersionDelAjuste,
  valorDeLaVersion,
  type CambioGuardado,
  type Guardado,
} from "../dominio/ajustes-versionados";
import {
  HORARIO_DE_FABRICA,
  erroresDelHorario,
  leerHorarioCrudo,
  mismoHorario,
  normalizarHorario,
  type HorarioDelAgente,
} from "../dominio/horario";
import { FLUJOS_INICIALES, erroresDeLosFlujos, leerFlujosCrudos, mismosFlujos, type FlujosPorEtapa } from "../dominio/flujos";
import { INSTRUCCIONES_DE_FABRICA, erroresDeLasInstrucciones, limpiarInstrucciones } from "../dominio/instrucciones";
import {
  TIEMPOS_INICIALES,
  erroresDeLosTiempos,
  leerTiemposCrudos,
  mismosTiempos,
  normalizarTiempos,
  type TiemposPorEtapa,
} from "../dominio/tiempos";
import { VARIANTES_DE_FABRICA, erroresDeLasVariantes, leerVariantesCrudas, mismasVariantes, type VariantesPorPaso } from "../dominio/variantes";

/**
 * AGENTE DE SEGUIMIENTOS V2: donde se guardan las instrucciones y los tiempos por etapa (AppSetting, una fila por negocio y
 * otra con el historial). Los usan la pantalla, el MCP y el redactor. Sin fila = lo de fábrica (versión 0): no hace falta migración.
 */

type Definicion<T> = {
  nombre: string;
  clave: (workspaceId: string) => string;
  claveHistorial: (workspaceId: string) => string;
  inicial: T;
  leerValor: (crudo: unknown) => T | null;
  errores: (valor: T) => string[];
  iguales: (a: T, b: T) => boolean;
};

export const AJUSTE_INSTRUCCIONES: Definicion<string> = {
  nombre: "instrucciones",
  clave: (workspaceId) => `agente-seguimiento:instrucciones:${workspaceId}`,
  claveHistorial: (workspaceId) => `agente-seguimiento:instrucciones-historial:${workspaceId}`,
  inicial: INSTRUCCIONES_DE_FABRICA,
  leerValor: (crudo) => (typeof crudo === "string" ? crudo : null),
  errores: erroresDeLasInstrucciones,
  iguales: (a, b) => limpiarInstrucciones(a) === limpiarInstrucciones(b),
};

export const AJUSTE_TIEMPOS: Definicion<TiemposPorEtapa> = {
  nombre: "tiempos",
  clave: (workspaceId) => `agente-seguimiento:tiempos:${workspaceId}`,
  claveHistorial: (workspaceId) => `agente-seguimiento:tiempos-historial:${workspaceId}`,
  inicial: TIEMPOS_INICIALES,
  leerValor: leerTiemposCrudos,
  errores: erroresDeLosTiempos,
  iguales: mismosTiempos,
};

export const AJUSTE_FLUJOS: Definicion<FlujosPorEtapa> = {
  nombre: "flujos",
  clave: (workspaceId) => `agente-seguimiento:flujos:${workspaceId}`,
  claveHistorial: (workspaceId) => `agente-seguimiento:flujos-historial:${workspaceId}`,
  inicial: FLUJOS_INICIALES,
  leerValor: leerFlujosCrudos,
  errores: erroresDeLosFlujos,
  iguales: mismosFlujos,
};

/** El horario en que escribe el agente (20-dic-2026): días de la semana y horas, hora de Colombia. */
export const AJUSTE_HORARIO: Definicion<HorarioDelAgente> = {
  nombre: "horario",
  clave: (workspaceId) => `agente-seguimiento:horario:${workspaceId}`,
  claveHistorial: (workspaceId) => `agente-seguimiento:horario-historial:${workspaceId}`,
  inicial: HORARIO_DE_FABRICA,
  leerValor: leerHorarioCrudo,
  errores: erroresDelHorario,
  iguales: mismoHorario,
};

/** La prueba A/B por paso (22-dic-2026): la guía A y B de cada paso de la escalera (dominio/variantes.ts). */
export const AJUSTE_VARIANTES: Definicion<VariantesPorPaso> = {
  nombre: "variantes",
  clave: (workspaceId) => `agente-seguimiento:variantes:${workspaceId}`,
  claveHistorial: (workspaceId) => `agente-seguimiento:variantes-historial:${workspaceId}`,
  inicial: VARIANTES_DE_FABRICA,
  leerValor: leerVariantesCrudas,
  errores: erroresDeLasVariantes,
  iguales: mismasVariantes,
};

function leerGuardado<T>(definicion: Definicion<T>, crudo: string | null | undefined): Guardado<T> | null {
  if (!crudo) return guardadoInicial(definicion.inicial);
  try {
    const dato = JSON.parse(crudo) as Partial<Guardado<unknown>> | null;
    if (!dato || typeof dato !== "object" || !Number.isInteger(dato.version) || (dato.version as number) < 0) return null;
    const valor = definicion.leerValor(dato.valor);
    if (valor === null) return null;
    return {
      version: dato.version as number,
      actualizadoEl: typeof dato.actualizadoEl === "string" ? dato.actualizadoEl : null,
      actualizadoPor: typeof dato.actualizadoPor === "string" ? dato.actualizadoPor : null,
      valor,
    };
  } catch {
    return null;
  }
}

function leerHistorialGuardado<T>(definicion: Definicion<T>, crudo: string | null | undefined): CambioGuardado<T>[] {
  if (!crudo) return [];
  try {
    const lista = JSON.parse(crudo) as unknown;
    if (!Array.isArray(lista)) return [];
    const cambios: CambioGuardado<T>[] = [];
    for (const item of lista as Array<Partial<CambioGuardado<unknown>>>) {
      const valorAnterior = definicion.leerValor(item?.valorAnterior);
      if (valorAnterior === null || !Number.isInteger(item.version) || !Number.isInteger(item.anterior)) continue;
      cambios.push({
        version: item.version as number,
        anterior: item.anterior as number,
        fecha: String(item.fecha ?? ""),
        quien: String(item.quien ?? ""),
        resumen: String(item.resumen ?? ""),
        valorAnterior,
      });
    }
    return cambios;
  } catch {
    return [];
  }
}

/** Lo guardado del negocio. Si la fila está rota, lanza: no se guarda encima. */
export async function leerAjuste<T>(workspaceId: string, definicion: Definicion<T>): Promise<Guardado<T>> {
  const fila = await prisma.appSetting.findUnique({ where: { key: definicion.clave(workspaceId) } });
  const guardado = leerGuardado(definicion, fila?.value);
  if (!guardado) {
    throw new Error(`Lo guardado de ${definicion.nombre} está ilegible. Para arreglarlo, vuelve a la versión 0 (lo de fábrica).`);
  }
  return guardado;
}

/** Para quien usa el ajuste mientras trabaja: nunca lanza; roto o sin base = lo de fábrica. */
export async function leerAjusteParaUsar<T>(workspaceId: string, definicion: Definicion<T>): Promise<T> {
  try {
    const fila = await prisma.appSetting.findUnique({ where: { key: definicion.clave(workspaceId) } });
    return leerGuardado(definicion, fila?.value)?.valor ?? definicion.inicial;
  } catch {
    return definicion.inicial;
  }
}

/** La versión vigente del ajuste, para guardarla en cada envío. Nunca lanza: roto o sin base = null (no se sabe). */
export async function leerVersionDelAjuste<T>(workspaceId: string, definicion: Definicion<T>): Promise<number | null> {
  try {
    const fila = await prisma.appSetting.findUnique({ where: { key: definicion.clave(workspaceId) } });
    return leerGuardado(definicion, fila?.value)?.version ?? null;
  } catch {
    return null;
  }
}

export async function leerHistorialDelAjuste<T>(workspaceId: string, definicion: Definicion<T>): Promise<CambioGuardado<T>[]> {
  const fila = await prisma.appSetting.findUnique({ where: { key: definicion.claveHistorial(workspaceId) } });
  return leerHistorialGuardado(definicion, fila?.value);
}

async function escribir<T>(workspaceId: string, definicion: Definicion<T>, guardado: Guardado<T>, historial: CambioGuardado<T>[]) {
  const claveHistorial = definicion.claveHistorial(workspaceId);
  const clave = definicion.clave(workspaceId);
  // Primero el historial: si lo segundo falla, la foto de antes ya quedó y no se pierde nada.
  await prisma.appSetting.upsert({
    where: { key: claveHistorial },
    create: { key: claveHistorial, value: JSON.stringify(historial) },
    update: { value: JSON.stringify(historial) },
  });
  await prisma.appSetting.upsert({
    where: { key: clave },
    create: { key: clave, value: JSON.stringify(guardado) },
    update: { value: JSON.stringify(guardado) },
  });
}

/** Guarda lo nuevo si la versión leída sigue siendo la actual (`versionLeida` null = sin esa exigencia, la pantalla). */
export async function guardarAjuste<T>(input: {
  workspaceId: string;
  definicion: Definicion<T>;
  versionLeida: number | null;
  valorNuevo: T;
  quien: string;
  resumen: string;
}): Promise<Guardado<T>> {
  const errores = input.definicion.errores(input.valorNuevo);
  if (errores.length) throw new Error(`${errores.join(" ")} No se guardó nada.`);
  const [actual, historial] = await Promise.all([
    leerAjuste(input.workspaceId, input.definicion),
    leerHistorialDelAjuste(input.workspaceId, input.definicion),
  ]);
  if (input.versionLeida !== null && actual.version !== input.versionLeida) {
    throw new Error(`No se guardó: cambió (leíste la versión ${input.versionLeida} y ahora es la ${actual.version}). Vuelve a leer.`);
  }
  if (input.definicion.iguales(actual.valor, input.valorNuevo)) throw new Error("Es igual a lo que ya está: no hay nada que cambiar.");
  const resultado = nuevaVersionDelAjuste({
    actual,
    valorNuevo: input.valorNuevo,
    historial,
    quien: input.quien,
    resumen: input.resumen,
    ahora: new Date(),
  });
  await escribir(input.workspaceId, input.definicion, resultado.guardado, resultado.historial);
  return resultado.guardado;
}

/** Vuelve a una versión (sin número, a la anterior). Volver también es un cambio: deja una versión nueva. */
export async function volverAjuste<T>(input: {
  workspaceId: string;
  definicion: Definicion<T>;
  version: number | null;
  quien: string;
}): Promise<{ guardado: Guardado<T>; desde: number; a: number }> {
  const [actual, historial] = await Promise.all([
    leerAjuste(input.workspaceId, input.definicion),
    leerHistorialDelAjuste(input.workspaceId, input.definicion),
  ]);
  const destino = input.version ?? actual.version - 1;
  if (!Number.isInteger(destino) || destino < 0) {
    throw new Error(actual.version === 0 ? "Ya está lo de fábrica (versión 0): no hay versión anterior." : "La versión tiene que ser un número entero desde 0.");
  }
  if (destino === actual.version) throw new Error(`La versión ${destino} es la que está activa: no hay nada que volver.`);
  if (destino > actual.version) throw new Error(`No existe la versión ${destino}: la actual es la ${actual.version}.`);
  const valor = valorDeLaVersion({ actual, historial, inicial: input.definicion.inicial, version: destino });
  if (valor === null) throw new Error(`La versión ${destino} ya no está en el historial (se guardan las últimas 30).`);
  const resultado = nuevaVersionDelAjuste({
    actual,
    valorNuevo: valor,
    historial,
    quien: input.quien,
    resumen: destino === 0 ? "Volver a la versión 0 (lo de fábrica)" : `Volver a la versión ${destino}`,
    ahora: new Date(),
  });
  await escribir(input.workspaceId, input.definicion, resultado.guardado, resultado.historial);
  return { guardado: resultado.guardado, desde: actual.version, a: destino };
}

export const leerInstruccionesDelAgente = (workspaceId: string) => leerAjusteParaUsar(workspaceId, AJUSTE_INSTRUCCIONES);

/** Los tiempos vigentes, ordenados y siempre válidos (si lo guardado no sirve, los de fábrica). */
export async function leerTiemposDelAgente(workspaceId: string): Promise<TiemposPorEtapa> {
  const tiempos = normalizarTiempos(await leerAjusteParaUsar(workspaceId, AJUSTE_TIEMPOS));
  return erroresDeLosTiempos(tiempos).length ? TIEMPOS_INICIALES : tiempos;
}

/** Los flujos conectados a cada etapa, siempre válidos (si lo guardado no sirve, los de fábrica). */
export const leerFlujosDelAgente = (workspaceId: string) => leerAjusteParaUsar(workspaceId, AJUSTE_FLUJOS);

/**
 * El horario vigente, siempre válido (si lo guardado no sirve, el de fábrica). Se lee en cada vuelta del reloj y en cada
 * envío: un cambio por MCP vale desde la vuelta siguiente (al minuto), sin reiniciar nada.
 */
export async function leerHorarioDelAgente(workspaceId: string): Promise<HorarioDelAgente> {
  const horario = normalizarHorario(await leerAjusteParaUsar(workspaceId, AJUSTE_HORARIO));
  return erroresDelHorario(horario).length ? HORARIO_DE_FABRICA : horario;
}

/** Las variantes vigentes, siempre válidas (si lo guardado no sirve, las de fábrica). */
export async function leerVariantesDelAgente(workspaceId: string): Promise<VariantesPorPaso> {
  const variantes = await leerAjusteParaUsar(workspaceId, AJUSTE_VARIANTES);
  return erroresDeLasVariantes(variantes).length ? VARIANTES_DE_FABRICA : variantes;
}

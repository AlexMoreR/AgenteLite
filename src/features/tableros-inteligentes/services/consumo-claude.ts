import { prisma } from "@/lib/prisma";

import { ErrorDelTrabajador, type ContextoTrabajador } from "./trabajador";

/*
  Consumo de Claude por corrida (T-587, paso 2). El Coordinador manda en lotes las filas que anota en
  consumo-pendiente.jsonl; aquí cada fila se valida por separado (una mala se descarta, no tumba el lote) y se
  guarda con skipDuplicates por idCorrida: si el Coordinador reenvía una fila, no se duplica.
*/

export const MAX_FILAS_POR_LOTE = 200;

const PIEZA_VALIDA = /^(coordinador|coach|conversaciones-alexander|rutina:[\w .\-áéíóúñÁÉÍÓÚÑ]{1,60}|agente:[\w .\-áéíóúñÁÉÍÓÚÑ]{1,60})$/;
const ORIGENES = ["coordinador", "manual"];

type Fila = {
  workspaceId: string;
  fecha: Date;
  pieza: string;
  paso: string;
  modelo: string;
  tarjetaId: string | null;
  intento: number;
  ok: boolean;
  tokensEntrada: number;
  tokensSalida: number;
  cacheLeida: number;
  cacheCreada: number;
  costoUsd: number;
  segundos: number;
  origen: string;
  idCorrida: string;
};

const texto = (valor: unknown, max: number) => (typeof valor === "string" ? valor.trim().slice(0, max) : "");
const noNegativo = (valor: unknown, entero: boolean): number | null => {
  if (valor === undefined || valor === null || valor === "") return 0;
  const n = Number(valor);
  if (!Number.isFinite(n) || n < 0 || n > 1e12) return null;
  return entero ? Math.round(n) : n;
};

/** Una fila lista para guardar, o null si no sirve (sin id de corrida, fecha rara, pieza o números inválidos). */
export function filaDeConsumo(entrada: unknown, workspaceId: string): Fila | null {
  if (!entrada || typeof entrada !== "object" || Array.isArray(entrada)) return null;
  const e = entrada as Record<string, unknown>;
  const idCorrida = texto(e.idCorrida, 80);
  const paso = texto(e.paso, 40);
  if (!idCorrida || !paso || typeof e.ok !== "boolean") return null;
  const fecha = new Date(typeof e.fecha === "string" ? e.fecha : NaN);
  if (Number.isNaN(fecha.getTime())) return null;
  const pieza = texto(e.pieza, 80) || "coordinador";
  if (!PIEZA_VALIDA.test(pieza)) return null;
  const origen = texto(e.origen, 20) || "coordinador";
  if (!ORIGENES.includes(origen)) return null;
  const tokensEntrada = noNegativo(e.tokensEntrada, true);
  const tokensSalida = noNegativo(e.tokensSalida, true);
  const cacheLeida = noNegativo(e.cacheLeida, true);
  const cacheCreada = noNegativo(e.cacheCreada, true);
  const costoUsd = noNegativo(e.costoUsd, false);
  const segundos = noNegativo(e.segundos, false);
  const intento = noNegativo(e.intento ?? 1, true);
  if ([tokensEntrada, tokensSalida, cacheLeida, cacheCreada, costoUsd, segundos, intento].some((n) => n === null)) return null;
  if (tokensEntrada! > 2e9 || tokensSalida! > 2e9 || cacheLeida! > 2e9 || cacheCreada! > 2e9 || intento! > 1000) return null;
  return {
    workspaceId,
    fecha,
    pieza,
    paso,
    modelo: texto(e.modelo, 80),
    tarjetaId: texto(e.tarjetaId, 80) || null,
    intento: intento || 1,
    ok: e.ok,
    tokensEntrada: tokensEntrada!,
    tokensSalida: tokensSalida!,
    cacheLeida: cacheLeida!,
    cacheCreada: cacheCreada!,
    costoUsd: costoUsd!,
    segundos: segundos!,
    origen,
    idCorrida,
  };
}

/** Guarda el lote: cada fila se valida sola. -> { guardadas (nuevas), rechazadas (malas) }; las repetidas no cuentan en ninguna. */
export async function guardarCorridas(contexto: ContextoTrabajador, filas: unknown) {
  if (!Array.isArray(filas)) throw new ErrorDelTrabajador("Falta la lista de corridas (filas).", 400);
  if (filas.length > MAX_FILAS_POR_LOTE) throw new ErrorDelTrabajador(`Máximo ${MAX_FILAS_POR_LOTE} filas por envío.`, 400);
  const buenas: Fila[] = [];
  let rechazadas = 0;
  for (const entrada of filas) {
    const fila = filaDeConsumo(entrada, contexto.workspaceId);
    if (fila) buenas.push(fila);
    else rechazadas += 1;
  }
  if (!buenas.length) return { guardadas: 0, rechazadas };
  const resultado = await prisma.consumoClaude.createMany({ data: buenas, skipDuplicates: true });
  return { guardadas: resultado.count, rechazadas };
}

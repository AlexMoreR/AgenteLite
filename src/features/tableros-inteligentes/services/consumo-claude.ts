import { prisma } from "@/lib/prisma";

import type { ContextoTrabajador } from "./trabajador";

/*
  Consumo de Claude por corrida (T-587, parte 2). El Coordinador manda sus corridas en lotes
  (POST /api/trabajador/consumo). Cada fila se valida por separado: una fila mala se descarta y no tumba el lote.
  Una fila repetida (mismo negocio e idCorrida) se salta: el índice único es (workspaceId, idCorrida), así que un
  idCorrida igual de OTRO negocio nunca descarta la de este.
*/

export const MAX_FILAS_POR_LOTE = 200;

const ORIGENES = ["coordinador", "manual"];
const PIEZA_VALIDA = /^(coordinador|coach|conversaciones-alexander|rutina:[\w .-]{1,80}|agente:[\w .-]{1,80})$/;

type FilaValida = {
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

const texto = (valor: unknown, max: number) => (typeof valor === "string" && valor.trim() && valor.length <= max ? valor.trim() : null);

/** Un entero >= 0 (cae a 0 si no es número), con tope para que un dato absurdo no rompa el INT de la base. */
const entero = (valor: unknown) => {
  const n = Number(valor);
  return Number.isFinite(n) && n >= 0 ? Math.min(Math.round(n), 2_000_000_000) : 0;
};
const decimal = (valor: unknown) => {
  const n = Number(valor);
  return Number.isFinite(n) && n >= 0 ? Math.min(n, 1_000_000_000) : 0;
};

/** La fila lista para guardar, o null si no sirve. El negocio sale de la clave, nunca de la fila. */
export function filaDeConsumo(entrada: unknown, workspaceId: string): FilaValida | null {
  if (!entrada || typeof entrada !== "object" || Array.isArray(entrada)) return null;
  const f = entrada as Record<string, unknown>;
  const idCorrida = texto(f.idCorrida, 100);
  const paso = texto(f.paso, 60);
  const modelo = f.modelo == null ? "desconocido" : texto(f.modelo, 100);
  const pieza = texto(f.pieza ?? "coordinador", 120);
  const origen = texto(f.origen ?? "coordinador", 30);
  const fecha = typeof f.fecha === "string" || typeof f.fecha === "number" ? new Date(f.fecha) : null;
  if (!idCorrida || !paso || !modelo || !pieza || !origen) return null;
  if (!PIEZA_VALIDA.test(pieza) || !ORIGENES.includes(origen)) return null;
  if (!fecha || Number.isNaN(fecha.getTime())) return null;
  if (typeof f.ok !== "boolean") return null;
  const tarjetaId = f.tarjetaId == null ? null : texto(f.tarjetaId, 100);
  return {
    workspaceId,
    fecha,
    pieza,
    paso,
    modelo,
    tarjetaId,
    intento: Math.max(1, entero(f.intento)),
    ok: f.ok,
    tokensEntrada: entero(f.tokensEntrada),
    tokensSalida: entero(f.tokensSalida),
    cacheLeida: entero(f.cacheLeida),
    cacheCreada: entero(f.cacheCreada),
    costoUsd: decimal(f.costoUsd),
    segundos: decimal(f.segundos),
    origen,
    idCorrida,
  };
}

/** Guarda el lote. -> { guardadas, rechazadas } (rechazadas = filas malas; las repetidas no cuentan como guardadas ni como malas). */
export async function guardarCorridas(contexto: ContextoTrabajador, filas: unknown): Promise<{ guardadas: number; rechazadas: number }> {
  const lista = Array.isArray(filas) ? filas.slice(0, MAX_FILAS_POR_LOTE) : [];
  const buenas: FilaValida[] = [];
  const vistos = new Set<string>();
  let rechazadas = Array.isArray(filas) ? Math.max(0, filas.length - lista.length) : 0;
  for (const entrada of lista) {
    const fila = filaDeConsumo(entrada, contexto.workspaceId);
    if (!fila) {
      rechazadas += 1;
      continue;
    }
    if (vistos.has(fila.idCorrida)) continue;
    vistos.add(fila.idCorrida);
    buenas.push(fila);
  }
  if (!buenas.length) return { guardadas: 0, rechazadas };
  const resultado = await prisma.consumoClaude.createMany({ data: buenas, skipDuplicates: true });
  return { guardadas: resultado.count, rechazadas };
}

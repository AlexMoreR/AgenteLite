import { prisma } from "@/lib/prisma";

import { costoDePorcentaje, lunesAMediodia, resumenSemanal, semanaBogota, semanaDeLunes, type ResumenSemanal } from "./reglas-consumo-claude";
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

/* ──────────────────────────────────────────────────────────────── lo que se ve en el panel ── */

const MAX_COSTO_A_MANO_USD = 10_000;

/** La semana pedida ('AAAA-MM-DD' del lunes) o, si no sirve o no viene, la de hoy. */
const semanaPedida = (semana: unknown) => (semana == null ? semanaBogota(new Date()) : semanaDeLunes(semana));

async function leerFilasEHistorial(workspaceId: string, semana: ReturnType<typeof semanaBogota>) {
  const [filas, horas] = await Promise.all([
    prisma.consumoClaude.findMany({
      where: { workspaceId, fecha: { gte: semana.desde, lt: semana.hasta } },
      select: { pieza: true, paso: true, modelo: true, intento: true, ok: true, costoUsd: true, origen: true },
    }),
    prisma.usoClaudeHora.findMany({
      where: { workspaceId, hora: { gte: semana.horaDesde, lte: semana.horaHasta } },
      select: { hora: true, sesionPct: true, semanaPct: true },
      orderBy: { hora: "asc" },
    }),
  ]);
  return { filas, horas };
}

/** El consumo de la semana (lunes a domingo, Bogotá) del negocio: por pieza y el % de uso hora por hora. */
export async function leerConsumoSemana(contexto: { workspaceId: string }, semana?: string | null): Promise<ResumenSemanal & { semana: string }> {
  const s = semanaPedida(semana);
  if (!s) throw new Error("La semana no es válida.");
  const { filas, horas } = await leerFilasEHistorial(contexto.workspaceId, s);
  return { ...resumenSemanal(filas, horas), semana: s.lunes };
}

/**
 * Anota a mano lo que no se mide solo (rutinas, Coach, agentes de área, conversaciones de Alexander): una fila origen 'manual'
 * con un idCorrida único. Con un % en vez de dólares, se pasa a dólares con lo medido de la semana (costoDePorcentaje).
 */
export async function anotarConsumoAMano(
  contexto: { workspaceId: string },
  datos: { pieza: unknown; semana: unknown; costoUsd?: unknown; porcentaje?: unknown },
): Promise<{ ok: true; costoUsd: number } | { ok: false; error: string }> {
  const pieza = typeof datos.pieza === "string" ? datos.pieza.trim() : "";
  if (!pieza || pieza === "coordinador" || !PIEZA_VALIDA.test(pieza)) return { ok: false, error: "Elige la pieza: una rutina, el Coach, un agente de área o las conversaciones de Alexander." };
  const semana = semanaDeLunes(datos.semana);
  if (!semana) return { ok: false, error: "La semana no es válida." };
  let costoUsd: number | null = null;
  if (datos.costoUsd != null && datos.costoUsd !== "") {
    const n = Number(datos.costoUsd);
    if (!Number.isFinite(n) || n <= 0 || n > MAX_COSTO_A_MANO_USD) return { ok: false, error: `El costo va entre 0 y ${MAX_COSTO_A_MANO_USD.toLocaleString("es-CO")} dólares.` };
    costoUsd = n;
  } else if (datos.porcentaje != null && datos.porcentaje !== "") {
    const p = Number(datos.porcentaje);
    if (!Number.isFinite(p) || p <= 0 || p > 100) return { ok: false, error: "El % va entre 0 y 100." };
    const { filas, horas } = await leerFilasEHistorial(contexto.workspaceId, semana);
    costoUsd = costoDePorcentaje(p, filas, horas);
    if (costoUsd === null || costoUsd > MAX_COSTO_A_MANO_USD) return { ok: false, error: "Todavía no hay con qué pasar el % a dólares en esa semana. Anota el costo en dólares." };
  } else {
    return { ok: false, error: "Escribe el costo en dólares o el %." };
  }
  await prisma.consumoClaude.create({
    data: {
      workspaceId: contexto.workspaceId,
      fecha: lunesAMediodia(semana),
      pieza,
      paso: "manual",
      modelo: "desconocido",
      intento: 1,
      ok: true,
      costoUsd,
      origen: "manual",
      idCorrida: `manual:${crypto.randomUUID()}`,
    },
  });
  return { ok: true, costoUsd };
}

import { prisma } from "@/lib/prisma";

import { armarVersiones, type CambioDeVersion, type NumerosDeVersion } from "../dominio/versiones";
import { conRespuestaATiempo, yaSeMide } from "../dominio/respuesta-a-tiempo";
import { AJUSTE_INSTRUCCIONES, AJUSTE_TIEMPOS, leerAjuste, leerHistorialDelAjuste } from "./ajustes";

/** Los números de cada versión de las instrucciones y de los tiempos (#44). Solo lee. */

export type VersionesDelAgente = { instrucciones: NumerosDeVersion[]; tiempos: NumerosDeVersion[] };

type Envio = {
  conversationId: string;
  creadoEn: Date;
  versionInstrucciones: number | null;
  versionTiempos: number | null;
  respondioEn: Date | null;
  avisoCalienteEn: Date | null;
  compro: boolean;
};

const MAXIMO_DE_ENVIOS = 20_000;

/** Los envíos que ya cumplieron sus 24 h, con la misma cuenta de respuestas de la prueba A/B. */
export async function leerEnviosParaVersiones(workspaceId: string, desde?: Date, ahora: Date = new Date()): Promise<Envio[]> {
  const filas = await prisma.seguimientoDelAgente.findMany({
    where: { workspaceId, estado: "ENVIADO", ...(desde ? { creadoEn: { gte: desde } } : {}) },
    orderBy: { creadoEn: "desc" },
    take: MAXIMO_DE_ENVIOS,
    select: { conversationId: true, creadoEn: true, versionInstrucciones: true, versionTiempos: true, respondioEn: true, avisoCalienteEn: true, compro: true },
  });
  return conRespuestaATiempo(filas).filter((fila) => yaSeMide(fila, ahora));
}

export async function versionesDeInstrucciones(workspaceId: string, envios?: Envio[]): Promise<NumerosDeVersion[]> {
  const [actual, historial, filas] = await Promise.all([
    leerAjuste(workspaceId, AJUSTE_INSTRUCCIONES).catch(() => null),
    leerHistorialDelAjuste(workspaceId, AJUSTE_INSTRUCCIONES),
    envios ?? leerEnviosParaVersiones(workspaceId),
  ]);
  const cambios: CambioDeVersion[] = historial.map((c) => ({ version: c.version, fecha: c.fecha, resumen: c.resumen }));
  return armarVersiones({
    envios: filas.map((f) => ({ ...f, version: f.versionInstrucciones })),
    cambios,
    versionActual: actual?.version ?? 0,
  });
}

export async function versionesDeTiempos(workspaceId: string, envios?: Envio[]): Promise<NumerosDeVersion[]> {
  const [actual, historial, filas] = await Promise.all([
    leerAjuste(workspaceId, AJUSTE_TIEMPOS).catch(() => null),
    leerHistorialDelAjuste(workspaceId, AJUSTE_TIEMPOS),
    envios ?? leerEnviosParaVersiones(workspaceId),
  ]);
  const cambios: CambioDeVersion[] = historial.map((c) => ({ version: c.version, fecha: c.fecha, resumen: c.resumen }));
  return armarVersiones({
    envios: filas.map((f) => ({ ...f, version: f.versionTiempos })),
    cambios,
    versionActual: actual?.version ?? 0,
  });
}

export async function leerVersiones(workspaceId: string): Promise<VersionesDelAgente> {
  const envios = await leerEnviosParaVersiones(workspaceId);
  const [instrucciones, tiempos] = await Promise.all([versionesDeInstrucciones(workspaceId, envios), versionesDeTiempos(workspaceId, envios)]);
  return { instrucciones, tiempos };
}

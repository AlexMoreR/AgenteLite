import { prisma } from "@/lib/prisma";

import { leerModo } from "../dominio/evento-de-conversion";
import { mandarConversionesDePauta } from "./conversiones-meta";
import { sincronizarOrigenesDelChat } from "./origen-del-chat";
import { sincronizarVentasDePauta } from "./ventas-de-gestion";

const DIAS_ATRAS = 60;

/** Todos los negocios con anuncios guardados. Un negocio que falla no frena a los demás. */
export async function correrPautaDeTodos(ahora = new Date()) {
  const bogota = new Date(ahora.getTime() - 5 * 3_600_000);
  const hasta = bogota.toISOString().slice(0, 10);
  const desde = new Date(bogota.getTime() - DIAS_ATRAS * 86_400_000).toISOString().slice(0, 10);
  const negocios = await prisma.$queryRaw<Array<{ workspaceId: string }>>`
    SELECT DISTINCT "workspaceId" FROM "Contact" WHERE "metadata"->>'adSourceId' IS NOT NULL
  `;
  // Y los negocios con el aviso a Meta prendido (PRUEBA o ACTIVO): ahora se avisa toda venta, venga o no de un anuncio.
  const prendidos = await prisma.appSetting.findMany({
    where: { key: { startsWith: "meta-conversiones:modo:" } },
    select: { key: true, value: true },
  });
  const ids = new Set(negocios.map((n) => n.workspaceId));
  for (const fila of prendidos) {
    if (leerModo(fila.value) !== "APAGADO") ids.add(fila.key.slice("meta-conversiones:modo:".length));
  }
  const resultados: Record<string, unknown> = {};
  for (const workspaceId of ids) {
    try {
      const origenes = await sincronizarOrigenesDelChat(workspaceId, ahora);
      const ventas = await sincronizarVentasDePauta(workspaceId, desde, hasta);
      // El aviso a Meta tiene su propio try/catch: si falla, la corrida de pauta sigue igual.
      let conversionesMeta: unknown;
      try {
        conversionesMeta = await mandarConversionesDePauta(workspaceId, ahora);
      } catch (error) {
        const mensaje = error instanceof Error ? error.message : String(error);
        console.error("[cron/pauta] conversiones Meta", { workspaceId, error: mensaje });
        conversionesMeta = { error: mensaje };
      }
      resultados[workspaceId] = { origenes, ventas, conversionesMeta };
    } catch (error) {
      console.error("[cron/pauta] error", { workspaceId, error: error instanceof Error ? error.message : String(error) });
      resultados[workspaceId] = { error: error instanceof Error ? error.message : String(error) };
    }
  }
  return resultados;
}

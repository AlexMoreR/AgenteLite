import { esComboDeCamilla } from "@/lib/contraentrega";
import { buscarUbicaciones } from "@/lib/envios-gestion";

import { catalogoActivo } from "./catalogo";
import type { BusquedaDeEnvio } from "../motor/envio-por-ciudad";

/**
 * Issue #65: el envío y el total de la ciudad que dijo la clienta, desde Gestión
 * (`/api/transporte/ubicaciones`, contrato sin cambios). Nunca lanza: null = Gestión no respondió.
 */
export async function buscarEnvioParaElV3(
  workspaceId: string,
  ciudad: string,
  productoId: string | null,
): Promise<BusquedaDeEnvio | null> {
  try {
    const producto = productoId ? (await catalogoActivo(workspaceId)).find((fila) => fila.id === productoId) ?? null : null;
    const busqueda = await buscarUbicaciones(workspaceId, ciudad, producto?.codigo ?? null);
    if (!("ok" in busqueda)) return null;
    const precio = busqueda.producto?.precio ?? producto?.precio ?? null;
    return {
      resultados: busqueda.resultados,
      precioDelProducto: typeof precio === "number" && precio > 0 ? precio : null,
      esCombo: esComboDeCamilla(producto ? { codigo: producto.codigo, categoria: producto.categoria } : null),
    };
  } catch (error) {
    console.warn("[agente-v3] envio de Gestion", error instanceof Error ? error.message : error);
    return null;
  }
}

"use server";

import { requireClientWorkspaceAccess } from "@/lib/client-workspace-access";
import { personaPuedeAprobar } from "@/features/tableros-inteligentes/services/reglas";
import { tableroDeFeatures, type TableroDeFeatures } from "@/features/tableros-inteligentes/services/tablero-de-features";
import { alcanceDe, historialDeTarjeta, type ResultadoVista } from "@/features/tableros-inteligentes/services/tableros";

/*
  Tablero IA, vista tipo tablero de Features (27-nov-2026, parte 1 de 3): solo LEE las tarjetas que cuelgan del Área
  Features, repartidas en columnas por estado. No cambia ninguna tarjeta. El permiso es el mismo de trabajosTerminadosAction:
  la sesión, el negocio de la sesión y solo el dueño o el ADMIN (personaPuedeAprobar).
*/

// En un archivo "use server" solo se exportan funciones async: el texto queda sin exportar.
const SIN_PERMISO_TABLERO_DE_FEATURES = "El tablero de Features lo ve solo el dueño del negocio.";

export async function tableroDeFeaturesAction(): Promise<{ ok: true; tablero: TableroDeFeatures } | { ok: false; error: string }> {
  const access = await requireClientWorkspaceAccess("tableros_inteligentes");
  if (!personaPuedeAprobar(access)) return { ok: false, error: SIN_PERMISO_TABLERO_DE_FEATURES };
  try {
    return { ok: true, tablero: await tableroDeFeatures(access.workspaceId) };
  } catch {
    return { ok: false, error: "No se pudo leer el tablero de Features" };
  }
}

/** Lo que muestra el panel de un desarrollo (28-nov-2026): la tarjeta con lo pedido, el plan y el resultado. */
export type DesarrolloParaPanel = {
  id: string;
  codigo: string;
  titulo: string;
  estado: string;
  repo: string | null;
  area: string | null;
  detalle: string;
  plan: string | null;
  resultado: ResultadoVista | null;
};

/** El documento de un desarrollo de la tabla Desarrollos. Solo lee; mismo permiso que la tabla. */
export async function documentoDeDesarrolloAction(
  tarjetaId: string,
): Promise<{ ok: true; desarrollo: DesarrolloParaPanel } | { ok: false; error: string }> {
  const access = await requireClientWorkspaceAccess("tableros_inteligentes");
  if (!personaPuedeAprobar(access)) return { ok: false, error: SIN_PERMISO_TABLERO_DE_FEATURES };
  try {
    const { tarjeta } = await historialDeTarjeta(alcanceDe(access), tarjetaId);
    return {
      ok: true,
      desarrollo: {
        id: tarjeta.id,
        codigo: tarjeta.codigo,
        titulo: tarjeta.titulo,
        estado: tarjeta.estado,
        repo: tarjeta.repo,
        area: tarjeta.area,
        detalle: tarjeta.detalle,
        plan: tarjeta.plan,
        resultado: tarjeta.resultado,
      },
    };
  } catch (fallo) {
    return { ok: false, error: fallo instanceof Error ? fallo.message : "No se pudo leer el desarrollo" };
  }
}

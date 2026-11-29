"use server";

import { requireClientWorkspaceAccess } from "@/lib/client-workspace-access";
import { anotarConsumoAMano, leerConsumoSemana } from "@/features/tableros-inteligentes/services/consumo-claude";
import { personaPuedeAprobar } from "@/features/tableros-inteligentes/services/reglas";
import type { PiezaResumen, PuntoDeHistorial } from "@/features/tableros-inteligentes/services/reglas-consumo-claude";

export type ConsumoSemanaVista = { semana: string; piezas: PiezaResumen[]; totalUsd: number; historial: PuntoDeHistorial[] };

const SOLO_EL_DUENO = "El consumo de Claude lo ve y lo anota solo el dueño del negocio.";

/** El dueño o el ADMIN (personaPuedeAprobar), como el panel del Coordinador. El negocio sale siempre de la sesión. */
async function accesoDelDueno() {
  const access = await requireClientWorkspaceAccess("tableros_inteligentes");
  return personaPuedeAprobar(access) ? access : null;
}

export async function leerConsumoSemanaAction(semana?: string | null): Promise<{ ok: true; consumo: ConsumoSemanaVista } | { ok: false; error: string }> {
  const access = await accesoDelDueno();
  if (!access) return { ok: false, error: SOLO_EL_DUENO };
  try {
    return { ok: true, consumo: await leerConsumoSemana({ workspaceId: access.workspaceId }, semana ?? null) };
  } catch (error) {
    console.warn("[consumo-claude] no se pudo leer la semana", error instanceof Error ? error.message : String(error));
    return { ok: false, error: "No se pudo leer el consumo. Intenta de nuevo." };
  }
}

export async function anotarConsumoAManoAction(datos: {
  pieza: string;
  semana: string;
  costoUsd?: number | string | null;
  porcentaje?: number | string | null;
}): Promise<{ ok: true; costoUsd: number } | { ok: false; error: string }> {
  const access = await accesoDelDueno();
  if (!access) return { ok: false, error: SOLO_EL_DUENO };
  try {
    return await anotarConsumoAMano(
      { workspaceId: access.workspaceId },
      { pieza: datos?.pieza, semana: datos?.semana, costoUsd: datos?.costoUsd, porcentaje: datos?.porcentaje },
    );
  } catch (error) {
    console.warn("[consumo-claude] no se pudo anotar a mano", error instanceof Error ? error.message : String(error));
    return { ok: false, error: "No se pudo guardar. Intenta de nuevo." };
  }
}

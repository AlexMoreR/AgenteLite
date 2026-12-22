"use server";

import { revalidatePath } from "next/cache";

import { auth } from "@/auth";
import { leerTiemposCrudos, normalizarTiempos } from "@/features/agente-de-seguimiento/dominio/tiempos";
import { limpiarInstrucciones } from "@/features/agente-de-seguimiento/dominio/instrucciones";
import { leerFlujosCrudos } from "@/features/agente-de-seguimiento/dominio/flujos";
import { aplicarCambio, type CambioDeVariantes } from "@/features/agente-de-seguimiento/dominio/variantes";
import {
  AJUSTE_FLUJOS,
  AJUSTE_INSTRUCCIONES,
  AJUSTE_TIEMPOS,
  AJUSTE_VARIANTES,
  guardarAjuste,
  leerAjuste,
} from "@/features/agente-de-seguimiento/servicios/ajustes";
import { guardarInterruptor } from "@/features/agente-de-seguimiento/servicios/candidatos";
import { getClientWorkspaceAccessForUser } from "@/lib/client-workspace-access";
import { puedeSupervisar } from "@/lib/permisos-del-equipo";

/**
 * EL INTERRUPTOR DEL AGENTE DE SEGUIMIENTOS (T-1277). Solo lo mueve quien puede supervisar (dueño, administradores
 * y supervisora). Sube APAGADO. Prenderlo apaga los seguimientos automáticos viejos y empieza a mandar mensajes a
 * las clientas en la siguiente hora laboral; apagarlo los devuelve como estaban.
 */

type Resultado = { ok: true; activo: boolean } | { ok: false; error: string };
type ResultadoDeGuardar = { ok: true } | { ok: false; error: string };

async function quienPuede(): Promise<{ workspaceId: string; nombre: string } | null> {
  const session = await auth();
  if (!session?.user?.id) return null;
  const access = await getClientWorkspaceAccessForUser(session.user.id);
  if (!access || !(await puedeSupervisar(access))) return null;
  return { workspaceId: access.workspaceId, nombre: session.user.name?.trim() || "Panel" };
}

export async function cambiarInterruptorDelAgenteDeSeguimientoAction(activo: boolean): Promise<Resultado> {
  const quien = await quienPuede();
  if (!quien) return { ok: false, error: "Sin permiso." };
  try {
    await guardarInterruptor(quien.workspaceId, Boolean(activo));
  } catch {
    return { ok: false, error: "No se pudo guardar el interruptor." };
  }
  revalidatePath("/cliente/agente-de-seguimiento");
  return { ok: true, activo: Boolean(activo) };
}

/** "Es igual a lo que ya está" no es un error para quien aprieta Guardar. */
const ES_IGUAL = /^Es igual/;

function mensajeCorto(error: unknown): string {
  const mensaje = error instanceof Error ? error.message : "";
  return mensaje.replace(/ No se guardó nada\.$/, "") || "No se pudo guardar.";
}

export async function guardarInstruccionesDelAgenteAction(texto: string): Promise<ResultadoDeGuardar> {
  const quien = await quienPuede();
  if (!quien) return { ok: false, error: "Sin permiso." };
  try {
    await guardarAjuste({
      workspaceId: quien.workspaceId,
      definicion: AJUSTE_INSTRUCCIONES,
      versionLeida: null,
      valorNuevo: limpiarInstrucciones(typeof texto === "string" ? texto : ""),
      quien: quien.nombre,
      resumen: "Cambio desde la pantalla",
    });
  } catch (error) {
    if (!ES_IGUAL.test(error instanceof Error ? error.message : "")) return { ok: false, error: mensajeCorto(error) };
  }
  revalidatePath("/cliente/agente-de-seguimiento");
  return { ok: true };
}

export async function guardarFlujosDelAgenteAction(flujos: unknown): Promise<ResultadoDeGuardar> {
  const quien = await quienPuede();
  if (!quien) return { ok: false, error: "Sin permiso." };
  const leidos = leerFlujosCrudos(flujos);
  if (!leidos) return { ok: false, error: "Los flujos no son válidos." };
  try {
    await guardarAjuste({
      workspaceId: quien.workspaceId,
      definicion: AJUSTE_FLUJOS,
      versionLeida: null,
      valorNuevo: leidos,
      quien: quien.nombre,
      resumen: "Cambio desde la pantalla",
    });
  } catch (error) {
    if (!ES_IGUAL.test(error instanceof Error ? error.message : "")) return { ok: false, error: mensajeCorto(error) };
  }
  revalidatePath("/cliente/agente-de-seguimiento");
  return { ok: true };
}

export async function guardarTiemposDelAgenteAction(tiempos: unknown): Promise<ResultadoDeGuardar> {
  const quien = await quienPuede();
  if (!quien) return { ok: false, error: "Sin permiso." };
  const leidos = leerTiemposCrudos(tiempos);
  if (!leidos) return { ok: false, error: "Los tiempos no son válidos." };
  try {
    await guardarAjuste({
      workspaceId: quien.workspaceId,
      definicion: AJUSTE_TIEMPOS,
      versionLeida: null,
      valorNuevo: normalizarTiempos(leidos),
      quien: quien.nombre,
      resumen: "Cambio desde la pantalla",
    });
  } catch (error) {
    if (!ES_IGUAL.test(error instanceof Error ? error.message : "")) return { ok: false, error: mensajeCorto(error) };
  }
  revalidatePath("/cliente/agente-de-seguimiento");
  return { ok: true };
}

/** La prueba A/B por paso (22-dic-2026): cambiar la A o la B (o cargar la retadora), declarar ganadora o quitar la B. */
export async function cambiarVarianteDelAgenteAction(cambio: CambioDeVariantes): Promise<ResultadoDeGuardar> {
  const quien = await quienPuede();
  if (!quien) return { ok: false, error: "Sin permiso." };
  const accion = cambio?.accion;
  if (accion !== "cambiar" && accion !== "declarar_ganadora" && accion !== "quitar_b") return { ok: false, error: "Cambio no válido." };
  if (typeof cambio.paso !== "string" || !cambio.paso.trim()) return { ok: false, error: "Falta el paso." };
  if (accion !== "quitar_b" && cambio.letra !== "A" && cambio.letra !== "B") return { ok: false, error: "Falta la letra." };
  if (accion === "cambiar" && typeof cambio.texto !== "string") return { ok: false, error: "Falta el texto." };
  try {
    const actual = await leerAjuste(quien.workspaceId, AJUSTE_VARIANTES);
    const nuevo = aplicarCambio(actual.valor, cambio, new Date());
    const resumen =
      accion === "cambiar"
        ? `${cambio.paso}: variante ${cambio.letra} nueva (pantalla)`
        : accion === "declarar_ganadora"
          ? `${cambio.paso}: ganó la ${cambio.letra} (pantalla)`
          : `${cambio.paso}: sin B (pantalla)`;
    await guardarAjuste({ workspaceId: quien.workspaceId, definicion: AJUSTE_VARIANTES, versionLeida: actual.version, valorNuevo: nuevo, quien: quien.nombre, resumen });
  } catch (error) {
    return { ok: false, error: mensajeCorto(error) };
  }
  revalidatePath("/cliente/agente-de-seguimiento");
  return { ok: true };
}

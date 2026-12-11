import { registrarCambiosDeEtapa } from "@/lib/historial-etapa";
import { prisma as prismaReal } from "@/lib/prisma";

/** Nota exacta que queda en el historial de etapas de cada contacto movido. */
export const NOTA_MOVER_NUEVO_A_FRIO = "se movió a Frío porque se quitó la etapa Nuevo (9-dic-2026)";

type PrismaParaMover = {
  contact: {
    findMany: (args: {
      where: { crmStage: "NUEVO" };
      select: { id: true; workspaceId: true };
    }) => Promise<Array<{ id: string; workspaceId: string }>>;
    updateMany: (args: {
      where: { id: { in: string[] }; crmStage: "NUEVO" };
      data: { crmStage: "CALIFICADO" };
    }) => Promise<{ count: number }>;
  };
};

/**
 * Kanban sin etapa "Nuevo" (parte 1): pasa a Frío (CALIFICADO) todo contacto que siga en NUEVO, de todos
 * los workspaces, y deja una fila en el historial de etapas por cada uno (origen SISTEMA).
 *
 * No manda mensajes ni avisos: solo cambia la etapa. Es repetible: si no queda nadie en NUEVO no escribe
 * nada. Se llama en cada vuelta del reloj, así también recoge los contactos que nazcan en NUEVO si el
 * despliegue corre un momento con código nuevo y base vieja. Devuelve cuántos movió.
 */
export async function moverNuevoAFrio(prisma: PrismaParaMover = prismaReal as unknown as PrismaParaMover): Promise<number> {
  const contactos = await prisma.contact.findMany({
    where: { crmStage: "NUEVO" },
    select: { id: true, workspaceId: true },
  });
  if (contactos.length === 0) return 0;

  await prisma.contact.updateMany({
    where: { id: { in: contactos.map((c) => c.id) }, crmStage: "NUEVO" },
    data: { crmStage: "CALIFICADO" },
  });

  await registrarCambiosDeEtapa(
    contactos.map((c) => ({
      workspaceId: c.workspaceId,
      contactId: c.id,
      etapaAnterior: "NUEVO",
      etapaNueva: "CALIFICADO",
      origen: "SISTEMA" as const,
      nota: NOTA_MOVER_NUEVO_A_FRIO,
    })),
  );

  return contactos.length;
}

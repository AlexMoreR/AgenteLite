import { after } from "next/server";

import { vaciarCacheDeContactosInternos } from "@/features/chats/services/contactos-internos";

/**
 * Despues de poner o quitar una etiqueta a un contacto: la lista de internos (EQUIPO / PROVEEDOR) se
 * lee de nuevo y el motor vuelve a mirar sus chats. Con la etiqueta EQUIPO o PROVEEDOR, el contacto sale
 * de Mi dia de una vez y sus tareas abiertas se cierran (ver `revisarLead`). Sin ella, vuelve a evaluarse.
 *
 * En segundo plano: no demora la respuesta. Nunca lanza. Import dinamico: el motor arrastra media app.
 */
export function alCambiarEtiquetasDelContacto(input: { workspaceId: string; contactId: string }): void {
  // Esto es inmediato y barato: lo que lee Mi dia ya no usa la lista vieja.
  vaciarCacheDeContactosInternos();

  const tarea = async () => {
    try {
      const [{ prisma }, { revisarLead }] = await Promise.all([
        import("@/lib/prisma"),
        import("@/features/seguimiento-inteligente/servicios/motor"),
      ]);
      const chats = await prisma.conversation.findMany({
        where: { workspaceId: input.workspaceId, contactId: input.contactId },
        select: { id: true },
        take: 10,
      });
      for (const chat of chats) await revisarLead(chat.id);
    } catch (error) {
      console.warn("[etiquetas] no se pudo revisar el lead tras cambiar las etiquetas", {
        contactId: input.contactId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };

  try {
    after(tarea);
  } catch {
    void tarea();
  }
}

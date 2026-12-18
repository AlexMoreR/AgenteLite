"use client";

import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SeguimientosDelCliente } from "@/components/chats/seguimientos-del-cliente";

/** "Ver seguimientos" del menú de los tres puntos del chat: la lista de los seguimientos de ese chat, con Editar y Cancelar. */
export function VerSeguimientosDialog({ open, onClose, contactId }: { open: boolean; onClose: () => void; contactId: string | null }) {
  return (
    <Dialog open={open} onOpenChange={(siguiente) => (!siguiente ? onClose() : undefined)}>
      <DialogContent className="max-h-[90vh] w-[calc(100vw-2rem)] max-w-md grid-cols-[minmax(0,1fr)] overflow-x-hidden overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Seguimientos</DialogTitle>
        </DialogHeader>
        {open ? <SeguimientosDelCliente contactId={contactId} /> : null}
      </DialogContent>
    </Dialog>
  );
}

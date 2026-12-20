## Entidades

- `OrdenDeSeguimiento`: una orden del dueño al agente de seguimientos, dada por MCP ("escríbele a los leads de hoy con fotos que no respondieron"). Primero es vista previa (no manda nada) y al confirmarla queda programada. Guarda quién la dio y qué se entendió.
- `MensajeDeOrden`: el mensaje de una orden para un chat: el texto exacto, o el motivo por el que no se le escribe. Apunta al seguimiento (`Follow`) que lo manda y a la fila de `SeguimientoDelAgente`, de donde sale si respondió o quedó caliente.

## Advertencias de operación

- `ordenes-al-agente-de-seguimientos`: las órdenes salen por el sistema de seguimientos de siempre (se ven y se cancelan en "Ver seguimientos" del chat) y solo con el agente prendido. Mandan solo texto, máximo 40 chats por orden. Respetan el horario y uno por clienta al día; si la asesora le escribió hace menos de 1 hora, no sale (el reloj normal espera 24).

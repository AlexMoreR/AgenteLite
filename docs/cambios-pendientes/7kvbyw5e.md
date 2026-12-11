## Advertencias de operación
- `mover_nuevo_a_frio`: desde el 9-dic-2026 los contactos nuevos nacen en Frío (CALIFICADO); el valor NUEVO sigue en el enum de la base. Cada vuelta del reloj (api/cron/follows) pasa a Frío todo contacto que siga en NUEVO, con fila en el historial de etapas (origen SISTEMA) y sin mensajes; si no hay nadie en NUEVO no escribe nada.

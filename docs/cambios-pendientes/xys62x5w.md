## Qué no existe hoy
- `pedida_por_aviso`: cada tarjeta guarda quién la pidió (pedidaPor / pedidaPorNombre) y cuántas veces se reabrió (reaperturas), pero todavía no se manda ningún WhatsApp a esa persona al quedar lista (parte 2 y 3).

## Advertencias de operación
- `pedida_por_valores`: pedidaPor solo vale un userId de una persona activa del Equipo, 'AGENTE' o 'ALEXANDER'. En el MCP, crear_tarjeta sin pedida_por toma al dueño de la clave.

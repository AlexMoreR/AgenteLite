## Qué no existe hoy
- `pedida_por_sin_aviso`: cada tarjeta del Tablero IA guarda quién la pidió (`pedidaPor`: userId del Equipo, 'AGENTE' o 'ALEXANDER') y cuántas veces se reabrió (`reaperturas`), pero todavía no se manda ningún WhatsApp con eso (parte 1 de 3); la pantalla tampoco lo muestra: solo se ve en el historial del MCP (`ver_historial_tarjeta`).

## Advertencias de operación
- `pedida_por_en_tarjetas`: la migración 20261209000000_pedida_por_en_tarjetas agrega 3 columnas a "TarjetaTablero" (aditiva). Las tarjetas de antes quedan con `pedidaPor` vacío. Si `crear_tarjeta` no trae `pedida_por`, se toma al dueño de la clave MCP.

## Entidades
- `SeguimientoDelAgente`: un toque del Agente de Seguimiento (1, 3 o 7 días de silencio) a un chat: workspace, fecha (hora de Colombia), toque, estado (PROPUESTO, ENVIADO, BLOQUEADO o FALLIDO), asesora, cuándo respondió el cliente y si compró. Hoy solo se lee (resumen del día por el MCP); los envíos llegan en una parte posterior.

## Automatizaciones
- `agente-de-seguimiento`: el Agente de Seguimiento le hace seguimiento al cliente del combo a los 1, 3 y 7 días y le pasa el chat a la asesora cuando responde. Interruptor en AppSetting `agente-area:seguimiento:<negocio>`, apagado por defecto; se lee y se cambia por el MCP con `agente_de_seguimiento` (parámetro `prender`). La herramienta dice el resumen del día por toque y asesora, la conversión de 14 días de «Preguntó cómo comprar» a «Compró» frente a la meta del 8 % y cuántos candidatos hay y por qué se frenó cada uno. Hoy el agente solo lee: prenderlo no manda nada a nadie.

## Advertencias de operación
- `agente_de_seguimiento_escribe_con_la_ia_pausada`: a diferencia del bot V3, el Agente de Seguimiento escribirá aunque la IA esté pausada en el chat (casi todos los chats con asesora lo están; ahí se pierden las ventas). Solo lo frena que la asesora haya escrito hace menos de 24 horas, que el cliente ya compró o dijo que no, o que respondió después del último toque. Cuando suban los envíos (partes 3 y 4), prender el interruptor hará que le escriba a clientes desde ese día.

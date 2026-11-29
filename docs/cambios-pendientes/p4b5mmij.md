## Automatizaciones
- `responder_tarjeta_tablero`: el Coordinador guarda la respuesta del dueño en la tarjeta parada (ERROR o pregunta del agente) y la devuelve a la fila en la etapa donde se paró, sin pedir aprobación otra vez

## Advertencias de operación
- `responder_tarjeta_tablero`: la acción `responder` solo la llama el Coordinador con su clave; deja la tarjeta con 3 reparaciones (un solo intento más), así que si vuelve a fallar el Coordinador escala con /error en vez de reparar de nuevo.

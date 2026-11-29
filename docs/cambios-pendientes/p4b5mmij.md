## Automatizaciones
- `responder_tarjeta_tablero`: el Coordinador guarda la respuesta del dueño en la tarjeta parada (ERROR o pregunta del agente) y la devuelve a la fila en la etapa donde se paró, sin pedir aprobación otra vez

## Advertencias de operación
- `responder_tarjeta_tablero`: la respuesta sube las reparaciones de la tarjeta a 3, así que tiene un solo intento más; si vuelve a fallar, el Coordinador escala con /error. Solo vale desde ERROR o desde una pregunta del agente; en cualquier otro estado da 409.

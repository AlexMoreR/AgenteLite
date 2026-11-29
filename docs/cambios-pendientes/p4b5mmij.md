## Automatizaciones
- `responder_tarjeta_tablero`: el Coordinador guarda la respuesta del dueño en la tarjeta parada (ERROR o pregunta del agente) y la devuelve a la fila en la etapa donde se paró, sin pedir aprobación otra vez

## Advertencias de operación
- `responder_tarjeta_tablero`: la acción `responder` solo la acepta la clave del Coordinador y da 409 si la tarjeta no espera respuesta (PLANEANDO, EN_CURSO, SUBIENDO, o PLAN_LISTO / POR_REVISAR sin pregunta); deja las reparaciones en 3 (un solo intento más) y la respuesta queda en `resultado.respuestaDelDueno`.

## Qué no existe hoy
- `pregunta_previa_sin_pantalla`: la pregunta antes de planear (acción `preguntar` del Coordinador) ya existe en el servidor, pero todavía no tiene pantalla ni WhatsApp: la tarjeta queda en APROBADO con `resultado.preguntaPrevia`, no se toma hasta que alguien responda, y la lista «siguientes» de la vista del Coordinador todavía la muestra como cualquier otra en fila.

## Advertencias de operación
- `pregunta_previa`: una tarjeta que pregunta antes de planear queda en APROBADO «esperando respuesta» (sin candado, sin ERROR, sin gastar intento). /candidatas y /tomar la saltan hasta que se responda con `responder` (la caja de la pantalla también). Tope de 3 rondas por tarjeta (la 4.ª da 409); el historial vive en `resultado.preguntasPrevias[]` y el plan y el resultado lo conservan. Si un filtro de la fila falla, el Coordinador la tomaría y la soltaría en bucle.

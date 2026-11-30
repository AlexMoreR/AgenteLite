## Automatizaciones
- `coordinador_decision_faltante`: cuando un agente avisa (decision-faltante) o el Coordinador detecta en un reintento que faltó una decisión del dueño (`FALTABA:`), se anota como error del Coordinador (fila `decision_faltante` en la bitácora y en el CRM, una sola vez) y se pregunta al dueño antes de volver a planear. El panel de `/cliente/tablero-ia` muestra «Decisiones faltantes (7 días)»: total, por categoría (plata, política, caso raro, clienta) y las últimas 5 líneas «faltaba X; asumió Y».

## Advertencias de operación
- `coordinador_decision_faltante`: con el CRM viejo (404) la decisión faltante solo queda en la bitácora local y el contador del panel no la ve. Las respuestas del dueño de rondas viejas solo traen texto desde este cambio.

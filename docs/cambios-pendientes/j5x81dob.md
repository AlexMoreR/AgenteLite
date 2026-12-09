## Advertencias de operación
- `coordinador_sesion_muerta`: el Coordinador suelta una sesión sin señal a los 10 min (antes 30) y la relanza en una sesión nueva; no cuenta como intento ni como espera seguida y nunca pasa a ERROR por eso, así que una tarjeta cuya sesión muere siempre se relanza hasta que alguien la revise (el CRM avisa desde la 3.ª muerte seguida).
- `coordinador_senal_recuperate`: si la respuesta del latido del Coordinador trae `recuperate: true`, revisa y suelta las sesiones sin señal, recalcula la fila y vuelve a pedir tarea.

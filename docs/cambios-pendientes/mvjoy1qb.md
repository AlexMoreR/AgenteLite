## Advertencias de operación
- `prueba_de_arranque`: si la prueba de arranque falla, el Coordinador manda UNA reparación automática y repite la prueba; si falla otra vez la tarjeta queda en ERROR (categoría `prueba_de_arranque`, sin «Arreglo de subida» ni TOPE de subidas) y el dueño recibe UN WhatsApp tipo `arranque` por la línea Admin (silencio de 9 p. m. a 7 a. m., un aviso por tarjeta cada 3 horas).
- `log_desde_la_subida`: los logs de una subida deshecha se leen con `docker logs --since <hora de la subida>`; sin líneas, la tarjeta dice «Comando: … / Devolvió: …».

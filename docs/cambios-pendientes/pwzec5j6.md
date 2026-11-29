## Advertencias de operación

- `respuesta-del-dueno`: la respuesta del dueño a una pregunta del Coordinador da un solo intento más. Si ese intento falla, o el agente vuelve a preguntar lo mismo que ya respondió, la tarjeta se para en ERROR con el aviso de parada (sin el aviso «necesita») y no se reintenta sola: solo con Reintentar del dueño. Una pregunta distinta sigue con el aviso «necesita» de siempre.

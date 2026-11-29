## Entidades
- `ConsumoClaude`: una fila por cada corrida de Claude del Coordinador (pieza, paso, modelo, tarjeta, intento, tokens, costo en dólares, segundos, origen); el `idCorrida` único evita duplicados. Entra por POST /api/trabajador/consumo.
- `UsoClaudeHora`: el % de uso de Claude (sesión y semana) por hora de Bogotá; por ahora solo existe la tabla, nadie escribe en ella.

## Entidades
- `ConsumoClaude`: una fila por corrida de Claude (pieza, paso, modelo, intento, ok, tokens, costo estimado, origen). Las manda el Coordinador; lo que no se mide solo se anota a mano (origen `manual`) en /cliente/tablero-ia, bloque «Consumo de la semana».
- `UsoClaudeHora`: la llena cada latido, una fila por hora de Bogotá, con el % de la sesión y de la semana de Claude; el último latido de la hora gana.

## Qué no existe hoy
- `consumo_claude_manual`: las rutinas de claude.ai, el Coach, los agentes de área y las conversaciones de Alexander no se miden solos: se anotan a mano. El costo es una estimación, no un cobro.

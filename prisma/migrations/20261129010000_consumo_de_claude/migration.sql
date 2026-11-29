-- Consumo de Claude por corrida (T-587, paso 2). Solo aditiva: dos tablas nuevas y sus índices, sin llaves foráneas.
BEGIN;

CREATE TABLE IF NOT EXISTS "ConsumoClaude" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "fecha" TIMESTAMP(3) NOT NULL,
    "pieza" TEXT NOT NULL,
    "paso" TEXT NOT NULL,
    "modelo" TEXT NOT NULL DEFAULT '',
    "tarjetaId" TEXT,
    "intento" INTEGER NOT NULL DEFAULT 1,
    "ok" BOOLEAN NOT NULL,
    "tokensEntrada" INTEGER NOT NULL DEFAULT 0,
    "tokensSalida" INTEGER NOT NULL DEFAULT 0,
    "cacheLeida" INTEGER NOT NULL DEFAULT 0,
    "cacheCreada" INTEGER NOT NULL DEFAULT 0,
    "costoUsd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "segundos" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "origen" TEXT NOT NULL DEFAULT 'coordinador',
    "idCorrida" TEXT NOT NULL,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ConsumoClaude_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ConsumoClaude_idCorrida_key" ON "ConsumoClaude"("idCorrida");
CREATE INDEX IF NOT EXISTS "ConsumoClaude_workspaceId_fecha_idx" ON "ConsumoClaude"("workspaceId", "fecha");

CREATE TABLE IF NOT EXISTS "UsoClaudeHora" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "hora" TEXT NOT NULL,
    "sesionPct" DOUBLE PRECISION NOT NULL,
    "semanaPct" DOUBLE PRECISION,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "UsoClaudeHora_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "UsoClaudeHora_workspaceId_hora_key" ON "UsoClaudeHora"("workspaceId", "hora");

COMMIT;

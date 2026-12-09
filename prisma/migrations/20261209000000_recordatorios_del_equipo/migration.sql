-- Recordatorios internos del equipo (parte 1, 9-dic-2026). Solo aditiva: una tabla nueva y dos índices.
-- Sin llaves foráneas (los ids son texto simple). Borrar no saca la fila: pone borradoEn.
-- Probada con PGlite: node scripts/check-recordatorios-migracion.mjs
BEGIN;

CREATE TABLE IF NOT EXISTS "Recordatorio" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "paraUserId" TEXT NOT NULL,
    "creadoPorUserId" TEXT NOT NULL,
    "texto" TEXT NOT NULL,
    "fechaHora" TIMESTAMP(3) NOT NULL,
    "hechoEn" TIMESTAMP(3),
    "hechoPorUserId" TEXT,
    "aviso" TEXT NOT NULL DEFAULT 'PENDIENTE',
    "avisoMotivo" TEXT,
    "intentos" INTEGER NOT NULL DEFAULT 0,
    "avisadoEn" TIMESTAMP(3),
    "borradoEn" TIMESTAMP(3),
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Recordatorio_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "Recordatorio_workspaceId_paraUserId_fechaHora_idx" ON "Recordatorio"("workspaceId", "paraUserId", "fechaHora");
CREATE INDEX IF NOT EXISTS "Recordatorio_aviso_fechaHora_idx" ON "Recordatorio"("aviso", "fechaHora");

COMMIT;

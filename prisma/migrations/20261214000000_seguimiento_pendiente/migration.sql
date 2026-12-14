-- Agente de seguimientos: la pantalla lee lo que dejó la última vuelta del cron. Solo aditiva: una tabla nueva y tres índices.
BEGIN;

CREATE TABLE IF NOT EXISTS "SeguimientoPendiente" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "leadId" TEXT,
    "channelId" TEXT,
    "cliente" TEXT NOT NULL,
    "asesoraNombre" TEXT,
    "producto" TEXT,
    "etapa" INTEGER,
    "toque" INTEGER NOT NULL,
    "inicioDelSilencio" TIMESTAMP(3) NOT NULL,
    "calculadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SeguimientoPendiente_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "SeguimientoPendiente_conversationId_key" ON "SeguimientoPendiente"("conversationId");

CREATE INDEX IF NOT EXISTS "SeguimientoPendiente_workspaceId_inicioDelSilencio_idx" ON "SeguimientoPendiente"("workspaceId", "inicioDelSilencio");

CREATE INDEX IF NOT EXISTS "SeguimientoDelAgente_workspaceId_creadoEn_idx" ON "SeguimientoDelAgente"("workspaceId", "creadoEn");

COMMIT;

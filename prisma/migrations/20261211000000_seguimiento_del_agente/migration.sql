-- Agente de Seguimiento (parte 1): los toques de 1, 3 y 7 días. Solo aditiva: una tabla nueva y dos índices. Sin llaves foráneas.
BEGIN;

CREATE TABLE IF NOT EXISTS "SeguimientoDelAgente" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "leadId" TEXT,
    "toque" INTEGER NOT NULL,
    "fecha" TEXT NOT NULL,
    "inicioDelSilencio" TIMESTAMP(3) NOT NULL,
    "asesoraUserId" TEXT,
    "asesoraNombre" TEXT,
    "etapa" TEXT,
    "producto" TEXT,
    "texto" TEXT,
    "estado" TEXT NOT NULL DEFAULT 'PROPUESTO',
    "motivo" TEXT,
    "respondioEn" TIMESTAMP(3),
    "compro" BOOLEAN NOT NULL DEFAULT false,
    "avisoCalienteEn" TIMESTAMP(3),
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SeguimientoDelAgente_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "SeguimientoDelAgente_conversationId_toque_inicioDelSilencio_key"
    ON "SeguimientoDelAgente"("conversationId", "toque", "inicioDelSilencio");

CREATE INDEX IF NOT EXISTS "SeguimientoDelAgente_workspaceId_fecha_idx" ON "SeguimientoDelAgente"("workspaceId", "fecha");

COMMIT;

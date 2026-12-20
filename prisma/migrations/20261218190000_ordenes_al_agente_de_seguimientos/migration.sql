-- Órdenes del dueño al agente de seguimientos (por MCP) y el mensaje de cada chat. Solo aditiva: dos tablas nuevas y sus índices.
BEGIN;

CREATE TABLE IF NOT EXISTS "OrdenDeSeguimiento" (
    "id" TEXT NOT NULL,
    "numero" SERIAL NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "userId" TEXT,
    "quien" TEXT NOT NULL,
    "orden" TEXT NOT NULL,
    "filtros" JSONB,
    "estado" TEXT NOT NULL DEFAULT 'VISTA_PREVIA',
    "versionInstrucciones" INTEGER,
    "confirmadaEn" TIMESTAMP(3),
    "creadaEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrdenDeSeguimiento_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "MensajeDeOrden" (
    "id" TEXT NOT NULL,
    "ordenId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "channelId" TEXT,
    "cliente" TEXT NOT NULL,
    "texto" TEXT,
    "motivo" TEXT,
    "inicioDelSilencio" TIMESTAMP(3) NOT NULL,
    "followId" TEXT,
    "seguimientoId" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MensajeDeOrden_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "MensajeDeOrden_ordenId_fkey" FOREIGN KEY ("ordenId") REFERENCES "OrdenDeSeguimiento"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "OrdenDeSeguimiento_numero_key" ON "OrdenDeSeguimiento"("numero");
CREATE INDEX IF NOT EXISTS "OrdenDeSeguimiento_workspaceId_estado_creadaEn_idx" ON "OrdenDeSeguimiento"("workspaceId", "estado", "creadaEn");
CREATE UNIQUE INDEX IF NOT EXISTS "MensajeDeOrden_followId_key" ON "MensajeDeOrden"("followId");
CREATE UNIQUE INDEX IF NOT EXISTS "MensajeDeOrden_ordenId_conversationId_key" ON "MensajeDeOrden"("ordenId", "conversationId");
CREATE INDEX IF NOT EXISTS "MensajeDeOrden_workspaceId_creadoEn_idx" ON "MensajeDeOrden"("workspaceId", "creadoEn");

COMMIT;

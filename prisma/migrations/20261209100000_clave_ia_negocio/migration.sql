-- Clave de la API de Claude por negocio (T-1244, 9-dic-2026). Solo aditiva: una tabla nueva y un índice único.
-- La clave se guarda cifrada (AES-256-GCM). Sin llaves foráneas.
BEGIN;

CREATE TABLE IF NOT EXISTS "ClaveIaNegocio" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "proveedor" TEXT NOT NULL DEFAULT 'CLAUDE',
    "claveCifrada" TEXT NOT NULL,
    "ultimos4" TEXT NOT NULL,
    "guardadaPor" TEXT,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizadoEn" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClaveIaNegocio_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ClaveIaNegocio_workspaceId_proveedor_key" ON "ClaveIaNegocio"("workspaceId", "proveedor");

COMMIT;

-- Dos columnas que estaban en schema.prisma pero en ninguna migración (commit 525c2bc8, "los clientes del canal oficial
-- entran al CRM"). Producción las tiene; una base armada desde cero con las migraciones no, y la migración
-- 20261206000000_primer_mensaje_del_contacto ya las usa (oc."crmContactId"): fallaba con "column does not exist".
-- Solo agrega, con IF NOT EXISTS: en producción no hace nada. No toca ningún dato.
BEGIN;

ALTER TABLE "OfficialApiContact" ADD COLUMN IF NOT EXISTS "crmContactId" TEXT;

ALTER TABLE "WhatsAppChannel" ADD COLUMN IF NOT EXISTS "purpose" TEXT NOT NULL DEFAULT 'SALES';

COMMIT;

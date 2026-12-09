-- Quién pidió cada tarjeta (9-dic-2026). Solo aditiva: dos columnas de texto que pueden quedar vacías y un contador en 0.
BEGIN;
ALTER TABLE "TarjetaTablero" ADD COLUMN IF NOT EXISTS "pedidaPor" TEXT;
ALTER TABLE "TarjetaTablero" ADD COLUMN IF NOT EXISTS "pedidaPorNombre" TEXT;
ALTER TABLE "TarjetaTablero" ADD COLUMN IF NOT EXISTS "reaperturas" INTEGER NOT NULL DEFAULT 0;
COMMIT;

-- Hora del último latido aceptado de una tarjeta que tiene el Coordinador (candado sin latido a los 10 min).
BEGIN;

ALTER TABLE "TarjetaTablero" ADD COLUMN IF NOT EXISTS "ultimoLatidoEn" TIMESTAMP(3);

COMMIT;

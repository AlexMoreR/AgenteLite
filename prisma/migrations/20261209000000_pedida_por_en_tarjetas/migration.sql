-- Tablero IA: quién pidió cada tarjeta (parte 1 de avisarle por WhatsApp a quien pidió un arreglo; 9-dic-2026).
-- Solo aditiva: 3 columnas nuevas en "TarjetaTablero". No borra ni cambia nada; las tarjetas de hoy quedan sin "pedida por".
-- Todavía no se manda ningún WhatsApp con esto.
-- NO SE HA CORRIDO EN PRODUCCION: ensayarla antes dentro de una transaccion que se deshace.
-- Probada con PGlite: npm run test:tablero-pedida-por-migracion
BEGIN;

ALTER TABLE "TarjetaTablero" ADD COLUMN IF NOT EXISTS "pedidaPor" TEXT;
ALTER TABLE "TarjetaTablero" ADD COLUMN IF NOT EXISTS "pedidaPorNombre" TEXT;
ALTER TABLE "TarjetaTablero" ADD COLUMN IF NOT EXISTS "reaperturas" INTEGER NOT NULL DEFAULT 0;

COMMIT;

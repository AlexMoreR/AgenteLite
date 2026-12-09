-- Tablero IA: cada tarjeta guarda quién la pidió (para avisarle cuando quede lista; el aviso viene en otras partes).
--
-- Aditiva: 3 columnas nuevas en "TarjetaTablero". No borra, no renombra y no cambia nada de lo que ya existe:
-- las tarjetas de hoy quedan sin "pedidaPor" y con 0 reaperturas. Se puede correr dos veces sin daño.
-- NO SE HA CORRIDO EN PRODUCCION: ensayarla antes dentro de una transaccion que se deshace.
-- Probada con PGlite: npm run test:tablero-pedida-por-migracion
BEGIN;

ALTER TABLE "TarjetaTablero" ADD COLUMN IF NOT EXISTS "pedidaPor" TEXT;
ALTER TABLE "TarjetaTablero" ADD COLUMN IF NOT EXISTS "pedidaPorNombre" TEXT;
ALTER TABLE "TarjetaTablero" ADD COLUMN IF NOT EXISTS "reaperturas" INTEGER NOT NULL DEFAULT 0;

COMMIT;

-- Espacio: el documento de cada fila de una base de datos (28-nov-2026). Aditiva: una columna de texto con valor
-- por defecto; las filas que ya existen quedan con el documento vacio. No borra ni cambia nada.
-- Probada con PGlite sobre todas las migraciones: npm run test:migraciones-pglite
BEGIN;

ALTER TABLE "FilaBaseDeDatos" ADD COLUMN IF NOT EXISTS "contenido" TEXT NOT NULL DEFAULT '';

COMMIT;

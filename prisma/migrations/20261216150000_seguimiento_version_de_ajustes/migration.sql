-- Agente de seguimientos (#44): cada toque guarda con qué versión de instrucciones y de tiempos se escribió. Solo aditiva (columnas que aceptan null).
ALTER TABLE "SeguimientoDelAgente" ADD COLUMN IF NOT EXISTS "versionInstrucciones" INTEGER;
ALTER TABLE "SeguimientoDelAgente" ADD COLUMN IF NOT EXISTS "versionTiempos" INTEGER;

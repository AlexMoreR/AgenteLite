-- Prueba A/B por paso del agente de seguimientos (22-dic-2026): cada envío guarda su letra y el id de la variante. Solo aditiva.
ALTER TABLE "SeguimientoDelAgente" ADD COLUMN IF NOT EXISTS "variante" TEXT;
ALTER TABLE "SeguimientoDelAgente" ADD COLUMN IF NOT EXISTS "varianteId" TEXT;

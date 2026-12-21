-- Seguimientos parte 2 (#58): el agente solo programa (crea un Follow) y el reloj de seguimientos envía. Solo aditiva: dos columnas nuevas.
ALTER TABLE "SeguimientoDelAgente" ADD COLUMN IF NOT EXISTS "followId" TEXT;
ALTER TABLE "SeguimientoDelAgente" ADD COLUMN IF NOT EXISTS "paso" TEXT;

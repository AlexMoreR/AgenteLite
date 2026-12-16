-- Agente de seguimientos (#45): el nombre del flujo que se mandó en el toque. Solo aditiva (columna que acepta null).
ALTER TABLE "SeguimientoDelAgente" ADD COLUMN IF NOT EXISTS "flujo" TEXT;

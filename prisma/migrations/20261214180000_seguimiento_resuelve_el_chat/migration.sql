-- Agente de seguimientos: el toque que resolvió el chat guarda la hora (la misma de Conversation.closedAt). Solo aditiva.
ALTER TABLE "SeguimientoDelAgente" ADD COLUMN IF NOT EXISTS "resolvioElChatEn" TIMESTAMP(3);

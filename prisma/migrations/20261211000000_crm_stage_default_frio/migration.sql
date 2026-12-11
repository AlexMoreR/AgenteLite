-- Kanban sin etapa "Nuevo" (parte 1): los contactos nuevos nacen en Frío (CALIFICADO). Solo cambia el valor por defecto de la columna: sin UPDATE y sin tocar el tipo.
BEGIN;

ALTER TABLE "Contact" ALTER COLUMN "crmStage" SET DEFAULT 'CALIFICADO';

COMMIT;

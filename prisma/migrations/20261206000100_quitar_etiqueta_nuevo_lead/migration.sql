-- Quitar la etiqueta automatica "Nuevo lead" (slug "nuevo-lead") de todos los contactos (Alex,
-- 06-dic-2026, aprobado en el chat).
--
-- La ponia sola el sistema a cada contacto que escribia por primera vez (contact-default-tags.ts,
-- ya borrado) y se quedaba pegada: clientes de hace meses seguian diciendo "Nuevo lead". Ahora
-- "contacto nuevo" se calcula con Contact.primerMensajeEn (migracion anterior).
--
-- Borrar la etiqueta borra sus asignaciones ("ContactTag" tiene ON DELETE CASCADE) y deja en null
-- las referencias de "ContactMatch" (ON DELETE SET NULL). Ningun agente, flujo, seguimiento,
-- asignacion ni reporte la leia por su nombre. Si una lista guardada de la bandeja o una
-- automatizacion la tenia elegida, esa condicion queda apuntando a una etiqueta que ya no existe.
--
-- Tambien se sacan de la configuracion del negocio las dos opciones que la manejaban.

DELETE FROM "Tag" WHERE "slug" = 'nuevo-lead';

UPDATE "Workspace"
   SET "businessConfig" = ("businessConfig"::jsonb - 'newLeadTagName' - 'autoTagNewLeads')
 WHERE "businessConfig" IS NOT NULL
   AND jsonb_typeof("businessConfig"::jsonb) = 'object'
   AND ("businessConfig"::jsonb ? 'newLeadTagName' OR "businessConfig"::jsonb ? 'autoTagNewLeads');

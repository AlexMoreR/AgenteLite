-- CUANDO ESCRIBIO EL CLIENTE POR PRIMERA VEZ (Alex, 06-dic-2026).
--
-- "Contacto nuevo" sale de esta fecha y no de una etiqueta: la etiqueta automatica "Nuevo lead" se
-- quedaba pegada (un cliente de hace meses seguia diciendo "Nuevo lead") y se quito en la migracion
-- 20261206000100_quitar_etiqueta_nuevo_lead. Un contacto es nuevo en un rango (hoy, semana, mes)
-- si su "primerMensajeEn" cae en ese rango.
--
-- Es la fecha del primer mensaje ENTRANTE del cliente, por cualquier linea (Evolution, WAHA y API
-- oficial). Null = el cliente nunca escribio (por ejemplo, le escribimos nosotros primero).
--
-- Solo agrega: una columna que puede ir vacia, un indice y tres disparadores. No cambia ni borra
-- ningun dato.

ALTER TABLE "Contact" ADD COLUMN IF NOT EXISTS "primerMensajeEn" TIMESTAMP(3);

-- 1) Llenarla con lo que ya hay. Por cada chat se busca su primer entrante con el indice
--    (conversationId, createdAt): no recorre la tabla de mensajes entera.
UPDATE "Contact" ct
   SET "primerMensajeEn" = p."primero"
  FROM (
    SELECT x."contactId", min(x."primero") AS "primero"
      FROM (
        SELECT c."contactId", pm."createdAt" AS "primero"
          FROM "Conversation" c
          JOIN LATERAL (
            SELECT m."createdAt"
              FROM "Message" m
             WHERE m."conversationId" = c."id"
               AND m."direction" = 'INBOUND'
               AND m."isStatusBroadcast" = false
             ORDER BY m."createdAt" ASC
             LIMIT 1
          ) pm ON true
        UNION ALL
        SELECT oc."crmContactId", pm."createdAt"
          FROM "OfficialApiConversation" oconv
          JOIN "OfficialApiContact" oc ON oc."id" = oconv."contactId"
          JOIN LATERAL (
            SELECT om."createdAt"
              FROM "OfficialApiMessage" om
             WHERE om."conversationId" = oconv."id"
               AND om."direction" = 'INBOUND'
             ORDER BY om."createdAt" ASC
             LIMIT 1
          ) pm ON true
         WHERE oc."crmContactId" IS NOT NULL
      ) x
     GROUP BY x."contactId"
  ) p
 WHERE ct."id" = p."contactId"
   AND (ct."primerMensajeEn" IS NULL OR ct."primerMensajeEn" > p."primero");

CREATE INDEX IF NOT EXISTS "Contact_workspaceId_primerMensajeEn_idx" ON "Contact" ("workspaceId", "primerMensajeEn");

-- 2) De aca en adelante la mantiene la base sola, venga el mensaje por donde venga (webhook,
--    historial importado, API oficial, chats que se unen). Asi ningun camino del codigo se la
--    puede olvidar. Solo escribe si la fecha nueva es MAS VIEJA que la guardada (o no habia):
--    en el caso normal -el cliente ya habia escrito- el UPDATE no toca ninguna fila. No toca
--    "updatedAt" (el CRM lo usa para fechar etapas).

-- Mensajes de Evolution / WAHA. El contacto sale del chat (Conversation.contactId), que es el dueño
-- del mensaje; tambien corre si el mensaje se pasa a otro chat (al unir un chat duplicado).
CREATE OR REPLACE FUNCTION "contacto_primer_mensaje_desde_message"() RETURNS trigger AS $$
BEGIN
  IF NEW."direction" = 'INBOUND' AND NEW."isStatusBroadcast" = false THEN
    UPDATE "Contact" ct
       SET "primerMensajeEn" = NEW."createdAt"
      FROM "Conversation" c
     WHERE c."id" = NEW."conversationId"
       AND ct."id" = c."contactId"
       AND (ct."primerMensajeEn" IS NULL OR ct."primerMensajeEn" > NEW."createdAt");
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "contacto_primer_mensaje_message" ON "Message";
CREATE TRIGGER "contacto_primer_mensaje_message"
  AFTER INSERT OR UPDATE OF "conversationId" ON "Message"
  FOR EACH ROW EXECUTE PROCEDURE "contacto_primer_mensaje_desde_message"();

-- Mensajes de la API oficial: el contacto del CRM es OfficialApiContact.crmContactId.
CREATE OR REPLACE FUNCTION "contacto_primer_mensaje_desde_official"() RETURNS trigger AS $$
BEGIN
  IF NEW."direction" = 'INBOUND' THEN
    UPDATE "Contact" ct
       SET "primerMensajeEn" = NEW."createdAt"
      FROM "OfficialApiConversation" oconv
      JOIN "OfficialApiContact" oc ON oc."id" = oconv."contactId"
     WHERE oconv."id" = NEW."conversationId"
       AND ct."id" = oc."crmContactId"
       AND (ct."primerMensajeEn" IS NULL OR ct."primerMensajeEn" > NEW."createdAt");
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "contacto_primer_mensaje_official" ON "OfficialApiMessage";
CREATE TRIGGER "contacto_primer_mensaje_official"
  AFTER INSERT ON "OfficialApiMessage"
  FOR EACH ROW EXECUTE PROCEDURE "contacto_primer_mensaje_desde_official"();

-- Un chat que pasa a otro contacto (unir el contacto del numero oculto con el del numero real):
-- el contacto que lo recibe se queda con la fecha mas vieja de los dos.
CREATE OR REPLACE FUNCTION "contacto_primer_mensaje_desde_conversation"() RETURNS trigger AS $$
BEGIN
  IF NEW."contactId" IS DISTINCT FROM OLD."contactId" THEN
    UPDATE "Contact" ct
       SET "primerMensajeEn" = pm."createdAt"
      FROM (
        SELECT m."createdAt"
          FROM "Message" m
         WHERE m."conversationId" = NEW."id"
           AND m."direction" = 'INBOUND'
           AND m."isStatusBroadcast" = false
         ORDER BY m."createdAt" ASC
         LIMIT 1
      ) pm
     WHERE ct."id" = NEW."contactId"
       AND (ct."primerMensajeEn" IS NULL OR ct."primerMensajeEn" > pm."createdAt");
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "contacto_primer_mensaje_conversation" ON "Conversation";
CREATE TRIGGER "contacto_primer_mensaje_conversation"
  AFTER UPDATE OF "contactId" ON "Conversation"
  FOR EACH ROW EXECUTE PROCEDURE "contacto_primer_mensaje_desde_conversation"();

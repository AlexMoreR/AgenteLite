import { Prisma } from "@prisma/client";

/**
 * AGENTE DE SEGUIMIENTOS: las dos consultas que llenan `respondioEn` y `compro` (issue 73). Solo tocan SeguimientoDelAgente.
 *
 * Hasta el 1-ene-2027 el reloj leía "los 200 envíos sin respuesta más viejos" y miraba uno por uno: desde que hubo 200 que
 * nunca contestaron (22-dic-2026) esos ocupaban siempre el cupo y a los nuevos no los miraba nadie: todo daba 0. Con las
 * ventas pasaba igual (300 sin orden). Ahora la base devuelve SOLO los que sí tienen respuesta, así el cupo nunca se tapa.
 */

/** Cuántas respuestas se anotan por vuelta (cada 5 minutos); las más nuevas primero y el resto en la siguiente. */
export const RESPUESTAS_POR_VUELTA = 1_000;

/** Los envíos sin `respondioEn` de un cliente que sí escribió después, con su primer mensaje. */
export function consultaDeRespuestas(workspaceId: string, desde: Date, limite: number = RESPUESTAS_POR_VUELTA): Prisma.Sql {
  return Prisma.sql`
    SELECT s."id", s."conversationId", s."creadoEn", s."resolvioElChatEn", s."paso", s."toque",
           r."createdAt" AS "respondioEn", r."type"::text AS "tipo", r."content" AS "contenido", r."transcripcion" AS "transcripcion"
      FROM "SeguimientoDelAgente" s
     CROSS JOIN LATERAL (
        SELECT m."createdAt", m."type", m."content", m."transcripcion"
          FROM "Message" m
         WHERE m."workspaceId" = s."workspaceId" AND m."conversationId" = s."conversationId" AND m."direction" = 'INBOUND'
           AND m."createdAt" > s."creadoEn" AND m."isStatusBroadcast" = false AND m."type" <> 'SYSTEM'
         ORDER BY m."createdAt" ASC LIMIT 1) r
     WHERE s."workspaceId" = ${workspaceId} AND s."estado" = 'ENVIADO' AND s."respondioEn" IS NULL AND s."creadoEn" >= ${desde}
     ORDER BY r."createdAt" DESC
     LIMIT ${limite}`;
}

/** Marca `compro` en los envíos anteriores a la venta: el contacto quedó GANADO o tiene una venta pagada después del envío. */
export function consultaDeVentas(workspaceId: string, desde: Date): Prisma.Sql {
  return Prisma.sql`
    UPDATE "SeguimientoDelAgente" s
       SET "compro" = true
      FROM "Conversation" c
      JOIN "Contact" ct ON ct."id" = c."contactId"
     WHERE c."id" = s."conversationId" AND c."workspaceId" = s."workspaceId"
       AND s."workspaceId" = ${workspaceId} AND s."estado" = 'ENVIADO' AND s."compro" = false AND s."creadoEn" >= ${desde}
       AND ((ct."crmStage"::text = 'GANADO' AND ct."wonAt" > s."creadoEn")
            OR EXISTS (SELECT 1 FROM "VentaDePauta" v
                        WHERE v."workspaceId" = s."workspaceId" AND v."contactId" = ct."id" AND v."pagadaEn" > s."creadoEn"))`;
}

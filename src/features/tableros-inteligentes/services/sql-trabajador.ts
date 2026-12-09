/*
  LAS CONSULTAS DEL TRABAJADOR (Tablero IA, fase 2), en SQL a mano: tomar una tarjeta tiene que ser
  atómico (dos /tomar al mismo tiempo no se llevan la misma tarjeta ni pasan del máximo en paralelo).

  Están acá, como texto, para que el servicio (trabajador.ts) y la prueba con PGlite
  (scripts/check-tablero-trabajador-migracion.mjs) corran EXACTAMENTE las mismas.

  Fechas: las columnas son `timestamp without time zone` en UTC (como las escribe Prisma). Se pasan
  como ISO ("...Z") y se convierten con `::timestamptz AT TIME ZONE 'UTC'`, que da la hora UTC sin
  depender de la zona de la sesión.

  Parámetros (salvo SQL_CANDIDATAS): $1 = workspaceId, $2 = ahora (ISO).
  (SQL_PASAR_VENCIDAS_A_ERROR y SQL_ARRANQUE también escriben filas de IntentoTarjeta: 20261024120000_tablero_intentos.)
*/

import {
  CAUSA_DE_SESION_MUERTA,
  MINUTOS_PARA_CONSTRUIR_EN_LA_NUBE,
  MINUTOS_PARA_CONSTRUIR_EN_ORQUESTADOR,
  MINUTOS_POR_ETAPA,
  MINUTOS_SIN_LATIDO,
  NIVELES_DE_HERENCIA_DE_LA_VIA,
  nivelDePrioridad,
  PALABRA_DE_PRIORIDAD,
  PALABRAS_DE_LA_FILA,
  PRIORIDAD_POR_DEFECTO,
  PRIORIDADES,
  REPO_DE_GESTION,
  VIAS_QUE_ARRANCAN_ZONAS_SOLAS,
  ZONAS_DE_VENTAS_Y_CHATS,
  ZONAS_QUE_ARRANCAN_POR_VOZ,
  ZONAS_QUE_ARRANCAN_SOLAS,
} from "./reglas-trabajador";
import { PREFIJO_TABLEROS_ARCHIVADOS } from "./reglas";
import { COMO_REGLA_FEATURES, FEATURES_AUTO_APROBAR } from "./reglas-features";

const AHORA = `($2::timestamptz AT TIME ZONE 'UTC')`;

/** El candado del negocio para /tomar: dura lo que la transacción (dos /tomar del mismo negocio van en fila). */
// (En el FROM y con una columna: Prisma no sabe leer una columna de tipo void.)
export const SQL_CANDADO_DEL_NEGOCIO = `SELECT 1 AS "ok" FROM pg_advisory_xact_lock(hashtext('tablero-trabajador:' || $1::text))`;

/**
 * A qué estado de la fila vuelve una tarjeta que el Coordinador tenía (la CTE se llama `v`, con la columna "antes").
 * Una SUBIENDO vuelve a SUBIENDO pendiente (sin candado): subir es repetible (1-nov-2026, parte 1 del "un solo sí").
 */
const estadoDeLaFila = (v: string) =>
  `CASE ${v}."antes" WHEN 'PLANEANDO' THEN 'APROBADO'::"EstadoTarjeta" WHEN 'SUBIENDO' THEN 'SUBIENDO'::"EstadoTarjeta" ELSE 'PLAN_APROBADO'::"EstadoTarjeta" END`;
const etapaDelAntes = (v: string) =>
  `CASE ${v}."antes" WHEN 'PLANEANDO' THEN 'planear' WHEN 'EN_CURSO' THEN 'construir' ELSE 'subir' END`;

/** El número del próximo intento de la tarjeta `v."id"`: las filas que tiene + 1. */
const numeroSiguiente = (v: string) => `(SELECT count(*) FROM "IntentoTarjeta" n WHERE n."tarjetaId" = ${v}."id")::int + 1`;

/**
 * El motivo que queda en resultado.error de una vencida o una huérfana (30-oct-2026): nunca vacío y siempre con el estado
 * en que estaba. Primero la frase fija y, debajo, el motivo que manda el servidor ($3) si trae algo.
 */
const motivoConEstado = (frase: string) => `(${frase} || COALESCE(E'\\n' || NULLIF(btrim($3::text), ''), ''))`;
const fraseDeVencida = (v: string) => `('venció el candado en ' || ${v}."antes" || ' sin respuesta del Coordinador')`;
const fraseDeHuerfana = (v: string) => `('huérfana: ' || ${v}."antes" || ' sin candado')`;

/** Un id para una fila de IntentoTarjeta insertada desde SQL (sin depender de extensiones). */
const idDelIntento = (v: string) => `'int' || md5(random()::text || clock_timestamp()::text || ${v}."id")`;

/**
 * Las que el Coordinador tenía (PLANEANDO, EN_CURSO, SUBIENDO) y se le vencieron (protocolo de reparación):
 *  - PLANEANDO, EN_CURSO o SUBIENDO que vencieron por FALTA DE LATIDO (el candado vencía antes del tope de su
 *    etapa) y con menos de $5 esperas seguidas: vuelven a la fila (APROBADO / PLAN_APROBADO / SUBIENDO pendiente,
 *    con el candado vacío), sin ERROR y sin gastar el intento, con una fila de IntentoTarjeta (coordinador_cortado,
 *    esperar, no cuenta). Una SUBIENDO se puede repetir sin miedo (1-nov-2026): si la rama ya está en main, subir no
 *    la vuelve a empujar.
 *  - El resto (vencieron por el tope de la etapa o ya llevan $5 esperas seguidas) pasan a ERROR con el motivo
 *    ($3) en resultado.error ($4 = ahora como texto
 *    ISO: $2 no sirve como texto porque Postgres ya lo tipó timestamptz) y una fila de IntentoTarjeta
 *    (escalar, cuenta; categoria tiempo_agotado si fue por el tope, coordinador_cortado si no).
 * "Esperas seguidas" = filas de IntentoTarjeta con cuentaComoIntento = false después de la última con true.
 * Devuelve id, tableroId, el estado que tenían ("antes") y el que quedaron ("estado").
 */
export const SQL_PASAR_VENCIDAS_A_ERROR = `
WITH v AS (
  SELECT c."id", c."tableroId", c."estado"::text AS "antes", c."trabajoIniciadoEn" AS "ini", c."trabajoVenceEn" AS "vence",
         CASE c."estado"::text
           WHEN 'PLANEANDO' THEN ${MINUTOS_POR_ETAPA.planear}
           -- Construir en la nube tiene 180 min: el latido de la nube deja resultado.construccion.lugar = 'nube'.
           -- En el orquestador (1-nov-2026), 24 h: el latido deja lugar = 'orquestador'.
           WHEN 'EN_CURSO' THEN (CASE c."resultado"->'construccion'->>'lugar'
             WHEN 'nube' THEN ${MINUTOS_PARA_CONSTRUIR_EN_LA_NUBE}
             WHEN 'orquestador' THEN ${MINUTOS_PARA_CONSTRUIR_EN_ORQUESTADOR}
             ELSE ${MINUTOS_POR_ETAPA.construir} END)
           ELSE ${MINUTOS_POR_ETAPA.subir}
         END AS "tope",
         (
           SELECT count(*) FROM "IntentoTarjeta" e
           WHERE e."tarjetaId" = c."id" AND NOT e."cuentaComoIntento" AND e."categoria" NOT IN ('decision_faltante', 'sesion_muerta')
             AND e."numero" > COALESCE((SELECT max(u."numero") FROM "IntentoTarjeta" u WHERE u."tarjetaId" = c."id" AND u."cuentaComoIntento"), 0)
         )::int AS "esperas"
  FROM "TarjetaTablero" c
  JOIN "TableroInteligente" b ON b."id" = c."tableroId"
  WHERE b."workspaceId" = $1
    AND c."borradoEn" IS NULL
    AND c."estado" IN ('PLANEANDO', 'EN_CURSO', 'SUBIENDO')
    AND c."trabajoVenceEn" IS NOT NULL
    AND c."trabajoVenceEn" <= ${AHORA}
  FOR UPDATE OF c
),
x AS (
  SELECT v.*,
         (v."ini" IS NULL OR v."vence" >= v."ini" + make_interval(mins => v."tope")) AS "portope",
         (v."ini" IS NOT NULL AND v."vence" < v."ini" + make_interval(mins => v."tope") AND v."esperas" < $5::int) AS "vuelve"
  FROM v
),
sueltas AS (
  UPDATE "TarjetaTablero" t
  SET "estado" = ${estadoDeLaFila("x")},
      "trabajoVenceEn" = NULL,
      "intentos" = GREATEST(0, t."intentos" - 1),
      "actualizadoEn" = ${AHORA}
  FROM x
  WHERE t."id" = x."id" AND x."vuelve"
  RETURNING t."id", t."tableroId", x."antes", t."estado"::text AS "estado", NULL::text AS "motivo"
),
fallidas AS (
  UPDATE "TarjetaTablero" t
  SET "estado" = 'ERROR'::"EstadoTarjeta",
      "trabajoVenceEn" = NULL,
      "resultado" = COALESCE(t."resultado", '{}'::jsonb)
        || jsonb_build_object('error', jsonb_build_object('motivo', ${motivoConEstado(fraseDeVencida("x"))}, 'en', x."antes", 'cuando', $4::text)),
      "actualizadoEn" = ${AHORA}
  FROM x
  WHERE t."id" = x."id" AND NOT x."vuelve"
  RETURNING t."id", t."tableroId", x."antes", t."estado"::text AS "estado", t."resultado"->'error'->>'motivo' AS "motivo"
),
intentos AS (
  INSERT INTO "IntentoTarjeta" ("id", "tarjetaId", "numero", "etapa", "categoria", "causa", "error", "accion", "cuentaComoIntento", "creadoEn")
  SELECT ${idDelIntento("x")}, x."id", ${numeroSiguiente("x")}, ${etapaDelAntes("x")},
         CASE WHEN x."portope" AND NOT x."vuelve" THEN 'tiempo_agotado' ELSE 'coordinador_cortado' END,
         CASE
           WHEN x."vuelve" THEN 'El Coordinador dejó de dar señales (se cortó o se apagó); la tarjeta vuelve a la fila.'
           WHEN x."portope" THEN 'La etapa se pasó de su tiempo máximo: ' || ${fraseDeVencida("x")} || '.'
           ELSE 'El Coordinador dejó de dar señales y ya había esperado varias veces seguidas: ' || ${fraseDeVencida("x")} || '.'
         END,
         NULL,
         CASE WHEN x."vuelve" THEN 'esperar' ELSE 'escalar' END,
         NOT x."vuelve",
         ${AHORA}
  FROM x
  RETURNING "id"
)
SELECT "id", "tableroId", "antes", "estado", "motivo" FROM sueltas
UNION ALL
SELECT "id", "tableroId", "antes", "estado", "motivo" FROM fallidas`;

/**
 * Candado sin latido (9-dic-2026): las que el Coordinador tenía (PLANEANDO, EN_CURSO, SUBIENDO) y no latieron en
 * MINUTOS_SIN_LATIDO (10) minutos, contados desde el último latido (ultimoLatidoEn) o desde que se tomaron si nunca latieron,
 * siempre que eso pase ANTES del tope de su etapa (pasado el tope, sigue SQL_PASAR_VENCIDAS_A_ERROR: ERROR por tiempo agotado).
 * Cada una:
 *  - vuelve a la fila sin ERROR (PLANEANDO -> APROBADO, EN_CURSO -> PLAN_APROBADO, SUBIENDO -> SUBIENDO pendiente);
 *  - suelta el candado (trabajoVenceEn y ultimoLatidoEn vacíos);
 *  - devuelve el +1 de `intentos` que sumó al tomarla;
 *  - suma 1 a resultado.sesionesMuertas.seguidas (se reinicia cuando termina una etapa bien);
 *  - deja una fila de IntentoTarjeta: sesion_muerta, esperar, cuentaComoIntento = false, con la marca [causa externa].
 * Bloquea las filas que cambia (FOR UPDATE), igual que SQL_PASAR_VENCIDAS_A_ERROR. Va con SQL_CANDADO_DEL_NEGOCIO.
 * Parámetros: $1 = workspaceId, $2 = ahora (ISO). Devuelve id, tableroId, el estado que tenían ("antes"), el que quedaron
 * ("estado") y las muertes seguidas que lleva ("seguidas").
 */
export const SQL_LIBERAR_SIN_LATIDO = `
WITH v AS (
  SELECT c."id", c."tableroId", c."estado"::text AS "antes", c."trabajoIniciadoEn" AS "ini",
         COALESCE((c."resultado"->'sesionesMuertas'->>'seguidas')::int, 0) AS "muertes",
         CASE c."estado"::text
           WHEN 'PLANEANDO' THEN ${MINUTOS_POR_ETAPA.planear}
           WHEN 'EN_CURSO' THEN (CASE c."resultado"->'construccion'->>'lugar'
             WHEN 'nube' THEN ${MINUTOS_PARA_CONSTRUIR_EN_LA_NUBE}
             WHEN 'orquestador' THEN ${MINUTOS_PARA_CONSTRUIR_EN_ORQUESTADOR}
             ELSE ${MINUTOS_POR_ETAPA.construir} END)
           ELSE ${MINUTOS_POR_ETAPA.subir}
         END AS "tope",
         GREATEST(c."trabajoIniciadoEn", COALESCE(c."ultimoLatidoEn", c."trabajoIniciadoEn")) AS "ultimo"
  FROM "TarjetaTablero" c
  JOIN "TableroInteligente" b ON b."id" = c."tableroId"
  WHERE b."workspaceId" = $1
    AND c."borradoEn" IS NULL
    AND c."estado" IN ('PLANEANDO', 'EN_CURSO', 'SUBIENDO')
    AND c."trabajoVenceEn" IS NOT NULL
    AND c."trabajoIniciadoEn" IS NOT NULL
  FOR UPDATE OF c
),
x AS (
  SELECT v.* FROM v
  WHERE v."ultimo" + make_interval(mins => ${MINUTOS_SIN_LATIDO}) <= ${AHORA}
    AND v."ultimo" + make_interval(mins => ${MINUTOS_SIN_LATIDO}) < v."ini" + make_interval(mins => v."tope")
),
sueltas AS (
  UPDATE "TarjetaTablero" t
  SET "estado" = ${estadoDeLaFila("x")},
      "trabajoVenceEn" = NULL,
      "ultimoLatidoEn" = NULL,
      "intentos" = GREATEST(0, t."intentos" - 1),
      "resultado" = COALESCE(t."resultado", '{}'::jsonb)
        || jsonb_build_object('sesionesMuertas', jsonb_build_object('seguidas', x."muertes" + 1, 'ultima', $2::text)),
      "actualizadoEn" = ${AHORA}
  FROM x
  WHERE t."id" = x."id"
  RETURNING t."id", t."tableroId", x."antes", t."estado"::text AS "estado", x."muertes" + 1 AS "seguidas"
),
intentos AS (
  INSERT INTO "IntentoTarjeta" ("id", "tarjetaId", "numero", "etapa", "categoria", "causa", "error", "accion", "cuentaComoIntento", "creadoEn")
  SELECT ${idDelIntento("x")}, x."id", ${numeroSiguiente("x")}, ${etapaDelAntes("x")}, 'sesion_muerta',
         '${CAUSA_DE_SESION_MUERTA}', NULL, 'esperar', false, ${AHORA}
  FROM x
  RETURNING "id"
)
SELECT "id", "tableroId", "antes", "estado", "seguidas" FROM sueltas`;

/**
 * /arranque: el Coordinador acaba de arrancar, así que lo que el negocio tenía en PLANEANDO, EN_CURSO o SUBIENDO
 * con candado (trabajoVenceEn) lo tenía el proceso anterior, que murió. Vuelve a la fila (APROBADO /
 * PLAN_APROBADO / SUBIENDO pendiente, sin candado) sin ERROR y sin gastar el intento, con una fila de
 * IntentoTarjeta (coordinador_cortado, esperar, no cuenta). La SUBIENDO se vuelve a tomar enseguida: subir es
 * repetible (1-nov-2026), si la rama ya está en main no la vuelve a empujar.
 * Parámetros: $1 = workspaceId, $2 = ahora (ISO). Devuelve id, tableroId, el estado que tenían ("antes") y el que quedaron ("estado").
 */
export const SQL_ARRANQUE = `
WITH v AS (
  SELECT c."id", c."tableroId", c."estado"::text AS "antes"
  FROM "TarjetaTablero" c
  JOIN "TableroInteligente" b ON b."id" = c."tableroId"
  WHERE b."workspaceId" = $1
    AND c."borradoEn" IS NULL
    AND c."estado" IN ('PLANEANDO', 'EN_CURSO', 'SUBIENDO')
    AND c."trabajoVenceEn" IS NOT NULL
  FOR UPDATE OF c
),
sueltas AS (
  UPDATE "TarjetaTablero" t
  SET "estado" = ${estadoDeLaFila("v")},
      "trabajoVenceEn" = NULL,
      "intentos" = GREATEST(0, t."intentos" - 1),
      "actualizadoEn" = ${AHORA}
  FROM v
  WHERE t."id" = v."id"
  RETURNING t."id", t."tableroId", v."antes", t."estado"::text AS "estado"
),
intentos AS (
  INSERT INTO "IntentoTarjeta" ("id", "tarjetaId", "numero", "etapa", "categoria", "causa", "error", "accion", "cuentaComoIntento", "creadoEn")
  SELECT ${idDelIntento("v")}, v."id", ${numeroSiguiente("v")}, ${etapaDelAntes("v")}, 'coordinador_cortado',
         'El Coordinador se reinició mientras la tenía; vuelve a la fila.', NULL, 'esperar', false, ${AHORA}
  FROM v
  RETURNING "id"
)
SELECT "id", "tableroId", "antes", "estado" FROM sueltas`;

/** ¿Esta tarjeta es una parte (hija creada por /partir)? $1 = tableroId, $2 = id de la tarjeta. Devuelve una fila si sí. */
export const SQL_ES_PARTE = `
SELECT m."id"
FROM "TarjetaTablero" m
WHERE m."tableroId" = $1
  AND m."resultado" -> 'partida' -> 'hijas' @> jsonb_build_array($2::text)
LIMIT 1`;

/**
 * Al arrancar (24-nov-2026): las tarjetas que creó el Coordinador (su historial tiene "crear" con origen TRABAJADOR) y quedaron
 * sueltas, sin padre, en el tablero de Features, pasan a colgar del Área Features. No toca el estado ni nada más; las que ya
 * tienen padre no entran, así que repetirlo no cambia nada. Si el Área no está (borrada o de otro negocio), no mueve ninguna.
 * $1 = workspaceId, $2 = ahora, $3 = id del Área Features, $4 = id del tablero de Features.
 */
export const SQL_SUELTAS_DEL_COORDINADOR_A_FEATURES = `
WITH f AS (
  SELECT a."id"
  FROM "TarjetaTablero" a
  JOIN "TableroInteligente" b ON b."id" = a."tableroId"
  WHERE a."id" = $3 AND a."tableroId" = $4 AND a."borradoEn" IS NULL AND b."workspaceId" = $1
)
UPDATE "TarjetaTablero" t
SET "padreId" = f."id",
    "actualizadoEn" = ${AHORA}
FROM f
WHERE t."tableroId" = $4
  AND t."padreId" IS NULL
  AND t."borradoEn" IS NULL
  AND t."id" <> f."id"
  AND EXISTS (
    SELECT 1 FROM "HistorialTarjeta" h
    WHERE h."tarjetaId" = t."id" AND h."accion" = 'crear' AND h."origen" = 'TRABAJADOR'
  )
RETURNING t."id", t."estado"::text AS "estado"`;

/**
 * Las madres de cada tarjeta (10-nov-2026, T-737): $1 = ids (text[]). Una fila por tarjeta con madre viva: `ancestros` va de la
 * madre más cercana a la más lejana (sube por padreId, sin las borradas, hasta 50 niveles). El Coordinador lo usa para trabajar
 * solo las tarjetas que cuelgan de un Área (trabajador-tablero/lib/area-permitida.mjs). Solo lee.
 */
export const SQL_ANCESTROS = `
WITH RECURSIVE sube AS (
  SELECT c."id" AS "origen", m."id" AS "ancestro", m."padreId" AS "siguiente", 1 AS "nivel"
  FROM "TarjetaTablero" c
  JOIN "TarjetaTablero" m ON m."id" = c."padreId" AND m."borradoEn" IS NULL
  WHERE c."id" = ANY($1::text[])
  UNION ALL
  SELECT s."origen", m."id", m."padreId", s."nivel" + 1
  FROM sube s
  JOIN "TarjetaTablero" m ON m."id" = s."siguiente" AND m."borradoEn" IS NULL
  WHERE s."nivel" < 50
)
SELECT "origen" AS "id", array_agg("ancestro" ORDER BY "nivel") AS "ancestros"
FROM sube
GROUP BY "origen"`;

/**
 * Features solas: la consulta de las tarjetas por preparar vive en sql-features.ts, porque salta las archivadas y las
 * consultas de este archivo NO filtran las archivadas (archivadas.ts). Se re-exporta para quien la busca aquí.
 */
export { SQL_POR_PREPARAR_EN_FEATURES } from "./sql-features";

/** ¿El trabajador ya tiene una tarjeta de este negocio (con el candado vigente)? */
export const SQL_HAY_UNA_TRABAJANDO = `
SELECT c."id"
FROM "TarjetaTablero" c
JOIN "TableroInteligente" b ON b."id" = c."tableroId"
WHERE b."workspaceId" = $1
  AND c."borradoEn" IS NULL
  AND c."estado" IN ('PLANEANDO', 'EN_CURSO', 'SUBIENDO')
  AND c."trabajoVenceEn" > ${AHORA}
LIMIT 1`;

/** Las que el trabajador tiene en las manos en este negocio (con el candado vigente). */
export const SQL_TRABAJANDO = `
SELECT c."id"
FROM "TarjetaTablero" c
JOIN "TableroInteligente" b ON b."id" = c."tableroId"
WHERE b."workspaceId" = $1
  AND c."borradoEn" IS NULL
  AND c."estado" IN ('PLANEANDO', 'EN_CURSO', 'SUBIENDO')
  AND c."trabajoVenceEn" > ${AHORA}
ORDER BY c."trabajoIniciadoEn" ASC`;

/** Lista SQL de textos ('A', 'B') a partir de una lista fija del código (solo letras, números y _). */
const listaSql = (valores: readonly string[]) => valores.map((v) => `'${v.replace(/[^A-Za-z0-9_]/g, "")}'`).join(", ");

/**
 * La vía de la última aprobación vigente (sin deshacer) de la tarjeta cuyo id es `idSql`. Si esa aprobación no trae vía pero
 * se heredó de una madre (`heredadaDe`: partes y tarjetas que crea el Coordinador), se usa la de la madre, hasta
 * NIVELES_DE_HERENCIA_DE_LA_VIA niveles (viaConHerencia en reglas-trabajador.ts hace lo mismo en TypeScript). NULL si no hay.
 */
export function viaVigenteSql(idSql: string, nivel = 1, campo: "via" | "regla" = "via"): string {
  const h = `h${nivel}`;
  const deLaMadre = nivel <= NIVELES_DE_HERENCIA_DE_LA_VIA ? viaVigenteSql(`${h}."despues"->>'heredadaDe'`, nivel + 1, campo) : "NULL";
  return `(
        SELECT COALESCE(NULLIF(${h}."despues"->>'${campo}', ''), ${deLaMadre})
        FROM "HistorialTarjeta" ${h}
        WHERE ${h}."tarjetaId" = ${idSql} AND ${h}."accion" = 'aprobar' AND ${h}."deshechoEn" IS NULL
        ORDER BY ${h}."creadoEn" DESC
        LIMIT 1
      )`;
}

/** La vía de la última aprobación vigente de la tarjeta `c` ('' si no hay), con la herencia de la madre. */
export const VIA_DE_LA_ULTIMA_APROBACION = `COALESCE(${viaVigenteSql('c."id"')}, '')`;

/**
 * Regla Features (23-nov-2026): la última aprobación vigente es automática y de la regla 'regla-features' (campo `regla`, con la
 * herencia de la madre): arranca en todas las zonas. Vacío si FEATURES_AUTO_APROBAR está apagado.
 */
const CLAUSULA_REGLA_FEATURES = FEATURES_AUTO_APROBAR
  ? `
      OR (
        ${VIA_DE_LA_ULTIMA_APROBACION} = 'automatica'
        AND COALESCE(${viaVigenteSql('c."id"', 1, "regla")}, '') = '${COMO_REGLA_FEATURES.replace(/[^A-Za-z0-9_-]/g, "")}'
      )`
  : "";

/**
 * ¿La vía de la última aprobación deja tomar la tarjeta `c`? La misma regla que laAprobacionDejaArrancar
 * (reglas-trabajador.ts): sin zona, sí; en la pantalla, sí; con zonas SOLO CHATS y/o BOT_VENTAS
 * (ZONAS_QUE_ARRANCAN_SOLAS), también automática (25-oct) o por voz (28-oct); por voz también con LIBRO_V3
 * (ZONAS_QUE_ARRANCAN_POR_VOZ, 31-oct-2026); con META_ADS, solo pantalla.
 * Nunca da NULL (para poder negarla en SQL_FUERA_POR_LA_VIA).
 */
export const CONDICION_DE_LA_VIA = `(
      cardinality(c."zonaProtegida") = 0
      OR ${VIA_DE_LA_ULTIMA_APROBACION} = 'pantalla'
      OR (
        c."zonaProtegida" <@ ARRAY[${listaSql(ZONAS_QUE_ARRANCAN_POR_VOZ)}]::text[]
        AND ${VIA_DE_LA_ULTIMA_APROBACION} = 'voz'
      )
      OR (
        c."zonaProtegida" <@ ARRAY[${listaSql(ZONAS_QUE_ARRANCAN_SOLAS)}]::text[]
        AND ${VIA_DE_LA_ULTIMA_APROBACION} IN (${listaSql(VIAS_QUE_ARRANCAN_ZONAS_SOLAS)})
      )${CLAUSULA_REGLA_FEATURES}
    )`;

/**
 * El tablero `b` NO está archivado (10-nov-2026, services/tableros-archivados.ts): la lista vive en AppSetting
 * `tablero-ia:archivados:<workspaceId>` como JSON con los ids. Se busca el id entre comillas en el texto (no se lee
 * como JSON: un valor dañado no rompe /tomar). Un tablero archivado no reparte trabajo.
 */
export const TABLERO_NO_ARCHIVADO = `NOT EXISTS (
      SELECT 1 FROM "AppSetting" s
      WHERE s."key" = '${PREFIJO_TABLEROS_ARCHIVADOS.replace(/[^A-Za-z0-9:_-]/g, "")}' || b."workspaceId"
        AND strpos(s."value", '"' || b."id" || '"') > 0
    )`;

/**
 * Una tarjeta que espera una pregunta previa (29-nov-2026): la MISMA regla que esperaPreguntaPrevia (reglas-trabajador.ts), APROBADO con
 * resultado.preguntaPrevia sin `respondidaEn`. No se toma ni sale de candidata: si no, se tomaría, se soltaría y se repetiría en bucle.
 * Una duda que sigue (resultado.dudasQueSiguen, con `sigueCon`) NO entra aquí a propósito: no frena a la tarjeta, así que /candidatas
 * y /tomar no la saltan (la regla mira solo preguntaPrevia). 9-dic-2026: caso raro o clienta con más de 12 h sin respuesta deja de
 * esperar (preguntaPreviaVencida); plata y política, nunca.
 */
const ESPERA_PREGUNTA_PREVIA = `(c."estado" = 'APROBADO'
      AND COALESCE(c."resultado" -> 'preguntaPrevia' ->> 'pregunta', '') <> ''
      AND c."resultado" -> 'preguntaPrevia' ->> 'respondidaEn' IS NULL
      AND NOT (
        COALESCE(c."resultado" -> 'preguntaPrevia' ->> 'categoria', '') IN ('caso_raro', 'clienta')
        AND CASE
          WHEN c."resultado" -> 'preguntaPrevia' ->> 'cuando' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+(Z|[+-][0-9]{2}:[0-9]{2})$'
            THEN (c."resultado" -> 'preguntaPrevia' ->> 'cuando')::timestamptz < now() - interval '12 hours'
          ELSE false
        END
      ))`;

/**
 * Lo que se pide para tomar, MENOS la vía de la aprobación (y solo de tableros sin archivar, TABLERO_NO_ARCHIVADO): solo tipos con aprobación, con repo de la lista
 * (`repos`, el parámetro text[]), sin borrar, en APROBADO, PLAN_APROBADO (con plan) o SUBIENDO pendiente (sin
 * candado). Una APROBADO o PLAN_APROBADO con una dependencia sin terminar (flecha esDependencia cuyo origen, sin
 * borrar y de un tipo con estados, no está HECHO) espera (un Área no tiene estado y bloquearía para siempre); una
 * SUBIENDO no (ya construyó).
 */
const whereSinLaVia = (repos: string) => `
  WHERE b."workspaceId" = $1
    AND ${TABLERO_NO_ARCHIVADO}
    AND c."borradoEn" IS NULL
    AND NOT ${ESPERA_PREGUNTA_PREVIA}
    AND k."requiereAprobacion" AND k."usaEstados"
    AND c."repo" = ANY(${repos}::text[])
    AND (
      c."estado" = 'APROBADO'
      OR (c."estado" = 'PLAN_APROBADO' AND c."plan" IS NOT NULL)
      OR (c."estado" = 'SUBIENDO' AND c."trabajoVenceEn" IS NULL)
    )
    AND (
      c."estado" = 'SUBIENDO'
      OR NOT EXISTS (
        SELECT 1
        FROM "ConexionTarjeta" x
        JOIN "TarjetaTablero" o ON o."id" = x."origenId"
        JOIN "TipoTarjeta" ot ON ot."id" = o."tipoId"
        WHERE x."destinoId" = c."id" AND x."esDependencia" AND o."borradoEn" IS NULL AND o."estado" <> 'HECHO'
          AND ot."usaEstados"
      )
    )`;

/** Qué se puede tomar: whereSinLaVia y, si tiene zona protegida, que la vía de su última aprobación alcance (CONDICION_DE_LA_VIA). */
const wherePara = (repos: string) => `${whereSinLaVia(repos)}
    AND ${CONDICION_DE_LA_VIA}`;

/**
 * Las palabras enteras de `palabras` (PALABRAS_DE_LA_FILA, en minúsculas y sin tildes) como expresión de SQL sobre `columna`,
 * con o sin tilde y sin importar mayúsculas: la misma comparación que tieneAlgunaPalabra (reglas-trabajador.ts).
 */
const CON_TILDE: Record<string, string> = { a: "[aáAÁ]", e: "[eéEÉ]", i: "[iíIÍ]", o: "[oóOÓ]", u: "[uúüUÚÜ]", n: "[nñNÑ]" };
const FUERA_DE_PALABRA = "[^a-zA-Z0-9áéíóúüñÁÉÍÓÚÜÑ]";
const tienePalabraSql = (columna: string, palabras: readonly string[]) => {
  const opciones = palabras.map((palabra) => [...palabra.replace(/[^a-z]/g, "")].map((letra) => CON_TILDE[letra] ?? letra).join(""));
  return `(COALESCE(${columna}, '') ~* '(^|${FUERA_DE_PALABRA})(${opciones.join("|")})($|${FUERA_DE_PALABRA})')`;
};

/**
 * El nivel de la tarjeta `c` en la fila (21-nov-2026): la MISMA regla que prioridadDeLaFila (reglas-trabajador.ts).
 * 0 = Urgente: la marca urgente (campo `urgente`, título que empieza con URGENTE o PRIORIDAD en MAYÚSCULAS en el título o el
 * detalle) o la columna "prioridad" = URGENTE; 1 = ALTA; 3 = BAJA; 2 = MEDIA y cualquier otro valor.
 */
const PRIORIDAD_DE_LA_FILA = `(CASE
    WHEN c."urgente" OR c."titulo" ~* '^[[:space:]]*urgente($|[^a-zA-Z0-9_])'
      OR strpos(c."titulo", '${PALABRA_DE_PRIORIDAD}') > 0 OR strpos(COALESCE(c."detalle", ''), '${PALABRA_DE_PRIORIDAD}') > 0 THEN 0
${PRIORIDADES.map((valor, nivel) => `    WHEN c."prioridad" = '${valor.replace(/[^A-Z]/g, "")}' THEN ${nivel}`).join("\n")}
    ELSE ${nivelDePrioridad(PRIORIDAD_POR_DEFECTO)}
  END)`;

/**
 * El desempate dentro de un mismo nivel (el orden automático del 31-oct-2026): la MISMA regla que categoriaDeLaFila
 * (reglas-trabajador.ts), con las mismas listas. 0 = ventas y chats (tablero Ventas, título con chat / conversación /
 * asesora, zona CHATS o BOT_VENTAS); 1 = dinero de Gestión (repo gestion y título con venta / abono / gasto / nómina /
 * comisión / cuenta); 2 = lo demás. Usa el JOIN `b`.
 */
const CATEGORIA_DE_LA_FILA = `(CASE
    WHEN ${tienePalabraSql('b."nombre"', PALABRAS_DE_LA_FILA.tableroDeVentas)}
      OR ${tienePalabraSql('c."titulo"', PALABRAS_DE_LA_FILA.chats)}
      OR c."zonaProtegida" && ARRAY[${listaSql(ZONAS_DE_VENTAS_Y_CHATS)}]::text[] THEN 0
    WHEN c."repo" = '${REPO_DE_GESTION}' AND ${tienePalabraSql('c."titulo"', PALABRAS_DE_LA_FILA.dineroDeGestion)} THEN 1
    ELSE 2
  END)`;

/**
 * Primero una SUBIENDO pendiente (la que sube sola no espera detrás de otras); después el nivel (PRIORIDAD_DE_LA_FILA:
 * Urgente, Alta, Media, Baja); dentro del mismo nivel el desempate (CATEGORIA_DE_LA_FILA: ventas y chats, dinero de
 * Gestión, lo demás) y al final la más vieja (fecha de creación y, en empate, el número T-n). Solo cambia el ORDEN: qué se
 * puede tomar lo dice wherePara.
 */
const ORDEN_PARA_TOMAR = `ORDER BY (c."estado" = 'SUBIENDO') DESC, ${PRIORIDAD_DE_LA_FILA} ASC, ${CATEGORIA_DE_LA_FILA} ASC, c."creadoEn" ASC, c."numero" ASC`;

/**
 * Solo Features (23-nov-2026): la tarjeta `c` cuelga del Área cuyo id es el parámetro `area` (por padreId, a cualquier
 * profundidad: las sub-áreas cuentan; hasta 50 niveles y sin pasar por tarjetas borradas, como SQL_ANCESTROS) o ya se
 * empezó (`intentos` > 0), aunque esté fuera: así se terminan las que ya estaban en marcha (planear, construir, subir,
 * recoger errores y rescatar). Va en el WHERE, ANTES del LIMIT: 60 aprobadas de fuera no tapan a las de Features.
 */
const dentroDelArea = (area: string) => `
    AND (
      c."intentos" > 0
      OR c."id" IN (
        WITH RECURSIVE baja AS (
          SELECT h."id", 1 AS "nivel"
          FROM "TarjetaTablero" h
          WHERE h."padreId" = ${area}::text AND h."borradoEn" IS NULL
          UNION ALL
          SELECT h."id", s."nivel" + 1
          FROM baja s
          JOIN "TarjetaTablero" h ON h."padreId" = s."id" AND h."borradoEn" IS NULL
          WHERE s."nivel" < 50
        )
        SELECT "id" FROM baja
      )
    )`;

/** SQL_CANDIDATAS, con el filtro del Área si `area` es el parámetro (`$3`); sin él, la consulta de siempre. */
const consultaDeCandidatas = (area: string | null) => `
SELECT c."id", c."tableroId", c."titulo", c."estado"::text AS "estado", c."repo", c."zonaProtegida", c."plan",
  (SELECT count(*)::int FROM "ConexionTarjeta" d WHERE d."origenId" = c."id" AND d."esDependencia") AS "desbloquea",
  ${PRIORIDAD_DE_LA_FILA}::int AS "prioridad"
FROM "TarjetaTablero" c
JOIN "TableroInteligente" b ON b."id" = c."tableroId"
JOIN "TipoTarjeta" k ON k."id" = c."tipoId"
${wherePara("$2")}${area ? dentroDelArea(area) : ""}
${ORDEN_PARA_TOMAR}
LIMIT 50`;

/**
 * Las que podría tomar, SIN tomarlas, en el orden en que las tomaría. El trabajador las mira para no
 * juntar en paralelo dos del mismo repo que tocan la misma zona o el mismo módulo, ni dos subidas del
 * mismo repo: esas las manda en `excluir` a /tomar y esperan en fila.
 * "desbloquea" (25-oct-2026): cuántas tarjetas esperan a que esta esté HECHO (flechas esDependencia que salen de
 * ella): el Coordinador toma primero las que desbloquean a otras (trabajador-tablero/lib/reparto.mjs).
 * "prioridad" (31-oct-2026; desde el 21-nov-2026 es el nivel Urgente = 0, Alta = 1, Media = 2, Baja = 3): PRIORIDAD_DE_LA_FILA,
 * para que el reparto respete el mismo orden (el Coordinador ordena por él antes que por cualquier otra cosa).
 * Parámetros: $1 = workspaceId, $2 = repos (text[]).
 */
export const SQL_CANDIDATAS = consultaDeCandidatas(null);

/**
 * SQL_CANDIDATAS solo con lo que cuelga del Área Features (sub-áreas incluidas) MÁS las ya empezadas (dentroDelArea).
 * Parámetros: $1 = workspaceId, $2 = repos (text[]), $3 = id del Área.
 */
export const SQL_CANDIDATAS_EN_AREA = consultaDeCandidatas("$3");

/** SQL_TOMAR_UNA, con el filtro del Área si `area` es el parámetro (`$6`); sin él, la consulta de siempre. */
const consultaDeTomarUna = (area: string | null) => `
WITH elegida AS (
  SELECT c."id", c."estado"::text AS "antes"
  FROM "TarjetaTablero" c
  JOIN "TableroInteligente" b ON b."id" = c."tableroId"
  JOIN "TipoTarjeta" k ON k."id" = c."tipoId"
  ${wherePara("$3")}
    AND NOT (c."id" = ANY($5::text[]))${area ? dentroDelArea(area) : ""}
  ${ORDEN_PARA_TOMAR}
  LIMIT 1
  FOR UPDATE OF c SKIP LOCKED
)
UPDATE "TarjetaTablero" t
SET "estado" = CASE elegida."antes"
      WHEN 'APROBADO' THEN 'PLANEANDO'::"EstadoTarjeta"
      WHEN 'PLAN_APROBADO' THEN 'EN_CURSO'::"EstadoTarjeta"
      ELSE 'SUBIENDO'::"EstadoTarjeta"
    END,
    "trabajoIniciadoEn" = ${AHORA},
    "trabajoVenceEn" = ($4::timestamptz AT TIME ZONE 'UTC'),
    "ultimoLatidoEn" = NULL,
    "intentos" = t."intentos" + 1,
    "actualizadoEn" = ${AHORA}
FROM elegida
WHERE t."id" = elegida."id"
RETURNING t."id", t."tableroId", elegida."antes", t."estado"::text AS "estado"`;

/**
 * Toma UNA tarjeta (la primera de SQL_CANDIDATAS que no esté en $5): APROBADO -> PLANEANDO,
 * PLAN_APROBADO -> EN_CURSO, SUBIENDO pendiente (sin candado) -> SUBIENDO con candado.
 * $3 = repos (text[]), $4 = vencimiento del candado (ISO), $5 = ids que NO se toman (text[]).
 */
export const SQL_TOMAR_UNA = consultaDeTomarUna(null);

/**
 * SQL_TOMAR_UNA solo con lo que cuelga del Área Features (sub-áreas incluidas) o ya se empezó (dentroDelArea): una de
 * fuera con `intentos` = 0 no se toma. $6 = id del Área.
 */
export const SQL_TOMAR_UNA_EN_AREA = consultaDeTomarUna("$6");

/**
 * Las APROBADO / PLAN_APROBADO / SUBIENDO pendientes (sin candado, 31-oct) que el Coordinador tomaría si no fuera por la
 * VÍA de su aprobación (28-oct-2026): tienen una zona que exige la pantalla (LIBRO_V3, META_ADS) y su última aprobación
 * fue por voz u otra vía. Con esto el CRM deja una alerta del Coordinador por tarjeta (avisos-al-dueno.ts), para que no
 * esperen en silencio. Qué se toma no cambia: esto solo lee.
 * Parámetros: $1 = workspaceId, $2 = repos (text[]). Devuelve id, titulo, estado, zonaProtegida y via ('' si no hay).
 */
export const SQL_FUERA_POR_LA_VIA = `
SELECT c."id", c."titulo", c."estado"::text AS "estado", c."zonaProtegida", ${VIA_DE_LA_ULTIMA_APROBACION} AS "via"
FROM "TarjetaTablero" c
JOIN "TableroInteligente" b ON b."id" = c."tableroId"
JOIN "TipoTarjeta" k ON k."id" = c."tipoId"
${whereSinLaVia("$2")}
  AND c."estado" IN ('APROBADO', 'PLAN_APROBADO', 'SUBIENDO')
  AND NOT ${CONDICION_DE_LA_VIA}
ORDER BY c."actualizadoEn" ASC, c."creadoEn" ASC
LIMIT 50`;

/**
 * Las madres partidas del negocio que todavía están en su etapa (PLANEANDO o EN_CURSO, sin candado): /tomar
 * revisa en cada vuelta si sus partes ya terminaron para cerrarlas (cierreDeLaMadre en reglas-trabajador.ts).
 * $1 = workspaceId. Devuelve id.
 */
export const SQL_MADRES_PARTIDAS = `
SELECT c."id"
FROM "TarjetaTablero" c
JOIN "TableroInteligente" b ON b."id" = c."tableroId"
WHERE b."workspaceId" = $1
  AND c."borradoEn" IS NULL
  AND c."estado" IN ('PLANEANDO', 'EN_CURSO')
  AND c."trabajoVenceEn" IS NULL
  AND jsonb_typeof(c."resultado" -> 'partida' -> 'hijas') = 'array'
ORDER BY c."actualizadoEn" ASC
LIMIT 50`;

/**
 * Red de seguridad de /tomar (26-oct-2026): las HUÉRFANAS pasan a ERROR. Huérfana = tarjeta con repo, de un tipo
 * con aprobación y estados, en PLANEANDO o EN_CURSO SIN candado (trabajoVenceEn NULL), sin cambios hace más de
 * $5 minutos y que no es una madre partida con alguna parte viva (esa espera a sus partes). Nadie la trabaja y,
 * sin candado, SQL_PASAR_VENCIDAS_A_ERROR nunca la vería. SUBIENDO sin candado NO entra: es la SUBIENDO pendiente.
 * $3 = motivo, $4 = ahora como texto ISO, $5 = minutos. Deja su fila en IntentoTarjeta (escalar, no cuenta: nadie
 * la intentó). Devuelve id, tableroId y el estado que tenían ("antes").
 */
export const SQL_PASAR_HUERFANAS_A_ERROR = `
WITH v AS (
  SELECT c."id", c."tableroId", c."estado"::text AS "antes"
  FROM "TarjetaTablero" c
  JOIN "TableroInteligente" b ON b."id" = c."tableroId"
  JOIN "TipoTarjeta" k ON k."id" = c."tipoId"
  WHERE b."workspaceId" = $1
    AND c."borradoEn" IS NULL
    AND c."repo" IS NOT NULL
    AND k."requiereAprobacion" AND k."usaEstados"
    AND c."estado" IN ('PLANEANDO', 'EN_CURSO')
    AND c."trabajoVenceEn" IS NULL
    AND c."actualizadoEn" <= ${AHORA} - make_interval(mins => $5::int)
    AND NOT EXISTS (
      SELECT 1 FROM "TarjetaTablero" h
      WHERE h."borradoEn" IS NULL
        AND jsonb_typeof(c."resultado" -> 'partida' -> 'hijas') = 'array'
        AND c."resultado" -> 'partida' -> 'hijas' @> jsonb_build_array(h."id")
    )
  FOR UPDATE OF c
),
fallidas AS (
  UPDATE "TarjetaTablero" t
  SET "estado" = 'ERROR'::"EstadoTarjeta",
      "resultado" = COALESCE(t."resultado", '{}'::jsonb)
        || jsonb_build_object('error', jsonb_build_object('motivo', ${motivoConEstado(fraseDeHuerfana("v"))}, 'en', v."antes", 'cuando', $4::text)),
      "actualizadoEn" = ${AHORA}
  FROM v
  WHERE t."id" = v."id"
  RETURNING t."id", t."tableroId", v."antes", t."resultado"->'error'->>'motivo' AS "motivo"
),
intentos AS (
  INSERT INTO "IntentoTarjeta" ("id", "tarjetaId", "numero", "etapa", "categoria", "causa", "error", "accion", "cuentaComoIntento", "creadoEn")
  SELECT ${idDelIntento("v")}, v."id", ${numeroSiguiente("v")}, ${etapaDelAntes("v")}, 'coordinador_cortado',
         'Quedó ' || ${fraseDeHuerfana("v")} || ' (nadie la trabajaba).', NULL, 'escalar', false, ${AHORA}
  FROM v
  RETURNING "id"
)
SELECT "id", "tableroId", "antes", "motivo" FROM fallidas`;

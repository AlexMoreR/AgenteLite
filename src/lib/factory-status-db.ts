import { prisma } from "@/lib/prisma";
import { ensureAppSettingTable } from "@/lib/admin-module-access";
import {
  FACTORY_STATUS_SETTING_KEY,
  leerEstadoGuardado,
  type EstadoGuardado,
  type FotoFabrica,
} from "@/lib/factory-status";

/*
  Una sola fila de AppSetting (`factoryStatus`), sin historial. La escritura es un solo INSERT ... ON CONFLICT
  que solo actualiza si el `seq` nuevo es mayor: dos envíos a la vez no pisan uno más nuevo y un `seq`
  repetido o menor no escribe nada.
*/

/** Devuelve `false` cuando no escribió porque ya había un `seq` igual o mayor. */
export async function guardarFotoFabrica(foto: FotoFabrica): Promise<boolean> {
  await ensureAppSettingTable();
  const valor = { seq: foto.seq, receivedAt: new Date().toISOString(), foto };
  const filas = await prisma.$executeRaw`
    INSERT INTO "AppSetting" ("key", "value", "createdAt", "updatedAt")
    VALUES (${FACTORY_STATUS_SETTING_KEY}, ${JSON.stringify(valor)}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    ON CONFLICT ("key")
    DO UPDATE SET "value" = EXCLUDED."value", "updatedAt" = CURRENT_TIMESTAMP
    WHERE (("AppSetting"."value")::jsonb ->> 'seq')::bigint < ${foto.seq}::bigint
  `;
  return filas > 0;
}

export async function leerFotoFabrica(): Promise<EstadoGuardado | null> {
  await ensureAppSettingTable();
  const filas = await prisma.$queryRaw<Array<{ value: string }>>`
    SELECT "value" FROM "AppSetting" WHERE "key" = ${FACTORY_STATUS_SETTING_KEY} LIMIT 1
  `;
  return leerEstadoGuardado(filas[0]?.value);
}

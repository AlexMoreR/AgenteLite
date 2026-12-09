import { cifrar, descifrar } from "@/features/cerebro/services/cifrado";
import { prisma } from "@/lib/prisma";

/*
  La clave de la API de Claude de cada negocio (T-1244). Se guarda CIFRADA con el mismo mecanismo del Cerebro
  (AES-256-GCM, CEREBRO_CLAVE_CIFRADO). Al navegador solo llegan los últimos 4 caracteres; la clave completa no sale nunca.
*/

const PROVEEDOR = "CLAUDE";
const VIDA_DE_LA_CACHE_MS = 60_000;
const cache = new Map<string, { clave: string | null; hasta: number }>();

export function ultimos4DeLaClave(clave: string) {
  return clave.trim().slice(-4);
}

/** La clave guardada del negocio, ya descifrada, para usarla en el servidor. null si no hay o no se puede leer. */
export async function leerClaveClaudeDelNegocio(workspaceId: string, ahora = Date.now()): Promise<string | null> {
  const guardada = cache.get(workspaceId);
  if (guardada && guardada.hasta > ahora) return guardada.clave;
  const fila = await prisma.claveIaNegocio.findUnique({
    where: { workspaceId_proveedor: { workspaceId, proveedor: PROVEEDOR } },
    select: { claveCifrada: true },
  });
  let clave: string | null = null;
  if (fila) {
    try {
      clave = descifrar(fila.claveCifrada);
    } catch (error) {
      console.warn("[ia] la clave de Claude guardada no se puede descifrar:", error instanceof Error ? error.message : String(error));
    }
  }
  cache.set(workspaceId, { clave, hasta: ahora + VIDA_DE_LA_CACHE_MS });
  return clave;
}

/** Lo único que se muestra de la clave: si hay una y cómo termina. */
export async function estadoDeLaClaveClaude(workspaceId: string): Promise<{ guardada: boolean; ultimos4: string | null }> {
  const fila = await prisma.claveIaNegocio.findUnique({
    where: { workspaceId_proveedor: { workspaceId, proveedor: PROVEEDOR } },
    select: { ultimos4: true },
  });
  return { guardada: Boolean(fila), ultimos4: fila?.ultimos4 ?? null };
}

export async function guardarClaveClaudeDelNegocio(workspaceId: string, clave: string, userId: string | null) {
  const limpia = clave.trim();
  const datos = { claveCifrada: cifrar(limpia), ultimos4: ultimos4DeLaClave(limpia), guardadaPor: userId };
  await prisma.claveIaNegocio.upsert({
    where: { workspaceId_proveedor: { workspaceId, proveedor: PROVEEDOR } },
    create: { workspaceId, proveedor: PROVEEDOR, ...datos },
    update: datos,
  });
  cache.delete(workspaceId);
}

export async function borrarClaveClaudeDelNegocio(workspaceId: string) {
  await prisma.claveIaNegocio.deleteMany({ where: { workspaceId, proveedor: PROVEEDOR } });
  cache.delete(workspaceId);
}

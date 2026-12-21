"use server";

import { revalidatePath } from "next/cache";

import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { requireClientWorkspaceAccess } from "@/lib/client-workspace-access";
import { getPrimaryWorkspaceForUser } from "@/lib/workspace";
import { guardarColoresDelProducto, limpiarColores } from "@/lib/colores-de-producto";

/** Guarda la lista de colores de un producto (nombre y foto de cada uno). */
export async function saveProductColorsAction(input: {
  productId: string;
  colores: Array<{ nombre: string; foto: string | null }>;
}): Promise<{ ok?: true; error?: string }> {
  const session = await auth();
  if (!session?.user?.id) {
    return { error: "No autorizado" };
  }
  await requireClientWorkspaceAccess("products_v2");
  const membership = await getPrimaryWorkspaceForUser(session.user.id);
  const workspaceId = membership?.workspace.id;
  if (!workspaceId) {
    return { error: "No autorizado" };
  }

  const productId = input.productId?.trim();
  if (!productId || !Array.isArray(input.colores) || input.colores.length > 40) {
    return { error: "Datos inválidos" };
  }
  // El id tiene que ser de ESTE negocio.
  const producto = await prisma.product.findFirst({ where: { id: productId, workspaceId }, select: { id: true } });
  if (!producto) {
    return { error: "Producto no encontrado" };
  }

  const colores = limpiarColores(
    input.colores.map((c) => ({
      nombre: String(c.nombre ?? "").slice(0, 60),
      // Solo fotos subidas al CRM o enlaces https; nada de esquemas raros.
      foto: typeof c.foto === "string" && /^(\/uploads\/|https:\/\/)/.test(c.foto.trim()) ? c.foto.trim().slice(0, 500) : null,
    })),
  );
  await guardarColoresDelProducto(productId, colores);
  revalidatePath("/cliente/productos-v2");
  return { ok: true };
}

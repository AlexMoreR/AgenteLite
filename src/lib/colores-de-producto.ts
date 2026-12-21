import { prisma } from "@/lib/prisma";

/**
 * ATRIBUTO COLOR DE LOS PRODUCTOS (issue #61).
 *
 * Cada producto puede tener una lista de colores, cada uno con su nombre y la foto del producto en ese
 * color. La foto es opcional: un color sin foto queda creado y se muestra "sin foto".
 *
 * Las funciones puras (sin base de datos) van arriba para probarlas solas; las de abajo leen la base y
 * son las que usan la ficha, el bot V3 y el agente de seguimientos para mandar la foto del color que
 * la clienta eligió.
 */

export type ColorDeProducto = {
  id?: string;
  nombre: string;
  foto: string | null;
};

/** Los colores del combo de camillas (CMB005) que se cargan de una vez, en este orden. */
export const CODIGO_COMBO_CAMILLAS = "CMB005";
export const COLORES_DEL_COMBO_CAMILLAS = ["Negro", "Lila", "Palo de rosa", "Crema"] as const;

/** El nombre sin tildes, sin mayúsculas y con espacios sencillos, para comparar lo que escribe la clienta. */
export function clave(texto: string): string {
  return texto
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9ñ]+/g, " ")
    .trim();
}

/** Quita los repetidos (sin importar mayúsculas ni tildes) y los vacíos; deja la primera aparición. */
export function limpiarColores(colores: ColorDeProducto[]): ColorDeProducto[] {
  const vistos = new Set<string>();
  const salida: ColorDeProducto[] = [];
  for (const color of colores) {
    const nombre = color.nombre.trim().replace(/\s+/g, " ");
    const k = clave(nombre);
    if (!k || vistos.has(k)) continue;
    vistos.add(k);
    salida.push({ ...color, nombre, foto: color.foto?.trim() || null });
  }
  return salida;
}

/**
 * El color que la clienta eligió, dentro de lo que ella escribió ("lo quiero en palo de rosa").
 * Gana el nombre más largo que aparezca completo, para que "palo de rosa" no se confunda con otro.
 */
export function buscarColorEnTexto(colores: ColorDeProducto[], texto: string): ColorDeProducto | null {
  const t = ` ${clave(texto)} `;
  if (!t.trim()) return null;
  let mejor: ColorDeProducto | null = null;
  let mejorLargo = 0;
  for (const color of colores) {
    const k = clave(color.nombre);
    if (k && t.includes(` ${k} `) && k.length > mejorLargo) {
      mejor = color;
      mejorLargo = k.length;
    }
  }
  return mejor;
}

/** Lo que se necesita para mandar la foto de un color por el chat. */
export type FotoDeColor = { producto: string; color: string; foto: string };

/**
 * Acción reutilizable para el bot V3 y el agente de seguimientos: la foto del color que la clienta
 * eligió. Devuelve null si el producto no es de este negocio, no tiene ese color o el color no tiene
 * foto. No arma ningún texto para la clienta: quien la llama decide si la manda.
 */
export async function fotoDelColorElegido(input: {
  workspaceId: string;
  productId: string;
  texto: string;
}): Promise<FotoDeColor | null> {
  const producto = await prisma.product.findFirst({
    where: { id: input.productId, workspaceId: input.workspaceId },
    select: { name: true, colors: { orderBy: { sortOrder: "asc" }, select: { name: true, imageUrl: true } } },
  });
  if (!producto) return null;
  const elegido = buscarColorEnTexto(
    producto.colors.map((c) => ({ nombre: c.name, foto: c.imageUrl })),
    input.texto,
  );
  if (!elegido?.foto) return null;
  return { producto: producto.name, color: elegido.nombre, foto: elegido.foto };
}

/**
 * Deja guardados los colores de un producto: los que ya estaban se actualizan por nombre, los nuevos se
 * crean y los que ya no vienen se quitan. El orden es el de la lista.
 */
export async function guardarColoresDelProducto(productId: string, colores: ColorDeProducto[]) {
  const limpios = limpiarColores(colores);
  await prisma.$transaction(async (tx) => {
    await tx.productColor.deleteMany({
      where: { productId, name: { notIn: limpios.map((c) => c.nombre) } },
    });
    for (const [orden, color] of limpios.entries()) {
      await tx.productColor.upsert({
        where: { productId_name: { productId, name: color.nombre } },
        create: { productId, name: color.nombre, imageUrl: color.foto, sortOrder: orden },
        update: { imageUrl: color.foto, sortOrder: orden },
      });
    }
  });
  return limpios;
}

/**
 * Trae los colores que llegan de Gestión (tabla ComboFotoColor) sin pisar los que se editaron en el CRM:
 * un color nuevo se crea; uno que ya existe solo recibe la foto si todavía no tenía. Para el combo de
 * camillas (CMB005) se aseguran los cuatro colores, aunque falte la foto ("sin foto").
 */
export async function traerColoresDeGestion(input: {
  productId: string;
  codigo: string | null;
  deGestion: ColorDeProducto[];
}) {
  const pedidos = limpiarColores(input.deGestion);
  if (input.codigo === CODIGO_COMBO_CAMILLAS) {
    for (const nombre of COLORES_DEL_COMBO_CAMILLAS) {
      if (!pedidos.some((c) => clave(c.nombre) === clave(nombre))) pedidos.push({ nombre, foto: null });
    }
  }
  if (pedidos.length === 0) return;

  const actuales = await prisma.productColor.findMany({
    where: { productId: input.productId },
    select: { id: true, name: true, imageUrl: true, sortOrder: true },
  });
  let siguiente = actuales.reduce((m, c) => Math.max(m, c.sortOrder + 1), 0);
  for (const color of pedidos) {
    const existente = actuales.find((c) => clave(c.name) === clave(color.nombre));
    if (!existente) {
      await prisma.productColor.create({
        data: { productId: input.productId, name: color.nombre, imageUrl: color.foto, sortOrder: siguiente },
      });
      siguiente += 1;
    } else if (!existente.imageUrl && color.foto) {
      await prisma.productColor.update({ where: { id: existente.id }, data: { imageUrl: color.foto } });
    }
  }
}

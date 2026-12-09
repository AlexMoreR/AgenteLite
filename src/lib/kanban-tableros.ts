import type { KanbanConfig, KanbanTablero } from "@/lib/kanban-config";

// Sin prisma: lo usa tambien el tablero del navegador.
export const ID_TABLERO_VENTAS = "ventas";

/** El tablero pedido por su id; un id desconocido o vacio cae en «ventas». */
export function elegirTablero(config: KanbanConfig, id: string | null | undefined): KanbanTablero {
  return (
    config.tableros.find((t) => t.id === id) ??
    config.tableros.find((t) => t.id === ID_TABLERO_VENTAS) ??
    config.tableros[0]
  );
}

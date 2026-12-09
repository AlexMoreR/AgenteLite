import { CRM_STAGE_META, CRM_STAGE_ORDER } from "@/features/crm/domain/crm-config";
import type { CrmStage } from "@/features/crm/types";
import { prisma } from "@/lib/prisma";

/**
 * CONFIGURACION DEL KANBAN, guardada por negocio en `AppSetting` (clave `crm:kanban:config:<ws>`).
 *
 * - `excluirEtiquetaEquipo`: el Kanban y el Registro esconden a los contactos del EQUIPO (etiqueta
 *   EQUIPO y numeros internos que arma `contactosInternos`). Prendido por defecto.
 * - `numerosExcluidos`: numeros extra que tampoco salen (siguen en Chats).
 * - `tableros`: siempre existe el de id "ventas", con las 6 etapas en el orden de CRM_STAGE_ORDER.
 *
 * Nada se borra ni se mueve: solo se esconde de la vista. Si lo guardado esta danado, se usa la
 * configuracion por defecto y la pantalla no se rompe.
 */

export type KanbanColumna = { stage: CrmStage; nombre: string; oculta: boolean };
export type KanbanTablero = { id: string; nombre: string; etiquetaId: string | null; columnas: KanbanColumna[] };
export type KanbanConfig = {
  excluirEtiquetaEquipo: boolean;
  numerosExcluidos: string[];
  tableros: KanbanTablero[];
};

export { ID_TABLERO_VENTAS, elegirTablero } from "@/lib/kanban-tableros";
import { ID_TABLERO_VENTAS } from "@/lib/kanban-tableros";
const MAX_NUMEROS = 500;
const MAX_TABLEROS = 20;
const MAX_NOMBRE = 60;

export function claveDeKanbanConfig(workspaceId: string) {
  return `crm:kanban:config:${workspaceId}`;
}

function columnasPorDefecto(): KanbanColumna[] {
  return CRM_STAGE_ORDER.map((stage) => ({ stage, nombre: CRM_STAGE_META[stage].label, oculta: false }));
}

function tableroVentasPorDefecto(): KanbanTablero {
  return { id: ID_TABLERO_VENTAS, nombre: "Ventas", etiquetaId: null, columnas: columnasPorDefecto() };
}

export function configPorDefecto(): KanbanConfig {
  return { excluirEtiquetaEquipo: true, numerosExcluidos: [], tableros: [tableroVentasPorDefecto()] };
}

function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return Boolean(valor) && typeof valor === "object" && !Array.isArray(valor);
}

function texto(valor: unknown, max = MAX_NOMBRE): string {
  return typeof valor === "string" ? valor.trim().slice(0, max) : "";
}

/** Solo digitos, con y sin el 57 de Colombia (igual que `contactosInternos`). Vacio si no parece un telefono. */
export function normalizarTelefono(numero: unknown): string[] {
  const n = typeof numero === "string" || typeof numero === "number" ? String(numero).replace(/[^0-9]/g, "") : "";
  if (n.length < 10) return [];
  const variantes = new Set<string>([n]);
  if (n.length === 12 && n.startsWith("57")) variantes.add(n.slice(2));
  if (n.length === 10) variantes.add(`57${n}`);
  return [...variantes].sort();
}

function normalizarColumnas(valor: unknown): KanbanColumna[] {
  const lista = Array.isArray(valor) ? valor : [];
  const porEtapa = new Map<CrmStage, KanbanColumna>();
  for (const item of lista) {
    if (!esObjeto(item)) continue;
    const stage = CRM_STAGE_ORDER.find((s) => s === item.stage);
    if (!stage || porEtapa.has(stage)) continue;
    porEtapa.set(stage, {
      stage,
      nombre: texto(item.nombre) || CRM_STAGE_META[stage].label,
      oculta: item.oculta === true,
    });
  }
  // Completa las etapas que falten, en el orden de siempre.
  return CRM_STAGE_ORDER.map(
    (stage) => porEtapa.get(stage) ?? { stage, nombre: CRM_STAGE_META[stage].label, oculta: false },
  );
}

/** Valida cualquier cosa y la deja como `KanbanConfig`. Nunca lanza error. */
export function normalizarConfig(valor: unknown): KanbanConfig {
  try {
    const base = esObjeto(valor) ? valor : {};

    const numeros = new Set<string>();
    if (Array.isArray(base.numerosExcluidos)) {
      for (const item of base.numerosExcluidos) {
        const variantes = normalizarTelefono(item);
        if (variantes.length === 0) continue;
        // Se guarda la forma corta (sin 57) cuando existe: es la que escribe la gente.
        numeros.add(variantes.find((v) => v.length === 10) ?? variantes[0]);
        if (numeros.size >= MAX_NUMEROS) break;
      }
    }

    const tableros: KanbanTablero[] = [];
    const ids = new Set<string>();
    let ventas: KanbanTablero | null = null;
    if (Array.isArray(base.tableros)) {
      for (const item of base.tableros) {
        if (!esObjeto(item)) continue;
        const id = texto(item.id, 40);
        if (!id || ids.has(id)) continue;
        ids.add(id);
        const tablero: KanbanTablero = {
          id,
          nombre: texto(item.nombre) || (id === ID_TABLERO_VENTAS ? "Ventas" : "Tablero"),
          etiquetaId: id === ID_TABLERO_VENTAS ? null : texto(item.etiquetaId, 80) || null,
          columnas: normalizarColumnas(item.columnas),
        };
        if (id === ID_TABLERO_VENTAS) ventas = tablero;
        else if (tableros.length < MAX_TABLEROS - 1) tableros.push(tablero);
      }
    }

    return {
      excluirEtiquetaEquipo: typeof base.excluirEtiquetaEquipo === "boolean" ? base.excluirEtiquetaEquipo : true,
      numerosExcluidos: [...numeros],
      // El tablero "ventas" siempre existe y va primero: no se puede quitar.
      tableros: [ventas ?? tableroVentasPorDefecto(), ...tableros],
    };
  } catch {
    return configPorDefecto();
  }
}

/**
 * Los Contact.id que no deben salir del Kanban ni del Registro. Pura: no toca la base.
 * `internos` puede ser null (si la consulta de quien es del equipo fallo, se sigue sin esa parte).
 */
export function idsExcluidos(input: {
  internos: { equipoIds: readonly string[] } | null | undefined;
  config: KanbanConfig;
  contactos: ReadonlyArray<{ id: string; phoneNumber: string }>;
}): Set<string> {
  const { internos, config, contactos } = input;
  const ids = new Set<string>();
  if (config.excluirEtiquetaEquipo && internos) {
    for (const id of internos.equipoIds) ids.add(id);
  }
  if (config.numerosExcluidos.length > 0) {
    const numeros = new Set(config.numerosExcluidos.flatMap((n) => normalizarTelefono(n)));
    for (const contacto of contactos) {
      if (normalizarTelefono(contacto.phoneNumber).some((v) => numeros.has(v))) ids.add(contacto.id);
    }
  }
  return ids;
}

/** Lee la configuracion. JSON danado, vacio o sin base = configuracion por defecto. */
export async function leerKanbanConfig(workspaceId: string): Promise<KanbanConfig> {
  try {
    const fila = await prisma.appSetting.findUnique({ where: { key: claveDeKanbanConfig(workspaceId) } });
    if (!fila?.value) return configPorDefecto();
    return normalizarConfig(JSON.parse(fila.value));
  } catch {
    return configPorDefecto();
  }
}

export async function guardarKanbanConfig(workspaceId: string, config: unknown): Promise<KanbanConfig> {
  const limpia = normalizarConfig(config);
  const value = JSON.stringify(limpia);
  const key = claveDeKanbanConfig(workspaceId);
  await prisma.appSetting.upsert({ where: { key }, update: { value }, create: { key, value } });
  return limpia;
}

/** Quien puede guardar: solo dueño y administradores. Sin permiso, no se escribe nada. */
export function decidirGuardado(input: { esAdmin: boolean; cuerpo: unknown }):
  | { status: 403 }
  | { status: 200; config: KanbanConfig } {
  if (!input.esAdmin) return { status: 403 };
  return { status: 200, config: normalizarConfig(input.cuerpo) };
}

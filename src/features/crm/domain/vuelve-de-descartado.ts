/**
 * LA CLIENTA DESCARTADA QUE VUELVE A ESCRIBIR (decisión de Alex, 20-dic-2026).
 *
 * Antes se quedaba en Descartado: nadie la veía en el Kanban y el chat seguía de la asesora que ya
 * la había dado por perdida (caso: descartada el 16-nov por "Solo curioseando", escribió el 20-dic
 * desde un anuncio pidiendo el combo de estética). Ahora, apenas escribe:
 *  1. sale de Descartado a Frío (CALIFICADO), con una nota en el chat con el motivo del descarte;
 *  2. se le quita la asesora y se reparte por turnos, sin volver a la que la descartó;
 *  3. se le vuelven a prender los seguimientos;
 *  4. lleva la etiqueta "Volvió" en el Kanban.
 * Lo que escribe en las primeras horas tras el descarte no cuenta (es la despedida), salvo que entre
 * por un anuncio.
 *
 * Los descartados solos por "Sin respuesta" (descarte tras seguimientos) vuelven a la etapa en que
 * estaban, como ya hacía esa regla. Las bloqueadas y las que no están en el CRM no se tocan, y una
 * venta (Ganado) nunca se mueve. Código puro: lo prueba `vuelve-de-descartado.test.ts`.
 */

import { CRM_LOST_REASONS } from "./crm-config";
import { MOTIVO_SIN_RESPUESTA } from "./descarte-tras-seguimientos";

export const ETIQUETA_VOLVIO = { slug: "volvio", name: "Volvió", color: "#7c3aed" };
export const NOTA_HISTORIAL_VOLVIO = "volvió a escribir tras descarte";
export const ORIGEN_NOTA_VOLVIO = "vuelve-de-descartado";
/**
 * Lo que escribe poco después de que la descartan ("ok gracias", un pulgar) es la despedida de la
 * misma charla, no una vuelta: solo cuenta pasadas estas horas. Si entra por un anuncio cuenta
 * siempre: tocar un anuncio otra vez es interés nuevo.
 */
export const HORAS_DE_GRACIA_TRAS_DESCARTE = 12;
/** Cuánto dura el "no se la des a la que la descartó": pasado esto la rueda vuelve a ser la de siempre. */
export const DIAS_SIN_LA_QUE_LA_DESCARTO = 3;

const ETAPAS_QUE_PUEDE_RECUPERAR = new Set(["NUEVO", "CALIFICADO", "PROPUESTA", "NEGOCIACION"]);
const NOMBRE_DE_ETAPA: Record<string, string> = {
  NUEVO: "Nuevo",
  CALIFICADO: "Frío",
  PROPUESTA: "Tibio",
  NEGOCIACION: "Caliente",
};

export type ContactoQueEscribe = {
  etapa: string;
  motivoDelDescarte: string | null;
  bloqueado: boolean;
  fueraDelCrm: boolean;
  /** La etapa en que estaba antes del descarte (última fila del historial que lo mandó a Descartado). */
  etapaAntesDelDescarte: string | null;
  /** Horas desde que la descartaron; null si no hay registro (descartes viejos): cuenta como hace mucho. */
  horasDesdeElDescarte: number | null;
  /** El mensaje entró por un anuncio de Meta. */
  vieneDeAnuncio: boolean;
};

export type VueltaDeDescartado = {
  destino: "NUEVO" | "CALIFICADO" | "PROPUESTA" | "NEGOCIACION";
  nota: string;
};

export function nombreDelMotivo(motivo: string | null): string | null {
  if (!motivo) return null;
  if (motivo === MOTIVO_SIN_RESPUESTA) return "Sin respuesta";
  return CRM_LOST_REASONS.find((o) => o.value === motivo)?.label ?? motivo;
}

/** Si la clienta que acaba de escribir sale de Descartado, a dónde va y qué nota se deja. null = no se toca. */
export function decidirVueltaDeDescartado(contacto: ContactoQueEscribe): VueltaDeDescartado | null {
  if (contacto.etapa !== "PERDIDO" || contacto.bloqueado || contacto.fueraDelCrm) return null;
  const reciente = contacto.horasDesdeElDescarte !== null && contacto.horasDesdeElDescarte < HORAS_DE_GRACIA_TRAS_DESCARTE;
  if (reciente && !contacto.vieneDeAnuncio) return null;

  const antes = contacto.etapaAntesDelDescarte;
  const destino: VueltaDeDescartado["destino"] =
    contacto.motivoDelDescarte === MOTIVO_SIN_RESPUESTA && antes && ETAPAS_QUE_PUEDE_RECUPERAR.has(antes)
      ? (antes as VueltaDeDescartado["destino"])
      : "CALIFICADO";

  const motivo = nombreDelMotivo(contacto.motivoDelDescarte);
  const nota =
    `Volvió a escribir después de descartada${motivo ? ` (motivo: ${motivo})` : ""}. ` +
    `Pasa a ${NOMBRE_DE_ETAPA[destino]} y se reparte de nuevo.`;
  return { destino, nota };
}

/** Marca que queda en Contact.metadata para que el reparto no se la dé a quien la descartó. */
export type MarcaDeVuelta = { el: string; noAsignarA: string[] };

export function leerMarcaDeVuelta(metadata: unknown): MarcaDeVuelta | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null;
  const marca = (metadata as Record<string, unknown>).volvioDeDescartado;
  if (!marca || typeof marca !== "object" || Array.isArray(marca)) return null;
  const { el, noAsignarA } = marca as Record<string, unknown>;
  if (typeof el !== "string" || !Array.isArray(noAsignarA)) return null;
  return { el, noAsignarA: noAsignarA.filter((id): id is string => typeof id === "string" && id.length > 0) };
}

/**
 * A quién NO darle el chat en el reparto. Vacío si no hay marca, si ya pasaron los días, o si
 * sacarlas deja la rueda sin nadie (entonces se reparte como siempre: mejor ella que nadie).
 */
export function quienesNoReciben(input: { metadata: unknown; disponibles: Iterable<string>; ahora: Date }): Set<string> {
  const marca = leerMarcaDeVuelta(input.metadata);
  if (!marca || marca.noAsignarA.length === 0) return new Set();
  const edad = input.ahora.getTime() - new Date(marca.el).getTime();
  if (!Number.isFinite(edad) || edad < 0 || edad > DIAS_SIN_LA_QUE_LA_DESCARTO * 86_400_000) return new Set();
  const fuera = new Set(marca.noAsignarA);
  const quedan = [...input.disponibles].filter((id) => !fuera.has(id));
  return quedan.length > 0 ? fuera : new Set();
}

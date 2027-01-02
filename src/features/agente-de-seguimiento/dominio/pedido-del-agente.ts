/**
 * AGENTE DE SEGUIMIENTOS V2: el pedido a la IA para escribirle a UNA clienta (código puro).
 *
 * Si el dueño escribió instrucciones, mandan ellas y el único candado es no inventar precios, envíos ni fechas.
 * La IA lee la conversación completa y DECIDE qué mandar (texto, foto del producto con su precio, retomar su pregunta,
 * recordar la cotización...). No hay plantillas: la etapa solo es una guía. Arriba van las instrucciones del dueño y la
 * guía de la etapa; abajo siguen las reglas fijas y los candados de siempre (sin inventar precios ni condiciones).
 */
import { armarPedidoDeSeguimiento } from "@/features/seguimientos/dominio/seguimiento-que-escucha";

import { bloqueDeFlujos, type FlujoPosible } from "./flujos";
import { bloqueDeInstrucciones } from "./instrucciones";
import { bloqueDeLecciones, type Leccion } from "./lecciones";
import { bloqueDeLaOrden } from "./ordenes";
import type { Etapa } from "./tiempos";
import { bloqueDelPaso } from "./variantes";

type EntradaDelPedido = Parameters<typeof armarPedidoDeSeguimiento>[0];

export const MARCA_DE_FOTO = "[FOTO]";

const GUIA_DE_LA_ETAPA: Record<Etapa, string> = {
  1: "ETAPA 1 · Solo bienvenida: la clienta no contestó la bienvenida. Escribe corto para despertarla; puedes mandar la foto del producto con su precio. Nunca repitas la pregunta de la bienvenida.",
  2: "ETAPA 2 · Conversó y se calló: retoma justo lo último que habló ella (su pregunta, su ciudad, su color) en una frase corta.",
  3: "ETAPA 3 · Datos o cotización enviada y se enfrió: es la más caliente. Escribe sobre su cotización o sus datos. Una asesora le mandará un audio después.",
};

/**
 * Lo último que lee la IA (Alexander, 22-dic-2026): las instrucciones del dueño mandan sobre la guía de la etapa, la del paso
 * (variante A/B) y los ejemplos de las reglas de abajo. Igual el revisor frena apelativos y supuestos en código.
 */
export const MANDA_EL_DUENO =
  "LO QUE MANDA: si algo de lo de arriba (la etapa, el paso, un ejemplo) choca con las INSTRUCCIONES DEL DUEÑO, haz lo que dicen las instrucciones del dueño. Nunca uses apelativos (reina, amiga, amigo), nunca digas «me contaste», «me comentaste» ni «me dijiste», y no nombres local, espacio ni estética si el cliente no lo escribió.";

/** Lo único que se suma a las instrucciones del dueño: el formato y el candado de no inventar. */
export const FORMATO_Y_CANDADO = [
  "Escribes UN mensaje de seguimiento por WhatsApp. Sigue las INSTRUCCIONES DEL DUEÑO al pie de la letra: ellas dicen qué preguntar según dónde quedó el chat. Si algo (la etapa, el paso, un ejemplo) choca con ellas, mandan ellas.",
  "Antes de escribir mira LO QUE YA PASÓ EN ESTE CHAT y qué quedó pendiente: si no ha visto las fotos, ofréceselas con el precio; si ya las vio y no ha dado la ciudad, pide la ciudad; si ya la dio, sigue con el color, la cotización o los datos.",
  "ÚNICO CANDADO: no inventes precios, envíos ni fechas. Solo los que estén en la conversación, en las instrucciones o en los DATOS DEL NEGOCIO.",
  "Un solo saludo. Responde solo con el texto del mensaje, sin comillas ni explicaciones.",
].join("\n");

const REGLA_DE_LA_FOTO = `Si lo mejor es mandar la foto del producto con su precio, empieza tu respuesta con ${MARCA_DE_FOTO} y sigue con una línea corta. El nombre, el precio y la foto los pone el sistema desde el catálogo: no los escribas tú.`;

export function armarPedidoDelAgente(
  entrada: EntradaDelPedido & {
    etapa: Etapa;
    instruccionesDelAgente: string | null | undefined;
    puedeMandarFoto: boolean;
    lecciones?: readonly Leccion[] | null;
    flujos?: readonly FlujoPosible[] | null;
    orden?: string | null;
    /** El papel de este paso de la escalera (15 min, 1 h, 3 d, 7 d) con la guía de su variante A o B (dominio/variantes.ts). */
    guiaDelPaso?: { paso: string; texto: string } | null;
    /** El saludo que toca por la hora de Colombia ("Buen día", "Buenas tardes", "Buenas noches"); la IA no sabe la hora. */
    saludo?: string | null;
    /** Si ya vio fotos y si ya dio la ciudad (bloqueDeLosHechos, issue 74). */
    hechos?: string | null;
  },
): { instrucciones: string; contexto: string } {
  const { etapa, instruccionesDelAgente, puedeMandarFoto, lecciones, flujos, orden, guiaDelPaso, saludo, hechos, ...resto } = entrada;
  const lineaDelSaludo = saludo ? `SALUDO QUE TOCA AHORA (hora de Colombia): «${saludo}». Si saludas, usa ese y ningún otro.` : null;
  const base = armarPedidoDeSeguimiento(resto);
  // Con instrucciones del dueño no van el texto global de siempre ni sus candados (Alexander, 22-dic-2026).
  const reglas = instruccionesDelAgente?.trim() ? FORMATO_Y_CANDADO : base.instrucciones;
  // Una orden del dueño: manda la orden (no la guía de la etapa) y sale solo texto. Los candados de abajo siguen igual.
  if (orden?.trim()) {
    return {
      instrucciones: [bloqueDeInstrucciones(instruccionesDelAgente), bloqueDeLecciones(lecciones), bloqueDeLaOrden(orden), reglas]
        .filter((parte): parte is string => Boolean(parte))
        .join("\n\n"),
      contexto: [lineaDelSaludo, hechos, base.contexto].filter(Boolean).join("\n"),
    };
  }
  const arriba = [
    bloqueDeInstrucciones(instruccionesDelAgente),
    bloqueDeLecciones(lecciones),
    GUIA_DE_LA_ETAPA[etapa],
    guiaDelPaso ? bloqueDelPaso(guiaDelPaso.paso, guiaDelPaso.texto) : null,
    puedeMandarFoto ? REGLA_DE_LA_FOTO : null, bloqueDeFlujos(flujos ?? [], resto.producto ?? null)].filter(
    (parte): parte is string => Boolean(parte),
  );
  return {
    instrucciones: [...arriba, reglas, instruccionesDelAgente?.trim() ? MANDA_EL_DUENO : null]
      .filter((parte): parte is string => Boolean(parte))
      .join("\n\n"),
    contexto: [`ETAPA DEL CHAT: ${etapa}`, lineaDelSaludo, hechos, base.contexto].filter(Boolean).join("\n"),
  };
}

/** Separa la marca de foto del texto: { foto, texto }. */
export function separarMarcaDeFoto(respuesta: string): { foto: boolean; texto: string } {
  const limpio = respuesta.trim();
  if (!limpio.toUpperCase().startsWith(MARCA_DE_FOTO)) return { foto: false, texto: limpio };
  return { foto: true, texto: limpio.slice(MARCA_DE_FOTO.length).trim() };
}

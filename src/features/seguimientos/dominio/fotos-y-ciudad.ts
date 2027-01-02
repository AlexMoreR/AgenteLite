/**
 * EL CANDADO DE LAS FOTOS Y LA CIUDAD del agente de seguimientos (issue 74, Alexander, 1-ene-2027). Código puro.
 *
 * 1. Sin fotos, video o catálogo del producto ya mandados (bot, flujo o asesora), un seguimiento solo puede mandarlos u
 *    ofrecerlos con el precio. Pedir el cierre («¿te lo separo?», «¿te animas?»...) queda prohibido en cualquier paso. El
 *    cierre amable de los 7 días sí sale.
 * 2. Si el cliente ya dio la ciudad, no se le pregunta ni se le pide que la confirme.
 * Manda sobre la guía del paso (variante A/B). Se revisa al redactar y otra vez al enviar (services/revisor-al-enviar.ts).
 */
import type { Linea } from "@/lib/sugerencia-de-respuesta";

import { loQueDijoElCliente, normalizar } from "./seguimiento-que-escucha";

export type MensajeDelCandado = {
  direction: string;
  type: string;
  content: string | null;
  transcripcion?: string | null;
  mediaUrl?: string | null;
  status?: string | null;
  createdAt: Date;
};

export type HechosDelChat = {
  /** Ya se le mandó de verdad una foto, un video o un catálogo del producto. */
  yaVioFotos: boolean;
  /** La ciudad que ya dio, o null. */
  ciudad: string | null;
};

/* ------------------------------------------------------------------------------------------------
   Las fotos
------------------------------------------------------------------------------------------------ */

const TIPOS_CON_ARCHIVO = new Set(["IMAGE", "VIDEO", "DOCUMENT"]);
/** Archivos que no muestran el producto: la portada, las cartas de colores, los medios de pago y los papeles de la empresa. */
const ARCHIVO_QUE_NO_ES_DEL_PRODUCTO = /portada|carta-colores|medios?_de_pago|certificado|(^|[^a-z])rut([^a-z]|$)|camara_de_comercio/i;
const PIE_DE_LA_PORTADA = /^\W*bienvenid/i;
/** Flujos cuyos archivos no son fotos del producto, por su nombre. */
const FLUJO_QUE_NO_ES_DE_FOTOS = /\b(pago|color|colores|documentos?|bienvenida general|direccion|interes)\b/;

export function esFlujoSinFotosDelProducto(nombre: string): boolean {
  return FLUJO_QUE_NO_ES_DE_FOTOS.test(normalizar(nombre));
}

const nombreDelArchivo = (url: string) => url.split(/[?#]/)[0].split("/").pop() ?? "";

/** `ajenos`: los archivos de los flujos que no son de fotos (COLORES, MEDIO DE PAGO...), que no se distinguen por el nombre. */
export function esFotoDelProducto(mensaje: MensajeDelCandado, ajenos: readonly string[] = []): boolean {
  if (mensaje.direction !== "OUTBOUND" || !TIPOS_CON_ARCHIVO.has(mensaje.type) || mensaje.status === "FAILED") return false;
  if (PIE_DE_LA_PORTADA.test(mensaje.content ?? "")) return false;
  const url = mensaje.mediaUrl ?? "";
  if (ARCHIVO_QUE_NO_ES_DEL_PRODUCTO.test(url)) return false;
  const archivo = nombreDelArchivo(url);
  return !archivo || !ajenos.some((ajeno) => nombreDelArchivo(ajeno) === archivo);
}

/* ------------------------------------------------------------------------------------------------
   La ciudad
------------------------------------------------------------------------------------------------ */

/** Pide la ciudad, con o sin signo de pregunta («dime a qué ciudad te lo enviaríamos»). */
const PIDE_LA_CIUDAD = [
  /\b(que|cual) (ciudad|municipio)\b/,
  /\bcual es (tu|la|su) (ciudad|municipio)\b/,
  /\b(dime|dame|regalame|confirmame|confirmas|confirmarme|confirmar|indicame|indicas|regalas|das|dices|cuentas|falta|saber) (en |de |a )?(tu|la|su) (ciudad|municipio)\b/,
  /\b(a|para|hacia) donde (te |se |seria |es |va |lo |la )*(envi|mand|despach|llev|el envio|seria|va)/,
  /\b(de|desde) donde (eres|nos escribes|escribes|me escribes)\b/,
  /\b(en )?donde (estas|te encuentras|vives|te ubicas|estas ubicad[oa])\b/,
];
const PIDE_CONFIRMAR = /\b(me confirmas|confirmame|me confirmarias|me puedes confirmar|puedes confirmarme)\b/;
const HABLA_DEL_DESTINO = /\b(si|que|ciudad|envio|destino|es|seria)\b/;
const PREGUNTA_SI_ES_AHI = /\b(cierto|verdad|correcto|seria (a|para|en)|es (a|para|en)|estas en|eres de|vives en|sigue siendo)\b/;

export function pideLaCiudad(texto: string): boolean {
  const limpio = normalizar(texto);
  return PIDE_LA_CIUDAD.some((patron) => patron.test(limpio));
}

/** «¿Me confirmas si el envío es a El Bagre?»: nombra la ciudad que ya dio para que la confirme. */
function pideConfirmarLaCiudad(texto: string, ciudad: string): boolean {
  const nombre = normalizar(ciudad).replace(/^(el|la) /, "");
  return texto
    .split(/(?<=[?.!\n])/)
    .filter((parte) => parte.includes("?"))
    .map(normalizar)
    .some((parte) => {
      const donde = parte.indexOf(nombre);
      if (!nombre || donde < 0) return false;
      const pide = PIDE_CONFIRMAR.exec(parte);
      if (pide && pide.index < donde) return HABLA_DEL_DESTINO.test(parte.slice(pide.index + pide[0].length, donde));
      return PREGUNTA_SI_ES_AHI.test(parte);
    });
}

/** Palabras que no van en el nombre de una ciudad: con una de estas, la respuesta no fue la ciudad. */
const NO_ES_CIUDAD = new Set(
  (
    "si no hola buenas buenos buen dia dias tarde tardes noche noches gracias ok okay oki listo dale bueno claro perfecto vale precio precios cuanto cuanta " +
    "cuesta valor foto fotos video videos catalogo imagen imagenes ya luego despues ahora ahorita manana hoy info informacion favor porfa porfavor quiero " +
    "interesa gusta gustaria combo camilla camillas silla sillas mesa lavacabezas escalera carrito caro costoso envio asesora asesor negocio local aun " +
    "todavia pensando cual como que mi yo tu me te lo esta estan tiene tienen puedo puede color colores pago contraentrega solo cotizar cotizacion espera " +
    "momento rato nada ninguno ninguna otro otra"
  ).split(" "),
);

/** Lo que contestó justo después de que le pidieran la ciudad («Turbo», «Guachucal Nariño»): eso ES la ciudad. */
function ciudadQueContesto(lineas: readonly Linea[]): string | null {
  let hallada: string | null = null;
  let preguntada = false;
  for (const linea of lineas) {
    if (linea.de !== "cliente") {
      preguntada = pideLaCiudad(linea.texto) || preguntada;
      continue;
    }
    if (!preguntada) continue;
    const limpio = normalizar(linea.texto);
    if (!limpio) continue;
    preguntada = false;
    if (/[?¿[\d]/.test(linea.texto)) continue;
    const nombre = limpio.replace(/^(hola )?((yo )?(soy|estoy|vivo|es|seria) )?((de|en|para|a) )?/, "");
    const palabras = nombre.split(" ").filter(Boolean);
    if (palabras.length === 0 || palabras.length > 4 || palabras.some((p) => NO_ES_CIUDAD.has(p))) continue;
    if (nombre.length < 3 || loQueDijoElCliente([linea]).color) continue;
    hallada = palabras.map((p) => p[0].toUpperCase() + p.slice(1)).join(" ");
  }
  return hallada;
}

export function ciudadYaDada(lineas: readonly Linea[]): string | null {
  return loQueDijoElCliente([...lineas]).ciudad ?? ciudadQueContesto(lineas);
}

/* ------------------------------------------------------------------------------------------------
   Los hechos y la revisión
------------------------------------------------------------------------------------------------ */

/** Lo que ya pasó en el chat, del mensaje más viejo al más nuevo. */
export function hechosDelChat(mensajes: readonly MensajeDelCandado[], ajenos: readonly string[] = []): HechosDelChat {
  const lineas: Linea[] = mensajes
    .filter((m) => m.type !== "SYSTEM")
    .map((m) => ({
      de: m.direction === "INBOUND" ? ("cliente" as const) : ("negocio" as const),
      texto: m.transcripcion?.trim() || m.content?.trim() || "",
      en: m.createdAt,
    }));
  return { yaVioFotos: mensajes.some((m) => esFotoDelProducto(m, ajenos)), ciudad: ciudadYaDada(lineas) };
}

const PIDE_EL_CIERRE =
  /\b(separo|separas|separamos|separar|separarlo|separarla|separarte|separartelo|separalo|separala|aparto|apartas|apartamos|apartar|apartarlo|apartarla|apartarte|apartartelo|apartalo|apartala|reservo|reservas|reservamos|animas|animarte|animaste|decides|decidirte|decidiste|decidas)\b|\bque te falta\b|\b(hago|hacemos|montamos|confirmamos) (el|tu) pedido\b/;
const HABLA_DE_FOTOS = /\b(fotos?|fotico|foticos|fotografias?|videos?|catalogos?|imagen|imagenes)\b/;
/** «¿Ya pudiste ver las fotos?», «las fotos que te mandé»: las da por mandadas (1-ene-2027, chat cvf20ce2c683f419eab81a4ca4). */
const DA_LAS_FOTOS_POR_VISTAS = [
  /\b(pudiste|alcanzaste|lograste|tuviste|viste|revisaste|miraste|has visto|has podido|te gustaron|te llegaron|recibiste|que te parecieron)\b.*\b(fotos?|fotografias?|videos?|catalogos?|imagen|imagenes)\b/,
  /\b(fotos?|fotografias?|videos?|catalogos?|imagen|imagenes)\b.*\b(que te (mande|mandamos|envie|enviamos|pase|pasamos|comparti|compartimos)|ya las viste|las viste|pudiste verlas|alcanzaste a verlas|las revisaste)\b/,
  /\b(te las|te los|te la|te lo) (vuelvo|volvemos) a (mandar|enviar|pasar)\b/,
];
const SE_DESPIDE = /\b(no te escribo mas|no te vuelvo a escribir|te dejo de escribir|dejo de escribirte|no molestarte|no te molesto mas|no quiero molestarte)\b/;

export const SIN_FOTOS_NO_SE_CIERRA = "pide el cierre y el cliente todavía no ha visto fotos del producto";

export type ComoSale = {
  /** Con el texto sale la foto del producto o un flujo de fotos. */
  llevaFotos?: boolean;
  /** Una orden del dueño dice qué escribir: no se le exige ofrecer las fotos (lo demás sí). */
  esOrden?: boolean;
};

/** Los problemas del texto (vacío = puede salir). Van tal cual a la IA cuando se le pide que lo reescriba. */
export function problemasDeFotosYCiudad(texto: string, hechos: HechosDelChat, como: ComoSale = {}): string[] {
  const limpio = normalizar(texto);
  if (!limpio) return [];
  const problemas: string[] = [];
  if (!hechos.yaVioFotos) {
    if (PIDE_EL_CIERRE.test(limpio)) {
      problemas.push(`${SIN_FOTOS_NO_SE_CIERRA}: ofréceselas con el precio («¿te mando las fotos con el precio?»)`);
    } else if (!como.llevaFotos && DA_LAS_FOTOS_POR_VISTAS.some((patron) => patron.test(limpio))) {
      problemas.push("habla de las fotos como si ya se las hubieran mandado y no es así: ofréceselas («¿te las mando con el precio?»), no preguntes si las vio");
    } else if (!como.llevaFotos && !como.esOrden && !HABLA_DE_FOTOS.test(limpio) && !SE_DESPIDE.test(limpio)) {
      problemas.push("el cliente todavía no ha visto fotos del producto: lo único que puedes hacer es ofrecérselas con el precio");
    }
  }
  if (hechos.ciudad && (pideLaCiudad(texto) || pideConfirmarLaCiudad(texto, hechos.ciudad))) {
    problemas.push(`vuelve a preguntar la ciudad y el cliente ya dijo que es ${hechos.ciudad}: no la preguntes ni pidas que la confirme, pasa al color, la cotización o los datos`);
  }
  return problemas;
}

/** Lo que lee la IA antes de escribir: lo que ya pasó, mirado en el código y no deducido por ella. */
export function bloqueDeLosHechos(hechos: HechosDelChat): string {
  return [
    "LO QUE YA PASÓ EN ESTE CHAT (ya revisado, no lo deduzcas tú):",
    hechos.yaVioFotos
      ? "- Ya se le mandaron fotos, video o catálogo del producto."
      : "- NO ha visto fotos, video ni catálogo del producto (la portada de bienvenida no cuenta). Solo puedes mandárselas u ofrecérselas con el precio; prohibido pedirle que lo separe o que se decida, y prohibido preguntarle si ya las vio.",
    hechos.ciudad ? `- Ya dio la ciudad: ${hechos.ciudad}. No la preguntes ni pidas que la confirme.` : "- No ha dicho la ciudad.",
  ].join("\n");
}

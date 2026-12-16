/**
 * EL LIBRO DE REGLAS DEL AGENTE V3.
 *
 * Es LA fuente de verdad: lo que el agente hace vive acá y en ningún otro lado. El diagrama que
 * se vea en pantalla se dibuja DESDE esto, nunca al revés (Alex, 21-sep-2026).
 *
 * Por qué nace: en el V2 la misma decisión vive en tres lugares que no se conocen —la intención
 * del flujo, la condición del diagrama y el guion del embudo— y gana la que más se parece a lo que
 * el cliente acaba de escribir. Ese mismo día, un cliente pidió fotos del combo y recibió el
 * catálogo general, porque el catálogo decía en su propia descripción "o por el combo de camillas".
 * No fue la IA desobedeciendo: fueron dos órdenes válidas compitiendo.
 *
 * Las tres decisiones de diseño que arreglan eso:
 *
 * 1. UNA sola regla gana por mensaje, y se sabe cuál. Nada de "la IA elige entre 40 instrucciones".
 * 2. El orden de desempate está ESCRITO (ver `pesoDeLaRegla`), no queda a criterio del modelo.
 * 3. La IA redacta, no decide: el motor elige la acción y la IA pone las palabras cuando la acción
 *    lo pide.
 */

import { frasesProhibidas, problemasDeRespuesta, problemasDeSeguimiento } from "@/lib/reglas-de-redaccion";

export const PASOS_DEL_EMBUDO = [
  { paso: "PRESENTACION", nombre: "Bienvenida" },
  { paso: "IDENTIFICACION", nombre: "Identificación" },
  { paso: "PRODUCTO", nombre: "Presentación del producto" },
  { paso: "OBJECIONES", nombre: "Dudas y objeciones" },
  { paso: "CIERRE", nombre: "Cierre" },
] as const;

export type PasoDelEmbudo = (typeof PASOS_DEL_EMBUDO)[number]["paso"];

/**
 * Cuándo se activa una regla.
 *
 * `frase` es texto literal y se resuelve sin IA: es lo más barato y lo más predecible, y por eso
 * gana. `intencion` la evalúa la IA, pero UNA sola vez por mensaje y eligiendo entre las
 * candidatas, no leyendo un prompt de veinte mil caracteres.
 */
export type Disparador =
  | { tipo: "frase"; frases: string[]; exacta?: boolean }
  | { tipo: "intencion"; descripcion: string }
  | { tipo: "paso"; producto: string; paso: PasoDelEmbudo }
  | { tipo: "sin_respuesta"; minutos: number }
  | { tipo: "siempre" };

/**
 * Lo que tiene que cumplirse ADEMÁS del disparador.
 *
 * Acá vive lo que en el V2 se escribía en prosa dentro de la intención del flujo ("no aplica si ya
 * se está hablando del combo") y que nadie podía verificar. Como dato, el motor sí lo verifica.
 */
export type Condiciones = {
  /** Id del producto, "ninguno" (todavía no eligió) o "cualquiera". */
  productoActivo?: string | "ninguno" | "cualquiera";
  pasoActual?: PasoDelEmbudo;
  /** No vuelve a aplicar si ese flujo ya se envió en esta conversación. */
  noSiYaSeEnvio?: string;
  /** Solo en el primer mensaje del cliente, o solo después del primero. */
  esPrimerMensaje?: boolean;
};

/**
 * Lo que hace la regla. Son las ÚNICAS cosas que el agente puede hacer: una lista cerrada es lo
 * que permite dibujarlas, probarlas y explicarlas. Si mañana hace falta otra, se agrega acá y se
 * agrega su ejecución, no se escribe en prosa esperando que la IA la invente.
 */
export type Accion =
  | { tipo: "mensaje"; texto: string }
  | { tipo: "flujo"; flujoId: string; titulo?: string }
  | { tipo: "responder_con_ia"; guia: string }
  | { tipo: "activar_producto"; productoId: string; nombre?: string }
  | { tipo: "ir_al_paso"; paso: PasoDelEmbudo }
  | { tipo: "cambiar_etapa_crm"; etapa: string }
  | { tipo: "avisar_asesor"; motivo: string }
  | { tipo: "pausar_ia" }
  /**
   * Manda la foto del producto que el cliente nombró por su CÓDIGO exacto (TPV001), con un pie
   * corto: nombre, código y hasta 3 datos de la ficha, sin precio. Si no hay un código exacto y
   * único, o el producto no tiene foto, no manda nada (idea de Ingrid, 26-nov-2026).
   */
  | { tipo: "mandar_producto_del_mensaje" };

export type ReglaV3 = {
  id: string;
  /** En palabras del negocio: "Cuando pide fotos del combo, mandar las fotos". */
  nombre: string;
  cuando: Disparador;
  soloSi?: Condiciones;
  entonces: Accion[];
  activa: boolean;
  /** Para el historial: quién la escribió y cuándo. */
  autor?: string;
  creadaEl?: string;
};

export type LibroDeReglas = {
  version: number;
  actualizadoEl: string;
  /** Lo que el negocio ES, en texto: tono, qué vende, qué nunca decir. La IA lo usa para redactar. */
  comoHablamos: string;
  reglas: ReglaV3[];
};

export const LIBRO_VACIO: LibroDeReglas = {
  version: 1,
  actualizadoEl: new Date(0).toISOString(),
  comoHablamos: "",
  reglas: [],
};

/**
 * El orden de desempate, escrito de una vez.
 *
 * Menor peso gana. La idea es simple y es la que faltaba: **lo más específico manda**. Una frase
 * literal es más específica que una intención; lo que ya está en curso (el producto activo y su
 * paso) es más específico que un catálogo general.
 *
 * Con esto, el caso del 21-sep-2026 se resuelve solo: "mandá las fotos del combo" (regla del paso
 * del producto activo) le gana al catálogo general de camillas, sin que nadie tenga que escribir
 * "no apliques si...". Y si dos reglas empatan, gana la que esté primero en el libro, que es una
 * decisión visible y que se puede reordenar.
 */
export function pesoDeLaRegla(regla: ReglaV3): number {
  if (regla.cuando.tipo === "frase") {
    return regla.cuando.exacta ? 10 : 20;
  }
  if (regla.cuando.tipo === "paso") {
    return 30;
  }
  if (regla.cuando.tipo === "sin_respuesta") {
    return 40;
  }
  if (regla.cuando.tipo === "intencion") {
    // Una intención con producto exigido es más específica que una suelta.
    return regla.soloSi?.productoActivo && regla.soloSi.productoActivo !== "cualquiera" ? 50 : 60;
  }
  return 90;
}

/**
 * Texto sin tildes, sin mayúsculas y sin el formato de WhatsApp, para comparar frases como las
 * escribe la gente.
 *
 * Lo de quitar el formato no es un detalle: los anuncios de Meta le dejan escrito al cliente
 * "me interesa el *COMBO* de estética", con los asteriscos de negrita adentro. Sin sacarlos, la
 * frase "combo de estetica" NO coincide —queda "combo* de estetica"— y el agente no reconoce ni
 * su propio anuncio. Se vio en la primera prueba del V3 con el libro real (21-sep-2026).
 */
export function normalizar(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    // Marcas de formato de WhatsApp y signos que la gente pega sin pensar.
    .replace(/[*_~`"'¡!¿?.,;:()\[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * LOS TEMAS de las preguntas informativas: los que el motor puede contestar JUNTOS en un solo
 * mensaje cuando la clienta pregunta varias cosas a la vez (caso del 26-10-2026: "Materiales
 * garantía y envío los costos es gratis??" y solo se le contestó la garantía).
 *
 * El orden importa: se mira de arriba abajo y gana el primero que encaje. "Tiempo de entrega" va
 * antes que "envío" para que una regla de "¿cuánto se demora el envío?" no se confunda con la de
 * "¿el envío es gratis?" y se pierda una de las dos al juntar.
 *
 * El pago (contraentrega) NO está a propósito: es una política del negocio (09-10-2026) y una regla
 * de pago nunca entra a la mezcla; si encaja, el motor sigue como siempre.
 */
export const TEMAS_DE_PREGUNTA = [
  { tema: "garantia", etiqueta: "Garantía", emoji: "✅", palabras: ["garantia", "garantias"] },
  {
    tema: "tiempo_de_entrega",
    etiqueta: "Tiempo de entrega",
    emoji: "⏱️",
    palabras: ["tiempo de entrega", "tiempos de entrega", "demora", "se demora", "tarda", "dias habiles", "cuando llega"],
  },
  { tema: "envio", etiqueta: "Envío", emoji: "🚚", palabras: ["envio", "envios", "domicilio", "flete", "despacho"] },
  { tema: "materiales", etiqueta: "Materiales", emoji: "🪑", palabras: ["material", "materiales", "cuero", "tela", "estructura"] },
  { tema: "peso", etiqueta: "Peso", emoji: "⚖️", palabras: ["peso", "pesa", "kilos"] },
  { tema: "colores", etiqueta: "Colores", emoji: "🎨", palabras: ["color", "colores"] },
  { tema: "precio", etiqueta: "Precio", emoji: "💰", palabras: ["precio", "valor", "cuanto vale", "cuanto cuesta", "costo"] },
] as const;

export type TemaDePregunta = (typeof TEMAS_DE_PREGUNTA)[number];

/** ¿Aparece la palabra (o frase) entera en el texto ya normalizado? "pesa" no engancha en "empresa". */
function nombraPalabra(textoNormalizado: string, palabra: string): boolean {
  return ` ${textoNormalizado} `.includes(` ${palabra} `);
}

/**
 * ¿De qué tema es esta regla? Devuelve null si no es una pregunta informativa que se pueda juntar.
 *
 * Es "de tema" SOLO si:
 * - se dispara por frase o por intención (no el saludo, ni un paso, ni un seguimiento), y
 * - lo único que hace es contestar (mensaje fijo o responder con IA): nada de mandar un flujo,
 *   tomar un producto, mover de paso o de etapa, avisar a una asesora ni pausar. Esas reglas cambian
 *   la charla y siguen ganando solas, como siempre.
 *
 * El tema se lee primero del NOMBRE de la regla ("Pregunta por la garantía") y, si no dice nada, de
 * sus frases.
 */
export function temaDeLaRegla(regla: ReglaV3): TemaDePregunta | null {
  if (regla.cuando.tipo !== "frase" && regla.cuando.tipo !== "intencion") return null;
  if (regla.entonces.length === 0) return null;
  const soloContesta = regla.entonces.every((accion) => accion.tipo === "mensaje" || accion.tipo === "responder_con_ia");
  if (!soloContesta) return null;

  const nombre = normalizar(regla.nombre);
  // El pago nunca se mezcla (ver arriba), aunque la regla también nombre el envío.
  if (["contraentrega", "contra entrega"].some((palabra) => nombraPalabra(nombre, palabra))) return null;
  const porNombre = TEMAS_DE_PREGUNTA.find(({ palabras }) => palabras.some((palabra) => nombraPalabra(nombre, palabra)));
  if (porNombre) return porNombre;

  if (regla.cuando.tipo !== "frase") return null;
  const frases = regla.cuando.frases.map(normalizar).join(" | ");
  if (["contraentrega", "contra entrega"].some((palabra) => nombraPalabra(frases, palabra))) return null;
  return TEMAS_DE_PREGUNTA.find(({ palabras }) => palabras.some((palabra) => nombraPalabra(frases, palabra))) ?? null;
}

/**
 * ¿Es una regla que solo contesta cómo se paga (contraentrega, formas de pago)?
 *
 * No es un tema de `TEMAS_DE_PREGUNTA`: la mezcla de temas sigue sin mezclarla. Se usa solo para
 * completar el turno cuando GANA otra regla (caso Cúcuta, 16-dic-2026: la clienta preguntó
 * "¿es pago contraentrega?" y ganó "Pide fotos o catálogo"): la respuesta es la que la regla ya
 * tiene escrita, sin cambiarle el texto.
 */
export function esReglaDePago(regla: ReglaV3): boolean {
  if (regla.cuando.tipo !== "frase" && regla.cuando.tipo !== "intencion") return false;
  if (regla.entonces.length === 0) return false;
  if (!regla.entonces.every((accion) => accion.tipo === "mensaje")) return false;
  const palabras = ["contraentrega", "contra entrega", "formas de pago", "medios de pago", "metodos de pago"];
  const nombre = normalizar(regla.nombre);
  if (palabras.some((palabra) => nombraPalabra(nombre, palabra))) return true;
  if (regla.cuando.tipo !== "frase") return false;
  const frases = regla.cuando.frases.map(normalizar).join(" | ");
  return palabras.some((palabra) => nombraPalabra(frases, palabra));
}

/**
 * Revisa el libro antes de guardarlo.
 *
 * Devuelve problemas en lenguaje de negocio, no errores de programa: quien los va a leer es quien
 * dictó la regla. No inventa arreglos: avisa y deja decidir.
 */
export function revisarLibro(libro: LibroDeReglas): string[] {
  const problemas: string[] = [];
  const vistos = new Set<string>();

  for (const regla of libro.reglas) {
    if (vistos.has(regla.id)) {
      problemas.push(`Hay dos reglas con el mismo id (${regla.id}).`);
    }
    vistos.add(regla.id);

    if (!regla.nombre.trim()) {
      problemas.push(`Una regla no tiene nombre (${regla.id}).`);
    }
    if (regla.entonces.length === 0) {
      problemas.push(`"${regla.nombre}" no hace nada: le falta qué tiene que pasar.`);
    }
    if (regla.cuando.tipo === "frase" && regla.cuando.frases.length === 0) {
      problemas.push(`"${regla.nombre}" no tiene frases: nunca se va a disparar.`);
    }
    if (regla.cuando.tipo === "frase" && !regla.cuando.exacta) {
      /*
        Una frase de menos de 4 letras engancha adentro de otras palabras.

        Pasó de verdad: un "si" suelto matcheaba "silla" y cambiaba de producto en medio de otra
        charla. Se avisa en vez de prohibirlo: puede haber un código corto legítimo.

        Con coincidencia EXACTA no aplica: ahí el mensaje entero tiene que ser esa palabra, así que
        "si" no puede engancharse dentro de "silla". Avisar igual seria gritar en falso, y una
        herramienta que grita en falso deja de leerse.
      */
      const cortas = regla.cuando.frases.filter((frase) => normalizar(frase).length < 4);
      if (cortas.length > 0) {
        problemas.push(
          `"${regla.nombre}" usa frases muy cortas (${cortas.join(", ")}): van a enganchar dentro de otras palabras.`,
        );
      }
    }
    if (regla.cuando.tipo === "intencion" && regla.cuando.descripcion.trim().length < 15) {
      problemas.push(`"${regla.nombre}" describe la intención en muy pocas palabras: va a disparar de más.`);
    }

    /*
      Las reglas de redaccion de Alex (03-10-2026), las mismas que cumple la estrella: nada de
      "pero", "¿sigues interesada?" ni "usted" en lo que se le manda a la clienta. Y un seguimiento
      ("si no contesta en X minutos") es corto, con una sola pregunta y al final.
    */
    const esSeguimiento = regla.cuando.tipo === "sin_respuesta";
    const mensajes = regla.entonces.filter(
      (accion): accion is { tipo: "mensaje"; texto: string } => accion.tipo === "mensaje" && Boolean(accion.texto?.trim()),
    );
    mensajes.forEach((accion, indice) => {
      /*
        Toda respuesta termina con una pregunta que avance la venta (Alex, 03-10-2026). Se mira el
        ULTIMO mensaje de la regla, que es lo ultimo que lee la clienta; los anteriores solo tienen
        que cumplir las frases prohibidas.
      */
      const esElUltimo = indice === mensajes.length - 1;
      const fallas = esSeguimiento
        ? problemasDeSeguimiento(accion.texto)
        : esElUltimo
          ? problemasDeRespuesta(accion.texto)
          : frasesProhibidas(accion.texto);
      if (fallas.length > 0) {
        problemas.push(`"${regla.nombre}": el mensaje ${fallas.join(", ")}.`);
      }
    });
  }

  // Cada seguimiento tiene que traer algo nuevo: dos con el mismo texto se repiten en el chat.
  const textosDeSeguimiento = new Map<string, string>();
  for (const regla of libro.reglas) {
    if (regla.cuando.tipo !== "sin_respuesta" || !regla.activa) continue;
    for (const accion of regla.entonces) {
      if (accion.tipo !== "mensaje") continue;
      const clave = normalizar(accion.texto ?? "");
      if (!clave) continue;
      const otra = textosDeSeguimiento.get(clave);
      if (otra) {
        problemas.push(`"${regla.nombre}" repite el mismo texto que "${otra}": cada seguimiento tiene que traer algo nuevo.`);
      } else {
        textosDeSeguimiento.set(clave, regla.nombre);
      }
    }
  }

  return problemas;
}

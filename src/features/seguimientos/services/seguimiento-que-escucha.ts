import { llamarIA, proveedorDeIA } from "@/lib/ia-claude";
import { prisma } from "@/lib/prisma";
import type { ActiveProductContext } from "@/lib/agent-product-flow";
import { esNotaInternaDelAgente } from "@/lib/notas-internas-del-agente";
import { leerLibro } from "@/features/agente-v3/servicios/almacen";
import { transcribirAudioAhora } from "@/lib/transcripcion-de-audios";
import { soloMandoElAnuncio, VENTANA_DEL_ANUNCIO_MS } from "@/lib/anti-bloqueo/reglas";
import type { Linea } from "@/lib/sugerencia-de-respuesta";
import {
  armarPedidoDeSeguimiento,
  elegirTexto,
  INTENTOS_MAXIMOS,
  ORIGENES_DE_SEGUIMIENTO,
  PARECIDO_MAXIMO,
  parecido,
  quitarTemaDeEnvioYPago,
  revisarAntesDeEnviar,
  revisarPuertaDelAgente,
  revisarPropuestaDeLaIA,
  saludoDeLaHora,
  type RevisionDelSeguimiento,
  type TextoElegido,
} from "@/features/seguimientos/dominio/seguimiento-que-escucha";
import { bloqueDeLosHechos, esFlujoSinFotosDelProducto, problemasDeFotosYCiudad } from "@/features/seguimientos/dominio/fotos-y-ciudad";
import { leerHechosDelChat } from "@/features/seguimientos/services/hechos-del-chat";
import { instruccionesParaElPedido } from "@/features/seguimientos/dominio/instrucciones-de-seguimiento";
import { separarMarcaDeFlujo, type FlujoPosible } from "@/features/agente-de-seguimiento/dominio/flujos";
import { separarNoAplica } from "@/features/agente-de-seguimiento/dominio/ordenes";
import { armarPedidoDelAgente, separarMarcaDeFoto } from "@/features/agente-de-seguimiento/dominio/pedido-del-agente";
import type { Etapa } from "@/features/agente-de-seguimiento/dominio/tiempos";
import { leerInstruccionesDelAgente } from "@/features/agente-de-seguimiento/servicios/ajustes";
import { leerLeccionesDelAgente } from "@/features/agente-de-seguimiento/servicios/lecciones";
import { leerInstruccionesParaRedactar } from "@/features/seguimientos/services/instrucciones-de-seguimiento";

/**
 * SEGUIMIENTOS QUE ESCUCHAN AL CLIENTE (parte 2: el redactor).
 *
 * Antes de mandar un seguimiento automatico de texto, lee la conversacion COMPLETA (textos, notas de
 * voz del cliente y de la asesora ya pasadas a texto, fotos y catalogos enviados), los seguimientos
 * que ya le llegaron, el producto y el libro del V3, y le pide a la IA un mensaje que hable de lo que
 * ESE cliente dijo de su proyecto. Lo que proponga pasa por el revisor de la parte 1 (`elegirTexto`):
 * si no pasa, sale la pregunta del proyecto (si esta empezando), o el cierre de apartar (si ya dio la
 * ciudad), o el texto fijo, o la pregunta del producto, o nada.
 *
 * Las instrucciones para la IA se pueden ajustar por el MCP (instrucciones-de-seguimiento.ts): sin
 * nada guardado son las de siempre. Los seguimientos del reloj del V3 usan este mismo redactor.
 *
 * Con el interruptor `seguimientos-que-escuchan:apagado` = "si", o sin la clave de OpenAI, devuelve
 * el texto fijo tal cual: el comportamiento de antes. No cambia cuando sale cada seguimiento ni
 * cuantos salen; solo QUE dice.
 */

/** Interruptor para apagarlo sin desplegar: `seguimientos-que-escuchan:apagado` = "si". */
export const CLAVE_APAGADO = "seguimientos-que-escuchan:apagado";

/** El modelo y el tiempo limite, como la sugerencia de respuesta. */
const MODELO = "gpt-4.1-mini";
const PLAZO_MS = 15_000;

/** Redacciones con IA por vuelta del reloj (cada minuto). Las que no alcanzan salen en la siguiente. */
export const REDACCIONES_POR_VUELTA = 5;

/** Notas de voz sin texto que se transcriben en el momento, por seguimiento (las mas nuevas). */
const AUDIOS_AL_MOMENTO = 5;

/** Tope de mensajes leidos de una conversacion: todos, salvo un chat fuera de lo normal. */
const MENSAJES_MAXIMOS = 1_000;

/** Lo que acompaña a la foto cuando la IA mandó solo la marca [FOTO]. */
const TEXTO_DE_LA_FOTO = "Te dejo la foto por si quieres verla.";

/** Motivo con el que se cancela un seguimiento cuando ningun texto paso la revision. */
export const MOTIVO_SIN_TEXTO = "seguimiento_sin_texto_valido" as const;
/**
 * Motivo con el que se cancela un seguimiento automatico que la puerta de envio rechazo (prometia
 * envio gratis, llegada, pago o contraentrega que el texto agendado no dice): no sale nada.
 */
export const MOTIVO_PROMESA_DE_ENVIO = "seguimiento_con_promesa_de_envio" as const;
/** Motivo con el que se corre a la vuelta siguiente porque ya se lleno el tope de la vuelta. */
export const MOTIVO_TOPE_DE_LA_VUELTA = "tope_de_redacciones" as const;
export type MotivoDelRedactor = typeof MOTIVO_SIN_TEXTO | typeof MOTIVO_PROMESA_DE_ENVIO;

export type SeguimientoRedactado =
  | {
      enviar: true;
      texto: string;
      /** El texto lo escribio la IA (y paso la revision). */
      deIA: boolean;
      /** El texto fijo que se cambio, si salio otro (null = salio el fijo). */
      textoReemplazado: string | null;
      motivo: string;
    }
  | {
      enviar: false;
      texto: null;
      deIA: false;
      textoReemplazado: null;
      motivo: string;
      /** true = no se cancela: se vuelve a intentar en la vuelta siguiente del reloj. */
      reprogramar: boolean;
    };

/* ------------------------------------------------------------------------------------------------
   Tope por vuelta del reloj
------------------------------------------------------------------------------------------------ */

const vuelta = { minuto: -1, usadas: 0 };

/** Toma un lugar en la vuelta de este minuto. false = ya se lleno: va en la vuelta siguiente. */
function tomarLugarEnLaVuelta(ahora = Date.now()): boolean {
  const minuto = Math.floor(ahora / 60_000);
  if (vuelta.minuto !== minuto) {
    vuelta.minuto = minuto;
    vuelta.usadas = 0;
  }
  if (vuelta.usadas >= REDACCIONES_POR_VUELTA) return false;
  vuelta.usadas += 1;
  return true;
}

/** Solo para las pruebas: vacia el tope de la vuelta. */
export function reiniciarTopeDeLaVuelta() {
  vuelta.minuto = -1;
  vuelta.usadas = 0;
}

/* ------------------------------------------------------------------------------------------------
   La marca que se guarda en el mensaje enviado
------------------------------------------------------------------------------------------------ */

/**
 * Lo que se guarda en el `rawPayload` del mensaje enviado cuando el texto no es el fijo:
 * `seguimientoQueEscucha: {deIA, textoReemplazado}`. null = salio el texto fijo, no se marca nada.
 */
export function marcaDelSeguimiento(
  redactado: SeguimientoRedactado | null | undefined,
): { seguimientoQueEscucha: { deIA: boolean; textoReemplazado: string | null } } | null {
  if (!redactado || !redactado.enviar || redactado.textoReemplazado === null) return null;
  return { seguimientoQueEscucha: { deIA: redactado.deIA, textoReemplazado: redactado.textoReemplazado } };
}

/* ------------------------------------------------------------------------------------------------
   El redactor
------------------------------------------------------------------------------------------------ */

function textoFijoTalCual(textoFijo: string, motivo: string): SeguimientoRedactado {
  return { enviar: true, texto: textoFijo, deIA: false, textoReemplazado: null, motivo };
}

export async function redactarSeguimientoQueEscucha(input: {
  conversationId: string;
  workspaceId: string;
  /** El texto agendado (ya con el nombre puesto): es el respaldo y lo que sale si esto esta apagado. */
  textoFijo: string;
  /** Numero del seguimiento (1 = el primero del silencio). null = se cuenta con los ya enviados. */
  paso?: number | null;
  /** De donde viene ("follow", "flujo"): solo para el registro. */
  origen: string;
}): Promise<SeguimientoRedactado> {
  if (!(await proveedorDeIA(input.workspaceId))) return textoFijoTalCual(input.textoFijo, "sin clave de IA: texto fijo");

  try {
    const interruptor = await prisma.appSetting.findUnique({ where: { key: CLAVE_APAGADO } });
    if (interruptor?.value?.trim().toLowerCase() === "si") {
      return textoFijoTalCual(input.textoFijo, "interruptor apagado: texto fijo");
    }

    if (!tomarLugarEnLaVuelta()) {
      return {
        enviar: false,
        texto: null,
        deIA: false,
        textoReemplazado: null,
        motivo: MOTIVO_TOPE_DE_LA_VUELTA,
        reprogramar: true,
      };
    }

    const chat = await leerConversacion(input.workspaceId, input.conversationId);
    if (!chat) return textoFijoTalCual(input.textoFijo, "conversación no encontrada: texto fijo");

    const [producto, libro, yaEnviados, instrucciones] = await Promise.all([
      leerProducto(input.workspaceId, chat.productoId),
      leerLibro(input.workspaceId).catch(() => null),
      seguimientosYaEnviados(input.conversationId),
      // Las cambiadas por el MCP (nunca lanza: rotas o sin leer = las de siempre).
      leerInstruccionesParaRedactar(input.workspaceId),
    ]);

    /*
      Sin lo que hable de envio, gratis, contraentrega o pago (6-nov-2026, chat 8927): «Cómo hablamos»
      permite "envío gratis a ciudades principales si lo separas con el 50%" y el redactor lo copiaba.
      El libro no cambia: solo lo que ve la IA.
    */
    const comoHablamos = quitarTemaDeEnvioYPago(libro?.comoHablamos).trim();
    const descripcion = quitarTemaDeEnvioYPago(producto?.descripcion).trim();
    const datosDelLibro =
      [
        comoHablamos,
        producto ? `Producto: ${producto.nombre}${producto.precio ? `, precio ${producto.precio}` : ""}` : "",
        descripcion ? `Descripción: ${descripcion}` : "",
      ]
        .filter(Boolean)
        .join("\n") || null;

    const paso = input.paso ?? pasoDelSilencio(yaEnviados.fechas, chat.ultimoDelCliente);
    const pedido = armarPedidoDeSeguimiento({
      lineas: chat.lineas,
      producto: producto?.nombre ?? null,
      paso,
      yaEnviados: yaEnviados.textos,
      datosDelLibro,
      soloMandoElAnuncio: chat.soloMandoElAnuncio,
      // Global, del producto del chat y de este numero de seguimiento; los candados van siempre.
      personalizadas: instruccionesParaElPedido(instrucciones, chat.productoId, paso),
    });

    const revision: RevisionDelSeguimiento = {
      conversacion: chat.lineas,
      yaEnviados: yaEnviados.textos,
      textoDelLibro: [datosDelLibro ?? "", producto?.nombre ?? ""].join("\n"),
      // Sin el producto, los reintentos de la IA no verian la regla de la contraentrega (solo en el Combo).
      producto: producto?.nombre ?? null,
      // Una promesa de llegada, pago o contraentrega solo vale si el texto agendado ya la trae.
      textoAgendado: input.textoFijo,
    };
    const propuestas = await pedirPropuestas(input.workspaceId, pedido, revision);

    const elegido = elegirTexto({
      propuestas,
      textoFijo: input.textoFijo,
      producto: producto?.nombre ?? null,
      ...revision,
    });
    if (elegido.descartados.length) {
      console.info("[seguimiento-que-escucha] textos descartados", {
        conversationId: input.conversationId,
        origen: input.origen,
        descartados: elegido.descartados.map((d) => d.problemas),
      });
    }
    if (!elegido.enviar) {
      return { enviar: false, texto: null, deIA: false, textoReemplazado: null, motivo: MOTIVO_SIN_TEXTO, reprogramar: false };
    }
    const cambio = elegido.texto.trim() !== input.textoFijo.trim();
    return {
      enviar: true,
      texto: elegido.texto,
      deIA: elegido.origen === "ia",
      textoReemplazado: cambio ? input.textoFijo : null,
      motivo: motivoDelElegido(elegido.origen, propuestas.length > 0),
    };
  } catch (error) {
    // Nunca frena un envio por un error propio: sale el texto de antes.
    console.warn("[seguimiento-que-escucha] fallo; sale el texto fijo", {
      conversationId: input.conversationId,
      origen: input.origen,
      error: error instanceof Error ? error.message : String(error),
    });
    return textoFijoTalCual(input.textoFijo, "falló el redactor: texto fijo");
  }
}

/** Por que salio ese texto (para el registro). `huboPropuestas` = la IA respondio pero no paso la revision. */
function motivoDelElegido(origen: Extract<TextoElegido, { enviar: true }>["origen"], huboPropuestas: boolean): string {
  const causa = huboPropuestas ? "la IA no pasó la revisión" : "la IA no respondió";
  switch (origen) {
    case "ia":
      return "lo escribió la IA";
    case "proyecto":
      return `${causa}: pregunta del proyecto`;
    case "cierre":
      return `${causa}: cierre de apartar`;
    case "fijo":
      return `${causa}: texto fijo`;
    default:
      return "pregunta del producto del anuncio";
  }
}

/** El numero del seguimiento: los que salieron desde el ultimo mensaje del cliente, mas este. */
function pasoDelSilencio(fechas: Date[], ultimoDelCliente: Date | null): number {
  const desde = ultimoDelCliente?.getTime() ?? 0;
  return fechas.filter((fecha) => fecha.getTime() > desde).length + 1;
}

/**
 * Hasta 3 propuestas de la IA: si una no pasa la revision, se le devuelven los problemas y se le pide
 * otra. Termina en la primera que pasa (o si la IA no responde).
 */
async function pedirPropuestas(
  workspaceId: string,
  pedido: { instrucciones: string; contexto: string },
  revision: RevisionDelSeguimiento,
  /** Solo el agente de seguimientos: la IA puede empezar con [FOTO]; aquí se quita la marca y se anota si la pidió. */
  fotos?: boolean[],
  /** Solo el agente de seguimientos: el motivo corto de cada llamada fallida (para mostrarlo en su pantalla). */
  fallas?: string[],
  /** Solo el agente de seguimientos (#45): los flujos que puede mandar; la IA empieza con [FLUJO: nombre]. */
  flujos?: { posibles: readonly FlujoPosible[]; elegidos: Array<FlujoPosible | null>; soloFlujo: FlujoPosible | null },
  /** Solo las órdenes del dueño: la IA puede contestar que este chat no cumple la orden; aquí queda el porqué. */
  noAplica?: { motivo: string | null },
  /** Solo el agente de seguimientos: las fotos y la ciudad (issue 74). Lo que no pasa se reescribe UNA vez; si tampoco pasa, no sale. */
  candado?: { revisar: (texto: string, llevaFotos: boolean) => string[]; frenados: Array<{ texto: string; problemas: string[] }> },
  /** Solo el agente de seguimientos: el texto que ya se le mandó y se parece a este (se reescribe con otras palabras), o null. */
  yaDicho?: (texto: string) => string | null,
): Promise<string[]> {
  const propuestas: string[] = [];
  const mensajes: MensajeDelModelo[] = [{ role: "user", content: pedido.contexto }];
  for (let intento = 0; intento < INTENTOS_MAXIMOS; intento += 1) {
    const respuesta = await pedirAlModelo(workspaceId, pedido.instrucciones, mensajes, fallas);
    if (!respuesta) break;
    let texto = limpiarRespuesta(respuesta);
    if (noAplica) {
      noAplica.motivo = separarNoAplica(texto);
      if (noAplica.motivo) return [];
    }
    let flujo: FlujoPosible | null = null;
    if (flujos) {
      const separado = separarMarcaDeFlujo(texto, flujos.posibles);
      flujo = separado.flujo;
      texto = separado.texto;
      // Solo el flujo, sin pregunta: no hay texto que revisar.
      if (flujo && !texto) {
        flujos.soloFlujo = flujo;
        break;
      }
    }
    if (fotos) {
      const separado = separarMarcaDeFoto(texto);
      texto = separado.foto && !separado.texto ? TEXTO_DE_LA_FOTO : separado.texto;
      // Con flujo no hay foto del producto: sale el flujo.
      if (texto) fotos.push(flujo ? false : separado.foto);
    }
    if (!texto) break;
    propuestas.push(texto);
    flujos?.elegidos.push(flujo);
    // La misma revision que elegirTexto le hace a la IA (negrita, pregunta corta, no pedir apartar).
    const delCandado = candado?.revisar(texto, flujo !== null || fotos?.at(-1) === true) ?? [];
    if (delCandado.length) candado?.frenados.push({ texto, problemas: delCandado });
    const problemas = [...delCandado, ...revisarPropuestaDeLaIA(texto, revision)];
    const parecidoA = yaDicho?.(texto);
    if (parecidoA) {
      problemas.push(`se parece a uno que ya le mandaste («${parecidoA.slice(0, 90)}»): di lo mismo con una frase distinta, no cambies solo el saludo`);
    }
    if (!problemas.length || (candado && candado.frenados.length >= 2)) break;
    mensajes.push(
      { role: "assistant", content: respuesta },
      {
        role: "user",
        content: `Ese mensaje no cumple:\n${problemas.map((p) => `- ${p}`).join("\n")}\n\nEscribe otro que cumpla todas las reglas. Solo el texto del mensaje.`,
      },
    );
  }
  return propuestas;
}

/**
 * Sin comillas alrededor y con la negrita de WhatsApp: cualquier grupo de 2 o mas asteriscos queda en
 * uno ("**camilla**" y "***50 %***" salen como "*camilla*" y "*50 %*").
 */
function limpiarRespuesta(texto: string): string {
  return texto
    .trim()
    .replace(/^["“'«]+|["”'»]+$/g, "")
    .replace(/\*{2,}/g, "*")
    .trim();
}

type MensajeDelModelo = { role: "user" | "assistant"; content: string };

async function pedirAlModelo(workspaceId: string, sistema: string, mensajes: MensajeDelModelo[], fallas?: string[]): Promise<string | null> {
  try {
    const respuesta = await llamarIA({
      workspaceId,
      origen: "seguimiento-que-escucha",
      sistema,
      mensajes: mensajes.map((m) => ({ rol: m.role, texto: m.content })),
      temperatura: 0.5,
      maxTokens: 400,
      // Con 400 de tope, Haiku 5.5 se lo gastaba pensando y devolvía el texto vacío (todo salía rechazado).
      sinPensar: true,
      modeloOpenAI: MODELO,
      timeoutMs: PLAZO_MS,
    });
    return respuesta?.texto.trim() || null;
  } catch (error) {
    const causa = error instanceof Error ? error.message : String(error);
    console.warn("[seguimiento-que-escucha] fallo la llamada", causa);
    // El mensaje de ErrorDeIA ya viene corto y sin datos sensibles (proveedor, estado y causa; nunca la clave).
    fallas?.push(causa.slice(0, 240));
    return null;
  }
}

/* ------------------------------------------------------------------------------------------------
   Lo que se lee de la base
------------------------------------------------------------------------------------------------ */

type MensajeLeido = {
  id: string;
  direction: string;
  type: string;
  content: string | null;
  mediaUrl: string | null;
  transcripcion: string | null;
  transcritoEn: Date | null;
  createdAt: Date;
};

/**
 * La conversacion completa, en orden, como la leeria una persona (igual que la sugerencia de
 * respuesta, pero con todos los mensajes). Las notas de voz sin texto se transcriben aqui mismo.
 */
async function leerConversacion(workspaceId: string, conversationId: string) {
  const chat = await prisma.conversation.findFirst({
    where: { id: conversationId, workspaceId },
    select: {
      contactId: true,
      activeProductContext: true,
      messages: {
        where: { deletedAt: null },
        orderBy: { createdAt: "desc" },
        take: MENSAJES_MAXIMOS,
        select: {
          id: true,
          direction: true,
          type: true,
          content: true,
          mediaUrl: true,
          transcripcion: true,
          transcritoEn: true,
          createdAt: true,
        },
      },
    },
  });
  if (!chat) return null;

  const mensajes = [...(chat.messages as MensajeLeido[])].reverse();
  await transcribirLosQueFaltan(mensajes);

  const entrantes = mensajes.filter((m) => m.direction === "INBOUND" && m.type !== "SYSTEM");
  const primerEntrante = entrantes[0]?.createdAt ?? null;
  const ultimoEntrante = entrantes[entrantes.length - 1]?.createdAt ?? null;
  const entrantesDespuesDelAnuncio = primerEntrante
    ? entrantes.filter((m) => m.createdAt.getTime() > primerEntrante.getTime() + VENTANA_DEL_ANUNCIO_MS).length
    : 0;

  return {
    contactId: chat.contactId,
    productoId: idDelProducto(chat.activeProductContext),
    lineas: aLineas(mensajes),
    ultimoDelCliente: ultimoEntrante,
    soloMandoElAnuncio: soloMandoElAnuncio({ primerEntrante, ultimoEntrante, entrantesDespuesDelAnuncio, automaticos: [] }),
  };
}

/**
 * Las notas de voz que el reloj todavia no paso a texto (las mas nuevas primero). Se guarda el texto
 * en el mensaje, como lo hace el reloj, para no pagarlas dos veces. Si una no se puede, sigue sin ella.
 */
async function transcribirLosQueFaltan(mensajes: MensajeLeido[]) {
  const pendientes = mensajes
    .filter((m) => m.type === "AUDIO" && !m.transcripcion?.trim() && !m.transcritoEn && m.mediaUrl?.trim())
    .slice(-AUDIOS_AL_MOMENTO);
  for (const mensaje of pendientes) {
    const texto = await transcribirAudioAhora(mensaje.mediaUrl!).catch(() => null);
    if (!texto) continue;
    mensaje.transcripcion = texto;
    await prisma.message
      .updateMany({
        where: { id: mensaje.id, transcripcion: null, transcritoEn: null },
        data: { transcripcion: texto, transcritoEn: new Date() },
      })
      .catch(() => null);
  }
}

function idDelProducto(contexto: unknown) {
  const id = (contexto as ActiveProductContext | null | undefined)?.productId;
  return typeof id === "string" && id ? id : null;
}

/** Los mensajes como lineas de texto. Sin avisos del sistema ni notas internas. */
function aLineas(mensajes: MensajeLeido[]): Linea[] {
  return mensajes
    .filter((m) => m.type !== "SYSTEM" && !esNotaInternaDelAgente(m))
    .map((m) => {
      const contenido = m.content?.trim() || "";
      const texto =
        m.type === "AUDIO"
          ? m.transcripcion?.trim()
            ? `[nota de voz] ${m.transcripcion.trim()}`
            : "[nota de voz sin transcribir]"
          : m.type === "IMAGE"
            ? `[foto]${contenido ? ` ${contenido}` : ""}`
            : m.type === "VIDEO"
              ? `[video]${contenido ? ` ${contenido}` : ""}`
              : m.type === "DOCUMENT"
                ? `[documento]${contenido ? ` ${contenido}` : ""}`
                : contenido;
      return {
        de: m.direction === "INBOUND" ? ("cliente" as const) : ("negocio" as const),
        texto: texto.slice(0, 800),
        en: m.createdAt,
      };
    })
    .filter((linea) => linea.texto);
}

/** Los seguimientos que ya le llegaron a este chat (texto y fecha). */
async function seguimientosYaEnviados(conversationId: string) {
  const filas = await prisma.message.findMany({
    where: {
      conversationId,
      direction: "OUTBOUND",
      deletedAt: null,
      OR: ORIGENES_DE_SEGUIMIENTO.map((source) => ({ rawPayload: { path: ["source"], equals: source } })),
    },
    orderBy: { createdAt: "asc" },
    take: 100,
    select: { content: true, createdAt: true },
  });
  return {
    textos: filas.map((fila) => fila.content?.trim() || "").filter(Boolean),
    fechas: filas.map((fila) => fila.createdAt),
  };
}

const PESOS = new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 });

/** El producto del chat, SIN costo ni mayorista. null si no hay o esta inactivo. */
async function leerProducto(workspaceId: string, productoId: string | null) {
  if (!productoId) return null;
  const producto = await prisma.product
    .findFirst({
      where: { id: productoId, workspaceId },
      select: { name: true, price: true, description: true, activo: true },
    })
    .catch(() => null);
  if (!producto || !producto.activo) return null;
  const precio = Number(producto.price);
  return {
    nombre: producto.name,
    precio: precio > 0 ? PESOS.format(precio) : null,
    descripcion: producto.description?.trim().slice(0, 1_500) || null,
  };
}

/* ------------------------------------------------------------------------------------------------
   El redactor del AGENTE DE SEGUIMIENTOS (tarjeta T-1277)
------------------------------------------------------------------------------------------------ */

export type SeguimientoDelAgente =
  | {
      enviar: true;
      /** Con flujo puede ir vacío: se manda solo el flujo, sin pregunta. */
      texto: string;
      origen: "ia" | "proyecto" | "cierre";
      productoId: string | null;
      foto: boolean;
      /** El flujo (fotos y videos del CRM) que la IA eligió mandar; null = solo texto. */
      flujo: FlujoPosible | null;
    }
  | { enviar: false; motivo: string };

/**
 * Por qué no salió nada, en palabras que se entiendan en la pantalla del agente (14-dic-2026): si la IA no contestó
 * (sin saldo, caída) o qué reglas rompió el último texto que escribió.
 */
function motivoDelRechazo(
  propuestas: readonly string[],
  descartados: ReadonlyArray<{ texto: string; problemas: string[] }>,
  fallas: readonly string[] = [],
): string {
  if (propuestas.length === 0) {
    return fallas.length ? `la IA no contestó (${fallas[fallas.length - 1]}): no se manda nada` : "la IA no devolvió texto: no se manda nada";
  }
  const ultimo = descartados.filter((d) => propuestas.includes(d.texto)).at(-1) ?? descartados.at(-1);
  const problemas = (ultimo?.problemas ?? []).slice(0, 3).join("; ");
  return problemas
    ? `el revisor rechazó los ${propuestas.length} textos de la IA. El último: ${problemas}. No se manda nada`
    : "el revisor no aprobó ningún texto: no se manda nada";
}

/**
 * Lo mismo que `redactarSeguimientoQueEscucha`, pero para el agente de seguimientos: lee el chat completo,
 * usa las instrucciones de seguimientos y el revisor de siempre, SIN texto de respaldo. Solo sale un texto
 * que el revisor aprobó y que no se parece a ninguno ya enviado; si no hay ninguno, no sale nada (nunca el
 * texto fijo ni la pregunta genérica del producto). No tiene el tope por minuto: el agente pone el suyo.
 */
export async function redactarSeguimientoDelAgente(input: {
  workspaceId: string;
  conversationId: string;
  /** La etapa del chat (1, 2 o 3): la guía de lo que se escribe. */
  etapa: Etapa;
  /** El chat tiene un producto activo con foto: la IA puede decidir mandarla con su precio. */
  puedeMandarFoto: boolean;
  /** Los flujos conectados a la etapa que todavía no se le mandaron a este chat (#45). Sin lista = solo texto, como antes. */
  flujosPosibles?: readonly FlujoPosible[];
  /** Una orden del dueño ("pídeles la ciudad"): el mensaje cumple la orden y solo vale un texto escrito por la IA. */
  orden?: string | null;
  /**
   * El papel del paso de la escalera con la guía de su variante A o B (prueba A/B, 22-dic-2026). La guía la escribió el
   * dueño: cuenta como el texto agendado, así que si habla del pago (50 %) o de la contraentrega, ese tema puede salir.
   */
  guiaDelPaso?: { paso: string; texto: string } | null;
}): Promise<SeguimientoDelAgente> {
  try {
    if (!(await proveedorDeIA(input.workspaceId))) return { enviar: false, motivo: "sin clave de IA: no se manda nada" };
    const chat = await leerConversacion(input.workspaceId, input.conversationId);
    if (!chat) return { enviar: false, motivo: "conversación no encontrada" };

    const [producto, libro, yaEnviados, instrucciones, instruccionesDelAgente, lecciones] = await Promise.all([
      leerProducto(input.workspaceId, chat.productoId),
      leerLibro(input.workspaceId).catch(() => null),
      seguimientosYaEnviados(input.conversationId),
      leerInstruccionesParaRedactar(input.workspaceId),
      // Lo que Alexander le escribió al agente: se lee antes de CADA mensaje.
      leerInstruccionesDelAgente(input.workspaceId),
      // Lo que aprendió la revisión semanal (#44); sin lecciones el pedido queda igual que antes.
      leerLeccionesDelAgente(input.workspaceId),
    ]);
    // Después de leer la conversación: las notas de voz ya quedaron pasadas a texto.
    const hechos = await leerHechosDelChat(input.workspaceId, chat.contactId);
    // Sin fotos vistas, el flujo que se puede mandar es el de las fotos (no colores ni medios de pago).
    const flujosQueSirven = (input.flujosPosibles ?? []).filter((flujo) => hechos.yaVioFotos || !esFlujoSinFotosDelProducto(flujo.nombre));
    const comoHablamos = quitarTemaDeEnvioYPago(libro?.comoHablamos).trim();
    const descripcion = quitarTemaDeEnvioYPago(producto?.descripcion).trim();
    const datosDelLibro =
      [
        comoHablamos,
        producto ? `Producto: ${producto.nombre}${producto.precio ? `, precio ${producto.precio}` : ""}` : "",
        descripcion ? `Descripción: ${descripcion}` : "",
      ]
        .filter(Boolean)
        .join("\n") || null;

    const paso = pasoDelSilencio(yaEnviados.fechas, chat.ultimoDelCliente);
    // La IA no sabe la hora: el saludo que toca va en el pedido y el revisor lo exige (22-dic-2026).
    const saludo = saludoDeLaHora(new Date());
    const pedido = armarPedidoDelAgente({
      saludo,
      lineas: chat.lineas,
      producto: producto?.nombre ?? null,
      paso,
      yaEnviados: yaEnviados.textos,
      datosDelLibro,
      soloMandoElAnuncio: chat.soloMandoElAnuncio,
      personalizadas: instruccionesParaElPedido(instrucciones, chat.productoId, paso),
      etapa: input.etapa,
      instruccionesDelAgente,
      lecciones,
      puedeMandarFoto: input.puedeMandarFoto,
      flujos: flujosQueSirven,
      hechos: bloqueDeLosHechos(hechos),
      ...(input.orden ? { orden: input.orden } : {}),
      guiaDelPaso: input.orden ? null : (input.guiaDelPaso ?? null),
    });
    const guiaAgendada = input.orden ? "" : (input.guiaDelPaso?.texto ?? "");
    const mandanLasDelDueno = Boolean(instruccionesDelAgente?.trim());
    const revision: RevisionDelSeguimiento = {
      conversacion: chat.lineas,
      yaEnviados: yaEnviados.textos,
      textoDelLibro: [datosDelLibro ?? "", producto?.nombre ?? ""].join("\n"),
      producto: producto?.nombre ?? null,
      // Sin texto agendado ninguna promesa de envío, llegada, pago o contraentrega es válida; la guía del paso cuenta como agendado.
      textoAgendado: guiaAgendada,
      saludoQueToca: saludo,
      mandanLasDelDueno,
    };
    // Los precios que el dueño escribió en sus instrucciones no son inventados.
    if (mandanLasDelDueno) revision.textoDelLibro += "\n" + instruccionesDelAgente;
    const fotos: boolean[] = [];
    const fallas: string[] = [];
    const flujos = flujosQueSirven.length
      ? { posibles: flujosQueSirven, elegidos: [] as Array<FlujoPosible | null>, soloFlujo: null as FlujoPosible | null }
      : undefined;
    const candado = {
      revisar: (texto: string, llevaFotos: boolean) => problemasDeFotosYCiudad(texto, hechos, { llevaFotos, esOrden: Boolean(input.orden) }),
      frenados: [] as Array<{ texto: string; problemas: string[] }>,
    };
    const noAplica = input.orden ? { motivo: null as string | null } : undefined;
    // Sin fotos vistas lo único que puede salir es ofrecerlas, y casi siempre ya se ofrecieron: sin este aviso la IA repetía la
    // misma frase, se descartaba al final y el chat se quedaba callado (1-ene-2027).
    const yaDicho = (texto: string) => yaEnviados.textos.find((enviado) => parecido(enviado, texto) >= PARECIDO_MAXIMO) ?? null;
    const propuestas = await pedirPropuestas(input.workspaceId, pedido, revision, fotos, fallas, flujos, noAplica, candado, yaDicho);
    if (noAplica?.motivo) return { enviar: false, motivo: `no cumple la orden: ${noAplica.motivo}` };
    // El flujo solo, sin pregunta: no hay texto que pasar por el revisor (los candados del texto siguen para el texto).
    if (flujos?.soloFlujo) {
      return { enviar: true, texto: "", origen: "ia", productoId: chat.productoId, foto: false, flujo: flujos.soloFlujo };
    }
    // Lo que frenó el candado no compite: ni aunque lo haya aprobado el resto del revisor.
    const sinFrenar = propuestas.filter((texto) => !candado.frenados.some((frenado) => frenado.texto === texto));
    // Las que repiten uno ya enviado solo quedan si no hay otra: abajo se frenan con su motivo.
    const distintas = sinFrenar.filter((texto) => !yaDicho(texto));
    const quedan = distintas.length > 0 ? distintas : sinFrenar;
    const elegido = elegirTexto({ propuestas: quedan, textoFijo: null, producto: producto?.nombre ?? null, ...revision });
    if (!elegido.enviar) return { enviar: false, motivo: motivoDelRechazo(propuestas, [...elegido.descartados, ...candado.frenados], fallas) };
    // Con una orden no sirven los textos de respaldo: no dicen lo que pidió el dueño.
    if (input.orden && elegido.origen !== "ia") return { enviar: false, motivo: motivoDelRechazo(propuestas, elegido.descartados, fallas) };
    if (elegido.origen !== "ia" && elegido.origen !== "proyecto" && elegido.origen !== "cierre") {
      return { enviar: false, motivo: "solo había un texto genérico: no se manda nada" };
    }
    if (yaDicho(elegido.texto)) return { enviar: false, motivo: "el texto se parece a uno ya enviado: no se manda nada" };
    if ((mandanLasDelDueno ? revisarPuertaDelAgente : revisarAntesDeEnviar)(elegido.texto, guiaAgendada).length > 0) return { enviar: false, motivo: "la puerta de envío rechazó el texto: no se manda nada" };
    const indice = propuestas.indexOf(elegido.texto);
    const foto = input.puedeMandarFoto && fotos[indice] === true;
    // El texto que de verdad sale (también el de respaldo), con su foto o su flujo.
    const delCandado = candado.revisar(elegido.texto, foto || Boolean(flujos?.elegidos[indice]));
    if (delCandado.length > 0) return { enviar: false, motivo: `el revisor lo frenó: ${delCandado[0]}. No se manda nada` };
    return { enviar: true, texto: elegido.texto, origen: elegido.origen, productoId: chat.productoId, foto, flujo: flujos?.elegidos[indice] ?? null };
  } catch (error) {
    console.warn("[agente-de-seguimiento] falló el redactor; no se manda nada", {
      conversationId: input.conversationId,
      error: error instanceof Error ? error.message : String(error),
    });
    return { enviar: false, motivo: "falló el redactor: no se manda nada" };
  }
}

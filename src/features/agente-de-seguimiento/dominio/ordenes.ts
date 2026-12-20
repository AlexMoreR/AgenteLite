/**
 * AGENTE DE SEGUIMIENTOS: las ÓRDENES del dueño (pedido de Alexander, 18-dic-2026). Código puro, sin base y sin Next: lo
 * prueba `npm run test:agente-de-seguimiento`.
 *
 * Por MCP se le da una orden en palabras ("escríbele a los leads de hoy que recibieron las fotos del combo y no respondieron;
 * pídeles la ciudad"). De la orden salen los filtros (a quién) y la IA escribe el mensaje de cada chat. Primero es una vista
 * previa; al confirmarla, cada texto se programa en el sistema de seguimientos de siempre (Follow) con los candados del agente.
 */
import { normalizarNombre } from "./flujos";
import { ENVIOS_A_LA_VEZ, horaDeSalida, esNumeroDePrueba } from "./calendario";
import { HORARIO_DE_FABRICA, type HorarioDelAgente } from "./horario";

const MS_MINUTO = 60_000;
const MS_HORA = 3_600_000;
const MS_DIA = 86_400_000;

export const ORDEN_MAXIMA = 1_000;
/** A cuántos chats les escribe una orden como máximo (los leads más nuevos primero). */
export const CHATS_POR_ORDEN = 40;
/** Una vista previa vale 2 horas: después los chats ya cambiaron y hay que hacer otra. */
export const VIGENCIA_DE_LA_VISTA_PREVIA_MS = 2 * MS_HORA;
/** Si la asesora le escribió hace menos de esto, la está atendiendo: no se le escribe encima. */
export const MINUTOS_DE_LA_ASESORA = 60;

/* ------------------------------------------------------------------------------------------------
   A quién: los filtros
------------------------------------------------------------------------------------------------ */

export type EtapaDelCrm = "NUEVO" | "CALIFICADO" | "PROPUESTA" | "NEGOCIACION";
export const NOMBRE_DE_LA_ETAPA_DEL_CRM: Record<EtapaDelCrm, string> = { NUEVO: "Nuevo", CALIFICADO: "Frío", PROPUESTA: "Tibio", NEGOCIACION: "Caliente" };

export type FiltrosDeLaOrden = {
  /** Días (AAAA-MM-DD, Colombia) en que llegó el lead. */
  desde: string | null;
  hasta: string | null;
  etapa: EtapaDelCrm | null;
  asesora: string | null;
  producto: string | null;
  /** Solo las que recibieron fotos o videos y no respondieron después. */
  conFotos: boolean;
  /** Lista de chats (id, número del chat o teléfono); vacía = los que cumplan lo demás. */
  chats: string[];
};

export const SIN_FILTROS: FiltrosDeLaOrden = { desde: null, hasta: null, etapa: null, asesora: null, producto: null, conFotos: false, chats: [] };

/** "tibio", "Tibios", "PROPUESTA" -> la etapa del CRM; null = no es una etapa a la que se le pueda escribir. */
export function etapaDelCrm(texto: unknown): EtapaDelCrm | null {
  if (typeof texto !== "string") return null;
  const limpio = normalizarNombre(texto).replace(/s$/, "");
  const nombres: Record<string, EtapaDelCrm> = {
    nuevo: "NUEVO", nueva: "NUEVO", frio: "CALIFICADO", fria: "CALIFICADO", calificado: "CALIFICADO", tibio: "PROPUESTA", tibia: "PROPUESTA",
    propuesta: "PROPUESTA", caliente: "NEGOCIACION", negociacion: "NEGOCIACION",
  };
  return nombres[limpio] ?? null;
}

/** "hoy", "ayer" o AAAA-MM-DD (real) -> AAAA-MM-DD; null = no se entiende. `hoy` ya viene en hora de Colombia. */
export function fechaDeLaOrden(texto: unknown, hoy: string): string | null {
  if (typeof texto !== "string") return null;
  const limpio = normalizarNombre(texto);
  if (limpio === "hoy") return hoy;
  const base = Date.parse(`${hoy}T00:00:00Z`);
  if (limpio === "ayer") return new Date(base - MS_DIA).toISOString().slice(0, 10);
  const valor = texto.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(valor)) return null;
  const ms = Date.parse(`${valor}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === valor ? valor : null;
}

/** El comienzo (o, con `fin`, el final) de un día de Colombia, en UTC. */
export function instanteDelDia(fecha: string, fin = false): Date {
  return new Date(Date.parse(`${fecha}T00:00:00-05:00`) + (fin ? MS_DIA : 0));
}

const texto = (valor: unknown): string | null => (typeof valor === "string" && valor.trim() && normalizarNombre(valor) !== "null" ? valor.trim().slice(0, 120) : null);

/** El pedido a la IA: sacar los filtros de la orden, nada más. */
export function pedidoDeLosFiltros(orden: string, hoy: string): { sistema: string; usuario: string } {
  const diaDeLaSemana = new Date(`${hoy}T12:00:00Z`).toLocaleDateString("es-CO", { weekday: "long", timeZone: "UTC" });
  return {
    sistema: [
      "El dueño de una tienda de muebles para estética le da una orden a su agente de seguimientos de WhatsApp. Saca de la orden A QUÉ clientas escribirles. No escribas el mensaje.",
      "Responde solo un JSON con estas claves; usa null si la orden no lo dice (no adivines):",
      '- "desde" y "hasta": los días en que LLEGÓ el lead, AAAA-MM-DD. "los leads de hoy" = hoy en las dos. "escríbeles hoy" NO es un filtro de fecha.',
      '- "etapa": Nuevo, Frío, Tibio o Caliente.',
      '- "asesora": el nombre de la asesora, solo si pide las clientas de una asesora.',
      '- "producto": el producto, en pocas palabras ("combo", "silla").',
      '- "con_fotos": true solo si pide a las que recibieron fotos o videos.',
    ].join("\n"),
    usuario: `Hoy es ${diaDeLaSemana} ${hoy}.\nORDEN: ${orden}`,
  };
}

/** Lee el JSON de la IA sin creerle nada raro; null = no sirve. */
export function leerFiltrosDeLaIA(crudo: string | null | undefined, hoy: string): FiltrosDeLaOrden | null {
  try {
    const dato = JSON.parse(crudo ?? "") as Record<string, unknown> | null;
    if (!dato || typeof dato !== "object" || Array.isArray(dato)) return null;
    const desde = fechaDeLaOrden(dato.desde, hoy);
    const hasta = fechaDeLaOrden(dato.hasta, hoy);
    return {
      ...SIN_FILTROS,
      desde: desde ?? hasta,
      hasta: hasta ?? null,
      etapa: etapaDelCrm(dato.etapa),
      asesora: texto(dato.asesora),
      producto: texto(dato.producto),
      conFotos: dato.con_fotos === true,
    };
  } catch {
    return null;
  }
}

/** Si la IA no contesta: lo básico, por palabras. */
export function filtrosPorPalabras(orden: string, hoy: string): FiltrosDeLaOrden {
  const limpio = normalizarNombre(orden);
  const dia = /\b(de|del|llegaron|entraron) (hoy|ayer)\b/.exec(limpio)?.[2];
  const fecha = dia ? fechaDeLaOrden(dia, hoy) : null;
  return { ...SIN_FILTROS, desde: fecha, hasta: fecha, conFotos: /\b(fotos?|videos?)\b/.test(limpio), producto: /\bcombos?\b/.test(limpio) ? "combo" : null };
}

/** Lo que se pasó como filtro manda sobre lo que se entendió de la orden. Con lista de chats, solo esa lista. */
export function juntarFiltros(entendidos: FiltrosDeLaOrden, pedidos: Partial<FiltrosDeLaOrden>): FiltrosDeLaOrden {
  if (pedidos.chats?.length) return { ...SIN_FILTROS, chats: pedidos.chats };
  const conFecha = Boolean(pedidos.desde || pedidos.hasta);
  return {
    ...entendidos,
    desde: conFecha ? (pedidos.desde ?? pedidos.hasta ?? null) : entendidos.desde,
    hasta: conFecha ? (pedidos.hasta ?? pedidos.desde ?? null) : entendidos.hasta,
    etapa: pedidos.etapa ?? entendidos.etapa,
    asesora: pedidos.asesora ?? entendidos.asesora,
    producto: pedidos.producto ?? entendidos.producto,
    chats: [],
  };
}

/** Para leerle a la persona lo que se entendió. */
export function textoDeLosFiltros(f: FiltrosDeLaOrden): string {
  if (f.chats.length) return `Solo ${f.chats.length === 1 ? "el chat pedido" : `los ${f.chats.length} chats pedidos`}`;
  const partes = [
    f.desde && f.hasta ? (f.desde === f.hasta ? `Leads que llegaron el ${f.desde}` : `Leads que llegaron del ${f.desde} al ${f.hasta}`) : f.desde ? `Leads que llegaron desde el ${f.desde}` : "Leads de cualquier día reciente",
    f.etapa ? `en ${NOMBRE_DE_LA_ETAPA_DEL_CRM[f.etapa]}` : null,
    f.asesora ? `de ${f.asesora}` : null,
    f.producto ? `interesados en ${f.producto}` : null,
    f.conFotos ? "que recibieron fotos y no respondieron después" : "que no han respondido",
  ];
  return partes.filter(Boolean).join(", ");
}

const VACIAS = new Set(["de", "del", "la", "el", "los", "las", "para", "con", "en", "y", "un", "una"]);
const raices = (valor: string) => normalizarNombre(valor).split(" ").filter((p) => p && !VACIAS.has(p)).map((p) => p.replace(/s$/, ""));

/** ¿El producto del chat es el pedido? null = no se sabe de qué producto es el chat (lo mira la IA al escribir). */
export function esElProducto(pedido: string, delChat: ReadonlyArray<string | null | undefined>): boolean | null {
  const tiene = new Set(delChat.filter((p): p is string => Boolean(p?.trim())).flatMap((p) => raices(p.replace(/[-_]/g, " "))));
  if (tiene.size === 0) return null;
  return raices(pedido).every((raiz) => tiene.has(raiz));
}

/** ¿El nombre de la asesora contiene lo pedido? ("laura" vale para "Laura Gómez"). */
export function esLaAsesora(pedida: string, nombre: string | null | undefined): boolean {
  const suyos = normalizarNombre(nombre ?? "").split(" ");
  return normalizarNombre(pedida).split(" ").every((parte) => parte !== "" && suyos.includes(parte));
}

/* ------------------------------------------------------------------------------------------------
   Los candados
------------------------------------------------------------------------------------------------ */

export type ChatParaLaOrden = {
  ultimoDeLaClienta: Date | null;
  /** Quién habló de último. */
  ultimaDireccion: string | null;
  ultimaAsesora: Date | null;
  etapa: string | null;
  ventaPagada: boolean;
  /** Acción del embudo: no_insistir, descartar... */
  accion: string | null;
  seguimientosApagados: boolean;
  /** Ya salió hoy un mensaje del agente (o está saliendo). */
  yaRecibioHoy: boolean;
  tieneOtraOrden: boolean;
  lineaDeVentasConectada: boolean;
  conTelefono: boolean;
};

/** Por qué NO se le escribe a este chat, en palabras; null = se puede. Se mira en la vista previa y otra vez al enviar. */
export function candadoDeLaOrden(chat: ChatParaLaOrden, ahora: Date): string | null {
  if (!chat.conTelefono) return "no tiene teléfono";
  if (!chat.lineaDeVentasConectada) return "no es una línea de ventas conectada";
  if (chat.etapa === "GANADO" || chat.ventaPagada) return "ya compró";
  if (chat.etapa === "PERDIDO" || chat.accion === "no_insistir" || chat.accion === "descartar") return "dijo que no o está descartada";
  if (chat.seguimientosApagados) return "los seguimientos están apagados en ese chat";
  if (!chat.ultimoDeLaClienta) return "la clienta nunca ha escrito";
  if (chat.ultimaDireccion === "INBOUND") return "la clienta escribió y está esperando respuesta";
  if (chat.yaRecibioHoy) return "ya recibió un mensaje del agente hoy";
  if (chat.tieneOtraOrden) return "ya tiene otra orden programada";
  if (chat.ultimaAsesora && ahora.getTime() - chat.ultimaAsesora.getTime() < MINUTOS_DE_LA_ASESORA * MS_MINUTO) return "la asesora le escribió hace menos de 1 hora";
  return null;
}

const FRENOS: Record<string, string> = {
  cliente_confirmo: "ya confirmó la compra",
  interruptor: "los seguimientos están apagados en ese chat",
  dos_sin_respuesta: "hoy ya recibió 2 mensajes automáticos sin responder",
  no_leido: "no ha leído el último mensaje",
  tope_total: "ya llegó al tope de mensajes automáticos sin responder",
};

/** El código de un freno del anti-bloqueo, en palabras. */
export function textoDelFreno(codigo: string): string {
  return FRENOS[codigo] ?? (codigo.startsWith("tope") ? FRENOS.tope_total : `freno anti-bloqueo: ${codigo.replace(/_/g, " ")}`);
}

/**
 * A qué hora sale el mensaje número `indice` (desde 0): ya mismo, de a 5 por minuto para no mandar todo de golpe. Fuera del
 * horario del agente (dominio/horario.ts) pasa a la próxima apertura; los números de prueba salen a cualquier hora.
 */
export function horaDelMensaje(ahora: Date, indice: number, telefono: string | null, horario: HorarioDelAgente = HORARIO_DE_FABRICA): Date {
  const escalon = Math.floor(indice / ENVIOS_A_LA_VEZ) * MS_MINUTO;
  if (esNumeroDePrueba(telefono)) return new Date(ahora.getTime() + escalon);
  const primera = horaDeSalida(ahora, horario).getTime();
  return horaDeSalida(new Date(primera + escalon), horario);
}

/* ------------------------------------------------------------------------------------------------
   Qué se escribe
------------------------------------------------------------------------------------------------ */

export const MARCA_NO_APLICA = "[NO APLICA]";

/** Lo que la IA lee encima de las reglas fijas cuando el mensaje sale por una orden. */
export function bloqueDeLaOrden(orden: string): string {
  return [
    "ORDEN DEL DUEÑO PARA ESTE MENSAJE (cúmplela; manda sobre tu estilo y sobre el tema del mensaje, nunca sobre las reglas fijas de precios, envío y pago):",
    `«${orden.trim()}»`,
    "Escribe el mensaje para ESTA clienta, según lo que ya habló, y haz justo lo que pide la orden.",
    `Si esta clienta NO es de las que pide la orden (por ejemplo, pide las que recibieron fotos del combo y a ella no se las mandaron) o ya respondió lo que se le iba a preguntar, contesta solo ${MARCA_NO_APLICA} y el porqué en menos de 12 palabras.`,
  ].join("\n");
}

/** El porqué si la IA dijo que el chat no cumple la orden; null = es un mensaje normal. */
export function separarNoAplica(respuesta: string): string | null {
  const limpio = respuesta.trim();
  if (!/^\[?no aplica\]?/i.test(limpio)) return null;
  return limpio.replace(/^\[?no aplica\]?[\s:.,;-]*/i, "").trim().slice(0, 160) || "no es de las que pide";
}

/* ------------------------------------------------------------------------------------------------
   El resultado
------------------------------------------------------------------------------------------------ */

export type EstadoDelMensaje = "PROGRAMADO" | "ENVIADO" | "CANCELADO";
export const NOMBRE_DEL_ESTADO: Record<EstadoDelMensaje, string> = { PROGRAMADO: "Programado", ENVIADO: "Enviado", CANCELADO: "Cancelado" };

/** El estado sale del Follow (el sistema de seguimientos). Sin Follow (borrado) cuenta como cancelado. */
export function estadoDelMensaje(follow: { status: string } | null | undefined): EstadoDelMensaje {
  if (follow?.status === "PENDING") return "PROGRAMADO";
  return follow?.status === "EXECUTED" ? "ENVIADO" : "CANCELADO";
}

export type NumerosDeLaOrden = { programados: number; enviados: number; cancelados: number; respondieron: number; calientes: number };

export function numerosDeLaOrden(mensajes: ReadonlyArray<{ estado: EstadoDelMensaje; respondio: boolean; caliente: boolean }>): NumerosDeLaOrden {
  const n: NumerosDeLaOrden = { programados: 0, enviados: 0, cancelados: 0, respondieron: 0, calientes: 0 };
  for (const m of mensajes) {
    if (m.estado === "PROGRAMADO") n.programados += 1;
    else if (m.estado === "CANCELADO") n.cancelados += 1;
    else {
      n.enviados += 1;
      if (m.respondio) n.respondieron += 1;
      if (m.caliente) n.calientes += 1;
    }
  }
  return n;
}

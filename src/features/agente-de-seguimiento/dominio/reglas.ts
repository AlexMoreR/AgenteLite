/**
 * AGENTE DE SEGUIMIENTO: las reglas, en código puro (sin base, sin Next). Parte 1: solo decide a quién
 * se le escribiría y cuándo; no manda nada.
 *
 * Se distingue del bot V3 a propósito: el V3 nunca le escribe a un chat pausado; este agente SÍ, porque la
 * IA queda pausada en casi todos los chats con asesora y ahí es donde se pierden las ventas (tarjeta T-1255).
 */
import { interpretarInterruptor } from "@/features/agentes-de-area/dominio/reglas";
import { CLAVE_COMBO } from "@/features/embudo/dominio/combo";

export { interpretarInterruptor };

export const TOQUES = [1, 3, 7] as const;
export type Toque = (typeof TOQUES)[number];

/** Pasado este día de silencio ya no se escribe: no se le escribe de golpe a chats viejos. */
export const DIAS_MAXIMOS_DE_SILENCIO = 10;

const MS_DIA = 86_400_000;
const MS_HORA = 3_600_000;

/** Interruptor: AppSetting `agente-area:seguimiento:<workspaceId>`. Sin fila = apagado. */
export const claveInterruptor = (workspaceId: string) => `agente-area:seguimiento:${workspaceId}`;

export type EstadoDelToque = "PROPUESTO" | "ENVIADO" | "BLOQUEADO" | "FALLIDO";

/** Días completos de silencio del cliente (0 si el dato es futuro o inválido). */
export function diasDeSilencio(ultimoMensajeDelCliente: Date, ahora: Date): number {
  const ms = ahora.getTime() - ultimoMensajeDelCliente.getTime();
  return Number.isFinite(ms) && ms > 0 ? Math.floor(ms / MS_DIA) : 0;
}

/**
 * ¿Qué toque toca hoy? 1, 3, 7 o null. Con atraso sale SOLO el más avanzado que ya venció (nunca una
 * ráfaga), y si ya salió uno más avanzado no se vuelve atrás. Pasado el día 10 no toca ninguno.
 */
export function toqueQueToca(
  ultimoMensajeDelCliente: Date | null,
  ahora: Date,
  toquesYaEnviados: readonly number[] = [],
): Toque | null {
  if (!ultimoMensajeDelCliente) return null;
  const dias = diasDeSilencio(ultimoMensajeDelCliente, ahora);
  if (dias > DIAS_MAXIMOS_DE_SILENCIO) return null;
  const masAvanzadoEnviado = toquesYaEnviados.reduce((mayor, t) => Math.max(mayor, t), 0);
  let elegido: Toque | null = null;
  for (const toque of TOQUES) {
    if (dias >= toque && toque > masAvanzadoEnviado && !toquesYaEnviados.includes(toque)) elegido = toque;
  }
  return elegido;
}

export type MotivoDeBloqueo = "asesora_24h" | "compro" | "dijo_que_no" | "ya_respondio" | "otro_producto" | "apagado_en_el_chat";

export const TEXTO_DEL_MOTIVO: Record<MotivoDeBloqueo, string> = {
  asesora_24h: "la asesora le escribió hace menos de 24 horas",
  compro: "el cliente ya compró",
  dijo_que_no: "el cliente dijo que no o se descartó",
  ya_respondio: "el cliente respondió después del último toque: sigue la asesora",
  otro_producto: "el producto no es el combo camillas",
  apagado_en_el_chat: "la asesora apagó los seguimientos en este chat",
};

/** Lo que se sabe de un chat para decidir si se le escribe. */
export type FotoDelChat = {
  /** Último mensaje del cliente (INBOUND). */
  ultimoMensajeDelClienteEn: Date | null;
  /** Último mensaje de una persona del equipo (no del bot). */
  ultimoMensajeDeAsesoraEn: Date | null;
  /** Cuándo salió el último toque ENVIADO de este agente a este chat (de cualquier silencio). */
  ultimoToqueEnviadoEn: Date | null;
  /** Etapa del CRM: NUEVO, CALIFICADO, PROPUESTA, NEGOCIACION, GANADO o PERDIDO. */
  etapa: string | null;
  /** Hay una venta pagada del contacto. */
  ventaPagada: boolean;
  /** Acción del embudo: no_insistir, descartar... */
  accion: string | null;
  /** Producto de interés (combo-camilla...). */
  producto: string | null;
  /** FRIO, TIBIO o CALIENTE. */
  temperatura: string | null;
  /** Desde cuándo es lead (entrada al embudo). */
  leadDesde: Date | null;
  /** Informativos: NO frenan. */
  iaPausada?: boolean;
  asesoraAsignada?: boolean;
  /** La asesora apagó los seguimientos automáticos de este chat (`Conversation.seguimientosApagados`). */
  seguimientosApagados?: boolean;
};

export type OpcionesDeEscritura = {
  /** Producto al que se le escribe en el arranque. null = a cualquiera. */
  soloProducto: string | null;
  /**
   * false = el silencio cuenta desde el último mensaje, de la clienta o de la asesora, y no se espera 24 h a la asesora
   * (Alexander, 22-dic-2026: los de 15 min y 1 h no salían en casi ningún chat asignado). Sin el dato, se espera (como antes).
   */
  esperarALaAsesora?: boolean;
};

export const OPCIONES_DE_ARRANQUE: OpcionesDeEscritura = { soloProducto: CLAVE_COMBO };

export type Permiso = { puede: true } | { puede: false; motivo: MotivoDeBloqueo };

const ACCIONES_QUE_DICEN_NO = ["no_insistir", "descartar"];

export function puedeEscribir(
  foto: FotoDelChat,
  ahora: Date = new Date(),
  opciones: OpcionesDeEscritura = OPCIONES_DE_ARRANQUE,
): Permiso {
  if (foto.seguimientosApagados) return { puede: false, motivo: "apagado_en_el_chat" };
  if (foto.etapa === "GANADO" || foto.ventaPagada) return { puede: false, motivo: "compro" };
  if (foto.etapa === "PERDIDO" || (foto.accion !== null && ACCIONES_QUE_DICEN_NO.includes(foto.accion))) {
    return { puede: false, motivo: "dijo_que_no" };
  }
  const esperarALaAsesora = opciones.esperarALaAsesora !== false;
  // Si después de su respuesta le escribió la asesora y ella se volvió a callar, es un silencio nuevo (sin esperar a la asesora).
  const laAsesoraLeContesto =
    !esperarALaAsesora &&
    foto.ultimoMensajeDeAsesoraEn !== null &&
    foto.ultimoMensajeDelClienteEn !== null &&
    foto.ultimoMensajeDeAsesoraEn.getTime() > foto.ultimoMensajeDelClienteEn.getTime();
  if (
    foto.ultimoToqueEnviadoEn &&
    foto.ultimoMensajeDelClienteEn &&
    foto.ultimoMensajeDelClienteEn.getTime() > foto.ultimoToqueEnviadoEn.getTime() &&
    !laAsesoraLeContesto
  ) {
    return { puede: false, motivo: "ya_respondio" };
  }
  if (esperarALaAsesora && foto.ultimoMensajeDeAsesoraEn && ahora.getTime() - foto.ultimoMensajeDeAsesoraEn.getTime() < 24 * MS_HORA) {
    return { puede: false, motivo: "asesora_24h" };
  }
  if (opciones.soloProducto && foto.producto !== opciones.soloProducto) return { puede: false, motivo: "otro_producto" };
  // iaPausada y asesoraAsignada NO frenan, a propósito (lo pide la tarjeta).
  return { puede: true };
}

/**
 * Desde cuándo corre el silencio: el último mensaje de la clienta o, si después le escribió la asesora, el de la asesora
 * (Alexander, 22-dic-2026: "desde el último mensaje"). Con `esperarALaAsesora` (lo de antes), siempre el de la clienta.
 */
export function inicioDelSilencio(
  ultimoCliente: Date,
  ultimaAsesora: Date | null,
  opciones: Pick<OpcionesDeEscritura, "esperarALaAsesora"> = {},
): Date {
  if (opciones.esperarALaAsesora !== false || !ultimaAsesora) return ultimoCliente;
  return ultimaAsesora.getTime() > ultimoCliente.getTime() ? ultimaAsesora : ultimoCliente;
}

/** Chat en CALIENTE, con 24 h o más como lead y sin cierre (ni GANADO ni venta pagada). */
export function chatCalienteSinCierre(foto: FotoDelChat, ahora: Date = new Date()): boolean {
  if (foto.temperatura !== "CALIENTE") return false;
  if (foto.etapa === "GANADO" || foto.ventaPagada) return false;
  if (!foto.leadDesde) return false;
  return ahora.getTime() - foto.leadDesde.getTime() >= 24 * MS_HORA;
}

export type FilaParaResumen = {
  toque: number;
  estado: string;
  asesoraNombre?: string | null;
  respondioEn?: Date | string | null;
  compro?: boolean | null;
};

export type Conteo = { enviados: number; respondidos: number; ventas: number };
export type ResumenDelSeguimiento = {
  total: Conteo;
  porToque: Record<Toque, Conteo>;
  porAsesora: Array<{ asesora: string } & Conteo>;
};

export const SIN_ASESORA = "Sin asesora";

const vacio = (): Conteo => ({ enviados: 0, respondidos: 0, ventas: 0 });

/** Cuenta enviados, respondidos y ventas, por toque y por asesora. Solo cuentan los ENVIADOS. */
export function armarResumen(filas: readonly FilaParaResumen[]): ResumenDelSeguimiento {
  const total = vacio();
  const porToque: Record<Toque, Conteo> = { 1: vacio(), 3: vacio(), 7: vacio() };
  const porAsesora = new Map<string, Conteo>();
  for (const fila of filas) {
    if (fila.estado !== "ENVIADO") continue;
    const toque = fila.toque as Toque;
    if (!TOQUES.includes(toque)) continue;
    const nombre = fila.asesoraNombre?.trim() || SIN_ASESORA;
    const conteoAsesora = porAsesora.get(nombre) ?? vacio();
    porAsesora.set(nombre, conteoAsesora);
    for (const conteo of [total, porToque[toque], conteoAsesora]) {
      conteo.enviados += 1;
      if (fila.respondioEn) conteo.respondidos += 1;
      if (fila.compro) conteo.ventas += 1;
    }
  }
  return {
    total,
    porToque,
    porAsesora: [...porAsesora.entries()]
      .map(([asesora, conteo]) => ({ asesora, ...conteo }))
      .sort((a, b) => b.enviados - a.enviados || a.asesora.localeCompare(b.asesora)),
  };
}

/**
 * EVENTO DE CONVERSIÓN (reglas puras, sin base ni red): arma el evento "Purchase" que se le avisa a Meta
 * (API de Conversiones) cuando una venta arranca de verdad, y decide si esa venta se manda o no.
 *
 * REGLA DEL DUEÑO (8-dic-2026): se manda el VALOR TOTAL de la venta apenas entra el PRIMER ABONO; en contraentrega,
 * al DESPACHAR. No se espera a que esté pagada o entregada (como cuentan las metas): Meta necesita la señal rápido.
 *
 * Al evento viajan: el teléfono SOLO cifrado (SHA-256 del número con 57, nunca en claro), el ctwa_clid y la cuenta de
 * WhatsApp Business si el chat vino de un anuncio, y los datos de ese anuncio (ids y nombres de campaña, conjunto y
 * anuncio). Nunca nombre, ciudad ni el número en claro.
 *
 * Este archivo no importa Prisma a propósito: se prueba con `node scripts/check-conversiones-meta.mjs`.
 */

import { createHash } from "node:crypto";

export type ModoConversiones = "APAGADO" | "PRUEBA" | "ACTIVO";

/** Un evento ERROR con estos intentos o más ya no se reintenta: cuenta como ya enviado. */
export const MAX_INTENTOS = 3;
/** Meta no acepta eventos de más de 7 días. */
export const DIAS_MAXIMOS = 7;
export const MONEDA = "COP";
export const LLAVES_META_CAPI = ["META_CAPI_ACCESS_TOKEN", "META_CAPI_DATASET_ID", "META_CAPI_WABA_ID"] as const;

const MODOS: readonly ModoConversiones[] = ["APAGADO", "PRUEBA", "ACTIVO"];

/** Cualquier valor que no sea PRUEBA o ACTIVO (vacío, mal escrito, otro tipo) da APAGADO. */
export function leerModo(valor: unknown): ModoConversiones {
  if (typeof valor !== "string") return "APAGADO";
  const limpio = valor.trim().toUpperCase();
  return (MODOS as readonly string[]).includes(limpio) ? (limpio as ModoConversiones) : "APAGADO";
}

/** Los datos del anuncio que trajo al cliente (de OrigenDePauta). Todo opcional. */
export type DatosDeAnuncio = {
  ctwaClid?: string | null;
  anuncioId?: string | null;
  anuncioNombre?: string | null;
  conjuntoId?: string | null;
  campanaId?: string | null;
  campanaNombre?: string | null;
};

export type EventoPurchase = {
  event_name: "Purchase";
  event_time: number;
  action_source: "business_messaging" | "chat";
  messaging_channel?: "whatsapp";
  event_id: string;
  user_data: { ph?: string[]; whatsapp_business_account_id?: string; ctwa_clid?: string };
  custom_data: { currency: typeof MONEDA; value: number } & Record<string, string | number>;
};

/**
 * El teléfono cifrado como lo pide Meta: solo dígitos, con indicativo de país (Colombia 57 si son 10 dígitos que
 * empiezan en 3) y SHA-256 en minúsculas. null si no parece un teléfono.
 */
export function hashTelefono(telefono: string | null | undefined): string | null {
  let digitos = String(telefono ?? "").replace(/\D/g, "");
  if (digitos.length === 10 && digitos.startsWith("3")) digitos = `57${digitos}`;
  if (digitos.length < 11 || digitos.length > 15) return null;
  return createHash("sha256").update(digitos).digest("hex");
}

const limpio = (valor: string | null | undefined) => (typeof valor === "string" && valor.trim() ? valor.trim() : null);

/**
 * El evento Purchase de una venta. `event_id` es el código de la venta, para que Meta no lo cuente dos veces.
 * Con ctwa_clid sale como mensajería de WhatsApp (Meta lo une al anuncio); sin él, como "chat" con el teléfono cifrado.
 */
export function armarEventoPurchase(entrada: {
  idDeVenta: string;
  cuando: Date;
  valor: number;
  telefono?: string | null;
  anuncio?: DatosDeAnuncio | null;
  wabaId: string;
}): EventoPurchase {
  const ph = hashTelefono(entrada.telefono);
  const clid = limpio(entrada.anuncio?.ctwaClid);
  const user_data: EventoPurchase["user_data"] = {};
  if (ph) user_data.ph = [ph];
  if (clid) {
    user_data.whatsapp_business_account_id = entrada.wabaId;
    user_data.ctwa_clid = clid;
  }
  const custom_data: EventoPurchase["custom_data"] = { currency: MONEDA, value: entrada.valor };
  const a = entrada.anuncio;
  if (a) {
    const extra: Array<[string, string | null]> = [
      ["ad_id", limpio(a.anuncioId)],
      ["ad_name", limpio(a.anuncioNombre)],
      ["adset_id", limpio(a.conjuntoId)],
      ["campaign_id", limpio(a.campanaId)],
      ["campaign_name", limpio(a.campanaNombre)],
    ];
    for (const [nombre, valor] of extra) if (valor) custom_data[nombre] = valor;
  }
  return {
    event_name: "Purchase",
    event_time: Math.floor(entrada.cuando.getTime() / 1000),
    action_source: clid ? "business_messaging" : "chat",
    ...(clid ? { messaging_channel: "whatsapp" as const } : {}),
    event_id: entrada.idDeVenta,
    user_data,
    custom_data,
  };
}

export type CuerpoConversiones = { data: EventoPurchase[]; test_event_code?: string };

/** El cuerpo que se le manda a Meta. `test_event_code` solo va en PRUEBA (los eventos salen en "Probar eventos"). */
export function armarCuerpo(eventos: EventoPurchase[], modo: ModoConversiones, codigoPrueba?: string | null): CuerpoConversiones {
  const cuerpo: CuerpoConversiones = { data: eventos };
  if (modo === "PRUEBA" && codigoPrueba && codigoPrueba.trim()) cuerpo.test_event_code = codigoPrueba.trim();
  return cuerpo;
}

export type MotivoNoEnvio = "APAGADO" | "SIN_CONTACTO" | "SIN_MONTO" | "MUY_VIEJA" | "YA_ENVIADO";
export type DecisionEnvio = { mandar: true } | { mandar: false; motivo: MotivoNoEnvio };

/** El evento que ya se guardó para esta venta (en este modo), o null si nunca se intentó. */
export type EventoPrevio = { estado: string; intentos: number } | null | undefined;

/** Ya enviado: ENVIADO, o un ERROR que ya gastó sus MAX_INTENTOS. Un SIN_MONTO o un ERROR con menos intentos se vuelve a intentar. */
export function cuentaComoEnviado(previo: EventoPrevio): boolean {
  if (!previo) return false;
  if (previo.estado === "ENVIADO") return true;
  return previo.estado === "ERROR" && previo.intentos >= MAX_INTENTOS;
}

export function montoValido(monto: unknown): monto is number {
  return typeof monto === "number" && Number.isFinite(monto) && monto > 0;
}

export function decidirEnvio(entrada: {
  /** Cuándo entró el primer abono (o se despachó la contraentrega). */
  cuando: Date;
  /** Meta necesita algo con qué unir al cliente: el teléfono (cifrado) o el ctwa_clid. */
  tieneTelefono: boolean;
  ctwaClid: string | null | undefined;
  monto: unknown;
  modo: ModoConversiones;
  yaEnviado: EventoPrevio;
  ahora: Date;
}): DecisionEnvio {
  if (entrada.modo !== "PRUEBA" && entrada.modo !== "ACTIVO") return { mandar: false, motivo: "APAGADO" };
  if (cuentaComoEnviado(entrada.yaEnviado)) return { mandar: false, motivo: "YA_ENVIADO" };
  if (!entrada.tieneTelefono && !limpio(entrada.ctwaClid)) return { mandar: false, motivo: "SIN_CONTACTO" };
  if (!montoValido(entrada.monto)) return { mandar: false, motivo: "SIN_MONTO" };
  const edad = entrada.ahora.getTime() - entrada.cuando.getTime();
  // Una fecha inválida tampoco se manda.
  if (!Number.isFinite(edad) || edad > DIAS_MAXIMOS * 24 * 60 * 60 * 1000) return { mandar: false, motivo: "MUY_VIEJA" };
  return { mandar: true };
}

/* ------------------------------------------------------------------------------------------------
   QUÉ VENTAS SE AVISAN (lo que dice Gestión): primer abono, o despacho si es contraentrega
------------------------------------------------------------------------------------------------ */

export type MotivoDeCompra = "PRIMER_ABONO" | "DESPACHO_CONTRAENTREGA" | "GANADO_CRM";

export type CompraParaMeta = {
  /** Código de la venta en Gestión (o "CRM:<id>" si sale del respaldo). */
  codigo: string;
  /** Valor TOTAL de la venta, no solo lo cobrado. null = no se sabe. */
  total: number | null;
  telefono: string | null;
  cuando: Date;
  motivo: MotivoDeCompra;
  cotizacion: string | null;
  /** Solo en el respaldo: el código de esa venta en Gestión, si la pauta ya la conocía (para no avisarla dos veces). */
  codigoGestion?: string | null;
};

const objeto = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const texto = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : null);
const numero = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v.trim()) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
};
const fechaDe = (v: unknown): Date | null => {
  if (typeof v !== "string" && typeof v !== "number" && !(v instanceof Date)) return null;
  const f = new Date(v);
  return Number.isNaN(f.getTime()) ? null : f;
};

export function codigoDeFila(fila: Record<string, unknown>): string | null {
  return texto(fila.codigo) ?? texto(fila.codigo_venta) ?? texto(fila.numero) ?? texto(fila.id);
}

function codigoDeVentaEnAbono(fila: Record<string, unknown>): string | null {
  const directo = texto(fila.venta_codigo) ?? texto(fila.codigo_venta) ?? texto(fila.ventaCodigo) ?? texto(fila.venta_id);
  if (directo) return directo;
  if (typeof fila.venta === "string" || typeof fila.venta === "number") return texto(fila.venta);
  const venta = objeto(fila.venta);
  return venta ? (texto(venta.codigo) ?? texto(venta.id)) : null;
}

function telefonoDeFila(fila: Record<string, unknown>): string | null {
  const cliente = objeto(fila.cliente);
  return (
    texto(fila.telefono) ?? texto(fila.cliente_telefono) ?? texto(fila.celular) ?? texto(fila.whatsapp) ??
    (cliente ? (texto(cliente.telefono) ?? texto(cliente.celular) ?? texto(cliente.whatsapp)) : null)
  );
}

function cotizacionDeFila(fila: Record<string, unknown>): string | null {
  const directo = texto(fila.cotizacion_numero) ?? texto(fila.numero_cotizacion) ?? texto(fila.cotizacionNumero);
  if (directo) return directo;
  if (typeof fila.cotizacion === "string" || typeof fila.cotizacion === "number") return texto(fila.cotizacion);
  const c = objeto(fila.cotizacion);
  return c ? (texto(c.numero) ?? texto(c.codigo) ?? texto(c.id)) : null;
}

const estaCancelada = (fila: Record<string, unknown>) =>
  fila.cancelada === true || fila.anulada === true || /cancel|anulad/i.test(String(fila.estado ?? ""));

function esContraentrega(fila: Record<string, unknown>): boolean {
  if (fila.contraentrega === true || fila.es_contraentrega === true) return true;
  return /contra\s*entrega/i.test(
    [fila.forma_pago, fila.metodo_pago, fila.tipo_pago, fila.modalidad, fila.formaDePago].map((v) => String(v ?? "")).join(" "),
  );
}

/**
 * Cuándo se despachó la venta: el campo de fecha de despacho de Gestión o, si solo dice "despachada" en el estado, la
 * última vez que cambió la venta. Sin ninguna fecha NO se avisa (no se inventa "hoy": el primer día mandaría todo lo
 * despachado en 60 días con fecha de hoy).
 */
function despachoDe(fila: Record<string, unknown>): Date | null {
  const fecha = fechaDe(fila.despachada_en ?? fila.despachadaEn ?? fila.fecha_despacho ?? fila.despacho_en ?? fila.enviada_en);
  if (fecha) return fecha;
  const porEstado = /despach/i.test(String(fila.estado ?? "")) || fila.despachada === true;
  return porEstado ? fechaDe(fila.actualizadaEn ?? fila.actualizada_en ?? fila.updated_at ?? fila.actualizado_en) : null;
}

/**
 * De lo que lee Gestión (solo leer) saca las compras que se le avisan a Meta:
 * - PRIMER ABONO: un abono con `es_primer_abono` de una venta que no está cancelada ni es contraentrega.
 * - DESPACHO: una venta de contraentrega ya despachada (con la fecha del despacho).
 * El valor es el TOTAL de la venta. Una compra por código de venta.
 */
export function comprasDeGestion(abonos: Record<string, unknown>[], ventas: Record<string, unknown>[], ahora: Date): CompraParaMeta[] {
  const ventaPorCodigo = new Map<string, Record<string, unknown>>();
  for (const v of ventas) {
    const c = codigoDeFila(v);
    if (c) ventaPorCodigo.set(c, v);
  }
  const compras = new Map<string, CompraParaMeta>();
  const total = (v: Record<string, unknown> | undefined) => (v ? (numero(v.total) ?? numero(v.valorTotal) ?? numero(v.valor_total)) : null);

  for (const abono of abonos) {
    if (abono.es_primer_abono !== true || abono.venta_cancelada === true) continue;
    const codigo = codigoDeVentaEnAbono(abono);
    const cuando = fechaDe(abono.fecha ?? abono.fecha_abono ?? abono.creadoEn ?? abono.created_at);
    if (!codigo || !cuando) continue;
    const venta = ventaPorCodigo.get(codigo);
    if (venta && (estaCancelada(venta) || esContraentrega(venta))) continue;
    compras.set(codigo, {
      codigo,
      total: total(venta),
      telefono: venta ? telefonoDeFila(venta) : telefonoDeFila(abono),
      cuando: cuando.getTime() > ahora.getTime() ? ahora : cuando,
      motivo: "PRIMER_ABONO",
      cotizacion: venta ? cotizacionDeFila(venta) : null,
    });
  }
  for (const [codigo, venta] of ventaPorCodigo) {
    if (compras.has(codigo) || estaCancelada(venta) || !esContraentrega(venta)) continue;
    const cuando = despachoDe(venta);
    if (!cuando) continue;
    compras.set(codigo, {
      codigo,
      total: total(venta),
      telefono: telefonoDeFila(venta),
      cuando: cuando.getTime() > ahora.getTime() ? ahora : cuando,
      motivo: "DESPACHO_CONTRAENTREGA",
      cotizacion: cotizacionDeFila(venta),
    });
  }
  return [...compras.values()];
}

/** Las llaves de la API de Conversiones que faltan (o están vacías) en el entorno. Nunca devuelve sus valores. */
export function faltanLlaves(env: Record<string, string | undefined>): string[] {
  return LLAVES_META_CAPI.filter((llave) => !env[llave] || !String(env[llave]).trim());
}

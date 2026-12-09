import { AsyncLocalStorage } from "node:async_hooks";

import { leerClaveClaudeDelNegocio } from "@/lib/ia-clave";

/*
  LA IA DEL CRM (9-dic-2026, T-1244): una sola puerta para llamar al modelo.

  La cuenta de OpenAI se quedó sin créditos y era la única clave de IA. Ahora todo lo que usa IA pasa por acá:
    1. Claude Haiku, con la clave que el negocio pegó en Mi empresa → Negocio → Claude.
    2. Claude Haiku, con ANTHROPIC_API_KEY del servidor (respaldo).
    3. OpenAI (OPENAI_API_KEY), como hasta hoy, si no hay clave de Claude o si Claude falla en esa llamada.
  La transcripción de audio (Whisper) y la generación de imágenes no pasan por acá: Claude no las hace.

  Nunca se imprime ni se registra una clave. Los errores se registran con console.warn (proveedor y causa corta); nada se silencia.
*/

export const MODELO_CLAUDE = "claude-haiku-5-5";
const URL_CLAUDE = "https://api.anthropic.com/v1/messages";
const VERSION_ANTHROPIC = "2023-06-01";
const PLAZO_POR_DEFECTO_MS = 25_000;
const ESPERA_ANTES_DEL_REINTENTO_MS = 700;

export type Proveedor = "claude" | "openai";

export type MensajeIA = {
  rol: "user" | "assistant";
  texto: string;
  /** Imágenes como data URL (data:image/jpeg;base64,...). */
  imagenes?: string[];
};

export type PedidoIA = {
  workspaceId?: string | null;
  sistema: string;
  /** Un solo mensaje del usuario. Si hay `mensajes`, esto se agrega al final. */
  usuario?: string;
  mensajes?: MensajeIA[];
  imagenes?: string[];
  maxTokens?: number;
  /** Pide un objeto JSON: se le indica al modelo y la respuesta vuelve ya limpia (sin cercas de código ni texto alrededor). */
  json?: boolean;
  temperatura?: number;
  /** Qué modelo usar si se cae a OpenAI. */
  modeloOpenAI?: string;
  timeoutMs?: number;
  /** Quién llama, para el registro (p. ej. "etapa-por-lectura"). */
  origen?: string;
  /** No escribe líneas de registro propias: el que llama ya registra el error que esta puerta le devuelve (etapa por lectura). */
  silencioso?: boolean;
  /** Si contesta OpenAI, avisa cuántos tokens gastó (el coach los guarda en su informe). Claude no los reporta por acá. */
  alMedirUso?: (uso: { entrada: number; salida: number }) => void;
};

export class ErrorDeIA extends Error {
  constructor(
    mensaje: string,
    readonly proveedor: Proveedor,
    readonly estado: number | null,
    readonly reintentable: boolean,
  ) {
    super(mensaje);
    this.name = "ErrorDeIA";
  }
}

export type RespuestaIA = { texto: string; proveedor: Proveedor };

const dormir = (ms: number) => new Promise((resolver) => setTimeout(resolver, ms));

function claveDeOpenAI() {
  return process.env.OPENAI_API_KEY?.trim() || null;
}

const negocioActual = new AsyncLocalStorage<string>();

/** Todo lo que corra dentro de `fn` usa la clave de este negocio aunque la llamada no pase workspaceId (cadenas largas como los flujos por producto). */
export function conNegocioDeIA<T>(workspaceId: string, fn: () => T): T {
  return negocioActual.run(workspaceId, fn);
}

/** La clave de Claude que vale para este negocio: la que pegó el negocio y, si no, ANTHROPIC_API_KEY. */
export async function claveDeClaude(workspaceId?: string | null, silencioso = false): Promise<{ clave: string; origen: "negocio" | "servidor" } | null> {
  const negocio = workspaceId || negocioActual.getStore();
  if (negocio) {
    try {
      const guardada = await leerClaveClaudeDelNegocio(negocio);
      if (guardada) return { clave: guardada, origen: "negocio" };
    } catch (error) {
      if (!silencioso) console.warn("[ia] no se pudo leer la clave de Claude del negocio:", error instanceof Error ? error.message : String(error));
    }
  }
  const delServidor = process.env.ANTHROPIC_API_KEY?.trim();
  return delServidor ? { clave: delServidor, origen: "servidor" } : null;
}

/** Quién contesta hoy: Claude si hay clave (del negocio o del servidor); si no, OpenAI; si no hay ninguna, null. */
export async function proveedorDeIA(workspaceId?: string | null): Promise<Proveedor | null> {
  if (await claveDeClaude(workspaceId)) return "claude";
  return claveDeOpenAI() ? "openai" : null;
}

/** Saca el JSON de una respuesta que puede traer cercas ```json o texto alrededor. Devuelve null si no hay un objeto que se pueda leer. */
export function extraerJson(texto: string): string | null {
  const limpio = texto.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  const intentos = [limpio];
  const inicio = limpio.indexOf("{");
  const fin = limpio.lastIndexOf("}");
  if (inicio >= 0 && fin > inicio) intentos.push(limpio.slice(inicio, fin + 1));
  for (const candidato of intentos) {
    try {
      const valor = JSON.parse(candidato) as unknown;
      if (valor && typeof valor === "object") return candidato;
    } catch {
      /* se prueba el siguiente */
    }
  }
  return null;
}

function partesDeImagen(url: string): { tipo: string; datos: string } | null {
  const m = url.match(/^data:([^;,]+);base64,([\s\S]+)$/i);
  if (!m) return null;
  const tipo = m[1].toLowerCase().replace("image/jpg", "image/jpeg");
  return { tipo: ["image/png", "image/jpeg", "image/gif", "image/webp"].includes(tipo) ? tipo : "image/jpeg", datos: m[2].replace(/\s+/g, "") };
}

function mensajesDelPedido(pedido: PedidoIA): MensajeIA[] {
  const lista: MensajeIA[] = [...(pedido.mensajes ?? [])];
  if (pedido.usuario !== undefined || pedido.imagenes?.length) {
    lista.push({ rol: "user", texto: pedido.usuario ?? "", imagenes: pedido.imagenes });
  }
  return lista;
}

/** Anthropic exige empezar con "user" y alternar: se juntan los seguidos del mismo rol y se descartan los vacíos. */
export function mensajesParaClaude(mensajes: MensajeIA[]) {
  const salida: Array<{ role: "user" | "assistant"; content: Array<Record<string, unknown>> }> = [];
  for (const mensaje of mensajes) {
    const bloques: Array<Record<string, unknown>> = [];
    for (const url of mensaje.imagenes ?? []) {
      const imagen = partesDeImagen(url);
      if (imagen) bloques.push({ type: "image", source: { type: "base64", media_type: imagen.tipo, data: imagen.datos } });
    }
    if (mensaje.texto.trim()) bloques.push({ type: "text", text: mensaje.texto });
    if (bloques.length === 0) continue;
    const anterior = salida[salida.length - 1];
    if (anterior && anterior.role === mensaje.rol) anterior.content.push(...bloques);
    else salida.push({ role: mensaje.rol, content: bloques });
  }
  while (salida.length > 0 && salida[0].role !== "user") salida.shift();
  return salida;
}

const INSTRUCCION_JSON = "Responde SOLO con un objeto JSON válido: sin texto antes ni después, sin cercas de código ni explicaciones.";

/** Causa corta y sin datos sensibles de una respuesta de error. */
async function causaDeLaRespuesta(respuesta: Response): Promise<string> {
  const crudo = await respuesta.text().catch(() => "");
  try {
    const datos = JSON.parse(crudo) as { error?: { type?: string; message?: string } | string };
    if (typeof datos.error === "string") return datos.error.slice(0, 160);
    if (datos.error) return `${datos.error.type ?? ""} ${datos.error.message ?? ""}`.trim().slice(0, 160);
  } catch {
    /* no era JSON */
  }
  return crudo.slice(0, 120);
}

async function pedirConReintento<T>(
  proveedor: Proveedor,
  origen: string,
  hacer: () => Promise<Response>,
  leer: (respuesta: Response) => Promise<T>,
  silencioso = false,
): Promise<T> {
  let ultimo: ErrorDeIA | null = null;
  for (let intento = 0; intento < 2; intento += 1) {
    try {
      const respuesta = await hacer();
      if (respuesta.ok) return await leer(respuesta);
      const causa = await causaDeLaRespuesta(respuesta);
      // Sin saldo (insufficient_quota) no mejora esperando: no se reintenta.
      const reintentable = (respuesta.status === 429 && !/insufficient_quota|credit balance/i.test(causa)) || respuesta.status >= 500;
      ultimo = new ErrorDeIA(`${proveedor} ${respuesta.status} ${causa}`.trim(), proveedor, respuesta.status, reintentable);
    } catch (error) {
      if (error instanceof ErrorDeIA) {
        ultimo = error;
      } else {
        const tiempo = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
        ultimo = new ErrorDeIA(`${proveedor} ${tiempo ? "tardó demasiado" : `no respondió (${error instanceof Error ? error.message.slice(0, 100) : "error"})`}`, proveedor, null, true);
      }
    }
    if (!ultimo.reintentable || intento === 1) break;
    await dormir(ESPERA_ANTES_DEL_REINTENTO_MS);
  }
  if (!silencioso) console.warn(`[ia] ${origen}: ${ultimo?.message ?? "falló"}`);
  throw ultimo ?? new ErrorDeIA(`${proveedor} falló`, proveedor, null, false);
}

/** Una llamada cruda a /v1/messages (con 1 reintento ante 429, 5xx o tiempo agotado). Devuelve el JSON de la respuesta. Lanza ErrorDeIA si falla. */
export async function pedirAClaude(clave: string, cuerpo: Record<string, unknown>, opciones: { origen?: string; timeoutMs?: number; silencioso?: boolean } = {}): Promise<ClaudeRespuesta> {
  return pedirConReintento(
    "claude",
    opciones.origen ?? "ia",
    () =>
      fetch(URL_CLAUDE, {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": clave, "anthropic-version": VERSION_ANTHROPIC },
        body: JSON.stringify({ model: MODELO_CLAUDE, ...cuerpo }),
        cache: "no-store",
        signal: AbortSignal.timeout(opciones.timeoutMs ?? PLAZO_POR_DEFECTO_MS),
      }),
    async (respuesta) => (await respuesta.json()) as ClaudeRespuesta,
    opciones.silencioso,
  );
}

export type ClaudeRespuesta = {
  stop_reason?: string;
  content?: Array<{ type?: string; text?: string; id?: string; name?: string; input?: unknown }>;
};

export const textoDeClaude = (datos: ClaudeRespuesta) =>
  (datos.content ?? []).filter((bloque) => bloque.type === "text").map((bloque) => bloque.text ?? "").join("").trim();

/** Llama a Claude Haiku con una clave dada. Lanza ErrorDeIA si falla (tras 1 reintento ante 429, 5xx o tiempo agotado). */
export async function llamarClaudeConClave(clave: string, pedido: PedidoIA): Promise<string> {
  const origen = pedido.origen ?? "ia";
  const mensajes = mensajesParaClaude(mensajesDelPedido(pedido));
  if (mensajes.length === 0) throw new ErrorDeIA("claude: no hay nada que preguntar", "claude", null, false);
  const sistema = pedido.json ? `${pedido.sistema}

${INSTRUCCION_JSON}` : pedido.sistema;
  const cuerpo: Record<string, unknown> = { max_tokens: pedido.maxTokens ?? 1024, system: sistema, messages: mensajes };
  if (pedido.temperatura !== undefined) cuerpo.temperature = Math.min(1, Math.max(0, pedido.temperatura));
  const texto = textoDeClaude(await pedirAClaude(clave, cuerpo, { origen, timeoutMs: pedido.timeoutMs, silencioso: pedido.silencioso }));
  if (!pedido.json) return texto;
  const json = extraerJson(texto);
  if (!json) {
    if (!pedido.silencioso) console.warn(`[ia] ${origen}: claude no devolvió un JSON que se pueda leer`);
    throw new ErrorDeIA("claude no devolvió un JSON que se pueda leer", "claude", null, false);
  }
  return json;
}

/** Llama a Claude Haiku con la clave del negocio (o la del servidor). Lanza si no hay clave o si falla. */
export async function llamarClaude(pedido: PedidoIA): Promise<string> {
  const clave = await claveDeClaude(pedido.workspaceId);
  if (!clave) throw new ErrorDeIA("claude: no hay clave", "claude", null, false);
  return llamarClaudeConClave(clave.clave, pedido);
}

export async function llamarOpenAIConClave(clave: string, pedido: PedidoIA): Promise<string> {
  const origen = pedido.origen ?? "ia";
  const mensajes: Array<Record<string, unknown>> = [{ role: "system", content: pedido.sistema }];
  for (const mensaje of mensajesDelPedido(pedido)) {
    if (mensaje.imagenes?.length) {
      const contenido: Array<Record<string, unknown>> = [];
      if (mensaje.texto) contenido.push({ type: "text", text: mensaje.texto });
      for (const url of mensaje.imagenes) contenido.push({ type: "image_url", image_url: { url } });
      mensajes.push({ role: mensaje.rol, content: contenido });
    } else {
      mensajes.push({ role: mensaje.rol, content: mensaje.texto });
    }
  }
  const cuerpo: Record<string, unknown> = { model: pedido.modeloOpenAI ?? "gpt-4.1-mini", messages: mensajes, max_tokens: pedido.maxTokens ?? 1024 };
  if (pedido.temperatura !== undefined) cuerpo.temperature = pedido.temperatura;
  if (pedido.json) cuerpo.response_format = { type: "json_object" };
  return pedirConReintento(
    "openai",
    origen,
    () =>
      fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${clave}` },
        body: JSON.stringify(cuerpo),
        cache: "no-store",
        signal: AbortSignal.timeout(pedido.timeoutMs ?? PLAZO_POR_DEFECTO_MS),
      }),
    async (respuesta) => {
      const datos = (await respuesta.json()) as {
        choices?: Array<{ message?: { content?: string | null } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      pedido.alMedirUso?.({ entrada: datos.usage?.prompt_tokens ?? 0, salida: datos.usage?.completion_tokens ?? 0 });
      return datos.choices?.[0]?.message?.content?.trim() ?? "";
    },
    pedido.silencioso,
  );
}

/**
 * LA PUERTA ÚNICA. Claude primero (clave del negocio o del servidor); si falla en esta llamada, OpenAI; si no hay clave de Claude, OpenAI.
 * Devuelve null si no hay ninguna clave. Si hay y todas fallan, lanza el error (cada intento ya quedó en console.warn).
 */
export async function llamarIA(pedido: PedidoIA): Promise<RespuestaIA | null> {
  const origen = pedido.origen ?? "ia";
  const claude = await claveDeClaude(pedido.workspaceId, pedido.silencioso);
  const openai = claveDeOpenAI();
  if (!claude && !openai) {
    if (!pedido.silencioso) console.warn(`[ia] ${origen}: no hay clave de IA (ni Claude ni OpenAI)`);
    return null;
  }
  let fallo: unknown = null;
  if (claude) {
    try {
      return { texto: await llamarClaudeConClave(claude.clave, pedido), proveedor: "claude" };
    } catch (error) {
      fallo = error;
      if (openai && !pedido.silencioso) console.warn(`[ia] ${origen}: Claude falló, se intenta con OpenAI`);
    }
  }
  if (openai) {
    try {
      const texto = await llamarOpenAIConClave(openai, pedido);
      if (pedido.json && !extraerJson(texto)) throw new ErrorDeIA("openai no devolvió un JSON que se pueda leer", "openai", null, false);
      return { texto: pedido.json ? (extraerJson(texto) as string) : texto, proveedor: "openai" };
    } catch (error) {
      fallo = fallo ? new Error(`${(fallo as Error).message}; ${error instanceof Error ? error.message : String(error)}`) : error;
    }
  }
  throw fallo instanceof Error ? fallo : new Error(String(fallo));
}

/** Lo mismo que llamarIA pero devuelve solo el texto (o null si no hay clave). */
export async function textoDeIA(pedido: PedidoIA): Promise<string | null> {
  return (await llamarIA(pedido))?.texto ?? null;
}

/** El botón «Probar» de la pestaña Claude: una llamada mínima con la clave dada. Dice «funciona» o el motivo en palabras sencillas. */
export async function probarClaveClaude(clave: string): Promise<{ ok: boolean; mensaje: string }> {
  const limpia = clave.trim();
  if (!limpia) return { ok: false, mensaje: "Pega primero la clave." };
  try {
    await llamarClaudeConClave(limpia, { sistema: "Responde solo con la palabra OK.", usuario: "Hola", maxTokens: 8, timeoutMs: 15_000, origen: "probar-clave" });
    return { ok: true, mensaje: "Funciona." };
  } catch (error) {
    const estado = error instanceof ErrorDeIA ? error.estado : null;
    if (estado === 401) return { ok: false, mensaje: "Esa clave no es válida. Revisa que la copiaste completa." };
    if (estado === 403) return { ok: false, mensaje: "Esa clave no tiene permiso para usar Claude." };
    if (estado === 404) return { ok: false, mensaje: "Esa clave no tiene acceso al modelo Claude Haiku 5.5." };
    if (estado === 400) return { ok: false, mensaje: "La cuenta de esa clave no tiene saldo o hay un problema con su plan. Revisa la facturación en Anthropic." };
    if (estado === 429) return { ok: false, mensaje: "La clave es válida pero no tiene saldo o llegó a su límite. Recarga o espera un momento." };
    if (estado !== null && estado >= 500) return { ok: false, mensaje: "Claude no está disponible en este momento. Intenta de nuevo en un minuto." };
    return { ok: false, mensaje: "No se pudo conectar con Claude. Intenta de nuevo en un minuto." };
  }
}

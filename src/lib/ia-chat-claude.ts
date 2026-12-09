import { claveDeClaude, pedirAClaude, type ClaudeRespuesta } from "@/lib/ia-claude";

/*
  Para los sitios que ya hablaban «chat completions de OpenAI» con herramientas (p. ej. el agente de finanzas): se les pasan los mismos
  mensajes y herramientas en formato OpenAI y esto los traduce a Claude Haiku (tool_use / tool_result) y devuelve la respuesta con la
  forma de OpenAI, para no reescribir su ciclo. Si no hay clave de Claude o Claude falla en esa llamada, usa OpenAI como antes.
*/

export type ChatToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };
export type ChatMessage =
  | { role: "system" | "user" | "assistant"; content: string | null; tool_calls?: ChatToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };
export type ChatTool = { type: "function"; function: { name: string; description?: string; parameters: Record<string, unknown> } };
export type ChatCompletion = {
  choices: Array<{ finish_reason: string; message: { role: "assistant"; content: string | null; tool_calls?: ChatToolCall[] } }>;
};

type BloqueClaude = Record<string, unknown>;

function argumentosComoObjeto(texto: string): Record<string, unknown> {
  try {
    const valor = JSON.parse(texto || "{}") as unknown;
    return valor && typeof valor === "object" && !Array.isArray(valor) ? (valor as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Mensajes OpenAI -> mensajes Anthropic (el «system» sale aparte; los resultados de herramientas se juntan en un solo mensaje de usuario). */
export function mensajesOpenAIaClaude(mensajes: ChatMessage[]) {
  const sistema: string[] = [];
  const salida: Array<{ role: "user" | "assistant"; content: BloqueClaude[] }> = [];
  const agregar = (role: "user" | "assistant", bloques: BloqueClaude[]) => {
    if (bloques.length === 0) return;
    const anterior = salida[salida.length - 1];
    if (anterior && anterior.role === role) anterior.content.push(...bloques);
    else salida.push({ role, content: bloques });
  };
  for (const mensaje of mensajes) {
    if (mensaje.role === "system") {
      if (mensaje.content) sistema.push(mensaje.content);
    } else if (mensaje.role === "tool") {
      agregar("user", [{ type: "tool_result", tool_use_id: mensaje.tool_call_id, content: mensaje.content }]);
    } else if (mensaje.role === "assistant") {
      const bloques: BloqueClaude[] = [];
      if (mensaje.content?.trim()) bloques.push({ type: "text", text: mensaje.content });
      for (const llamada of mensaje.tool_calls ?? []) {
        bloques.push({ type: "tool_use", id: llamada.id, name: llamada.function.name, input: argumentosComoObjeto(llamada.function.arguments) });
      }
      agregar("assistant", bloques);
    } else if (mensaje.content?.trim()) {
      agregar("user", [{ type: "text", text: mensaje.content }]);
    }
  }
  while (salida.length > 0 && salida[0].role !== "user") salida.shift();
  return { sistema: sistema.join("\n\n"), mensajes: salida };
}

/** Respuesta de Claude -> forma de OpenAI. */
export function respuestaClaudeComoOpenAI(datos: ClaudeRespuesta): ChatCompletion {
  const texto = (datos.content ?? []).filter((b) => b.type === "text").map((b) => b.text ?? "").join("").trim();
  const llamadas: ChatToolCall[] = (datos.content ?? [])
    .filter((b) => b.type === "tool_use")
    .map((b) => ({ id: b.id ?? "", type: "function" as const, function: { name: b.name ?? "", arguments: JSON.stringify(b.input ?? {}) } }));
  const conHerramientas = datos.stop_reason === "tool_use" && llamadas.length > 0;
  return {
    choices: [
      {
        finish_reason: conHerramientas ? "tool_calls" : "stop",
        message: { role: "assistant", content: texto || null, ...(conHerramientas ? { tool_calls: llamadas } : {}) },
      },
    ],
  };
}

async function viaOpenAI(clave: string, pedido: PedidoChat): Promise<ChatCompletion> {
  const respuesta = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${clave}` },
    body: JSON.stringify({
      model: pedido.modeloOpenAI ?? "gpt-4.1-mini",
      messages: pedido.mensajes,
      ...(pedido.herramientas?.length ? { tools: pedido.herramientas, tool_choice: "auto" } : {}),
      max_tokens: pedido.maxTokens ?? 512,
      ...(pedido.temperatura !== undefined ? { temperature: pedido.temperatura } : {}),
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(pedido.timeoutMs ?? 40_000),
  });
  if (!respuesta.ok) {
    const causa = (await respuesta.text().catch(() => "")).slice(0, 160);
    console.warn(`[ia] ${pedido.origen}: openai ${respuesta.status} ${causa}`);
    throw new Error(`OpenAI ${respuesta.status}: ${causa}`);
  }
  return (await respuesta.json()) as ChatCompletion;
}

export type PedidoChat = {
  workspaceId?: string | null;
  mensajes: ChatMessage[];
  herramientas?: ChatTool[];
  maxTokens?: number;
  temperatura?: number;
  modeloOpenAI?: string;
  timeoutMs?: number;
  origen: string;
};

/** Una vuelta del ciclo de herramientas: Claude primero, OpenAI de respaldo. null = no hay ninguna clave; lanza si todo falla. */
export async function completarChat(pedido: PedidoChat): Promise<(ChatCompletion & { proveedor: "claude" | "openai" }) | null> {
  const claude = await claveDeClaude(pedido.workspaceId);
  const openai = process.env.OPENAI_API_KEY?.trim() || null;
  if (!claude && !openai) {
    console.warn(`[ia] ${pedido.origen}: no hay clave de IA (ni Claude ni OpenAI)`);
    return null;
  }
  let fallo: Error | null = null;
  if (claude) {
    try {
      const { sistema, mensajes } = mensajesOpenAIaClaude(pedido.mensajes);
      const cuerpo: Record<string, unknown> = { max_tokens: pedido.maxTokens ?? 512, system: sistema, messages: mensajes };
      if (pedido.herramientas?.length) {
        cuerpo.tools = pedido.herramientas.map((h) => ({ name: h.function.name, description: h.function.description ?? "", input_schema: h.function.parameters }));
      }
      if (pedido.temperatura !== undefined) cuerpo.temperature = Math.min(1, Math.max(0, pedido.temperatura));
      const datos = await pedirAClaude(claude.clave, cuerpo, { origen: pedido.origen, timeoutMs: pedido.timeoutMs ?? 40_000 });
      return { ...respuestaClaudeComoOpenAI(datos), proveedor: "claude" };
    } catch (error) {
      fallo = error instanceof Error ? error : new Error(String(error));
      if (openai) console.warn(`[ia] ${pedido.origen}: Claude falló, se intenta con OpenAI`);
    }
  }
  if (openai) {
    try {
      return { ...(await viaOpenAI(openai, pedido)), proveedor: "openai" };
    } catch (error) {
      fallo = fallo ? new Error(`${fallo.message}; ${error instanceof Error ? error.message : String(error)}`) : error instanceof Error ? error : new Error(String(error));
    }
  }
  throw fallo ?? new Error("la IA no contestó");
}

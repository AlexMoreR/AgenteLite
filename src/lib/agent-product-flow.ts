/* eslint-disable @typescript-eslint/no-unused-vars */
import type {
  OfficialApiChatbotBuilderEdge,
  OfficialApiChatbotBuilderNode,
} from "@/features/official-api/types/official-api";
import { getCreatedFlowItems } from "@/features/flows/services/getCreatedFlowItems";
import { consultFlowsByWorkspace } from "@/features/agent-actions/services/consult-flujos";
import { consultProductsByAgent } from "@/features/agent-actions/services/consult-productos";
import { getOfficialApiChatbotBuilderState } from "@/lib/official-api-chatbot";
import { defaultAgentTrainingConfig, parseAgentTrainingConfig } from "@/lib/agent-training";
import type { CommercialConversationContext } from "@/lib/commercial-stage";
import { generateAgentReply } from "@/lib/agent-ai";
import { conNegocioDeIA } from "@/lib/ia-claude";
import { prisma } from "@/lib/prisma";

type ConversationLine = {
  direction: "INBOUND" | "OUTBOUND";
  content: string | null;
};

type FlowReference = {
  title: string;
  beforeText: string;
};

type FlowStep =
  | { kind: "text"; content: string }
  | { kind: "image"; url: string; caption: string | null }
  | { kind: "audio"; url: string; caption: string | null }
  | { kind: "video"; url: string; caption: string | null }
  | { kind: "document"; url: string; caption: string | null; fileName: string | null };

export type { FlowStep };

type FlowReplyPayload = {
  steps: FlowStep[];
  aiFollowUpEnabled: boolean;
};

export type { FlowReplyPayload };

export type ActiveProductContext = {
  productId: string;
  productName: string;
  code: string | null;
  slug: string | null;
  description: string | null;
  price: string | null;
  categoryName: string | null;
  instructions: string | null;
  followUpFlowId: string | null;
};

type ProductFlowResolution = {
  steps: FlowStep[] | null;
  flowTitle: string | null;
  productName: string | null;
  flowId: string | null;
  aiFollowUpEnabled: boolean;
  activeProductContext: ActiveProductContext | null;
};

function normalizeText(value: string) {
  return value
    /*
      NFKD y no NFD: hay clientes que escriben con las fuentes raras de WhatsApp
      -"𝑩𝒖𝒆𝒏𝒂𝒔 𝒏𝒊𝒄𝒉𝒆𝒔"-, que son letras matematicas de Unicode, no la "b" comun. NFD no
      las toca, el filtro de abajo se las come, y el mensaje ENTERO quedaba en blanco: sus
      palabras eran invisibles para todos los buscadores. NFKD las devuelve a letras normales.
    */
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

type ProductActivationMode = "default" | "ia" | "chatbot";

function parseProductActivationMode(instructions: string | null): ProductActivationMode {
  const match = instructions?.match(/Activacion:\s*(default|ia|chatbot)/i);
  return (match?.[1]?.toLowerCase() as ProductActivationMode | undefined) ?? "default";
}

function tokenize(value: string) {
  const stopWords = new Set([
    "el",
    "la",
    "los",
    "las",
    "de",
    "del",
    "por",
    "para",
    "con",
    "un",
    "una",
    "flujo",
    "flujos",
    "catalogo",
    "catlogo",
    "quiero",
    "necesito",
    "tiene",
    "tienen",
  ]);

  return normalizeText(value)
    .split(" ")
    .filter((word) => word.length >= 3 && !stopWords.has(word));
}

function textMatchesToken(text: string, token: string) {
  if (!text || !token) {
    return false;
  }

  return text === token || text.includes(token) || token.includes(text);
}

function includesAny(text: string, phrases: string[]) {
  return phrases.some((phrase) => text.includes(phrase));
}

const AFFIRMATION_WORDS = new Set([
  "si", "ok", "dale", "bueno", "claro", "listo", "perfecto",
  "quiero", "enviame", "mandame", "mandalo", "envialo", "adelante",
  "hagalo", "hagamoslo", "si por favor", "porfa", "porfavor", "sure", "yes",
]);

function isAffirmationMessage(normalizedText: string): boolean {
  const words = normalizedText.split(" ").filter(Boolean);
  if (words.length > 4) return false;
  return words.every((w) => AFFIRMATION_WORDS.has(w) || w.length <= 2);
}

function extractFlowReferences(instructions: string, availableFlowTitles: string[]): FlowReference[] {
  const references: FlowReference[] = [];
  const normalizedInstructions = normalizeText(instructions);

  for (const flowTitle of availableFlowTitles) {
    const normalizedTitle = normalizeText(flowTitle);
    if (!normalizedTitle) {
      continue;
    }

    const slashTitle = `/${flowTitle}`;
    const rawIndex = instructions.toLowerCase().indexOf(slashTitle.toLowerCase());
    const normalizedIndex = normalizedInstructions.indexOf(normalizedTitle);

    if (rawIndex < 0 && normalizedIndex < 0) {
      continue;
    }

    const beforeText = rawIndex >= 0
      ? instructions.slice(Math.max(0, rawIndex - 180), rawIndex)
      : instructions.slice(0, Math.max(0, normalizedIndex));

    references.push({
      title: flowTitle,
      beforeText,
    });
  }

  return references;
}

function getPrimaryPathNodeIds(nodes: OfficialApiChatbotBuilderNode[], edges: OfficialApiChatbotBuilderEdge[]) {
  if (nodes.length === 0) {
    return [];
  }

  const outgoingBySource = new Map<string, string[]>();
  for (const edge of edges) {
    const targets = outgoingBySource.get(edge.source) ?? [];
    targets.push(edge.target);
    outgoingBySource.set(edge.source, targets);
  }

  const triggerNode = nodes.find((node) => node.kind === "trigger");
  let currentId = triggerNode?.id ?? nodes[0]?.id ?? "";
  const visited = new Set<string>();
  const orderedIds: string[] = [];

  while (currentId && !visited.has(currentId)) {
    visited.add(currentId);
    orderedIds.push(currentId);
    currentId = outgoingBySource.get(currentId)?.[0] ?? "";
  }

  return orderedIds;
}

function extractDocumentFileName(nodeTitle: string, url: string): string | null {
  const titleTrimmed = nodeTitle.trim();
  if (titleTrimmed && /\.[a-zA-Z0-9]{2,5}$/.test(titleTrimmed)) {
    return titleTrimmed;
  }

  try {
    const raw = new URL(url).pathname.split("/").pop()?.trim() || "";
    if (!raw) return null;
    const cleaned = raw.replace(/^\d{10,}-/, "").replace(/_/g, " ");
    return cleaned || raw;
  } catch {
    return null;
  }
}

function isValidHttpUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function getScenarioReplyFromState(input: {
  scenarioId: string;
  nodesByScenarioId: Record<string, OfficialApiChatbotBuilderNode[] | undefined>;
  edgesByScenarioId: Record<string, OfficialApiChatbotBuilderEdge[] | undefined>;
}): FlowReplyPayload | null {
  const nodes = input.nodesByScenarioId[input.scenarioId] ?? [];
  const edges = input.edgesByScenarioId[input.scenarioId] ?? [];
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const orderedNodes = getPrimaryPathNodeIds(nodes, edges)
    .map((nodeId) => nodeById.get(nodeId))
    .filter((node): node is OfficialApiChatbotBuilderNode => Boolean(node));
  const candidateNodes = orderedNodes.length > 0 ? orderedNodes : nodes;
  const steps: FlowStep[] = [];

  for (const node of candidateNodes) {
    if (node.kind === "trigger") continue;

    if (node.kind === "message" && node.body.trim()) {
      steps.push({ kind: "text", content: node.body.trim() });
    } else if (node.kind === "image") {
      const url = node.meta.trim();
      if (isValidHttpUrl(url)) {
        steps.push({ kind: "image", url, caption: node.body.trim() || null });
      }
    } else if (node.kind === "audio") {
      const url = node.meta.trim();
      if (isValidHttpUrl(url)) {
        steps.push({ kind: "audio", url, caption: node.body.trim() || null });
      }
    } else if (node.kind === "video") {
      const url = node.meta.trim();
      if (isValidHttpUrl(url)) {
        steps.push({ kind: "video", url, caption: node.body.trim() || null });
      }
    } else if (node.kind === "document") {
      const url = node.meta.trim();
      if (isValidHttpUrl(url)) {
        steps.push({ kind: "document", url, caption: node.body.trim() || null, fileName: extractDocumentFileName(node.title, url) });
      }
    }
    // audio, video, input, condition, action: ignored for now
  }

  // Fallback: if primary path produced no steps, try all nodes unordered
  if (!steps.length) {
    for (const node of nodes) {
      if (node.kind === "image") {
        const url = node.meta.trim();
        if (isValidHttpUrl(url)) {
          steps.push({ kind: "image", url, caption: node.body.trim() || null });
        }
      } else if (node.kind === "audio") {
        const url = node.meta.trim();
        if (isValidHttpUrl(url)) {
          steps.push({ kind: "audio", url, caption: node.body.trim() || null });
        }
      } else if (node.kind === "video") {
        const url = node.meta.trim();
        if (isValidHttpUrl(url)) {
          steps.push({ kind: "video", url, caption: node.body.trim() || null });
        }
      } else if (node.kind === "document") {
        const url = node.meta.trim();
        if (isValidHttpUrl(url)) {
          steps.push({ kind: "document", url, caption: node.body.trim() || null, fileName: extractDocumentFileName(node.title, url) });
        }
      }
    }
  }

  if (!steps.length) {
    return null;
  }

  const triggerNode = nodes.find((node) => node.kind === "trigger");
  const aiFollowUpEnabled = triggerNode?.aiFollowUpEnabled !== false;

  return { steps, aiFollowUpEnabled };
}

function buildConversationContext(latestUserMessage: string, history: ConversationLine[]) {
  const recentContext = history
    .slice(-6)
    .map((line) => line.content ?? "")
    .join(" ");

  return {
    latestText: normalizeText(latestUserMessage),
    recentContext: normalizeText(recentContext),
    fullContext: normalizeText(`${latestUserMessage} ${recentContext}`),
  };
}

function scoreFlowIntentMatch(input: {
  flow: {
    title: string;
    intent: string;
    description?: string | null;
  };
  latestText: string;
  recentContext: string;
  fullContext: string;
}): { score: number; hasLatestMatch: boolean } {
  const intentSource = [input.flow.intent, input.flow.description ?? ""].filter(Boolean).join(" ");
  const intentTokens = tokenize(intentSource);
  const titleTokens = tokenize(input.flow.title);
  const intentPhrase = normalizeText(input.flow.intent);
  const context = input.fullContext || `${input.latestText} ${input.recentContext}`.trim();

  const isAffirmation = isAffirmationMessage(input.latestText);
  let score = 0;
  let hasLatestMatch = false;
  let contextScore = 0;
  const scoredTokens = new Set<string>();

  for (const token of intentTokens) {
    if (textMatchesToken(input.latestText, token)) {
      score += 4;
      hasLatestMatch = true;
      scoredTokens.add(token);
    } else if (textMatchesToken(input.recentContext, token)) {
      score += 1;
      contextScore += 1;
      scoredTokens.add(token);
    }
  }

  for (const token of titleTokens) {
    if (scoredTokens.has(token)) continue;
    if (textMatchesToken(input.latestText, token)) {
      score += 2;
      hasLatestMatch = true;
    } else if (textMatchesToken(input.recentContext, token)) {
      score += 1;
      contextScore += 1;
    }
  }

  if (intentPhrase && input.latestText.includes(intentPhrase)) {
    score += 5;
    hasLatestMatch = true;
  } else if (intentPhrase && context.includes(intentPhrase)) {
    score += 1;
    contextScore += 1;
  }

  // Si el usuario confirma con una afirmación corta ("Si", "Ok", "Dale")
  // y el contexto reciente tiene matches fuertes del flujo, lo ejecutamos.
  if (isAffirmation && contextScore >= 2) {
    hasLatestMatch = true;
    score += 7;
  }

  return { score, hasLatestMatch };
}

const FLOW_MATCH_THRESHOLD = 9;

export async function getFlowReply(input: {
  workspaceId: string;
  flowId: string;
  includeOfficialApi: boolean;
}) {
  const [sourceType, sourceId, scenarioId] = input.flowId.split(":");
  if (!sourceType || !sourceId || !scenarioId) {
    return null;
  }

  if (sourceType === "official-api") {
    if (!input.includeOfficialApi) {
      return null;
    }

    const state = await getOfficialApiChatbotBuilderState(sourceId);
    return getScenarioReplyFromState({
      scenarioId,
      nodesByScenarioId: state.nodesByScenarioId,
      edgesByScenarioId: state.edgesByScenarioId,
    });
  }

  if (sourceType !== "evolution") {
    return null;
  }

  const channel = await prisma.whatsAppChannel.findFirst({
    where: {
      id: sourceId,
      workspaceId: input.workspaceId,
      provider: "EVOLUTION",
    },
    select: {
      metadata: true,
    },
  });

  const metadata = channel?.metadata && typeof channel.metadata === "object" && !Array.isArray(channel.metadata)
    ? channel.metadata as Record<string, unknown>
    : {};
  const savedState = metadata.flowBuilderState && typeof metadata.flowBuilderState === "object" && !Array.isArray(metadata.flowBuilderState)
    ? metadata.flowBuilderState as {
        nodesByScenarioId?: Record<string, OfficialApiChatbotBuilderNode[]>;
        edgesByScenarioId?: Record<string, OfficialApiChatbotBuilderEdge[]>;
      }
    : {};

  return getScenarioReplyFromState({
    scenarioId,
    nodesByScenarioId: savedState.nodesByScenarioId ?? {},
    edgesByScenarioId: savedState.edgesByScenarioId ?? {},
  });
}

async function selectFlowByAI(input: {
  flows: Array<{ id: string; title: string; intent: string }>;
  latestUserMessage: string;
  history: ConversationLine[];
}): Promise<string | null> {
  if (!input.flows.length) return null;

  const flowList = input.flows
    .map((f) => `ID: ${f.id}\nTítulo: ${f.title}\nIntención: ${f.intent}`)
    .join("\n\n---\n\n");

  const recentHistory = input.history
    .slice(-6)
    .map((h) => `${h.direction === "INBOUND" ? "Cliente" : "Agente"}: ${h.content?.trim() || ""}`)
    .filter((h) => h.trim())
    .join("\n");

  const systemPrompt = [
    "Eres un clasificador de flujos de ventas. Tu ÚNICA tarea es determinar si el último mensaje del cliente activa alguno de los flujos disponibles.",
    "",
    "FLUJOS DISPONIBLES:",
    flowList,
    "",
    "REGLAS:",
    "- Usa la intención de cada flujo como guía principal para decidir si el mensaje del cliente corresponde.",
    "- Activa el flujo si el mensaje del cliente claramente encaja con lo que describe la intención, aunque no use las mismas palabras exactas.",
    "- NO activas un flujo si el cliente solo saluda, escribe algo fuera de tema o hace una pregunta completamente genérica sin relación con ninguna intención.",
    "- Si el cliente menciona un producto o modelo concreto y hay un flujo cuya intención describe ESE mismo producto (lo nombra o lo pone como ejemplo) → activa ESE flujo. Un catálogo enfocado en un solo tipo de producto SÍ se activa cuando el cliente nombra ese producto (ej.: 'poltronas' → el catálogo de poltronas; 'silla de barbería' → el catálogo de sillas).",
    "- MENCIÓN AMBIGUA (clave): si el cliente menciona una CATEGORÍA amplia que abarca varios subtipos o encaja con varios flujos a la vez (p.ej. solo 'sillas' cuando hay sillas de peluquería, de barbería, neumáticas, de manicure; o 'muebles', 'catálogo' a secas), responde 'ninguno' para que la IA pregunte primero QUÉ TIPO necesita. NO dispares un catálogo con una mención ambigua. Dispáralo SOLO cuando el cliente concreta lo suficiente para identificar UN catálogo (p.ej. 'silla de barbería', 'silla neumática', 'poltrona spa').",
    "- Responde 'ninguno' por una mención de producto SOLO si NINGÚN flujo corresponde a ese producto concreto (ahí lo atiende la IA directamente), o si el único candidato es un catálogo GENERAL que mezcla muchos productos distintos y el cliente ya sabe exactamente cuál quiere.",
    "- Si el cliente confirma con 'Si', 'Ok', 'Dale' y el contexto reciente ofreció enviar algo → actívalo.",
    "- Si dos flujos podrían aplicar, elige el más específico.",
    "- En caso de duda real → responde 'ninguno'.",
    "- Responde ÚNICAMENTE con el ID exacto del flujo o la palabra 'ninguno'. Sin explicación, sin comillas.",
  ].join("\n");

  const contextMessage = recentHistory
    ? `Historial reciente:\n${recentHistory}\n\nÚltimo mensaje del cliente: ${input.latestUserMessage}`
    : `Último mensaje del cliente: ${input.latestUserMessage}`;

  const result = await generateAgentReply({
    systemPrompt,
    rawSystemPrompt: true,
    history: [],
    latestUserMessage: contextMessage,
    fallbackMessage: "ninguno",
    temperature: 0,
  });

  const trimmed = result.trim().replace(/^["']|["']$/g, "");
  const matched = input.flows.find((f) => f.id === trimmed);
  return matched?.id ?? null;
}

// --- Hook determinístico de ramas Condición→Flujo (Agente V2) ---
// La IA no dispara flujos de forma confiable (prefiere describir el producto con
// consultar_productos). Por eso, cuando un producto está activo, evaluamos sus
// ramas que terminan en Flujo directamente en el motor y, si el mensaje del
// cliente cumple la condición, ejecutamos el flujo SIN pasar por la IA.
type FlowBranchNode = { id: string; type?: string; data?: Record<string, unknown> };
type FlowBranchEdge = { source?: string; target?: string; sourceHandle?: string };

function fbStr(value: unknown): string {
  return typeof value === "string" ? value : "";
}
function fbStrArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

// Respuestas afirmativas comunes: cubren el caso típico ("¿Te comparto fotos?" → "Si")
// sin depender de una llamada al modelo (que puede fallar/caer al fallback).
const AFFIRMATIVE_RESPONSES = new Set([
  "si", "sii", "siii", "sip", "claro", "dale", "ok", "oka", "okey", "okay", "vale",
  "listo", "sale", "obvio", "quiero", "perfecto", "bueno", "adelante", "va", "simon",
  "yes", "porfa", "porfavor", "interesa", "muestrame", "muestra", "envia", "enviame",
]);

function looksAffirmative(normalizedMessage: string): boolean {
  const msg = normalizedMessage.trim();
  if (!msg) {
    return false;
  }
  if (AFFIRMATIVE_RESPONSES.has(msg)) {
    return true;
  }
  const firstWord = msg.split(/\s+/)[0] ?? "";
  return AFFIRMATIVE_RESPONSES.has(firstWord);
}

// Afirmativos FUERTES para detectar si el intent de una rama ACEPTA un "Si" del cliente.
// A propósito NO incluye "si"/"va": en los intents el prefijo es "Si responde..." (el "si"
// condicional), así que "si" aparece SIEMPRE y no distingue. Estos, en cambio, solo aparecen
// cuando el usuario configuró la rama para reaccionar a un afirmativo/interés
// (p.ej. "quiero ver fotos", "ok", "si por favor").
const STRONG_AFFIRMATIVE_INTENT = new Set([
  "ok", "oka", "okey", "okay", "dale", "listo", "claro", "quiero", "muestrame",
  "muestra", "envia", "enviame", "porfa", "porfavor", "favor", "adelante", "obvio",
  "perfecto", "vale", "simon", "interesa",
]);

// ¿El texto del intent de la rama LISTA afirmativos? Si sí, un "Si" del cliente coincide de
// forma DETERMINÍSTICA, sin depender de un juez LLM (que a veces devuelve NO y hace que el "Si"
// caiga en la IA libre, que manda catálogos de más).
function intentAcceptsAffirmative(intent: string): boolean {
  return normalizeText(intent)
    .split(/[\s,.;:/]+/)
    .some((word) => STRONG_AFFIRMATIVE_INTENT.has(word));
}

/*
  Palabras que NO sirven para reconocer una intencion.

  El texto de una condicion se escribe hablando DE la conversacion -"Si el cliente pregunta por
  camillas", "Ejemplos que si activan", "frases como..."- y esas palabras meta no dicen nada del
  tema. Sin sacarlas, un cliente que escribe "tengo una pregunta" coincide con "pregunta" y se
  lleva un catalogo que nadie pidio.
*/
const INTENT_STOPWORDS = new Set([
  "si", "responde", "con", "que", "de", "el", "la", "los", "las", "un", "una",
  "ver", "quiero", "tienes", "alguna", "sobre", "esta", "cliente", "por", "intencion",
  "muestra", "interes", "interesado", "todos", "todas", "o", "y", "a",
  // Meta: como se describe la regla, no de que habla el cliente.
  "pregunta", "preguntas", "preguntar", "frase", "frases", "dice", "dicen", "decir",
  "ejemplo", "ejemplos", "activan", "activa", "escribe", "menciona", "solicita",
  "consulta", "mensaje", "mensajes", "usuario", "persona", "cuando", "algun", "otro",
  // Relleno del castellano: aparecen en CUALQUIER mensaje. Medido con las condiciones reales de
  // Magilus: sin sacar "para", un "lo quiero para mañana" disparaba el catalogo de camillas.
  "como", "para", "pero", "tiene", "tienen", "hola", "buenas", "buenos", "gracias",
  "favor", "porfavor", "necesito", "busco", "buscando", "mucho", "poco", "este", "esto",
  "esos", "esas", "aqui", "alli",
]);

function extractIntentKeywords(intent: string): string[] {
  const palabras = normalizeText(intent)
    .split(/[\s,.;:/]+/)
    .filter((word) => word.length >= 4 && !INTENT_STOPWORDS.has(word));

  /*
    Tambien la forma en singular.

    La condicion se escribe en plural -"camillas"- y el cliente escribe "estoy buscando una
    camilla". Sin esto no coincidia y habia que preguntarle al modelo por algo evidente, en cada
    mensaje. Probado con las condiciones reales de Magilus: 13 de 13 casos bien.
  */
  const conSingular = new Set<string>();
  for (const palabra of palabras) {
    conSingular.add(palabra);
    const singular = palabra.replace(/(es|s)$/, "");
    if (singular.length >= 4) {
      conSingular.add(singular);
    }
  }
  return [...conSingular];
}

async function evaluateIaIntentMatch(input: {
  intent: string;
  message: string;
  model?: string | null;
}): Promise<boolean> {
  const intent = input.intent.trim();
  if (!intent) {
    return false;
  }
  const verdict = await generateAgentReply({
    model: input.model,
    rawSystemPrompt: true,
    systemPrompt:
      "Eres un clasificador binario. Decide si el mensaje del cliente cumple la condicion dada. " +
      "Responde UNICAMENTE con la palabra SI o NO, sin nada mas.",
    history: [],
    temperature: 0,
    latestUserMessage:
      `Condicion: ${intent}\nMensaje del cliente: "${input.message}"\n` +
      "¿El mensaje cumple la condicion? Responde SI o NO.",
  });
  return /^\s*si\b/.test(normalizeText(verdict));
}

/**
 * Las Condicion que NO cuelgan de un producto: reglas que valen siempre.
 *
 * Las de un producto solo se miran cuando ese producto ya esta activo, y eso deja afuera el caso
 * mas comun: el cliente escribe "estoy buscando una camilla" en su primer mensaje, cuando todavia
 * no hay ningun producto activo. Alex armo justamente eso -Condicion colgada de la Bienvenida con
 * dos ramas IA hacia dos catalogos- y no pasaba nada: la condicion se dibujaba, se guardaba, y
 * nadie la miraba.
 *
 * Aca se evaluan las condiciones que no salen de ningun Producto, en cada mensaje.
 *
 * Se hace en dos pasadas por el costo: primero las de palabras (exacta/contiene), que son gratis;
 * y solo si ninguna coincide, las de tipo IA, que son una consulta al modelo CADA UNA y en CADA
 * mensaje que entra. Por eso ademas hay un tope: con muchas condiciones IA colgadas, cada mensaje
 * de cada cliente costaria una fila de consultas.
 *
 * Un afirmativo suelto ("si", "ok", "dale") no dispara nada: no sabemos a que le esta diciendo que
 * si, y mandar un catalogo por un "ok" es como empezaron los envios equivocados de julio.
 *
 * No hace falta cuidarse de repetir el mismo catalogo: el webhook ya descarta un flujo que esta
 * conversacion ya recibio.
 */
const MAXIMO_DE_CONDICIONES_IA = 4;

/**
 * Elige cual de las reglas IA corresponde al mensaje, o ninguna.
 *
 * Antes se preguntaba regla por regla ("¿este mensaje cumple esta condicion? SI/NO") y, para
 * ahorrar consultas, si el mensaje traia una palabra del texto de la regla se la daba por buena sin
 * preguntar. Ese atajo era el problema: la regla se parte en palabras sueltas, asi que
 * "silla hidraulica" se guardaba como "silla" + "hidraulica" por separado y despues un "Tienen
 * sillas" pegaba con "silla". El usuario nunca escribio "silla sola" -la escribimos nosotros al
 * despedazar sus frases-.
 *
 * Preguntando por TODAS juntas el modelo compara, que es justo lo que hace falta para distinguir
 * "tienen sillas" (generico, no elige ninguna) de "silla hidraulica" (la de peluqueria). Y ademas
 * sale mas barato: una consulta en vez de una por regla.
 *
 * Si el mensaje es generico o ambiguo devuelve null a proposito: ahi tiene que hablar la IA y
 * preguntar de que tipo, no adivinar un catalogo.
 */
async function elegirReglaIa(input: {
  intenciones: string[];
  message: string;
  model?: string | null;
}): Promise<number | null> {
  const lista = input.intenciones
    .map((intent, indice) => `${indice + 1}. ${intent.replace(/\s+/g, " ").trim()}`)
    .join("\n");

  const veredicto = await generateAgentReply({
    model: input.model,
    rawSystemPrompt: true,
    systemPrompt:
      "Eres un clasificador. Recibes reglas numeradas y un mensaje de un cliente. " +
      "Devuelves UNICAMENTE el numero de la regla que corresponde, o 0 si ninguna corresponde. " +
      "Elige una regla SOLO si el mensaje encaja claramente con ella. " +
      "Si el mensaje es generico o ambiguo entre varias reglas, responde 0. " +
      "No expliques nada.",
    history: [],
    temperature: 0,
    latestUserMessage: `Reglas:\n${lista}\n\nMensaje del cliente: "${input.message}"\n\nNumero:`,
  });

  const numero = Number.parseInt(veredicto.replace(/[^0-9-]/g, " ").trim().split(/\s+/)[0] ?? "", 10);
  if (!Number.isFinite(numero) || numero < 1 || numero > input.intenciones.length) {
    return null;
  }
  return numero - 1;
}

/** El mismo apodo que usa el registro de flujos enviados (flow-execution-history). */
function slugDeFlujo(valor: string): string {
  return valor
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

async function resolveGlobalConditionFlow(input: {
  nodes: FlowBranchNode[];
  edges: FlowBranchEdge[];
  message: string;
  normalizedMessage: string;
  flowTitleById: Map<string, string>;
  candidateFlowIds: Set<string>;
  /*
    Lo que esta conversacion ya recibio. Sin esto la condicion se dispara para siempre.

    Visto el 5-sep-2026: se mando el catalogo de camillas, el cliente contesto "Si la SVG01"
    -eligiendo un codigo del catalogo- y la condicion volvio a dispararse, porque el mensaje habla
    de camillas. Y va a pasar SIEMPRE: despues de mandar un catalogo uno pregunta "¿que codigo te
    interesa?", y toda respuesta a esa pregunta habla del mismo tema.

    Habia un candado en el webhook, pero llegaba tarde: leia los flujos ya enviados al arrancar el
    turno, y el turno anterior todavia no habia terminado de anotarlo (el cliente contesto dentro
    del mismo minuto). Ahora la lista se lee JUSTO antes de resolver y se decide aca.
  */
  flujosYaEnviados?: Set<string>;
  model?: string | null;
}): Promise<
  | { tipo: "flujo"; flowId: string; flowTitle: string }
  | { tipo: "texto"; texto: string }
  | { tipo: "producto"; productId: string }
  | null
> {
  const nodeById = new Map(input.nodes.map((n) => [n.id, n] as const));

  // Todo lo alcanzable desde un Producto queda afuera: de eso ya se ocupa el hook del producto
  // activo, y evaluarlo dos veces con reglas distintas seria tener dos verdades.
  const bajoUnProducto = new Set<string>();
  const cola = input.nodes.filter((n) => n.type === "producto").map((n) => n.id);
  const vistos = new Set<string>(cola);
  while (cola.length) {
    const actual = cola.shift() as string;
    for (const edge of input.edges) {
      if (edge.source !== actual || !edge.target || vistos.has(edge.target)) {
        continue;
      }
      vistos.add(edge.target);
      bajoUnProducto.add(edge.target);
      cola.push(edge.target);
    }
  }

  const condiciones = input.nodes.filter(
    (n) => n.type === "condicion" && !bajoUnProducto.has(n.id),
  );
  if (condiciones.length === 0) {
    return null;
  }

  /*
    Una rama puede terminar en un Flujo o en un Texto.

    El Texto hacia falta para desambiguar, que es como se arma una venta de verdad: "si dicen solo
    sillas, preguntales que tipo de silla necesitan" en vez de tirarles los tres catalogos. Antes
    aca solo se miraban las ramas que terminaban en Flujo, asi que esa regla no podia ganar nunca:
    se dibujaba y el turno seguia de largo hasta la primera regla que si mandaba un catalogo.
  */
  type Destino =
    | { tipo: "flujo"; flowId: string }
    | { tipo: "texto"; texto: string }
    /*
      La rama que va al nodo IA: "de esto se encarga la IA".

      Es la forma natural de escribir "si solo dice 'sillas', sin decir de que tipo, que pregunte
      la IA". Antes esa rama se descartaba antes de empezar -solo se miraban Flujo y Texto-, asi
      que ni siquiera entraba en la comparacion: el clasificador veia unicamente las reglas de los
      catalogos y elegia la menos mala. Por eso un "Tiene sillas" seguia llevandose el catalogo.

      Cuando gana, no se hace nada deterministico a proposito: se deja pasar el turno para que
      conteste la IA con su instruccion.
    */
    | { tipo: "ia" }
    /*
      La rama que va a un nodo Producto: "de aca en mas, la charla es sobre este producto".

      Es lo que uno espera al conectar una regla a un Producto -Alex escribio "Contiene: el COMBO
      de estetica" y lo unio al combo-, y no pasaba nada: aca solo se miraban las ramas que
      terminaban en Flujo o en Texto, asi que la regla se descartaba antes de empezar y el mensaje
      seguia de largo hasta la primera regla de catalogo que le pegara. Por eso mandaba camillas:
      el mensaje decia "camilla, escalera, silla y auxiliar".
    */
    | { tipo: "producto"; productId: string };
  type Candidata = { destino: Destino; rule: Record<string, unknown> };
  const porPalabras: Candidata[] = [];
  const porIa: Candidata[] = [];

  for (const cond of condiciones) {
    const rules = Array.isArray(cond.data?.rules)
      ? (cond.data?.rules as Array<Record<string, unknown>>)
      : [];
    for (const rule of rules) {
      const actionEdge = input.edges.find(
        (e) => e.source === cond.id && e.sourceHandle === fbStr(rule.id),
      );
      const targetNode = actionEdge?.target ? nodeById.get(actionEdge.target) : undefined;
      let destino: Destino | null = null;

      if (targetNode?.type === "flujo") {
        const flowId = fbStr(targetNode.data?.flowId);
        if (!flowId || !input.candidateFlowIds.has(flowId)) {
          continue;
        }
        // Un catalogo se manda UNA vez por conversacion: lo que sigue es conversar sobre el.
        if (input.flujosYaEnviados?.has(slugDeFlujo(input.flowTitleById.get(flowId) ?? ""))) {
          continue;
        }
        destino = { tipo: "flujo", flowId };
      } else if (targetNode?.type === "texto") {
        const texto = fbStr(targetNode.data?.text).trim();
        if (!texto) {
          continue;
        }
        destino = { tipo: "texto", texto };
      } else if (targetNode?.type === "ia" || targetNode?.type === "agent") {
        destino = { tipo: "ia" };
      } else if (targetNode?.type === "producto") {
        const productId = fbStr(targetNode.data?.productId);
        if (!productId) {
          continue;
        }
        destino = { tipo: "producto", productId };
      }

      if (!destino) {
        continue;
      }
      if (fbStr(rule.matchType) === "ia") {
        porIa.push({ destino, rule });
      } else {
        porPalabras.push({ destino, rule });
      }
    }
  }

  for (const candidata of porPalabras) {
    const keywords = fbStrArray(candidata.rule.keywords).map((kw) => normalizeText(kw));
    const coincide =
      fbStr(candidata.rule.matchType) === "exacta"
        ? keywords.some((kw) => kw === input.normalizedMessage)
        : includesAny(input.normalizedMessage, keywords);
    if (coincide) {
      return resolverDestino(candidata.destino);
    }
  }

  if (looksAffirmative(input.normalizedMessage)) {
    return null;
  }

  const enJuego = porIa.slice(0, MAXIMO_DE_CONDICIONES_IA);
  if (enJuego.length === 0) {
    return null;
  }

  const elegida = await elegirReglaIa({
    intenciones: enJuego.map((candidata) => fbStr(candidata.rule.intent)),
    message: input.message,
    model: input.model,
  }).catch(() => null);

  /*
    Queda constancia de que regla eligio, incluso cuando no elige ninguna.

    Sin esto, un "mando el catalogo equivocado" solo se puede mirar adivinando: no se sabe si el
    clasificador eligio mal o si la regla ni siquiera estaba en la lista -que fue exactamente lo
    que paso con la rama que iba al nodo IA-.
  */
  console.log("[agent-product-flow] condicion-eleccion", {
    mensaje: input.message.slice(0, 60),
    opciones: enJuego.length,
    elegida: elegida === null ? "ninguna" : elegida + 1,
    destino: elegida === null ? null : enJuego[elegida].destino.tipo,
  });

  if (elegida === null) {
    return null;
  }
  return resolverDestino(enJuego[elegida].destino);

  function resolverDestino(destino: Destino) {
    if (destino.tipo === "ia") {
      return null;
    }
    if (destino.tipo === "producto") {
      return { tipo: "producto", productId: destino.productId } as const;
    }
    return destino.tipo === "texto"
      ? ({ tipo: "texto", texto: destino.texto } as const)
      : ({
          tipo: "flujo",
          flowId: destino.flowId,
          flowTitle: input.flowTitleById.get(destino.flowId) ?? "",
        } as const);
  }
}

async function resolveFlowBranchForActiveProduct(input: {
  productNodeId: string;
  nodes: FlowBranchNode[];
  edges: FlowBranchEdge[];
  message: string;
  normalizedMessage: string;
  flowTitleById: Map<string, string>;
  candidateFlowIds: Set<string>;
  model?: string | null;
  aiDrivenFlows?: boolean;
}): Promise<{ flowId: string; flowTitle: string } | null> {
  const nodeById = new Map(input.nodes.map((n) => [n.id, n] as const));
  // Condiciones alcanzables hacia adelante desde el producto.
  const seen = new Set<string>();
  const conditions: FlowBranchNode[] = [];
  const visited = new Set<string>();
  const queue: string[] = [input.productNodeId];
  while (queue.length) {
    const current = queue.shift() as string;
    if (visited.has(current)) {
      continue;
    }
    visited.add(current);
    for (const edge of input.edges) {
      if (edge.source !== current || !edge.target || visited.has(edge.target)) {
        continue;
      }
      const target = nodeById.get(edge.target);
      if (target?.type === "condicion" && !seen.has(target.id)) {
        seen.add(target.id);
        conditions.push(target);
      }
      queue.push(edge.target);
    }
  }

  for (const cond of conditions) {
    const rules = Array.isArray(cond.data?.rules)
      ? (cond.data?.rules as Array<Record<string, unknown>>)
      : [];
    for (const rule of rules) {
      const actionEdge = input.edges.find(
        (e) => e.source === cond.id && e.sourceHandle === fbStr(rule.id),
      );
      const targetNode = actionEdge?.target ? nodeById.get(actionEdge.target) : undefined;
      // Solo nos interesan ramas cuya acción sea ejecutar un Flujo.
      if (targetNode?.type !== "flujo") {
        continue;
      }
      const flowId = fbStr(targetNode.data?.flowId);
      if (!flowId || !input.candidateFlowIds.has(flowId)) {
        continue;
      }

      const matchType = fbStr(rule.matchType);
      let matched = false;
      if (matchType === "exacta") {
        matched = fbStrArray(rule.keywords).some((kw) => normalizeText(kw) === input.normalizedMessage);
      } else if (matchType === "ia") {
        // Un afirmativo suelto ("Si", "Ok", "Dale"...) es CIEGO al contexto: no sabemos
        // a qué le está diciendo que sí el cliente (puede ser a otro tema que el bot
        // acaba de ofrecer, p.ej. poltronas). Antes esto disparaba la rama del producto
        // ACTIVO a ciegas. Ahora un afirmativo suelto NO dispara la rama: esa decisión la
        // toma el clasificador con HISTORIAL (selectFlowByAI) más abajo. La rama IA solo
        // coincide con contenido sustantivo (palabra del intent o juez LLM explícito).
        const intent = fbStr(rule.intent);
        const intentKeywords = extractIntentKeywords(intent);
        const hasIntentKeyword =
          intentKeywords.length > 0 && includesAny(input.normalizedMessage, intentKeywords);
        if (hasIntentKeyword) {
          // El mensaje trae contenido SUSTANTIVO del intent (p.ej. "si FOTOS" contiene "fotos"):
          // dispara la condición del producto activo, aunque empiece con un afirmativo. Antes
          // "si fotos" se trataba como "si" a secas → se saltaba la condición → caía en el
          // clasificador y disparaba el flujo de fotos de OTRO producto (lavacabezas en camillas).
          matched = true;
        } else if (looksAffirmative(input.normalizedMessage)) {
          // Un afirmativo suelto ("Si", "ok", "dale") normalmente se defería a selectFlowByAI
          // (el clasificador con historial). Con el motor IA-primero (aiDrivenFlows) ese
          // clasificador está APAGADO: si no arbitramos acá, el "Si" cae en la IA libre
          // (enviar_flujo), que se pasa y manda catálogos de más (p.ej. manicura en una charla
          // de camillas). La condición del producto ACTIVO es justo la que responde al
          // "¿te comparto fotos?" que el embudo acaba de ofrecer.
          if (!input.aiDrivenFlows) {
            matched = false;
          } else if (intentAcceptsAffirmative(intent)) {
            // La rama LISTA afirmativos ("Si, quiero ver fotos, ok, si por favor..."): un "Si"
            // coincide de forma DETERMINÍSTICA, sin juez LLM. El juez es un llamado a un modelo
            // que a veces devuelve NO (o falla) y hacía que el "Si" cayera en la IA libre → manicura
            // de vuelta, de forma INTERMITENTE. Determinístico = mismo resultado siempre.
            matched = true;
          } else {
            // La rama no lista afirmativos explícitos: recién ahí preguntamos al juez.
            matched = await evaluateIaIntentMatch({ intent, message: input.message, model: input.model });
          }
        } else {
          matched = await evaluateIaIntentMatch({ intent, message: input.message, model: input.model });
        }
      } else {
        matched = includesAny(
          input.normalizedMessage,
          fbStrArray(rule.keywords).map((kw) => normalizeText(kw)),
        );
      }

      if (matched) {
        return { flowId, flowTitle: input.flowTitleById.get(flowId) ?? "" };
      }
    }
  }
  return null;
}

/**
 * ¿El mensaje justifica CAMBIAR del producto activo a otro producto?
 *
 * Raíz medida (22-jul-2026, chat de camillas que terminó en lavacabezas): el matcher recalcula el
 * producto en CADA mensaje. Un mensaje de seguimiento con una palabra genérica —"silla",
 * "espaldar"— que el producto activo YA incluye hacía saltar el contexto a otro producto (el combo
 * de camillas incluye "silla auxiliar" y "espaldar", y "silla" hacía ganar al "Combo
 * Lavacabezas+Silla"). Resultado: el bot presentaba lavacabezas en una charla de camillas.
 *
 * Regla (validada con datos reales): solo se acepta el cambio si el mensaje trae al menos un token
 * que apunta al NUEVO producto y que NO está explicado por el nombre/descripción del producto
 * ACTIVO. "silla con espaldar" (explicado por el combo de camillas) NO cambia; "quiero un
 * lavacabezas" (token distintivo "lavacabezas") SÍ cambia. Erra a favor de MANTENER el activo: es
 * más seguro que saltar mal (la IA puede seguir conversando igual).
 */
function isProductSwitchJustified(input: {
  active: ActiveProductContext;
  next: { name: string; description: string | null };
  message: string;
}): boolean {
  const activeTokens = new Set(tokenize(`${input.active.productName} ${input.active.description ?? ""}`));
  const nextTokens = tokenize(`${input.next.name} ${input.next.description ?? ""}`);
  const messageTokens = tokenize(input.message);

  return messageTokens.some((token) => {
    const pointsToNext = nextTokens.some((nt) => nt === token || nt.includes(token) || token.includes(nt));
    if (!pointsToNext) {
      return false;
    }
    const explainedByActive = [...activeTokens].some((at) => at === token || at.includes(token) || token.includes(at));
    return !explainedByActive;
  });
}

/**
 * Aplica la pegajosidad: si hay un producto activo y el matcher propone OTRO producto sin evidencia
 * distintiva en el mensaje, se mantiene el activo (devuelve null = "sin match nuevo este turno", que
 * el motor ya maneja usando el activeProductContext).
 */
function applyActiveProductStickiness<T extends { productId: string; name: string; description: string | null }>(input: {
  rawMatchedProduct: T | null;
  activeProductContext: ActiveProductContext | null;
  message: string;
  agentId: string;
}): T | null {
  const { rawMatchedProduct, activeProductContext } = input;
  if (!rawMatchedProduct || !activeProductContext) {
    return rawMatchedProduct;
  }
  if (rawMatchedProduct.productId === activeProductContext.productId) {
    return rawMatchedProduct;
  }
  if (isProductSwitchJustified({ active: activeProductContext, next: rawMatchedProduct, message: input.message })) {
    return rawMatchedProduct;
  }
  if (process.env.NODE_ENV !== "production") {
    console.info("[agent-product-flow] sticky-product-kept", {
      agentId: input.agentId,
      active: activeProductContext.productName,
      proposed: rawMatchedProduct.name,
      message: input.message,
    });
  }
  return null;
}

/**
 * Candado de un-solo-producto para `enviar_flujo`, con señal CONFIABLE (títulos de flujo).
 *
 * Devuelve el set de flowIds que la IA PUEDE enviar cuando el producto activo es `activeProductName`:
 * los flujos cuyo título/intención contienen una palabra DISTINTIVA del producto activo (una que no
 * comparte con otros productos del agente), más el `followUpFlowId` del producto. Si el producto no
 * tiene ninguna palabra distintiva, devuelve `null` (no se puede acotar → NO se aplica candado).
 *
 * Reemplaza el intento anterior (lista blanca desde el GRAFO), que estaba viejo/incompleto y
 * bloqueaba envíos buenos (fotos reales del producto). Los títulos de los flujos son dato vivo.
 * Medido con datos reales: con producto activo "Combo Camillas" permite los 2 flujos de camillas y
 * bloquea el catálogo de manicura (el bug real); con "Lavacabezas" permite sus flujos (incl. fotos).
 */
export function resolveProductScopedFlowIds(input: {
  activeProductName: string;
  otherProductNames: string[];
  followUpFlowId?: string | null;
  flows: Array<{ id: string; title: string; intent?: string | null }>;
}): Set<string> | null {
  const mineTokens = tokenize(input.activeProductName);
  const otherTokens = new Set(input.otherProductNames.flatMap((name) => tokenize(name)));
  const distinctive = mineTokens.filter(
    (token) => ![...otherTokens].some((other) => other === token || other.includes(token) || token.includes(other)),
  );
  if (distinctive.length === 0) {
    return null;
  }

  const allowed = new Set<string>();
  const follow = input.followUpFlowId?.trim();
  if (follow) {
    allowed.add(follow);
  }
  for (const flow of input.flows) {
    const hay = tokenize(`${flow.title} ${flow.intent ?? ""}`);
    const belongsToActive = distinctive.some((d) => hay.some((h) => h === d || h.includes(d) || d.includes(h)));
    if (belongsToActive) {
      allowed.add(flow.id);
    }
  }
  return allowed;
}

export async function resolveAgentProductFlowReply(input: Parameters<typeof resolverRespuestaDeFlujos>[0]) {
  // Toda IA que se llame adentro (selector de flujos, condiciones) usa la clave de Claude de este negocio.
  return conNegocioDeIA(input.workspaceId, () => resolverRespuestaDeFlujos(input));
}

async function resolverRespuestaDeFlujos(input: {
  agentId: string;
  workspaceId: string;
  latestUserMessage: string | null;
  history?: ConversationLine[];
  includeOfficialApi: boolean;
  commercialContext?: CommercialConversationContext | null;
  activeProductContext?: ActiveProductContext | null;
  // Motor IA-primero (híbrido): cuando es true se CONSERVA lo determinístico —activación por
  // keyword (chatbot) y las condiciones cableadas Condición→Flujo—, pero se SALTA el
  // selectFlowByAI que ADIVINA un catálogo ante algo ambiguo (el que mandaba manicura). En ese
  // caso devuelve null para que la IA maneje el hueco con la tool enviar_flujo.
  aiDrivenFlows?: boolean;
  /** Apodos de los flujos que esta conversacion YA recibio, para no repetirlos. */
  flujosYaEnviados?: Set<string>;
}): Promise<ProductFlowResolution | null> {
  const latestText = input.latestUserMessage?.trim() || "";
  if (!latestText) {
    return null;
  }

  const normalizedLatestText = normalizeText(latestText);
  const commercialContext = input.commercialContext ?? null;
  const isAdvancedCommercialContext = Boolean(
    commercialContext &&
      (commercialContext.currentStage === "EXPOSICION" ||
        commercialContext.currentStage === "NEGOCIACION" ||
        commercialContext.currentStage === "ACUERDO" ||
        commercialContext.currentStage === "POSTVENTA" ||
        commercialContext.shownPrice ||
        commercialContext.shownProductMedia ||
        commercialContext.askedCityOrShipping ||
        commercialContext.presentedValue),
  );
  const looksLikePurchasePause =
    commercialContext?.objectionDetected ||
    includesAny(normalizedLatestText, [
      "manana",
      "luego",
      "despues",
      "mas tarde",
      "lo voy a pensar",
      "lo reviso",
      "estoy comparando",
      "no paso dinero",
      "no confio",
      "tengo dudas",
      "me da miedo",
    ].map((phrase) => normalizeText(phrase)));

  if (isAdvancedCommercialContext && looksLikePurchasePause) {
    return null;
  }

  const [agent, flowTargets] = await Promise.all([
    prisma.agent.findFirst({
      where: {
        id: input.agentId,
        workspaceId: input.workspaceId,
      },
      select: {
        trainingConfig: true,
        graph: true,
        model: true,
      },
    }),
    getCreatedFlowItems({
      workspaceId: input.workspaceId,
      includeOfficialApi: input.includeOfficialApi,
    }),
  ]);

  if (!agent || !flowTargets.length) {
    return null;
  }

  const training = parseAgentTrainingConfig(agent.trainingConfig) ?? defaultAgentTrainingConfig;
  const selectedFlowIds = new Set(training.knowledgeFlowIds);
  const selectedFlows = flowTargets.filter((flow) => selectedFlowIds.has(flow.id));
  // Agente V2: si el toggle "Consultar flujos" está apagado (enableFlowLookup=false),
  // NO hay candidatos -> el motor no dispara ningún flujo por coincidencia.
  // Si está activo pero no se seleccionó ninguno, se mantiene el comportamiento V1
  // ("vacío = todos") para no romper agentes existentes.
  const flowCandidates =
    training.enableFlowLookup === false
      ? []
      : selectedFlows.length > 0
        ? selectedFlows
        : flowTargets;
  const enabledChildFlowIds = new Set(
    input.activeProductContext?.followUpFlowId?.trim()
      ? [input.activeProductContext.followUpFlowId.trim()]
      : [],
  );
  // Agente V2: si "Consultar productos" está apagado, no consultamos el catálogo
  // del agente (evita el match de embudo y la llamada/ log innecesarios).
  const rawMatchedProduct =
    training.enableProductLookup === false
      ? null
      : (
          await consultProductsByAgent({
            agentId: input.agentId,
            query: latestText,
            limit: 3,
          })
        ).bestMatch;
  // Pegajosidad del producto activo: no saltar a otro producto por un token genérico que el
  // producto activo ya incluye (raíz medida del "lavacabezas en charla de camillas"). Si el cambio
  // no está justificado, se trata como "sin match nuevo" y se conserva el activeProductContext.
  const matchedProduct = applyActiveProductStickiness({
    rawMatchedProduct,
    activeProductContext: input.activeProductContext ?? null,
    message: latestText,
    agentId: input.agentId,
  });
  const candidateFlowIds = new Set(flowCandidates.map((flow) => flow.id));
  const availableFlowCandidates = flowCandidates.filter(
    (flow) => !flow.isChildFlow || enabledChildFlowIds.has(flow.id),
  );

  if (process.env.NODE_ENV !== "production") {
    console.info("[agent-product-flow] resolution-context", {
      agentId: input.agentId,
      hasActiveProductContext: Boolean(input.activeProductContext),
      activeProductFollowUpFlowId: input.activeProductContext?.followUpFlowId?.trim() || null,
      enabledChildFlowIds,
      matchedProduct: matchedProduct
        ? {
            productId: matchedProduct.productId,
            name: matchedProduct.name,
            followUpFlowId: matchedProduct.followUpFlowId,
          }
        : null,
      availableFlowTitles: availableFlowCandidates.map((flow) => flow.title),
    });
  }

  /*
    Las Condicion sueltas van PRIMERO.

    Son una regla escrita a mano: "si pregunta por camillas, manda el catalogo de camillas". Eso le
    gana al matcher de productos, que adivina por parecido de palabras y es el que ya nos hizo
    ofrecer un lavacabezas a una manicurista. Lo que el usuario dejo escrito manda.
  */
  {
    const graph = agent.graph as { nodes?: FlowBranchNode[]; edges?: FlowBranchEdge[] } | null;
    const graphNodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
    const graphEdges = Array.isArray(graph?.edges) ? graph.edges : [];
    if (graphNodes.length > 0) {
      const flowTitleById = new Map(flowTargets.map((flow) => [flow.id, flow.title] as const));
      const rama = await resolveGlobalConditionFlow({
        nodes: graphNodes,
        edges: graphEdges,
        message: latestText,
        normalizedMessage: normalizedLatestText,
        flowTitleById,
        // Una rama cableada a mano puede disparar su flujo este o no marcado en "Consultar flujos":
        // el usuario ya dijo cual quiere.
        candidateFlowIds: new Set(flowTargets.map((flow) => flow.id)),
        flujosYaEnviados: input.flujosYaEnviados,
        model: agent.model,
      });
      if (rama?.tipo === "producto") {
        /*
          Se activa el producto y se deja hablar a la IA con el embudo de ese producto.

          No se manda nada por nuestra cuenta: el usuario dijo "cuando digan esto, la charla es
          sobre este producto", no "mandale un archivo". Lo que sigue lo guia el embudo.
        */
        /*
          El producto se busca primero en el catalogo del agente y, si no esta, en el catalogo del
          negocio.

          Esa tabla se llena al PUBLICAR. Alex conecto la regla al nodo Producto, probo sin publicar
          y no paso nada: la regla se resolvia bien pero el producto no existia para el agente, asi
          que se caia en silencio y contestaba la IA de cero. El dibujo ya dice cual es; no tiene
          sentido no hacer nada por un paso administrativo.

          Sin publicar falta el embudo -apertura, calificacion, cierre-, que vive en la fila del
          agente: por eso queda anotado en el registro, para que se entienda por que el agente habla
          del producto pero no lo lleva por sus etapas.
        */
        const fila = await prisma.agentKnowledgeProduct
          .findFirst({
            where: { agentId: input.agentId, productId: rama.productId },
            include: { product: { include: { category: { select: { name: true } } } } },
          })
          .catch(() => null);

        const producto =
          fila?.product ??
          (await prisma.product
            .findUnique({
              where: { id: rama.productId },
              include: { category: { select: { name: true } } },
            })
            .catch(() => null));

        if (!fila && producto) {
          console.warn("[agent-product-flow] condicion-producto-sin-publicar", {
            agentId: input.agentId,
            producto: producto.name,
          });
        }

        if (producto) {
          console.log("[agent-product-flow] condicion-producto", {
            agentId: input.agentId,
            producto: producto.name,
          });
          return {
            steps: null,
            flowTitle: null,
            productName: producto.name,
            flowId: null,
            aiFollowUpEnabled: false,
            activeProductContext: {
              productId: producto.id,
              productName: producto.name,
              code: producto.code ?? null,
              slug: producto.slug ?? null,
              description: producto.description ?? null,
              price: producto.price ? producto.price.toString() : null,
              categoryName: producto.category?.name ?? null,
              instructions: fila?.instructions ?? null,
              followUpFlowId: fila?.followUpFlowId ?? null,
            },
          };
        }
      }

      if (rama?.tipo === "texto") {
        console.log("[agent-product-flow] condicion-global-texto", {
          agentId: input.agentId,
          texto: rama.texto.slice(0, 60),
        });
        return {
          steps: [{ kind: "text", content: rama.texto }],
          flowTitle: null,
          productName: null,
          flowId: null,
          // Es una repregunta nuestra: la IA no tiene que agregarle nada.
          aiFollowUpEnabled: false,
          activeProductContext: input.activeProductContext ?? null,
        };
      }
      if (rama?.tipo === "flujo") {
        const reply = await getFlowReply({
          workspaceId: input.workspaceId,
          flowId: rama.flowId,
          includeOfficialApi: input.includeOfficialApi,
        });
        if (reply?.steps?.length) {
          console.log("[agent-product-flow] condicion-global", {
            agentId: input.agentId,
            flowTitle: rama.flowTitle,
            flowId: rama.flowId,
          });
          return {
            steps: reply.steps,
            flowTitle: rama.flowTitle || null,
            productName: null,
            flowId: rama.flowId,
            aiFollowUpEnabled: reply.aiFollowUpEnabled,
            // No se activa ningun producto: el cliente pidio un catalogo, no eligio un producto.
            activeProductContext: input.activeProductContext ?? null,
          };
        }
      }
    }
  }

  // HOOK DETERMINÍSTICO de ramas Condición→Flujo: si hay un producto ACTIVO
  // (contexto de un turno previo) y el cliente cumple la condición de una rama
  // que termina en Flujo, disparamos ese flujo directo, sin pasar por la IA.
  const activeProductId =
    (matchedProduct?.productId ?? input.activeProductContext?.productId)?.trim() || "";
  if (activeProductId && flowCandidates.length > 0) {
    const graph = agent.graph as { nodes?: FlowBranchNode[]; edges?: FlowBranchEdge[] } | null;
    const graphNodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
    const graphEdges = Array.isArray(graph?.edges) ? graph.edges : [];
    const productNode = graphNodes.find(
      (n) => n.type === "producto" && fbStr(n.data?.productId) === activeProductId,
    );
    if (productNode) {
      const flowTitleById = new Map(flowTargets.map((flow) => [flow.id, flow.title] as const));
      const branch = await resolveFlowBranchForActiveProduct({
        productNodeId: productNode.id,
        nodes: graphNodes,
        edges: graphEdges,
        message: latestText,
        normalizedMessage: normalizedLatestText,
        flowTitleById,
        // Una rama Condición→Flujo está CABLEADA a mano por el usuario a un flujo concreto:
        // debe poder dispararlo esté o no marcado en "Consultar flujos". Antes se validaba
        // contra candidateFlowIds (solo los seleccionados), así que un flujo cableado pero no
        // seleccionado (p.ej. "Foto de combo de camilla") se descartaba y la IA improvisaba.
        candidateFlowIds: new Set(flowTargets.map((flow) => flow.id)),
        model: agent.model,
        aiDrivenFlows: input.aiDrivenFlows,
      });
      if (branch) {
        const reply = await getFlowReply({
          workspaceId: input.workspaceId,
          flowId: branch.flowId,
          includeOfficialApi: input.includeOfficialApi,
        });
        if (reply) {
          if (process.env.NODE_ENV !== "production") {
            console.info("[agent-product-flow] branch-flow-hit", {
              agentId: input.agentId,
              activeProductId,
              flowTitle: branch.flowTitle,
              flowId: branch.flowId,
            });
          }
          return {
            steps: reply.steps,
            flowTitle: branch.flowTitle || null,
            productName: input.activeProductContext?.productName ?? null,
            flowId: branch.flowId,
            aiFollowUpEnabled: reply.aiFollowUpEnabled,
            activeProductContext: input.activeProductContext ?? null,
          };
        }
      }
    }
  }

  // El matcher difuso global (bestFlow) SOLO debe disparar flujos por palabra clave
  // (tipo "chatbot"): son coincidencias exacta/contiene, predecibles. Los flujos
  // tipo "IA" NO se auto-disparan por similitud de texto —eso produce falsos
  // positivos como "que" ⊂ "pelu*que*ria" disparando SILLAS DE PELUQUERIA—; se
  // resuelven por comprensión (la IA con consultar_flujos) o por Condiciones de V2.
  // OJO: NO filtramos flowCandidates/candidateFlowIds; el hook de ramas Condición→Flujo
  // sigue viendo TODOS los flujos (incl. los IA cableados, p.ej. "Fotos combo camillas").
  const keywordFlowCandidates = flowCandidates.filter((flow) => flow.flowType === "chatbot");
  const matchedFlows = keywordFlowCandidates.length > 0
    ? await consultFlowsByWorkspace({
        workspaceId: input.workspaceId,
        includeOfficialApi: input.includeOfficialApi,
        query: latestText,
        limit: 3,
        allowedFlowIds: keywordFlowCandidates.map((flow) => flow.id),
        enabledChildFlowIds,
      })
    : null;

  if (matchedProduct) {
    const instructions = matchedProduct.instructions?.trim() || "";
    const activationMode = parseProductActivationMode(instructions);
    const isChatbotActivation = activationMode === "chatbot";
    const hasPriorSameProductContext =
      input.activeProductContext?.productId === matchedProduct.productId &&
      Boolean(input.activeProductContext?.followUpFlowId?.trim());
    const activeProductContext: ActiveProductContext = {
      productId: matchedProduct.productId,
      productName: matchedProduct.name,
      code: matchedProduct.code ?? null,
      slug: matchedProduct.slug ?? null,
      description: matchedProduct.description ?? null,
      price: matchedProduct.price ?? null,
      categoryName: matchedProduct.categoryName ?? null,
      instructions: matchedProduct.instructions ?? null,
      followUpFlowId: matchedProduct.followUpFlowId ?? null,
    };

    // Para productos con activacion CHATBOT (por palabras clave) el envio del
    // embudo es deterministico: si las palabras clave coinciden, enviamos el
    // flujo del producto de inmediato en la primera interaccion, sin esperar
    // un segundo turno. Los modos default/ia mantienen el enganche en dos turnos.
    const shouldResolveFunnelFlow = hasPriorSameProductContext || isChatbotActivation;

    if (!shouldResolveFunnelFlow) {
      // El producto matcheó (a menudo por su NOMBRE al escribir una palabra genérica: p.ej.
      // "lavacabezas" → "Combo Lavacabezas+Silla"), pero en modo default/ia NO debe secuestrar
      // el turno. Si hay un FLUJO de catálogo que corresponde a lo que pidió el cliente, ese
      // flujo GANA (muestra el catálogo) y NO activamos el embudo del producto. Así "lavacabezas"
      // muestra el catálogo en vez de arrancar la calificación del combo.
      // Con aiDrivenFlows NO adivinamos el catálogo con selectFlowByAI: eso es lo que mandaba el
      // producto equivocado (manicura). Se deja que la IA elija y mande con enviar_flujo.
      const iaFlowCandidatesForProduct = input.aiDrivenFlows
        ? []
        : availableFlowCandidates.filter((flow) => flow.flowType === "ia");
      if (iaFlowCandidatesForProduct.length > 0) {
        const selectedFlowId = await selectFlowByAI({
          flows: iaFlowCandidatesForProduct.map((flow) => ({ id: flow.id, title: flow.title, intent: flow.intent })),
          latestUserMessage: latestText,
          history: input.history ?? [],
        });
        if (selectedFlowId) {
          const reply = await getFlowReply({
            workspaceId: input.workspaceId,
            flowId: selectedFlowId,
            includeOfficialApi: input.includeOfficialApi,
          });
          if (reply) {
            const selectedFlow = flowTargets.find((flow) => flow.id === selectedFlowId);
            if (process.env.NODE_ENV !== "production") {
              console.info("[agent-product-flow] product-name-match-deferred-to-flow", {
                agentId: input.agentId,
                productName: matchedProduct.name,
                flowTitle: selectedFlow?.title ?? null,
                flowId: selectedFlowId,
              });
            }
            return {
              steps: reply.steps,
              flowTitle: selectedFlow?.title ?? null,
              productName: null,
              flowId: selectedFlowId,
              aiFollowUpEnabled: reply.aiFollowUpEnabled,
              // No activamos el producto: el cliente pidió el catálogo, no el combo.
              activeProductContext: null,
            };
          }
        }
      }

      if (process.env.NODE_ENV !== "production") {
        console.info("[agent-product-flow] follow-up blocked", {
          agentId: input.agentId,
          productId: matchedProduct.productId,
          productName: matchedProduct.name,
          hasPriorSameProductContext,
          priorActiveProductContext: input.activeProductContext
            ? {
                productId: input.activeProductContext.productId,
                productName: input.activeProductContext.productName,
                followUpFlowId: input.activeProductContext.followUpFlowId,
              }
            : null,
        });
      }

      return {
        steps: null,
        flowTitle: null,
        productName: matchedProduct.name,
        flowId: null,
        aiFollowUpEnabled: false,
        activeProductContext,
      };
    }

    // En modo chatbot habilitamos el flujo hijo del propio producto para que
    // sea elegible aunque sea la primera interaccion (no hay contexto previo).
    const productFollowUpFlowId = matchedProduct.followUpFlowId?.trim() || "";
    const productEnabledChildFlowIds = isChatbotActivation && productFollowUpFlowId
      ? new Set([...enabledChildFlowIds, productFollowUpFlowId])
      : enabledChildFlowIds;
    const productFlowCandidates = isChatbotActivation
      ? flowCandidates.filter((flow) => !flow.isChildFlow || productEnabledChildFlowIds.has(flow.id))
      : availableFlowCandidates;

    const flowTitles = productFlowCandidates.map((flow) => flow.title);
    // El bloque "REGLAS DE RAMIFICACION" (compilado desde los nodos Condición de V2)
    // contiene flujos CONDICIONALES que la IA dispara según la conversación. NUNCA
    // deben dispararse en el primer turno por la activación chatbot, así que los
    // excluimos del escaneo de referencias de embudo.
    const branchingIdx = instructions.indexOf("REGLAS DE RAMIFICACION");
    const sinRamificacion = branchingIdx >= 0 ? instructions.slice(0, branchingIdx) : instructions;

    /**
     * En la activacion por coincidencia solo cuenta el PASO 1.
     *
     * Antes se escaneaba el embudo entero: un /flujo escrito en "Dudas y objeciones" se disparaba
     * en el primer mensaje del cliente. Paso de verdad — el lead del anuncio recibia las fotos y
     * el precio antes de que nadie le preguntara el nombre, y las etapas 1 a 3 no ocurrian nunca.
     *
     * Un flujo puesto en el paso 4 significa "cuando lleguemos al paso 4". Los pasos siguientes
     * los dispara la IA con su herramienta cuando la conversacion llega ahi.
     */
    const inicioPaso2 = sinRamificacion.search(/^Paso 2\b/m);
    const funnelInstructions =
      isChatbotActivation && inicioPaso2 > 0 ? sinRamificacion.slice(0, inicioPaso2) : sinRamificacion;
    const references = extractFlowReferences(funnelInstructions, flowTitles);
    const flowByNormalizedTitle = new Map(flowTargets.map((flow) => [normalizeText(flow.title), flow]));
    const referencedFlowIds = references
      .map((reference) => flowByNormalizedTitle.get(normalizeText(reference.title))?.id)
      .filter((value): value is string => {
        if (typeof value !== "string") {
          return false;
        }

        return candidateFlowIds.has(value) || value === productFollowUpFlowId;
      });

    if (referencedFlowIds.length > 0) {
      if (process.env.NODE_ENV !== "production") {
        console.info("[agent-product-flow] referenced-flow-hit", {
          agentId: input.agentId,
          productName: matchedProduct.name,
          referencedFlowIds,
          selectedFlowId: referencedFlowIds[0],
        });
      }

      const reply = await getFlowReply({
        workspaceId: input.workspaceId,
        flowId: referencedFlowIds[0],
        includeOfficialApi: input.includeOfficialApi,
      });

      if (reply) {
        const referencedFlow = flowTargets.find((flow) => flow.id === referencedFlowIds[0]);
        return {
          steps: reply.steps,
          flowTitle: referencedFlow?.title ?? matchedProduct.name,
          productName: matchedProduct.name,
          flowId: referencedFlowIds[0],
          aiFollowUpEnabled: reply.aiFollowUpEnabled,
          activeProductContext,
        };
      }
    }

    // Fallback chatbot: si el embudo no referencia un flujo en su texto,
    // enviamos el "Flujo hijo del embudo" configurado para el producto.
    if (isChatbotActivation && productFollowUpFlowId) {
      const reply = await getFlowReply({
        workspaceId: input.workspaceId,
        flowId: productFollowUpFlowId,
        includeOfficialApi: input.includeOfficialApi,
      });

      if (reply) {
        if (process.env.NODE_ENV !== "production") {
          console.info("[agent-product-flow] chatbot-follow-up-flow-hit", {
            agentId: input.agentId,
            productName: matchedProduct.name,
            followUpFlowId: productFollowUpFlowId,
          });
        }

        const followUpFlow = flowTargets.find((flow) => flow.id === productFollowUpFlowId);
        return {
          steps: reply.steps,
          flowTitle: followUpFlow?.title ?? matchedProduct.name,
          productName: matchedProduct.name,
          flowId: productFollowUpFlowId,
          aiFollowUpEnabled: reply.aiFollowUpEnabled,
          activeProductContext,
        };
      }
    }

    return {
      steps: null,
      flowTitle: null,
      productName: matchedProduct.name,
      flowId: null,
      aiFollowUpEnabled: false,
      activeProductContext,
    };
  }

  const bestFlow = matchedFlows?.bestMatch;
  if (bestFlow) {
    const reply = await getFlowReply({
      workspaceId: input.workspaceId,
      flowId: bestFlow.flowId,
      includeOfficialApi: input.includeOfficialApi,
    });

    if (reply) {
      if (process.env.NODE_ENV !== "production") {
        console.info("[agent-product-flow] flow-hit", {
          agentId: input.agentId,
          flowTitle: bestFlow.title,
          flowId: bestFlow.flowId,
          sourceProduct: null,
        });
      }

      return {
        steps: reply.steps,
        flowTitle: bestFlow.title,
        productName: null,
        flowId: bestFlow.flowId,
        aiFollowUpEnabled: reply.aiFollowUpEnabled,
        activeProductContext: null,
      };
    }
  }

  // Paso 2: clasificador con IA + HISTORIAL para flujos tipo "IA".
  // En vez de similitud difusa (apagada para IA) o de un "Si" ciego en el hook de
  // ramas, un modelo decide —usando lo que el bot acaba de ofrecer (el historial)— si
  // el mensaje del cliente corresponde a la intención de algún flujo IA, y lo ejecuta.
  // Si no hay coincidencia clara responde "ninguno" y no dispara nada (sin falsos
  // positivos). Así un "Si" se resuelve según de qué se estaba hablando.
  // Con aiDrivenFlows NO corre este clasificador que adivina un flujo IA: es el otro punto donde
  // el motor elegía mal. Sin candidatos, no dispara y la IA maneja con enviar_flujo.
  const iaFlowCandidates = input.aiDrivenFlows
    ? []
    : availableFlowCandidates.filter((flow) => flow.flowType === "ia");
  if (iaFlowCandidates.length > 0) {
    const selectedFlowId = await selectFlowByAI({
      flows: iaFlowCandidates.map((flow) => ({ id: flow.id, title: flow.title, intent: flow.intent })),
      latestUserMessage: latestText,
      history: input.history ?? [],
    });

    if (selectedFlowId) {
      const reply = await getFlowReply({
        workspaceId: input.workspaceId,
        flowId: selectedFlowId,
        includeOfficialApi: input.includeOfficialApi,
      });

      if (reply) {
        const selectedFlow = flowTargets.find((flow) => flow.id === selectedFlowId);
        if (process.env.NODE_ENV !== "production") {
          console.info("[agent-product-flow] ai-flow-classifier-hit", {
            agentId: input.agentId,
            flowId: selectedFlowId,
            flowTitle: selectedFlow?.title ?? null,
          });
        }

        return {
          steps: reply.steps,
          flowTitle: selectedFlow?.title ?? null,
          productName: null,
          flowId: selectedFlowId,
          aiFollowUpEnabled: reply.aiFollowUpEnabled,
          activeProductContext: input.activeProductContext ?? null,
        };
      }
    }
  }

  return null;
}

export function buildActiveProductContextNote(activeProductContext: ActiveProductContext | null | undefined) {
  if (!activeProductContext) {
    return null;
  }

  const lines = [
    `Producto activo: ${activeProductContext.productName}`,
    activeProductContext.code ? `Código: ${activeProductContext.code}` : null,
    activeProductContext.slug ? `Slug: ${activeProductContext.slug}` : null,
    activeProductContext.categoryName ? `Categoría: ${activeProductContext.categoryName}` : null,
    activeProductContext.description ? `Descripción: ${activeProductContext.description}` : null,
    activeProductContext.price ? `Precio: ${activeProductContext.price}` : null,
    activeProductContext.instructions ? `Instrucción: ${activeProductContext.instructions}` : null,
    activeProductContext.followUpFlowId ? `Flujo hijo habilitado: ${activeProductContext.followUpFlowId}` : null,
  ].filter(Boolean);

  return lines.length > 0 ? `CONTEXTO DEL PRODUCTO ACTIVO\n- ${lines.join("\n- ")}` : null;
}

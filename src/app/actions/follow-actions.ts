"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { auth } from "@/auth";
import { requireClientWorkspaceAccess } from "@/lib/client-workspace-access";
import { getPrimaryWorkspaceForUser } from "@/lib/workspace";
import { headers } from "next/headers";
import { horaDeBogotaAUtc, validarFechaExacta } from "@/features/seguimientos/dominio/fecha-exacta";
import { armarAccionesDelChat, esArchivoPropio } from "@/features/seguimientos/dominio/acciones-del-chat";
import {
  cancelPendingFollowsByContact,
  cancelarSeguimientoPendiente,
  createFollow,
  createFollowRule,
  deleteFollowRule,
  editarSeguimientoPendiente,
  updateFollowRule,
  type FollowActionInput,
} from "@/features/seguimientos/services/follows";

const createFollowRuleSchema = z.object({
  name: z.string().trim().min(2, "Agrega un nombre").max(120),
  sourceType: z.enum(["FLOW", "PRODUCT", "TAG", "CRM_STAGE", "MANUAL", "AGENT_NODE"]),
  sourceId: z.string().trim().max(120).optional().default(""),
  channelId: z.string().trim().max(120).optional().default(""),
  timeType: z.enum(["MINUTES", "HOURS", "DAYS"]),
  timeValue: z.coerce.number().int().min(1, "El tiempo debe ser mayor a 0").max(9999),
  messageType: z.enum(["TEXT", "AUDIO", "IMAGE", "VIDEO", "DOC"]),
  content: z.string().trim().max(5000).optional().default(""),
  mediaUrl: z.string().trim().max(2048).optional().default(""),
  cancelOnActivity: z.coerce.boolean().optional().default(true),
  isActive: z.coerce.boolean().optional().default(true),
});

const followActionSchema = z.object({
  order: z.coerce.number().int().min(1).optional(),
  messageType: z.enum(["TEXT", "AUDIO", "IMAGE", "VIDEO", "DOC"]),
  content: z.string().trim().max(5000).optional().default(""),
  mediaUrl: z.string().trim().max(2048).optional().default(""),
});

const createFollowSchema = z.object({
  contactId: z.string().trim().min(1, "Contacto invalido"),
  name: z.string().trim().min(2, "Agrega un nombre").max(120).optional().default(""),
  followRuleId: z.string().trim().optional().default(""),
  channelId: z.string().trim().optional().default(""),
  timeType: z.enum(["MINUTES", "HOURS", "DAYS"]),
  timeValue: z.coerce.number().int().min(1, "El tiempo debe ser mayor a 0").max(9999),
  messageType: z.enum(["TEXT", "AUDIO", "IMAGE", "VIDEO", "DOC"]),
  content: z.string().trim().max(5000).optional().default(""),
  mediaUrl: z.string().trim().max(2048).optional().default(""),
  executeAt: z.string().trim().optional().default(""),
  cancelOnActivity: z.coerce.boolean().optional().default(true),
});

const cancelFollowSchema = z.object({
  contactId: z.string().trim().min(1, "Contacto invalido"),
  reason: z.string().trim().max(500).optional().default(""),
});

function normalizeFollowActionsFromFormData(formData: FormData) {
  const rawValue = formData.get("actions");
  const rawActions = typeof rawValue === "string" ? rawValue.trim() : "";

  if (!rawActions) {
    return null;
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawActions);
  } catch {
    return { error: "Revisa las acciones del seguimiento" } as const;
  }

  const parsed = z.array(followActionSchema).safeParse(parsedJson);
  if (!parsed.success) {
    return { error: "Revisa las acciones del seguimiento" } as const;
  }

  const actions: FollowActionInput[] = [];
  for (const [index, action] of parsed.data.entries()) {
    const content = action.content?.trim() ?? "";
    const mediaUrl = action.mediaUrl?.trim() ?? "";
    const normalized: FollowActionInput = {
      order: action.order ?? index + 1,
      messageType: action.messageType,
      content,
      mediaUrl,
    };

    if (normalized.messageType === "TEXT") {
      if (!content.trim()) {
        return { error: "Agrega contenido para el mensaje de texto" } as const;
      }
    } else if (!mediaUrl.trim()) {
      return { error: "Sube el archivo de cada acción multimedia" } as const;
    }

    actions.push(normalized);
  }

  if (!actions.length) {
    return { error: "Agrega al menos una acción" } as const;
  }

  return { actions } as const;
}

function buildFallbackActions(formData: FormData) {
  const messageType = String(formData.get("messageType") || "TEXT") as FollowActionInput["messageType"];
  return [
    {
      order: 1,
      messageType,
      content: String(formData.get("content") || "").trim(),
      mediaUrl: String(formData.get("mediaUrl") || "").trim(),
    },
  ] satisfies FollowActionInput[];
}

function isAllowedRole(role?: string | null) {
  return role === "ADMIN" || role === "CLIENTE" || role === "EMPLEADO";
}

export type CreateFollowRuleActionState =
  | { success: true; ruleId?: string; name: string; message: string }
  | { error: string; success?: false };

export type DeleteFollowRuleActionState =
  | { success: true; ruleId: string; name: string }
  | { error: string; success?: false };

export async function createFollowRuleAction(
  _prevState: CreateFollowRuleActionState,
  formData: FormData,
): Promise<CreateFollowRuleActionState> {
  const session = await auth();
  if (!session?.user?.id || !isAllowedRole(session.user.role)) {
    return { error: "No autorizado" };
  }
  await requireClientWorkspaceAccess("seguimientos");

  const membership = await getPrimaryWorkspaceForUser(session.user.id);
  if (!membership) {
    return { error: "Workspace no encontrado" };
  }

  const parsed = createFollowRuleSchema.safeParse({
    name: formData.get("name"),
    sourceType: formData.get("sourceType"),
    sourceId: formData.get("sourceId"),
    channelId: formData.get("channelId"),
    timeType: formData.get("timeType"),
    timeValue: formData.get("timeValue"),
    messageType: formData.get("messageType"),
    content: formData.get("content"),
    mediaUrl: formData.get("mediaUrl"),
    cancelOnActivity: formData.get("cancelOnActivity") === "on" || formData.get("cancelOnActivity") === "true",
    isActive: formData.has("isActive")
      ? formData.get("isActive") === "on" || formData.get("isActive") === "true"
      : undefined,
  });

  if (!parsed.success) {
    return { error: "Revisa los datos de la regla" };
  }

  const parsedActions = normalizeFollowActionsFromFormData(formData);
  const parsedActionsError = parsedActions?.error;
  if (parsedActionsError) {
    return { error: parsedActionsError };
  }

  const actions = parsedActions?.actions ?? buildFallbackActions(formData);
  const primaryAction = actions[0];
  const primaryContent = primaryAction.content?.trim() ?? "";
  const primaryMediaUrl = primaryAction.mediaUrl?.trim() ?? "";

  if (primaryAction.messageType === "TEXT" && !primaryContent.trim()) {
    return { error: "Agrega contenido para un mensaje de texto" };
  }

  if (primaryAction.messageType !== "TEXT" && !primaryMediaUrl.trim()) {
    return { error: "Sube el archivo de la acción multimedia" };
  }

  if (parsed.data.sourceType === "MANUAL") {
    if (!parsed.data.sourceId) {
      return { error: "Selecciona un contacto para el seguimiento manual" };
    }

    const follow = await createFollow({
      workspaceId: membership.workspace.id,
      contactId: parsed.data.sourceId,
      name: parsed.data.name,
      followRuleId: null,
      channelId: parsed.data.channelId || null,
      timeType: parsed.data.timeType,
      timeValue: parsed.data.timeValue,
      messageType: primaryAction.messageType,
      content: primaryAction.content || null,
      mediaUrl: primaryAction.mediaUrl || null,
      actions,
      cancelOnActivity: parsed.data.cancelOnActivity,
    });

    if (!follow) {
      return { error: "No se pudo programar el seguimiento" };
    }

    revalidatePath("/cliente/seguimientos");
    revalidatePath("/cliente/contactos");
    revalidatePath("/cliente/crm");
    revalidatePath("/cliente/flujos");

    return {
      success: true,
      name: parsed.data.name,
      message: "Seguimiento programado",
    };
  }

  const rule = await createFollowRule({
    workspaceId: membership.workspace.id,
    channelId: parsed.data.channelId || null,
    name: parsed.data.name,
    sourceType: parsed.data.sourceType,
    sourceId: parsed.data.sourceId || null,
    timeType: parsed.data.timeType,
    timeValue: parsed.data.timeValue,
    messageType: primaryAction.messageType,
    content: primaryAction.content || null,
    mediaUrl: primaryAction.mediaUrl || null,
    actions,
    cancelOnActivity: parsed.data.cancelOnActivity,
    isActive: parsed.data.isActive,
  });

  if (!rule) {
    return { error: "No se pudo guardar la regla" };
  }

  revalidatePath("/cliente/seguimientos");
  revalidatePath("/cliente/contactos");
  revalidatePath("/cliente/crm");
  revalidatePath("/cliente/flujos");

  return {
    success: true,
    ruleId: rule.id,
    name: rule.name,
    message: `Regla "${rule.name}" guardada`,
  };
}

export async function updateFollowRuleAction(
  _prevState: CreateFollowRuleActionState,
  formData: FormData,
): Promise<CreateFollowRuleActionState> {
  const session = await auth();
  if (!session?.user?.id || !isAllowedRole(session.user.role)) {
    return { error: "No autorizado" };
  }
  await requireClientWorkspaceAccess("seguimientos");

  const membership = await getPrimaryWorkspaceForUser(session.user.id);
  if (!membership) {
    return { error: "Workspace no encontrado" };
  }

  const followRuleId = String(formData.get("followRuleId") || "").trim();
  if (!followRuleId) {
    return { error: "Regla invalida" };
  }

  const parsed = createFollowRuleSchema.safeParse({
    name: formData.get("name"),
    sourceType: formData.get("sourceType"),
    sourceId: formData.get("sourceId"),
    channelId: formData.get("channelId"),
    timeType: formData.get("timeType"),
    timeValue: formData.get("timeValue"),
    messageType: formData.get("messageType"),
    content: formData.get("content"),
    mediaUrl: formData.get("mediaUrl"),
    cancelOnActivity: formData.get("cancelOnActivity") === "on" || formData.get("cancelOnActivity") === "true",
    isActive: formData.has("isActive")
      ? formData.get("isActive") === "on" || formData.get("isActive") === "true"
      : undefined,
  });

  if (!parsed.success) {
    return { error: "Revisa los datos de la regla" };
  }

  if (parsed.data.sourceType === "MANUAL") {
    return { error: "Una regla no puede tener origen manual" };
  }

  const parsedActions = normalizeFollowActionsFromFormData(formData);
  const parsedActionsError = parsedActions?.error;
  if (parsedActionsError) {
    return { error: parsedActionsError };
  }

  const actions = parsedActions?.actions ?? buildFallbackActions(formData);
  const primaryAction = actions[0];
  const primaryContent = primaryAction.content?.trim() ?? "";
  const primaryMediaUrl = primaryAction.mediaUrl?.trim() ?? "";

  if (primaryAction.messageType === "TEXT" && !primaryContent.trim()) {
    return { error: "Agrega contenido para un mensaje de texto" };
  }

  if (primaryAction.messageType !== "TEXT" && !primaryMediaUrl.trim()) {
    return { error: "Sube el archivo de la acción multimedia" };
  }

  const rule = await updateFollowRule({
    workspaceId: membership.workspace.id,
    followRuleId,
    channelId: parsed.data.channelId || null,
    name: parsed.data.name,
    sourceType: parsed.data.sourceType,
    sourceId: parsed.data.sourceId || null,
    timeType: parsed.data.timeType,
    timeValue: parsed.data.timeValue,
    messageType: primaryAction.messageType,
    content: primaryAction.content || null,
    mediaUrl: primaryAction.mediaUrl || null,
    actions,
    cancelOnActivity: parsed.data.cancelOnActivity,
    isActive: parsed.data.isActive,
  });

  if (!rule) {
    return { error: "No se pudo actualizar la regla" };
  }

  revalidatePath("/cliente/seguimientos");
  revalidatePath("/cliente/contactos");
  revalidatePath("/cliente/crm");
  revalidatePath("/cliente/flujos");

  return {
    success: true,
    ruleId: rule.id,
    name: rule.name,
    message: `Regla "${rule.name}" actualizada`,
  };
}

export async function deleteFollowRuleAction(
  _prevState: DeleteFollowRuleActionState,
  formData: FormData,
): Promise<DeleteFollowRuleActionState> {
  const session = await auth();
  if (!session?.user?.id || !isAllowedRole(session.user.role)) {
    return { error: "No autorizado" };
  }
  await requireClientWorkspaceAccess("seguimientos");

  const membership = await getPrimaryWorkspaceForUser(session.user.id);
  if (!membership) {
    return { error: "Workspace no encontrado" };
  }

  const followRuleId = String(formData.get("followRuleId") || "").trim();
  const followRuleName = String(formData.get("followRuleName") || "").trim();
  if (!followRuleId) {
    return { error: "Regla invalida" };
  }

  const deletedId = await deleteFollowRule({
    workspaceId: membership.workspace.id,
    followRuleId,
  });

  if (!deletedId) {
    return { error: "No se pudo eliminar la regla" };
  }

  revalidatePath("/cliente/seguimientos");
  revalidatePath("/cliente/contactos");
  revalidatePath("/cliente/crm");
  revalidatePath("/cliente/flujos");

  return { success: true, ruleId: deletedId, name: followRuleName || "Regla" };
}

export async function createFollowAction(formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id || !isAllowedRole(session.user.role)) {
    return;
  }
  await requireClientWorkspaceAccess("seguimientos");

  const membership = await getPrimaryWorkspaceForUser(session.user.id);
  if (!membership) {
    return;
  }

  const parsed = createFollowSchema.safeParse({
    contactId: formData.get("contactId"),
    name: formData.get("name"),
    followRuleId: formData.get("followRuleId"),
    channelId: formData.get("channelId"),
    timeType: formData.get("timeType"),
    timeValue: formData.get("timeValue"),
    messageType: formData.get("messageType"),
    content: formData.get("content"),
    mediaUrl: formData.get("mediaUrl"),
    executeAt: formData.get("executeAt"),
    cancelOnActivity: formData.get("cancelOnActivity") === "on" || formData.get("cancelOnActivity") === "true",
  });

  if (!parsed.success) {
    return;
  }

  const parsedActions = normalizeFollowActionsFromFormData(formData);
  const parsedActionsError = parsedActions?.error;
  if (parsedActionsError) {
    return;
  }

  const actions = parsedActions?.actions ?? buildFallbackActions(formData);
  const primaryAction = actions[0];
  const primaryContent = primaryAction.content?.trim() ?? "";
  const primaryMediaUrl = primaryAction.mediaUrl?.trim() ?? "";

  if (primaryAction.messageType === "TEXT" && !primaryContent.trim()) {
    return;
  }

  if (primaryAction.messageType !== "TEXT" && !primaryMediaUrl.trim()) {
    return;
  }

  const follow = await createFollow({
    workspaceId: membership.workspace.id,
    contactId: parsed.data.contactId,
    name: parsed.data.name || null,
    followRuleId: parsed.data.followRuleId || null,
    channelId: parsed.data.channelId || null,
    timeType: parsed.data.timeType,
    timeValue: parsed.data.timeValue,
    messageType: primaryAction.messageType,
    content: primaryAction.content || null,
    mediaUrl: primaryAction.mediaUrl || null,
    actions,
    executeAt: parsed.data.executeAt ? new Date(parsed.data.executeAt) : null,
    cancelOnActivity: parsed.data.cancelOnActivity,
  });

  if (!follow) {
    return;
  }

  revalidatePath("/cliente/seguimientos");
  revalidatePath("/cliente/contactos");
  revalidatePath("/cliente/crm");
  revalidatePath("/cliente/chats");
}

const chatFollowUpSchema = z.object({
  contactId: z.string().trim().min(1),
  timeType: z.enum(["MINUTES", "HOURS", "DAYS"]),
  timeValue: z.coerce.number().int().min(1).max(9999),
  // Puede ir vacio si lleva una foto, un video, un PDF o una nota de voz (se revisa abajo).
  content: z.string().trim().max(5000),
  cancelOnActivity: z.boolean().optional().default(true),
  // 'YYYY-MM-DDTHH:mm' en hora de Colombia (input datetime-local). Si viene, manda sobre timeType/timeValue.
  fechaExacta: z.string().trim().optional(),
  // Ya subidos por el chat (upload-media / upload-audio). Salen como en WhatsApp (armarAccionesDelChat).
  adjuntos: z
    .array(z.object({ tipo: z.enum(["IMAGE", "VIDEO", "DOC", "AUDIO"]), url: z.string().trim().min(1).max(2000) }))
    .max(5)
    .optional()
    .default([]),
});

/** Nuestros dominios: el de este pedido, el configurado y los dos conocidos. */
async function hostsPropios(): Promise<Set<string>> {
  const hosts = new Set(["crm.magilus.com", "app.aizenbot.com"]);
  try {
    const encabezados = await headers();
    for (const nombre of ["x-forwarded-host", "host"]) {
      const valor = encabezados.get(nombre)?.split(",")[0]?.trim().toLowerCase();
      if (valor) hosts.add(valor);
    }
  } catch {
    // Fuera de un pedido: quedan los conocidos.
  }
  try {
    const configurada = process.env.NEXT_PUBLIC_APP_URL?.trim();
    if (configurada) hosts.add(new URL(configurada).host.toLowerCase());
  } catch {
    // Mal escrita: se ignora.
  }
  return hosts;
}

export type ChatFollowUpInput = z.input<typeof chatFollowUpSchema>;

/**
 * Agenda un seguimiento para ESTE contacto desde el chat, sin ir al modulo de Seguimientos.
 *
 * Usa el mismo motor que el resto (createFollow), asi que se cancela solo si el cliente responde
 * (cancelOnActivity) y se ve en Seguimientos como cualquier otro. Es una accion MANUAL de la
 * asesora: no lo agenda nadie automaticamente.
 */
export async function createChatFollowUpAction(
  input: ChatFollowUpInput,
): Promise<{ ok: true; executeAt: string } | { error: string }> {
  const session = await auth();
  if (!session?.user?.id || !isAllowedRole(session.user.role)) {
    return { error: "No autorizado" };
  }
  // Se gatea con "chats": lo usa la asesora desde la conversacion, no desde el modulo.
  await requireClientWorkspaceAccess("chats");

  const parsed = chatFollowUpSchema.safeParse(input);
  if (!parsed.success) {
    return { error: "Escribe el mensaje y cuándo enviarlo." };
  }
  const propios = await hostsPropios();
  if (parsed.data.adjuntos.some((adjunto) => !esArchivoPropio(adjunto.url, propios))) {
    return { error: "Un archivo adjunto no se subió bien. Quítalo y vuelve a adjuntarlo." };
  }
  if (parsed.data.content.length < 2 && parsed.data.adjuntos.length === 0) {
    return { error: "Escribe el mensaje o adjunta una foto, un video, un PDF o un audio." };
  }
  const acciones = armarAccionesDelChat(parsed.data.content, parsed.data.adjuntos);
  const primera = acciones[0];

  const membership = await getPrimaryWorkspaceForUser(session.user.id);
  if (!membership) {
    return { error: "Workspace no encontrado" };
  }

  let fechaExacta: Date | null = null;
  if (parsed.data.fechaExacta) {
    const fecha = horaDeBogotaAUtc(parsed.data.fechaExacta);
    const ahora = new Date();
    // 2 minutos de holgura: la asesora pudo tardar en apretar Agendar despues de elegir la hora.
    const validacion = fecha ? validarFechaExacta(fecha, ahora, 2 * 60_000) : null;
    if (!fecha || !validacion || !validacion.ok) {
      return {
        error:
          validacion && !validacion.ok && validacion.motivo === "muy lejana"
            ? "Escoge una fecha dentro de los próximos 90 días"
            : "Escoge una fecha y hora que todavía no haya pasado",
      };
    }
    fechaExacta = fecha;
  }
  // Con fecha exacta, timeType/timeValue quedan solo como dato informativo (minutos que faltan).
  const minutosQueFaltan = fechaExacta
    ? Math.max(1, Math.ceil((fechaExacta.getTime() - Date.now()) / 60_000))
    : null;

  const follow = await createFollow({
    workspaceId: membership.workspace.id,
    contactId: parsed.data.contactId,
    name: "Seguimiento desde el chat",
    followRuleId: null,
    channelId: null,
    timeType: fechaExacta ? "MINUTES" : parsed.data.timeType,
    timeValue: minutosQueFaltan ?? parsed.data.timeValue,
    messageType: primera.messageType,
    content: primera.content || null,
    mediaUrl: primera.mediaUrl || null,
    actions: acciones,
    executeAt: fechaExacta,
    cancelOnActivity: parsed.data.cancelOnActivity ?? true,
  });

  if (!follow) {
    return { error: "No se pudo agendar el seguimiento" };
  }

  revalidatePath("/cliente/seguimientos");
  revalidatePath("/cliente/chats");

  const executeAt = follow.executeAt instanceof Date ? follow.executeAt.toISOString() : String(follow.executeAt ?? "");
  return { ok: true, executeAt };
}

/** Cancela UN seguimiento pendiente desde "Ver seguimientos" del chat. */
export async function cancelarSeguimientoDelChatAction(followId: string): Promise<{ ok: true } | { error: string }> {
  const session = await auth();
  if (!session?.user?.id || !isAllowedRole(session.user.role)) {
    return { error: "No autorizado" };
  }
  await requireClientWorkspaceAccess("chats");
  const id = typeof followId === "string" ? followId.trim() : "";
  if (!id || id.length > 64) {
    return { error: "Seguimiento no encontrado" };
  }
  const membership = await getPrimaryWorkspaceForUser(session.user.id);
  if (!membership) {
    return { error: "Workspace no encontrado" };
  }
  const nombre = session.user.name?.trim() || "una asesora";
  const cancelado = await cancelarSeguimientoPendiente({
    workspaceId: membership.workspace.id,
    followId: id,
    reason: `Cancelado desde el chat por ${nombre}`,
  });
  if (!cancelado) {
    return { error: "Ese seguimiento ya salió o ya estaba cancelado" };
  }
  revalidatePath("/cliente/seguimientos");
  return { ok: true };
}

/** Edita UN seguimiento pendiente (texto y hora) desde "Ver seguimientos" del chat. `fechaExacta` es la hora de Colombia (AAAA-MM-DDTHH:mm). */
export async function editarSeguimientoDelChatAction(input: {
  followId: string;
  fechaExacta: string;
  texto: string | null;
}): Promise<{ ok: true; executeAt: string } | { error: string }> {
  const session = await auth();
  if (!session?.user?.id || !isAllowedRole(session.user.role)) {
    return { error: "No autorizado" };
  }
  await requireClientWorkspaceAccess("chats");
  const id = typeof input?.followId === "string" ? input.followId.trim() : "";
  if (!id || id.length > 64) {
    return { error: "Seguimiento no encontrado" };
  }
  const texto = typeof input.texto === "string" ? input.texto.trim() : null;
  if (texto !== null && (texto.length < 2 || texto.length > 5000)) {
    return { error: "Escribe el mensaje" };
  }
  const fecha = typeof input.fechaExacta === "string" ? horaDeBogotaAUtc(input.fechaExacta) : null;
  // 2 minutos de holgura: la asesora pudo tardar en apretar Guardar después de elegir la hora.
  const validacion = fecha ? validarFechaExacta(fecha, new Date(), 2 * 60_000) : null;
  if (!fecha || !validacion || !validacion.ok) {
    return {
      error:
        validacion && !validacion.ok && validacion.motivo === "muy lejana"
          ? "Escoge una fecha dentro de los próximos 90 días"
          : "Escoge una fecha y hora que todavía no haya pasado",
    };
  }
  const membership = await getPrimaryWorkspaceForUser(session.user.id);
  if (!membership) {
    return { error: "Workspace no encontrado" };
  }
  const resultado = await editarSeguimientoPendiente({ workspaceId: membership.workspace.id, followId: id, executeAt: fecha, texto });
  if (resultado === "no-esta-pendiente") {
    return { error: "Ese seguimiento ya salió o ya estaba cancelado" };
  }
  if (resultado === "sin-texto") {
    return { error: "Este seguimiento no lleva texto para cambiar" };
  }
  revalidatePath("/cliente/seguimientos");
  return { ok: true, executeAt: fecha.toISOString() };
}

export async function cancelFollowsByContactAction(formData: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user?.id || !isAllowedRole(session.user.role)) {
    return;
  }
  await requireClientWorkspaceAccess("seguimientos");

  const membership = await getPrimaryWorkspaceForUser(session.user.id);
  if (!membership) {
    return;
  }

  const parsed = cancelFollowSchema.safeParse({
    contactId: formData.get("contactId"),
    reason: formData.get("reason"),
  });

  if (!parsed.success) {
    return;
  }

  const result = await cancelPendingFollowsByContact({
    workspaceId: membership.workspace.id,
    contactId: parsed.data.contactId,
    reason: parsed.data.reason || "Cancelado por actividad",
  });

  revalidatePath("/cliente/seguimientos");
  revalidatePath("/cliente/contactos");
  revalidatePath("/cliente/crm");
  revalidatePath("/cliente/chats");

  void result.cancelled;
}

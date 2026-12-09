"use server";

import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createPasswordResetToken } from "@/lib/email-verification";
import { sendEmployeeInviteEmail } from "@/lib/mailer";
import { getPublicBaseUrl } from "@/lib/app-url";
import { prisma } from "@/lib/prisma";
import { requireClientWorkspaceAccess } from "@/lib/client-workspace-access";
import { defaultClientEmployeeModuleKeys, sanitizeClientModuleAccess } from "@/lib/client-workspace-modules";

const teamBasePath = "/cliente/equipo";

const employeeIdentitySchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().transform((value) => value.toLowerCase()),
});

const memberIdSchema = z.object({
  memberId: z.string().min(1),
});

function redirectWithMessage(kind: "ok" | "error", message: string): never {
  redirect(`${teamBasePath}?${kind}=${encodeURIComponent(message)}`);
}

function getSelectedModules(formData: FormData) {
  return sanitizeClientModuleAccess(formData.getAll("modules"));
}

async function sendInvite(input: {
  userId: string;
  email: string;
  name: string | null;
  workspaceName: string;
}) {
  const baseUrl = getPublicBaseUrl();
  if (!baseUrl) {
    throw new Error("Falta configurar AUTH_URL, NEXTAUTH_URL o NEXT_PUBLIC_SITE_URL");
  }

  const token = await createPasswordResetToken(input.userId, input.email);
  const inviteUrl = `${baseUrl}/reset-password?token=${encodeURIComponent(token)}`;

  await sendEmployeeInviteEmail({
    to: input.email,
    name: input.name ?? "",
    workspaceName: input.workspaceName,
    inviteUrl,
  });
}

async function requireTeamOwner() {
  return requireClientWorkspaceAccess("client_team", { ownerOnly: true });
}

export async function clientInviteEmployeeAction(formData: FormData): Promise<void> {
  const access = await requireTeamOwner();
  const parsed = employeeIdentitySchema.safeParse({
    name: formData.get("name"),
    email: formData.get("email"),
  });

  if (!parsed.success) {
    redirectWithMessage("error", "Datos del empleado invalidos");
  }

  const modules = getSelectedModules(formData);
  const { name, email } = parsed.data;
  const existingUser = await prisma.user.findUnique({
    where: { email },
    select: {
      id: true,
      role: true,
      workspaceMemberships: {
        select: {
          id: true,
          workspaceId: true,
          isActive: true,
        },
      },
    },
  });

  if (existingUser) {
    if (existingUser.role !== "EMPLEADO") {
      redirectWithMessage("error", "Ese correo ya pertenece a otro tipo de usuario");
    }

    const sameWorkspaceMembership = existingUser.workspaceMemberships.find(
      (membership) => membership.workspaceId === access.workspaceId,
    );

    if (!sameWorkspaceMembership) {
      redirectWithMessage("error", "Ese empleado ya pertenece a otro negocio");
    }

    if (sameWorkspaceMembership.isActive) {
      redirectWithMessage("error", "Ese empleado ya esta activo en tu equipo");
    }

    await prisma.$transaction([
      prisma.user.update({
        where: { id: existingUser.id },
        data: { name, role: "EMPLEADO" },
      }),
      prisma.workspaceMember.update({
        where: { id: sameWorkspaceMembership.id },
        data: {
          role: "AGENT",
          moduleAccess: modules,
          isActive: true,
          deactivatedAt: null,
          invitedAt: new Date(),
        },
      }),
    ]);

    try {
      await sendInvite({
        userId: existingUser.id,
        email,
        name,
        workspaceName: access.workspaceName,
      });
    } catch (error) {
      console.error("No se pudo reenviar la invitacion al empleado:", error);
      revalidatePath(teamBasePath);
      redirectWithMessage("error", "Empleado reactivado, pero no se pudo enviar el correo");
    }

    revalidatePath(teamBasePath);
    redirectWithMessage("ok", "Empleado reactivado e invitacion enviada");
  }

  const hashedPassword = await bcrypt.hash(randomUUID().replace(/-/g, ""), 12);
  const created = await prisma.user.create({
    data: {
      name,
      email,
      password: hashedPassword,
      role: "EMPLEADO",
      workspaceMemberships: {
        create: {
          workspaceId: access.workspaceId,
          role: "AGENT",
          moduleAccess: modules,
          isActive: true,
          invitedAt: new Date(),
        },
      },
    },
    select: {
      id: true,
      name: true,
      email: true,
    },
  });

  try {
    await sendInvite({
      userId: created.id,
      email: created.email,
      name: created.name,
      workspaceName: access.workspaceName,
    });
  } catch (error) {
    console.error("No se pudo enviar la invitacion al empleado:", error);
    revalidatePath(teamBasePath);
    redirectWithMessage("error", "Empleado creado, pero no se pudo enviar el correo");
  }

  revalidatePath(teamBasePath);
  redirectWithMessage("ok", "Empleado invitado");
}

export async function clientUpdateEmployeeModulesAction(formData: FormData): Promise<void> {
  const access = await requireTeamOwner();
  const parsed = memberIdSchema.safeParse({
    memberId: formData.get("memberId"),
  });

  if (!parsed.success) {
    redirectWithMessage("error", "Empleado invalido");
  }

  const modules = getSelectedModules(formData);
  const result = await prisma.workspaceMember.updateMany({
    where: {
      id: parsed.data.memberId,
      workspaceId: access.workspaceId,
      role: "AGENT",
      user: { role: "EMPLEADO" },
    },
    data: {
      moduleAccess: modules,
    },
  });

  if (result.count === 0) {
    redirectWithMessage("error", "Empleado no encontrado");
  }

  revalidatePath(teamBasePath);
  redirectWithMessage("ok", "Permisos actualizados");
}

export async function clientDeactivateEmployeeAction(formData: FormData): Promise<void> {
  const access = await requireTeamOwner();
  const parsed = memberIdSchema.safeParse({
    memberId: formData.get("memberId"),
  });

  if (!parsed.success) {
    redirectWithMessage("error", "Empleado invalido");
  }

  const result = await prisma.workspaceMember.updateMany({
    where: {
      id: parsed.data.memberId,
      workspaceId: access.workspaceId,
      role: "AGENT",
      user: { role: "EMPLEADO" },
    },
    data: {
      isActive: false,
      deactivatedAt: new Date(),
    },
  });

  if (result.count === 0) {
    redirectWithMessage("error", "Empleado no encontrado");
  }

  revalidatePath(teamBasePath);
  redirectWithMessage("ok", "Empleado desactivado");
}

export async function clientReactivateEmployeeAction(formData: FormData): Promise<void> {
  const access = await requireTeamOwner();
  const parsed = memberIdSchema.safeParse({
    memberId: formData.get("memberId"),
  });

  if (!parsed.success) {
    redirectWithMessage("error", "Empleado invalido");
  }

  const result = await prisma.workspaceMember.updateMany({
    where: {
      id: parsed.data.memberId,
      workspaceId: access.workspaceId,
      role: "AGENT",
      user: { role: "EMPLEADO" },
    },
    data: {
      isActive: true,
      deactivatedAt: null,
    },
  });

  if (result.count === 0) {
    redirectWithMessage("error", "Empleado no encontrado");
  }

  revalidatePath(teamBasePath);
  redirectWithMessage("ok", "Empleado reactivado");
}

const eliminarSchema = z.object({
  memberId: z.string().min(1),
  destinoUserId: z.string().min(1),
});

/**
 * Elimina a una persona del equipo y le pasa sus chats a otra que este activa (Alex, 09-dic-2026).
 *
 * Se borra la MEMBRESIA, no el usuario: sus mensajes, notas e historial siguen firmados con su
 * nombre, y si un dia vuelve basta con invitarla otra vez. Sin membresia no entra al negocio.
 *
 * Los chats asignados (los dos canales: el de WhatsApp por QR y el de la API oficial) pasan a la
 * persona elegida ANTES de borrar: si no, quedarian a nombre de alguien que ya no los puede ver.
 */
export async function clientEliminarPersonaDelEquipoAction(formData: FormData): Promise<void> {
  const access = await requireTeamOwner();
  const parsed = eliminarSchema.safeParse({
    memberId: formData.get("memberId"),
    destinoUserId: formData.get("destinoUserId"),
  });
  if (!parsed.success) {
    redirectWithMessage("error", "Elige a quién le pasan sus chats");
  }

  const miembro = await prisma.workspaceMember.findFirst({
    where: {
      id: parsed.data.memberId,
      workspaceId: access.workspaceId,
      role: "AGENT",
      user: { role: "EMPLEADO" },
    },
    select: { id: true, userId: true, user: { select: { name: true, email: true } } },
  });
  if (!miembro) {
    redirectWithMessage("error", "Empleado no encontrado");
  }

  const destino = parsed.data.destinoUserId;
  if (destino === miembro.userId) {
    redirectWithMessage("error", "Sus chats tienen que pasar a otra persona");
  }
  const destinoValido =
    destino === (access.workspaceOwnerId ?? access.userId) ||
    (await prisma.workspaceMember.count({
      where: { workspaceId: access.workspaceId, userId: destino, isActive: true, acceptedAt: { not: null } },
    })) > 0;
  if (!destinoValido) {
    redirectWithMessage("error", "La persona elegida no está activa en el equipo");
  }

  const [chats, chatsOficiales] = await prisma.$transaction([
    prisma.conversation.updateMany({
      where: { workspaceId: access.workspaceId, assignedToUserId: miembro.userId },
      data: { assignedToUserId: destino },
    }),
    prisma.officialApiConversation.updateMany({
      where: { config: { workspaceId: access.workspaceId }, assignedToUserId: miembro.userId },
      data: { assignedToUserId: destino },
    }),
    prisma.workspaceMember.delete({ where: { id: miembro.id } }),
  ]);

  const pasados = chats.count + chatsOficiales.count;
  const nombre = miembro.user.name ?? miembro.user.email;
  revalidatePath(teamBasePath);
  redirectWithMessage(
    "ok",
    pasados > 0 ? `Se eliminó a ${nombre}. Sus ${pasados} chats pasaron a la persona elegida.` : `Se eliminó a ${nombre}.`,
  );
}

/**
 * Promueve un empleado a ADMINISTRADOR del negocio (acceso total, sin restriccion de modulos).
 *
 * OJO: esto sube al usuario a rol ADMIN de la aplicacion, no solo "todo el negocio": le abre el
 * area /admin (catalogo, configuracion, permisos, usuarios). Por eso la accion es SOLO del dueno
 * (requireTeamOwner) y en la UI se confirma antes. Es reversible con clientDemoteAdminAction.
 */
export async function clientPromoteEmployeeToAdminAction(formData: FormData): Promise<void> {
  const access = await requireTeamOwner();
  const parsed = memberIdSchema.safeParse({
    memberId: formData.get("memberId"),
  });

  if (!parsed.success) {
    redirectWithMessage("error", "Empleado invalido");
  }

  const member = await prisma.workspaceMember.findFirst({
    where: {
      id: parsed.data.memberId,
      workspaceId: access.workspaceId,
      role: "AGENT",
      user: { role: "EMPLEADO" },
    },
    select: { id: true, userId: true },
  });

  if (!member) {
    redirectWithMessage("error", "Empleado no encontrado");
  }

  // Los dos cambios van juntos: el rol del usuario (acceso a la app) y el de su membresia
  // (como se lista y se resuelve el acceso dentro del negocio).
  await prisma.$transaction([
    prisma.user.update({ where: { id: member.userId }, data: { role: "ADMIN" } }),
    prisma.workspaceMember.update({ where: { id: member.id }, data: { role: "ADMIN" } }),
  ]);

  revalidatePath(teamBasePath);
  redirectWithMessage("ok", "Ahora es administrador");
}

/** Revierte un administrador a empleado con modulos. Solo el dueno. */
export async function clientDemoteAdminToEmployeeAction(formData: FormData): Promise<void> {
  const access = await requireTeamOwner();
  const parsed = memberIdSchema.safeParse({
    memberId: formData.get("memberId"),
  });

  if (!parsed.success) {
    redirectWithMessage("error", "Administrador invalido");
  }

  const member = await prisma.workspaceMember.findFirst({
    where: {
      id: parsed.data.memberId,
      workspaceId: access.workspaceId,
      role: "ADMIN",
      user: { role: "ADMIN" },
    },
    select: { id: true, userId: true },
  });

  if (!member) {
    redirectWithMessage("error", "Administrador no encontrado");
  }

  // Al bajarlo queda como empleado con los modulos por defecto; el dueno los ajusta despues.
  await prisma.$transaction([
    prisma.user.update({ where: { id: member.userId }, data: { role: "EMPLEADO" } }),
    prisma.workspaceMember.update({
      where: { id: member.id },
      data: { role: "AGENT", moduleAccess: [...defaultClientEmployeeModuleKeys] },
    }),
  ]);

  revalidatePath(teamBasePath);
  redirectWithMessage("ok", "Ahora es empleado");
}

export async function clientResendEmployeeInviteAction(formData: FormData): Promise<void> {
  const access = await requireTeamOwner();
  const parsed = memberIdSchema.safeParse({
    memberId: formData.get("memberId"),
  });

  if (!parsed.success) {
    redirectWithMessage("error", "Empleado invalido");
  }

  const member = await prisma.workspaceMember.findFirst({
    where: {
      id: parsed.data.memberId,
      workspaceId: access.workspaceId,
      role: "AGENT",
      isActive: true,
      user: { role: "EMPLEADO" },
    },
    select: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
        },
      },
    },
  });

  if (!member) {
    redirectWithMessage("error", "Empleado no encontrado");
  }

  try {
    await sendInvite({
      userId: member.user.id,
      email: member.user.email,
      name: member.user.name,
      workspaceName: access.workspaceName,
    });
  } catch (error) {
    console.error("No se pudo reenviar la invitacion al empleado:", error);
    redirectWithMessage("error", "No se pudo enviar el correo");
  }

  revalidatePath(teamBasePath);
  redirectWithMessage("ok", "Invitacion reenviada");
}

import { NextResponse } from "next/server";

import { auth } from "@/auth";
import { leerFotoFabrica } from "@/lib/factory-status-db";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

/*
  Estado de la fábrica para /admin/fabrica. Solo lee. Solo ADMIN, con el rol leído de la BASE (igual que el
  layout de /admin). Responde 401/403 en JSON en vez de redirigir.
*/
export async function GET() {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) {
    return NextResponse.json({ ok: false, error: "Sin sesión." }, { status: 401 });
  }
  const usuario = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
  if (usuario?.role !== "ADMIN") {
    return NextResponse.json({ ok: false, error: "Sin permiso." }, { status: 403 });
  }

  try {
    const estado = await leerFotoFabrica();
    return NextResponse.json({ ok: true, estado }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[admin-fabrica] no se pudo leer el estado", error);
    return NextResponse.json({ ok: false, error: "No se pudo leer el estado." }, { status: 500 });
  }
}

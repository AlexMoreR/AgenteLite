import { NextResponse } from "next/server";

import { guardarCorridas } from "@/features/tableros-inteligentes/services/consumo-claude";
import { SIN_CACHE, contextoDelPedido, respuestaDeError, sinClave } from "../tablero/autenticar";

export const dynamic = "force-dynamic";

/*
  POST /api/trabajador/consumo — el Coordinador manda en lotes (hasta 200) lo que consumió Claude en cada corrida
  (T-587, paso 2). Misma clave que el latido (Bearer aizen_trab_...). Cuerpo: { filas: [...] }. Responde
  { ok, guardadas, rechazadas }; una fila repetida (mismo idCorrida) no se duplica.
*/
export async function POST(request: Request) {
  const contexto = await contextoDelPedido(request);
  if (!contexto) return sinClave();
  try {
    const cuerpo = await request.json().catch(() => null);
    const guardado = await guardarCorridas(contexto, cuerpo?.filas);
    return NextResponse.json({ ok: true, ...guardado }, { headers: SIN_CACHE });
  } catch (fallo) {
    return respuestaDeError(fallo);
  }
}

export function GET() {
  return new NextResponse(null, { status: 405, headers: { Allow: "POST" } });
}

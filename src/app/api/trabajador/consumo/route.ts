import { NextResponse } from "next/server";

import { guardarCorridas } from "@/features/tableros-inteligentes/services/consumo-claude";
import { SIN_CACHE, contextoDelPedido, respuestaDeError, sinClave } from "../tablero/autenticar";

export const dynamic = "force-dynamic";

/*
  POST /api/trabajador/consumo — el Coordinador manda las corridas de Claude que anotó (hasta 200 por lote) con
  la misma clave Bearer del latido. Cuerpo: { filas: [...] }. Contesta { ok, guardadas, rechazadas }. Una fila
  mala se descarta sin tumbar el lote; una repetida (mismo idCorrida en el negocio) no se duplica.
*/
export async function POST(request: Request) {
  const contexto = await contextoDelPedido(request);
  if (!contexto) return sinClave();
  try {
    const cuerpo = (await request.json().catch(() => null)) as { filas?: unknown } | null;
    const resultado = await guardarCorridas(contexto, cuerpo?.filas);
    return NextResponse.json({ ok: true, ...resultado }, { headers: SIN_CACHE });
  } catch (fallo) {
    return respuestaDeError(fallo);
  }
}

export function GET() {
  return new NextResponse(null, { status: 405, headers: { Allow: "POST" } });
}

import { NextResponse } from "next/server";

import { cerebroParaLaTarjeta } from "@/features/cerebro/services/consultas";
import { leerAreaFeatures } from "@/features/tableros-inteligentes/services/coordinador-en-vivo";
import { areaPermitidaDeEntrada } from "@/features/tableros-inteligentes/services/reglas-trabajador";
import { tomarTarjeta } from "@/features/tableros-inteligentes/services/trabajador";
import { SIN_CACHE, contextoDelPedido, respuestaDeError, sinClave } from "../autenticar";

export const dynamic = "force-dynamic";

/*
  POST /api/trabajador/tablero/tomar — el trabajador pregunta (cada minuto) si hay algo que hacer.

  Cuerpo (opcional): `{ maxParalelo, excluir }`. Suelta las que llevan 10 min sin latido (vuelven a la fila, sin gastar intentos; es la misma regla del reloj de cada minuto), pasa a ERROR las que se pasaron del tope de su etapa y, si tiene en
  las manos menos de `maxParalelo` (1 si no viene), reclama UNA tarjeta (la que más espera, salvo las
  de `excluir`) en APROBADO, PLAN_APROBADO o SUBIENDO pendiente, de forma atómica. Contesta
  `{ ok, tarjeta: null, motivo: "nada" | "ocupado" }` o `{ ok, tarjeta, hacer: "planear" | "construir" | "subir" }`; la tarjeta trae `tomadaEn` (cuándo la tomó; el latido la puede devolver para que otra sesión no la pise).
  Ver services/trabajador.ts. Si el cerebro (Google Drive) tiene algo que toca la tarjeta, va en `tarjeta.cerebro`.
  Solo Features (23-nov-2026): con `areaPermitidaId` (en el cuerpo o en la query; si no viene, el último que mandó el latido)
  no toma una de fuera de esa Área que nunca se empezó (intentos = 0). Sin ninguno, como siempre.
*/
export async function POST(request: Request) {
  const contexto = await contextoDelPedido(request);
  if (!contexto) return sinClave();
  let cuerpo: Record<string, unknown> = {};
  try {
    const leido = await request.json();
    if (leido && typeof leido === "object" && !Array.isArray(leido)) cuerpo = leido as Record<string, unknown>;
  } catch {
    // Sin cuerpo: un trabajador viejo (una a la vez).
  }
  try {
    const delPedido =
      areaPermitidaDeEntrada(cuerpo.areaPermitidaId) ?? areaPermitidaDeEntrada(new URL(request.url).searchParams.get("areaPermitidaId"));
    const areaPermitidaId = delPedido ?? (await leerAreaFeatures(contexto.workspaceId));
    const respuesta = await tomarTarjeta(contexto, { ...cuerpo, areaPermitidaId });
    // Lo que el cerebro ya tiene decidido sobre esta tarjeta, para que el trabajador planee respetándolo.
    // Aparte de la toma y a prueba de fallas: sin cerebro conectado (o si falla) la tarjeta va como siempre.
    if (respuesta.tarjeta) {
      const cerebro = await cerebroParaLaTarjeta(contexto.workspaceId, respuesta.tarjeta);
      if (cerebro) (respuesta.tarjeta as Record<string, unknown>).cerebro = cerebro;
    }
    return NextResponse.json({ ok: true, trabajador: contexto.nombre, ...respuesta }, { headers: SIN_CACHE });
  } catch (fallo) {
    return respuestaDeError(fallo);
  }
}

export function GET() {
  return new NextResponse(null, { status: 405, headers: { Allow: "POST" } });
}
